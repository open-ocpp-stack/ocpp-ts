"""Tests of derive-legacy-schemas.py on synthetic WSDLs, without OCA files or network."""

import contextlib
import hashlib
import importlib.util
import io
import json
import re
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
SCRIPT = Path(__file__).resolve().with_name("derive-legacy-schemas.py")
SPEC = importlib.util.spec_from_file_location("derive_legacy_schemas", SCRIPT)
derive = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(derive)

TARGET = "urn:test:service"
DRAFT_04 = "http://json-schema.org/draft-04/schema#"


def message(name, part=None, content=None):
    if content is None:
        content = f'<w:part name="parameters" element="t:{part}"/>'
    return f'<w:message name="{name}">{content}</w:message>'


def operation(action, content=None):
    if content is None:
        content = (
            f'<w:input message="t:{action}Input"/><w:output message="t:{action}Output"/>'
        )
    return f'<w:operation name="{action}">{content}</w:operation>'


def wsdl(
    request="", response="", *, actions=("Ping",), types="", target=TARGET,
    schema='elementFormDefault="qualified"', messages=None, operations=None, extra="",
    doctype="", root="", types_attributes="", beside_schema="", port_attributes='name="Port"',
):
    """Return a WSDL whose first action carries the given complexType contents."""
    declarations = ""
    for index, action in enumerate(actions):
        for suffix, body in (("Request", request), ("Response", response)):
            declarations += (
                f'<s:element name="{action}{suffix}Root" type="t:{action}{suffix}"/>'
                f'<s:complexType name="{action}{suffix}">{"" if index else body}</s:complexType>'
            )
    if messages is None:
        messages = "".join(
            message(f"{action}Input", f"{action}RequestRoot")
            + message(f"{action}Output", f"{action}ResponseRoot")
            for action in actions
        )
    if operations is None:
        operations = "".join(operation(action) for action in actions)
    return (
        f'<?xml version="1.0"?>{doctype}'
        '<w:definitions xmlns:w="http://schemas.xmlsoap.org/wsdl/"'
        f' xmlns:s="http://www.w3.org/2001/XMLSchema" xmlns:t="{target}"'
        f' targetNamespace="{target}" {root}><w:types {types_attributes}>'
        f'<s:schema targetNamespace="{target}" {schema}>{declarations}{types}'
        f"</s:schema>{beside_schema}</w:types>{messages}"
        f"<w:portType {port_attributes}>{operations}</w:portType>{extra}"
        "</w:definitions>"
    ).encode()


def sequence(*elements):
    return f"<s:sequence>{''.join(elements)}</s:sequence>"


def element(name="field", kind="s:string", attributes=""):
    return f'<s:element name="{name}" type="{kind}" {attributes}/>'


def simple_type(content, name="Kind"):
    return f'<s:simpleType name="{name}">{content}</s:simpleType>'


def restriction(facets, base="s:string"):
    return f'<s:restriction base="{base}">{facets}</s:restriction>'


def simple_content(attributes="", base="s:string"):
    return (
        f'<s:simpleContent><s:extension base="{base}">{attributes}</s:extension></s:simpleContent>'
    )


def inline(content):
    return f'<s:element name="field"><s:complexType>{content}</s:complexType></s:element>'


def obj(properties, required=()):
    schema = {"type": "object", "properties": properties}
    if required:
        schema["required"] = list(required)
    return {**schema, "additionalProperties": False}


def request_of(data, **options):
    return derive.derive_service(data, "test.wsdl", **options)["Ping"]["request"]


def field_of(data, **options):
    return request_of(data, **options)["properties"]["field"]


