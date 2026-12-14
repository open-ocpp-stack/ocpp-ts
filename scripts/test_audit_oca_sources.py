"""Tests of the legacy releases in audit-oca-sources.py, without OCA files or network."""

import copy
import hashlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
import warnings
import zipfile
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
SCRIPT = Path(__file__).resolve().with_name("audit-oca-sources.py")
SPEC = importlib.util.spec_from_file_location("audit_oca_sources", SCRIPT)
audit = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(audit)

VERSIONS = ("1.2", "1.5")


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def wsdl(*actions):
    operations = "".join(
        f'<operation name="{action}"><input/><output/></operation>' for action in actions
    )
    return (
        '<definitions xmlns="http://schemas.xmlsoap.org/wsdl/">'
        f"<portType>{operations}</portType></definitions>"
    ).encode()


MEMBERS = {
    "spec.pdf": b"spec",
    "soap.pdf": b"soap",
    "errata.pdf": b"errata",
    "cs.wsdl": wsdl("Heartbeat", "Authorize"),
    "cp.wsdl": wsdl("Reset", "Authorize"),
}


def zip_bytes(members):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, data in members.items():
            archive.writestr(name, data)
    return buffer.getvalue()


ARCHIVE = zip_bytes(MEMBERS)


def document(path):
    return {"path": path, "sha256": sha256(MEMBERS[path])}


ERRATA = {**document("errata.pdf"), "revision": "1"}


def legacy_release(version="1.5", **changes):
    return {
        "version": version,
        "archive": {
            "file": "test.zip", "url": "https://test.invalid", "sha256": sha256(ARCHIVE),
        },
        "specification": document("spec.pdf"),
        "soapSpecification": document("soap.pdf"),
        "errata": [],
        "soapServices": {"csms": document("cs.wsdl"), "station": document("cp.wsdl")},
        **changes,
    }


def put(value, *path):
    """Return an edit that replaces or adds the value at a path."""
    def edit(release):
        for key in path[:-1]:
            release = release[key]
        release[path[-1]] = value

    return edit


def drop(*path):
    """Return an edit that removes the key at a path."""
    def edit(release):
        for key in path[:-1]:
            release = release[key]
        del release[path[-1]]

    return edit


def edited(edit, version="1.5"):
    release = legacy_release(version)
    edit(release)
    return release


def without(value, key):
    return {name: entry for name, entry in value.items() if name != key}


class ReadReleases(unittest.TestCase):
    def read(self, release):
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / "test.zip").write_bytes(ARCHIVE)
            verified, schemas = {}, []
            audit.check_release_keys(release)
            bindings = audit.inventory_for_release(release, Path(directory), verified, schemas)
        return bindings, verified, schemas

    def test_accepts_each_shape_of_a_legacy_release(self):
        for version in VERSIONS:
            for soap_specification in (True, False):
                for errata in ([], [ERRATA]):
                    release = legacy_release(version, errata=errata)
                    if not soap_specification:
                        del release["soapSpecification"]
                    with self.subTest(version, soap=soap_specification, errata=len(errata)):
                        bindings, verified, schemas = self.read(release)
                        self.assertEqual(bindings, [{
                            "version": version,
                            "binding": "json",
                            "types": {"CALL": ["Authorize", "Heartbeat", "Reset"], "SEND": []},
                            "origins": {
                                "derived-ocpp-j-1.6": ["Authorize", "Heartbeat", "Reset"],
                            },
                        }, {
                            "version": version,
                            "binding": "soap",
                            "types": {"CALL": ["Authorize", "Heartbeat", "Reset"], "SEND": []},
                            "origins": {"specification": ["Authorize", "Heartbeat", "Reset"]},
                            "receivingServices": {
                                "csms": ["Authorize", "Heartbeat"],
                                "station": ["Authorize", "Reset"],
                            },
                        }])
                        self.assertEqual(verified, {"test.zip": sha256(ARCHIVE)})
                        self.assertEqual(schemas, [])

    def test_refuses_each_digest_mismatch(self):
        zeros = "0" * 64
        for label, edit in {
            "test.zip": put(zeros, "archive", "sha256"),
            "spec.pdf": put(zeros, "specification", "sha256"),
            "soap.pdf": put(zeros, "soapSpecification", "sha256"),
            "errata.pdf": put([{**ERRATA, "sha256": zeros}], "errata"),
            "cs.wsdl": put(zeros, "soapServices", "csms", "sha256"),
            "cp.wsdl": put(zeros, "soapServices", "station", "sha256"),
        }.items():
            with self.subTest(label), self.assertRaisesRegex(
                ValueError, f"SHA-256 mismatch for {label}"
            ):
                self.read(edited(edit))


