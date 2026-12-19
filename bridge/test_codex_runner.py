"""Offline only: a fake CLI subprocess exercises the actual pipes and cleanup."""
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("codex_runner", Path(__file__).with_name("codex_runner.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)

FAKE = '''
import json, os, sys, time
from pathlib import Path
root=Path(__file__).parent
args=sys.argv[1:]
mode=(root/"mode").read_text()
if args[-2:]==["login","status"]:
    if mode=="signed-out":
        print("Not logged in", file=sys.stderr)
        sys.exit(1)
    if mode=="api":
        print("Logged in using API key", file=sys.stderr)
    else:
        print("Logged in using ChatGPT", file=sys.stderr)
    sys.exit(0)
assert "exec" in args
if mode=="slow":
    (root/"pid").write_text(str(os.getpid()))
    time.sleep(20)
prompt=sys.stdin.buffer.read().decode("utf8")
schema=json.loads(Path(args[args.index("--output-schema")+1]).read_text())
out=Path(args[args.index("--output-last-message")+1])
(root/"capture").write_text(json.dumps({
    "keys":sorted(os.environ.keys()), "cwd":os.getcwd(), "args":args,
    "prompt":prompt, "schema":schema, "files":os.listdir(".")
}))
if mode in ("login-error","busy","failed","unsupported"):
    print({"login-error":"401 Unauthorized","busy":"429 rate limit","failed":"failure",
           "unsupported":"model_not_found"}[mode],
          "sensitive-diagnostics", file=sys.stderr)
    sys.exit(1)
if mode=="missing":
    sys.exit(0)
if mode=="delay":
    time.sleep(0.35)
values={"bad":"{broken","list":"[]","large":"x"*100000}
out.write_text(values.get(mode,json.dumps({"answer":"完成"})))
print("do not parse the stdout stream")
'''


class TestCodexRunner(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.fake = self.root / "fake.py"
        self.fake.write_text(FAKE, encoding="utf8")
        self.catalog = self.root / ".codex" / "models_cache.json"
        self.catalog.parent.mkdir()
        self.mode("ok")
        self.capture = self.root / "capture"
        self.schema = {"type": "object", "properties": {"answer": {"type": "string"}}}
        self.prompt = "示例 $(exit 1)\n---example"
        for p in (patch.object(runner, "_binary", return_value=self.fake),
                  patch.object(runner, "_SANDBOX", sys.executable),
                  patch.object(runner.sys, "platform", "darwin"),
                  patch.dict(os.environ, {"HOME": str(self.root), "OPENAI_API_KEY": "fake", "CODEX_THREAD_ID": "fake",
                                          "CODEX_HOME": "/unrelated", "PYTHONPATH": "/unrelated"})):
            p.start()
            self.addCleanup(p.stop)
        # Use the unmodified Codex arguments but never invoke Codex, the Mac
        # sandbox, or any model, even when a real session is available.
        build = runner._command

        def fake_command(*args):
            actual = build(*args)
            self.assertIn("deny process-exec", actual[actual.index("-p") + 1])
            return [sys.executable, "-IB", str(self.fake)] + actual[actual.index("--no-daemon"):]

        intercept = patch.object(runner, "_command", side_effect=fake_command)
        intercept.start()
        self.addCleanup(intercept.stop)

    def mode(self, value):
        (self.root / "mode").write_text(value)

    def error(self, expected, **opts):
        with self.assertRaises(runner.RunnerError) as raised:
            runner.run(self.prompt, self.schema, **opts)
        self.assertEqual(raised.exception.code, expected)
        self.assertEqual(str(raised.exception), expected)

    def test_prompt_is_data_and_private(self):
        self.assertTrue(runner.available())
        self.assertEqual(runner.run(self.prompt, self.schema), {"answer": "完成"})
        obj = json.loads(self.capture.read_text())
        self.assertEqual(obj["prompt"], self.prompt)
        self.assertEqual(obj["schema"], self.schema)
        self.assertFalse(set(obj["keys"]) & {"OPENAI_API_KEY", "CODEX_THREAD_ID", "PYTHONPATH"})
        self.assertEqual(obj["files"], [])
        self.assertFalse(Path(obj["cwd"]).parent.exists())
        args = obj["args"]
        self.assertIn('model_reasoning_effort="low"', args)
        self.assertNotIn("--model", args)
        self.assertFalse(any(a.startswith("model_verbosity=") for a in args))
        self.assertNotIn(self.prompt, " ".join(args))
        self.assertEqual(args[-1], "-")
        for flag in ("--no-daemon", "--no-subagents", "--ignore-user-config", "--ephemeral", "--skip-git-repo-check",
                     'web_search="disabled"', "memories.use_memories=false", "mcp_servers={}",
                     "project_doc_max_bytes=0", 'history.persistence="none"'):
            self.assertIn(flag, args)
        self.assertEqual(args[args.index("--sandbox") + 1], "read-only")
        for tool in ("shell_tool", "plugins", "hooks", "apps", "view_image", "browser_use"):
            self.assertEqual(args[args.index(tool) - 1], "--disable")

    def model(self, levels, **fields):
        return {"visibility": "list", "priority": 1,
                "supported_reasoning_levels": [{"effort": level} for level in levels], **fields}

    def test_catalog_intersection_and_default(self):
        models = [self.model(["max"], visibility="hide", priority=0),
                  self.model(["max"], priority=2),
                  self.model(["low", "medium", "high", "ignored"]),
                  self.model(["low", "high", "xhigh", "max", "persistent"])]
        self.catalog.write_text(json.dumps({"models": models}))
        self.assertEqual(runner.supported_efforts(), ("low", "high"))
        models[3]["is_default"] = True
        self.catalog.write_text(json.dumps({"models": models}))
        self.assertEqual(runner.supported_efforts(), ("low", "high", "xhigh", "max", "persistent"))

    def test_catalog_is_ordered_deduplicated_and_minimal(self):
        models = [
            None, self.model(["max"], slug="hidden", visibility="hide", priority=0),
            self.model(["low"], slug="other", priority=5),
            self.model(["low"], slug="fallback", display_name="bad\nlabel", priority=2),
            self.model(["high", "low", "low", "unknown"], slug="other",
                       display_name="Second", default_reasoning_level="unknown"),
            self.model(["ultra", "high", "persistent"], slug="first.1-test", is_default=True,
                       priority=10, default_reasoning_level="ultra", support_verbosity=True,
                       display_name="First.1 Test", description="private"),
            self.model(["future-only"], slug="unknown"),
            self.model(["low"], slug="invalid", supported_reasoning_levels=[None, {"effort": []}]),
        ]
        for slug in [None, [], "--model", "foo bar", "a/b", "a\n", "a" * 97]:
            models.append(self.model(["low"], slug=slug))
        self.catalog.write_text(json.dumps({"models": models, "identity": "private"}))
        with patch.object(runner, "_invoke") as invoke:
            self.assertEqual(runner.model_catalog(), [
                {"id": "first.1-test", "name": "First.1 Test",
                 "efforts": ["high", "ultra", "persistent"], "defaultEffort": "ultra"},
                {"id": "other", "name": "Second", "efforts": ["low", "high"], "defaultEffort": "low"},
                {"id": "fallback", "name": "fallback", "efforts": ["low"], "defaultEffort": "low"},
            ])
            invoke.assert_not_called()

    def test_model_effort_and_detail_are_independent(self):
        models = [self.model(["medium"], slug="default", is_default=True),
                  self.model(["high", "persistent"], slug="other", support_verbosity=True)]
        self.catalog.write_text(json.dumps({"models": models}))
        for detail, verbosity in [("brief", "low"), ("standard", "medium"), ("detailed", "high")]:
            with self.subTest(detail=detail):
                runner.run(self.prompt, self.schema, model="other", detail=detail, effort="persistent")
                args = json.loads(self.capture.read_text())["args"]
                self.assertEqual(args.count("--model"), 1)
                self.assertEqual(args[args.index("--model") + 1], "other")
                self.assertEqual([a for a in args if a.startswith("model_verbosity=")],
                                 [f'model_verbosity="{verbosity}"'])
                self.assertEqual([a for a in args if a.startswith("model_reasoning_effort=")],
                                 ['model_reasoning_effort="persistent"'])
                self.assertIn("--no-subagents", args)
                for tool in ("multi_agent", "multi_agent_v2"):
                    self.assertEqual(args[args.index(tool) - 1], "--disable")
        runner.run(self.prompt, self.schema, model="default", effort="medium", detail="detailed")
        args = json.loads(self.capture.read_text())["args"]
        self.assertEqual(args[args.index("--model") + 1], "default")
        self.assertFalse(any(a.startswith("model_verbosity=") for a in args))

    def test_no_fallback_when_a_model_or_level_disappears(self):
        self.catalog.write_text(json.dumps({"models": [self.model(["low", "high"], slug="a")]}))
        self.assertEqual(runner.model_catalog()[0]["id"], "a")
        with patch.object(runner, "_invoke") as invoke:
            for value in ("--model", "a --help", "b", {}, 42, ""):
                self.error("model", model=value)
            for detail in ("", "max", [], None, "high --help"):
                self.error("input", detail=detail)
            self.catalog.write_text(json.dumps({"models": [self.model(["low"], slug="a")]}))
            self.error("effort", model="a", effort="high")
            self.catalog.write_text(json.dumps({"models": [self.model(["low"], slug="b")]}))
            self.error("model", model="a")
            os.utime(self.catalog, (1, 1))
            self.error("model", model="b")
            invoke.assert_not_called()

    def test_model_rejected_by_cli_is_not_retried(self):
        self.catalog.write_text(json.dumps({"models": [self.model(["low"], slug="a")]}))
        self.mode("unsupported")
        with patch.object(runner, "_invoke", wraps=runner._invoke) as invoke:
            self.error("model", model="a")
            self.assertEqual(invoke.call_count, 2)  # login status and one exec

    def test_catalog_cache_limits_and_unsupported_level(self):
        for content in ("{", "[]", '{"models":[]}', '{"models":[null]}'):
            self.catalog.write_text(content)
            self.assertEqual(runner.supported_efforts(), ("low", "medium", "high"))
            self.assertEqual(runner.model_catalog(), [])
        self.catalog.write_text(json.dumps({"models": [self.model(runner.EFFORTS, slug="a")]}))
        self.catalog.chmod(0o666)
        self.assertEqual(runner.model_catalog(), [])
        self.catalog.chmod(0o600)
        os.utime(self.catalog, (1, 1))
        self.assertNotIn("max", runner.supported_efforts())
        self.assertEqual(runner.model_catalog(), [])
        self.catalog.unlink()
        other = self.root / "other"
        other.write_text(json.dumps({"models": [self.model(runner.EFFORTS, slug="a")]}))
        self.catalog.symlink_to(other)
        self.assertEqual(runner.model_catalog(), [])
        self.error("effort", effort="max")
        for level in (None, [], 1, "high --shell", "unsupported"):
            self.error("input", effort=level)
        self.error("invalid", timeout=241)
        self.assertFalse(self.capture.exists())

    def test_cli_receives_exactly_one_configured_level(self):
        self.catalog.write_text(json.dumps({"models": [self.model(runner.EFFORTS)]}))
        for level in ("low", "medium", "high", "xhigh", "max", "ultra", "persistent"):
            self.assertEqual(runner.run(self.prompt, self.schema, effort=level, timeout=240),
                             {"answer": "完成"})
            argv = json.loads(self.capture.read_text())["args"]
            self.assertEqual([a for a in argv if a.startswith("model_reasoning_effort=")],
                             [f'model_reasoning_effort="{level}"'])

    def test_polling_reuses_the_same_input(self):
        self.mode("delay")
        prompt = "花" * 25000
        self.assertEqual(runner.run(prompt, self.schema), {"answer": "完成"})
        self.assertEqual(json.loads(self.capture.read_text())["prompt"], prompt)

    def test_absent_cli_does_not_call_model(self):
        with patch.object(runner, "_binary", return_value=None):
            self.assertFalse(runner.available())
            self.error("not_installed")

    def test_signed_out_or_api_session_does_not_call_model(self):
        for mode in ("signed-out", "api"):
            self.mode(mode)
            self.error("login")
            self.assertFalse(self.capture.exists())

    def test_only_valid_objects_and_safe_errors(self):
        for mode, code in (("bad", "invalid"), ("list", "invalid"), ("missing", "invalid"),
                           ("large", "invalid"), ("failed", "unavailable"),
                           ("busy", "busy"), ("login-error", "login")):
            with self.subTest(mode=mode):
                self.mode(mode)
                self.error(code)
                self.assertFalse(Path(json.loads(self.capture.read_text())["cwd"]).exists())

    def test_no_parallel_invocations(self):
        with open(runner.__file__, "rb") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.error("busy")
            self.assertFalse(self.capture.exists())

    def test_timeout(self):
        self.mode("slow")
        start = time.monotonic()
        self.error("timeout", timeout=0.35)
        self.assertLess(time.monotonic() - start, 3)
        self.assertFalse(self.capture.exists())

    def test_cancel_reaps_real_subprocess(self):
        self.mode("slow")
        pid = self.root / "pid"
        self.error("cancelled", timeout=4, cancelled=pid.exists)
        with self.assertRaises(ProcessLookupError):
            os.kill(int(pid.read_text()), 0)

    def test_invalid_inputs_and_early_cancel(self):
        self.error("cancelled", cancelled=lambda: True)
        self.error("invalid", timeout=float("nan"))
        self.prompt = "a" * 100000
        self.error("invalid")
        self.assertFalse(self.capture.exists())


if __name__ == "__main__":
    unittest.main()
