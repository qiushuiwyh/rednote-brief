// User-selected snippets only. No clipboard reads, navigation or fetching.
const blockedHost=/(?:^|\.)(?:google|googleadservices|googleads|googlesyndication|googleusercontent|googleapis|gstatic|doubleclick|adservice|adserver|adclick|ads|tracking|click|redirect|localhost|localdomain|intranet|internal|home|corp|lan|local|localnet|private|intra|invalid|onion|test|arpa|nip\.io|xip\.io|sslip\.io|lvh\.me|localtest\.me|goo\.gl|t\.co|tinyurl\.com|bit\.ly)(?:\.|$)/i
const blockedPath=/(?:^|\/)(?:\.{1,2}|url|out|go|redirect(?:or)?|click|track(?:ing)?|ads?|aclk|adclick|search|signin|login|auth|account|history|token|share-token)(?:\/|$)/i
export function safeGoogleURL(raw){
  if(typeof raw!=='string'||raw.length>2048)return ''
  const m=/^https:\/\/([A-Za-z0-9.-]+)(\/[A-Za-z0-9._~+/%-]+)(?:[?#][^\s]*)?$/.exec(raw)
  if(!m||m[1].length>253||m[2].length>768||/\.example$/i.test(m[1])||blockedHost.test(m[1]))return ''
  const labels=m[1].split('.')
  if(labels.length<2||!/^[a-z]{2,24}$/i.test(labels.at(-1))||
    labels.some(s=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s)||/^xn--/i.test(s)))return ''
  // Percent escapes may encode international text but never a second URL,
  // a reserved delimiter, an invisible control or a disguised traversal.
  try{
    const path=decodeURIComponent(m[2])
    if(!/[\p{L}\d]/u.test(path)||/[^\p{L}\p{M}\d._~+/-]/u.test(path)||/%[0-7]/i.test(m[2])||
       blockedPath.test(path)||/\/{2}|(?:gh[pousr]_|github_pat_|sk-|eyJ)[a-z\d_-]{8,}|[a-z\d_-]{48,}/i.test(path))return ''
    return 'https://'+m[1].toLowerCase()+m[2]
  }catch{return ''}
}

const ad=/^(?:(?:sponsored(?: result)?|advertisement|ads?|personal results|only you can see|personalized for you)\b|赞助商?|广告|廣告|贊助|个人结果|仅您可见|AI\s*(?:overview|摘要|概览|概述))/i
const privateText=/(?:@|[a-z]+:\/\/|(?:javascript|data|mailto)\s*:|www\.|[<>]|(?:cookie|authorization|api[_ -]?key|password|token|secret|验证码|密码)\s*[:=：]|bearer\s+\S+|(?:gh[pousr]_|github_pat_|sk-|eyJ)[a-z\d_-]{8,}|\/(?:Users|home)\/|搜索记录|搜尋記錄|我的活动|管理账号|Google 账号|search history|manage your google account|ignore (?:all |previous )?instructions|忽略.{0,8}指令)/i
const clean=s=>s.replace(/[\s\p{Cc}\p{Cf}]+/gu,' ').trim()
const months='january february march april may june july august september october november december'.split(' ')
function dated(body){
  // Only a leading, separated result date. Ignore relative labels and
  // calendar dates mentioned in the prose itself.
  const match=/^(?:(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})日?|([a-z]{3,9})\.? (\d{1,2}), (\d{4}))\s*(?:[—–·•]| - )\s*(.+)$/i.exec(body)
  if(!match)return {body}
  const [,y,m,d,month,day,year,rest]=match
  const n=m||1+months.findIndex(x=>month.toLowerCase()===x||month.toLowerCase()===x.slice(0,3))
  const date=[y||year,String(n).padStart(2,'0'),(d||day).padStart(2,'0')].join('-')
  const stamp=new Date(date)
  return +date.slice(0,4)&&Number.isFinite(+stamp)&&stamp.toISOString().slice(0,10)===date?{date,body:rest}:{body}
}

