import importlib.util
import io
import json
import os
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("daily", Path(__file__).resolve().parents[1]/"daily.py")
daily = importlib.util.module_from_spec(spec)
spec.loader.exec_module(daily)

def item(ch, seconds, eligible=True):
    return {'id': ch*24, 'title': '合成笔记'+ch, 'brief': {
        'eligible': eligible, 'seconds': seconds, 'summary': '批量校验输入。',
        'value': '可在提交前查错。', 'source': '图片第 2 页 · 待核'}}

class ShortCards(unittest.TestCase):
    def test_publication_is_not_digest_date(self):
        report = {'date': '2026-12-20', 'status': 'ok', 'budget': 60, 'items': [
            dict(item('a', 4), date='2026-12-16T20:05:14Z'),
            dict(item('b', 4), date='2025-12-04', dateKind='updated'),
            item('c', 4)]}
        text = daily.brief_text(report)
        self.assertIn('发布于 2026-12-17 04:05', text)
        self.assertIn('更新于 2025-12-04 ·', text)
        self.assertIn('发布时间未知', text)
        self.assertNotIn('发布于 2026-12-20', text)
        self.assertEqual(daily.publication({'date': '2025-02-29'}), '发布时间未知')

    def test_limits_and_default(self):
        report = {'status': 'ok', 'feedCount': 30, 'date': '2026-01-03',
                  'items': [item('a', 5), item('b', 6), item('c', 7)]}
        for budget, count, total in [(15, 1, 5), (30, 2, 11), (60, 3, 18), (None, 2, 11)]:
            with self.subTest(budget=budget):
                row = dict(report, budget=budget) if budget else report
                text = daily.brief_text(row)
                self.assertIn(f'精选 {count} 篇 · 预计 {total} 秒', text)
                self.assertEqual(text.count('讲了什么｜'), count)
                self.assertEqual(text.count('对你有什么用｜'), count)
                self.assertEqual(text.count('图片第 2 页'), count)
                self.assertIn('https://www.xiaohongshu.com/explore/'+'a'*24, text)
                self.assertEqual(text.count('https://'), count)

    def test_skip_overflow_preserving_order_and_allow_first_overrun(self):
        report = {'status': 'ok', 'budget': 30, 'items': [item('d', 18), item('c', 15), item('a', 12)]}
        text = daily.brief_text(report)
        self.assertIn('精选 2 篇 · 预计 30 秒', text)
        self.assertLess(text.index('笔记d'), text.index('笔记a'))
        self.assertNotIn('笔记c', text)
        report['items'] = [item('a', 4, False), item('b', 38), item('c', 2)]
        text = daily.brief_text(report)
        self.assertIn('精选 1 篇 · 预计 38 秒（超出 30 秒目标）', text)
        self.assertIn('笔记b', text)

    def test_empty_partial_failure_and_bad_cards(self):
        report = {'status': 'ok', 'items': [item('a', 2, False), item('b', True), item('c', -1)]}
        self.assertIn('精选 0 篇', daily.brief_text(report))
        report['items'] = [item('a', 4)]
        for status in ('empty', 'error'):
            text = daily.brief_text(dict(report, status=status, reason='未登录'))
            self.assertNotIn('笔记a', text)
            self.assertIn('未登录', text)

    def test_plain_output_drops_control_sequences_and_untrusted_links(self):
        article = item('a', 10)
        article['title'] = '更改\n标题\x1b[2J\u202e\x9b\r\t'
        article['brief']['summary'] = '内容 https://example.invalid/?private=secret'
        unsafe = dict(item('b', 3), id='b'*24+'?private=secret')
        text = daily.brief_text({'status': 'ok', 'items': [article, unsafe]})
        self.assertNotIn('secret', text)
        self.assertNotIn('笔记b', text)
        self.assertTrue(all(c.isprintable() or c == '\n' for c in text))
        self.assertIn('更改 标题', text)

    def test_old_cached_digest_never_launches_again(self):
        previous = os.umask(0o077)
        try:
            with tempfile.TemporaryDirectory() as root, patch.object(daily, 'HOME', Path(root)), patch.object(daily, 'launch') as launch:
                today = daily.dt.datetime.now(daily.CHINA).date().isoformat()
                legacy = {'date': today, 'status': 'ok', 'items': [{'title': '旧版标题'}]}
                (Path(root)/f'digest-{today}.json').write_text(json.dumps(legacy))
                with redirect_stdout(io.StringIO()) as out:
                    self.assertEqual(daily.cli(['--brief']), 0)
                self.assertIn('下次刷新', out.getvalue())
                with redirect_stdout(io.StringIO()) as out:
                    self.assertEqual(daily.cli([]), 0)
                self.assertEqual(json.loads(out.getvalue()), dict(legacy, cached=True))
                launch.assert_not_called()
        finally:
            os.umask(previous)

class Scheduler(unittest.TestCase):
    def test_only_old_generated_files(self):
        with tempfile.TemporaryDirectory() as root:
            home=Path(root)
            (home/'inbox').mkdir()
            now=time.time()
            to_expire=[home/'started-2000-01-01',home/'digest-2000-01-01.json',home/'inbox'/('a'*24+'.json')]
            keep=[home/'my.json', home/'inbox'/'file.json']
            for f in to_expire+keep:
                f.write_text('test')
                os.utime(f,(now-8*86400,)*2)
            fresh=home/'inbox'/('c'*24+'.json')
            fresh.write_text('test')
            link=home/'inbox'/('d'*24+'.json')
            link.symlink_to(keep[0])
            daily.expire(home,now)
            self.assertTrue(all(p.exists() for p in keep+[fresh,link]))
            self.assertTrue(all(not p.exists() for p in to_expire))

    def test_daily_launch_is_not_repeated(self):
        previous=os.umask(0o077)
        try:
            with tempfile.TemporaryDirectory() as root, patch.object(daily,'HOME',Path(root)),patch('sys.argv',['daily.py']),patch.object(daily,'launch',return_value={'status':'empty'}) as launch:
                self.assertFalse(daily.main()['cached'])
                self.assertTrue(daily.main()['cached'])
                launch.assert_called_once()
                today=daily.dt.datetime.now(daily.CHINA).date()
                current=Path(root)/('digest-'+str(today)+'.json')
                self.assertEqual(json.loads(current.read_text())["date"],str(today))
                self.assertEqual(current.stat().st_mode & 0o777,0o600)
                current.unlink()
                with self.assertRaises(FileExistsError):
                    daily.main()
                launch.assert_called_once()
        finally:
            os.umask(previous)
