import io
import unittest
import zipfile
from unittest.mock import patch

from fastapi.testclient import TestClient

from conllu import social_to_conllu
from test_split_document import load_api


CONFIG = {
    "multiuser": True,
    "default_annotator": "Parser",
    "token_annotations": {
        "word_id": "uid", "word": "tok", "lemma": "lemma", "upos": "upos",
        "xpos": "xpos", "feats": "feats", "head": "head", "deprel": "deprel",
        "edeps": "edeps", "misc": "misc",
    },
    "sentence_span": "sent_id",
    "sentence_text": "text",
    "sentence_annotations": ["sent_id"],
}


def sheet(headers, rows, extra=()):
    lines = ["version:1.5"]
    for col, header in enumerate(headers):
        lines.append(f"cell:{chr(65 + col)}1:t:{header.replace(':', chr(92) + 'c')}")
    for row, fields in enumerate(rows, 2):
        for col, entry in enumerate(fields):
            if entry is not None:
                val, span = entry if isinstance(entry, tuple) else (entry, 1)
                val = val.replace(":", "\\c")
                lines.append(f"cell:{chr(65 + col)}{row}:t:{val}" + (f":rowspan:{span}" if span > 1 else ""))
    return "\n".join(lines + list(extra))


HEADERS = ["tok", "lemma", "upos", "xpos", "head", "deprel", "misc", "dendroid:annotator",
           "edeps", "feats", "sent_id", "text", "uid"]
SOCIAL = sheet(HEADERS, [
    ["Writing", "write", "VERB", "VBG", "0", "root", "Discourse=organization-heading", ("Parser", 6), "0:root", "Tense=Pres|VerbForm=Part", ("", 6), ("Writing in the Age of Distraction", 6), "1"],
    ["in", "in", "ADP", "IN", "4", "case", "Discourse=organization-heading|MSeg=Writ-ing", None, "4:case", "_", None, None, "2"],
    ["the", "the", "DET", "DT", "4", "det", "_", None, "4:det", "Definite=Def|PronType=Art", None, None, "3"],
    ["Age", "age", "NOUN", "NN", "1", "obl", "_", None, "1:obl:in", "Number=Sing", None, None, "4"],
    ["of", "of", "ADP", "IN", "6", "case", "_", None, "6:case", "_", None, None, "5"],
    ["Distraction", "distraction", "NOUN", "NN", "4", "nmod", "MSeg=Distract-ion", None, "4:nmod:of", "Number=Sing", None, None, "6"],
    ["By", "by", "ADP", "IN", "8", "case", "Discourse=attribution-positive", ("Parser", 3), "8:case", "_", ("GUM_essay_distraction-2", 3), ("By Cory Doctorow", 3), "7"],
    ["Cory", "Cory", "PROPN", "NNP", "0", "root", "Entity=(4-person", None, "0:root", "Number=Sing", None, None, "8"],
    ["Doctorow", "Doctorow", "PROPN", "NNP", "8", "flat", "Entity=4)", None, "8:flat", "Number=Sing", None, None, "9"],
])

EXPECTED = """# text = Writing in the Age of Distraction
1\tWriting\twrite\tVERB\tVBG\tTense=Pres|VerbForm=Part\t0\troot\t0:root\tDiscourse=organization-heading
2\tin\tin\tADP\tIN\t_\t4\tcase\t4:case\tDiscourse=organization-heading|MSeg=Writ-ing
3\tthe\tthe\tDET\tDT\tDefinite=Def|PronType=Art\t4\tdet\t4:det\t_
4\tAge\tage\tNOUN\tNN\tNumber=Sing\t1\tobl\t1:obl:in\t_
5\tof\tof\tADP\tIN\t_\t6\tcase\t6:case\t_
6\tDistraction\tdistraction\tNOUN\tNN\tNumber=Sing\t4\tnmod\t4:nmod:of\tMSeg=Distract-ion

# sent_id = GUM_essay_distraction-2
# text = By Cory Doctorow
1\tBy\tby\tADP\tIN\t_\t2\tcase\t2:case\tDiscourse=attribution-positive
2\tCory\tCory\tPROPN\tNNP\tNumber=Sing\t0\troot\t0:root\tEntity=(4-person
3\tDoctorow\tDoctorow\tPROPN\tNNP\tNumber=Sing\t2\tflat\t2:flat\tEntity=4)

"""


