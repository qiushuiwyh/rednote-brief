#!/usr/bin/python3 -I
"""Install the local Vision worker, host, and per-user Chrome manifest."""
import argparse
import json
import os
import re
import tempfile
from pathlib import Path

NAME = "org.rednotebrief.local"


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("--extension-id", required=True)
    ident = parser.parse_args().extension_id
    if not re.fullmatch("[a-p]{32}", ident):
        parser.error("扩展 ID 应为 32 个小写字母 a 到 p。")
    os.umask(0o077)
    host = Path(__file__).resolve().with_name("host.py")
    if host.is_symlink() or not host.is_file():
        parser.error("找不到本地助手。")
    if not os.access(host, os.X_OK):
        host.chmod(0o700)
    base = Path.home()
    for component in ('Library','Application Support','RednoteBrief','bin'):
        base = base / component
        if base.is_symlink():
            parser.error('安装目录为符号链接')
        base.mkdir(mode=0o700,exist_ok=True)
    if base.stat().st_uid != os.getuid():
        parser.error('安装目录所有者不匹配')
    base.chmod(0o700)
    executable = base / "host.py"
    for filename, mode in (("ocr.js", 0o600), ("codex_runner.py", 0o600),
                           ("agent_schema.py", 0o600), ("host.py", 0o700)):
        source = host.with_name(filename)
        target = base / filename
        if not source.is_file() or source.is_symlink() or target.is_symlink():
            parser.error("助手文件缺失或路径无效。")
        copied = tempfile.NamedTemporaryFile(dir=base, delete=False)
        try:
            with copied:
                copied.write(source.read_bytes())
                os.fchmod(copied.fileno(), mode)
            os.replace(copied.name, target)
        finally:
            Path(copied.name).unlink(missing_ok=True)
    manifest = {"name": NAME, "description": "WenYiquan local reader and Codex bridge",
                "path": str(executable), "type": "stdio",
                "allowed_origins": ["chrome-extension://" + ident + "/"]}
    directory = Path.home()
    for name in ("Library", "Application Support", "Google", "Chrome", "NativeMessagingHosts"):
        directory = directory / name
        if directory.is_symlink():
            parser.error("目标目录为符号链接，停止安装。")
        directory.mkdir(mode=0o700, exist_ok=True)
    destination = directory / (NAME + ".json")
    if destination.is_symlink():
        parser.error("配置文件为符号链接，停止安装。")
    temp = tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False, encoding="utf-8")
    try:
        with temp:
            json.dump(manifest, temp, ensure_ascii=False, indent=2)
        os.replace(temp.name, destination)
    finally:
        Path(temp.name).unlink(missing_ok=True)
    print("已为指定扩展登记本地助手。")


if __name__ == "__main__":
    try:
        main()
    except OSError:
        raise SystemExit("安装失败，请核查权限和文件位置。")
