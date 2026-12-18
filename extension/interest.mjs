// Local, deterministic topic ranking. No browsing history, raw text or user terms
// are retained. Only learn() handles explicit feedback, never impressions or dwell.
const DAY = 86400000
const validId = id => typeof id === 'string' && /^(screen-)?[0-9a-f]{24}$/.test(id)
const fold = s => typeof s === 'string' ? s.normalize('NFKC').toLowerCase() : ''
const compact = s => fold(s).replace(/\s+/g,'')
const categories = [
  ['adc','ADC / ISSCC',1.2,/\b(?:adcs?|isscc|jssc|enob|sndr)(?=\d|\b)|模拟电路|模数转换|采样保持|模拟集成电路/],
  ['infra','AI Infra',1.16,/\b(?:ai[- ]?infra(?:structure)?|gpu[s]?|cuda|triton|nvidia|vllm|sglang|kv[- ]?cache|moe|nccl|pytorch)\b|推理加速|分布式训练|算力调度|推理服务|英伟达|显存优化|大模型部署/],
  ['ccfa','CCF-A 与投稿',1.12,/\b(?:ccf[- ]?a|icml|iclr|neurips|cvpr|aaai|ijcai|openreview|sigmod|sosp|osdi|isca|asplos|rebuttal)(?=\d|\b)|顶会|审稿|投稿|论文录用|会议截稿/],
  ['research','科研工具',1.04,/\b(?:zotero|bibtex|latex|arxiv|benchmark|auto[- ]?research|research agent)\b|科研|文献|论文复现|实验复现|查新|学术搜索|自动研究/],
  ['tools','工作效率',.98,/\b(?:codex|claude code|obsidian|github|agent[s]?|chatgpt|mcp|copilot|opencli)\b|工作流|生产力工具|工作效率|效率工具|自动化办公|智能体|开源工具/],
  ['career','实习与就业',.93,/实习|内推|就业|招聘|校招|秋招|春招|面试|求职|转行|转方向|薪资|\boffers?\b/],
  ['ai','AI 进展',.92,/多模态|具身智能|世界模型|大模型|人工智能|\b(?:openai|gemini|llm[s]?|gpt[- ]?\d+|mistral|deepseek)\b/],
  ['markets','科技与投资',.88,/财报|资本开支|科技股|半导体投资|指数基金|\betfs?\b/]
]
const content = row => [row.title,row.body,row.ocr].map(fold).join(' ')
const classify = row => {
  const text = content(row)
  return categories.filter(([, , ,pattern])=>pattern.test(text))
}

// Rebuild through a whitelist even when the caller passes untrusted saved data.
function prune(profile,now) {
  const clean = []
  for (const [id,item] of Object.entries(profile || {})) {
    if (!validId(id) || !Number.isSafeInteger(item?.when) ||
        item.when > now || now-item.when >= 90*DAY) continue
    const weights = {}
    for (const [key] of categories) {
      const value = item.weights?.[key]
      if ([1,3,-.8].includes(value)) weights[key] = value
    }
    if (Object.keys(weights).length) clean.push([id,{when:item.when,weights}])
  }
  return Object.fromEntries(clean.sort((a,b)=>b[1].when-a[1].when).slice(0,256))
}

export function learn(profile={},row,action,now=Date.now()) {
  const next = prune(profile,now)
  const id = row?.id
  if (!validId(id) || !Number.isSafeInteger(now)) return next
  if (action === 'undo') {
    delete next[id]
    return next
  }
  if (!['useful','read','skip'].includes(action)) return next
  if (action === 'read' && (row.auto || row.automated || row.autoRead || row.autoOpened ||
      row.automatic || row.manual === false || /^(auto|automatic|background|automation)(?:$|[-_])/i.test(row.source))) return next
  const value = action === 'useful' ? 3 : action === 'read' ? 1 : -.8
  // A repeat does not renew time or count twice. A read never downgrades "useful".
  const prior = Object.values(next[id]?.weights || {})[0]
  if (prior === value || (prior === 3 && action === 'read')) return next
  const weights = Object.fromEntries(classify(row).map(([key])=>[key,value]))
  if (!Object.keys(weights).length) return next
  delete next[id]
  return prune({[id]:{when:now,weights},...next},now)
}

function preferences(profile,now) {
  const totals = {}
  for (const {when,weights} of Object.values(profile)) {
    const decay = 2 ** (-(now-when)/(30*DAY)) / Math.sqrt(Object.keys(weights).length)
    for (const [key,weight] of Object.entries(weights)) {
      totals[key] = (totals[key] || 0) + decay*weight
    }
  }
  return totals
}

