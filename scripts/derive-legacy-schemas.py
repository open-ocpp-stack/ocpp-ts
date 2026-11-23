"""Derive the OCPP 1.2 and 1.5 JSON schemas from the pinned WSDLs.

The pinned archives of these versions hold no JSON schema. Each WSDL operation is
followed to its message parts, elements and types; a construct outside the reviewed subset
below fails instead of being approximated. No documentation text is read.
"""

import argparse
import hashlib
import importlib.util
import io
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from xml.parsers import expat

sys.dont_write_bytecode = True
_spec = importlib.util.spec_from_file_location(
    "audit_oca_sources", Path(__file__).resolve().with_name("audit-oca-sources.py")
)
AUDIT = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(AUDIT)

# Both names are recorded in the manifest, from the repository root.
GENERATOR = "scripts/derive-legacy-schemas.py"
DIRECTORY = "packages/sdk/derived-schemas"
OUTPUT = AUDIT.ROOT / DIRECTORY
# Directory and number of schemas of each derived version.
RELEASES = {"1.2": ("v12", 36), "1.5": ("v15", 48)}
# Files at the root of OUTPUT that are not generated.
ROOT_FILES = {"NOTICE.md"}
DRAFT_04 = "http://json-schema.org/draft-04/schema#"
WSDL = AUDIT.WSDL
XSD_NAMESPACE = "http://www.w3.org/2001/XMLSchema"
XSD = f"{{{XSD_NAMESPACE}}}"

# The only deviations from the WSDLs. Each one adds an optional property to a message and
# fails once the WSDL lacks the message or declares the property itself.
EXCEPTIONS = [
    {
        # The 1.2 specification lists an optional connectorId (int, 0..1) that the pinned
        # ChargePointService WSDL omits from RemoteStartTransactionRequest.
        "id": "1.2-remote-start-transaction-connector-id",
        "version": "1.2",
        "action": "RemoteStartTransaction",
        "message": "request",
        "property": "connectorId",
        "schema": {"type": "integer"},
        "source": "OCPP 1.2 specification (PDF), section 6.22 RemoteStartTransaction.req",
    },
]

SCALARS = {
    "string": {"type": "string"},
    "int": {"type": "integer"},
    "boolean": {"type": "boolean"},
    "dateTime": {"type": "string", "format": "date-time"},
    "anyURI": {"type": "string", "format": "uri"},
}
DECIMAL = {"decimal": {"type": "number"}}

POLICY = "{http://schemas.xmlsoap.org/ws/2004/09/policy}Policy"
ADDRESSING_ACTION = "{http://www.w3.org/2006/05/addressing/wsdl}Action"


def xsd(**rules):
    return {f"{XSD}{name}": rule for name, rule in rules.items()}


def wsdl(**rules):
    """Return the rules of WSDL children, next to the documentation allowed in every node."""
    return {f"{WSDL}{name}": rule for name, rule in {"documentation": None, **rules}.items()}


# Required attributes, optional attributes and children of each construct, by full tag. A
# child has its own rule, or None when its content is not read. XSD annotations are skipped
# wherever they occur in a schema; anything else is refused.
COMPLEX_CONTENT = xsd(sequence="sequence", simpleContent="simpleContent")
GRAMMAR = {
    # The binding and the service describe SOAP, and the policy WS-Addressing.
    "definitions": (
        {"targetNamespace"},
        set(),
        {**wsdl(types="types", message="message", portType="portType", binding=None,
                service=None), POLICY: None},
    ),
    "types": (set(), set(), {**wsdl(), **xsd(schema="schema")}),
    "message": ({"name"}, set(), wsdl(part="part")),
    "part": ({"name", "element"}, set(), wsdl()),
    "portType": ({"name"}, set(), wsdl(operation="operation")),
    "operation": ({"name"}, set(), wsdl(input="input", output="output")),
    "input": ({"message"}, {ADDRESSING_ACTION}, wsdl()),
    "output": ({"message"}, {ADDRESSING_ACTION}, wsdl()),
    "schema": (
        {"targetNamespace", "elementFormDefault"},
        set(),
        xsd(element="global element", complexType="named complexType", simpleType="simpleType"),
    ),
    "global element": ({"name", "type"}, set(), {}),
    "named complexType": ({"name"}, set(), COMPLEX_CONTENT),
    "anonymous complexType": (set(), set(), COMPLEX_CONTENT),
    "sequence": (set(), set(), xsd(element="local element")),
    "local element": (
        {"name"}, {"type", "minOccurs", "maxOccurs"}, xsd(complexType="anonymous complexType"),
    ),
    "simpleContent": (set(), set(), xsd(extension="extension")),
    "extension": ({"base"}, set(), xsd(attribute="attribute")),
    "attribute": ({"name", "type"}, {"use"}, {}),
    "simpleType": ({"name"}, set(), xsd(restriction="restriction")),
    "restriction": (
        {"base"}, set(), xsd(enumeration="facet", maxLength="facet", fractionDigits="facet"),
    ),
    "facet": ({"value"}, set(), {}),
}