class DescribeChangedArchives(unittest.TestCase):
    PINNED = [
        ("spec.pdf", sha256(b"spec")),
        ("soap.pdf", sha256(b"old soap")),
        ("gone.pdf", sha256(b"gone")),
    ]

    def test_names_each_pinned_member_and_lists_every_member(self):
        text = audit.describe_archive(ARCHIVE, self.PINNED)
        self.assertIn(f"SHA-256 {sha256(ARCHIVE)}", text)
        self.assertIn("  spec.pdf: unchanged", text)
        self.assertIn(f"  soap.pdf: CHANGED, now {sha256(b'soap')}", text)
        self.assertIn("  gone.pdf: MISSING", text)
        for name, data in MEMBERS.items():
            self.assertRegex(text, rf"  {name}  {len(data)} bytes  .*  {sha256(data)}")

    def test_says_when_it_is_no_zip(self):
        self.assertIn("It is not a ZIP archive.", audit.describe_archive(b"html", []))

    def test_a_changed_archive_is_described_then_refused(self):
        release = edited(put("0" * 64, "archive", "sha256"))
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / "test.zip").write_bytes(ARCHIVE)
            stderr = io.StringIO()
            with mock.patch.object(audit.sys, "stderr", stderr), self.assertRaisesRegex(
                audit.ArchiveDigestMismatch, "SHA-256 mismatch for test.zip"
            ):
                audit.inventory_for_release(release, Path(directory), {}, [])
        self.assertIn("test.zip changed.", stderr.getvalue())
        self.assertIn("  spec.pdf: unchanged", stderr.getvalue())
        self.assertIn("  cs.wsdl: unchanged", stderr.getvalue())

    def test_reports_an_unreadable_member_instead_of_failing(self):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
            archive.writestr("spec.pdf", b"0123456789")
            archive.writestr("other.pdf", b"other")
        data = buffer.getvalue().replace(b"0123456789", b"9123456789", 1)
        text = audit.describe_archive(data, [("spec.pdf", sha256(b"0123456789"))])
        self.assertRegex(text, r"  spec\.pdf: unreadable \(BadZipFile: .*CRC")
        self.assertRegex(text, r"  spec\.pdf  10 bytes  .*  unreadable \(BadZipFile")
        self.assertIn(f"  other.pdf  5 bytes", text)
        self.assertIn(sha256(b"other"), text)

    def test_reads_each_entry_of_a_duplicated_name(self):
        buffer = io.BytesIO()
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("spec.pdf", b"spec")
                archive.writestr("spec.pdf", b"forged")
        text = audit.describe_archive(buffer.getvalue(), [("spec.pdf", sha256(b"spec"))])
        self.assertIn(f"  spec.pdf: unchanged, CHANGED, now {sha256(b'forged')}", text)
        self.assertRegex(text, rf"  spec\.pdf  4 bytes  .*  {sha256(b'spec')}")
        self.assertRegex(text, rf"  spec\.pdf  6 bytes  .*  {sha256(b'forged')}")

    def test_a_failing_description_keeps_the_digest_refusal(self):
        release = edited(put("0" * 64, "archive", "sha256"))
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / "test.zip").write_bytes(ARCHIVE)
            stderr = io.StringIO()
            with mock.patch.object(audit.sys, "stderr", stderr), mock.patch.object(
                audit, "describe_archive", side_effect=RuntimeError("boom")
            ), self.assertRaisesRegex(audit.ArchiveDigestMismatch, "SHA-256 mismatch for test.zip"):
                audit.inventory_for_release(release, Path(directory), {}, [])
        self.assertIn("test.zip changed. It could not be described (RuntimeError: boom).", stderr.getvalue())