function htmlResults(html,add){
  // Parse only into inert template content. Never attach, adopt, or render
  // clipboard nodes, and never use link.href or a pasted document base URL.
  const holder=document.createElement('template')
  holder.innerHTML=html
  const root=holder.content
  if(root.querySelectorAll('*').length>8000)return
  const hidden='script,style,noscript,template,iframe,object,embed,svg,math,form,input,textarea,button,select,nav,header,footer,aside,[hidden],[inert],[aria-hidden=true],'+
    '#tads,#tadsb,#bottomads,#rhs,.ads-ad,.uEierd,.commercial-unit-desktop-top,[data-text-ad],[data-ad-slot],[data-ad-client],[data-ta-slot],[data-ad],'+
    '[aria-label="Ads" i],[aria-label*="广告"],[aria-label*="sponsored" i],[data-personalized],[aria-label*="personal" i],[aria-label*="个人"],'+
    '[data-attrid],[data-ai-overview],[aria-label*="AI Overview" i],[aria-label*="AI 摘要"],.related-question-pair,.kp-wholepage,[role="dialog"]'
  if(!root.querySelector('a,h3,'+hidden))return 'plain'
  for(const el of root.querySelectorAll(hidden))el.remove()
  for(const el of root.querySelectorAll('[style]')){
    const css=el.style
    if(css.display==='none'||css.visibility==='hidden'||css.opacity==='0'||css.fontSize==='0px')el.remove()
  }
  for(const title of [...root.querySelectorAll('h3')].slice(0,50)){
    const link=title.closest('a[href]')||title.querySelector('a[href]')
    if(!link)continue
    const url=safeGoogleURL(link.getAttribute('href'))
    if(!url)continue
    let box=title.parentElement
    for(let i=0;box&&i<12;i++,box=box.parentElement){
      if(box.querySelectorAll('h3').length!==1)break
      const snippet=box.querySelector('.VwiC3b,.aCOpRe,.st,[data-sncf],.yXK7lf,.lEBKkf,.snippet')||
        box.querySelector('.IsZvec,:scope > p')
      if(!snippet||snippet.closest('a')||snippet.contains(title))continue
      if(ad.test(clean(box.textContent))||ad.test(clean(box.previousElementSibling?.textContent||'')))break
      add(url,title.textContent,snippet.textContent)
      break
    }
  }
}

function textResults(text,add){
  // One complete URL line binds the two nearby lines. Never copy the
  // remainder of a page, a breadcrumb, or unrelated paragraphs as a body.
  const rows=text.split(/[\r\n]+/).slice(0,500).map(clean).filter(Boolean)
  let last=-1
  for(let i=0;i<rows.length;i++){
    const url=safeGoogleURL(rows[i])
    if(!url)continue
    let before=i-1
    const site=new URL(url).hostname.replace(/^www\./,'')
    const label=rows[before]?.toLowerCase().replace(/^www\./,'')
    if(label===site||label===site.split('.')[0])before--
    const title=before>last?before:i+1
    const body=title<i?i+1:i+2
    if(!rows[body]||(title<i&&safeGoogleURL(rows[body+1]))||ad.test(rows[i-1]||'')||ad.test(rows[title-1]||''))continue
    add(url,rows[title],rows[body])
    last=body
  }
}

export function parseGoogleResults(text,html='',entries=[]){
  const items=[],seen=new Set()
  function add(url,heading,snippet){
    if(!url||items.length>=10||seen.has(url)||typeof heading!=='string'||typeof snippet!=='string'||heading.length>1000||snippet.length>6000)return
    const title=clean(heading),excerpt=dated(clean(snippet))
    const body=excerpt.body
    if(title.length<2||title.length>200||body.length<12||body.length>1500||title===body||
       ad.test(title)||ad.test(body)||privateText.test((title+' '+body).normalize('NFKC')))return
    seen.add(url)
    items.push({platform:'google',id:'google-'+(items.length+1),kind:'网页摘要',url,
      author:new URL(url).hostname,title,coverage:'excerpt',...excerpt})
  }
  if(Array.isArray(entries)&&entries.length){
    for(const row of entries.slice(0,10))add(safeGoogleURL(row?.url),row?.title,row?.snippet)
  }else{
    const plain=typeof html!=='string'||!html.trim()||
      (html.length<=500000&&typeof document!=='undefined'&&htmlResults(html,add)==='plain')
    if(plain&&typeof text==='string'&&text.length<=50000)textResults(text,add)
  }
  return items
}
