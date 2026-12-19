import {sourceDate} from './publication.mjs'
// Anonymous, read-only public search. Only the selected platform gets the query.
// No credentials, keyword profile, redirects, remote markup or third-party links.
// https://docs.github.com/en/rest/search/search
// https://hn.algolia.com/api
// https://api.stackexchange.com/docs/advanced-search
// https://api.stackexchange.com/docs/answers-by-ids
// https://api.stackexchange.com/docs/throttle
//
// One call per selected platform, at most two anonymous GETs per call.
// GitHub fetches Issues and repository descriptions in parallel. HN looks
// for matching comments under linked stories, and Stack Overflow fetches
// accepted answers in one batch. Never attribute a comment to the story
// author, an accepted answer to the asker, or a title to a body we didn't see.
// The returned popularity is provider-specific (comments, stars, points
// or answer score) and must not be compared across platforms.
const origins = {
  github:'https://api.github.com',
  hn:'https://hn.algolia.com',
  stackoverflow:'https://api.stackexchange.com'
}
const backoff = new Map()
const pause = (id,seconds)=>{
  if(Number.isFinite(seconds) && seconds>0) backoff.set(id,Date.now()+seconds*1000)
}
const positive = n => /^[1-9]\d{0,14}$/.test(String(n)) ? String(n) : ''
const score = n => Number.isSafeInteger(n) ? Math.max(0,n) : 0
function unixSeconds(n){
  return Number.isSafeInteger(n)&&n>0&&n<=9999999999?new Date(n*1000).toISOString():''
}
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',hellip:'…'}
function decode(s) {
  return s.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi,(raw,key)=>{
    if(!key.startsWith('#')) return entities[key.toLowerCase()] || raw
    const n = /^#x/i.test(key) ? parseInt(key.slice(2),16) : Number(key.slice(1))
    return n>0 && n<=0x10ffff && !(n>=0xd800 && n<=0xdfff) ? String.fromCodePoint(n) : ' '
  })
}
function plain(input,n) {
  if(typeof input!=='string')return ''
  // Inert text processing only. Do not parse externally supplied HTML into a DOM.
  const value=decode(input.slice(0,32000)
    .replace(/<!--[\s\S]*?(?:-->|$)|\x60{3}[\s\S]*?(?:\x60{3}|$)/g,' ')
    .replace(/<(script|style|pre)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,' ')
    .replace(/<[^<>]{1,2000}>/g,' ')
    .replace(/!\[[^\]\n]{0,300}\]\([^\s)]{0,1000}\)/g,' ')
    .replace(/\[([^\]\n]{1,240})\]\([^\s)]{1,1000}\)/g,'$1'))
    .replace(/<\/?[a-z!][^<>]{0,1000}>/gi,' ')
    .replace(/(?:https?:\/\/|www\.|data:|javascript:|file:)\S+/gi,' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,' ')
    .replace(/\b(?:authorization|cookie|token|password|access_token|api_key)\s*[:=]\s*\S+|[\w.+-]{1,64}@[\w.-]{1,120}\.[a-z]{2,20}/gi,' ')
    .replace(/\s+/g,' ').trim()
  return value.length<=n ? value : Array.from(value).slice(0,n-1).join('')+'…'
}
function note(platform,id,kind,title,url,content,author,date,popularity,description=false) {
  const body=plain(content,2600)
  const excerpt=description || content?.length>32000 || body.endsWith('…') ||
    (typeof content==='string' && /<pre\b|\x60{3}/i.test(content))
  return {platform,id,kind,title:plain(title,165),url,body,author:plain(author,60),
    date:sourceDate(date),popularity:score(popularity),coverage:body?(excerpt?'excerpt':'body'):'title'}
}
function limited(items) {
  const result=[],seen=new Set()
  for(const row of [...items.filter(r=>r.body),...items.filter(r=>!r.body)]){
    if(!row.title||seen.has(row.url))continue
    seen.add(row.url)
    result.push(row)
    if(result.length===8)break
  }
  return result
}