class SupportedConstructs(unittest.TestCase):
    def test_follows_operations_in_wsdl_order_through_messages_and_elements(self):
        # The names of messages, elements and types are unrelated to the operation's.
        data = wsdl(
            actions=("Zeta", "Alpha"),
            types='<s:element name="odd" type="t:Odd"/><s:complexType name="Odd">'
            + sequence(element("other")) + "</s:complexType>",
            messages=message("M1", "odd") + message("M2", "AlphaResponseRoot"),
            operations="".join(
                operation(name, '<w:input message="t:M1"/><w:output message="t:M2"/>')
                for name in ("Zeta", "Alpha")
            ),
        )
        actions = derive.derive_service(data, "test.wsdl")
        self.assertEqual(list(actions), ["Zeta", "Alpha"])
        self.assertEqual(
            actions["Zeta"]["request"],
            {"$schema": DRAFT_04, **obj({"other": {"type": "string"}}, ["other"])},
        )
        self.assertEqual(actions["Zeta"]["response"], {"$schema": DRAFT_04, **obj({})})

    def test_omitted_occurrence_bounds_mean_one(self):
        self.assertEqual(
            request_of(wsdl(sequence(element()))),
            {"$schema": DRAFT_04, **obj({"field": {"type": "string"}}, ["field"])},
        )

    def test_min_occurs_zero_is_optional(self):
        data = wsdl(sequence(element(attributes='minOccurs="0" maxOccurs="1"')))
        self.assertNotIn("required", request_of(data))

    def test_optional_array(self):
        data = wsdl(sequence(element(attributes='minOccurs="0" maxOccurs="unbounded"')))
        self.assertEqual(
            request_of(data),
            {"$schema": DRAFT_04, **obj({"field": {"type": "array", "items": {"type": "string"}}})},
        )

    def test_required_array_has_no_min_items(self):
        data = wsdl(sequence(element(attributes='minOccurs="1" maxOccurs="unbounded"')))
        self.assertEqual(request_of(data)["required"], ["field"])
        self.assertEqual(field_of(data), {"type": "array", "items": {"type": "string"}})

    def test_inline_simple_content_with_attribute_use(self):
        attributes = (
            '<s:attribute name="plain" type="s:string"/>'
            '<s:attribute name="free" type="t:Kind" use="optional"/>'
            '<s:attribute name="needed" type="s:int" use="required"/>'
        )
        data = wsdl(
            sequence(inline(simple_content(attributes))),
            types=simple_type(restriction('<s:enumeration value="A"/>')),
        )
        self.assertEqual(
            field_of(data),
            obj(
                {
                    "value": {"type": "string"},
                    "plain": {"type": "string"},
                    "free": {"type": "string", "enum": ["A"]},
                    "needed": {"type": "integer"},
                },
                ["value", "needed"],
            ),
        )

    def test_named_simple_type_enum_keeps_xsd_order(self):
        facets = '<s:enumeration value="B"/><s:enumeration value="A"/>'
        data = wsdl(
            sequence(element(kind="t:Kind")), types=simple_type(restriction(facets))
        )
        self.assertEqual(field_of(data), {"type": "string", "enum": ["B", "A"]})

    def test_max_length(self):
        data = wsdl(
            sequence(element(kind="t:Kind")),
            types=simple_type(restriction('<s:maxLength value="20"/>')),
        )
        self.assertEqual(field_of(data), {"type": "string", "maxLength": 20})

    def test_empty_complex_type_without_sequence(self):
        self.assertEqual(request_of(wsdl("")), {"$schema": DRAFT_04, **obj({})})

    def test_empty_complex_type_with_empty_sequence(self):
        self.assertEqual(request_of(wsdl(sequence())), {"$schema": DRAFT_04, **obj({})})

    def test_nested_complex_type_is_inlined_each_time(self):
        types = (
            '<s:complexType name="Nested">' + sequence(element("leaf", "s:int"))
            + "</s:complexType>"
        )
        data = wsdl(sequence(element("a", "t:Nested"), element("b", "t:Nested")), types=types)
        nested = obj({"leaf": {"type": "integer"}}, ["leaf"])
        self.assertEqual(request_of(data)["properties"], {"a": nested, "b": nested})

    def test_scalars(self):
        scalars = {
            "string": {"type": "string"},
            "int": {"type": "integer"},
            "boolean": {"type": "boolean"},
            "dateTime": {"type": "string", "format": "date-time"},
            "anyURI": {"type": "string", "format": "uri"},
        }
        data = wsdl(sequence(*(element(name, f"s:{name}") for name in scalars)))
        self.assertEqual(request_of(data)["properties"], scalars)

    def test_annotations_are_dropped(self):
        note = '<s:annotation id="n"><s:documentation><b>Text</b></s:documentation></s:annotation>'
        data = wsdl(
            note + sequence(note, f'<s:element name="field" type="t:Kind">{note}</s:element>'),
            types=note + simple_type(
                note + restriction(f'{note}<s:enumeration value="A">{note}</s:enumeration>')
            ),
        )
        self.assertEqual(field_of(data), {"type": "string", "enum": ["A"]})
        self.assertNotIn(b"Text", derive.serialise(request_of(data)))

    def test_prefixes_are_resolved_by_namespace(self):
        plain = wsdl(sequence(element("field", "t:Kind")), types=simple_type(restriction("")))
        # The usual XSD prefix now names the service, so only the binding can tell them apart.
        renamed = re.sub(rb'([</"]|xmlns:)s(?=[:=])', rb"\1q", plain)
        renamed = re.sub(rb'("|xmlns:)t(?=[:=])', rb"\1s", renamed)
        self.assertIn(b'type="s:Kind"', renamed)
        self.assertEqual(request_of(renamed), request_of(plain))

    def test_default_namespace_and_inner_rebinding(self):
        data = wsdl(sequence('<element xmlns="http://www.w3.org/2001/XMLSchema" name="field"'
                             ' type="string"/>',
                             f'<s:element xmlns:t2="{TARGET}" name="other" type="t2:Kind"/>'),
                    types=simple_type(restriction("")))
        self.assertEqual(list(request_of(data)["properties"]), ["field", "other"])

    def test_inner_prefix_does_not_leak_to_the_next_element(self):
        data = wsdl(sequence(f'<s:element xmlns:t2="{TARGET}" name="a" type="t2:Kind"/>',
                             element("b", "t2:Kind")), types=simple_type(restriction("")))
        with self.assertRaisesRegex(ValueError, "unbound prefix in type='t2:Kind'"):
            request_of(data)

    def test_soap_header_messages_are_not_converted(self):
        data = wsdl(
            types='<s:element name="identity" type="s:string"/>',
            messages=message("PingInput", "PingRequestRoot")
            + message("PingOutput", "PingResponseRoot") + message("Header", "identity"),
            extra='<w:binding name="B" type="t:Port"><w:operation name="Ping"/></w:binding>',
        )
        self.assertEqual(list(derive.derive_service(data, "test.wsdl")), ["Ping"])

    def test_wsdl_content_of_the_pinned_files_that_is_not_followed(self):
        addressing = 'xmlns:a="http://www.w3.org/2006/05/addressing/wsdl" a:Action="/Ping"'
        data = wsdl(
            operations=operation("Ping", f'<w:input {addressing} message="t:PingInput"/>'
                                 f'<w:output {addressing} message="t:PingOutput"/>'),
            extra='<p:Policy xmlns:p="http://schemas.xmlsoap.org/ws/2004/09/policy"><p:All/>'
            '</p:Policy><w:service name="S"><w:port name="P" binding="t:B"/></w:service>',
        )
        self.assertEqual(request_of(data), {"$schema": DRAFT_04, **obj({})})

    def test_wsdl_documentation_is_ignored(self):
        note = "<w:documentation>Text</w:documentation>"
        data = wsdl(beside_schema=note, extra=note, messages=message(
            "PingInput", content=f'{note}<w:part name="a" element="t:PingRequestRoot">{note}</w:part>'
        ) + OUT_MESSAGE, operations=note + operation(
            "Ping", f'<w:input message="t:PingInput">{note}</w:input>{OUTPUT}'
        ))
        self.assertEqual(request_of(data), {"$schema": DRAFT_04, **obj({})})

    def test_documentation_between_the_steps_of_an_operation_is_ignored(self):
        note = "<w:documentation>Text</w:documentation>"
        data = wsdl(**port(note + INPUT + note + OUTPUT + note))
        self.assertEqual(request_of(data), {"$schema": DRAFT_04, **obj({})})

    def test_comments_and_processing_instructions_are_ignored(self):
        data = wsdl(sequence("<!-- Text --><?p Text?>\n", element(), "<!-- Text -->"))
        self.assertEqual(field_of(data), {"type": "string"})

    def test_decimal_is_an_explicit_opt_in(self):
        facets = restriction('<s:fractionDigits value="1"/>', "s:decimal")
        data = wsdl(sequence(element(kind="t:Kind")), types=simple_type(facets))
        self.assertEqual(field_of(data, decimals=True), {"type": "number"})
        with self.assertRaisesRegex(ValueError, "unsupported XSD type decimal"):
            field_of(data)

    def test_decimal_opt_in_accepts_no_other_facet(self):
        facets = restriction('<s:enumeration value="1"/>', "s:decimal")
        with self.assertRaisesRegex(ValueError, "enumeration on decimal in simpleType Kind"):
            request_of(wsdl(types=simple_type(facets)), decimals=True)

    def test_refuses_a_document_other_than_a_wsdl(self):
        data = wsdl().replace(b"w:definitions", b"w:description")
        with self.assertRaisesRegex(ValueError, "description is not a WSDL definitions"):
            derive.derive_service(data, "test.wsdl")

    def test_serialisation_is_deterministic(self):
        schema = {"$schema": DRAFT_04, **obj({"b": {"type": "string"}, "a": {}}, ["b"])}
        data = derive.serialise(schema)
        self.assertTrue(data.startswith(b'{\n  "$schema": "'))
        self.assertTrue(data.endswith(b"}\n"))
        self.assertNotIn(b"\r", data)
        self.assertEqual(
            list(json.loads(data)),
            ["$schema", "type", "properties", "required", "additionalProperties"],
        )
        self.assertEqual(list(json.loads(data)["properties"]), ["b", "a"])


