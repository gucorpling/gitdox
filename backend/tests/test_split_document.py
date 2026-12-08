import copy
import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from redis.exceptions import WatchError

from gdutils import split_socialcalc, split_xml_lines


def load_api():
    def unused_nlp(*args, **kwargs):
        raise AssertionError("NLP tools should not be called by document split tests")

    stubs = {}
    for module_name, names in {
        "nlp_modules.sentence": ("ssplit",),
        "nlp_modules.coptic": ("coptic_tokenize", "coptic_nlp_tabulate", "coptic_ner"),
        "nlp_modules.stype_classifier": ("STypeClassifier",),
    }.items():
        module = types.ModuleType(module_name)
        for name in names:
            setattr(module, name, unused_nlp)
        stubs[module_name] = module

    spec = importlib.util.spec_from_file_location("split_test_api", Path(__file__).resolve().parents[1] / "api.py")
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, {**stubs, spec.name: module}):
        spec.loader.exec_module(module)
    return module


api = load_api()
FIXTURES = Path(__file__).resolve().parent / "fixtures"


SOCIAL = """version:1.5
cell:A1:t:tok:f:2
cell:B1:t:chapter:f:2
cell:A2:t:a:f:1
cell:B2:t:19:f:1:rowspan:4
cell:A3:t:b:f:1
cell:A4:t:c:f:1
cell:A5:t:d:f:1
sheet:c:2:r:5:tvf:2
"""


class SplitContentTests(unittest.TestCase):
    def test_examples(self):
        for example in ("easy", "spanbreak"):
            original = (FIXTURES / f"example_{example}_original.socialcalc").read_text(encoding="utf-8")
            parts = split_socialcalc(original, 6)
            for index, part in enumerate(parts, 1):
                with self.subTest(example=example, part=index):
                    expected = (FIXTURES / f"example_{example}_part{index}.socialcalc").read_text(encoding="utf-8")
                    self.assertEqual(part, expected)

    def test_crossing_spans_are_split_and_header_is_copied(self):
        first, second = split_socialcalc(SOCIAL, 4)
        self.assertIn("cell:B2:t:19:f:1:rowspan:2\n", first)
        self.assertIn("cell:B2:t:19:f:1:rowspan:2\n", second)
        self.assertIn("cell:A2:t:c:f:1\n", second)
        self.assertIn("cell:A1:t:tok:f:2\n", first)
        self.assertIn("cell:A1:t:tok:f:2\n", second)
        self.assertIn("sheet:c:2:r:3:tvf:2\n", first)
        self.assertIn("sheet:c:2:r:3:tvf:2\n", second)

    def test_single_row_crossing_span_drops_rowspan(self):
        first, second = split_socialcalc(SOCIAL, 3)
        self.assertIn("cell:B2:t:19:f:1\n", first)
        self.assertIn("cell:B2:t:19:f:1:rowspan:3\n", second)

    def test_out_of_bounds_and_bad_spans_are_rejected(self):
        for row in (1, 2, 6):
            with self.subTest(row=row), self.assertRaises(ValueError):
                split_socialcalc(SOCIAL, row)
        with self.assertRaises(ValueError):
            split_socialcalc(SOCIAL.replace("rowspan:4", "rowspan:5"), 4)

    def test_xml_preserves_line_endings_and_rejects_empty_parts(self):
        self.assertEqual(split_xml_lines("one\r\ntwo\nthree", 2), ("one\r\n", "two\nthree"))
        for row in (1, 4):
            with self.subTest(row=row), self.assertRaises(ValueError):
                split_xml_lines("one\ntwo\nthree", row)


class FakeRedis:
    def __init__(self):
        self.hashes = {
            "doc:1": {
                "id": "1", "project": "test", "corpus": "corpus",
                "docname": "original", "mode": "spreadsheet",
                "content_spreadsheet": SOCIAL, "content_xml": "stale",
                "metadata": '{"author":"A"}', "repo": "repo",
                "validation": "{}", "assigned": "editor", "status": "init",
            }
        }
        self.sets = {"project:test:docs": {"1"}}
        self.conflict = False

    def pipeline(self):
        return FakePipeline(self)


class FakePipeline:
    def __init__(self, store):
        self.store = store
        self.commands = []

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def watch(self, *keys):
        pass

    def type(self, key):
        if key in self.store.sets:
            return "set"
        if key in self.store.hashes:
            return "hash"
        return "none"

    def hgetall(self, key):
        return dict(self.store.hashes.get(key, {}))

    def hmget(self, key, *fields):
        return [self.store.hashes.get(key, {}).get(field) for field in fields]

    def smembers(self, key):
        return set(self.store.sets.get(key, set()))

    def exists(self, key):
        return key in self.store.hashes

    def multi(self):
        pass

    def hset(self, key, mapping):
        self.commands.append(("hset", key, mapping))

    def sadd(self, key, value):
        self.commands.append(("sadd", key, value))

    def srem(self, key, value):
        self.commands.append(("srem", key, value))

    def delete(self, key):
        self.commands.append(("delete", key, None))

    def execute(self):
        if self.store.conflict:
            raise WatchError()
        for operation, key, value in self.commands:
            if operation == "hset":
                self.store.hashes[key] = dict(value)
            elif operation == "sadd":
                self.store.sets.setdefault(key, set()).add(value)
            elif operation == "srem":
                self.store.sets.setdefault(key, set()).discard(value)
            else:
                self.store.hashes.pop(key, None)