def local_name(node):
    """Return the tag, without its namespace when that is XSD or WSDL, for error messages."""
    return node.tag.removeprefix(XSD).removeprefix(WSDL)


def describe(node):
    return " ".join(filter(None, (local_name(node), node.get("name"))))


def xsd_children(node):
    return [child for child in node if child.tag != f"{XSD}annotation"]


def unique(entries, kind, label):
    """Return a dict of (name, value) pairs, refusing a repeated name."""
    result = {}
    for name, value in entries:
        if name in result:
            raise ValueError(f"{label}: duplicate {kind} {name}")
        result[name] = value
    return result


def integer(node, attribute, default, label):
    value = node.get(attribute, default)
    if not re.fullmatch("[0-9]+", value):
        raise ValueError(f"{label}: unsupported {attribute}={value!r} on {describe(node)}")
    return int(value)


def check_no_doctype(data, label):
    def refuse(*_):
        raise ValueError(f"{label}: unsupported document type declaration")

    parser = expat.ParserCreate()
    parser.StartDoctypeDeclHandler = refuse
    parser.Parse(data, True)


def parse_xml(data, label):
    """Return the root and the prefixes in scope of every element, which ElementTree drops."""
    check_no_doctype(data, label)
    scopes = {}
    stack = [{}]
    declared = {}
    for event, value in ET.iterparse(io.BytesIO(data), events=("start-ns", "start", "end")):
        if event == "start-ns":
            declared[value[0]] = value[1]
        elif event == "start":
            stack.append({**stack[-1], **declared})
            scopes[value] = stack[-1]
            declared = {}
            if len(stack) == 2:
                root = value
        else:
            stack.pop()
    return root, scopes


def resolve(node, attribute, scopes, label):
    """Return the namespace and local name of a QName attribute."""
    value = node.get(attribute)
    if value is None:
        raise ValueError(f"{label}: missing attribute {attribute} on {describe(node)}")
    prefix, separator, name = value.partition(":")
    if not separator:
        prefix, name = "", value
    namespace = scopes[node].get(prefix)
    if not namespace:
        raise ValueError(f"{label}: unbound prefix in {attribute}={value!r} on {describe(node)}")
    return namespace, name


def resolve_in(node, attribute, scopes, namespace, declared, label):
    """Return the declaration named by a QName that must belong to a namespace."""
    actual, name = resolve(node, attribute, scopes, label)
    if actual != namespace:
        raise ValueError(
            f"{label}: unknown namespace {actual} in {attribute} on {describe(node)}"
        )
    if name not in declared:
        raise ValueError(f"{label}: unresolved {attribute} {name} on {describe(node)}")
    return declared[name]


