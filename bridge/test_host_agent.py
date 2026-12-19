"""Offline native messaging tests. No model, Chrome profile or CLI is opened."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock, patch


spec = importlib.util.spec_from_file_location("host", Path(__file__).with_name("host.py"))
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)

MODEL = "example-1.0-m"
PLAN = {"type": "agent-call", "stage": "plan", "data": {"topic": "KV cache"}}
READ = {"type": "agent-call", "stage": "read",
        "data": {"topic": "KV cache", "intent": "concept", "picks": []}}


class HostAgent(unittest.TestCase):
    def setUp(self):
        self.runner = Mock()
        self.runner.RunnerError = host.local_module("codex_runner").RunnerError
        modules = {"codex_runner": self.runner, "agent_schema": host.local_module("agent_schema")}
        loader = patch.object(host, "local_module", side_effect=modules.get)
        loader.start()
        self.addCleanup(loader.stop)

    def test_status_keeps_default_levels_and_adds_per_model_choices(self):
        self.runner.available.return_value = False
        offline = host.agent_status()
        self.assertEqual(offline["models"], [])
        self.assertEqual(offline["efforts"], [])
        self.runner.model_catalog.assert_not_called()
        self.runner.available.return_value = True
        self.runner.supported_efforts.return_value = ["low"]
        models = [{"id": MODEL, "name": "Example", "efforts": ["high"], "defaultEffort": "high"}]
        self.runner.model_catalog.return_value = models
        self.assertEqual(host.agent_status(), {
            "ok": True, "version": 1, "available": True, "efforts": ["low"],
            "models": models, "details": ["brief", "standard", "detailed"],
        })
        self.runner.run.assert_not_called()

    def test_model_effort_and_detail_do_not_override_each_other(self):
        self.runner.run.return_value = dict(intent="concept", summary="", example="生成下一字时复用前文。",
                                            answer="复用已有键和值。", steps=[], refs=[], cards=[])
        for model, effort, detail in ((None, "low", "standard"),
                                      (MODEL, "high", "brief"), (MODEL, "low", "detailed")):
            opts = {} if model is None else dict(model=model, effort=effort, detail=detail)
            reply = host.agent_message(dict(READ, **opts), lambda: False)
            self.assertTrue(reply["ok"])
            prompt, _ = self.runner.run.call_args.args
            actual = self.runner.run.call_args.kwargs
            self.assertEqual(actual["model"], model)
            self.assertEqual(actual["effort"], effort)
            self.assertEqual(actual["detail"], detail)
            self.assertEqual(actual["timeout"], host.TIMEOUTS[effort]["read"])
            self.assertNotIn(MODEL, prompt)
            self.assertIn({"brief": "简洁", "standard": "标准", "detailed": "详细"}[detail] + "回答", prompt)
        self.runner.run.return_value = dict(self.runner.run.return_value, refs=[1])
        self.assertEqual(host.agent_message(dict(READ, detail="detailed"), lambda: False),
                         {"ok": False, "code": "invalid"})

    def test_invalid_options_rejected_before_run(self):
        for field, values in (("model", (None, [], 3, True, "", "--flag", "../file", "a\n", "a --flag", "x"*97)),
                              ("detail", (None, [], 3, True, "", "verbose", "brief\n"))):
            for value in values:
                opts = {field: value}
                with self.subTest(field=field, value=value):
                    self.assertEqual(host.agent_message(dict(PLAN, **opts), lambda: False),
                                     {"ok": False, "code": "input"})
                    if value is not None:
                        with self.assertRaises(ValueError):
                            host.topic_request("KV cache", "", [], codex=True, **opts)
        self.runner.run.assert_not_called()

    def test_stale_catalog_never_retries_with_another_model(self):
        self.runner.run.side_effect = self.runner.RunnerError("model")
        self.assertEqual(host.agent_message(dict(PLAN, model=MODEL, detail="detailed"), lambda: False),
                         {"ok": False, "code": "model"})
        self.runner.run.assert_called_once()
        self.assertEqual(self.runner.run.call_args.kwargs["model"], MODEL)
        self.assertNotIn("详细回答", self.runner.run.call_args.args[0])

    def test_topic_options_require_codex_and_survive_job_revalidation(self):
        for opts in (dict(model=MODEL), dict(detail="standard"),
                     dict(model=MODEL, detail="detailed", effort="high")):
            with self.assertRaises(ValueError):
                host.topic_request("KV cache", "", [], **opts)
            job = host.topic_request("KV cache", "", [], codex=True, **opts)
            self.assertEqual(host.topic_request(**job), job)
            self.assertEqual({k: job[k] for k in opts}, opts)


if __name__ == "__main__":
    unittest.main()