def port(content):
    return {"operations": operation("Ping", content)}


INPUT = '<w:input message="t:PingInput"/>'
OUTPUT = '<w:output message="t:PingOutput"/>'
OUT_MESSAGE = message("PingOutput", "PingResponseRoot")
BASE_ENUM = '<s:enumeration value="A"/>'
# Every construct whose name is read: its tag, and arguments of wsdl() giving it a name.
NAMED = {
    "global_element": ("element", lambda name: {"types": f'<s:element name="{name}" type="s:int"/>'}),
    "local_element": ("element", lambda name: {"request": sequence(element(name))}),
    "complex_type": ("complexType", lambda name: {"types": f'<s:complexType name="{name}"/>'}),
    "simple_type": ("simpleType", lambda name: {"types": simple_type(restriction(""), name)}),
    "attribute": (
        "attribute",
        lambda name: {"request": simple_content(f'<s:attribute name="{name}" type="s:string"/>')},
    ),
    "message": ("message", lambda name: {"extra": message(name, "PingRequestRoot")}),
    "part": (
        "part",
        lambda name: {"messages": message(
            "PingInput", content=f'<w:part name="{name}" element="t:PingRequestRoot"/>'
        ) + OUT_MESSAGE},
    ),
    "port_type": ("portType", lambda name: {"port_attributes": f'name="{name}"'}),
    "operation": ("operation", lambda name: {"operations": operation(name, INPUT + OUTPUT)}),
}
# Name of the refusal: arguments of wsdl(), text the error names.
REFUSALS = {
    "choice": ({"request": "<s:choice/>"}, "choice in complexType PingRequest"),
    "all": ({"request": "<s:all/>"}, "all in complexType PingRequest"),
    "complex_content": ({"request": "<s:complexContent/>"}, "complexContent in complexType"),
    "attribute_of_sequence_type": (
        {"request": sequence() + '<s:attribute name="a" type="s:string"/>'},
        "attribute a in complexType PingRequest",
    ),
    "any_attribute": ({"request": "<s:anyAttribute/>"}, "anyAttribute in complexType"),
    "attribute_group": ({"request": '<s:attributeGroup ref="t:G"/>'}, "attributeGroup in complex"),
    "group": ({"request": '<s:group ref="t:G"/>'}, "group in complexType"),
    "global_group": ({"types": '<s:group name="G"/>'}, "group G in schema"),
    "any": ({"request": sequence("<s:any/>")}, "any in sequence"),
    "nested_sequence": ({"request": sequence(sequence())}, "sequence in sequence"),
    "two_sequences": ({"request": sequence() * 2}, "several constructs in complexType PingReq"),
    "import": ({"types": '<s:import namespace="urn:x"/>'}, "import in schema"),
    "include": ({"types": '<s:include schemaLocation="x"/>'}, "include in schema"),
    "inline_simple_type": (
        {"request": sequence(
            f'<s:element name="field"><s:simpleType>{restriction("")}</s:simpleType></s:element>')},
        "simpleType in element field",
    ),
    "element_without_type": (
        {"request": sequence('<s:element name="field"/>')}, "either a type or one complexType",
    ),
    "element_with_two_types": (
        {"request": sequence('<s:element name="field" type="s:int"><s:complexType/></s:element>')},
        "either a type or one complexType",
    ),
    "list": ({"types": simple_type('<s:list itemType="s:int"/>')}, "list in simpleType Kind"),
    "union": ({"types": simple_type("<s:union/>")}, "union in simpleType Kind"),
    "pattern": ({"types": simple_type(restriction('<s:pattern value="x"/>'))},
                "pattern in restriction"),
    "min_length": ({"types": simple_type(restriction('<s:minLength value="1"/>'))},
                   "minLength in restriction"),
    "unknown_facet": ({"types": simple_type(restriction('<s:whiteSpace value="collapse"/>'))},
                      "whiteSpace in restriction"),
    "fraction_digits_of_string": (
        {"types": simple_type(restriction('<s:fractionDigits value="1"/>'))},
        "fractionDigits on string",
    ),
    "repeated_max_length": (
        {"types": simple_type(restriction('<s:maxLength value="1"/>' * 2))}, "maxLength repeated",
    ),
    "bad_max_length": ({"types": simple_type(restriction('<s:maxLength value="-1"/>'))},
                       "value='-1' on maxLength"),
    "restriction_of_int": ({"types": simple_type(restriction("", "s:int"))},
                           "restriction of int"),
    "restriction_of_named_type": (
        {"types": simple_type(restriction(""), "Base") + simple_type(restriction("", "t:Base"))},
        "restriction of Base",
    ),
    "restriction_of_foreign_string": (
        {"types": '<s:simpleType name="K" xmlns:f="urn:f">' + restriction("", "f:string")
         + "</s:simpleType>"},
        "restriction of string in simpleType K",
    ),
    "simple_type_without_restriction": ({"types": simple_type("")}, "no restriction in simpleType"),
    "simple_content_without_extension": (
        {"request": "<s:simpleContent/>"}, "no extension in simpleContent",
    ),
    "simple_content_restriction": (
        {"request": f'<s:simpleContent>{restriction("")}</s:simpleContent>'},
        "restriction in simpleContent",
    ),
    "simple_content_of_int": ({"request": simple_content(base="s:int")}, "extension of int"),
    "any_attribute_of_extension": (
        {"request": simple_content("<s:anyAttribute/>")}, "anyAttribute in extension",
    ),
    "simple_content_value_collision": (
        {"request": simple_content('<s:attribute name="value" type="s:string"/>')},
        "duplicate property value",
    ),
    "attribute_of_complex_type": (
        {"types": '<s:complexType name="C"/>',
         "request": simple_content('<s:attribute name="a" type="t:C"/>')},
        "attribute a has a complex type",
    ),
    "attribute_prohibited": (
        {"request": simple_content('<s:attribute name="a" type="s:string" use="prohibited"/>')},
        "use='prohibited'",
    ),
    **{
        f"attribute_{name}": (
            {"request": simple_content(f'<s:attribute name="a" type="s:string" {name}="x"/>')},
            f"{name} on attribute a",
        )
        for name in ("default", "fixed", "form")
    },
    **{
        f"element_{name}": (
            {"request": sequence(element(attributes=f'{name}="{value}"'))},
            f"{name} on element field",
        )
        for name, value in {
            "nillable": "true", "default": "x", "fixed": "x", "ref": "t:x", "abstract": "true",
            "substitutionGroup": "t:x", "form": "unqualified",
        }.items()
    },
    "element_ref_alone": ({"request": sequence('<s:element ref="t:x"/>')}, "ref on element"),
    "foreign_attribute": (
        {"request": sequence(element(attributes='xmlns:f="urn:f" f:extra="1"'))},
        "{urn:f}extra on element field",
    ),
    "foreign_element": ({"request": '<f:x xmlns:f="urn:f"/>'}, "{urn:f}x in complexType"),
    **{
        f"foreign_{name}": (
            {"request": f'<f:{name} xmlns:f="urn:f"/>'}, f"{{urn:f}}{name} in complexType",
        )
        for name in ("sequence", "annotation")
    },
    "global_element_bounds": (
        {"types": '<s:element name="g" type="s:int" minOccurs="0"/>'}, "minOccurs on element g",
    ),
    **{
        f"global_element_{name}": (
            {"types": f'<s:element name="g" type="s:int" {name}="{value}"/>'},
            f"{name} on element g",
        )
        for name, value in {
            "abstract": "true", "substitutionGroup": "t:x", "nillable": "true", "default": "1",
            "fixed": "1",
        }.items()
    },
    "anonymous_type_mixed": (
        {"request": sequence(
            '<s:element name="field"><s:complexType mixed="true"/></s:element>')},
        "mixed on complexType",
    ),
    "type_mixed": ({"types": '<s:complexType name="C" mixed="true"/>'}, "mixed on complexType C"),
    "type_abstract": ({"types": '<s:complexType name="C" abstract="true"/>'},
                      "abstract on complexType C"),
    "simple_type_final": (
        {"types": f'<s:simpleType name="K" final="list">{restriction("")}</s:simpleType>'},
        "final on simpleType K",
    ),
    "facet_fixed": (
        {"types": simple_type(restriction('<s:maxLength value="1" fixed="true"/>'))},
        "fixed on maxLength",
    ),
    "sequence_min_occurs": ({"request": '<s:sequence minOccurs="0"/>'}, "minOccurs on sequence"),
    "sequence_max_occurs": ({"request": '<s:sequence maxOccurs="2"/>'}, "maxOccurs on sequence"),
    "bad_min_occurs": ({"request": sequence(element(attributes='minOccurs="x"'))},
                       "minOccurs='x'"),
    "bad_max_occurs": ({"request": sequence(element(attributes='maxOccurs="many"'))},
                       "maxOccurs='many'"),
    "finite_max_occurs": (
        {"request": sequence(element(attributes='minOccurs="0" maxOccurs="2"'))},
        "maxOccurs='2' on element field",
    ),
    "finite_required_max_occurs": (
        {"request": sequence(element(attributes='minOccurs="2" maxOccurs="3"'))},
        "maxOccurs='3' on element field",
    ),
    "max_occurs_below_min_occurs": (
        {"request": sequence(element(attributes='minOccurs="2" maxOccurs="1"'))}, "maxOccurs='1'",
    ),
    "several_min_occurs": (
        {"request": sequence(element(attributes='minOccurs="2" maxOccurs="unbounded"'))},
        "minOccurs='2' on element field",
    ),
    "zero_max_occurs": (
        {"request": sequence(element(attributes='minOccurs="0" maxOccurs="0"'))}, "maxOccurs='0'",
    ),
    "form_unqualified": ({"schema": 'elementFormDefault="unqualified"'},
                         "elementFormDefault='unqualified'"),
    "form_omitted": ({"schema": ""}, "missing attribute elementFormDefault on schema"),
    "schema_attribute": (
        {"schema": 'elementFormDefault="qualified" attributeFormDefault="qualified"'},
        "attributeFormDefault on schema",
    ),
    "recursive_type": (
        {"types": '<s:complexType name="C">' + sequence(element(kind="t:C")) + "</s:complexType>"},
        "recursive type C",
    ),
    "duplicate_type": (
        {"types": '<s:complexType name="Kind"/>' + simple_type(restriction(""))},
        "duplicate type Kind",
    ),
    "duplicate_global_element": (
        {"types": '<s:element name="PingRequestRoot" type="s:int"/>'},
        "duplicate element PingRequestRoot",
    ),
    "duplicate_property": ({"request": sequence(element(), element())},
                           "duplicate property field"),
    "duplicate_enumeration": ({"types": simple_type(restriction(BASE_ENUM * 2))},
                              "duplicate enumeration A"),
    "unknown_scalar": ({"request": sequence(element(kind="s:float"))},
                       "unsupported XSD type float"),
    "decimal": ({"request": sequence(element(kind="s:decimal"))}, "unsupported XSD type decimal"),
    "unresolved_type": ({"request": sequence(element(kind="t:Nope"))}, "unresolved type Nope"),
    "unbound_prefix": ({"request": sequence(element(kind="zz:Kind"))}, "type='zz:Kind'"),
    "unprefixed_without_default": ({"request": sequence(element(kind="string"))},
                                   "type='string'"),
    "unknown_namespace": (
        {"request": sequence(element(kind="f:Kind", attributes='xmlns:f="urn:f"'))},
        "unknown namespace urn:f",
    ),
    "unreferenced_declaration": (
        {"types": '<s:element name="unused" type="t:Nope"/>'}, "unresolved type Nope",
    ),
    "two_schemas": (
        {"types": '</s:schema><s:schema targetNamespace="urn:x" elementFormDefault="qualified">'},
        "exactly one schema",
    ),
    "wsdl_import": ({"extra": '<w:import namespace="urn:x" location="x"/>'},
                    "import in definitions"),
    "two_port_types": ({"extra": '<w:portType name="Other"/>'}, "exactly one portType"),
    "no_operation": ({"operations": ""}, "no operation"),
    "duplicate_operation": ({"operations": operation("Ping") * 2}, "duplicate operation Ping"),
    "fault": (port(INPUT + OUTPUT + '<w:fault name="f" message="t:X"/>'),
              "fault f in operation Ping"),
    "one_way": (port(INPUT), "input in operation Ping"),
    "solicit_response": (port(OUTPUT + INPUT), "output, input in operation Ping"),
    "missing_message": (port('<w:input message="t:Nope"/>' + OUTPUT), "unresolved message Nope"),
    "message_namespace": (port('<w:input message="s:PingInput"/>' + OUTPUT), "unknown namespace"),
    "duplicate_message": ({"messages": OUT_MESSAGE * 2}, "duplicate message PingOutput"),
    "multi_part": (
        {"messages": message("PingInput", content='<w:part name="a" element="t:PingRequestRoot"/>'
                             '<w:part name="b" element="t:PingRequestRoot"/>') + OUT_MESSAGE},
        "exactly one part in message PingInput",
    ),
    "type_part": (
        {"messages": message("PingInput", content='<w:part name="a" type="t:PingRequest"/>')
         + OUT_MESSAGE},
        "type on part a",
    ),
    "part_without_element": (
        {"messages": message("PingInput", content='<w:part name="a"/>') + OUT_MESSAGE},
        "missing attribute element on part a",
    ),
    "missing_element": (
        {"messages": message("PingInput", "Nope") + OUT_MESSAGE}, "unresolved element Nope",
    ),
    "scalar_root": (
        {"types": '<s:element name="scalar" type="s:string"/>',
         "messages": message("PingInput", "scalar") + OUT_MESSAGE},
        "the element of part parameters is not a complex type",
    ),
    **{
        f"{place}_text": (arguments, f"text 'loose' in {text}")
        for place, (arguments, text) in {
            "schema": ({"types": "loose"}, "schema"),
            "type": ({"request": "loose"}, "complexType PingRequest"),
            "sequence": ({"request": sequence("loose")}, "sequence"),
            "tail": ({"request": sequence(element()) + "loose"}, "complexType PingRequest"),
            # The annotation itself is skipped, what follows it is not.
            "annotation_tail": (
                {"request": sequence("<s:annotation/>loose")}, "sequence",
            ),
            "comment_tail": ({"request": sequence("<!-- c -->loose")}, "sequence"),
            "facet": (
                {"types": simple_type(restriction('<s:maxLength value="1">loose</s:maxLength>'))},
                "maxLength",
            ),
            "types": ({"beside_schema": "loose"}, "types"),
            "operation": (port(INPUT + "loose" + OUTPUT), "operation Ping"),
            "definitions": ({"extra": "loose"}, "definitions"),
        }.items()
    },
    # No-break space is not XML white space.
    "no_break_space_text": ({"request": sequence("&#160;")}, "text '\\xa0' in sequence"),
    **{
        f"{kind}_name_{index}": (build(value), f"name={value!r} on {tag}")
        for kind, (tag, build) in NAMED.items()
        for index, value in enumerate(("", " ", " e ", "a b", "e\u00a0"))
    },
    "xsd_2000_schema": (
        {"beside_schema": '<f:schema xmlns:f="http://www.w3.org/2000/10/XMLSchema"/>'},
        "{http://www.w3.org/2000/10/XMLSchema}schema in types",
    ),
    "foreign_child_of_types": (
        {"beside_schema": '<f:x xmlns:f="urn:f"/>'}, "{urn:f}x in types",
    ),
    "unknown_child_of_types": ({"beside_schema": "<w:message name='m'/>"}, "message m in types"),
    "types_attribute": ({"types_attributes": 'a="1"'}, "a on types"),
    "definitions_attribute": ({"root": 'a="1"'}, "a on definitions"),
    "foreign_child_of_definitions": (
        {"extra": '<f:Policy xmlns:f="urn:f"/>'}, "{urn:f}Policy in definitions",
    ),
    "foreign_child_of_definitions_with_allowed_name": (
        {"extra": '<s:binding name="b"/>'}, "{http://www.w3.org/2001/XMLSchema}binding in defin",
    ),
    "unqualified_child_of_definitions": ({"extra": "<x/>"}, "unsupported x in definitions"),
    "port_type_extends": ({"port_attributes": 'name="Port" extends="t:Base"'},
                          "extends on portType Port"),
    "child_of_port_type": ({"operations": operation("Ping") + '<f:operation xmlns:f="urn:f"/>'},
                           "{urn:f}operation in portType Port"),
    "unknown_child_of_port_type": ({"operations": operation("Ping") + '<w:extra/>'},
                                   "extra in portType Port"),
    "operation_attribute": (
        {"operations": operation("Ping").replace(">", ' parameterOrder="a">', 1)},
        "parameterOrder on operation Ping",
    ),
    "xsd_input": (
        port('<s:input message="t:PingInput"/>' + OUTPUT),
        "{http://www.w3.org/2001/XMLSchema}input in operation Ping",
    ),
    "xsd_output": (
        port(INPUT + '<s:output message="t:PingOutput"/>'),
        "{http://www.w3.org/2001/XMLSchema}output in operation Ping",
    ),
    "xsd_annotation_in_operation": (
        port("<s:annotation/>" + INPUT + OUTPUT),
        "{http://www.w3.org/2001/XMLSchema}annotation in operation Ping",
    ),
    "input_attribute": (port('<w:input name="i" message="t:PingInput"/>' + OUTPUT),
                        "name on input"),
    "input_foreign_attribute": (
        port('<w:input xmlns:f="urn:f" f:Action="a" message="t:PingInput"/>' + OUTPUT),
        "{urn:f}Action on input",
    ),
    "input_child": (port('<w:input message="t:PingInput"><w:x/></w:input>' + OUTPUT),
                    "x in input"),
    "input_without_message": (port("<w:input/>" + OUTPUT), "missing attribute message on input"),
    "output_attribute": (port(INPUT + '<w:output a="1" message="t:PingOutput"/>'), "a on output"),
    "output_child": (port(INPUT + '<w:output message="t:PingOutput"><w:x/></w:output>'),
                     "x in output"),
    "message_attribute": (
        {"messages": message("PingInput", "PingRequestRoot").replace(">", ' a="1">', 1)
         + OUT_MESSAGE},
        "a on message PingInput",
    ),
    "message_child": (
        {"messages": message("PingInput", content='<w:part name="a" element="t:PingRequestRoot"/>'
                             '<f:part xmlns:f="urn:f"/>') + OUT_MESSAGE},
        "{urn:f}part in message PingInput",
    ),
    "part_child": (
        {"messages": message(
            "PingInput", content='<w:part name="a" element="t:PingRequestRoot"><w:x/></w:part>'
        ) + OUT_MESSAGE},
        "x in part a",
    ),
    "wsdl_documentation_in_schema": (
        {"types": "<w:documentation/>"},
        "{http://schemas.xmlsoap.org/wsdl/}documentation in schema",
    ),
    "doctype": ({"doctype": '<!DOCTYPE d [<!ENTITY e "x">]>'}, "document type declaration"),
}


