// Read the visible website with its normal Chrome session. No account API,
// background polling, cookie access, or persistence of search terms.
import {readPage} from './reader.mjs'
import {slides} from './slides.mjs'
import {merge,normalizeSocialDate} from './core.mjs'

const XHS='https://www.xiaohongshu.com'
const ZHIHU='https://www.zhihu.com'
const X='https://x.com'
const origins=new Map([['xhs',XHS],['zhihu',ZHIHU],['x',X]])
const messages={
  permission:'请先允许读取所选网站。',
  login:'请在平台网页完成登录后再搜索。',
  blocked:'平台要求验证或限制了访问，本轮已停止。',
  unavailable:'无法确认页面状态，本轮未读取。',
  empty:'平台没有返回可用的相关帖子。'
}
class Stopped extends Error {
  constructor(status,message=messages[status]) {super(message);this.status=status}
}
const clean=(s,n=1800)=>String(s||'')
  .replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/gu,' ')
  .replace(/(?:https?:\/\/|www\.)[^\s。！？，]+/ig,'[链接已略]')
  .replace(/(?:xsec_token|access_token|authorization|cookie|sessionid|web_session|password)\s*[:=]\s*\S+/ig,'[参数已略]')
  .trim().slice(0,n)

// The following callbacks are serialized into the tab's isolated world.
// A positive login indicator is required on home and search pages. Never
// return or parse a profile URL, name, avatar, or browser storage.
function pageState(platform){
  const visible=e=>!!e.getClientRects().length && !e.closest('[hidden],[aria-hidden="true"]') &&
    (!e.checkVisibility || e.checkVisibility({visibilityProperty:true,opacityProperty:true}))
  const shown=sel=>[...document.querySelectorAll(sel)].some(visible)
  if(platform==='x'){
    if(shown('[data-testid="captcha"],[data-testid="ocfChallenge"],iframe[src*="captcha"],iframe[src*="arkoselabs"]') ||
      /^(?:Verify your identity|Verify you are human|验证你的身份|安全验证|Just a moment)/i.test(document.title) ||
      [...document.querySelectorAll('[role="alert"],[data-testid="error-detail"]')].some(el=>visible(el)&&
        /rate limit|verify you|超出频率|请求频繁|安全验证/i.test(el.innerText)))return 'blocked'
    if(shown('[data-testid="loginButton"],[data-testid="LoginForm_Login_Button"],[data-testid="login"],a[href="/i/flow/login"],a[href="/login"]'))return 'login'
    if(!shown('[data-testid="SideNav_AccountSwitcher_Button"],[data-testid="AppTabBar_Profile_Link"],[data-testid="SideNav_NewTweet_Button"]'))return 'unknown'
    return shown('[data-testid="emptyState"]')?'empty':'ready'
  }
  if(/^(?:安全验证|访问受限|访问异常|请完成验证|知乎安全验证|系统检测到异常)/.test(document.title) ||
     shown('.verify-container,.captcha-container,.Captcha,.Captcha-chinese,.Unhuman,.geetest_panel,.verify-modal,[data-testid="captcha"]'))
    return 'blocked'
  if(shown('.login-container,.login-modal,.login-wrapper,.login-mask,#login-container,.SignFlow,.SignFlowModal,.SignContainer-inner,.AppHeader-login,.Login-content') ||
     [...document.querySelectorAll('button,.login-btn,a[href^="/signin"]')].some(el=>visible(el)&&
       /^(?:立即登录|登录|登录后查看|手机登录|扫码登录|注册或登录|登录或注册|登录\s*[\/／]\s*注册|立即登录\s*[\/／]\s*注册)$/.test(el.innerText.trim())))
    return 'login'
  const ready=platform==='xhs' ?
    [...document.querySelectorAll('a[href*="/user/profile/"],.side-bar .channel,.side-bar .link-wrapper,.side-bar li')]
      .some(e=>visible(e)&&/^(?:我|我的主页|我的)$/.test(e.innerText.trim())) :
    shown('.AppHeader-profileEntry,.AppHeader-profileAvatar,.AppHeader-profile .Avatar,.AppHeader-userInfo .Avatar,header [aria-label="我的主页"]')
  const empty=shown('.search-empty,.Search-empty,.SearchResult-empty,.SearchEmpty,.EmptyState,.no-result,.no-results') ||
    [...document.querySelectorAll('main p, .search-container p, .Search-container p')].some(el=>visible(el)&&
      /^(?:没有找到相关|暂无相关|未搜到相关|未找到相关|抱歉，没有找到)/.test(el.innerText.trim()))
  return ready?(empty?'empty':'ready'):'unknown'
}

