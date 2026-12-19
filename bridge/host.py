#!/usr/bin/python3 -I
"""One local Native Messaging frame in, one receipt out. Only the separate Codex path calls a model. No user-provided commands."""
import base64
import fcntl
import importlib.util
import select
import signal
import json
import os
import re
import secrets
import stat
import struct
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

LIMIT = 1024 * 1024
LINK = re.compile(
    r"(?i)(?:[a-z][a-z0-9+.-]{0,19}://|mailto:|www\.|"
    r"(?<![\w@-])(?:[a-z0-9-]{1,63}\.){1,16}[a-z]{2,24}\b)"
    r"[^\s<>\"'，。！？、；【】（）]*", re.ASCII)
ARXIV = r"\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}(?:v[1-9]\d*)?"
DOI = r"10\.[0-9]{4,9}/[a-zA-Z0-9._;()/+:-]{1,160}"
PAPER = re.compile(r"(?i)\b(?:arxiv\s*[:：]?\s*(" + ARXIV + r")|(" + DOI + r"))", re.ASCII)
SECRET = re.compile(
    r"""(?ix)(?<![a-z0-9])["']?(?:cookie|set-cookie|authorization|proxy-authorization|
    bearer|x[-_]api[-_]key|api[-_]?key|(?:[a-z0-9]+[-_])*(?:token|secret|password|passwd)|
    xsec[-_]source|web[-_]session|session(?:[-_]?id)?|sign(?:ature)?|x[-_]s(?:[-_]common)?|
    access[-_]key|验证码|令牌|密钥|密码)["']?(?:[ \t]*[=:：]|[ \t]+)[^\n]*""")
OPAQUE = re.compile(
    r"(?i)(?:\b(?:sk-|gh[pousr]_|github_pat_|AIza|eyJ)[a-z0-9_.=-]{6,}|"
    r"[a-z0-9_+=/-]{32,}|[\w.+-]{1,64}@[\w.-]{1,254}\.[a-z]{2,24}|(?:/Users/|/home/|~/)[^\s]*)",
    re.ASCII)


def canonical(raw):
    """Only first-party, syntactically public identifiers. Never follow a link."""
    if len(raw) > 1024:
        return None
    if not re.match(r"(?i)^https?://", raw):
        raw = "https://" + raw
    try:
        url = urlsplit(raw)
    except ValueError:
        return None
    host = url.netloc.lower()
    path = url.path.rstrip(".,;!/")
    if host in ("arxiv.org", "www.arxiv.org"):
        match = re.fullmatch(r"/(?:abs|pdf)/(" + ARXIV + r")(?:\.pdf)?", path)
        if match:
            return "https://arxiv.org/abs/" + match[1]
    if host in ("github.com", "www.github.com"):
        match = re.fullmatch(r"/([A-Za-z0-9][A-Za-z0-9-]{0,38})/([a-zA-Z0-9_.-]{1,104})", path)
        if match:
            owner, repo = match[1], match[2].removesuffix(".git")
            if repo and repo not in (".", "..") and len(repo) <= 100 and not re.search(r"(?i)^(?:sk-|gh[pousr]_|github_pat_|AIza|eyJ)", repo):
                return "https://github.com/" + owner + "/" + repo
    if host in ("doi.org", "dx.doi.org") and re.fullmatch("/" + DOI, path):
        return "https://doi.org" + path
    return None


def clean(value, length, refs=None):
    if not isinstance(value, str):
        raise ValueError
    value = value.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[\x00-\x08\x0b-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069]", "", value)
    def keep(ref):
        if refs is not None and ref and ref not in refs and len(refs) < 5:
            refs.append(ref)
        return ""
    def paper(match):
        return keep(canonical("arxiv.org/abs/" + match[1] if match[1] else "doi.org/" + match[2]))
    text = LINK.sub(lambda m: keep(canonical(m[0].rstrip(").,;!"))), text)
    text = SECRET.sub("", text)
    text = PAPER.sub(paper, text)
    return OPAQUE.sub("", text).strip()[:length]