async function jsonFrom(id,path,params,signal) {
  if(signal.aborted)throw Error('cancelled')
  if(backoff.get(id)>Date.now()) throw Error('blocked')
  const url=new URL(path,origins[id])
  if(url.origin!==origins[id])throw Error('invalid')
  url.search=new URLSearchParams(params)
  const res=await fetch(url.href,{method:'GET',mode:'cors',credentials:'omit',redirect:'error',
    referrerPolicy:'no-referrer',cache:'no-store',signal})
  if([401,403,429].includes(res.status)){
    pause(id,Number(res.headers.get('retry-after')) || 60)
    throw Error('blocked')
  }
  if(!res.ok || res.redirected || Number(res.headers.get('content-length'))>1600000)throw Error('unavailable')
  if(!res.body)throw Error('unavailable')
  const decoder=new TextDecoder(), stream=res.body.getReader()
  let bytes=0,text=''
  while(true){
    const {value,done}=await stream.read()
    if(done)break
    bytes+=value.length
    if(bytes>1600000 || signal.aborted){await stream.cancel();throw Error('unavailable')}
    text+=decoder.decode(value,{stream:true})
  }
  const data=JSON.parse(text+decoder.decode())
  if(id==='stackoverflow'){
    // Stack Exchange's backoff applies to the method. Pausing the entire
    // provider conservatively also skips the optional accepted-answer call.
    pause(id,Number(data?.backoff))
    if(data?.quota_remaining===0)pause(id,60)
    if(data?.error_id)throw Error('blocked')
  }
  const rows=id==='hn'?data?.hits:data?.items
  if(!Array.isArray(rows))throw Error('unavailable')
  return rows.filter(x=>x && typeof x==='object')
}

