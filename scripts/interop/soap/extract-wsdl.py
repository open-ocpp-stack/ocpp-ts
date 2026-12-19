"""Write the pinned OCPP 1.6 WSDLs into a directory, for the CXF peer of the SOAP harness.

    python3 scripts/interop/soap/extract-wsdl.py OUTPUT_DIRECTORY [--archive-dir DIR | --wsdl-dir DIR]

By default the 1.6 archive is fetched from OCA, as derive-legacy-schemas.py does, and its
digest checked against packages/sdk/provenance/sources.json; --archive-dir reads a saved
archive instead. --wsdl-dir reads loose copies of the two WSDLs (where OCA cannot be
reached). Either way every WSDL written has the digest the manifest pins, or nothing is
written and the script exits 1.
"""

from __future__ import annotations

import argparse
import importlib.util
import sys
from pathlib import Path, PurePosixPath

sys.dont_write_bytecode = True
SCRIPTS = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location(
    "derive_legacy_schemas", SCRIPTS / "derive-legacy-schemas.py"
)
DERIVE = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(DERIVE)
AUDIT = DERIVE.AUDIT


def release_16():
    import json

    [release] = [
        release
        for release in json.loads(AUDIT.MANIFEST.read_text())["releases"]
        if release["version"] == "1.6"
    ]
    return release


def wsdls(release, archive_directory, wsdl_directory):
    """Return {file name: bytes} of the two 1.6 WSDLs, each digest checked."""
    if wsdl_directory is None:
        services = DERIVE.read_services(release, archive_directory)
        return {
            PurePosixPath(release["soapServices"][receiver]["path"]).name: data
            for receiver, data in services.items()
        }
    found = {}
    for document in release["soapServices"].values():
        name = PurePosixPath(document["path"]).name
        found[name] = AUDIT.verify_digest(
            (wsdl_directory / name).read_bytes(), document["sha256"], name
        )
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("output", type=Path)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--archive-dir", type=Path)
    source.add_argument("--wsdl-dir", type=Path)
    arguments = parser.parse_args()
    try:
        found = wsdls(release_16(), arguments.archive_dir, arguments.wsdl_dir)
    except (OSError, ValueError) as error:
        print(f"The 1.6 WSDLs could not be read: {error}", file=sys.stderr)
        return 1
    arguments.output.mkdir(parents=True, exist_ok=True)
    for name, data in sorted(found.items()):
        (arguments.output / name).write_bytes(data)
    return 0


if __name__ == "__main__":
    sys.exit(main())
