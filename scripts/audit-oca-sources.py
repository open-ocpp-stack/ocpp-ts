"""Verify pinned Open Charge Alliance archives and their action inventories."""

import argparse
import hashlib
import io
import json
import os
import sys
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "packages/sdk/provenance/sources.json"
INVENTORY = ROOT / "normative/inventory.json"
SCHEMAS = ROOT / "packages/sdk/schemas"
SCHEMA_DIRECTORIES = {"1.6": "v16", "2.0.1": "v201", "2.1": "v21"}
SCHEMA_COUNTS = {"1.6": 78, "2.0.1": 128, "2.1": 181}
# provenance.mjs holds the same legacy versions, keys, SOAP receivers and derived
# origin, compared by provenance.test.mjs, and the rest of the manifest validation.
# Versions OCA publishes without JSON schema, OCPP-J specification or edition.
LEGACY_VERSIONS = {"1.2", "1.5"}
REQUIRED_LEGACY_RELEASE_KEYS = {
    "version", "archive", "specification", "errata", "soapServices",
}
OPTIONAL_LEGACY_RELEASE_KEYS = {"soapSpecification"}
LEGACY_ARCHIVE_KEYS = {"file", "url", "sha256"}
LEGACY_ERRATA_KEYS = {"path", "sha256", "revision"}
LEGACY_DOCUMENT_KEYS = {"path", "sha256"}
RELEASE_KEYS = {
    "version", "edition", "archive", "specification", "jsonSpecification", "soapSpecification",
    "errata", "jsonSchema", "soapServices", "supplements",
}
SUPPLEMENT_KEYS = {
    "id", "title", "edition", "bindings", "archive", "specification", "jsonSchema",
}
SOAP_RECEIVERS = {"csms", "station"}
# Origin of the actions a release publishes itself, next to the supplement ids.
BASE_ORIGIN = "specification"
# Only origin of the JSON binding of a legacy version: no archive publishes that
# binding, this project derives it from the WSDLs and OCPP-J 1.6 (ADR 0008).
DERIVED_JSON_ORIGIN = "derived-ocpp-j-1.6"
WSDL = "{http://schemas.xmlsoap.org/wsdl/}"


def check_exact_keys(value, label, keys):
    if not isinstance(value, dict) or value.keys() != keys:
        raise ValueError(f"{label} must have exactly {sorted(keys)}")


def check_release_keys(release):
    """Refuse declarations this audit would not read."""
    label = f"OCPP {release['version']}"
    legacy = release["version"] in LEGACY_VERSIONS
    known = REQUIRED_LEGACY_RELEASE_KEYS | OPTIONAL_LEGACY_RELEASE_KEYS if legacy else RELEASE_KEYS
    if unknown := sorted(release.keys() - known):
        raise ValueError(f"Unknown keys {unknown} in {label} release")
    if legacy:
        if missing := sorted(REQUIRED_LEGACY_RELEASE_KEYS - release.keys()):
            raise ValueError(f"Missing keys {missing} in {label} release")
        check_exact_keys(release["archive"], f"{label} archive", LEGACY_ARCHIVE_KEYS)
        for key in ("specification", "soapSpecification"):
            if key in release:
                check_exact_keys(release[key], f"{label} {key}", LEGACY_DOCUMENT_KEYS)
        check_exact_keys(release["soapServices"], f"{label} soapServices", SOAP_RECEIVERS)
        for receiver, document in release["soapServices"].items():
            check_exact_keys(document, f"{label} soapServices.{receiver}", LEGACY_DOCUMENT_KEYS)
        if not isinstance(release["errata"], list):
            raise ValueError(f"{label} errata must be a list")
        for index, entry in enumerate(release["errata"]):
            check_exact_keys(entry, f"{label} errata[{index}]", LEGACY_ERRATA_KEYS)
    for supplement in release.get("supplements", []):
        if unknown := sorted(supplement.keys() - SUPPLEMENT_KEYS):
            raise ValueError(f"Unknown keys {unknown} in {label} supplement")
        if supplement["bindings"] != ["json"]:
            raise ValueError(f'{label} supplement {supplement["id"]} bindings must be ["json"]')
        if supplement["id"] in (BASE_ORIGIN, DERIVED_JSON_ORIGIN):
            raise ValueError(
                f"{label} supplement id {supplement['id']} is reserved for an action origin"
            )