const repository=/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100}$/i
function repoPath(s) {
  return typeof s==='string' && repository.test(s) && !/\/\.{1,2}$/.test(s)?s:''
}
async function github(query,signal) {
  const term=query.replace(/[:"]/g,' ').replace(/\s+/g,' ').trim()
  if(!term)return {items:[]}
  // The unauthenticated Search API does not include GitHub Discussions.
  const [issues,repos]=await Promise.allSettled([
    jsonFrom('github','/search/issues',{q:term+' is:issue in:title',per_page:8},signal),
    jsonFrom('github','/search/repositories',{q:term+' archived:false in:name,description',per_page:8},signal)
  ])
  if(issues.status==='rejected' && repos.status==='rejected')throw issues.reason
  const threads=[],projects=[]
  for(const x of issues.value||[]){
    const name=repoPath(x.repository_url?.match?.(/^https:\/\/api\.github\.com\/repos\/([^?#]+)$/)?.[1])
    const number=positive(x.number)
    if(!name||!number||x.pull_request||!x.title)continue
    threads.push(note('github',name+'#'+number,'GitHub Issue',x.title,
      'https://github.com/'+name+'/issues/'+number,x.body,x.user?.login,x.created_at,x.comments))
  }
  for(const x of repos.value||[]){
    const name=repoPath(x.full_name)
    if(!name || x.private || x.archived)continue
    const project=note('github',name,'GitHub 仓库简介',name,'https://github.com/'+name,
      x.description,x.owner?.login,x.created_at,x.stargazers_count,true)
    if(project.date)project.dateKind='created'
    projects.push(project)
  }
  // Reserve up to four slots for each source type and refill unused slots.
  const items=limited([...threads.slice(0,4),...projects,...threads.slice(4)])
  if(issues.status==='rejected'||repos.status==='rejected'){
    if(!items.length)throw issues.reason||repos.reason
    return {items,message:issues.status==='rejected'?'仅获得仓库信息。':'仅获得 Issue。'}
  }
  return {items}
}

async function hackerNews(query,signal){
  const get=(tags,n)=>jsonFrom('hn','/api/v1/search',{query,tags,hitsPerPage:n},signal)
  const stories=(await get('story',12)).filter(x=>positive(x.objectID) && x.title).slice(0,12)
  const needs=stories.filter(x=>!plain(x.story_text,100) && x.num_comments>0)
  const comments=new Map()
  let message=''
  if(needs.length){
    const asked=new Set(needs.map(x=>String(x.objectID)))
    try{
      const rows=await get('comment,('+[...asked].map(id=>'story_'+id).join(',')+')',45)
      for(const row of rows){
        const parent=positive(row.story_id)
        if(!asked.has(parent)||!positive(row.objectID)||comments.has(parent)||row.deleted||row.dead)continue
        if(plain(row.comment_text,160).length>=45)comments.set(parent,row)
      }
    }catch{message='部分讨论只读到标题。'}
  }
  const items=stories.map(story=>{
    const comment=comments.get(String(story.objectID)), x=comment||story
    const id=positive(x.objectID)
    return note('hn',id,comment?'HN 评论':'HN 帖子',story.title,'https://news.ycombinator.com/item?id='+id,
      comment?x.comment_text:x.story_text,x.author,x.created_at??unixSeconds(x.created_at_i),comment?0:x.points)
  })
  return {items:limited(items),message}
}

async function stackOverflow(query,signal) {
  const get=(path,params)=>jsonFrom('stackoverflow','/2.3/'+path,{site:'stackoverflow',filter:'withbody',...params},signal)
  const questions=(await get('search/advanced',{q:query,sort:'relevance',order:'desc',pagesize:8}))
    .filter(x=>positive(x.question_id)&&x.title).slice(0,8)
  const ids=[...new Set(questions.map(x=>positive(x.accepted_answer_id)).filter(Boolean))]
  const answers=new Map()
  let message=''
  if(ids.length){
    try{
      const rows=await get('answers/'+ids.join(';'),{})
      for(const row of rows){
        if(row.is_accepted===true && positive(row.answer_id) && plain(row.body,80))
          answers.set(String(row.answer_id),row)
      }
    }catch{message='未能读取采纳回答，仅列出提问。'}
  }
  const items=questions.map(q=>{
    const a=answers.get(String(q.accepted_answer_id))
    const accepted=a && positive(a.question_id)===positive(q.question_id)
    const x=accepted?a:q,id=positive(accepted?x.answer_id:x.question_id)
    const item=note('stackoverflow',id,accepted?'Stack Overflow 采纳回答':'Stack Overflow 提问',
      q.title,'https://stackoverflow.com/'+(accepted?'a/':'questions/')+id,x.body,
      x.owner?.display_name,unixSeconds(x.creation_date),x.score)
    if(positive(x.owner?.user_id))item.authorURL='https://stackoverflow.com/users/'+x.owner.user_id
    if(/^CC BY-SA (2\.5|3\.0|4\.0)$/.test(x.content_license))item.license=x.content_license
    return item
  })
  return {items:limited(items.sort((a,b)=>Number(b.kind.endsWith('回答'))-Number(a.kind.endsWith('回答')))),message}
}

export async function searchPublic(id,query,{signal}={}){
  const stop=(status,message)=>({status,items:[],message})
  if(typeof id!=='string' || !Object.hasOwn(origins,id))return stop('unavailable','未识别此来源。')
  const term=typeof query==='string'?query.normalize('NFKC').replace(/[\s\u0000-\u001f]+/g,' ').trim():''
  if(!term || term.length>180)return stop('empty','请使用简短的话题。')
  const cancel=new AbortController()
  const abort=()=>cancel.abort()
  signal?.addEventListener('abort',abort,{once:true})
  const timer=setTimeout(abort,13500)
  try{
    if(signal?.aborted)throw Error('cancelled')
    const run={github,hn:hackerNews,stackoverflow:stackOverflow}[id]
    const {items,message}=await run(term,cancel.signal)
    if(signal?.aborted)throw Error('cancelled')
    return {status:items.length?'ok':'empty',items,...(message?{message}:{})}
  }catch(e){
    if(signal?.aborted)return stop('unavailable','已停止搜索。')
    if(e?.message==='blocked')return stop('blocked','此来源暂时限制访问，请稍后再试。')
    return stop('unavailable',cancel.signal.aborted?'此来源响应超时。':'暂时无法读取此来源。')
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener('abort',abort)
  }
}
