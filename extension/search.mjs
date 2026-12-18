import {planTopic,curate} from './relevance.mjs'
import {searchPublic} from './public.mjs'
import {searchWiki} from './wiki.mjs'
import {checkCommunity,searchCommunity} from './community.mjs'

const $=id=>document.getElementById(id)
const ext=location.protocol==='chrome-extension:' && !!globalThis.chrome?.runtime?.id
const platforms={
  xhs:['小红书','小红书','#cf2845','图文经验','https://www.xiaohongshu.com/explore'],
  zhihu:['知乎','知','#2365da','问答与文章','https://www.zhihu.com/signin'],
  x:['X','𝕏','#191e1d','公开动态','https://x.com/i/flow/login'],
  github:['GitHub','GH','#343b44','项目与问题'],
  hn:['Hacker News','Y','#cd541a','社区讨论'],
  stackoverflow:['Stack Overflow','SO','#b8561d','开发问答'],
  wiki:['维基百科','W','#525e57','概念与背景']
}
const ids=Object.keys(platforms)
const social=id=>!!platforms[id][4]
const name=id=>platforms[id][0]
const stateName={ok:'已完成',empty:'没有结果',blocked:'访问受限',login:'需要登录',permission:'等待授权',unavailable:'暂不可用',busy:'已有任务在运行',ready:'已登录'}
const isReady=r=>r.status==='ok'||r.status==='empty'
const prefs=ext?await chrome.storage.local.get(['topicSources','topicBudget','topics']):{}
const allowed=list=>ids.filter(id=>Array.isArray(list)&&list.includes(id)&&(ext||!social(id)))
let selected=allowed(prefs.topicSources),pending=[],checking=false
let authCheck,current,active,job='',budget=[15,30,60].includes(prefs.topicBudget)?prefs.topicBudget:30
const localTopics=typeof prefs.topics==='string'?prefs.topics:''
const node=(tag,cls='',text='')=>{
  const el=document.createElement(tag)
  if(cls)el.className=cls
  if(text)el.textContent=text
  return el
}
function link(text,url){
  const a=node('a','',text)
  a.href=url
  a.target='_blank'
  a.rel='noopener noreferrer'
  return a
}
function button(text,fn,cls=''){
  const b=node('button',cls,text)
  b.type='button'
  b.onclick=fn
  return b
}
function badge(id){
  const b=node('span','badge',platforms[id][1])
  b.dataset.id=id
  b.style.setProperty('--color',platforms[id][2])
  b.title=name(id)
  b.setAttribute('aria-hidden','true')
  return b
}
let timer
function notify(msg){
  clearTimeout(timer)
  $('alert').textContent=msg
  $('alert').hidden=!msg
  timer=setTimeout(()=>$('alert').hidden=true,4000)
}
function show(screen){
  for(const id of ['setup','compose','working','result'])$(id).hidden=id!==screen
  $('sample').hidden=!['setup','compose'].includes(screen)
  $('change').hidden=!['compose','result'].includes(screen)
  $('again').hidden=screen!=='result'
  $('alert').hidden=true
  document.title='拾读 · '+({setup:'选择搜索来源',compose:'关联搜索',working:'正在检索',result:'阅读简报'})[screen]
  window.scrollTo(0,0)
}
function help(el,id,r){
  el.textContent=r.message||stateName[r.status]||stateName.unavailable
  if(social(id)&&['login','blocked','unavailable'].includes(r.status))
    el.append(' ',link(r.status==='login'?'前往登录 ↗':'打开官网 ↗',platforms[id][4]))
  if(r.status==='permission'&&!checking)el.append(' ',button('调整来源',setup,'link'))
}
function updateChecks(){
  for(const el of document.querySelectorAll('.choice')){
    const b=el.firstChild,yes=pending.includes(b.dataset.id)
    el.classList.toggle('picked',yes)
    b.setAttribute('aria-pressed',String(yes))
    b.disabled=checking||(!ext&&social(b.dataset.id))
    if(!yes)el.lastChild.hidden=true
  }
  $('connection').textContent=checking?'正在确认平台状态，请勿关闭页面':'已选 '+pending.length+' 个来源'
  $('connect').disabled=checking||!pending.length
  $('connect').textContent=checking?'正在检查…':'继续 →'
  $('back').disabled=$('sample').disabled=checking
}
function setup(){
  if(checking||active)return
  pending=selected.length?[...selected]:['github','hn','wiki']
  $('back').hidden=!selected.length
  $('platforms').replaceChildren()
  for(const community of [true,false]){
    const title=node('h2','sourceName',community?'社交平台':'公开资料')
    title.append(node('span','',community?(ext?'在 Chrome 登录后使用':'需要 Chrome 扩展'):'无需登录'))
    const group=node('div',community?'group':'group open')
    for(const id of ids.filter(k=>social(k)===community)){
      const item=node('div','choice'),label=node('b','',name(id))
      label.append(node('small','',platforms[id][3]))
      const btn=button('',()=>{
        pending=pending.includes(id)?pending.filter(k=>k!==id):[...pending,id]
        updateChecks()
      })
      btn.dataset.id=id
      btn.append(badge(id),label,node('span','check'))
      const note=node('div','signin')
      note.id='status-'+id
      note.hidden=true
      item.append(btn,note)
      group.append(item)
    }
    $('platforms').append(title,group)
  }
  if(!ext){
    document.querySelector('#setup .subtitle').textContent='输入一个话题，读几条精选，带走一条行动建议。'
    $('privacy').replaceChildren('网页版只搜索所选公开来源。搜索社交平台，请安装 ',link('拾读 Chrome 扩展 ↗','https://github.com/qiushuiwyh/rednote-brief#readme'))
    $('privacy').lastChild.className='link'
  }
  updateChecks()
  show('setup')
}
$('connect').onclick=async()=>{
  if(checking||!pending.length)return
  checking=true
  authCheck=new AbortController()
  updateChecks()
  const sites=pending.filter(social)
  try{
    const origins=sites.filter(id=>id!=='xhs').map(id=>new URL(platforms[id][4]).origin+'/*')
    if(origins.length){
      try{await chrome.permissions.request({origins})}catch{/* Check each grant independently below. */}
    }
    const readiness=await Promise.all(sites.map(async id=>{
      const el=$('status-'+id)
      el.hidden=false
      el.textContent='正在确认登录…'
      let r
      try{r=await checkCommunity(id,{signal:AbortSignal.any([authCheck.signal,AbortSignal.timeout(15000)])})}
      catch{r={status:'unavailable'}}
      help(el,id,r)
      return r.status==='ready'
    }))
    if(readiness.includes(false)){
      checking=false
      updateChecks()
      $('connect').textContent='重新检查'
      $('connection').textContent='请先登录或取消选择未就绪的平台'
      return
    }
    if(ext)await chrome.storage.local.set({topicSources:pending})
    selected=allowed(pending)
    checking=false
    updateChecks()
    compose()
  }catch{
    checking=false
    updateChecks()
    notify('未能保存来源，请重试。')
  }
}
function queryFor(id,p){
  return ['xhs','zhihu','wiki','x'].includes(id)?p.localQuery:p.englishQuery
}
function terms(){
  const p=planTopic($('topic').value)
  if($('english').value.trim())p.englishQuery=planTopic($('english').value).localQuery
  return p
}
function preview(){
  const p=terms()
  $('preview').replaceChildren()
  const byWord=new Map()
  for(const id of selected){
    const q=queryFor(id,p)
    byWord.set(q,[...(byWord.get(q)||[]),name(id)])
  }
  for(const [word,sites] of byWord)
    $('preview').append(node('p','',sites.join('、')+'　→　'+(word||'请填写公开话题')))
  const hasEnglish=selected.some(id=>!social(id)&&id!=='wiki')
  $('english').hidden=document.querySelector('[for=english]').hidden=!hasEnglish
  $('termsTitle').textContent=hasEnglish&&p.englishQuery&&p.localQuery!==p.englishQuery?
    '英文检索词 · '+p.englishQuery+'　修改':'查看将发送的检索词'
}
function setTopic(text){
  $('topic').value=text
  $('english').value=''
  if(selected.length)compose()
  else setup()
}
function compose(){
  if(!selected.length)return setup()
  if(!ext)document.querySelector('#compose .fine').textContent='只把检索词发给所选平台。「我更关心」仅在本页参与排序，关页后清除。'
  $('selected').replaceChildren(...selected.map(badge),selected.length+' 个来源 ›')
  $('selected').title=selected.map(name).join('、')
  $('selected').setAttribute('aria-label','调整来源 '+$('selected').title)
  $('hints').replaceChildren(...['大模型推理加速','注意力管理','咖啡','论文复现'].map(t=>button(t,()=>setTopic(t))))
  preview()
  show('compose')
  $('topic').focus()
}
$('change').onclick=$('selected').onclick=setup
$('back').onclick=compose
$('again').onclick=()=>{compose();$('topic').select()}
$('topic').oninput=()=>{$('english').value='';preview()}
$('english').oninput=preview
$('cancel').onclick=()=>active?.abort()
addEventListener('pagehide',()=>{active?.abort();authCheck?.abort()})