class ErrataInTheirOwnArchive(unittest.TestCase):
    """An errata the release archive no longer carries is read from its own archive."""

    SEPARATE = zip_bytes({"errata.pdf": b"errata"})

    def release(self, **errata):
        return legacy_release(errata=[{"sha256": sha256(b"errata"), "revision": "1", **errata}])

    def read(self, release):
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / "test.zip").write_bytes(ARCHIVE)
            (Path(directory) / "errata.zip").write_bytes(self.SEPARATE)
            verified = {}
            audit.inventory_for_release(release, Path(directory), verified, [])
        return verified

    def test_reads_an_errata_without_path_from_its_archive(self):
        source = {"file": "errata.zip", "url": "https://test.invalid", "sha256": sha256(self.SEPARATE)}
        verified = self.read(self.release(archive=source, archivePath="errata.pdf"))
        self.assertEqual(verified, {"test.zip": sha256(ARCHIVE), "errata.zip": sha256(self.SEPARATE)})
        self.assertNotIn(("errata.pdf", sha256(b"errata")), audit.pinned_members(
            self.release(archive=source, archivePath="errata.pdf")
        ))

    def test_still_checks_the_errata_in_its_archive(self):
        source = {"file": "errata.zip", "url": "https://test.invalid", "sha256": sha256(self.SEPARATE)}
        release = self.release(archive=source, archivePath="errata.pdf")
        release["errata"][0]["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch for errata.pdf"):
            self.read(release)

    def test_refuses_an_errata_with_no_path_and_no_archive(self):
        with self.assertRaisesRegex(ValueError, "errata 1 has no path and no archive"):
            self.read(self.release())


ARCHIVE_KEYS = "have exactly ['file', 'sha256', 'url']"
ERRATA_KEYS = "have exactly ['path', 'revision', 'sha256']"
DOCUMENT_KEYS = "have exactly ['path', 'sha256']"
RECEIVERS = "have exactly ['csms', 'station']"


def unknown_key_cases():
    for key in ("edition", "jsonSpecification", "jsonSchema", "supplements", "foo"):
        yield f"{key} added", put(1, key), f"Unknown keys ['{key}'] in {{}} release"


def missing_key_cases():
    for key in ("archive", "specification", "errata", "soapServices"):
        yield f"no {key}", drop(key), f"Missing keys ['{key}'] in {{}} release"


def receiver_cases():
    for label, edit in {
        "no station": drop("soapServices", "station"),
        "extra receiver": put(document("cs.wsdl"), "soapServices", "other"),
        "list": put(["csms", "station"], "soapServices"),
        "null": put(None, "soapServices"),
    }.items():
        yield f"soapServices {label}", edit, f"{{}} soapServices must {RECEIVERS}"


def archive_cases():
    for label, edit in {
        "extra": put(1, "archive", "x"),
        "list": put(["file", "url", "sha256"], "archive"),
        "null": put(None, "archive"),
        "string": put("test.zip", "archive"),
        **{f"no {key}": drop("archive", key) for key in ("file", "url", "sha256")},
    }.items():
        yield f"archive {label}", edit, f"{{}} archive must {ARCHIVE_KEYS}"


