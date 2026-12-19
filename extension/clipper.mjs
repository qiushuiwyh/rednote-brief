// Independent, read-only adapters for the exported file formats documented in
// https://github.com/LinkisLethe/REDnote-clipper/blob/main/src/core/markdown.ts
// https://github.com/bonchiang96/xiaohongshu-importer/blob/main/main.ts#L122-L219
// No YAML loader, HTML renderer, network requests or media file reads.
import {normalizeSocialDate,publicationFields} from './core.mjs'
const keys = new Set(['title','author','source','note_id','platform','Imported At','category','date'])
const noteId = /^[a-f0-9]{24}$/i
const fail = () => { throw new Error('无法识别这份小红书 Markdown，请检查导出格式和笔记编号。') }

function metadata(lines) {
  const meta = Object.create(null)
  for (const line of lines) {
    const sep = line.indexOf(':')
    const key = line.slice(0, sep)
    if (sep < 1 || (!keys.has(key) && !publicationFields.includes(key))) continue
    if (key in meta) fail()
    let value = line.slice(sep + 1).trim()
    if (value.startsWith('"')) {
      try { value = JSON.parse(value) } catch { fail() }
    } else if (value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1).replaceAll("''", "'")
    } else if (/^[!&*|>]/.test(value)) fail()
    meta[key] = value
  }
  return meta
}

function resolveId(meta) {
  // Require the original post URL or an explicit ID. Do not resolve short links.
  let id = meta.note_id
  if ('note_id' in meta && !noteId.test(id)) fail()
  if (meta.source) {
    const match = /^https?:\/\/(?:www\.|m\.)?xiaohongshu\.com\/(?:explore|discovery\/item|search_result|user\/profile\/[a-f\d]{24})\/([a-f\d]{24})\/?(?:[?#].*)?$/i.exec(meta.source)
    if (!match || (id && id.toLowerCase() !== match[1].toLowerCase())) fail()
    id = match[1]
  }
  if (!id || !noteId.test(id)) fail()
  return id.toLowerCase()
}

function plain(text) {
  return text
    .replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/!\[[^\[\]]*\]\([^()]*\)/g, '')
    .replace(/!\[\[[^\[\]]*\]\]/g, '')
    .replace(/\[([^\[\]]+)\]\([^()]*\)/g, '$1')
    .replace(/<[a-z/!][^<>]*>/gi, '')
    .replace(/(?:https?:|file:)?\/\/\S+|data:(?:image|audio|video)\/\S+/gi, '')
    .replace(/(?:xsec_token|access_token|authorization|cookie|sessionid)\s*[:=]\s*\S+/gi, '')
    .trim()
}

export function parseClipper(text) {
  if (typeof text !== 'string' || text.length > 1024 * 1024) fail()
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)
  const end = lines.indexOf('---', 1)
  if (lines[0] !== '---' || end < 2 || end > 128) fail()
  const meta = metadata(lines.slice(1, end))
  const clip = ('note_id' in meta && Boolean(meta.source)) || meta.platform === 'xiaohongshu'
  const importer = 'Imported At' in meta && 'category' in meta && 'date' in meta
  if ((!clip && !importer) || ('platform' in meta && meta.platform !== 'xiaohongshu')) fail()
  const id = resolveId(meta)
  const body = [], pages = new Map()
  let target = null, images = false, fenced = false, heading = ''
  for (let i = end + 1; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
    if (line.startsWith('```')) { fenced = !fenced; continue }
    if (fenced) continue
    // A second document would leak its front matter into the first one's body.
    if (line === '---' && /^(?:title|source|note_id):/.test(lines[i + 1] || '')) fail()
    if (!heading && line.startsWith('# ')) {
      heading = line.slice(2)
      if (!clip) target = body
      continue
    }
    if (clip && /^##\s/.test(line)) {
      images = /^##\s+(?:图片文字|圖片文字|Text from images)$/i.test(line)
      target = /^##\s+(?:正文|Content)$/i.test(line) ? body : null
      continue
    }
    if (images && line.startsWith('### ')) {
      const page = /^###\s+(?:图片|圖片|Image)\s+([1-9]\d{0,3})$/i.exec(line)
      target = null
      if (page) {
        const number = Number(page[1])
        if (pages.has(number)) fail()
        target = []
        pages.set(number, target)
      }
      continue
    }
    if (/^#{1,6}\s/.test(line)) { target = null; continue }
    if (!target || /^\[?!\[|^<(?:video|img|audio|iframe|script)\b/i.test(line)) continue
    const content = plain(line)
    if (content && (clip || content !== 'Content not found')) target.push(content)
  }
  const title = plain(meta.title || heading)
  const ocr = [...pages].filter(([,rows]) => rows.length).sort(([a],[b]) => a-b)
    .map(([number,rows]) => '图片 ' + number + '：' + rows.join(' ')).join('\n')
  if (!title && !body.length && !ocr) fail()
  const date=publicationFields.map(key=>normalizeSocialDate(meta[key],null)).find(Boolean)
  return {id,title,author:plain(meta.author || ''),body:body.join('\n'),ocr,opened:true,...(date?{date}:{})}
}