export function describe(profile={},now=Date.now()) {
  const saved = prune(profile,now)
  const count = Object.keys(saved).length
  if (!count) return '暂无主动反馈，按预设主题和你的关键词筛选。'
  const totals = preferences(saved,now)
  const byWeight = [...categories].sort(([a],[b])=>(totals[b]||0)-(totals[a]||0))
  const up = byWeight.filter(([key])=>totals[key]>.01).slice(0,2).map(([,name])=>name)
  const down = byWeight.reverse().find(([key])=>totals[key]<-.01)
  return [count+' 条主动反馈',up.length && '优先看'+up.join('、'),down && '少看'+down[1]].filter(Boolean).join(' · ')
}

const terms = s => [...new Set(String(s||'').split(/[,，、;；\n]/).map(x=>x.trim()).filter(Boolean))].slice(0,24)
const headline = row => compact((row.screen ? '' : row.title) || row.body || row.ocr)
  .replace(/[\p{P}\p{S}]/gu,'').replace(/^(?:快讯|重磅|突发|最新|刚刚|速看|转载)+/,'').slice(0,96)
function sameStory(a,b) {
  if (!a || !b) return false
  if (a===b) return true
  if (Math.min(a.length,b.length)<10 || a.match(/\d+/g)?.join(',')!==b.match(/\d+/g)?.join(',')) return false
  const grams = s => new Set(Array.from({length:s.length-2},(_,i)=>s.slice(i,i+3)))
  const left=grams(a), right=grams(b)
  const shared=[...left].filter(g=>right.has(g)).length
  return 2*shared >= .8*(left.size+right.size)
}

export function pick(rows,profile={},limit=3,now=Date.now(),keywords='',mute='',seen={}) {
  const saved = prune(profile,now)
  const totals = preferences(saved,now)
  const wanted = terms(keywords), excluded = terms(mute)
  const pool = []
  for (const row of rows || []) {
    if (!validId(row?.id) || row.blocked || row.hidden || row.ad || row.sponsored) continue
    const history = seen?.[row.id]
    const level = (row.body ? 1 : 0) | (row.ocr ? 2 : 0)
    if (Number.isFinite(history?.when) && now>=history.when && now-history.when<30*DAY &&
        (level & ~history.level)===0) continue
    const prior = saved[row.id]
    if (prior && now-prior.when<30*DAY && Object.values(prior.weights)[0]<0) continue
    const fields = [row.title,row.body,row.ocr].map(compact)
    const text = fields.join('')
    if (!text || /点赞关注领|私信领资料|扫码入群|刷粉刷赞|全自动引流|自动点赞关注|代写论文|论文包中|保录取/.test(text)) continue
    const match = w => w.startsWith('@') ? w.length>1 && compact(row.author)===compact(w.slice(1)) :
      fields.some(part=>part.includes(compact(w)))
    if (excluded.some(match)) continue
    const hits = wanted.filter(match)
    const matched = classify(row)
    if (!hits.length && !matched.length) continue
    const topics = matched.map(([,name])=>name)
    const feedback = matched.reduce((sum,[key])=>sum+(totals[key] || 0),0)/Math.sqrt(matched.length || 1)
    const priorScore = matched[0]?.[2] || .82
    // Count a keyword match once. Repeating words or merely opening a tab earns nothing.
    const useful=/教程|实测|开源|代码|复现|评测|采样|对比|拆解|指南|经验分享|论文精读|征稿|截止|benchmark|how to/.test(fold(row.title)) ? .36 : 0
    const vague=/蹬完|变成这样|震惊|遥遥领先|全网炸了|集齐.{0,6}一作|中了.{0,5}篇|天塌了|救命/.test(fold(row.title)) ? .8 : 0
    const score = priorScore + useful - vague + (hits.length ? .15 : 0) + (level ? .06 : 0) + Math.max(-3,Math.min(3,feedback))
    if (score<=0) continue
    const reasons=[]
    if (topics.length) reasons.push(topics.slice(0,2).join('、'))
    if (Math.abs(feedback)>.01) reasons.push(feedback>0?'近期主动阅读或标过有用':'近期跳过同类内容，已降权')
    if (hits.length) reasons.push('匹配自选条件')
    pool.push({...row,hits,topics,reasons,score})
  }

  const selected=[], headlines=[], counts=new Map()
  const max=Math.min(pool.length,Math.max(0,Math.floor(Number(limit))))
  while (selected.length<max) {
    let best=null, high=0
    for (const item of pool) {
      if (selected.some(prev=>prev.id===item.id)) continue
      const repeats = Math.max(0,...item.topics.map(topic=>counts.get(topic)||0))
      const adjusted = item.score - Math.min(.8,.48*repeats)
      if (adjusted<=high) continue
      const key = headline(item)
      if (headlines.some(h=>sameStory(h,key))) continue
      best=item
      high=adjusted
    }
    if (!best) break
    selected.push({...best,score:Math.round(high*100)/100})
    headlines.push(headline(best))
    for (const topic of best.topics) counts.set(topic,(counts.get(topic)||0)+1)
  }
  return selected
}