def errata_cases():
    for value in (None, {}, {"path": 1}, "x", 0):
        yield f"errata {value!r}", put(value, "errata"), "{} errata must be a list"
    separate = legacy_release()["archive"]
    for label, entry in {
        "null": None,
        "string": "x",
        "list": ["path", "sha256", "revision"],
        "extra": {**ERRATA, "x": 1},
        "separate archive": {**ERRATA, "archive": separate, "archivePath": "errata.pdf"},
        "archivePath only": {**ERRATA, "archivePath": "errata.pdf"},
        "archive only": {**ERRATA, "archive": separate},
    }.items():
        # The second entry, so that the whole list is read.
        yield (
            f"errata entry {label}", put([ERRATA, entry], "errata"),
            f"{{}} errata[1] must {ERRATA_KEYS}",
        )
    for key in ERRATA:
        yield (
            f"errata entry no {key}", put([without(ERRATA, key)], "errata"),
            f"{{}} errata[0] must {ERRATA_KEYS}",
        )


def document_cases():
    for path in (
        ("specification",), ("soapSpecification",), ("soapServices", "csms"),
        ("soapServices", "station"),
    ):
        name = ".".join(path)
        for label, edit in {
            "extra": put("1", *path, "revision"),
            "null": put(None, *path),
            "string": put("x", *path),
            "list": put(["path", "sha256"], *path),
            **{f"no {key}": drop(*path, key) for key in ("path", "sha256")},
        }.items():
            yield f"{name} {label}", edit, f"{{}} {name} must {DOCUMENT_KEYS}"


class FetchedError(Exception):
    pass


class RefusedBeforeAnyFetch(unittest.TestCase):
    """Run main() on the real manifest followed by one release."""

    def setUp(self):
        self.manifest = json.loads(audit.MANIFEST.read_text())

    def run_main(self, release):
        content = json.dumps({**self.manifest, "releases": [*self.manifest["releases"], release]})
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "sources.json"
            path.write_text(content)
            with (
                mock.patch.object(audit, "MANIFEST", path),
                mock.patch.object(audit, "archive_bytes", side_effect=FetchedError),
                mock.patch.object(sys, "argv", ["audit-oca-sources.py"]),
            ):
                audit.main()

    def assert_refused(self, cases, count):
        cases = list(cases)
        self.assertEqual(len(cases), count)
        for version in VERSIONS:
            for label, edit, message in cases:
                with self.subTest(label, version=version):
                    with self.assertRaises(ValueError) as raised:
                        self.run_main(edited(edit, version))
                    self.assertEqual(str(raised.exception), message.format(f"OCPP {version}"))

    def test_unknown_keys(self):
        self.assert_refused(unknown_key_cases(), 5)

    def test_missing_keys(self):
        self.assert_refused(missing_key_cases(), 4)

    def test_soap_receivers(self):
        self.assert_refused(receiver_cases(), 4)

    def test_archive_keys(self):
        self.assert_refused(archive_cases(), 7)

    def test_errata_keys(self):
        self.assert_refused(errata_cases(), 15)

    def test_document_keys(self):
        self.assert_refused(document_cases(), 24)

    def test_a_valid_manifest_reaches_the_fetch(self):
        for version in VERSIONS:
            with self.subTest(version), self.assertRaises(FetchedError):
                self.run_main(legacy_release(version))

    def test_the_pinned_releases_are_accepted(self):
        self.assertTrue(self.manifest["releases"])
        for release in self.manifest["releases"]:
            with self.subTest(release["version"]):
                audit.check_release_keys(release)

    def test_reserved_supplement_ids(self):
        for reserved in ("specification", "derived-ocpp-j-1.6"):
            with self.subTest(reserved):
                release = copy.deepcopy(
                    next(entry for entry in self.manifest["releases"] if entry["version"] == "1.6")
                )
                release["supplements"][0]["id"] = reserved
                with self.assertRaises(ValueError) as raised:
                    audit.check_release_keys(release)
                self.assertEqual(
                    str(raised.exception),
                    f"OCPP 1.6 supplement id {reserved} is reserved for an action origin",
                )

    def test_other_releases_keep_their_own_nested_keys(self):
        [release] = [entry for entry in self.manifest["releases"] if entry["version"] == "1.6"]
        for nested in (release["archive"], release["specification"], release["errata"][0]):
            nested["x"] = 1
        audit.check_release_keys(release)


if __name__ == "__main__":
    unittest.main()