class Refusals(unittest.TestCase):
    """One generated test per entry of REFUSALS."""


def refusal(arguments, text):
    def test(self):
        with self.assertRaises(ValueError) as raised:
            derive.derive_service(wsdl(**arguments), "test.wsdl")
        self.assertIn(text, str(raised.exception))
        self.assertIn("test.wsdl", str(raised.exception))

    return test


for name, case in REFUSALS.items():
    setattr(Refusals, f"test_refuses_{name}", refusal(*case))


def service(*actions, request="", target=TARGET):
    return derive.derive_service(wsdl(request, actions=actions, target=target), "test.wsdl")


class MergedServices(unittest.TestCase):
    def test_identical_shared_operation_is_kept_once_with_both_receivers(self):
        merged = derive.merge_services({
            "csms": service("DataTransfer", "Ping"),
            "station": service("DataTransfer", "Reset", target="urn:test:other"),
        })
        self.assertEqual(list(merged), ["DataTransfer", "Ping", "Reset"])
        self.assertEqual(merged["DataTransfer"]["receivers"], ["csms", "station"])
        self.assertEqual(merged["Reset"]["receivers"], ["station"])

    def test_differing_shared_operation_is_refused(self):
        for action in ("DataTransfer", "Ping"):
            with self.subTest(action), self.assertRaisesRegex(
                ValueError, f"{action} request differs between csms and station"
            ):
                derive.merge_services({
                    "csms": service(action),
                    "station": service(action, request=sequence(element())),
                })

    def test_differing_response_is_refused(self):
        other = derive.derive_service(wsdl("", sequence(element())), "other.wsdl")
        with self.assertRaisesRegex(ValueError, "Ping response differs"):
            derive.merge_services({"csms": service("Ping"), "station": other})