def strings(item, key):
    values = item.get(key, [])
    if not isinstance(values, list) or not all(isinstance(x, str) for x in values):
        raise ValueError
    return values[:16]


SOURCE_DATE = re.compile(
    r"\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d{1,6})?"
    r"(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)))?", re.ASCII)


def publication(item, platform):
    """Only original source timestamps. Never infer a date from the job or file."""
    date, kind = item.get("date", ""), item.get("dateKind", "")
    if date == "" and kind == "":
        return {}
    if not isinstance(date, str) or not SOURCE_DATE.fullmatch(date):
        raise ValueError
    fmt = "%Y-%m-%d"
    if "T" in date:
        fmt += "T%H:%M:%S" + (".%f" if "." in date else "") + "%z"
    datetime.strptime(date, fmt)  # Reject invalid calendar dates and clock times.
    if platform == "wiki":
        allowed = ("updated",)
    elif platform == "github" and re.fullmatch(r"https://github\.com/[^/]+/[^/]+", item["url"]):
        allowed = ("created",)
    elif platform in ("zhihu", "xhs"):
        allowed = ("", "published", "updated")
    else:
        allowed = ("", "published")
    if kind not in allowed:
        raise ValueError
    return {"date": date, **({"dateKind": kind} if kind else {})}


def brief(card):
    """Keep only the five display fields. Card text never adds lookup targets."""
    if not isinstance(card, dict) or type(card.get("eligible")) is not bool:
        raise ValueError
    seconds = card.get("seconds")
    if type(seconds) is not int or not 1 <= seconds <= 600:
        raise ValueError
    result = {}
    for key, limit in (("summary", 240), ("value", 160), ("source", 80)):
        text = card.get(key)
        if not isinstance(text, str) or len(text) > limit:
            raise ValueError
        result[key] = " ".join(clean(text, limit).split())
    result["eligible"] = card["eligible"]
    result["seconds"] = seconds
    return result


def note(item):
    if not isinstance(item, dict) or not re.fullmatch(r"[A-Fa-f0-9]{24}", item["id"]):
        raise ValueError
    refs = []
    for value in strings(item, "references"):
        value = value.strip()
        if re.fullmatch(ARXIV, value):
            value = "arxiv.org/abs/" + value
        if re.fullmatch(DOI, value):
            value = "doi.org/" + value
        ref = canonical(value)
        if ref and ref not in refs and len(refs) < 5:
            refs.append(ref)
    result = {"id": item["id"].lower(), **publication(item, "xhs")}
    for key, size in (("title", 500), ("author", 150), ("body", 32000), ("ocr", 50000)):
        if key != "ocr" or key in item:
            result[key] = clean(item.get(key, ""), size, refs)
    for key in ("reasons", "topics"):
        result[key] = list(filter(None, (clean(v, 300) for v in strings(item, key))))
    if "brief" in item:
        result["brief"] = brief(item["brief"])
    result["references"] = refs
    return result


def validate(frame):
    if not isinstance(frame, dict) or frame.get("type") != "save":
        raise ValueError
    data = frame["payload"]
    if not isinstance(data, dict) or type(data["version"]) is not int or data["version"] != 2:
        raise ValueError
    if not re.fullmatch(r"[a-zA-Z0-9]{12,48}", data["runId"]):
        raise ValueError
    if data["status"] not in ("ok", "error", "empty"):
        raise ValueError
    if type(data["feedCount"]) is not int or not 0 <= data["feedCount"] <= 2**31-1:
        raise ValueError
    if not isinstance(data["items"], list) or len(data["items"]) > 3:
        raise ValueError
    result = {k: data[k] for k in ("version", "runId", "status", "feedCount")}
    if "budget" in data:
        if type(data["budget"]) is not int or data["budget"] not in (15, 30, 60):
            raise ValueError
        result["budget"] = data["budget"]
    result["items"] = [note(item) for item in data["items"]] if data["status"] == "ok" else []
    if "reason" in data:
        result["reason"] = clean(data["reason"], 500)
    result["generatedAt"] = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    return result


