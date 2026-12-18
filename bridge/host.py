#!/usr/bin/python3 -I
"""One local Native Messaging frame in, one receipt out. No network or user-provided commands."""
import base64
import json
import os
import re
import secrets
import struct
import subprocess
import sys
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
    result = {"id": item["id"].lower()}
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


def inbox():
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    directory = os.open(Path.home(), flags)
    try:
        for name in ("Library", "Application Support", "RednoteBrief", "inbox"):
            try:
                os.mkdir(name, mode=0o700, dir_fd=directory)
            except FileExistsError:
                pass
            child = os.open(name, flags, dir_fd=directory)
            os.close(directory)
            directory = child
            if name in ("RednoteBrief", "inbox"):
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
        if isinstance(frame, dict) and frame.get("type") == "ocr":
            response = ocr(frame)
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