function xhsTarget(id){
  if(location.origin!=='https://www.xiaohongshu.com'||location.pathname!=='/search_result')return ''
  // The website may also render an invisible, parameterless link. Keep the
  // visible card's navigation URL in memory only, never in the returned note.
  const links=[...document.querySelectorAll('.note-item a[href]')]
  for(const a of links.sort((a,b)=>Number(b.matches('.cover'))-Number(a.matches('.cover')))){
    if(!a.getClientRects().length || a.closest('[hidden],[aria-hidden="true"]') ||
       (a.checkVisibility&&!a.checkVisibility({visibilityProperty:true})) ||
       a.origin!==location.origin || a.username || a.password) continue
    if(a.pathname.match(/^\/(?:explore|search_result|discovery\/item)\/([0-9a-f]{24})\/?$/i)?.[1].toLowerCase()===id) return a.href
  }
  return ''
}

function zhihuRows(){
  if(location.origin!=='https://www.zhihu.com'||location.pathname!=='/search')return []
  const rows=[], seen=new Set()
  const visible=e=>e.getClientRects().length && !e.closest('[hidden],[aria-hidden="true"]') &&
    (!e.checkVisibility || e.checkVisibility({visibilityProperty:true,opacityProperty:true}))
  const first=(root,selector)=>[...root.querySelectorAll(selector)].find(visible)
  const publication=card=>{
    let fallback={}
    for(const el of card.querySelectorAll('.ContentItem-time,.SearchItem-time,.SearchResult-time,[itemprop="datePublished"],time')){
      if(!visible(el)||el.closest('.RichContent-inner,.RichText,.SearchItem-snippet,.SearchResult-snippet,[class*="comment" i]'))continue
      const time=first(el,'time[datetime]') || el
      const hint=first(el,'[data-tooltip],[title]') || el
      const label=el.closest('.ContentItem-time,.SearchItem-time,.SearchResult-time')?.innerText || el.innerText
      const title=hint.getAttribute('data-tooltip') || hint.getAttribute('title') || ''
      // An edited answer may still expose its original publication date in
      // the time label's tooltip. Only an explicit publication label wins.
      const published=[title,label].find(s=>/^\s*(?:发布|发表|提问|创建)于/.test(s))
      const updated=/编辑|修改|更新|edited|updated/i.test(label+' '+title)
      const stamp=published && updated ? published : time.getAttribute('datetime') || published || label
      const date=stamp.trim().replace(/^(?:编辑|修改|更新)(?:于|时间)?\s*[:：]?\s*/,'')
      if(!date || date.length>64)continue
      if(!updated || published)return {date}
      if(!fallback.date)fallback={date,dateKind:'updated'}
    }
    return fallback
  }
  for(const card of document.querySelectorAll('.SearchResult-Card,.SearchItem,.Search-main .ContentItem,.Search-container .List-item')){
    if(!visible(card)||card.closest('.AdCard,.Pc-word,.SearchResult-Advertisement')||first(card,'.AdCard,.Advert,.SearchItem-ad')) continue
    const link=first(card,'.ContentItem-title a[href],.SearchItem-title a[href],h2 a[href]')
    if(!link || !link.innerText.trim()) continue
    let u
    try{u=new URL(link.href)}catch{continue}
    if(u.protocol!=='https:' || u.username || u.password || u.port) continue
    const qa=u.hostname==='www.zhihu.com' && u.pathname.match(/^\/question\/(\d{1,24})(?:\/answer\/(\d{1,24}))?\/?$/)
    const post=u.hostname==='zhuanlan.zhihu.com' && u.pathname.match(/^\/p\/(\d{1,24})\/?$/)
    if(!qa&&!post) continue
    const id=post?'post-'+post[1]:qa[2]?'answer-'+qa[2]:'question-'+qa[1]
    if(seen.has(id)) continue
    seen.add(id)
    const el=first(card,'.RichContent-inner,.SearchItem-snippet,.SearchResult-snippet,.RichText.ztext')
    rows.push({id,title:link.innerText.trim().slice(0,160),url:u.origin+u.pathname.replace(/\/$/,''),...publication(card),
      kind:post?'专栏':qa[2]?'回答':'问题',body:(el?.innerText||'').replace(/(?:阅读全文|显示全部|展开全文)\s*$/,'').slice(0,1800)})
    if(rows.length===30)break
  }
  return rows
}