def inbox(folder="inbox"):
    if folder not in ("inbox", "jobs"):
        raise ValueError
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    directory = os.open(Path.home(), flags)
    try:
        for name in ("Library", "Application Support", "RednoteBrief", folder):
            try:
                os.mkdir(name, mode=0o700, dir_fd=directory)
            except FileExistsError:
                pass
            child = os.open(name, flags, dir_fd=directory)
            os.close(directory)
            directory = child
            if name in ("RednoteBrief", folder):
                if os.fstat(directory).st_uid != os.getuid():
                    raise PermissionError
                os.fchmod(directory, 0o700)
        return directory
    except BaseException:
        os.close(directory)
        raise


def save(data):
    content = json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8") + b"\n"
    temp = "." + secrets.token_hex(16) + ".tmp"
    directory = inbox()
    try:
        fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=directory)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(content)
                stream.flush()
                os.fsync(stream.fileno())
            # Publish the complete inode only if the destination does not exist.
            os.link(temp, data["runId"] + ".json", src_dir_fd=directory, dst_dir_fd=directory)
        finally:
            os.unlink(temp, dir_fd=directory)
    finally:
        os.close(directory)


def check_jpeg(raw):
    """Bound the frame before handing a single baseline/progressive JPEG to ImageIO."""
    if len(raw) > 750000 or raw[:2] != b"\xff\xd8" or raw[-2:] != b"\xff\xd9":
        raise ValueError
    pos = 2
    have_size = False
    while pos + 4 <= len(raw) and raw[pos] == 255:
        marker = raw[pos + 1]
        length, = struct.unpack_from(">H", raw, pos + 2)
        end = pos + 2 + length
        if length < 2 or end > len(raw):
            raise ValueError
        if marker in (0xc0, 0xc2):
            if have_size or length < 11 or raw[pos + 4] != 8:
                raise ValueError
            height, width = struct.unpack_from(">HH", raw, pos + 5)
            if not (0 < width <= 4096 and 0 < height <= 4096 and width * height <= 8000000):
                raise ValueError
            have_size = True
        elif marker == 0xda and have_size:
            return
        elif marker not in (0xc4, 0xdb, 0xdd, 0xfe) and not 0xe0 <= marker <= 0xef:
            raise ValueError
        pos = end
    raise ValueError


def ocr(frame):
    encoded = frame["image"]
    if set(frame) != {"type", "image"} or not isinstance(encoded, str) or len(encoded) > 1000000:
        raise ValueError
    raw = base64.b64decode(encoded, validate=True)
    # Some image exporters append a short private trailer. Never pass it to Vision.
    marker = raw.rfind(b"\xff\xd9", max(0, len(raw) - 66))
    if marker < 0:
        raise ValueError
    raw = raw[:marker + 2]
    check_jpeg(raw)
    worker = Path(__file__).resolve().with_name("ocr.js")
    if not worker.is_file() or worker.is_symlink():
        raise ValueError
    proc = subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", str(worker)],
                          input=raw, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          check=True, timeout=15)
    text = json.loads(proc.stdout.decode("utf-8"))
    if not isinstance(text, str) or not text.strip() or len(text) > 20000:
        raise ValueError
    return {"ok": True, "text": text}


