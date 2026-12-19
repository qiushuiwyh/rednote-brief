import {cardFor} from './cards.mjs'
import {readingPlan,examples} from './reading.mjs'
import {learn,describe,pick} from './interest.mjs'
import {parseScreens} from './screenshots.mjs'
import {parseClipper} from './clipper.mjs'
import {parseFeed} from './opencli.mjs'
import {level,pruneSeen,topics, source, scope, merge, rank, shortlist, packet,normalizeSocialDate,publicationFields} from './core.mjs'
import {publication,publicationNode} from './publication.mjs'
import {readPage,locateCard} from './reader.mjs'
const $ = id => document.getElementById(id)
const node = (tag, value, cls='') => {
  const el = document.createElement(tag)
  el.textContent = value
  el.className = cls
  return el
}
const message = (text,error=false) => {
  $('status').textContent = text
  $('status').className = error ? 'error' : ''
}
const offline = location.protocol !== 'chrome-extension:'
const reader = !offline && location.hash==='#reader'
const desk = reader || offline || location.hash==='#import'
const memory = {get:async()=>({}),set:async()=>{},remove:async()=>{}}
const storage = offline ? {session:memory,local:memory} : chrome.storage
let {rows=[],hidden=[]} = await storage.session.get(['rows','hidden'])
const prefs = await storage.local.get(['topics','limit','mute','seen','profile','daily','learning','lastResult','budget'])
let seen = pruneSeen(prefs.seen||{})
$('mute').value = prefs.mute || ''
if (desk) {
  document.body.classList.add('desk')
  $('help').hidden=reader
  $('scan').hidden=true
  if (!reader) {
    $('import').textContent='选择本地文件'
    $('import').className='primary'
  }
}
$('topics').value = prefs.topics ?? topics
$('limit').value = prefs.limit || '3'
let chosen=[]
let profile=prefs.profile || {}
let latest=(await storage.session.get('latest')).latest || []
$('auto').hidden=offline
$('daily').checked=prefs.daily!==false
$('learning').checked=prefs.learning!==false
$('daily').onchange=()=>{storage.local.set({daily:$('daily').checked});render()}
$('learning').onchange=()=>{storage.local.set({learning:$('learning').checked}); render()}
$('unlearn').onclick=async()=>{
  profile={}
  await storage.local.remove('profile')
  render()
}
async function feedback(x,action) {
  if (!$('learning').checked || offline) return
  profile=learn((await storage.local.get('profile')).profile || {},x.brief ? {...x,body:x.brief.summary} : x,action)
  await storage.local.set({profile})
}
function renderInterest(){
  $('description').textContent=$('learning').checked ? describe(profile) : '已暂停学习。'
  const last=prefs.lastResult
  $('headline').textContent=!$('daily').checked?'自动精读已停用':last?
    '最近一次 · '+new Date(last.at).toLocaleDateString()+' · '+(last.reason || ('选中 '+last.count+' / '+last.total+' 条')):'每日精读与兴趣学习'
  $('lately').replaceChildren()
  if (!$('learning').checked) return
  for(const x of latest) {
    if(x.brief && !x.brief.eligible) continue
    const line=node('div','','response')
    line.append(node('span',x.title || x.author))
    const prior=Object.values(profile[x.id]?.weights||{})[0]
    for(const [action,caption] of [['useful','有用'],['skip','少看']]){
      const on=action==='skip'?prior<0:prior===3
      const button=node('button',on?'撤销':caption,'plain')
      button.onclick=async()=>{await feedback(x,on?'undo':action);render()}
      line.append(button)
    }
    $('lately').append(line)
  }
}