class SplitEndpointTests(unittest.TestCase):
    def setUp(self):
        self.store = FakeRedis()
        self.user = {"project_name": "test", "adminlevel": 2, "username": "manager"}
        self.patches = [
            patch.object(api, "r", self.store),
            patch.object(api, "_allocate_project_doc_id", side_effect=["2", "3"]),
            patch.object(api, "_process_validation_queue"),
        ]
        for item in self.patches:
            item.start()
            self.addCleanup(item.stop)
        api.app.dependency_overrides[api.get_current_user] = lambda: self.user
        self.addCleanup(api.app.dependency_overrides.clear)
        self.client = TestClient(api.app)
        self.payload = {"part1_name": "one", "part2_name": "two", "split_row": 4}

    def post(self):
        return self.client.post("/gdapi/documents/1/split", json=self.payload)

    def test_split_copies_metadata_and_leaves_original(self):
        original = copy.deepcopy(self.store.hashes["doc:1"])
        response = self.post()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.store.hashes["doc:1"], original)
        for key in ("doc:2", "doc:3"):
            part = self.store.hashes[key]
            self.assertEqual(part["corpus"], "corpus")
            self.assertEqual(part["metadata"], original["metadata"])
            self.assertEqual(part["repo"], "repo")
            self.assertEqual(part["content_xml"], "")
        self.assertEqual(self.store.sets[api.VALIDATION_QUEUE_KEY], {"2", "3"})

    def test_reuse_name_requires_deletion_and_replaces_original(self):
        self.payload["part1_name"] = "original"
        self.assertEqual(self.post().status_code, 400)
        self.assertIn("doc:1", self.store.hashes)
        self.payload["delete_original"] = True
        response = self.post()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn("doc:1", self.store.hashes)
        self.assertEqual(self.store.hashes["doc:2"]["docname"], "original")

    def test_errors_leave_original_unchanged(self):
        original = copy.deepcopy(self.store.hashes)
        self.payload.update(delete_original=True, split_row=2)
        self.assertEqual(self.post().status_code, 400)
        self.assertEqual(self.store.hashes, original)
        self.payload["split_row"] = 4
        self.store.conflict = True
        self.assertEqual(self.post().status_code, 409)
        self.assertEqual(self.store.hashes, original)

    def test_permissions_project_and_duplicate_names(self):
        self.user["adminlevel"] = 1
        self.assertEqual(self.post().status_code, 403)
        self.user.update(adminlevel=2, project_name="other")
        self.assertEqual(self.post().status_code, 403)
        self.user["project_name"] = "test"
        self.payload["part2_name"] = "one"
        self.assertEqual(self.post().status_code, 400)
        self.payload["part2_name"] = "two"
        self.store.hashes["doc:5"] = {"corpus": "corpus", "docname": "two"}
        self.store.sets["project:test:docs"].add("5")
        self.assertEqual(self.post().status_code, 409)
        self.assertIn("doc:1", self.store.hashes)

    def test_xml_split_with_deletion_and_line_endings(self):
        source = self.store.hashes["doc:1"]
        source.update(mode="xml", content_xml="<root>\r\ntext\r\n</root>", content_spreadsheet="stale")
        self.payload.update(split_row=2, delete_original=True)
        response = self.post()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn("doc:1", self.store.hashes)
        self.assertEqual(self.store.hashes["doc:2"]["content_xml"], "<root>\r\n")
        self.assertEqual(self.store.hashes["doc:3"]["content_xml"], "text\r\n</root>")
        self.assertEqual(self.store.hashes["doc:3"]["content_spreadsheet"], "")

    def test_unsupported_mode_and_non_integer_row_are_rejected(self):
        self.store.hashes["doc:1"]["mode"] = "entities"
        self.payload["delete_original"] = True
        self.assertEqual(self.post().status_code, 400)
        self.store.hashes["doc:1"]["mode"] = "spreadsheet"
        self.payload["split_row"] = 4.5
        self.assertEqual(self.post().status_code, 422)
        self.assertIn("doc:1", self.store.hashes)

    def test_invalid_validation_queue_does_not_delete_original(self):
        self.store.hashes[api.VALIDATION_QUEUE_KEY] = {"wrong": "type"}
        self.payload["delete_original"] = True
        self.assertEqual(self.post().status_code, 503)
        self.assertIn("doc:1", self.store.hashes)


def test_missing_hierarchy_validation_api():
    store = MagicMock()
    store.exists.return_value = True
    store.hgetall.return_value = {"corpus": "", "domain": "rst"}
    user = {"project_name": "test", "adminlevel": 3, "username": "admin"}
    api.app.dependency_overrides[api.get_current_user] = lambda: user
    payload = {"domain": "rst", "key": "missing_hierarchy", "operator": "!exists"}
    try:
        with patch.object(api, "r", store), \
             patch.object(api, "_collect_docs_affected_by_rule_change", return_value=[]), \
             patch.object(api, "_enqueue_validation_for_documents", return_value={}):
            client = TestClient(api.app)
            created = client.post("/gdapi/projects/test/validations", json=payload)
            assert created.status_code == 200, created.text
            updated = client.put("/gdapi/projects/test/validations/rule-id", json=payload)
            assert updated.status_code == 200, updated.text
            assert [call.kwargs["mapping"]["key"] for call in store.hset.call_args_list] == [
                "missing_hierarchy", "missing_hierarchy"
            ]
    finally:
        api.app.dependency_overrides.clear()


def test_validation_records_the_content_version_it_validated():
    store = MagicMock()
    store.hgetall.return_value = {
        "id": "1", "project": "test", "mode": "rstweb",
        "content_spreadsheet": SOCIAL, "last_modified_at": "123.5"
    }
    store.smembers.return_value = set()
    with patch.object(api, "r", store):
        result = api._run_document_validations("1")
    assert result["content_modified_at"] == 123.5


if __name__ == "__main__":
    unittest.main()
