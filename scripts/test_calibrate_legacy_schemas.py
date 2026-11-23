"""Tests of the comparison in calibrate_legacy_schemas.py, without OCA files or network."""

import importlib.util
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
SCRIPT = Path(__file__).resolve().with_name("calibrate_legacy_schemas.py")
SPEC = importlib.util.spec_from_file_location("calibrate_legacy_schemas", SCRIPT)
calibrate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(calibrate)

Difference = calibrate.Difference


def compare(derived, official):
    return calibrate.compare("Ping.json", derived, official)


def obj(**properties):
    return {"type": "object", "properties": properties}


class Compare(unittest.TestCase):
    def assert_difference(self, derived, official, *expected):
        """Compare in both directions, so that neither side is the only one read."""
        pointer, keyword, left, right = expected
        self.assertEqual(
            compare(derived, official),
            [Difference("Ping.json", pointer, keyword, left, right)],
        )
        self.assertEqual(
            compare(official, derived),
            [Difference("Ping.json", pointer, keyword, right, left)],
        )

    def test_enum_and_required_are_sets(self):
        derived = {"enum": ["A", "B"], "required": ["x", "y"]}
        self.assertEqual(compare(derived, {"enum": ["B", "A"], "required": ["y", "x"]}), [])

    def test_enum_values_of_one_side(self):
        self.assert_difference(
            obj(a={"enum": ["A", "B"]}), obj(a={"enum": ["C", "B"]}),
            "/properties/a", "enum", '["A"]', '["C"]',
        )

    def test_enum_values_keep_their_json_type(self):
        self.assert_difference({"enum": [1]}, {"enum": [True]}, "", "enum", "[1]", "[true]")

    def test_absent_enum_differs_from_any_enum(self):
        self.assert_difference({}, {"enum": ["A"]}, "", "enum", None, '["A"]')
        self.assert_difference({}, {"enum": []}, "", "enum", None, "[]")

    def test_required_property_of_one_side(self):
        self.assert_difference(
            {"required": ["x"]}, {"required": ["x", "y"]}, "", "required", "[]", '["y"]',
        )

    def test_absent_required_differs_from_a_required_property(self):
        self.assert_difference({}, {"required": ["y"]}, "", "required", None, '["y"]')

    def test_scalar_keywords(self):
        for keyword, left, right in (
            ("type", '"string"', '"integer"'),
            ("format", '"date-time"', '"uri"'),
            ("maxLength", "20", "21"),
            ("additionalProperties", "false", "true"),
            ("multipleOf", "0.1", "1"),
            ("$ref", '"#/a"', '"#/b"'),
        ):
            with self.subTest(keyword):
                values = [{keyword: calibrate.json.loads(text)} for text in (left, right)]
                self.assert_difference(*values, "", keyword, left, right)
                self.assert_difference(values[0], {}, "", keyword, left, None)

    def test_numbers_are_not_booleans(self):
        self.assert_difference({"minItems": 1}, {"minItems": True}, "", "minItems", "1", "true")

    def test_items_are_followed(self):
        self.assert_difference(
            {"items": obj(a={"type": "string"})}, {"items": obj(a={"type": "number"})},
            "/items/properties/a", "type", '"string"', '"number"',
        )

    def test_items_of_different_shapes(self):
        self.assert_difference(
            {"items": {"type": "string"}}, {"items": [{"type": "string"}]},
            "", "items", '{"type": "string"}', '[{"type": "string"}]',
        )

    def test_property_of_one_side(self):
        self.assert_difference(
            obj(a={}, b={"type": "string"}), obj(a={}),
            "/properties/b", "properties", '{"type": "string"}', None,
        )

    def test_absent_properties_differ_from_empty_properties(self):
        self.assert_difference(obj(), {"type": "object"}, "", "properties", "{}", None)

    def test_annotations_are_ignored_at_every_level(self):
        annotated = {"$schema": "a", "id": "b", "title": "c", "description": "d"}
        nested = {"type": "array", "items": {"type": "string"}}
        official = {**nested, **annotated, "items": {**nested["items"], **annotated}}
        self.assertEqual(
            compare(obj(a=nested), {**obj(a=official), **annotated}), []
        )

    def test_properties_named_like_annotations_are_compared(self):
        for name in ("$schema", "id", "title", "description"):
            with self.subTest(name):
                self.assert_difference(
                    obj(**{name: {"type": "string"}}), obj(**{name: {"type": "integer"}}),
                    f"/properties/{name}", "type", '"string"', '"integer"',
                )
                self.assert_difference(
                    obj(**{name: {}}), obj(), f"/properties/{name}", "properties", "{}", None,
                )

    def test_property_named_like_a_keyword_is_not_one(self):
        self.assert_difference(
            obj(enum={"type": "string"}), obj(enum={"type": "integer"}),
            "/properties/enum", "type", '"string"', '"integer"',
        )

    def test_pointers_are_escaped(self):
        self.assert_difference(
            obj(**{"a/~b": {}}), obj(), "/properties/a~1~0b", "properties", "{}", None,
        )

    def test_every_difference_is_reported(self):
        differences = compare(
            {"type": "object", "maxLength": 1, "items": {"enum": ["A"]}},
            {"type": "array", "maxLength": 2, "items": {"enum": ["B"]}},
        )
        self.assertEqual(
            [(entry.pointer, entry.keyword) for entry in differences],
            [("/items", "enum"), ("", "maxLength"), ("", "type")],
        )


class Problems(unittest.TestCase):
    ENTRY = Difference("Ping.json", "/properties/a", "enum", '["A"]', "[]")

    def test_listed_differences_are_accepted(self):
        self.assertEqual(calibrate.problems([self.ENTRY], [self.ENTRY]), [])

    def test_unlisted_difference_is_named(self):
        self.assertEqual(
            calibrate.problems([self.ENTRY], []),
            ['unlisted difference: Ping.json#/properties/a enum: derived ["A"], official []'],
        )

    def test_unused_entry_is_named(self):
        self.assertEqual(
            calibrate.problems([], [self.ENTRY]),
            ['unused entry: Ping.json#/properties/a enum: derived ["A"], official []'],
        )

    def test_absent_value_is_named(self):
        entry = self.ENTRY._replace(derived=None)
        self.assertIn("derived absent, official []", calibrate.problems([entry], [])[0])

    def test_repeated_entry_is_unused(self):
        self.assertEqual(len(calibrate.problems([self.ENTRY], [self.ENTRY] * 2)), 1)

    def test_entry_matches_every_field(self):
        for field in Difference._fields:
            with self.subTest(field):
                entry = self.ENTRY._replace(**{field: "other"})
                found = calibrate.problems([self.ENTRY], [entry])
                self.assertEqual(
                    [line.partition(":")[0] for line in found],
                    ["unlisted difference", "unused entry"],
                )


if __name__ == "__main__":
    unittest.main()