def check_grammar(node, rule, label):
    required, optional, children = GRAMMAR[rule]
    if unknown := sorted(node.attrib.keys() - required - optional):
        raise ValueError(
            f"{label}: unsupported attribute {', '.join(unknown)} on {describe(node)}"
        )
    if missing := sorted(required - node.attrib.keys()):
        raise ValueError(f"{label}: missing attribute {', '.join(missing)} on {describe(node)}")
    name = node.get("name")
    if name is not None and not re.fullmatch(r"\S+", name):
        raise ValueError(f"{label}: unsupported name={name!r} on {local_name(node)}")
    # Comments and processing instructions are not parsed, and a tail is content of this node.
    for text in (node.text, *(child.tail for child in node)):
        # XML white space only: other blanks are character data.
        if text := (text or "").strip(" \t\r\n"):
            raise ValueError(f"{label}: unsupported text {text!r} in {describe(node)}")
    for child in node:
        if child.tag in children:
            if children[child.tag]:
                check_grammar(child, children[child.tag], label)
        elif not (node.tag.startswith(XSD) and child.tag == f"{XSD}annotation"):
            # Two namespaces share local names, so a tag of another one is shown in full.
            same = child.tag.rpartition("}")[0] == node.tag.rpartition("}")[0]
            shown = describe(child) if same else child.tag
            raise ValueError(f"{label}: unsupported {shown} in {describe(node)}")


def object_schema(properties, required):
    schema = {"type": "object", "properties": properties}
    # Draft-04 refuses an empty required list.
    if required:
        schema["required"] = required
    schema["additionalProperties"] = False
    return schema