EXCEPTION = {
    "id": "test-exception", "version": "1.2", "action": "Ping", "message": "request",
    "property": "extra", "schema": {"type": "integer"}, "source": "test",
}


class NamedExceptions(unittest.TestCase):
    def test_adds_an_optional_property_last_to_its_version_only(self):
        actions = service("Ping", request=sequence(element()))
        changed, applied = derive.apply_exceptions("1.2", actions, [EXCEPTION])
        self.assertEqual(list(changed["Ping"]["request"]["properties"]), ["field", "extra"])
        self.assertEqual(changed["Ping"]["request"]["required"], ["field"])
        self.assertEqual(applied, {("Ping", "request"): "test-exception"})
        self.assertNotIn("extra", actions["Ping"]["request"]["properties"])
        self.assertEqual(derive.apply_exceptions("1.5", actions, [EXCEPTION]), (actions, {}))

    def test_refuses_a_missing_action_and_names_the_exception(self):
        with self.assertRaisesRegex(ValueError, "test-exception.*Ping request is absent"):
            derive.apply_exceptions("1.2", service("Reset"), [EXCEPTION])

    def test_refuses_a_missing_message(self):
        with self.assertRaisesRegex(ValueError, "test-exception.*Ping notification is absent"):
            derive.apply_exceptions(
                "1.2", service("Ping"), [{**EXCEPTION, "message": "notification"}]
            )

    def test_refuses_a_property_the_wsdl_already_has(self):
        with self.assertRaisesRegex(ValueError, "test-exception.*already has extra"):
            derive.apply_exceptions(
                "1.2", service("Ping", request=sequence(element("extra"))), [EXCEPTION]
            )

    def test_the_table_holds_the_single_reviewed_exception(self):
        summary = [
            (entry["id"], entry["version"], entry["action"], entry["message"], entry["property"],
             entry["schema"])
            for entry in derive.EXCEPTIONS
        ]
        self.assertEqual(summary, [(
            "1.2-remote-start-transaction-connector-id", "1.2", "RemoteStartTransaction",
            "request", "connectorId", {"type": "integer"},
        )])