JOB_TTL = 180
# Seconds allowed for each independent Codex call, plus the whole Chrome
# job, including launching Chrome, public/social search and returning results.
TIMEOUTS = {
    "low":    {"plan": 32,  "read": 70,  "job": JOB_TTL},
    "medium": {"plan": 50,  "read": 100, "job": 230},
    "high":   {"plan": 80,  "read": 140, "job": 300},
    "xhigh":  {"plan": 110, "read": 180, "job": 370},
    "max":    {"plan": 150, "read": 240, "job": 480},
    "ultra":  {"plan": 150, "read": 240, "job": 480},
    "persistent": {"plan": 150, "read": 240, "job": 480},
}
DETAILS = ("brief", "standard", "detailed")
MODEL_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,95}")
JOB_NAME = re.compile(r"[a-f0-9]{24}")
POST_LINK = {
    "github": r"github\.com/[A-Za-z0-9-]+/[A-Za-z0-9_.-]+(?:/issues/[0-9]+)?",
    "hn": r"news\.ycombinator\.com/item\?id=[0-9]+",
    "stackoverflow": r"stackoverflow\.com/(?:questions|a)/[0-9]+",
    "wiki": r"(?:zh|en)\.wikipedia\.org/wiki/[^\s?#\\]+",
    "xhs": r"(?:www\.)?xiaohongshu\.com/explore/[0-9a-f]{24}",
    "zhihu": r"(?:www\.zhihu\.com/question/[0-9]+(?:/answer/[0-9]+)?|zhuanlan\.zhihu\.com/p/[0-9]+)",
    "x": r"x\.com/[A-Za-z0-9_]+/status/[0-9]+",
}


def topic_request(topic, focus, platforms, codex=False, share_focus=False, effort=None,
                  model=None, detail=None):
    for text in (topic, focus):
        if not isinstance(text, str) or len(text.encode("utf-16-le")) > 200 or not text.isprintable():
            raise ValueError
    if (not topic.strip() or not isinstance(platforms, list)
            or any(p not in POST_LINK for p in platforms) or len(platforms) != len(set(platforms))):
        raise ValueError
    if type(codex) is not bool or type(share_focus) is not bool or (share_focus and not codex):
        raise ValueError
    options = {"codex": True, "share_focus": share_focus} if codex else {}
    if effort is not None:
        if not codex or not isinstance(effort, str) or effort not in TIMEOUTS:
            raise ValueError
        if effort != "low":
            options["effort"] = effort
    if model is not None:
        if not codex or not isinstance(model, str) or not MODEL_ID.fullmatch(model):
            raise ValueError
        options["model"] = model
    if detail is not None:
        if not codex or detail not in DETAILS:
            raise ValueError
        options["detail"] = detail
    return {"topic": " ".join(topic.split()), "focus": focus.strip(), "platforms": platforms, **options}


def job_ttl(request):
    return TIMEOUTS[request["effort"]]["job"] if "effort" in request else JOB_TTL


def topic_text(value, limit=1000):
    # A name like llama.cpp isn't a lookup target. Retain names and code terms.
    if not isinstance(value, str) or len(value) > 4096:
        raise ValueError
    value = re.sub(r"[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]", " ", value)
    value = re.sub(r"(?i)(?:[a-z][a-z0-9+.-]{0,19}://|mailto:|www\.)[^\s<>。！？、，]+", "", value)
    return OPAQUE.sub("", SECRET.sub("", value)).strip()[:limit]


def topic_rating(rating):
    """A browser-computed recommendation, never an independent fact check."""
    if not isinstance(rating, dict) or set(rating) != {"score", "parts"}:
        raise ValueError
    score, parts = rating["score"], rating["parts"]
    if (type(score) is not int or not 0 <= score <= 100
            or not isinstance(parts, list) or len(parts) not in (3, 4)):
        raise ValueError
    criteria = [("话题匹配", 35), ("关注条件", 15)] if len(parts) == 4 else [("话题匹配", 50)]
    criteria += [("内容具体度", 30), ("材料可读性", 20)]
    total = 0
    for part, (label, maximum) in zip(parts, criteria):
        if not isinstance(part, dict) or set(part) != {"name", "points", "max", "reason"}:
            raise ValueError
        points, reason = part["points"], part["reason"]
        if (part["name"] != label or type(part["max"]) is not int or part["max"] != maximum
                or type(points) is not int or not 0 <= points <= maximum or points % 5
                or not isinstance(reason, str) or not re.fullmatch(r"[\u4e00-\u9fff、，]{1,40}", reason)):
            raise ValueError
        total += points
    if score != total:
        raise ValueError
    return rating