// Only inspect the search timeline, not columns for messages or suggestions.
// Use the post's own timestamp link. Never follow a quoted tweet or media URL.
function xRows(){
  if(location.origin!=='https://x.com'||location.pathname!=='/search')return []
  const root=document.querySelector('[data-testid="primaryColumn"]') || document.querySelector('main')
  if(!root)return []
  const visible=e=>e&&e.getClientRects().length && !e.closest('[hidden],[aria-hidden="true"]') &&
    (!e.checkVisibility || e.checkVisibility({visibilityProperty:true,opacityProperty:true}))
  const rows=[],seen=new Set()
  for(const tweet of root.querySelectorAll('article[data-testid="tweet"]')){
    if(!visible(tweet) || tweet.closest('[data-testid="placementTracking"],[data-testid="DMDrawer"],[data-testid="DMConversation"]'))continue
    if(tweet.querySelector('[data-testid="promotedIndicator"],[data-testid="placementTracking"],[data-testid*="promoted" i],[data-testid*="protected" i],[data-testid="icon-lock"],[aria-label*="protected" i],[aria-label*="受保护"],[aria-label*="私密"],[aria-label*="仅关注者"],[aria-label*="锁定"]')) continue
    if([...tweet.querySelectorAll('span')].some(s=>visible(s)&&/^(?:ad|promoted|sponsored|广告|推廣|推广)$/i.test(s.innerText.trim())))continue
    const own=sel=>[...tweet.querySelectorAll(sel)].find(n=>visible(n)&&
      n.closest('article')===tweet&&!n.closest('[data-testid="quoteTweet"],div[role="link"]'))
    const time=own('time'), body=own('[data-testid="tweetText"]')?.innerText.trim()
    const a=time?.closest('a[href]')
    if(!body||!a||a.origin!=='https://x.com'||a.username||a.password)continue
    const match=a.pathname.match(/^\/([a-zA-Z0-9_]{1,15})\/status\/(\d{1,24})\/?$/)
    if(!match || /^(?:i|home|account|messages|search|settings)$/i.test(match[1]) || seen.has(match[2]))continue
    seen.add(match[2])
    const label=time.innerText.trim().replace(/^(\d+)\s*(秒|分钟|小时|天)$/,'$1$2前')
      .replace(/^(\d+)([smhd])$/,(_,n,unit)=>n+({s:'秒',m:'分钟',h:'小时',d:'天'})[unit]+'前')
    const stamp=time.getAttribute('datetime') || label
    rows.push({id:match[2],url:'https://x.com/'+match[1]+'/status/'+match[2],
      body:body.slice(0,1800),author:'@'+match[1],kind:'帖子',title:body.split(/\n/)[0].slice(0,78),
      date:stamp.length<=64?stamp:''})
    if(rows.length>=30)break
  }
  return rows
}

function selected(rows,query,interests,limit=3){
  const normalize=t=>String(t||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'')
  const key=normalize(query)
  const words=[...new Set([...new Intl.Segmenter('zh',{granularity:'word'}).segment(query)]
    .filter(part=>part.isWordLike).map(part=>normalize(part.segment)).filter(w=>w.length>1))].slice(0,16)
  const terms=String(interests||'').split(/[,，、;；\n]/).map(normalize).filter(Boolean).slice(0,24)
  const seen=new Set()
  const score=r=>{
    const heading=normalize(r.title), excerpt=normalize(r.body)
    return (heading.includes(key)?8:excerpt.includes(key)?4:0)+
      words.reduce((s,w)=>s+(heading.includes(w)?2:excerpt.includes(w)?1:0),0)+
      (terms.some(t=>heading.includes(t))?0.75:0)+(excerpt?0.5:0)
  }
  return rows.filter(row=>{
    if(seen.has(row.id) || /私信领|扫码入群|刷粉|保录取/.test(row.title))return false
    seen.add(row.id)
    return true
  }).map(row=>({row,score:score(row)})).sort((a,b)=>b.score-a.score).slice(0,limit).map(x=>x.row)
}

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function checkpoint(signal){
  if(signal.aborted) throw signal.reason
}
async function abortable(promise,signal){
  checkpoint(signal)
  let rejectAbort
  const cancelled=new Promise((_,reject)=>{rejectAbort=()=>reject(signal.reason)})
  signal.addEventListener('abort',rejectAbort,{once:true})
  try{return await Promise.race([promise,cancelled])}
  finally{signal.removeEventListener('abort',rejectAbort)}
}