def sha256(data):
    return hashlib.sha256(data).hexdigest()


class Release(unittest.TestCase):
    CSMS = [f"Csms{index}" for index in range(9)]
    STATION = [*(f"Station{index}" for index in range(8)), "RemoteStartTransaction"]

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.members = {
            "cs.wsdl": wsdl(actions=self.CSMS), "cp.wsdl": wsdl(actions=self.STATION),
        }
        self.receivers = {"csms": sorted(self.CSMS), "station": sorted(self.STATION)}

    def release(self):
        with zipfile.ZipFile(self.directory / "test.zip", "w") as archive:
            for name, data in self.members.items():
                archive.writestr(name, data)
        document = {name: {"path": name, "sha256": sha256(data)}
                    for name, data in self.members.items()}
        return {
            "version": "1.2",
            "archive": {"file": "test.zip", "url": "https://test.invalid",
                        "sha256": sha256((self.directory / "test.zip").read_bytes())},
            "specification": {"path": "spec.pdf", "sha256": "0" * 64},
            "errata": [],
            "soapServices": {"csms": document["cs.wsdl"], "station": document["cp.wsdl"]},
        }

    def derive(self, release):
        inventory = {"bindings": [
            {"version": "1.2", "binding": "soap", "receivingServices": self.receivers},
        ]}
        return derive.derive_release(release, self.directory, inventory=inventory)

    def test_lists_every_file_with_its_provenance(self):
        release = self.release()
        files = {file["path"]: file for file in self.derive(release)}
        self.assertEqual(len(files), 36)
        self.assertEqual(list(files), sorted(files))
        plain = dict(files["v12/Csms0Response.json"])
        self.assertEqual(json.loads(plain.pop("data")), {"$schema": DRAFT_04, **obj({})})
        self.assertEqual(plain, {
            "path": "v12/Csms0Response.json",
            "version": "1.2",
            "archive": {"file": "test.zip", "sha256": release["archive"]["sha256"]},
            "members": [release["soapServices"]["csms"]],
        })
        exceptional = files["v12/RemoteStartTransaction.json"]
        self.assertEqual(exceptional["exception"], derive.EXCEPTIONS[0]["id"])
        self.assertIn("connectorId", json.loads(exceptional["data"])["properties"])
        self.assertNotIn("exception", files["v12/RemoteStartTransactionResponse.json"])

    def test_shared_operation_lists_both_wsdl_members(self):
        self.members["cs.wsdl"] = wsdl(actions=[*self.CSMS[1:], "Csms0"])
        self.members["cp.wsdl"] = wsdl(actions=["Csms0", *self.STATION])
        self.receivers["station"] = sorted(["Csms0", *self.STATION])
        release = self.release()
        files = {file["path"]: file for file in self.derive(release)}
        self.assertEqual(
            files["v12/Csms0.json"]["members"],
            [release["soapServices"]["csms"], release["soapServices"]["station"]],
        )

    def test_refuses_an_archive_digest_mismatch(self):
        release = self.release()
        release["archive"]["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch for test.zip"):
            self.derive(release)

    def test_refuses_each_wsdl_digest_mismatch(self):
        for receiver, path in (("csms", "cs.wsdl"), ("station", "cp.wsdl")):
            release = self.release()
            release["soapServices"][receiver]["sha256"] = "0" * 64
            with self.subTest(receiver), self.assertRaisesRegex(
                ValueError, f"SHA-256 mismatch for {path}"
            ):
                self.derive(release)

    def test_refuses_an_action_set_other_than_the_inventory(self):
        self.receivers["station"] = sorted([*self.STATION[1:], "Absent"])
        with self.assertRaisesRegex(
            ValueError, r"1\.2 station.*missing \['Absent'\], unexpected \['Station0'\]"
        ):
            self.derive(self.release())

    def test_refuses_an_action_only_the_inventory_lists(self):
        self.receivers["csms"] = [*self.receivers["csms"], "Absent"]
        with self.assertRaisesRegex(ValueError, r"missing \['Absent'\], unexpected \[\]"):
            self.derive(self.release())

    def test_refuses_an_action_moved_to_the_other_receiver(self):
        self.receivers = {
            "csms": self.receivers["csms"][1:],
            "station": ["Csms0", *self.receivers["station"]],
        }
        with self.assertRaisesRegex(ValueError, r"1\.2 csms.*unexpected \['Csms0'\]"):
            self.derive(self.release())

    def test_refuses_another_file_count(self):
        self.members["cs.wsdl"] = wsdl(actions=self.CSMS[1:])
        self.receivers["csms"] = self.receivers["csms"][1:]
        with self.assertRaisesRegex(ValueError, r"Expected 36 schemas for 1\.2, got 34"):
            self.derive(self.release())

    def test_refuses_a_release_the_audit_refuses(self):
        release = self.release()
        release["soapServices"]["other"] = release["soapServices"]["csms"]
        with self.assertRaisesRegex(ValueError, "soapServices must have exactly"):
            self.derive(release)

    def test_refuses_a_version_without_derived_schemas(self):
        with self.assertRaisesRegex(ValueError, r"No derived schemas for OCPP 1\.6"):
            self.derive({**self.release(), "version": "1.6"})

    def test_counts_and_directories_cover_the_legacy_versions(self):
        self.assertEqual(derive.RELEASES, {"1.2": ("v12", 36), "1.5": ("v15", 48)})
        self.assertEqual(derive.RELEASES.keys(), derive.AUDIT.LEGACY_VERSIONS)

    def test_refuses_a_manifest_without_a_legacy_release(self):
        with self.assertRaisesRegex(ValueError, r"exactly \['1\.2', '1\.5'\]"):
            derive.derive_all({"releases": [self.release()]}, self.directory)