class SchemaReader:
    """Convert the declarations of one XSD schema that follows GRAMMAR, referenced or not."""

    def __init__(self, schema, scopes, label, decimals):
        if schema.get("elementFormDefault") != "qualified":
            raise ValueError(
                f"{label}: unsupported elementFormDefault={schema.get('elementFormDefault')!r}"
            )
        self.scopes = scopes
        self.label = label
        self.scalars = SCALARS | DECIMAL if decimals else SCALARS
        self.namespace = schema.get("targetNamespace")
        declarations = xsd_children(schema)
        elements = [node for node in declarations if node.tag == f"{XSD}element"]
        types = [node for node in declarations if node.tag != f"{XSD}element"]
        self.type_nodes = unique(((node.get("name"), node) for node in types), "type", label)
        self.types = {}
        self.open_types = set()
        for name in self.type_nodes:
            self.named_type(name)
        self.elements = unique(
            ((node.get("name"), self.reference(node, "type")) for node in elements),
            "element", label,
        )

    def fail(self, text):
        raise ValueError(f"{self.label}: {text}")

    def only_child(self, node):
        children = xsd_children(node)
        if len(children) > 1:
            self.fail(f"several constructs in {describe(node)}")
        return children[0] if children else None

    def reference(self, node, attribute):
        namespace, name = resolve(node, attribute, self.scopes, self.label)
        if namespace == XSD_NAMESPACE:
            if name not in self.scalars:
                self.fail(f"unsupported XSD type {name} on {describe(node)}")
            return self.scalars[name]
        if namespace != self.namespace:
            self.fail(f"unknown namespace {namespace} in {attribute} on {describe(node)}")
        return self.named_type(name)

    def named_type(self, name):
        if name in self.types:
            return self.types[name]
        if name not in self.type_nodes:
            self.fail(f"unresolved type {name}")
        if name in self.open_types:
            self.fail(f"recursive type {name}")
        self.open_types.add(name)
        node = self.type_nodes[name]
        convert = self.simple_type if node.tag == f"{XSD}simpleType" else self.complex_type
        self.types[name] = convert(node)
        self.open_types.remove(name)
        return self.types[name]

    def simple_type(self, node):
        restriction = self.only_child(node)
        if restriction is None:
            self.fail(f"no restriction in {describe(node)}")
        namespace, base = resolve(restriction, "base", self.scopes, self.label)
        facets = xsd_children(restriction)
        names = {facet.tag.removeprefix(XSD) for facet in facets}
        if namespace == XSD_NAMESPACE and base == "decimal":
            schema = self.reference(restriction, "base")
            if unknown := sorted(names - {"fractionDigits"}):
                self.fail(f"unsupported {', '.join(unknown)} on decimal in {describe(node)}")
            return schema
        if (namespace, base) != (XSD_NAMESPACE, "string"):
            self.fail(f"unsupported restriction of {base} in {describe(node)}")
        if "fractionDigits" in names:
            self.fail(f"unsupported fractionDigits on string in {describe(node)}")
        schema = {"type": "string"}
        values = [facet for facet in facets if facet.tag == f"{XSD}enumeration"]
        if values:
            schema["enum"] = list(unique(
                ((facet.get("value"), None) for facet in values), "enumeration", self.label
            ))
        lengths = [facet for facet in facets if facet.tag == f"{XSD}maxLength"]
        if len(lengths) > 1:
            self.fail(f"maxLength repeated in {describe(node)}")
        if lengths:
            schema["maxLength"] = integer(lengths[0], "value", None, self.label)
        return schema

    def complex_type(self, node):
        content = self.only_child(node)
        if content is None:
            return object_schema({}, [])
        if content.tag == f"{XSD}simpleContent":
            return self.simple_content(content)
        return self.sequence(content)

    def sequence(self, node):
        entries = []
        required = []
        for element in xsd_children(node):
            name = element.get("name")
            schema = self.element(element)
            minimum = integer(element, "minOccurs", "1", self.label)
            # The bounds only decide whether the property is required and whether it is an
            # array: neither minItems nor maxItems is emitted, so any bound they would
            # carry is refused.
            if element.get("maxOccurs") == "unbounded":
                if minimum > 1:
                    self.fail(f"unsupported minOccurs='{minimum}' on {describe(element)}")
                schema = {"type": "array", "items": schema}
            else:
                maximum = integer(element, "maxOccurs", "1", self.label)
                if maximum != 1 or minimum > 1:
                    self.fail(f"unsupported maxOccurs='{maximum}' on {describe(element)}")
            entries.append((name, schema))
            if minimum:
                required.append(name)
        return object_schema(unique(entries, "property", self.label), required)

    def element(self, node):
        inline = self.only_child(node)
        if (inline is None) != ("type" in node.attrib):
            self.fail(f"{describe(node)} needs either a type or one complexType")
        return self.reference(node, "type") if inline is None else self.complex_type(inline)

    def simple_content(self, node):
        """Map character content to the property value, next to the attributes."""
        extension = self.only_child(node)
        if extension is None:
            self.fail(f"no extension in {describe(node)}")
        base = resolve(extension, "base", self.scopes, self.label)
        if base != (XSD_NAMESPACE, "string"):
            self.fail(f"unsupported extension of {base[1]}")
        entries = [("value", SCALARS["string"])]
        required = ["value"]
        for attribute in xsd_children(extension):
            name = attribute.get("name")
            schema = self.reference(attribute, "type")
            if schema["type"] == "object":
                self.fail(f"{describe(attribute)} has a complex type")
            use = attribute.get("use", "optional")
            if use not in ("optional", "required"):
                self.fail(f"unsupported use={use!r} on {describe(attribute)}")
            entries.append((name, schema))
            if use == "required":
                required.append(name)
        return object_schema(unique(entries, "property", self.label), required)


def only(root, path, label):
    nodes = root.findall(path)
    if len(nodes) != 1:
        raise ValueError(
            f"{label}: expected exactly one {path.rpartition('}')[2]} in {describe(root)}, "
            f"got {len(nodes)}"
        )
    return nodes[0]


def message_schema(reference, messages, reader, scopes, namespace, label):
    """Follow an operation input or output to the schema of its only message part."""
    message = resolve_in(reference, "message", scopes, namespace, messages, label)
    part = only(message, f"{WSDL}part", label)
    schema = resolve_in(part, "element", scopes, reader.namespace, reader.elements, label)
    if schema["type"] != "object":
        raise ValueError(f"{label}: the element of {describe(part)} is not a complex type")
    return {"$schema": DRAFT_04, **schema}


