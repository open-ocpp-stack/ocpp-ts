"""Tests of check_osv_exemptions.py, without osv-scanner or network."""

import contextlib
import io
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import check_osv_exemptions as exemptions

# 90 days after NOW is 2027-01-29T15:30:00Z.
NOW = datetime(2026, 10, 31, 15, 30, tzinfo=timezone.utc)


def entry(**overrides):
    """Return one exemption; each value is TOML source, None drops the key."""
    fields = {"id": '"GHSA-a"', "reason": '"Not reachable."', "effectiveUntil": "2026-12-01"}
    fields.update(overrides)
    lines = [f"{key} = {value}" for key, value in fields.items() if value is not None]
    return "\n".join(["[[IgnoredVulns]]", *lines, ""])


class CheckTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name, "osv-scanner.toml")

    def check(self, content):
        self.path.write_bytes(content if isinstance(content, bytes) else content.encode())
        return exemptions.check(self.path, NOW)

    def accepted(self, content):
        self.assertEqual(self.check(content), [])

    def refused(self, content, *expected):
        """Expect exactly one problem per expected fragment, in order."""
        problems = self.check(content)
        self.assertEqual(len(problems), len(expected), problems)
        for problem, fragment in zip(problems, expected):
            self.assertIn(fragment, problem)


class AcceptedTest(CheckTest):
    def test_no_exemption(self):
        self.accepted("# No exemption.\n")

    def test_a_complete_exemption(self):
        self.accepted(entry())

    def test_several_exemptions(self):
        self.accepted(entry() + entry(id='"GHSA-b"'))

    def test_an_inline_array(self):
        self.accepted('IgnoredVulns = [{ id = "a", reason = "b", effectiveUntil = 2026-12-01 }]')


class IdAndReasonTest(CheckTest):
    def test_missing_id(self):
        self.refused(entry(id=None), "IgnoredVulns[0]: missing id")

    def test_blank_id(self):
        self.refused(entry(id='" \\t"'), "IgnoredVulns[0]: blank id")

    def test_id_of_the_wrong_type(self):
        self.refused(entry(id="1"), "IgnoredVulns[0]: id must be a string")

    def test_missing_reason(self):
        self.refused(entry(reason=None), "IgnoredVulns[0] (GHSA-a): missing reason")

    def test_blank_reason(self):
        self.refused(entry(reason='"  "'), "blank reason")

    def test_reason_of_the_wrong_type(self):
        self.refused(entry(reason="true"), "reason must be a string")

    def test_duplicate_id(self):
        # osv-scanner applies the first entry only.
        self.refused(
            entry() + entry(id='"GHSA-b"') + entry(effectiveUntil="2026-11-05"),
            "IgnoredVulns[2] (GHSA-a): duplicate id",
        )


class DateTest(CheckTest):
    def test_missing_date(self):
        # osv-scanner would apply it forever.
        self.refused(entry(effectiveUntil=None), "missing effectiveUntil")

    def test_zero_date(self):
        # The zero time of Go: osv-scanner would apply it forever.
        self.refused(entry(effectiveUntil="0001-01-01"), "already expired")

    def test_zero_datetime(self):
        self.refused(entry(effectiveUntil="0001-01-01T00:00:00Z"), "already expired")

    def test_yesterday(self):
        self.refused(entry(effectiveUntil="2026-10-30"), "already expired")

    def test_today(self):
        # A date ends at the start of that day.
        self.refused(entry(effectiveUntil="2026-10-31"), "already expired")

    def test_tomorrow(self):
        self.accepted(entry(effectiveUntil="2026-11-01"))

    def test_90_days(self):
        self.accepted(entry(effectiveUntil="2027-01-29"))

    def test_91_days(self):
        self.refused(entry(effectiveUntil="2027-01-30"), "more than 90 days ahead")

    def test_naive_datetime_now(self):
        self.refused(entry(effectiveUntil="2026-10-31T15:30:00"), "already expired")

    def test_naive_datetime_in_a_second(self):
        self.accepted(entry(effectiveUntil="2026-10-31T15:30:01"))

    def test_naive_datetime_at_exactly_90_days(self):
        self.accepted(entry(effectiveUntil="2027-01-29T15:30:00"))

    def test_naive_datetime_a_second_after_90_days(self):
        self.refused(entry(effectiveUntil="2027-01-29T15:30:01"), "more than 90 days ahead")

    def test_offset_datetime_now(self):
        self.refused(entry(effectiveUntil="2026-10-31T17:30:00+02:00"), "already expired")

    def test_offset_datetime_in_a_second(self):
        self.accepted(entry(effectiveUntil="2026-10-31T17:30:01+02:00"))

    def test_offset_datetime_at_exactly_90_days(self):
        self.accepted(entry(effectiveUntil="2027-01-29T10:30:00-05:00"))

    def test_offset_datetime_a_second_after_90_days(self):
        self.refused(entry(effectiveUntil="2027-01-29T10:30:01-05:00"), "more than 90 days ahead")

    def test_offset_datetime_whose_utc_year_is_10000(self):
        self.refused(
            entry(effectiveUntil="9999-12-31T23:59:59-23:59"), "more than 90 days ahead"
        )

    def test_string(self):
        # osv-scanner would apply an RFC 3339 string.
        self.refused(entry(effectiveUntil='"2026-12-01T00:00:00Z"'), "must be a TOML date")

    def test_time(self):
        self.refused(entry(effectiveUntil="23:59:59"), "must be a TOML date")

    def test_number(self):
        self.refused(entry(effectiveUntil="20261201"), "must be a TOML date")