function article(x,included) {
  const el = document.createElement('article')
  const meta = node('div','','meta')
  meta.append(node('b',scope(x),level(x)?'read':''),node('span',x.author || (x.screen?'请核对原图':'作者未显示')),publicationNode(x))
  if (x.blocked || x.already) meta.append(node('span',x.blocked?'已排除':'已读'))
  else if (x.hits.length) meta.append(node('span',x.hits.slice(0,2).join(' · ')))
  const btn = node('button',included ? '跳过' : '恢复','plain')
  btn.onclick = async () => {
    await feedback(x,included?'skip':'undo')
    hidden = included ? [...hidden,x.id] : hidden.filter(id=>id!==x.id)
    await storage.session.set({hidden})
    render()
  }
  if (included || hidden.includes(x.id)) meta.append(btn)
  const link = node('a',x.title || (x.body || x.ocr || '无标题，需查看原图').slice(0,50))
  link.href = source(x.id)
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.title = '定位当前页的卡片。找不到时可用右键打开原帖，链接不含访问参数。'
  if (desk) link.title='打开不含访问参数的原帖。如打不开，请在站内搜标题或作者。'
  else link.onclick = async event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    try {
      const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
      if (/^https:\/\/(?:www\.)?xiaohongshu\.com\//.test(tab?.url || '')) {
        const [{result}] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:locateCard,args:[x.id]})
        if (result) return window.close()
      }
    } catch { /* provide a local fallback */ }
    message('当前页面找不到这条卡片。可右键打开原帖，或在站内搜作者和标题。',true)
  }
  if(x.screen) {
    const preview=x.ocr.replace(/^.{0,55}? (?:关注|已关注) /u,'')
    const lines=preview.split(/(?<=[。！？])\s*/u)
    const hit=lines.filter(line=>x.hits.some(word=>line.toLowerCase().includes(word.toLowerCase())))
      .sort((a,b)=>a.length-b.length)[0]
    const sample=(hit || preview).slice(0,70)
    el.append(meta,node('div',x.title+' · '+sample+(sample.length===70?'…':''),'screen'))
  } else el.append(meta,link)
  if (level(x)) {
    const detail = document.createElement('details')
    detail.append(node('summary','检查摘录','plain'))
    if (x.body) detail.append(node('div',x.body,'excerpt'))
    if (x.ocr) detail.append(node('div','图片识字 · 注意核对数字','ocr'),node('div',x.ocr,'excerpt'))
    el.append(detail)
  }
  return el
}

