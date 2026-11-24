"""Calibrate derive-legacy-schemas.py against OCPP 1.6, published as WSDLs and JSON schemas.

The converter is applied to the pinned 1.6 WSDLs and compared with the vendored 1.6 JSON
schemas. Every difference must be listed below, and every listed difference must occur. The
1.6 WSDLs contain no simpleContent, extension, attribute or anonymous complexType, so neither
the mapping of a 1.5 MeterValue `value` nor the refusals are calibrated.

    python3 -B scripts/calibrate_legacy_schemas.py [--archive-dir DIR] [unittest arguments]

Without --archive-dir the 1.6 archive is fetched from OCA. The file name keeps it out of the
offline unit tests (test_*.py), which cover the comparison itself.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import unittest
from pathlib import Path, PurePosixPath
from typing import NamedTuple

sys.dont_write_bytecode = True
_spec = importlib.util.spec_from_file_location(
    "derive_legacy_schemas", Path(__file__).resolve().with_name("derive-legacy-schemas.py")
)
DERIVE = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(DERIVE)
AUDIT = DERIVE.AUDIT

OFFICIAL_COUNT = 56
# Keywords that carry no constraint. They are ignored in schemas, not as property names.
ANNOTATIONS = {"$schema", "id", "title", "description"}
SETS = {"enum", "required"}


class Difference(NamedTuple):
    """A keyword that differs at the JSON pointer of a schema.

    Values are JSON text, which keeps 1, 1.0 and true apart, or None when absent. Sets
    present on both sides hold only the members the other side lacks. A property of one
    side is the keyword `properties` at the pointer of that property.
    """

    file: str
    pointer: str
    keyword: str
    derived: str | None
    official: str | None

    def __str__(self):
        derived, official = (
            "absent" if value is None else value for value in (self.derived, self.official)
        )
        return (
            f"{self.file}#{self.pointer} {self.keyword}: derived {derived}, official {official}"
        )


# Files and pointers of the string enumerations to which the official schemas add
# `additionalProperties: false`. The keyword only constrains objects, so it refuses nothing:
# a keyword that cannot validate the primitive type of an instance succeeds for it (JSON
# Schema draft-04 validation, draft-fge-json-schema-validation-00, section 4.1).
# https://www.ietf.org/archive/id/draft-fge-json-schema-validation-00.txt
IDLE_ADDITIONAL_PROPERTIES = {
    "AuthorizeResponse.json": ["/properties/idTagInfo/properties/status"],
    "BootNotificationResponse.json": ["/properties/status"],
    "CancelReservationResponse.json": ["/properties/status"],
    "ChangeAvailability.json": ["/properties/type"],
    "ChangeAvailabilityResponse.json": ["/properties/status"],
    "ChangeConfigurationResponse.json": ["/properties/status"],
    "ClearCacheResponse.json": ["/properties/status"],
    "ClearChargingProfile.json": ["/properties/chargingProfilePurpose"],
    "ClearChargingProfileResponse.json": ["/properties/status"],
    "DataTransferResponse.json": ["/properties/status"],
    "DiagnosticsStatusNotification.json": ["/properties/status"],
    "FirmwareStatusNotification.json": ["/properties/status"],
    "GetCompositeSchedule.json": ["/properties/chargingRateUnit"],
    "GetCompositeScheduleResponse.json": [
        "/properties/chargingSchedule/properties/chargingRateUnit",
        "/properties/status",
    ],
    "MeterValues.json": [
        "/properties/meterValue/items/properties/sampledValue/items/properties/context",
        "/properties/meterValue/items/properties/sampledValue/items/properties/format",
        "/properties/meterValue/items/properties/sampledValue/items/properties/location",
        "/properties/meterValue/items/properties/sampledValue/items/properties/measurand",
        "/properties/meterValue/items/properties/sampledValue/items/properties/phase",
        "/properties/meterValue/items/properties/sampledValue/items/properties/unit",
    ],
    "RemoteStartTransaction.json": [
        "/properties/chargingProfile/properties/chargingProfileKind",
        "/properties/chargingProfile/properties/chargingProfilePurpose",
        "/properties/chargingProfile/properties/chargingSchedule/properties/chargingRateUnit",
        "/properties/chargingProfile/properties/recurrencyKind",
    ],
    "RemoteStartTransactionResponse.json": ["/properties/status"],
    "RemoteStopTransactionResponse.json": ["/properties/status"],
    "ReserveNowResponse.json": ["/properties/status"],
    "Reset.json": ["/properties/type"],
    "ResetResponse.json": ["/properties/status"],
    "SendLocalList.json": [
        "/properties/localAuthorizationList/items/properties/idTagInfo/properties/status",
        "/properties/updateType",
    ],
    "SendLocalListResponse.json": ["/properties/status"],
    "SetChargingProfile.json": [
        "/properties/csChargingProfiles/properties/chargingProfileKind",
        "/properties/csChargingProfiles/properties/chargingProfilePurpose",
        "/properties/csChargingProfiles/properties/chargingSchedule/properties/chargingRateUnit",
        "/properties/csChargingProfiles/properties/recurrencyKind",
    ],
    "SetChargingProfileResponse.json": ["/properties/status"],
    "StartTransactionResponse.json": ["/properties/idTagInfo/properties/status"],
    "StatusNotification.json": [
        "/properties/errorCode",
        "/properties/status",
    ],
    "StopTransaction.json": [
        "/properties/reason",
        "/properties/transactionData/items/properties/sampledValue/items/properties/context",
        "/properties/transactionData/items/properties/sampledValue/items/properties/format",
        "/properties/transactionData/items/properties/sampledValue/items/properties/location",
        "/properties/transactionData/items/properties/sampledValue/items/properties/measurand",
        "/properties/transactionData/items/properties/sampledValue/items/properties/phase",
        "/properties/transactionData/items/properties/sampledValue/items/properties/unit",
    ],
    "StopTransactionResponse.json": ["/properties/idTagInfo/properties/status"],
    "TriggerMessage.json": ["/properties/requestedMessage"],
    "TriggerMessageResponse.json": ["/properties/status"],
    "UnlockConnectorResponse.json": ["/properties/status"],
}

# The closed list of the differences between the 1.6 WSDLs and the 1.6 JSON schemas.
EXPECTED = [
    # The WSDL declares meterValue with minOccurs 0, the JSON schema requires it.
    Difference("MeterValues.json", "", "required", "[]", '["meterValue"]'),
    # The JSON schemas accept this misspelling next to the Celsius both publish.
    Difference(
        "MeterValues.json",
        "/properties/meterValue/items/properties/sampledValue/items/properties/unit",
        "enum", "[]", '["Celcius"]',
    ),
    Difference(
        "StopTransaction.json",
        "/properties/transactionData/items/properties/sampledValue/items/properties/unit",
        "enum", "[]", '["Celcius"]',
    ),
    # The converter drops the fractionDigits of these decimals, which no derived version uses.
    Difference(
        "GetCompositeScheduleResponse.json",
        "/properties/chargingSchedule"
        "/properties/chargingSchedulePeriod/items/properties/limit",
        "multipleOf", None, "0.1",
    ),
    Difference(
        "GetCompositeScheduleResponse.json",
        "/properties/chargingSchedule/properties/minChargingRate",
        "multipleOf", None, "0.1",
    ),
    Difference(
        "RemoteStartTransaction.json",
        "/properties/chargingProfile/properties/chargingSchedule"
        "/properties/chargingSchedulePeriod/items/properties/limit",
        "multipleOf", None, "0.1",
    ),
    Difference(
        "RemoteStartTransaction.json",
        "/properties/chargingProfile/properties/chargingSchedule"
        "/properties/minChargingRate",
        "multipleOf", None, "0.1",
    ),
    Difference(
        "SetChargingProfile.json",
        "/properties/csChargingProfiles/properties/chargingSchedule"
        "/properties/chargingSchedulePeriod/items/properties/limit",
        "multipleOf", None, "0.1",
    ),
    Difference(
        "SetChargingProfile.json",
        "/properties/csChargingProfiles/properties/chargingSchedule"
        "/properties/minChargingRate",
        "multipleOf", None, "0.1",
    ),
    *(
        Difference(file, pointer, "additionalProperties", None, "false")
        for file, pointers in IDLE_ADDITIONAL_PROPERTIES.items()
        for pointer in pointers
    ),
]


def text(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


def shown(schema, key):
    """Return the text of schema[key], or None when the key is absent."""
    return text(schema[key]) if key in schema else None


def compare(file, derived, official, pointer=""):
    """Return the differences between two schemas, keyword by keyword."""
    differences = []

    def differ(at, keyword, left, right):
        differences.append(Difference(file, at, keyword, left, right))

    for keyword in sorted((derived.keys() | official.keys()) - ANNOTATIONS):
        left, right = derived.get(keyword), official.get(keyword)
        here = f"{pointer}/{keyword}"
        if keyword not in derived or keyword not in official:
            differ(
                pointer, keyword,
                shown(derived, keyword),
                shown(official, keyword),
            )
        elif keyword == "properties":
            for name in sorted(left.keys() | right.keys()):
                at = f"{here}/{name.replace('~', '~0').replace('/', '~1')}"
                if name in left and name in right:
                    differences += compare(file, left[name], right[name], at)
                else:
                    differ(
                        at, keyword,
                        shown(left, name),
                        shown(right, name),
                    )
        elif keyword == "items" and isinstance(left, dict) and isinstance(right, dict):
            differences += compare(file, left, right, here)
        elif keyword in SETS:
            left, right = ({text(value) for value in values} for values in (left, right))
            if left != right:
                differ(
                    pointer, keyword,
                    *(f"[{', '.join(sorted(side))}]" for side in (left - right, right - left)),
                )
        elif text(left) != text(right):
            differ(pointer, keyword, text(left), text(right))
    return differences


def problems(differences, expected):
    """Return the name of every unlisted difference and every unused entry."""
    unused = list(expected)
    unlisted = []
    for difference in differences:
        if difference in unused:
            unused.remove(difference)
        else:
            unlisted.append(difference)
    return [f"unlisted difference: {entry}" for entry in unlisted] + [
        f"unused entry: {entry}" for entry in unused
    ]


def derived_schemas(release, archive_directory):
    """Return {file name: schema} of the converted WSDLs."""
    services = {
        receiver: DERIVE.derive_service(
            data, release["soapServices"][receiver]["path"], decimals=True
        )
        for receiver, data in DERIVE.read_services(release, archive_directory).items()
    }
    schemas = {}
    for action, entry in DERIVE.merge_services(services).items():
        schemas[f"{action}.json"] = entry["request"]
        schemas[f"{action}Response.json"] = entry["response"]
    return schemas


def official_schemas(release):
    """Return {file name: schema} of the vendored schemas of the release archive itself."""
    manifest = json.loads((AUDIT.SCHEMAS / "manifest.json").read_text())
    return {
        PurePosixPath(entry["path"]).name: json.loads((AUDIT.ROOT / entry["path"]).read_text())
        for entry in manifest["files"]
        if entry["archive"]["file"] == release["archive"]["file"]
    }


class Calibration(unittest.TestCase):
    archive_directory = None
    maxDiff = None

    def test_only_listed_differences_with_the_official_schemas(self):
        [release] = [
            release for release in json.loads(AUDIT.MANIFEST.read_text())["releases"]
            if release["version"] == "1.6"
        ]
        derived = derived_schemas(release, self.archive_directory)
        official = official_schemas(release)
        self.assertEqual(len(official), OFFICIAL_COUNT)
        self.assertEqual(sorted(derived), sorted(official))
        differences = [
            difference
            for file in sorted(official)
            for difference in compare(file, derived[file], official[file])
        ]
        if found := problems(differences, EXPECTED):
            self.fail("\n".join([f"{len(found)} problems", *found]))


def main():
    parser = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    parser.add_argument("--archive-dir", type=Path)
    arguments, rest = parser.parse_known_args()
    Calibration.archive_directory = arguments.archive_dir
    unittest.main(argv=[sys.argv[0], *rest])


if __name__ == "__main__":
    main()