def derive_service(data, label, *, decimals=False):
    """Return {action: {"request": schema, "response": schema}} of a WSDL, in WSDL order.

    decimals maps xs:decimal restrictions to number and drops fractionDigits. No derived
    version uses them: it only serves the calibration against OCPP 1.6.
    """
    root, scopes = parse_xml(data, label)
    if root.tag != f"{WSDL}definitions":
        raise ValueError(f"{label}: {root.tag} is not a WSDL definitions element")
    check_grammar(root, "definitions", label)
    namespace = root.get("targetNamespace")
    types = only(root, f"{WSDL}types", label)
    reader = SchemaReader(only(types, f"{XSD}schema", label), scopes, label, decimals)
    messages = unique(
        ((node.get("name"), node) for node in root.findall(f"{WSDL}message")), "message", label
    )
    # SOAP headers are declared by the binding, so they are not reached from here.
    operations = only(root, f"{WSDL}portType", label).findall(f"{WSDL}operation")
    if not operations:
        raise ValueError(f"{label}: no operation in portType")
    actions = []
    for operation in operations:
        steps = [node for node in operation if node.tag != f"{WSDL}documentation"]
        if [node.tag for node in steps] != [f"{WSDL}input", f"{WSDL}output"]:
            names = [local_name(node) for node in steps]
            raise ValueError(
                f"{label}: unsupported {', '.join(names) or 'empty content'} in "
                f"{describe(operation)}, expected input then output"
            )
        schemas = [
            message_schema(node, messages, reader, scopes, namespace, label) for node in steps
        ]
        actions.append((operation.get("name"), dict(zip(("request", "response"), schemas))))
    return unique(actions, "operation", label)


def serialise(schema):
    """Return the bytes of a schema, with keys, properties and enums in their own order."""
    return (json.dumps(schema, indent=2, ensure_ascii=False) + "\n").encode()


def merge_services(services):
    """Merge {receiver: actions}, adding to each action the receivers that declare it."""
    merged = {}
    for receiver, actions in services.items():
        for action, schemas in actions.items():
            if action not in merged:
                merged[action] = {**schemas, "receivers": [receiver]}
                continue
            known = merged[action]
            for message, schema in schemas.items():
                # Compared as written, so that neither service decides the bytes.
                if serialise(known[message]) != serialise(schema):
                    raise ValueError(
                        f"{action} {message} differs between {known['receivers'][0]} and {receiver}"
                    )
            known["receivers"].append(receiver)
    return merged


def apply_exceptions(version, actions, exceptions):
    """Return the actions with a version's exceptions and the ids applied per message."""
    actions = dict(actions)
    applied = {}
    for exception in exceptions:
        if exception["version"] != version:
            continue
        action, message = exception["action"], exception["message"]
        schema = actions.get(action, {}).get(message)
        if schema is None:
            raise ValueError(f"Exception {exception['id']}: {action} {message} is absent")
        name = exception["property"]
        if name in schema["properties"]:
            raise ValueError(f"Exception {exception['id']}: {action} {message} already has {name}")
        properties = {**schema["properties"], name: exception["schema"]}
        actions[action] = {**actions[action], message: {**schema, "properties": properties}}
        applied[(action, message)] = exception["id"]
    return actions, applied


def read_services(release, archive_directory):
    """Return {receiver: bytes} of a release's WSDLs after verifying every digest."""
    data = AUDIT.archive_bytes(release["archive"], archive_directory)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return {
            receiver: AUDIT.archive_member(archive, document)
            for receiver, document in sorted(release["soapServices"].items())
        }


def check_actions(version, services, inventory):
    """Compare the actions of each service with the reviewed inventory."""
    [binding] = [
        binding for binding in inventory["bindings"]
        if (binding["version"], binding["binding"]) == (version, "soap")
    ]
    expected = binding["receivingServices"]
    for receiver, actions in services.items():
        missing = sorted(set(expected[receiver]) - actions.keys())
        unexpected = sorted(actions.keys() - set(expected[receiver]))
        if missing or unexpected:
            raise ValueError(
                f"OCPP {version} {receiver} actions differ from the inventory: "
                f"missing {missing}, unexpected {unexpected}"
            )