def verify_digest(data, digest, label):
    actual = hashlib.sha256(data).hexdigest()
    if actual != digest:
        raise ValueError(f"SHA-256 mismatch for {label}: expected {digest}, got {actual}")
    return data


class ArchiveDigestMismatch(ValueError):
    """An archive whose bytes are not the pinned ones, kept for a description."""

    def __init__(self, message, data):
        super().__init__(message)
        self.data = data


def archive_bytes(source, archive_directory):
    if archive_directory is None:
        with urllib.request.urlopen(source["url"], timeout=45) as response:
            data = response.read()
    else:
        data = (archive_directory / source["file"]).read_bytes()
    try:
        return verify_digest(data, source["sha256"], source["file"])
    except ValueError as error:
        raise ArchiveDigestMismatch(str(error), data) from None


def pinned_members(release):
    """The (path, sha256) of every member of a release's archive that the manifest pins."""
    documents = [release[key] for key in ("specification", "jsonSpecification", "soapSpecification")
                 if key in release]
    # An errata read only from its own archive is pinned there, not in this one.
    documents += [entry for entry in release.get("errata", []) if "path" in entry]
    # 1.6 names its schema directory without pinning a nested ZIP.
    if "path" in release.get("jsonSchema", {}):
        documents.append(release["jsonSchema"])
    documents += release.get("soapServices", {}).values()
    return [(document["path"], document["sha256"]) for document in documents]


def describe_archive(data, pinned):
    """
    What a changed archive holds, for the review a re-pin needs: each pinned
    member unchanged, changed or missing, then every member with its size, date
    and SHA-256. Describes; never accepts.
    """
    lines = [f"The archive is {len(data)} bytes, SHA-256 {hashlib.sha256(data).hexdigest()}"]
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        return "\n".join([*lines, "It is not a ZIP archive."])
    with archive:
        infos = archive.infolist()
        lines.append("Pinned members:")
        for path, digest in pinned:
            # Every entry of that name: a duplicated name is reported, not read once.
            found = [info for info in infos if info.filename == path]
            states = [member_state(archive, info, digest) for info in found] or ["MISSING"]
            lines.append(f"  {path}: {', '.join(states)}")
        lines.append("Every member:")
        for info in infos:
            date = "%04d-%02d-%02d %02d:%02d:%02d" % info.date_time
            digest = member_digest(archive, info)
            lines.append(f"  {info.filename}  {info.file_size} bytes  {date}  {digest}")
    return "\n".join(lines)


def member_digest(archive, info):
    """The SHA-256 of one entry, read by its ZipInfo; an unreadable entry is described, not raised."""
    try:
        return hashlib.sha256(archive.read(info)).hexdigest()
    except Exception as error:  # noqa: BLE001 - a description must not mask the refusal
        return f"unreadable ({type(error).__name__}: {error})"


def member_state(archive, info, digest):
    actual = member_digest(archive, info)
    if actual == digest:
        return "unchanged"
    if actual.startswith("unreadable"):
        return actual
    return f"CHANGED, now {actual}"


def release_archive_bytes(source, archive_directory, pinned):
    """The pinned archive's bytes; a changed archive is described on stderr, then refused."""
    try:
        return archive_bytes(source, archive_directory)
    except ArchiveDigestMismatch as error:
        try:
            description = describe_archive(error.data, pinned)
        except Exception as failure:  # noqa: BLE001 - the digest refusal stays the error
            description = f"It could not be described ({type(failure).__name__}: {failure})."
        print(f"{source['file']} changed. {description}", file=sys.stderr)
        raise


def archive_member(archive, artifact):
    return verify_digest(archive.read(artifact["path"]), artifact["sha256"], artifact["path"])


def json_actions(archive, directory, version):
    stems = set()
    for name in archive.namelist():
        path = PurePosixPath(name)
        if name.startswith(directory) and path.suffix == ".json":
            if str(path.parent) + "/" != directory or path.stem in stems:
                raise ValueError(f"Unexpected schema path {name}")
            json.loads(archive.read(name))
            stems.add(path.stem)
    if not stems:
        raise ValueError(f"No schemas found under {directory}")
    responses = {name.removesuffix("Response") for name in stems if name.endswith("Response")}
    if version == "1.6":
        calls = stems - {name + "Response" for name in responses}
        sends = set()
    else:
        calls = {name.removesuffix("Request") for name in stems if name.endswith("Request")}
        sends = stems - {name + "Request" for name in calls} - {
            name + "Response" for name in responses
        }
    if calls != responses:
        raise ValueError(f"Unpaired request/response schemas for {version}: {calls ^ responses}")
    return {"CALL": sorted(calls), "SEND": sorted(sends)}


