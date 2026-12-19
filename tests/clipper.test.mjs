import test from 'node:test'
import assert from 'node:assert/strict'
import {parseClipper} from '../extension/clipper.mjs'

// Synthetic files only. See extension/clipper.mjs for the two format sources.
const id = '0123456789abcdef01234567'
const source = 'https://www.xiaohongshu.com/explore/' + id + '?xsec_token=private'
const clip = (content, extra = '') =>
  ['---','title: "一份样例"','author: "测试者"','source: "' + source + '"',
    'note_id: "' + id + '"','platform: "xiaohongshu"','author_id: private',
    'tags: ["private"]','ocr: true', extra, '---','# 一份样例','', content].join('\n')

test('REDnote Clipper separates the body and numbered images, omitting private metadata', () => {
  const text = clip('## 正文\n\n第一行\n第二行\n## 图片文字\n### 图片 4\n图四\n### 图片 2\n图二\n第二行\n## 其他\nprivate')
  assert.deepEqual(parseClipper('\uFEFF' + text.replaceAll('\n','\r\n')), {
    id, title:'一份样例', author:'测试者', body:'第一行\n第二行',
    ocr:'图片 2：图二 第二行\n图片 4：图四', opened:true
  })
})

test('traditional Chinese and English headings and missing sections', () => {
  assert.equal(parseClipper(clip('## 圖片文字\n### 圖片 1\n文字')).ocr,'图片 1：文字')
  const item = parseClipper(clip('## Text from images\n### Image 2\nHello'))
  assert.equal(item.body, '')
  assert.equal(item.ocr, '图片 2：Hello')
  assert.equal(parseClipper(clip('## Content\nExample')).body, 'Example')
  assert.equal(parseClipper(clip('## 正文\n无图')).ocr, '')
  assert.equal(parseClipper(clip('仅有标题，无正文段落')).body, '')
  assert.equal(parseClipper(clip('## 正文\n新内容').replace(/^note_id:.*$/m,'')).id, id)
})

test('Obsidian importer keeps text without local files, video elements or tag blocks', () => {
  const text = ['---','title: 我的笔记','source: https://xiaohongshu.com/discovery/item/' + id.toUpperCase(),
    'date: 2026-01-01','Imported At: 1/1/2026, 1:00','category: private','---','# 我的笔记',
    '![Cover Image](../media/private (1).jpg)','正文 [链接](https://example.org/private)',
    '<video controls src="../media/private.mp4"></video>', '```','#private','```',
    '![Image](https://example.org/private)','![[private.jpg]]'].join('\n')
  assert.deepEqual(parseClipper(text), {id, title:'我的笔记', author:'', body:'正文 链接', ocr:'',opened:true})
  assert.equal(parseClipper(text.replace('正文 [链接](https://example.org/private)','Content not found')).body,'')
  assert.equal(parseClipper(text.replace('date:','publish_time: 2025-08-21\ndate:')).date,'2025-08-21')
})

test('Markdown 只认可原帖明确的发布时间，不用导入日或导出时的相对时间',()=>{
  assert.equal(parseClipper(clip('## 正文\n内容','published_at: "2025-03-01T21:45:00Z"')).date,'2025-03-01T21:45:00Z')
  for (const field of ['date: 2025-05-06','Imported At: 2025-05-06','updated_at: 2025-05-06',
    'publish_time: 昨天','publish_time: 2025-02-29','publish_time: 2025-01-01?token=private'])
    assert.equal(parseClipper(clip('## 正文\n发布于 2025-01-01',field)).date,undefined)
})

test('redacts source parameters, media and controls even inside OCR', () => {
  const text = clip('## 正文\n纯文本 https://example.org/private.jpg\n## 图片文字\n### 图片 1\n识别 //example.org/private\nxsec_token=private')
    .replace('测试者', 'A\\nB').replace('一份样例', '例子 https://example.org/?secret=private')
  assert.deepEqual(parseClipper(text), {id,title:'例子',author:'A B',body:'纯文本',ocr:'图片 1：识别',opened:true})
})

test('fails closed with constant error, no raw inputs or YAML evaluation', () => {
  const ok = clip('## 正文\nprivate')
  for (const value of [
    null, {}, 'private', '---\ntitle: private\nsource: '+source+'\n---\nprivate',
    ok.replaceAll(id,'bad'), ok.replaceAll(id,id+'a'), ok.replace(id,'f'.repeat(24)),
    ok.replace('xiaohongshu.com','xiaohongshu.com.example.org'),
    ok.replace(source,'https://xhslink.com/private'), ok.replace('xiaohongshu"','other"'),
    ok.replace('"测试者"', '!!js/function private'),ok.replace('"测试者"', '"private'),
    clip('', 'source: private'),clip('', 'title: private'),ok.repeat(6000),
    ok + '\n' + ok, '---\nnote_id: ' + id + '\n---\n# private'
  ]) {
    assert.throws(() => parseClipper(value),{message:'无法识别这份小红书 Markdown，请检查导出格式和笔记编号。'})
  }
})
