"""Offline tests. No external services, accounts, or real user input."""
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("public_verify", Path(__file__).with_name("verify.py"))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)
ARXIV = "https://arxiv.org/abs/2609.33356"
REPO = "https://github.com/LinkisLethe/REDnote-clipper"
DOI = "https://doi.org/10.1038/nature14539"


def packet(*refs):
    return {"items": [{"id": "a"*24, "author": "private", "body": REPO + " private",
                       "title": "private", "unknown": "private", "references": list(refs)}]}


class VerifyTests(unittest.TestCase):
    @patch.object(v.http.client, "HTTPSConnection", side_effect=AssertionError)
    def test_offline_and_no_reference(self, conn):
        self.assertFalse(v.verify(packet())["items"][0]["checks"])
        out = v.verify(packet(ARXIV, REPO, DOI), True)
        self.assertEqual(out["requests"], 0)
        self.assertEqual(len(out["items"][0]["checks"]), 2)
        self.assertNotIn("private", json.dumps(out))
        conn.assert_not_called()

    def test_rejected(self):
        for ref in [ARXIV+"#token", ARXIV+"?q=test", REPO+"/actions", REPO+"/../",
                    "http://github.com/x/y", "https://github.com@other.example/x/y",
                    "https://github.com/x/..", "https://arxiv.org.evil/abs/2609.33356",
                    "https://github.com/x/y%23z", DOI+"?token=bad", DOI+"\r\nHost: test", {}, None]:
            self.assertIsNone(v.identify(ref))
        self.assertEqual(v.identify("https://arxiv.org/pdf/2609.33356v2.pdf"), ("arXiv","2609.33356v2"))

    @patch.object(v.http.client, "HTTPSConnection")
    def test_public_only_redirect_blocked(self, conn):
        obj = conn.return_value
        reply = obj.getresponse.return_value
        reply.status = 302
        out = v.verify(packet(REPO, REPO))
        conn.assert_called_once_with("api.github.com", timeout=5)
        obj.request.assert_called_once_with("GET", "/repos/LinkisLethe/REDnote-clipper",
                                            headers={"User-Agent":"RednoteBrief/0.1"})
        self.assertEqual(out["items"][0]["checks"][0]["http_status"], 302)
        self.assertNotIn("private",json.dumps(out))
        reply.read.assert_not_called()

    @patch.object(v, "timed_fetch", return_value={"title":"Something","status":"仅核对到公开条目"})
    def test_bound_and_cache(self, fetch):
        items = [packet(REPO, "https://github.com/owner/repo"+str(i))["items"][0] for i in range(8)]
        out = v.verify({"items":items})
        self.assertEqual((fetch.call_count, len(out["items"]),out["skipped"]), (5,5,3))
        self.assertEqual(out["items"][0]["status"], "帖子观点未核实")
        self.assertEqual(out["items"][-1]["checks"][-1]["status"], "未核实")

    @patch.object(v, "fetch", side_effect=OSError("private"))
    def test_error_does_not_leak(self, _):
        out = v.verify(packet(DOI))
        self.assertNotIn("private",json.dumps(out))
        self.assertEqual(out["items"][0]["checks"][0]["status"], "未核实")

    def test_matching_metadata(self):
        xml = b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/2609.33356v2</id><title>My  Title</title></entry></feed>'
        self.assertEqual(v.metadata("arXiv", "2609.33356", xml), "My Title")
        self.assertIsNone(v.metadata("arXiv", "2609.33356v1", xml))
        self.assertIsNone(v.metadata("arXiv", "2609.33356", b'<!DOCTYPE feed>'+xml))
        self.assertIsNone(v.metadata("GitHub", "a/b", b'{"private":true,"full_name":"a/b"}'))
        self.assertIsNone(v.metadata("GitHub", "a/b", b'{"private":false,"full_name":"a/c"}'))
        self.assertEqual(v.metadata("GitHub", "a/b", b'{"private":false,"full_name":"A/b"}'), "A/b")
        data = b'{"status":"ok","message":{"DOI":"10.1234/ab","title":["Test"]}}'
        self.assertEqual(v.metadata("Crossref", "10.1234/AB", data), "Test")
        self.assertIsNone(v.metadata("Crossref", "10.1234/CD", data))


if __name__ == "__main__":
    unittest.main()