def derive_release(release, archive_directory, *, inventory=None, exceptions=EXCEPTIONS):
    """Return the derived files of a release, sorted by path, each with its provenance."""
    version = release["version"]
    if version not in RELEASES:
        raise ValueError(f"No derived schemas for OCPP {version}")
    # Refuses, among others, services other than the two known receivers.
    AUDIT.check_release_keys(release)
    if inventory is None:
        inventory = json.loads(AUDIT.INVENTORY.read_text())
    directory, count = RELEASES[version]
    documents = release["soapServices"]
    services = {
        receiver: derive_service(data, documents[receiver]["path"])
        for receiver, data in read_services(release, archive_directory).items()
    }
    check_actions(version, services, inventory)
    actions, applied = apply_exceptions(version, merge_services(services), exceptions)
    files = {}
    for action, entry in actions.items():
        for message, suffix in (("request", ""), ("response", "Response")):
            path = f"{directory}/{action}{suffix}.json"
            files[path] = {
                "path": path,
                "data": serialise(entry[message]),
                "version": version,
                "archive": {key: release["archive"][key] for key in ("file", "sha256")},
                "members": [documents[receiver] for receiver in entry["receivers"]],
            }
            if (action, message) in applied:
                files[path]["exception"] = applied[(action, message)]
    if len(files) != count:
        raise ValueError(f"Expected {count} schemas for {version}, got {len(files)}")
    return sorted(files.values(), key=lambda file: file["path"])


def derive_all(manifest, archive_directory):
    releases = [
        release for release in manifest["releases"] if release["version"] in AUDIT.LEGACY_VERSIONS
    ]
    if sorted(release["version"] for release in releases) != sorted(RELEASES):
        raise ValueError(f"The manifest must list exactly {sorted(RELEASES)} as legacy releases")
    return [file for release in releases for file in derive_release(release, archive_directory)]


def derived_manifest(files):
    """Return the manifest of the derived files, sorted by path from the repository root."""
    entries = []
    for file in sorted(files, key=lambda file: file["path"]):
        entry = {
            "path": f"{DIRECTORY}/{file['path']}",
            "sha256": hashlib.sha256(file["data"]).hexdigest(),
            "size": len(file["data"]),
            "version": file["version"],
            "archive": file["archive"],
            "members": file["members"],
            "generator": GENERATOR,
        }
        if "exception" in file:
            entry["exception"] = file["exception"]
        entries.append(entry)
    return {"formatVersion": 1, "files": entries}


def manifest_file(files):
    """Return the manifest as a generated file, in the style of the vendored one."""
    text = json.dumps(derived_manifest(files), indent=2, sort_keys=True) + "\n"
    return {"path": "manifest.json", "data": text.encode()}


def write_files(files, directory):
    for file in files:
        target = directory / file["path"]
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(file["data"])


def check_files(files, directory):
    """Fail with the name of every missing, extra or differing file."""
    expected = {file["path"]: file["data"] for file in files}
    present = {
        path.relative_to(directory).as_posix(): path
        for path in directory.rglob("*")
        if not path.is_dir()
    }
    for name in ROOT_FILES:
        present.pop(name, None)
    problems = [f"missing {name}" for name in expected.keys() - present.keys()]
    problems += [f"extra {name}" for name in present.keys() - expected.keys()]
    problems += [
        f"differing {name}"
        for name in expected.keys() & present.keys()
        if present[name].read_bytes() != expected[name]
    ]
    if problems:
        raise ValueError("\n".join([f"{directory} is out of date:", *sorted(problems)]))


def main(arguments=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive-dir", type=Path, help="Use saved ZIPs; otherwise fetch from OCA.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Compare the files (default).")
    mode.add_argument("--write", action="store_true", help="Regenerate the files.")
    args = parser.parse_args(arguments)
    schemas = derive_all(json.loads(AUDIT.MANIFEST.read_text()), args.archive_dir)
    files = [*schemas, manifest_file(schemas)]
    if args.write:
        write_files(files, OUTPUT)
    # Also after writing: a stale file is reported, never deleted.
    check_files(files, OUTPUT)
    print(f"{'Wrote' if args.write else 'Verified'} {len(schemas)} derived schemas")


if __name__ == "__main__":
    main()