async function collect(id,query,controller,progress){
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(social(id)?48000:16000)])
  const options={signal,onProgress:progress}
  const get=()=>social(id)?searchCommunity(id,query,options):
    id==='wiki'?searchWiki(query,options):searchPublic(id,query,options)
  try{
    const key=id==='xhs'?'shidu-batch':'shidu-topic-'+id
    const data=social(id)?await navigator.locks.request(key,{ifAvailable:true},lock=>
      lock?get():{status:'busy',items:[]}):await get()
    return {id,status:data.status,message:data.message,items:data.items||[]}
  }catch{return {id,status:'unavailable',items:[]}}
}
async function start(){
  if(active||checking)return
  const p=terms()
  if(!p.localQuery||!selected.length||selected.some(id=>!queryFor(id,p))){
    const problem='请填写简短的公开话题，去掉链接、邮箱或密钥。'
    if(job)await finishJob(null,problem)
    compose()
    notify(problem)
    return
  }
  const controller=active=new AbortController()
  const focus=$('focus').value.trim()
  $('progressTitle').textContent=p.localQuery
  $('jobs').replaceChildren()
  show('working')
  try{
    const sources=await Promise.all(selected.map(async id=>{
      const li=node('li'),status=node('span','','检索中…')
      li.append(badge(id),name(id),status)
      $('jobs').append(li)
      const r=await collect(id,queryFor(id,p),controller,s=>status.textContent=s)
      status.textContent=r.status==='ok'?'读到 '+r.items.length+' 条':stateName[r.status]||stateName.unavailable
      return r
    }))
    if(controller.signal.aborted){
      if(job)await finishJob(null,'已取消')
      compose()
      return
    }
    const curated=curate(sources.flatMap(s=>s.items),{topic:p.localQuery,focus,interests:localTopics})
    render({topic:p.localQuery,related:p.related,sources,...curated})
    if(job)await finishJob(current)
  }catch{
    if(job)await finishJob(null,'搜索未完成')
    compose()
    notify('整理时出错，请调整话题重试。')
  }finally{active=null}
}
$('ask').onsubmit=e=>{e.preventDefault();start()}

