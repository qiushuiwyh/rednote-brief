"""One desktop request per process. Keep stdin open while awaiting a call."""
import json
import os
import sys

import agent_schema
import codex_runner
import host


def dispatch():
    line = sys.stdin.buffer.readline(host.LIMIT + 2)
    if len(line.rstrip(b"\n")) > host.LIMIT:
        raise ValueError
    frame = json.loads(line.decode("utf-8"))
    # The browser host uses file paths for sibling imports. Frozen builds use
    # only the same two trusted modules, linked directly into the executable.
    host.local_module = {"agent_schema": agent_schema, "codex_runner": codex_runner}.__getitem__
    if frame == {"type": "agent-status"}:
        return host.agent_status()
    if isinstance(frame, dict) and frame.get("type") == "agent-call":
        return host.native_agent(frame)
    raise ValueError


if __name__ == "__main__":
    os.umask(0o077)
    try:
        response = dispatch()
    except (TypeError, ValueError, KeyError, RecursionError):
        response = {"ok": False, "code": "input"}
    except Exception:
        response = {"ok": False, "code": "invalid"}
    print(json.dumps(response, separators=(",", ":")), flush=True)