class ConlluConversionTests(unittest.TestCase):
    def test_example_with_document_global_ids(self):
        self.assertEqual(social_to_conllu(SOCIAL, CONFIG), EXPECTED)

    def test_selected_user_spans_fallback_text_and_disabled_fields(self):
        config = {**CONFIG, "sentence_span": "stype", "sentence_text": "", "sentence_annotations": ["stype"],
                  "token_annotations": {**CONFIG["token_annotations"], "head": "parent", "deprel": "func", "upos": "", "edeps": ""}}
        data = sheet(["tok", "uid", "stype", "parent", "func", "parent:Kim", "func:Kim", "dendroid:annotator", "misc"], [
            [("Hello", 2), ("10", 2), ("same", 3), ("0", 2), ("root", 2), ("11", 2), ("dep", 2), ("Kim", 3), ("SpaceAfter=No", 2)],
            [None] * 9,
            ["!", "11", None, "10", "punct", "0", "root", None, "_"],
            ["Next", "12", ("same", 1), "0", "root", "_", "_", "Parser", "_"],
        ])
        self.assertEqual(social_to_conllu(data, config), (
            "# stype = same\n# text = Hello!\n"
            "1\tHello\t_\t_\t_\t_\t2\tdep\t_\tSpaceAfter=No\n"
            "2\t!\t_\t_\t_\t_\t0\troot\t_\t_\n\n"
            "# stype = same\n# text = Next\n1\tNext\t_\t_\t_\t_\t0\troot\t_\t_\n\n"
        ))

    def test_multiword_tokens_and_empty_nodes(self):
        config = {**CONFIG, "mwt": "mwt", "ellipsis": True, "sentence_text": ""}
        data = sheet(["tok", "uid", "sent_id", "mwt", "head", "deprel", "edeps", "misc"], [
            ["ca", "7", ("s", 3), ("can't", 2), "0", "root", "0:root", "_"],
            ["n't", "8", None, None, "7", "advmod", "7:advmod", "SpaceAfter=No"],
            ["ghost", "8.1", None, None, "_", "_", "8:dep|7:dep:extra", "_"],
        ])
        self.assertEqual(social_to_conllu(data, config), (
            "# sent_id = s\n# text = can't\n"
            "1-2\tcan't\t_\t_\t_\t_\t_\t_\t_\t_\n"
            "1\tca\t_\t_\t_\t_\t0\troot\t0:root\t_\n"
            "2\tn't\t_\t_\t_\t_\t1\tadvmod\t1:advmod\tSpaceAfter=No\n"
            "2.1\tghost\t_\t_\t_\t_\t_\t_\t1:dep:extra|2:dep\t_\n\n"
        ))

    def test_missing_boundary_and_invalid_heads_fail(self):
        with self.assertRaisesRegex(ValueError, "sentence boundary"):
            social_to_conllu(SOCIAL, {**CONFIG, "sentence_span": "missing"})
        with self.assertRaisesRegex(ValueError, "Head ID '999'"):
            social_to_conllu(SOCIAL.replace("cell:E8:t:8", "cell:E8:t:999"), CONFIG)


api = load_api()


class ExportEndpointTests(unittest.TestCase):
    def setUp(self):
        class Store:
            def smembers(self, key):
                return {"1"}

            def hgetall(self, key):
                return {"corpus": "corpus", "docname": "example", "content_spreadsheet": SOCIAL,
                        "content_xml": "<text>example</text>"}

            def get(self, key):
                return '{"author":"A"}'

        self.config = {"dendroid": CONFIG}
        self.store_patch = patch.object(api, "r", Store())
        self.config_patch = patch.object(api, "get_project_config", side_effect=lambda _: self.config)
        self.store_patch.start()
        self.config_patch.start()
        self.addCleanup(self.store_patch.stop)
        self.addCleanup(self.config_patch.stop)
        api.app.dependency_overrides[api.get_current_user] = lambda: {"project_name": "test", "adminlevel": 2}
        self.addCleanup(api.app.dependency_overrides.clear)
        self.client = TestClient(api.app)
        self.url = "/gdapi/projects/test/corpora/corpus/export-zip?mode=conllu"

    def test_zip_contains_conllu_and_corpus_metadata(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.text)
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            self.assertEqual(archive.read("example.conllu").decode("utf-8"), EXPECTED)
            self.assertEqual(archive.read("corpus-meta.tab").decode("utf-8"), "author\tA")

    def test_missing_config_and_conversion_errors_are_reported(self):
        self.config = {}
        self.assertEqual(self.client.get(self.url).status_code, 400)
        self.config = {"dendroid": {**CONFIG, "sentence_span": "missing"}}
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 400)
        self.assertIn("example", response.json()["detail"])
        self.assertIn("sentence boundary", response.json()["detail"])

    def test_existing_xml_and_sgml_exports(self):
        self.config = {}
        with patch.object(api, "social_to_sgml", return_value="<sgml>example</sgml>"):
            for mode, filename, content in (
                ("xml", "example.xml", "<text>example</text>"),
                ("spreadsheet", "example.sgml", "<sgml>example</sgml>"),
            ):
                with self.subTest(mode=mode):
                    response = self.client.get(self.url.replace("conllu", mode))
                    self.assertEqual(response.status_code, 200, response.text)
                    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
                        self.assertEqual(archive.read(filename).decode("utf-8"), content)