def schema_files(archive, directory, version, origin):
    files = []
    for name in sorted(archive.namelist()):
        if not name.startswith(directory) or not name.endswith(".json"):
            continue
        basename = name[len(directory):]
        if "/" in basename or ".." in PurePosixPath(name).parts:
            raise ValueError(f"Unexpected schema path {name}")
        files.append({**origin, "version": version, "member": name, "data": archive.read(name)})
    return files


def check_schema_count(files, version):
    if len(files) != SCHEMA_COUNTS[version]:
        raise ValueError(f"Expected {SCHEMA_COUNTS[version]} schemas for {version}, got {len(files)}")


def json_schema_source(archive, source, schema, version):
    """Return the actions and schema files of one archive's JSON schemas."""
    origin = {"archive": {"file": source["file"], "sha256": source["sha256"]}}
    if "path" in schema:
        origin["innerArchive"] = {"path": schema["path"], "sha256": schema["sha256"]}
        archive = zipfile.ZipFile(io.BytesIO(archive_member(archive, schema)))
    return (
        json_actions(archive, schema["directory"], version),
        schema_files(archive, schema["directory"], version, origin),
    )


def action_names(actions):
    """Return the actions of every kind, each listed once."""
    return sorted(set().union(*actions.values()))


def merge_actions(actions, supplement, label):
    """Add a supplement's actions, none of which may already be published as any kind."""
    for kind, names in supplement.items():
        for published, published_names in actions.items():
            if overlap := sorted(set(published_names) & set(names)):
                raise ValueError(f"{label} redefines {published} actions {overlap} as {kind}")
    for kind, names in supplement.items():
        actions[kind] = sorted([*actions[kind], *names])


def schema_manifest(schemas, prefix):
    entries = []
    paths = set()
    for schema in schemas:
        basename = PurePosixPath(schema["member"]).name
        entry = {
            "path": f"{prefix}/{SCHEMA_DIRECTORIES[schema['version']]}/{basename}",
            "sha256": hashlib.sha256(schema["data"]).hexdigest(),
            "size": len(schema["data"]),
            "version": schema["version"],
            "archive": schema["archive"],
            "member": schema["member"],
        }
        if "innerArchive" in schema:
            entry["innerArchive"] = schema["innerArchive"]
        if entry["path"].lower() in paths:
            raise ValueError(f"Two archives publish {entry['path']}")
        paths.add(entry["path"].lower())
        entries.append(entry)
    return {"formatVersion": 1, "files": sorted(entries, key=lambda entry: entry["path"])}


def extract_schemas(schemas, directory):
    prefix = PurePosixPath(Path(os.path.relpath(directory.resolve(), ROOT)).as_posix())
    manifest = schema_manifest(schemas, str(prefix))
    for schema in schemas:
        target = directory / SCHEMA_DIRECTORIES[schema["version"]] / PurePosixPath(schema["member"]).name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(schema["data"])
    (directory / "manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n", newline="\n"
    )


def soap_actions(archive, services):
    operations = {}
    for receiver, artifact in sorted(services.items()):
        root = ET.fromstring(archive_member(archive, artifact))
        port_operations = root.findall(f"{WSDL}portType/{WSDL}operation")
        names = {operation.attrib["name"] for operation in port_operations}
        if not names or len(names) != len(port_operations):
            raise ValueError(f"Missing or duplicate WSDL operations in {artifact['path']}")
        for operation in port_operations:
            if operation.find(f"{WSDL}input") is None or operation.find(f"{WSDL}output") is None:
                raise ValueError(f"Unexpected one-way SOAP operation: {operation.attrib['name']}")
        operations[receiver] = sorted(names)
    return operations


def supplement_inventory(supplement, version, archive_directory, verified_archives):
    """Verify a supplementary archive of a release and return its JSON actions and schemas."""
    source = supplement["archive"]
    pinned = [(supplement["specification"]["path"], supplement["specification"]["sha256"]),
              (supplement["jsonSchema"]["path"], supplement["jsonSchema"]["sha256"])]
    data = release_archive_bytes(source, archive_directory, pinned)
    verified_archives[source["file"]] = source["sha256"]
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        archive_member(archive, supplement["specification"])
        return json_schema_source(archive, source, supplement["jsonSchema"], version)


