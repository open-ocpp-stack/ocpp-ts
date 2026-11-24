#!/usr/bin/env python3
"""Refuse an osv-scanner configuration that hides findings without a reason or an end.

Only [[IgnoredVulns]] entries with exactly an id, a reason and an effectiveUntil
at most 90 days ahead are accepted. Keys are compared exactly: osv-scanner matches
them whatever their case, and applies an exemption without a date forever.
"""

import sys
import tomllib
from datetime import date, datetime, time, timedelta, timezone

MAX_AHEAD = timedelta(days=90)
ENTRY_KEYS = ("id", "reason", "effectiveUntil")


def string_problems(entry, key):
    if key not in entry:
        return [f"missing {key}"]
    if not isinstance(entry[key], str):
        return [f"{key} must be a string"]
    return [] if entry[key].strip() else [f"blank {key}"]


def date_problems(entry, now):
    if "effectiveUntil" not in entry:
        return ["missing effectiveUntil"]
    until = entry["effectiveUntil"]
    # A datetime is also a date. osv-scanner reads a date as the start of that day,
    # and a value without an offset in the local time zone: check-dependencies.sh
    # runs it in UTC.
    if isinstance(until, date) and not isinstance(until, datetime):
        until = datetime.combine(until, time.min)
    if not isinstance(until, datetime):
        return ["effectiveUntil must be a TOML date or datetime, without quotes"]
    if until.tzinfo is None:
        until = until.replace(tzinfo=timezone.utc)
    if until <= now:
        return [f"effectiveUntil {entry['effectiveUntil']} has already expired"]
    if until > now + MAX_AHEAD:
        return [f"effectiveUntil {entry['effectiveUntil']} is more than 90 days ahead"]
    return []


def entry_problems(entry, seen, now):
    if not isinstance(entry, dict):
        return ["must be a table"]
    problems = [f"unexpected key {key}" for key in entry if key not in ENTRY_KEYS]
    problems += string_problems(entry, "id")
    # osv-scanner applies the first entry of an id only.
    if isinstance(entry.get("id"), str):
        if entry["id"] in seen:
            problems.append("duplicate id")
        seen.add(entry["id"])
    return problems + string_problems(entry, "reason") + date_problems(entry, now)


def check(path, now):
    """Return one message per problem of the configuration at path."""
    try:
        with open(path, "rb") as file:
            config = tomllib.load(file)
    except OSError as error:
        return [f"cannot be read: {error.strerror}"]
    except ValueError as error:
        return [f"invalid TOML: {error}"]

    problems = [f"unexpected key {key}" for key in config if key != "IgnoredVulns"]
    entries = config.get("IgnoredVulns", [])
    if not isinstance(entries, list):
        return [*problems, "IgnoredVulns must be an array of tables"]
    seen = set()
    for index, entry in enumerate(entries):
        label = f"IgnoredVulns[{index}]"
        if isinstance(entry, dict) and isinstance(entry.get("id"), str) and entry["id"].strip():
            label += f" ({entry['id']})"
        problems += [f"{label}: {problem}" for problem in entry_problems(entry, seen, now)]
    return problems


def main(arguments, now=None):
    if len(arguments) != 1:
        print("Usage: check_osv_exemptions.py <osv-scanner.toml>", file=sys.stderr)
        return 2
    path = arguments[0]
    problems = check(path, now or datetime.now(timezone.utc))
    for problem in problems:
        print(f"{path}: {problem}", file=sys.stderr)
    if problems:
        return 1
    print(f"{path}: accepted")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