function expectedUrl(href,page){
  let u
  try{u=new URL(href)}catch{return false}
  if(u.origin!==page.url.origin || u.username || u.password)return false
  if(page.note) return u.pathname.match(/^\/(?:explore|search_result|discovery\/item)\/([0-9a-f]{24})\/?$/i)?.[1].toLowerCase()===page.note
  if(page.field)return u.pathname===page.url.pathname && u.searchParams.get(page.field)===page.url.searchParams.get(page.field)
  return u.pathname===page.url.pathname
}
function gate(href,origin){
  try{
    const u=new URL(href)
    if(u.origin!==origin)return ''
    if(origin===X){
      if(/^\/(?:account\/(?:access|suspended|locked)|i\/flow\/(?:challenge|verify))\b/i.test(u.pathname))return 'blocked'
      if(/^\/i\/flow\/login\b/i.test(u.pathname))return 'login'
    }
    if(/^\/(?:account\/unhuman|verify|captcha|security|risk|error)(?:\/|$)/i.test(u.pathname))return 'blocked'
    if(/^\/(?:website-login|signin|login)(?:\/|$)/i.test(u.pathname))return 'login'
  }catch{}
  return ''
}

// The caller serializes search and scheduled reading. Only tag detail tabs
// and never replace other owners' entries, even if a batch is already active.
async function tagDetail(tabId,add){
  const {autoTabs=[]}=await chrome.storage.session.get('autoTabs')
  if(autoTabs.includes(tabId)===add)return
  const marked=new Set(autoTabs)
  if(add)marked.add(tabId)
  else marked.delete(tabId)
  await chrome.storage.session.set({autoTabs:[...marked]})
}

