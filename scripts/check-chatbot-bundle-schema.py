"""Optional development check: python3 -m pip install jsonschema; run from any cwd.
The JSON Schema is structural, not an authorization or import validator.
"""
import copy
import json
from pathlib import Path
import unittest

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = json.loads((ROOT / "src/domain/chatbot-bundle/schema-v1.json").read_text())
EXAMPLE = json.loads((ROOT / "docs/examples/chatbot-bundle-hotel-v1.json").read_text())
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=FormatChecker())


class BundleStructure(unittest.TestCase):
    def test_schema_and_example(self):
        Draft202012Validator.check_schema(SCHEMA)
        VALIDATOR.validate(EXAMPLE)

    def test_invalid_variants(self):
        cases = [
            ("version", lambda d: d.update(formatVersion=2)),
            ("tenant", lambda d: d["chatbot"].update(organizationId="other")),
            ("role", lambda d: d.update(role="admin")),
            ("secret", lambda d: d["webhooks"][0]["auth"].update(token="secret")),
            ("auth", lambda d: d["webhooks"][0].update(auth={"type": "bearer"})),
            ("secret-header", lambda d: d["webhooks"][0]["headers"].append(
                {"name": "X-Key", "secret": True, "value": "secret"})),
            ("trigger", lambda d: d["webhooks"][0].update(triggers=[{
                "eventType": "fiche.draft.fields_filled", "fieldKey": None,
                "fieldKeys": ["email", "email"]}])),
            ("legacy-timing", lambda d: d["chatbot"]["config"].update(deferSources=True)),
            ("invented-field", lambda d: d["dependencies"]["models"][0]["definition"]["fields"][0].update(type="audio")),
            ("prototype", lambda d: d["records"][0]["data"].update({"__proto__": {}})),
            ("record-count", lambda d: d.update(records=[d["records"][0]] * 501)),
            ("quota", lambda d: d["chatbot"]["quotas"].update(maxTokens=-1)),
            ("widget", lambda d: d["chatbot"]["channels"]["widget"].update(widgetConfig={"position": "unknown"})),
        ]
        for name, mutate in cases:
            with self.subTest(name=name):
                document = copy.deepcopy(EXAMPLE)
                mutate(document)
                self.assertFalse(VALIDATOR.is_valid(document))

    def test_empty_selection_and_zero_quota(self):
        document = copy.deepcopy(EXAMPLE)
        sources = document["chatbot"]["config"]["informationSources"]["dataSources"]["models"]
        for source in sources.values():
            source.update(mode="selected", recordRefs=[])
        document["chatbot"]["quotas"]["maxTokens"] = 0
        VALIDATOR.validate(document)
        for source in sources.values():
            del source["recordRefs"]
        self.assertFalse(VALIDATOR.is_valid(document))


if __name__ == "__main__":
    unittest.main()