def topic_result(data, request):
    """Keep citations and extracts as untrusted JSON strings. Never resolve URLs or run content."""
    if data["topic"] != request["topic"] and not (data.get("error") and data["topic"] == "" and not data["picks"]):
        raise ValueError
    picks, sources, advice = data["picks"], data["sources"], data["advice"]
    if not isinstance(picks, list) or len(picks) > 10 or not isinstance(sources, list):
        raise ValueError
    result = {"topic": data["topic"], "picks": [], "sources": []}
    seen = set()
    for entry in sources:
        pid, count, status = entry["id"], entry["count"], entry["status"]
        if (pid not in (request["platforms"] or POST_LINK) or pid in seen or
                type(count) is not int or not 0 <= count <= 10000 or
                status not in ("ok", "empty", "blocked", "login", "permission", "unavailable", "busy", "ready")):
            raise ValueError
        seen.add(pid)
        result["sources"].append({"id": pid, "count": count, "status": status})
    for item in picks:
        pid, url = item["platform"], item["url"]
        if (pid not in seen or len(url) > 4096 or not re.fullmatch("https://" + POST_LINK[pid], url)
                or not re.fullmatch(r"[A-Za-z0-9_./#-]{1,180}", item["id"])):
            raise ValueError
        pick = {"platform": pid, "id": item["id"], "url": url, **publication(item, pid)}
        for key in ("title", "summary", "source", "kind", "why", "value", "author", "license", "coverage"):
            if key in item:
                pick[key] = topic_text(item[key])
        if "rating" in item:
            pick["rating"] = topic_rating(item["rating"])
        if item.get("authorURL"):
            if pid != "stackoverflow" or not re.fullmatch(r"https://stackoverflow\.com/users/[0-9]+", item["authorURL"]):
                raise ValueError
            pick["authorURL"] = item["authorURL"]
        result["picks"].append(pick)
    refs = advice["refs"]
    if (not isinstance(refs, list) or len(refs) > len(picks)
            or any(type(i) is not int or not 1 <= i <= len(picks) for i in refs)):
        raise ValueError
    result["advice"] = {"text": topic_text(advice["text"]), "refs": refs}
    if request.get("codex") and not data.get("error"):
        contract = local_module("agent_schema")
        state = data.get("agent", "unavailable")
        if state not in ("complete", "partial", "unavailable", "cancelled"):
            raise ValueError
        result["agent"] = state
        if data.get("plan") is not None:
            result["plan"] = contract.validate("plan", data["plan"], {"topic": request["topic"]})
        if data.get("insight") is not None:
            read = data["insight"]
            intent = result.get("plan", {}).get("intent", read["intent"])
            result["insight"] = contract.validate("read", read, {"picks": picks, "intent": intent})
        if state == "complete" and not ("plan" in result and "insight" in result):
            raise ValueError
    if data.get("error"):
        result["error"] = topic_text(data["error"], 500)
    return result


def write_job(stream, data):
    raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
    if len(raw) > LIMIT:
        raise ValueError
    stream.seek(0)
    stream.write(raw)
    stream.truncate()
    stream.flush()


def topic_message(frame):
    """Exactly one load and one finish. A Chrome message cannot create a job."""
    job = frame["job"]
    loading = frame["type"] == "topic-load"
    keys = {"type", "job"} if loading else {"type", "job", "result"}
    if loading and frame.get("choices") is True:
        keys.add("choices")
    if set(frame) != keys or not JOB_NAME.fullmatch(job):
        raise ValueError
    directory = inbox("jobs")
    try:
        fd = os.open(job, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    finally:
        os.close(directory)
    with os.fdopen(fd, "r+b") as stream:
        fcntl.flock(fd, fcntl.LOCK_EX)
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1
                or stat.S_IMODE(info.st_mode) != 0o600 or info.st_size > LIMIT):
            raise PermissionError
        payload = json.loads(stream.read(LIMIT))
        request = topic_request(**payload["request"])
        if not 0 < payload["expires"] - time.time() <= job_ttl(request):
            raise ValueError
        if loading and payload["state"] == "queued":
            # Older extensions silently ignore these fields and run another model.
            if ("model" in request or "detail" in request) and not frame.get("choices"):
                error = "请更新并重新加载半刻扩展，确认本机助手已连接，再使用模型或回答详略选项。"
                write_job(stream, {"state": "done", "result": {"error": error}})
                return {"ok": False, "error": error}
            write_job(stream, dict(payload, state="claimed"))
            return {"ok": True, **request}
        if not loading and payload["state"] == "claimed":
            result = topic_result(frame["result"], request)
            write_job(stream, {"state": "done", "result": result})
            return {"ok": True}
        raise ValueError


