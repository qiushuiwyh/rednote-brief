"""Check public catalogue identities only. No note text or arbitrary URLs leave the machine."""
import argparse
import http.client
import json
from pathlib import Path
import re
import sys
import threading
import time
import xml.etree.ElementTree as ET

LIMIT = 512 * 1024
MAX_CALLS = 5
ARXIV = r"[0-9]{2}(?:0[1-9]|1[0-2])\.[0-9]{4,5}(?:v[1-9][0-9]{0,2})?"
RULES = {
    "arXiv": (r"https://arxiv\.org/(?:abs|pdf)/(" + ARXIV + r")(?:\.pdf)?",
              "export.arxiv.org", "/api/query?id_list=", "https://arxiv.org/abs/"),
    "GitHub": (r"https://github\.com/([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?/[A-Za-z0-9_.-]{1,100})/?",
               "api.github.com", "/repos/", "https://github.com/"),
    "Crossref": (r"https://doi\.org/(10\.[0-9]{4,9}/[A-Za-z0-9][A-Za-z0-9_.():;-]{0,149})",
                 "api.crossref.org", "/works/", "https://doi.org/")
}


def identify(url):
    if not isinstance(url, str) or len(url) > 200:
        return None
    for provider, (pattern, _, _, _) in RULES.items():
        match = re.fullmatch(pattern, url)
        if match:
            ident = match.group(1)
            if ident.split("/")[-1] not in (".", "..") and not ("/abs/" in url and url.endswith(".pdf")):
                return provider, ident
    return None


def metadata(provider, ident, raw):
    """Require exact identity from the official service, even for HTTP 200."""
    text = raw.decode("utf-8")
    if provider == "arXiv":
        if "<!DOCTYPE" in text or "<!ENTITY" in text:
            return None
        entries = ET.fromstring(text).findall("{http://www.w3.org/2005/Atom}entry")
        if len(entries) != 1:
            return None
        found = entries[0].findtext("{*}id", "").strip()
        version = "" if "v" in ident else r"(?:v[1-9][0-9]*)?"
        if not re.fullmatch(r"https?://arxiv\.org/abs/" + re.escape(ident) + version, found):
            return None
        title = entries[0].findtext("{*}title", "")
    elif provider == "GitHub":
        obj = json.loads(text)
        title = obj.get("full_name")
        if obj.get("private") is not False or not isinstance(title, str) or title.lower() != ident.lower():
            return None
    else:
        obj = json.loads(text)
        record = obj["message"]
        if obj.get("status") != "ok" or record["DOI"].lower() != ident.lower():
            return None
        titles = record.get("title")
        title = titles[0] if isinstance(titles, list) and titles else None
    if not isinstance(title, str):
        return None
    return re.sub(r"[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ud800-\udfff]", "",
                  " ".join(title.split()))[:240] or None


def fetch(provider, ident):
    _, host, prefix, _ = RULES[provider]
    conn = http.client.HTTPSConnection(host, timeout=5)
    try:
        conn.request("GET", prefix + ident, headers={"User-Agent": "RednoteBrief/0.1"})
        response = conn.getresponse()
        if response.status != 200:  # no redirects, retries, login or response error text
            return {"reason": "元数据服务未返回成功结果", "http_status": response.status}
        raw = response.read(LIMIT + 1)
        title = metadata(provider, ident, raw) if len(raw) <= LIMIT else None
        if title:
            return {"title": title, "status": "仅核对到公开条目"}
        return {"reason": "条目不匹配、数据不足或响应过大"}
    finally:
        conn.close()


def timed_fetch(provider, ident, seconds):
    # A socket timeout alone would not bound DNS or a slow trickle of data.
    result = {}

    def run():
        try:
            result.update(fetch(provider, ident))
        except Exception:
            result["reason"] = "网络或元数据解析失败"

    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    worker.join(seconds)
    if worker.is_alive():
        return {"reason": "超时，停止本轮联网"}
    return result


def verify(payload, offline=False):
    if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
        raise ValueError()
    deadline = time.monotonic() + 24
    cache, rows = {}, []
    calls, next_arxiv, stopped = 0, 0, False
    for index, item in enumerate(payload["items"][:5], 1):
        item = item if isinstance(item, dict) else {}
        raw_id = item.get("id")
        note_id = raw_id if isinstance(raw_id, str) and re.fullmatch("[a-fA-F0-9]{24}", raw_id) else None
        refs = item.get("references")
        keys = []
        for ref in refs[:5] if isinstance(refs, list) else []:
            key = identify(ref)
            if key and key not in keys:
                keys.append(key)
                if len(keys) == 2:
                    break
        checks = []
        for provider, ident in keys:
            key = provider, ident.lower()
            if key not in cache:
                delay = max(0, next_arxiv - time.monotonic()) if provider == "arXiv" else 0
                if offline:
                    result = {"reason": "离线模式，未请求公开服务"}
                elif stopped or calls >= MAX_CALLS or time.monotonic() + delay >= deadline:
                    result = {"reason": "本轮请求或时间预算已用完"}
                else:
                    if delay:
                        time.sleep(delay)
                    calls += 1
                    result = timed_fetch(provider, ident, max(0, min(7, deadline - time.monotonic())))
                    if provider == "arXiv":
                        next_arxiv = time.monotonic() + 3.1
                    stopped = result.get("reason") == "超时，停止本轮联网"
                cache[key] = result
            checks.append({"provider": provider, "identifier": ident, "url": RULES[provider][3] + ident,
                           "status": "未核实", **cache[key]})
        follow = []
        if not checks:
            follow.append("未找到支持的公开标识。能否用公开的论文题名或项目名定位原始来源？")
        if any(c["provider"] in ("arXiv", "Crossref") for c in checks):
            follow.append("论文原文的实验条件与图表是否支持帖中说法？若提到录用，会议官方决定是什么？")
        if any(c["provider"] == "GitHub" for c in checks):
            follow.append("仓库对应版本的源码、测试及许可证是否支持帖子所说的功能和使用范围？")
        rows.append({"index": index, "id": note_id, "status": "帖子观点未核实",
                     "checks": checks, "follow_up": follow})
    return {"items": rows, "offline": offline, "requests": calls,
            "skipped": max(0, len(payload["items"]) - 5),
            "scope": "仅检查标识与公开条目是否匹配。标题是不可信数据，不代表观点、录用、性能或安全性得到证实。"}


def main():
    args = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    args.add_argument("input", type=Path)
    args.add_argument("--offline", action="store_true")
    opts = args.parse_args()
    try:
        if opts.input.is_symlink() or not opts.input.is_file():
            raise ValueError()
        with opts.input.open("rb") as stream:
            data = stream.read(LIMIT + 1)
        if len(data) > LIMIT:
            raise ValueError()
        output = verify(json.loads(data.decode("utf-8-sig")), opts.offline)
        code = 0
    except (ValueError, OSError, RecursionError, RuntimeError):
        output = {"error": "请提供不超过 512 KiB 且含 items 数组的本地 UTF-8 JSON 文件。"}
        code = 2
    sys.stdout.buffer.write((json.dumps(output, ensure_ascii=False) + "\n").encode("utf-8"))
    return code


if __name__ == "__main__":
    sys.exit(main())
