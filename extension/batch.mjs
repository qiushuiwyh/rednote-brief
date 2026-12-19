import {slides} from './slides.mjs'
import {readPage} from './reader.mjs'
import {cardFor} from './cards.mjs'
import {topics,merge,pruneSeen,rank} from './core.mjs'
import {pick} from './interest.mjs'
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const origin='https://www.xiaohongshu.com'

// This function only executes on the auto-created feed tab. Do not send
// profile info, the sign-in identity or any links to the local host.
function state(){
  const shown=e=>e.getClientRects().length && e.checkVisibility({visibilityProperty:true})
  const text=[...document.querySelectorAll('button, .login-btn, .login-container, .login-modal, .login-mask, .verify-container')].filter(shown)
  const challenge=/验证|安全限制|访问受限/.test(document.title) ||
    text.some(e=>/^登录$|登录后推荐|登录后查看|请完成验证|手机号登录|扫码登录/.test(e.innerText.trim()))
  const mine=[...document.querySelectorAll('a[href*="/user/profile/"],.side-bar .channel, .side-bar .link-wrapper, .side-bar li')].some(el=>
    shown(el)&&/^(我|我的主页|我的)$/.test(el.innerText?.trim()))
  return {mine,challenge}
}

// Follow the site's own rendered card in memory. Never log or persist its query.
function target(id){
  const links=[...document.querySelectorAll('.note-item a[href]')].filter(a=>a.getClientRects().length)
  for (const a of links.sort((a,b)=>Number(b.matches('.cover'))-Number(a.matches('.cover')))){
    if (a.origin!==location.origin||a.username||a.password) continue
    if (a.pathname.match(/^\/(?:explore|search_result|discovery\/item)\/([0-9a-f]{24})\/?$/i)?.[1]===id) return a.href
  }
  return ''
}
function collectRefs(){
  const el=document.querySelector('#detail-desc, .note-content .desc')
  if (!el) return []
  const links=[...el.querySelectorAll('a[href]')].map(a=>a.href)
  const text=el.innerText||''
  links.push(...(text.match(/https:\/\/(?:arxiv\.org|doi\.org|github\.com)\/[^? #，。\s]+/ig)||[]))
  for (const m of text.matchAll(/\barxiv\s*[:：]?\s*(\d{4}\.\d{4,5}(?:v\d+)?)/ig)) links.push('https://arxiv.org/abs/'+m[1])
  return [...new Set(links.map(link=>link.split(/[?#]/)[0]).filter(u=>/^https:\/\/(?:arxiv\.org|doi\.org|github\.com)\//i.test(u)))].slice(0,5)
}

export function allowCard(href,id){
  try {
    const u=new URL(href)
    return u.origin===origin && !u.username && !u.password && /^[a-f0-9]{24}$/.test(id) &&
      u.pathname.match(/^\/(?:explore|search_result|discovery\/item)\/([0-9a-f]{24})\/?$/)?.[1]===id
  } catch {return false}
}

export async function batch(runId,progress=()=>{}){
  const {profile={},seen={},presented={},topics:terms=topics,mute='',daily=true,learning=true,budget=30}=await chrome.storage.local.get(
    ['profile','seen','presented','topics','mute','daily','learning','budget'])
  const details=[],created=new Set()
  let count=0, allowance=18
  const sync=async()=>chrome.storage.session.set({autoTabs:[...created]})
  async function open(url){
    const tab=await chrome.tabs.create({url,active:false})
    created.add(tab.id)
    await sync()
    return tab.id
  }
  async function close(id){
    if (!created.has(id)) return
    const tab=await chrome.tabs.get(id).catch(()=>null)
    if (tab && !tab.active && !tab.pinned && !tab.audible && tab.url?.startsWith(origin+'/')) await chrome.tabs.remove(id).catch(()=>{})
    created.delete(id)
    await sync()
  }
  const read=async(tabId,func,...args)=>(await chrome.scripting.executeScript({target:{tabId},func,args}))[0]?.result
  async function page(id,expected){
    let reason='页面未加载完成', last=''
    for(let attempt=0;attempt<14;attempt++){
      await wait(720)
      const tab=await chrome.tabs.get(id).catch(()=>null)
      if(!tab) throw new Error('临时页面已关闭')
      if(!tab.url||tab.url==='about:blank')continue
      if(!tab.url.startsWith(origin+'/') || /\/(?:website-login|login|verify|captcha|error)(?:[\/?]|$)/.test(new URL(tab.url).pathname)) throw new Error('登录或验证受限')
      if(expected && !allowCard(tab.url,expected)) throw new Error('跳转未匹配原帖')
      const view=await read(id,state).catch(()=>null)
      if(!view) continue
      if(view.challenge) throw new Error('登录或验证受限')
      if(!expected && !view.mine) { reason='未确认登录，未读取推荐'; continue }
      const data=await read(id,readPage).catch(()=>null)
      if(!data?.items?.length) {
        if(data?.error?.includes('验证')) throw new Error('登录或验证受限')
        continue
      }
      if(expected && (data.kind!=='detail'||data.items[0].id!==expected))continue
      if(!expected && data.kind!=='feed')continue
      const key=data.items.length+':'+(data.items[0].body?.length||0)
      if(key===last || attempt===13) return data.items
      last=key
    }
    throw new Error(reason)
  }
  const finish=(status,reason='')=>({version:2,runId,status,reason,budget:[15,30,60].includes(budget)?budget:30,feedCount:count,items:status==='ok'?details:[]})
  try {
    if(!daily)return finish('empty','已暂停自动精读')
    progress('正在读取已登录的网页推荐。')
    const feed=await open(origin+'/explore')
    const rows=merge([],await page(feed))
    count=rows.length
    const now=Date.now()
    const prior=pruneSeen({...presented,...seen},now)
    const excluded=x=>Boolean(rank([x],'',[],mute)[0]?.blocked)
    const selected=pick(rows,learning?profile:{},3,now,terms,mute,prior)
    for(const entry of selected) {
      progress('已筛选 '+count+' 张卡片，正在阅读第 '+(details.length+1)+' 篇。')
      const href=await read(feed,target,entry.id)
      let note=entry,refs=[],ocr=''
      if(allowCard(href,entry.id)){
        const tab=await open(href)
        try {
          const [item]=await page(tab,entry.id)
          note=merge([entry],[item])[0]
          refs=await read(tab,collectRefs)
          if(allowance>0 && !excluded(note)){
            const pictures=await slides(tab,entry.id,allowance,read)
            ocr=pictures.text
            allowance-=pictures.checked
          }
        }catch(e){
          if(e.message==='登录或验证受限') throw e
        }finally{await close(tab)}
      }
      const {id,title,author,body,date,dateKind}=note
      const row={id,title,author,body,date,dateKind,ocr,reasons:entry.reasons,topics:entry.topics,references:refs}
      if(excluded(row)) continue
      row.brief=cardFor(row,terms)
      details.push(row)
    }
    return finish(details.length?'ok':'empty',details.length?'':'没有符合偏好的新卡片')
  }catch(e){
    const safe=['登录或验证受限','页面未加载完成','未确认登录，未读取推荐','临时页面已关闭']
    return finish('error',safe.includes(e.message)?e.message:'页面不可用或站点权限不足')
  }finally{
    for(const id of created) await close(id)
  }
}
