import concurrent.futures
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import struct
import subprocess
import tempfile
import time
import unittest
from contextlib import redirect_stdout, redirect_stderr
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("topic", ROOT / "topic.py")
topic = importlib.util.module_from_spec(spec)
spec.loader.exec_module(topic)
ORIGIN = "chrome-extension://" + "a" * 32 + "/"
TITLE = "大模型推理加速"


def message(kind, job, **fields):
    frame = json.dumps({"type": "topic-" + kind, "job": job, **fields}).encode()
    raw = subprocess.run([os.sys.executable, "-IB", str(ROOT / "bridge/host.py")],
                         input=struct.pack("<I", len(frame)) + frame,
                         capture_output=True, timeout=10, check=True).stdout
    assert len(raw) == 4 + struct.unpack("<I", raw[:4])[0]
    return json.loads(raw[4:])


class Topic(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.jobs = Path(home.name) / "Library/Application Support/RednoteBrief/jobs"
        self.addCleanup(os.umask, os.umask(0o077))
        for mock in (patch.dict(os.environ, HOME=home.name),
                     patch.object(topic.daily, "extension", return_value=ORIGIN)):
            mock.start()
            self.addCleanup(mock.stop)

    def test_roundtrip(self):
        picked = dict(id="1", platform="stackoverflow", title="Title", summary="提问摘要。",
                      source="正文摘句", license="CC BY-SA 4.0", url="https://stackoverflow.com/questions/1",
                      authorURL="https://stackoverflow.com/users/2", author="A", coverage="body",
                      kind="Stack Overflow 提问", why="命中话题", value="复现问题")
        result = dict(topic=TITLE, picks=[picked], advice=dict(text="看原文", refs=[1]),
                      sources=[dict(id="stackoverflow", status="ok", count=1)])

        def fake_launch(url):
            self.assertRegex(url, "^" + ORIGIN + "search.html#job=[a-f0-9]{24}$")
            job = url.split("=")[1]
            self.assertEqual(stat.S_IMODE(self.jobs.stat().st_mode), 0o700)
            self.assertEqual(stat.S_IMODE((self.jobs / job).stat().st_mode), 0o600)
            self.assertFalse(message("finish", job, result=result)["ok"])
            with concurrent.futures.ThreadPoolExecutor(2) as pool:
                replies = list(pool.map(lambda _: message("load", job), range(2)))
            self.assertCountEqual(replies, [dict(ok=False), dict(ok=True, topic=TITLE, focus="单卡",
                                                  platforms=["github", "hn", "stackoverflow"])])
            for invalid in (dict(result, topic="其他"), dict(result, picks=[dict(picked, url="file:///tmp")]),
                            dict(result, sources=[dict(id="x", status="ok", count=0)])):
                self.assertFalse(message("finish", job, result=invalid)["ok"])
            # An ordinary job must not accept an extension's attempt to opt into Codex.
            data = dict(result, picks=[dict(picked, body="hidden", cmd="ignore")],
                        agent="complete", plan={"unrequested": True}, insight={"unrequested": True})
            self.assertTrue(message("finish", job, result=data)["ok"])
            self.assertFalse(message("finish", job, result=result)["ok"])

        with patch.object(topic, "launch", fake_launch), redirect_stdout(io.StringIO()) as output:
            self.assertEqual(topic.main([TITLE, "--sources", "github", "hn", "stackoverflow", "--focus", "单卡"]), 0)
        self.assertEqual(json.loads(output.getvalue()), result)
        self.assertEqual(list(self.jobs.iterdir()), [])

    def test_codex_roundtrip_and_focus_consent(self):
        plan = dict(intent="concept", zh=TITLE, en="LLM inference", project="vLLM", related=["显存预算"])
        card = dict(ref=1, summary="项目演示了缓存复用。", value="可核对显存开销。")
        insight = dict(intent="concept", summary="项目展示了推理时如何复用缓存。", refs=[1],
                       answer="推理加速是让模型更快生成输出。", example="例如缓存前文可减少重复计算。",
                       cards=[card], steps=[])
        result = dict(topic=TITLE, agent="complete", plan=plan, insight=insight,
                      picks=[dict(platform="github", id="demo/cache", title="缓存示例",
                                  summary="演示缓存复用。", url="https://github.com/demo/cache")],
                      advice=dict(text=insight["answer"], refs=[1]),
                      sources=[dict(id="github", status="ok", count=1)])

        def fake_launch(url):
            self.assertRegex(url, "^" + ORIGIN + "search.html#job=[a-f0-9]{24}$")
            job = url.split("=")[1]
            self.assertEqual(message("load", job), dict(ok=True, topic=TITLE, focus="单卡",
                             platforms=["github"], codex=True, share_focus=share))
            if not share:
                for changes in (dict(agent="unknown"), dict(insight=None), dict(plan=None),
                                dict(plan=dict(plan, project="https://example.org")),
                                dict(insight=dict(insight, refs=[2])),
                                dict(insight=dict(insight, intent="explore")),
                                dict(insight=dict(insight, cards=[dict(card, ref=2)]))):
                    with self.subTest(changes=changes):
                        self.assertFalse(message("finish", job, result=dict(result, **changes))["ok"])
            self.assertTrue(message("finish", job, result=dict(result, focus="单卡"))["ok"])

        for share in (False, True):
            args = [TITLE, "--sources", "github", "--focus", "单卡", "--codex"]
            if share:
                args.append("--share-focus")
            with self.subTest(share=share), patch.object(topic, "launch", fake_launch), \
                    redirect_stdout(io.StringIO()) as output:
                self.assertEqual(topic.main(args), 0)
                self.assertEqual(json.loads(output.getvalue()), result)
                self.assertEqual(list(self.jobs.iterdir()), [])

    def test_no_implicit_codex_permission(self):
        with patch.object(topic, "launch", side_effect=AssertionError("Unexpected launch")) as launch:
            with self.assertRaises(SystemExit) as failure, redirect_stderr(io.StringIO()) as error:
                topic.main([TITLE, "--focus", "单卡", "--share-focus"])
            self.assertEqual(failure.exception.code, 2)
            self.assertIn("--codex", error.getvalue())
            for codex, share in ((False, True), (1, False), ("false", False), (True, 1)):
                with self.subTest(codex=codex, share=share), self.assertRaises(ValueError):
                    topic.search(TITLE, "单卡", codex=codex, share_focus=share)
            launch.assert_not_called()
            self.assertFalse(self.jobs.exists())

    def test_codex_offline_keeps_basic_result(self):
        result = dict(topic=TITLE, advice=dict(text="核对原文", refs=[]), picks=[], sources=[])

        def fake_launch(url):
            job = url.split("=")[1]
            self.assertTrue(message("load", job)["codex"])
            self.assertTrue(message("finish", job, result=result)["ok"])

        with patch.object(topic, "launch", fake_launch), redirect_stdout(io.StringIO()) as output:
            self.assertEqual(topic.main([TITLE, "--codex"]), 0)
        self.assertEqual(json.loads(output.getvalue()), dict(result, agent="unavailable"))
        self.assertEqual(list(self.jobs.iterdir()), [])

    def test_public_links_and_extracts(self):
        pages = dict(xhs="www.xiaohongshu.com/explore/" + "a"*24, zhihu="www.zhihu.com/question/12/answer/34",
                     x="x.com/name/status/12", wiki="zh.wikipedia.org/wiki/%E4%BA%91",
                     github="github.com/ggml-org/llama.cpp/issues/12", hn="news.ycombinator.com/item?id=12",
                     stackoverflow="stackoverflow.com/a/123")
        picks = [dict(platform=p, id="ggml-org/llama.cpp#12" if p=="github" else "12", title="llama.cpp",
                      summary="用 llama.cpp 复现。", url="https://"+link) for p, link in pages.items()]
        result = dict(topic=TITLE, advice=dict(text="核对", refs=[1]), picks=picks,
                      sources=[dict(id=p, count=1, status="ok") for p in pages])
        request = topic.host.topic_request(TITLE, "", [])
        self.assertEqual(topic.host.topic_result(result, request), result)
        picks[0]["url"] += "?xsec_token=secret"
        with self.assertRaises(ValueError):
            topic.host.topic_result(result, request)

    def test_default_sources_error(self):
        result = dict(topic="", advice=dict(text="", refs=[]), picks=[], sources=[], error="没有可用平台")
        def fake_launch(url):
            job = url.split("=")[1]
            self.assertEqual(message("load", job)["platforms"], [])
            self.assertTrue(message("finish", job, result=result)["ok"])
        with patch.object(topic, "launch", fake_launch):
            self.assertEqual(topic.search(TITLE), result)
        self.assertEqual(list(self.jobs.iterdir()), [])

    def test_timeout_cleanup_and_reject_extra_flags(self):
        with patch.object(topic, "launch") as launch, patch.object(topic.host, "JOB_TTL", 0):
            with self.assertRaises(RuntimeError):
                topic.search(TITLE)
            self.assertEqual(list(self.jobs.iterdir()), [])
            with self.assertRaises(SystemExit), redirect_stderr(io.StringIO()):
                topic.main([TITLE, "--exec", "touch"])
            self.assertEqual(launch.call_count, 1)

    def test_expired_symlink_and_permissions(self):
        self.jobs.mkdir(parents=True)
        job = "a" * 24
        path = self.jobs / job
        path.write_text(json.dumps(dict(state="queued", expires=time.time()-1,
                                        request=dict(topic=TITLE, focus="", platforms=[]))))
        self.assertFalse(message("load", job)["ok"])
        other = self.jobs / "other"
        path.rename(other)
        path.symlink_to(other)
        self.assertFalse(message("load", job)["ok"])
        self.assertFalse(message("load", "../" + job)["ok"])
        self.assertTrue(other.is_file())
        path.unlink()
        path.write_text(json.dumps(dict(state="queued", expires=time.time()+30,
                                        request=dict(topic=TITLE, focus="", platforms=[]))))
        path.chmod(0o644)
        self.assertFalse(message("load", job)["ok"])
        self.assertFalse(message("load", "b" * 24)["ok"])


if __name__ == "__main__":
    unittest.main()