function illustration(){
  const svg=$('art')
  const add=(type,attrs)=>{
    const el=document.createElementNS('http://www.w3.org/2000/svg',type)
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v)
    svg.append(el)
  }
  for(let i=0;i<=32;i++){
    const d='M-18 '+(220-4*i)+' C100 '+(222-8*i)+' 123 '+(-60+7*i)+' 209 91 S350 '+(206-i*10)+' 400 '+(92-i*4)
    add('path',{d,stroke:'#b9e7bb',fill:'none','stroke-width':.8,opacity:.22+i*.008})
  }
  for(const radius of [16,35,68,103])add('circle',{cx:209,cy:91,r:radius,fill:'none',stroke:'#d8ecc1',opacity:.23,'stroke-dasharray':radius>50?'3 6':'0'})
  add('circle',{cx:209,cy:91,r:6,fill:'#e2f5a5'})
}
const number=n=>String(n).padStart(2,'0')
const authorURL=p=>/^https:\/\/stackoverflow\.com\/users\/\d+$/.test(p.authorURL||'')?p.authorURL:''
const licenseURL=p=>/^CC BY-SA (2\.5|3\.0|4\.0)$/.test(p.license||'')?'https://creativecommons.org/licenses/by-sa/'+p.license.slice(-3)+'/':''
function article(p,i){
  const el=node('article')
  el.id='note-'+i
  el.tabIndex=-1
  const lead=node('div','lead')
  lead.append(badge(p.platform),node('b','',name(p.platform)),node('span','',Array.from(new Set([p.kind,p.source].filter(Boolean))).join(' · ')),node('span','num',number(i)))
  const title=node('h3')
  title.append(p.url==='#'?p.title:link(p.title,p.url))
  const value=node('p','value')
  value.append(node('b','','为什么值得看'),p.value)
  el.append(lead,title,node('p','excerpt',p.summary),value)
  const by=node('div','by')
  if(p.author)by.append(authorURL(p)?link(p.author,authorURL(p)):p.author,' · ')
  if(licenseURL(p))by.append(link(p.license,licenseURL(p)),' · ')
  if(/^\d{4}-\d\d-\d\d/.test(p.date))by.append(p.date.slice(0,10),' · ')
  by.append(p.why,' · 约 '+p.seconds+' 秒')
  el.append(by)
  return el
}
let expanded=false
function showPicks(){
  const {picks}=current
  const max={15:1,30:2,60:3}[budget]
  let sum=0,n=0
  for(const p of picks){
    if(!expanded&&n&&(n===max||sum+p.seconds>budget))break
    sum+=p.seconds
    n++
  }
  $('notes').replaceChildren(...picks.slice(0,n).map((p,i)=>article(p,i+1)))
  if(!n)$('notes').append(node('p','empty','本次没有可推荐的内容。可以换一个更具体的关键词，或调整搜索来源。'))
  $('howmany').textContent=n?n+' / '+picks.length+' · '+sum+' 秒':''
  $('budget').hidden=!n
  $('more').hidden=expanded?picks.length<2:n===picks.length
  $('more').textContent=expanded?'恢复限时阅读':'再看 '+(picks.length-n)+' 条 ↓'
  for(const b of $('budget').children)b.setAttribute('aria-pressed',String(!expanded&&Number(b.dataset.time)===budget))
}
for(const b of $('budget').children)b.onclick=()=>{
  budget=Number(b.dataset.time)
  expanded=false
  showPicks()
  if(ext&&!current.demo)chrome.storage.local.set({topicBudget:budget})
}
$('more').onclick=()=>{expanded=!expanded;showPicks();if(!expanded)$('budget').scrollIntoView({block:'center'})}
function render(data){
  current=data
  expanded=false
  const {sources,picks,advice,counts,related,topic,demo}=data
  const total=sources.reduce((n,s)=>n+s.items.length,0)
  const done=sources.filter(isReady).length
  $('reportLabel').textContent=demo?'示例简报　 /　 虚构内容，未联网':'阅读简报　 /　 '+new Date().toLocaleDateString('zh-CN',{month:'short',day:'numeric'})
  $('reportTitle').textContent=topic
  $('stats').textContent=(demo?'模拟 '+done+' 个来源':done+' / '+sources.length+' 个来源已响应')+'　·　读到 '+total+' 条　·　精选 '+picks.length+' 条'
  $('recLabel').textContent=picks.length?'最值得做的一件事':'暂不建议据此行动'
  $('advice').textContent=advice.text||(done===0?'所选来源都未能完成搜索，请检查登录或网络状态。':total?'读到的内容缺少足够相关的正文，先看看其他来源。':'这次没有找到相关条目，试试更短的关键词。')
  $('refs').replaceChildren(...advice.refs.map(n=>button('依据 '+number(n)+'　'+name(picks[n-1].platform)+' ↓',()=>{
    if(!$('note-'+n)){expanded=true;showPicks()}
    $('note-'+n).focus({preventScroll:true})
    $('note-'+n).scrollIntoView({block:'center'})
  })))
  $('coverage').replaceChildren()
  for(const s of sources){
    const line=node('div','src')
    line.append(badge(s.id),name(s.id))
    $('coverage').append(line)
    if(!isReady(s)){
      const problem=node('div','problem')
      help(problem,s.id,s)
      $('coverage').append(problem)
      continue
    }
    const n=picks.filter(p=>p.platform===s.id).length
    const count=node('span','total')
    count.append(node('strong','',String(n)),' / '+s.items.length)
    line.append(count)
    const bar=node('div','bar'),fill=node('span')
    fill.style.width=(s.items.length?n/s.items.length*100:0)+'%'
    bar.append(fill)
    $('coverage').append(bar)
    if(s.message)$('coverage').append(node('p','fine',s.message))
  }
  const excluded=counts.duplicates+counts.insufficient+counts.offTopic
  $('explain').textContent=[counts.duplicates?'合并 '+counts.duplicates+' 条重复内容':'',counts.insufficient?'跳过 '+counts.insufficient+' 条材料不足或受限的内容':'',counts.offTopic?'过滤 '+counts.offTopic+' 条偏题内容':'',total-excluded>picks.length?'其余 '+(total-excluded-picks.length)+' 条未入前五':''].filter(Boolean).join('，')
  $('related').hidden=!related.length
  $('related').replaceChildren(node('h2','','接着探索'),...related.map(t=>button(t+' ↗',()=>setTopic(t),'chip')))
  $('copy').disabled=$('download').disabled=!picks.length
  showPicks()
  show('result')
  $('reportTitle').focus({preventScroll:true})
}
function asText(){
  const {demo,topic,picks,advice}=current
  const lines=[(demo?'【虚构示例】':'')+'拾读 · '+topic,'','建议　'+advice.text+'（依据 '+advice.refs.map(number).join('、')+'）']
  for(const [i,p] of picks.entries()){
    lines.push('',number(i+1)+'　'+name(p.platform)+' · '+p.title,p.source+'　'+p.summary,'用途　'+p.value)
    if(!demo)lines.push([p.author,authorURL(p),p.url,p.license,licenseURL(p)].filter(Boolean).join('　'))
  }
  return lines.concat('',$('method').textContent).join('\n')
}
$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(asText());notify('已复制全部 '+current.picks.length+' 条精选和建议')}
  catch{notify('无法写入剪贴板，可以点「导出」保存简报。')}
}
$('download').onclick=()=>{
  const a=node('a')
  a.href=URL.createObjectURL(new Blob([asText()],{type:'text/plain;charset=utf-8'}))
  a.download='拾读-关联简报.txt'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function sample(){
  const topic='注意力管理'
  const examples=[
    ['zhihu','如何减少工作时被消息打断的次数？','注意力管理实验里，我先关闭群聊通知，只保留紧急联系人的提醒，然后记录每个时段被打断的次数。','回答'],
    ['x','睡前少刷一会儿，我做了一个小改动','为了减少睡前分心，我把阅读清单限制在三篇，第二天只记下真正用过的一条信息。','动态'],
    ['xhs','把零碎的阅读时间留给重要的事','我在通勤时做信息筛选，先按问题保存材料，把需要核对的内容留给完整的专注时段。','笔记'],
    ['x','每天的专注练习','','动态'],
    ['zhihu','注意力管理实验','注意力管理实验里，我先关闭群聊通知，只保留紧急联系人的提醒，然后记录每个时段被打断的次数。','回答']
  ]
  const items=examples.map(([platform,title,body,kind],i)=>({id:String(i),platform,title,kind,body,demo:true,coverage:body?'body':'title'}))
  const sources=['zhihu','x','xhs'].map(id=>({id,status:'ok',items:items.filter(p=>p.platform===id)}))
  render({demo:true,topic,related:planTopic(topic).related,sources,...curate(items,{topic})})
}
$('sample').onclick=sample
const native=(type,payload={})=>chrome.runtime.sendNativeMessage('org.rednotebrief.local',{type,job,...payload})
async function finishJob(data,error){
  const keys=['id','platform','title','url','summary','source','kind','why','value','author','license','authorURL','coverage']
  const result={topic:data?.topic||$('topic').value,picks:data?.picks.map(p=>Object.fromEntries(keys.map(k=>[k,String(p[k]??'')])))||[],
    advice:data?.advice||{text:'',refs:[]},sources:data?.sources.map(s=>({id:s.id,status:s.status,count:s.items.length}))||[]}
  if(error)result.error=error
  try{
    const reply=await native('topic-finish',{result})
    if(!reply?.ok)throw Error()
  }catch{notify('简报未能交回本机助手。')}
  finally{job=''}
}
async function runJob(token){
  job=token
  history.replaceState(null,'',location.pathname)
  let data
  try{data=await native('topic-load')}catch{}
  if(!data?.ok){
    job=''
    compose()
    notify('没有找到有效的本机搜索任务。')
    return
  }
  $('topic').value=data.topic
  $('focus').value=data.focus||''
  if(data.platforms?.length)selected=allowed(data.platforms)
  if(!selected.length){
    await finishJob(null,'请在拾读中选择来源，或显式指定搜索平台。')
    setup()
    return
  }
  return start()
}
illustration()
const token=location.hash.match(/^#job=([a-f0-9]{24})$/)?.[1]
if(token&&ext)await runJob(token)
else if(location.hash==='#demo')sample()
else compose()