def derived_file(path, data=b"{}\n", **fields):
    return {
        "path": path, "data": data, "version": "1.2",
        "archive": {"file": "test.zip", "sha256": "0" * 64},
        "members": [{"path": "cs.wsdl", "sha256": "1" * 64}], **fields,
    }


class Manifest(unittest.TestCase):
    def test_lists_the_published_path_and_provenance_of_each_file(self):
        manifest = derive.derived_manifest([derived_file("v12/A.json", b"a\n")])
        self.assertEqual(manifest, {"formatVersion": 1, "files": [{
            "path": "packages/sdk/derived-schemas/v12/A.json",
            "sha256": sha256(b"a\n"),
            "size": 2,
            "version": "1.2",
            "archive": {"file": "test.zip", "sha256": "0" * 64},
            "members": [{"path": "cs.wsdl", "sha256": "1" * 64}],
            "generator": "scripts/derive-legacy-schemas.py",
        }]})

    def test_keeps_both_members_of_a_shared_operation_in_order(self):
        members = [{"path": "z.wsdl", "sha256": "1" * 64}, {"path": "a.wsdl", "sha256": "2" * 64}]
        [entry] = derive.derived_manifest([derived_file("v15/A.json", members=members)])["files"]
        self.assertEqual(entry["members"], members)

    def test_names_the_exception_of_a_file_only_where_it_applies(self):
        plain, exceptional = derive.derived_manifest([
            derived_file("v12/A.json"), derived_file("v12/B.json", exception="test-exception"),
        ])["files"]
        self.assertNotIn("exception", plain)
        self.assertEqual(exceptional["exception"], "test-exception")

    def test_sorts_the_files_by_path(self):
        manifest = derive.derived_manifest(
            [derived_file("v15/A.json"), derived_file("v12/B.json"), derived_file("v12/A.json")]
        )
        prefix = "packages/sdk/derived-schemas/"
        self.assertEqual(
            [entry["path"] for entry in manifest["files"]],
            [f"{prefix}v12/A.json", f"{prefix}v12/B.json", f"{prefix}v15/A.json"],
        )

    def test_published_paths_are_those_of_the_output_directory(self):
        self.assertEqual(derive.OUTPUT, derive.AUDIT.ROOT / "packages/sdk/derived-schemas")
        self.assertEqual(SCRIPT, derive.AUDIT.ROOT / "scripts/derive-legacy-schemas.py")