def local_module(name):
    # Only installed siblings, never a module name, cwd or executable chosen by the page.
    if name not in ("agent_schema", "codex_runner"):
        raise ValueError
    file = Path(__file__).resolve().with_name(name + ".py")
    if file.is_symlink() or not file.is_file():
        raise OSError
    spec = importlib.util.spec_from_file_location(name, file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def agent_status():
    runner = local_module("codex_runner")
    available = runner.available()
    return {"ok": True, "version": 1, "available": available,
            "efforts": runner.supported_efforts() if available else [],
            "models": runner.model_catalog() if available else [],
            "details": list(DETAILS)}


def agent_message(frame, cancelled):
    if set(frame) - {"effort", "model", "detail"} != {"type", "stage", "data"} or frame["stage"] not in ("plan", "read"):
        raise ValueError
    effort = frame.get("effort", "low")
    detail = frame.get("detail", "standard")
    model = frame.get("model")
    if (not isinstance(effort, str) or effort not in TIMEOUTS or detail not in DETAILS
            or ("model" in frame and (not isinstance(model, str) or not MODEL_ID.fullmatch(model)))):
        return {"ok": False, "code": "input"}
    contract = local_module("agent_schema")
    runner = local_module("codex_runner")
    stage = frame["stage"]
    try:
        prompt, schema, data = contract.prepare(stage, frame["data"], detail=detail)
    except (KeyError, ValueError, TypeError, AttributeError):
        return {"ok": False, "code": "input"}
    if cancelled():
        return {"ok": False, "code": "cancelled"}
    try:
        raw = runner.run(prompt, schema, timeout=TIMEOUTS[effort][stage], cancelled=cancelled,
                         effort=effort, model=model, detail=detail)
        return {"ok": True, "data": contract.validate(stage, raw, data)}
    except runner.RunnerError as exc:
        return {"ok": False, "code": exc.code}
    except (ValueError, TypeError, KeyError, AttributeError):
        return {"ok": False, "code": "invalid"}


def native_agent(frame):
    # connectNative keeps the input open until the user cancels/closes the page.
    interrupted = False
    def stop(*_):
        nonlocal interrupted
        interrupted = True
    signal.signal(signal.SIGTERM, stop)
    def cancelled():
        return interrupted or bool(select.select([sys.stdin], [], [], 0)[0])
    return agent_message(frame, cancelled)


def main():
    os.umask(0o077)
    try:
        size, = struct.unpack("<I", sys.stdin.buffer.read(4))
        if not 0 < size <= LIMIT:
            raise ValueError
        raw = sys.stdin.buffer.read(size)
        if len(raw) != size:
            raise ValueError
        frame = json.loads(raw.decode("utf-8"))
        if isinstance(frame, dict) and frame.get("type") == "agent-call":
            response = native_agent(frame)
        elif isinstance(frame, dict) and frame.get("type") == "agent-status" and len(frame)==1:
            response = agent_status()
        elif isinstance(frame, dict) and frame.get("type") == "ocr":
            response = ocr(frame)
        elif isinstance(frame, dict) and frame.get("type") in ("topic-load", "topic-finish"):
            response = topic_message(frame)
        else:
            data = validate(frame)
            save(data)
            response = {"ok": True, "count": len(data["items"])}
    except Exception:
        response = {"ok": False}
    encoded = json.dumps(response).encode("ascii")
    sys.stdout.buffer.write(struct.pack("<I", len(encoded)) + encoded)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    main()