def inventory_for_release(release, archive_directory, verified_archives, schemas):
    source = release["archive"]
    version = release["version"]
    archive_data = release_archive_bytes(source, archive_directory, pinned_members(release))
    verified_archives[source["file"]] = source["sha256"]
    with zipfile.ZipFile(io.BytesIO(archive_data)) as archive:
        for key in ("specification", "jsonSpecification", "soapSpecification"):
            if key in release:
                archive_member(archive, release[key])
        for errata in release["errata"]:
            # A release archive may stop carrying the pinned errata, or carry a
            # newer one, as the 2.0.1 bundle republished on 2026-12-09 does:
            # such an errata has no path and is read from its own archive only.
            if "path" in errata:
                archive_member(archive, errata)
            elif "archive" not in errata:
                raise ValueError(f"OCPP {version} errata {errata['revision']} has no path and no archive")
            if "archive" in errata:
                errata_source = errata["archive"]
                errata_data = release_archive_bytes(
                    errata_source, archive_directory, [(errata["archivePath"], errata["sha256"])]
                )
                verified_archives[errata_source["file"]] = errata_source["sha256"]
                with zipfile.ZipFile(io.BytesIO(errata_data)) as separate:
                    verify_digest(
                        separate.read(errata["archivePath"]), errata["sha256"], errata["archivePath"]
                    )
        bindings = []
        if version not in LEGACY_VERSIONS:
            actions, files = json_schema_source(archive, source, release["jsonSchema"], version)
            origins = {BASE_ORIGIN: action_names(actions)}
            for supplement in release.get("supplements", []):
                supplement_actions, supplement_files = supplement_inventory(
                    supplement, version, archive_directory, verified_archives
                )
                origins[supplement["id"]] = action_names(supplement_actions)
                merge_actions(actions, supplement_actions, f"OCPP {version} {supplement['id']}")
                files.extend(supplement_files)
            check_schema_count(files, version)
            schemas.extend(files)
            bindings.append(
                {"version": version, "binding": "json", "types": actions, "origins": origins}
            )
        if "soapServices" in release:
            operations = soap_actions(archive, release["soapServices"])
            actions = {"CALL": sorted(set().union(*operations.values())), "SEND": []}
            if version in LEGACY_VERSIONS:
                bindings.append({
                    "version": version,
                    "binding": "json",
                    "types": actions,
                    "origins": {DERIVED_JSON_ORIGIN: action_names(actions)},
                })
            bindings.append({
                "version": version,
                "binding": "soap",
                "types": actions,
                "origins": {BASE_ORIGIN: action_names(actions)},
                "receivingServices": operations,
            })
    return bindings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive-dir", type=Path, help="Use saved ZIPs; otherwise fetch from OCA.")
    parser.add_argument("--write", action="store_true", help="Regenerate the reviewed inventory.")
    parser.add_argument(
        "--extract-schemas",
        type=Path,
        metavar="DIR",
        help="Write the verified JSON schemas byte for byte and their manifest to DIR.",
    )
    args = parser.parse_args()

    manifest = json.loads(MANIFEST.read_text())
    verified_archives = {}
    bindings = []
    schemas = []
    for release in manifest["releases"]:
        check_release_keys(release)
    for release in manifest["releases"]:
        bindings.extend(
            inventory_for_release(release, args.archive_dir, verified_archives, schemas)
        )
    if args.extract_schemas is not None:
        extract_schemas(schemas, args.extract_schemas)
        print(f"Extracted {len(schemas)} verified OCA JSON schemas")
    else:
        vendored = json.loads((SCHEMAS / "manifest.json").read_text())
        if vendored != schema_manifest(schemas, SCHEMAS.relative_to(ROOT).as_posix()):
            raise ValueError("Vendored schema manifest differs from the pinned OCA archives")
    inventory = {"formatVersion": 1, "verifiedArchives": verified_archives, "bindings": bindings}
    if args.write:
        INVENTORY.write_text(json.dumps(inventory, indent=2) + "\n")
    elif json.loads(INVENTORY.read_text()) != inventory:
        raise ValueError("Schema/WSDL inventory differs from the pinned OCA archives")
    print("Verified all pinned OCA archives, errata and action inventories")


if __name__ == "__main__":
    main()