class KeyTest(CheckTest):
    def test_deprecated_ignore_until(self):
        self.refused(
            entry(effectiveUntil=None, ignoreUntil="2026-12-01"),
            "unexpected key ignoreUntil",
            "missing effectiveUntil",
        )

    def test_other_entry_key(self):
        self.refused(entry(severity='"low"'), "unexpected key severity")

    def test_entry_keys_in_another_case(self):
        # osv-scanner matches keys whatever their case.
        self.refused(
            entry(id=None, ID='"GHSA-a"'), "unexpected key ID", "missing id"
        )

    def test_date_key_in_another_case(self):
        self.refused(
            entry(EffectiveUntil="2027-12-01"), "unexpected key EffectiveUntil"
        )

    def test_package_overrides(self):
        self.refused(
            '[[PackageOverrides]]\nname = "lodash"\nignore = true\n',
            "unexpected key PackageOverrides",
        )

    def test_package_overrides_in_another_case(self):
        self.refused(
            '[[packageoverrides]]\nname = "lodash"\nignore = true\n',
            "unexpected key packageoverrides",
        )

    def test_ignored_vulns_in_another_case(self):
        self.refused('[[IGNOREDVULNS]]\nid = "GHSA-a"\n', "unexpected key IGNOREDVULNS")

    def test_go_version_override(self):
        self.refused('GoVersionOverride = "1.0"\n', "unexpected key GoVersionOverride")

    def test_scan_go_mod_version(self):
        self.refused("ScanGoModVersion = true\n", "unexpected key ScanGoModVersion")

    def test_unexpected_key_next_to_a_valid_exemption(self):
        self.refused(entry() + "[Other]\n", "unexpected key Other")

    def test_ignored_vulns_as_one_table(self):
        self.refused('[IgnoredVulns]\nid = "GHSA-a"\n', "IgnoredVulns must be an array of tables")

    def test_ignored_vulns_entry_that_is_not_a_table(self):
        self.refused('IgnoredVulns = ["GHSA-a"]\n', "IgnoredVulns[0]: must be a table")

    def test_every_problem_of_every_entry(self):
        self.refused(
            entry(reason=None, effectiveUntil=None) + entry(id='"GHSA-b"', reason='""'),
            "IgnoredVulns[0] (GHSA-a): missing reason",
            "IgnoredVulns[0] (GHSA-a): missing effectiveUntil",
            "IgnoredVulns[1] (GHSA-b): blank reason",
        )


class FileTest(CheckTest):
    def test_invalid_toml(self):
        self.refused("[[IgnoredVulns]\n", "invalid TOML")

    def test_invalid_utf8(self):
        self.refused(b"# \xff\n", "invalid TOML")

    def test_missing_file(self):
        self.assertIn("cannot be read", exemptions.check(self.path, NOW)[0])


class MainTest(CheckTest):
    def run_main(self, *arguments):
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = exemptions.main(list(arguments), NOW)
        return code, stdout.getvalue(), stderr.getvalue()

    def test_accepted_file(self):
        self.path.write_text(entry())
        code, stdout, stderr = self.run_main(str(self.path))
        self.assertEqual((code, stdout, stderr), (0, f"{self.path}: accepted\n", ""))

    def test_refused_file_prints_one_line_per_problem(self):
        self.path.write_text(entry(reason=None, effectiveUntil=None))
        code, _, stderr = self.run_main(str(self.path))
        self.assertEqual(code, 1)
        self.assertEqual(
            stderr.splitlines(),
            [
                f"{self.path}: IgnoredVulns[0] (GHSA-a): missing reason",
                f"{self.path}: IgnoredVulns[0] (GHSA-a): missing effectiveUntil",
            ],
        )

    def test_missing_file(self):
        code, _, stderr = self.run_main(str(self.path))
        self.assertEqual(code, 1)
        self.assertIn("cannot be read", stderr)

    def test_usage(self):
        code, _, stderr = self.run_main()
        self.assertEqual(code, 2)
        self.assertIn("Usage", stderr)

    def test_the_real_clock_is_the_default(self):
        self.path.write_text(entry(effectiveUntil="2000-01-01"))
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            code = exemptions.main([str(self.path)])
        self.assertEqual(code, 1)
        self.assertIn("already expired", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