let budget=[15,30,60].includes(prefs.budget)?prefs.budget:30
let demo=offline && location.hash==='#demo'
let expanded=false
let copied=''
for(const b of $('budget').querySelectorAll('button')){
  b.onclick=()=>{
    budget=Number(b.dataset.seconds)
    expanded=false
    if(!demo) storage.local.set({budget})
    renderCards()
  }
}
function setDemo(on){
  demo=on
  expanded=false
  render()
}
$('exitSample').onclick=()=>setDemo(false)
$('expandCards').onclick=()=>{expanded=!expanded;renderCards()}
$('copyCards').onclick=async()=>{
  try{
    await navigator.clipboard.writeText(copied)
    $('copyCards').textContent='已复制简报'
  }catch{ $('copyCards').textContent='复制失败，请选中文字复制' }
}
function shortCard(x,index){
  const b=x.brief
  const card=node('div','','quick')
  const tag=node('div','','cardSource')
  tag.append(node('span',String(index+1).padStart(2,'0')),node('span',b.source),publicationNode(x),node('span','约 '+b.seconds+' 秒'))
  const hasLink=!demo && !x.screen && /^[a-f0-9]{24}$/.test(x.id)
  const title=node(hasLink?'a':'h2',x.title || '未命名笔记','cardTitle')
  if(hasLink){
    title.href=source(x.id);title.rel='noopener noreferrer';title.target='_blank'
    title.title='打开原帖。若原帖链接失效，可在站内按标题查找。'
  }
  card.append(tag,title)
  for(const [label,content,cls] of [['讲了什么',b.summary,'what'],['对你有什么用',b.value,'use']]){
    const line=node('p','',cls)
    line.append(node('b',label),document.createTextNode(content))
    card.append(line)
  }
  return card
}
function renderCards(){
  const auto=!demo && rows.length===0 && !offline
  const last=prefs.lastResult
  const recent=last && new Date(last.at).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})===new Date().toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})
  const group=demo?examples:auto?(recent?latest:[]):chosen
  const notes=group.map(x=>x.brief?x:{...x,brief:cardFor(x,demo?'':$('topics').value)})
  const plan=readingPlan(notes,budget)
  for(const b of $('budget').querySelectorAll('button')){
    b.setAttribute('aria-pressed',String(Number(b.dataset.seconds)===plan.budget))
  }
  $('controls').hidden=demo
  document.querySelector('footer').hidden=demo || !rows.length
  $('clear').hidden=demo || !rows.length
  $('exitSample').hidden=!demo
  $('reading').hidden=!group.length || (!auto && !demo && !chosen.some(level))
  if($('reading').hidden) return
  const cards=expanded?[...plan.visible,...plan.later]:plan.visible
  const total=cards.reduce((sum,x)=>sum+x.brief.seconds,0)
  const sourceName=demo?'演示 · 虚构材料':auto?'今日自动精读':'本轮精读'
  $('edition').textContent=sourceName+'  /  '+(auto?last.total+' 张推荐卡':group.length+' 篇材料')
  $('leadTitle').textContent=cards.length ? '先看这 '+cards.length+' 篇' : '这一轮可以跳过'
  $('estimate').textContent=cards.length ? '预计 '+total+' 秒' : ''
  $('endnote').textContent=(plan.skipped?'略过 '+plan.skipped+' 篇信息不足的笔记。':'')+'本地摘句，未经外部核实。'
  $('cards').replaceChildren(...cards.map(shortCard))
  $('expandCards').hidden=!plan.later.length
  $('expandCards').textContent=expanded?'收起':'再看 '+plan.later.length+' 篇'
  $('copyCards').hidden=!cards.length
  $('copyCards').textContent='复制这份简报'
  const lines=cards.map((x,i)=>[String(i+1)+'. '+(x.title || '未命名笔记')+' · '+x.brief.source,publication(x).text,
    '讲了什么　'+x.brief.summary,'对你有什么用　'+x.brief.value,
    !demo && !x.screen && /^[a-f0-9]{24}$/.test(x.id)?source(x.id):''].filter(Boolean).join('\n'))
  copied=[sourceName+' · 本地摘句，未经外部核实',...lines].join('\n\n')
}
function render() {
  renderInterest()
  const terms = $('topics').value
  $('terms').textContent = terms || '仅保留手动读取的详情'
  const all = rank(rows,terms,[],$('mute').value,seen)
  const allow=all.filter(x=>!hidden.includes(x.id))
  const n=Number($('limit').value)
  const manual=shortlist(allow.filter(x=>x.opened),n)
  const auto=pick(allow.filter(x=>!x.opened),$('learning').checked?profile:{},n,Date.now(),terms,$('mute').value,seen)
  chosen = offline ? shortlist(allow,n) : [...manual,...auto].slice(0,n)
  expanded=false
  renderCards()
  const rest = all.filter(x=>!chosen.some(y=>y.id===x.id))
  $('mark').hidden = !chosen.length
  $('forget').disabled = !Object.keys(seen).length
  $('save').disabled = $('copy').disabled = !chosen.length
  $('clear').disabled = !rows.length
  $('list').replaceChildren(...chosen.map(x=>article(x,true)))
  $('rest').hidden = !rest.length
  const noTitle = rest.filter(x=>!x.title && !level(x)).length
  $('more').textContent = '其他 '+rest.length+' 条'+(noTitle?' · '+noTitle+' 条无标题，请看封面':'')
  $('others').replaceChildren(...rest.map(x=>article(x,false)))
  if (!chosen.length) {
    const empty=node('div','','empty')
    empty.append(node('h1',rows.length?'没有新的匹配内容':'用两句话决定要不要读'),
      node('p',rows.length?'可以检查其他材料，或调整兴趣词。':reader?
        '在本窗口打开小红书推荐页或搜索结果，回来选一页读取。打开感兴趣的笔记再读一次，就能补上正文。':desk?
        '导入笔记后，先看内容和用途。文件只在本页处理。':'读取小红书推荐页筛选标题，打开笔记再读一次即可生成短卡。'))
    const show=node('button','看看 30 秒示例','trySample')
    show.onclick=()=>{budget=30;setDemo(true)}
    empty.append(show)
    if(!rows.length && !$('reading').hidden) empty.hidden=true
    $('list').append(empty)
  }
  message(rows.length ? '去重后 '+rows.length+' 条 · 选中 '+chosen.length+' 条 · 其中 '+chosen.filter(level).length+' 条有摘录' :
    (reader ? '点击后才读取所选页面，不自动翻页，也不读取评论。' :
      desk ? (offline?'离线阅读 · 关闭此页后所有记录清空。':'与扩展共用本轮阅读列表。') : '只读当前页面，不自动翻页，也不读取评论。'))
}
// The dedicated reader is itself an active tab. Only list eligible tabs in
// this window. Never copy page URLs to DOM, storage, or another tab.
async function readerTabs(){
  const tabs=await chrome.tabs.query({currentWindow:true,url:'https://www.xiaohongshu.com/*'})
  const {autoTabs=[]}=await storage.session.get('autoTabs')
  return tabs.filter(t=>Number.isInteger(t.id) && !autoTabs.includes(t.id) && !t.pendingUrl && !t.discarded &&
    /^https:\/\/www\.xiaohongshu\.com\/(?:(?:explore|search_result)\/?|(?:explore|search_result|discovery\/item)\/[a-f\d]{24}\/?)?(?:[?#]|$)/i.test(t.url||''))
}
let pages=[], revision=0
async function refreshPages(){
  const version=++revision, select=$('readerTarget')
  const tabs=await readerTabs().catch(()=>[])
  if(version!==revision)return
  const last=select.value
  pages=tabs
  select.replaceChildren(...tabs.map(tab=>{
    const path=new URL(tab.url).pathname
    const kind=/\/[a-f\d]{24}\/?$/i.test(path)?'笔记':path.startsWith('/search_result')?'搜索结果':'推荐页'
    const title=(tab.title||'').trim()
    const suffix=title && !/https?:|xiaohongshu\.com|token=|[?&]\w+=/i.test(title)?' · '+title.slice(0,70):''
    return new Option('标签页 '+(tab.index+1)+' · '+kind+suffix,String(tab.id))
  }))
  if(!pages.length)select.add(new Option('本窗口暂无可读页面',''))
  if(pages.some(t=>String(t.id)===last))select.value=last
  select.disabled=$('scan').hidden=!pages.length
  $('openFeed').hidden=!!pages.length
}
if(reader){
  $('readerPages').hidden=false
  $('scan').textContent='读取所选页面'
  $('refreshPages').onclick=refreshPages
  $('openFeed').onclick=()=>chrome.tabs.create({url:'https://www.xiaohongshu.com/explore'})
    .catch(()=>message('未能打开小红书，请手动打开后刷新。',true))
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshPages()})
  refreshPages()
}
$('scan').onclick = async () => {
  $('scan').disabled=true
  try {
    const tab = reader ? pages.find(t=>String(t.id)===$('readerTarget').value) :
      (await chrome.tabs.query({active:true,currentWindow:true}))[0]
    if(reader && (!tab || !(await readerTabs()).some(t=>t.id===tab.id && t.url===tab.url))){
      await refreshPages()
      return message('页面已变化，请重新选择后读取。',true)
    }
    if (!/^https:\/\/(?:www\.)?xiaohongshu\.com\//.test(tab?.url || '')) return message('请先打开小红书网页版推荐页或笔记。',true)
    const [{result}] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:readPage})
    if (!result || result.error) return message(result?.error || '读取失败，未修改本轮记录。',true)
    const next = merge(rows,result.items)
    const kept = hidden.filter(id=>next.some(x=>x.id===id) && !(result.kind==='detail' && result.items[0].id===id))
    await storage.session.set({rows:next,hidden:kept})
    rows=next
    hidden=kept
    render()
    if (rows.length === 100) message('本轮已达 100 条上限。请先导出，再清空本轮。',true)
  } catch { message('无法读取。请刷新笔记页后重试，或改用截图。',true) }
  finally { $('scan').disabled=false }
}
function savePrefs() {
  render()
  storage.local.set({topics:$('topics').value,limit:$('limit').value,mute:$('mute').value})
}
$('mute').oninput = $('topics').oninput = $('limit').onchange = savePrefs
$('reset').onclick = () => { $('topics').value=topics; $('mute').value=''; savePrefs() }
$('clear').onclick = async () => {
  await storage.session.remove(['rows','hidden'])
  rows=[]; hidden=[]; $('rest').open=false
  render()
}
$('mark').onclick = async () => {
  for (const x of chosen) await feedback(x,'read')
  for (const x of chosen) seen[x.id]={when:Date.now(),level:level(x)|(seen[x.id]?.level||0)}
  seen=pruneSeen(seen)
  await storage.local.set({seen})
  render()
  message(offline?'本次已读已隐藏，关闭此页后记录清空。':'已读已隐藏 30 天，仅在本机记住编号、时间和阅读范围。')
}
$('forget').onclick = async () => {
  seen={}
  await storage.local.remove('seen')
  render()
}
$('import').onclick=()=>{
  if (!desk) return chrome.tabs.create({url:chrome.runtime.getURL('index.html#import')})
  $('files').click()
}
$('files').onchange=async()=>{
  const files=[...$('files').files]
  $('files').value=''
  if (!files.length) return
  if (files.length>20) return message('每批最多选择 20 个文件。',true)
  const incoming=[]
  let errors=0
  for(const file of files) {
    try {
      if(file.size>1048576) throw new Error()
      const text=await file.text()
      if(/^\uFEFF?# 小红书截图速读\r?\n/.test(text)) incoming.push(...await parseScreens(text))
      else if(/\.jsonl?$/i.test(file.name)) incoming.push(...parseFeed(text))
      else if(/\.(?:md|markdown)$/i.test(file.name)) incoming.push(parseClipper(text))
      else throw new Error()
    } catch { errors++ }
  }
  if(!incoming.length) return message('没有可用的文件。请检查文件格式和大小。',true)
  const retained=merge(rows,incoming)
  const dropped=new Set(incoming.filter(x=>!retained.some(y=>y.id===x.id)).map(x=>x.id)).size
  rows=retained
  hidden=hidden.filter(id=>rows.some(x=>x.id===id))
  await storage.session.set({rows,hidden})
  render()
  if(errors||dropped||rows.length===100) message('本轮 '+rows.length+' 条，上限 100 条。跳过 '+errors+' 个文件，未保留 '+dropped+' 条新笔记。',true)
}
if(!offline && desk) chrome.storage.onChanged.addListener(async(_,area)=>{
  if(area==='session'){
    const state=await storage.session.get(['rows','hidden','latest'])
    latest=state.latest||[]
    rows=state.rows||[]; hidden=state.hidden||[]
  } else if(area==='local'){
    const state=await storage.local.get(['seen','lastResult'])
    prefs.lastResult=state.lastResult
    seen=pruneSeen(state.seen||{})
  }
  render()
})
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(packet(chosen,budget))
    message('已复制 '+chosen.length+' 条。到 ChatGPT 粘贴并检查后发送。')
  } catch { message('复制失败。请导出 .md 后交给 ChatGPT。',true) }
}
$('save').onclick = () => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([packet(chosen,budget)],{type:'text/markdown;charset=utf-8'}))
  link.download = '半刻-'+Date.now()+'.md'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1500)
}
render()
