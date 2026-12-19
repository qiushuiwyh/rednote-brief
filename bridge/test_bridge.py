import base64
import concurrent.futures
import json
import os
import stat
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ID = "012abc" * 4
RUN = "FirstRun0001"


def frame(data):
    raw = json.dumps(data, ensure_ascii=False).encode()
    return struct.pack("<I", len(raw)) + raw


def message(**extra):
    data = dict(version=2, runId=RUN, status="ok", feedCount=15, items=[{"id": ID}])
    data.update(extra)
    return frame({"type": "save", "payload": data})


class LocalBridge(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.env = dict(os.environ, HOME=str(self.home))
        self.base = self.home / "Library/Application Support"
        self.inbox = self.base / "RednoteBrief/inbox"

    def send(self, payload, executable=HERE / "host.py"):
        proc = subprocess.run([executable], env=self.env, capture_output=True,
                              input=payload, check=True, timeout=20)
        self.assertEqual(proc.stderr, b"")
        size, = struct.unpack("<I", proc.stdout[:4])
        self.assertEqual(size, len(proc.stdout) - 4)
        return json.loads(proc.stdout[4:])

    def test_save(self):
        text = "汉" * 2400
        item = dict(id=ID.upper(), title="测试 https://example.net/?xsec_token=LEAK",
                    body=text + "\nhttps://arxiv.org/pdf/2609.33356v2.pdf?ref=LEAK\n"
                    "https://github.com/a/b.git#LEAK\nDOI:10.1234/test\nweb_session=LEAK",
                    author="测试者", ocr="Bearer LEAK", topics=["模型"], reasons=["值得查证"],
                    references=["https://example.net/LEAK", "https://doi.org/10.1234/test"],
                    cmd="LEAK", path="/Users/LEAK")
        self.assertEqual(self.send(message(items=[item], reason="完成")), {"ok": True, "count": 1})
        path = self.inbox / (RUN + ".json")
        raw = path.read_text()
        self.assertNotIn("LEAK", raw)
        obj = json.loads(raw)
        note = obj["items"][0]
        self.assertNotIn("budget", obj)
        self.assertNotIn("brief", note)
        self.assertEqual(note["id"], ID)
        self.assertIn(text, note["body"])
        self.assertNotIn("http", note["body"])
        self.assertEqual(note["references"], ["https://doi.org/10.1234/test",
                         "https://arxiv.org/abs/2609.33356v2", "https://github.com/a/b"])
        self.assertTrue(obj["generatedAt"].endswith("Z"))
        for target, mode in ((path, 0o600), (self.inbox, 0o700), (self.inbox.parent, 0o700)):
            self.assertEqual(stat.S_IMODE(target.stat().st_mode), mode)
        self.assertEqual(self.send(message()), {"ok": False})
        self.assertEqual(path.read_text(), raw)

    def test_note_dates(self):
        for extra in (dict(date="2024-01-01HIDDEN"), dict(date="2025-02-29"),
                      dict(dateKind="updated"), dict(date="2024-02-29", dateKind="created")):
            with self.subTest(extra=extra):
                self.assertEqual(self.send(message(items=[dict(id=ID, **extra)])), {"ok": False})
        self.assertFalse(self.inbox.exists())
        stamp = "2024-02-29T23:35:30+08:00"
        rows = [dict(id=ID, date=stamp), dict(id="1"*24, date="2024-03-01", dateKind="updated"),
                dict(id="2"*24, date="", dateKind="")]
        self.assertEqual(self.send(message(items=rows)), {"ok": True, "count": 3})
        first, second, third = json.loads((self.inbox / (RUN + ".json")).read_text())["items"]
        self.assertEqual(first["date"], stamp)
        self.assertNotIn("dateKind", first)
        self.assertEqual((second["date"], second["dateKind"]), ("2024-03-01", "updated"))
        self.assertNotIn("date", third)
        self.assertNotIn("dateKind", third)

    def test_reading_cards(self):
        card = dict(summary=" 对比\n两种做法 https://github.com/example/LEAK",
                    value="省去重复录入\tweb_session=LEAK",
                    source="图\u200b 3", eligible=False, seconds=1, extra="LEAK")
        boundary = dict(summary="摘"*240, value="用"*160, source="图"*80,
                        eligible=True, seconds=600)
        for budget in (15, 30, 60):
            job = RUN + str(budget)
            rows = [dict(id=ID, brief=card), dict(id="1"*24, brief=boundary)]
            self.assertEqual(self.send(message(runId=job, budget=budget, items=rows)),
                             {"ok": True, "count": 2})
            raw = (self.inbox / (job + ".json")).read_text()
            self.assertNotIn("LEAK", raw)
            obj = json.loads(raw)
            self.assertEqual(obj["budget"], budget)
            first, second = obj["items"]
            self.assertEqual(first["references"], [])
            self.assertEqual(first["brief"], dict(summary="对比 两种做法",
                value="省去重复录入", source="图 3", eligible=False, seconds=1))
            self.assertEqual(second["brief"], boundary)

    def test_bad_reading_cards(self):
        valid = dict(summary="摘要", value="用途", source="正文", eligible=True, seconds=15)
        bad = [None, [], {}, dict(valid, eligible=1), dict(valid, eligible="false"),
               dict(valid, summary="字"*241), dict(valid, value="字"*161),
               dict(valid, source="字"*81), dict(valid, summary=0), dict(valid, value=[]),
               dict(valid, source={})]
        bad.extend({k:v for k,v in valid.items() if k != field} for field in valid)
        bad.extend(dict(valid, seconds=n) for n in (True, "15", 1.0, 0, 601))
        for card in bad:
            with self.subTest(card=card):
                self.assertEqual(self.send(message(items=[dict(id=ID, brief=card)])), {"ok": False})
        for budget in (True, "30", 15.0, 45, None):
            with self.subTest(budget=budget):
                self.assertEqual(self.send(message(budget=budget)), {"ok": False})
        self.assertFalse(self.inbox.exists())

    def test_no_partial_notes(self):
        for status in ("empty", "error"):
            job = RUN + status
            rows = [dict(id=ID, body="LEAK", ocr="LEAK")]
            reply = self.send(message(runId=job, status=status, budget=30,
                                      items=rows, reason="本次无法读取"))
            self.assertEqual(reply, {"ok": True, "count": 0})
            raw = (self.inbox / (job + ".json")).read_text()
            self.assertNotIn("LEAK", raw)
            obj = json.loads(raw)
            self.assertEqual(obj["items"], [])
            self.assertEqual(obj["status"], status)
            self.assertEqual(obj["reason"], "本次无法读取")

    def test_bad_frames(self):
        for data in [b"", b"\x00", b"\xff"*4, frame({"type": "exec"}), frame(["LEAK"]),
                     message()[:-1], message(version=1), message(runId="../BADNAME0001"),
                     message(feedCount=True), message(items=[{"id": "!"*24}]),
                     message(items=[{"id": ID}] * 4), message(status="wrong")]:
            self.assertEqual(self.send(data), {"ok": False})
        self.assertFalse(self.inbox.exists())

    def test_race(self):
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            answers = list(pool.map(self.send, [message(status="empty", items=[])]*3))
        self.assertEqual(answers.count({"ok": True, "count": 0}), 1)
        self.assertEqual(len(list(self.inbox.iterdir())), 1)

    def test_no_symlink(self):
        self.inbox.parent.mkdir(parents=True)
        self.inbox.symlink_to(self.home)
        self.assertEqual(self.send(message()), {"ok": False})
        self.assertFalse((self.home / (RUN + ".json")).exists())

    def test_reject_ocr(self):
        invalid = ["", "data:image/jpeg;base64,/9j/2Q==", "not a jpg", "/9j/2Q==",
                   "A"*1000004, base64.b64encode(b"PNG").decode("ascii")]
        for image in invalid:
            self.assertEqual(self.send(frame({"type": "ocr", "image": image})), {"ok": False})
        self.assertFalse(self.inbox.exists())

    def test_local_vision(self):
        # Generate synthetic text in memory with AppKit. No input file, network or Chrome.
        fixture = """
ObjC.import("AppKit");
const canvas = $.NSImage.alloc.initWithSize($.NSMakeSize(840, 200));
canvas.lockFocus;
$.NSColor.whiteColor.setFill;
$.NSBezierPath.fillRect($.NSMakeRect(0,0,840,200));
const attrs = $.NSMutableDictionary.alloc.init;
attrs.setObjectForKey($.NSFont.boldSystemFontOfSize(68), $.NSFontAttributeName);
$("VISION TEST 12345").drawAtPointWithAttributes($.NSMakePoint(50,65), attrs);
canvas.unlockFocus;
const pixels = $.NSBitmapImageRep.imageRepWithData(canvas.TIFFRepresentation);
const jpeg = pixels.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, $({}));
jpeg.base64EncodedStringWithOptions(0).js;
"""
        jpeg = base64.b64decode(subprocess.check_output(
            ["/usr/bin/osascript", "-l", "JavaScript", "-e", fixture], env=self.env, timeout=15))
        subprocess.run([HERE / "install.py", "--extension-id", "b"*32], env=self.env,
                       check=True, capture_output=True)
        binary = self.base / "RednoteBrief/bin/host.py"
        self.assertEqual(binary.with_name("ocr.js").read_bytes(), (HERE / "ocr.js").read_bytes())
        def recognize(raw, **extra):
            return self.send(frame(dict(type="ocr", image=base64.b64encode(raw).decode("ascii"),
                                        **extra)), binary)
        reply = recognize(jpeg + b"x"*24)
        self.assertTrue(reply["ok"])
        self.assertIn("VISION", reply["text"])
        self.assertIn("12345", reply["text"])
        self.assertEqual(recognize(jpeg, path="ignored"), {"ok": False})
        start = jpeg.index(b"\xff\xc0") + 5
        for dimensions in [(4097, 400), (3000, 3000), (0, 100)]:
            changed = jpeg[:start] + struct.pack(">HH", *dimensions) + jpeg[start+4:]
            self.assertEqual(recognize(changed), {"ok": False})
        self.assertFalse(self.inbox.exists())
        installed = ["agent_schema.py", "codex_runner.py", "host.py", "ocr.js"]
        self.assertEqual(sorted(p.name for p in binary.parent.iterdir()), installed)
        for name in installed:
            self.assertEqual((binary.parent / name).read_bytes(), (HERE / name).read_bytes())

    def test_install(self):
        def install(ident):
            return subprocess.run([HERE / "install.py", "--extension-id", ident],
                                  env=self.env, capture_output=True, timeout=8)
        self.assertNotEqual(install("z"*32).returncode, 0)
        self.assertFalse(self.base.exists())
        self.assertEqual(install("a"*32).returncode, 0)
        manifest = self.base / "Google/Chrome/NativeMessagingHosts/org.rednotebrief.local.json"
        config = json.loads(manifest.read_text())
        self.assertEqual(config["allowed_origins"], ["chrome-extension://"+"a"*32+"/"])
        self.assertEqual(config["path"], str(self.base / "RednoteBrief/bin/host.py"))
        self.assertTrue(os.access(config["path"], os.X_OK))


if __name__ == "__main__":
    unittest.main()