class Modes(unittest.TestCase):
    FILES = [derived_file("v12/A.json", b"a\n"), derived_file("v12/B.json", b"b\n")]

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name) / "derived"

    def run_main(self, *arguments):
        with (
            mock.patch.object(derive, "OUTPUT", self.directory),
            mock.patch.object(derive, "derive_all", return_value=self.FILES) as derived,
            contextlib.redirect_stdout(io.StringIO()),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            derive.main(list(arguments))
        return derived

    def test_check_is_the_default_and_writes_nothing(self):
        for arguments in ((), ("--check",)):
            with self.subTest(arguments), self.assertRaises(ValueError) as raised:
                self.run_main(*arguments)
            self.assertIn("missing v12/A.json", str(raised.exception))
            self.assertIn("missing v12/B.json", str(raised.exception))
            self.assertFalse(self.directory.exists())

    def test_write_then_check(self):
        self.run_main("--write")
        self.assertEqual((self.directory / "v12/A.json").read_bytes(), b"a\n")
        self.run_main()

    def test_write_serialises_the_manifest_with_sorted_keys_and_a_final_newline(self):
        self.run_main("--write")
        text = (self.directory / "manifest.json").read_bytes().decode()
        manifest = derive.derived_manifest(self.FILES)
        self.assertEqual(text, json.dumps(manifest, indent=2, sort_keys=True) + "\n")

    def test_check_names_every_missing_extra_and_differing_file(self):
        self.run_main("--write")
        (self.directory / "v12/A.json").write_bytes(b"a\r\n")
        (self.directory / "v12/B.json").unlink()
        (self.directory / "v12/deep").mkdir()
        (self.directory / "v12/deep/C.json").write_bytes(b"")
        (self.directory / "D.json").write_bytes(b"")
        with self.assertRaises(ValueError) as raised:
            self.run_main()
        self.assertEqual(
            str(raised.exception).splitlines()[1:],
            ["differing v12/A.json", "extra D.json", "extra v12/deep/C.json",
             "missing v12/B.json"],
        )

    def test_check_names_a_stale_or_missing_manifest(self):
        self.run_main("--write")
        manifest = self.directory / "manifest.json"
        manifest.write_bytes(manifest.read_bytes().replace(b'"size": 2', b'"size": 3', 1))
        with self.assertRaisesRegex(ValueError, "differing manifest.json$"):
            self.run_main()
        manifest.unlink()
        with self.assertRaisesRegex(ValueError, "missing manifest.json$"):
            self.run_main()

    def test_check_leaves_the_notice_to_its_own_check(self):
        self.run_main("--write")
        (self.directory / "NOTICE.md").write_bytes(b"")
        self.run_main()

    def test_write_refuses_a_file_it_would_leave_stale(self):
        (self.directory / "v12").mkdir(parents=True)
        (self.directory / "v12/Old.json").write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "extra v12/Old.json"):
            self.run_main("--write")

    def test_modes_are_exclusive(self):
        with self.assertRaises(SystemExit):
            self.run_main("--check", "--write")

    def test_archive_directory_is_passed_on(self):
        derived = self.run_main("--write", "--archive-dir", "saved")
        self.assertEqual(derived.call_args.args[1], Path("saved"))


if __name__ == "__main__":
    unittest.main()