// The page cannot finish asynchronous cleanup after a close or reload. Keep
// a second owner in the extension worker for exactly the document's lifetime.
// Never pass note link credentials, a profile, or a page's contents to it.
const guardName='shidu-search-tab'
export function watchCommunityTabs(){
  chrome.runtime.onConnect.addListener(port=>{
    if(port.name!==guardName || port.sender?.id!==chrome.runtime.id ||
       port.sender.url?.split(/[?#]/)[0]!==chrome.runtime.getURL('search.html'))return
    let page,claimed=false,done=false
    const activated=info=>{if(info.tabId===page?.id)claimed=true}
    const detached=id=>{if(id===page?.id)claimed=true}
    const clear=()=>{
      chrome.tabs.onActivated.removeListener(activated)
      chrome.tabs.onDetached.removeListener(detached)
    }
    port.onMessage.addListener(m=>{
      if(m==='done'){done=true;clear();port.disconnect();return}
      if(m==='claimed'){claimed=true;return}
      if(page || !Number.isInteger(m?.id) || m.id===port.sender.tab?.id)return
      const url=new URL(m.url)
      if(![XHS,ZHIHU,X].includes(url.origin))return
      page={...m,url}
      chrome.tabs.onActivated.addListener(activated)
      chrome.tabs.onDetached.addListener(detached)
    })
    port.onDisconnect.addListener(async()=>{
      if(!page||done)return
      try{
        const t=await chrome.tabs.get(page.id).catch(()=>null)
        if(!t||claimed||t.active||t.pinned||t.audible||t.windowId!==page.windowId)return
        const href=t.pendingUrl||t.url
        if(expectedUrl(href,page)||gate(href,page.url.origin))await chrome.tabs.remove(page.id).catch(()=>{})
      }finally{
        clear()
        if(page.note)await tagDetail(page.id,false)
      }
    })
  })
}
async function withPage(url,{signal,note,field},use){
  checkpoint(signal)
  const tab=await chrome.tabs.create({url:url.href,active:false})
  const page={id:tab.id,url,note,field}
  let claimed=!!tab.active
  const port=chrome.runtime.connect({name:guardName})
  const post=m=>{try{port.postMessage(m)}catch{/* The page still has its own cleanup. */}}
  port.onDisconnect.addListener(()=>{void chrome.runtime.lastError})
  post({...page,windowId:tab.windowId,url:note?url.origin+url.pathname:url.href})
  // MV3 workers can go idle after 30 seconds during lengthy local OCR.
  const pulse=setInterval(()=>post('ping'),15000)
  const detached=id=>{if(id===tab.id){claimed=true;post('claimed')}}
  const activated=detail=>detached(detail.tabId)
  if(claimed)post('claimed')
  chrome.tabs.onActivated.addListener(activated)
  chrome.tabs.onDetached.addListener(detached)
  const owned=t=>t&&!claimed&&!t.active&&!t.pinned&&!t.audible&&t.windowId===tab.windowId
  const read=async(id,func,...args)=>{
    checkpoint(signal)
    const current=await chrome.tabs.get(id).catch(()=>null)
    if(!owned(current))throw new Stopped('unavailable','临时页面已关闭或已由你接管。')
    const href=current.pendingUrl||current.url
    const status=gate(href,url.origin)
    if(status)throw new Stopped(status)
    if(!href||href==='about:blank'||current.pendingUrl)return null
    if(id!==tab.id || !expectedUrl(href,page))throw new Stopped('unavailable')
    const result=await abortable(chrome.scripting.executeScript({target:{tabId:id},func,args}).catch(()=>[]),signal)
    if(claimed)throw new Stopped('unavailable','临时页面已由你接管。')
    return result[0]?.result
  }
  try{
    if(note)await tagDetail(page.id,true)
    checkpoint(signal)
    return await use(page.id,read)
  }finally{
    try{
      const current=await chrome.tabs.get(page.id).catch(()=>null)
      if(owned(current)){
        const href=current.pendingUrl||current.url
        if(expectedUrl(href,page)||gate(href,url.origin))await chrome.tabs.remove(page.id).catch(()=>{})
      }
    }finally{
      chrome.tabs.onActivated.removeListener(activated)
      chrome.tabs.onDetached.removeListener(detached)
      clearInterval(pulse)
      if(note)await tagDetail(page.id,false)
      post('done')
    }
  }
}
async function state(id,read,tab){
  const value=await read(tab,pageState,id)
  if(value==='login'||value==='blocked')throw new Stopped(value)
  return value
}

async function searchXhs(rows,query,opts,tab,read){
  const items=[]
  let allowance=6
  for(const entry of selected(merge([],rows),query,opts.interests)){
    checkpoint(opts.signal)
    await state('xhs',read,tab)
    const href=await read(tab,xhsTarget,entry.id)
    const url=XHS+'/explore/'+entry.id
    let note=entry
    const item={id:entry.id,platform:'xhs',title:clean(entry.title,140),author:clean(entry.author,50),body:'',kind:'笔记',url,coverage:'title'}
    if(expectedUrl(href,{url:new URL(url),note:entry.id})){
      opts.onProgress?.('正在阅读第 '+(items.length+1)+' 篇笔记')
      await withPage(new URL(href),{note:entry.id,signal:opts.signal},async(id,detail)=>{
        for(let attempt=0;attempt<12;attempt++){
          await abortable(wait(420),opts.signal)
          const result=await state('xhs',detail,id)
          if(!result)continue
          const page=await detail(id,readPage)
          if(page?.error?.includes('验证'))throw new Stopped('blocked')
          if(page?.kind!=='detail'||page.items[0]?.id!==entry.id)continue
          note=merge([entry],[page.items[0]])[0]
          Object.assign(item,{title:clean(note.title,140),author:clean(note.author,50),body:clean(note.body)})
          if(item.body)item.coverage='body'
          if(allowance>0 && item.body.length<500){
            const checkedRead=async(...args)=>{
              await state('xhs',detail,id)
              return detail(...args)
            }
            try{
              const pics=await abortable(slides(id,entry.id,Math.min(3,allowance),checkedRead),opts.signal)
              allowance-=pics.checked
              if(pics.checked && /图 \d+ \/ \d+ 识字/.test(pics.text)){
                item.ocr=clean(pics.text,7500)
                if(!item.body)item.coverage='excerpt'
              }
            }catch(e){
              checkpoint(opts.signal)
              if(e instanceof Stopped)throw e
              // Native OCR is optional outside macOS. Keep the text evidence.
              allowance=0
            }
          }
          await state('xhs',detail,id)
          return
        }
      })
    }
    if(note.date)item.date=note.date
    if(note.dateKind)item.dateKind=note.dateKind
    if(item.title||item.body||item.ocr)items.push(item)
  }
  return items
}

async function run(id,query,options){
  const origin=origins.get(id)
  const checking=query===null
  const timeout=AbortSignal.timeout(checking?10000:36000)
  const signal=options.signal?AbortSignal.any([options.signal,timeout]):timeout
  try{
    checkpoint(signal)
    if(!origin||!globalThis.chrome?.tabs||!await chrome.permissions.contains({origins:[origin+'/*']}))throw new Stopped('permission')
    if(!checking && (typeof query!=='string'||!query.trim()||query.length>200||/[\u0000-\u001f\u007f]/.test(query)))throw new Stopped('unavailable','请填写简短的话题。')
    const home={xhs:'/explore',zhihu:'/',x:'/home'}
    const url=new URL(origin+(checking?home[id]:id==='xhs'?'/search_result':'/search'))
    const field=checking?null:id==='xhs'?'keyword':'q'
    if(!checking){
      url.searchParams.set(field,query.trim())
      if(id==='zhihu')url.searchParams.set('type','content')
      else if(id==='x')url.searchParams.set('src','typed_query')
      else url.searchParams.set('source','web_explore_feed')
    }
    return await withPage(url,{signal,field},async(tab,read)=>{
      let previous=''
      for(let i=0;i<18;i++){
        await abortable(wait(410),signal)
        const result=await state(id,read,tab)
        if(result!=='ready'&&result!=='empty')continue
        if(checking)return {status:'ready'}
        if(result==='empty')throw new Stopped('empty')
        const data=await read(tab,id==='xhs'?readPage:id==='x'?xRows:zhihuRows)
        if(data?.error?.includes('验证'))throw new Stopped('blocked')
        const rows=id==='xhs'?(data?.kind==='feed'?data.items:[]):data
        if(!rows?.length){
          if(id==='x' && i>=3 && await read(tab,()=>!!document.querySelector('[data-testid="primaryColumn"] article[data-testid="tweet"],main article[data-testid="tweet"]')))throw new Stopped('empty')
          continue
        }
        const key=rows.map(r=>r.id+'-'+r.title.length+'-'+r.body.length).join()
        if(previous!==key && i<17){previous=key;continue}
        const items=id==='xhs'?await searchXhs(rows,query,{...options,signal},tab,read):
          selected(rows,query,options.interests,id==='x'?6:3).map(({date:stamp,dateKind,...r})=>{
            const body=clean(r.body)
            const title=clean(r.title,160)
            const date=normalizeSocialDate(stamp)
            if(date)r.date=date
            if(date && dateKind==='updated')r.dateKind='updated'
            if(id==='x')return {...r,platform:id,title:title&&title!==body?title:'X · '+r.author,body,coverage:'excerpt'}
            return {...r,platform:id,title,body,coverage:body?'excerpt':'title'}
          })
        checkpoint(signal)
        if(!items.length)throw new Stopped('empty')
        return {status:'ok',items}
      }
      throw new Stopped('unavailable')
    })
  }catch(e){
    if(options.signal?.aborted)throw new DOMException('已取消搜索','AbortError')
    const problem=timeout.aborted?new Stopped('unavailable','读取超时，本轮已停止。'):
      e instanceof Stopped?e:new Stopped('unavailable')
    return {status:problem.status,message:problem.message,...(checking?{}:{items:[]})}
  }
}

export async function checkCommunity(id,options={}){return run(id,null,options)}
export async function searchCommunity(id,query,options={}){return run(id,query??'',options)}
