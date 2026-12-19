// Independently implemented from the published export formats, without vendor code.
// https://github.com/jackwener/OpenCLI/blob/main/clis/xiaohongshu/feed.js
// https://github.com/jackwener/OpenCLI/blob/main/src/command-output.ts
// https://github.com/ONEMULE/xhs-favorites/blob/main/src/extractors.js
import {normalizeSocialDate,publicationFields} from './core.mjs'
const invalid = () => new Error('未识别到有效的首页卡片，请检查 JSON 或 JSONL 导出文件。')

function decode(text) {
  if (typeof text !== 'string' || !text.trim()) throw invalid()
  try {
    return JSON.parse(text.trim())
  } catch {
    // JSON.parse errors sometimes quote untrusted input. Never pass those on.
    try {
      return text.trim().split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line))
    } catch {
      throw invalid()
    }
  }
}

// Keep only the prefix before any embedded URL or access details. Deliberately
// ignore all URL fields, including signed links, even when the note ID is missing.
function label(value) {
  if (typeof value !== 'string') return ''
  const text = value.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/[\p{Cc}\s]+/gu, ' ')
  const linkOrParam = /\/\/|https?[:%]|www\.|xhslink\.|xiaohongshu\.|rednote\.|(?:javascript|data|mailto):|xsec[_-]?(?:token|source)|(?:access[_-]?token|api[_-]?key|authorization|cookie|sessionid|token)\s*(?:[:=]|%3[ad])|bearer\s/i
  return text.split(linkOrParam, 1)[0].trim()
}

export function parseFeed(text) {
  const raw = decode(text)
  const favorites = raw?.source === 'home_feed'
  let rows
  if (Array.isArray(raw)) rows = raw
  else if (raw?.ok === true) rows = raw.data
  else if (favorites && raw.ok === undefined) rows = raw.items
  else if (raw?.id && raw.ok === undefined && raw.source === undefined) rows = [raw]
  if (!Array.isArray(rows)) throw invalid()

  const cards = []
  const seen = new Map()
  for (const row of rows) {
    const key = favorites ? row?.note_id : row?.id
    if (typeof key !== 'string' || !/^[a-f0-9]{24}$/i.test(key)) continue
    const id = key.toLowerCase()
    const date=publicationFields.filter(key=>Object.hasOwn(row,key))
      .map(key=>normalizeSocialDate(row[key],null)).find(Boolean)
    const earlier=seen.get(id)
    if (earlier) {
      if (date && (!earlier.date || (!earlier.date.includes('T') && date.includes('T')))) earlier.date=date
      continue
    }
    const card={
      id, title: label(row.title).slice(0,140), author: label(row.author).slice(0,50),
      body: '', opened: false, ...(date?{date}:{})
    }
    cards.push(card)
    seen.set(id,card)
    if (cards.length === 100) break
  }
  if (!cards.length) throw invalid()
  return cards
}
