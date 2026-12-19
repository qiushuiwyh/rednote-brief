import {understand,readingPrompt,localInsight} from './intent.mjs'
import {agentStatus,agentCall,agentReason,readPacket,enrichedTerms,platformTerm,attachReading} from './partner.mjs'
import {planTopic,curate} from './relevance.mjs'
import {searchPublic} from './public.mjs'
import {sourceDate,publication,publicationNode} from './publication.mjs'
import {parseGoogleResults,safeGoogleURL} from './google.mjs'
import {searchWiki} from './wiki.mjs'
import {checkCommunity,searchCommunity} from './community.mjs'

const $=id=>document.getElementById(id)
const ext=location.protocol==='chrome-extension:' && !!globalThis.chrome?.runtime?.id
const platforms={
  xhs:['小红书','小红书','#cf2845','图文经验','https://www.xiaohongshu.com/explore'],
  zhihu:['知乎','知','#475950','问答与文章','https://www.zhihu.com/signin'],
  x:['X','𝕏','#191e1d','公开动态','https://x.com/i/flow/login'],
  github:['GitHub','GH','#343b44','项目与问题'],
  hn:['Hacker News','Y','#cd541a','社区讨论'],
  stackoverflow:['Stack Overflow','SO','#b8561d','开发问答'],
  wiki:['维基百科','W','#525e57','概念与背景'],
  google:['Google','G','#615346','网页 · 选取结果']
}
const ids=Object.keys(platforms)
const social=id=>!!platforms[id][4]
const name=id=>platforms[id][0]
const stateName={ok:'已完成',empty:'没有结果',blocked:'访问受限',login:'需要登录',permission:'等待授权',unavailable:'暂不可用',busy:'已有任务在运行',ready:'已登录'}
const isReady=r=>r.status==='ok'||r.status==='empty'
const prefs=ext?await chrome.storage.local.get(['topicSources','topicBudget','topics','topicAgent','topicEffort']):{}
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
const githubMark=()=>$('gitIcon').content.cloneNode(true)
$('repo').append(githubMark())
function badge(id){
  const b=node('span','badge',platforms[id][1])
  if(id==='github')b.replaceChildren(githubMark())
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
  for(const id of ['compose','working','result'])$(id).hidden=id!==screen
  for(const id of ['sample','about','repo'])$(id).hidden=screen!=='compose'
  $('change').hidden=screen!=='result'
  $('again').hidden=screen!=='result'
  $('alert').hidden=true
  document.title='问一圈 · '+({compose:'把注意力留给值得读的内容',working:'正在检索',result:'阅读简报'})[screen]
  window.scrollTo(0,0)
}
function help(el,id,r){
  el.textContent=r.message||stateName[r.status]||stateName.unavailable
  if(social(id)&&['login','blocked','unavailable'].includes(r.status))
    el.append(' ',link(r.status==='login'?'前往登录 ↗':'打开官网 ↗',platforms[id][4]))
  if(r.status==='permission'&&!checking)el.append(' ',button('调整来源',()=>compose(true),'link'))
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
  $('connect').textContent=checking?'检查中…':'确认来源'
  $('back').disabled=$('selected').disabled=$('sample').disabled=checking
  $('submit').disabled=checking||!pending.length
  preview()
}
function setup(draft){
  $('setup').hidden=false
  pending=draft??[...selected]
  $('platforms').replaceChildren()
  for(const community of [false,true]){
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
    $('privacy').replaceChildren('还想搜小红书、知乎或 X？',link('安装 Chrome 扩展 ↗','https://github.com/qiushuiwyh/rednote-brief#readme'))
    $('privacy').lastChild.className='link'
  }
  updateChecks()
}
async function confirmSources(searchNow=false){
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
      $('connection').textContent='请先登录或取消勾选'
      $('setup').scrollIntoView({block:'nearest'})
      return
    }
    if(ext)await chrome.storage.local.set({topicSources:pending})
    selected=allowed(pending)
    prefs.topicSources=selected
    checking=false
    updateChecks()
    $('setup').hidden=true
    preview()
    if(searchNow)return start()
    $('topic').focus()
  }catch{
    checking=false
    updateChecks()
    notify('未能保存来源，请重试。')
  }
}
$('connect').onclick=()=>confirmSources()
let jobSettings=null
const reasonText=code=>agentReason(code)+'，保留普通搜索结果。'
function assistantMode(){
  if(jobSettings)return jobSettings
  return {enabled:ext&&$('deep').checked,share:$('share').checked,effort:chosenEffort}
}
function terms(){
  const topic=planTopic($('topic').value).localQuery
  const basic=understand(topic)
  const base=planTopic(basic.subject||topic)
  const manual=$('english').hidden?'':$('english').value.trim()
  const validManual=planTopic(manual).localQuery
  const p=enrichedTerms(base,null,validManual)
  return {topic,basic,base,manual:validManual,invalid:!!manual&&!validManual,p}
}
function describeQueries(root,entries){
  const byWord=new Map()
  root.replaceChildren()
  for(const {id,query} of entries)
    byWord.set(query,[...(byWord.get(query)||[]),name(id)])
  for(const [word,sites] of byWord)root.append(node('p','',sites.join('、')+'　→　'+(word||'请填写公开话题')))
}

// A foreground, user-initiated search. Keep the return address in the
// originating tab only. Never send a saved focus or an agent-generated term.
let googleRows=[],googleTab,googleTopic=''
function showGoogle(rows,message=''){
  googleRows=rows
  $('googleClear').hidden=!rows.length
  $('googlePaste').value=''
  $('googleStatus').textContent=message||(rows.length?'已选 '+rows.length+' 条网页摘要。确认后点搜索，一起筛选。':'')
  $('googleList').replaceChildren(...rows.map(row=>{
    const li=node('li')
    const remove=button('移除',()=>showGoogle(googleRows.filter(r=>r!==row)),'link')
    remove.setAttribute('aria-label','移除 '+row.title)
    li.append(link(row.title,row.url),remove,node('small','',row.author+' · '+publication(row).text))
    return li
  }))
}
function updateGoogle(enabled,topic){
  $('googlePanel').hidden=!enabled||!$('setup').hidden
  if(topic!==googleTopic||(!enabled&&$('setup').hidden)){
    googleTab=undefined
    googleTopic=topic
    showGoogle([])
  }
  $('googleOpen').disabled=!topic
  $('googleTip').textContent=ext?'在 Google 结果页点扩展，选择「带回 Google 结果」，也可直接粘贴。':'从 Google 复制含标题、链接和摘要的结果，粘贴到下方。'
}
function acceptGoogle(rows){
  if(!terms().topic){showGoogle([],'请先填写要查的话题。');return}
  if(!rows.length){
    $('googleStatus').textContent='没找到包含标题、公开链接和摘要的结果。请重新选取。'
    return
  }
  const merged=new Map(googleRows.map(row=>[row.url,row]))
  for(const row of rows)merged.set(row.url,row)
  showGoogle([...merged.values()].slice(0,10).map((row,i)=>({...row,id:'google-'+(i+1)})),
    merged.size>10?'已保留前 10 条，可移除不需要的内容。':'')
}
$('googleClear').onclick=()=>{googleTab=undefined;showGoogle([])}
$('googlePaste').onpaste=event=>{
  event.preventDefault()
  const data=event.clipboardData
  if(data)acceptGoogle(parseGoogleResults(data.getData('text/plain'),data.getData('text/html')))
}
$('googleOpen').onclick=async()=>{
  const {topic}=terms()
  if(!topic||!selected.includes('google'))return
  const url='https://www.google.com/search?q='+encodeURIComponent(topic)
  if(!ext){window.open(url,'_blank','noopener,noreferrer');return}
  try{
    const tab=await chrome.tabs.create({url})
    if(topic===googleTopic)googleTab=tab.id
  }catch{notify('未能打开 Google。也可以直接粘贴结果。')}
}
if(ext)chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(sender.url!==chrome.runtime.getURL('launcher.html')||msg?.type!=='google-selection'||
    !Number.isInteger(googleTab)||googleTab!==msg.tabId||googleTopic!==msg.query||
    $('googlePanel').hidden||$('compose').hidden||active||job||!Array.isArray(msg.entries))return
  const rows=parseGoogleResults('','',msg.entries)
  acceptGoogle(rows)
  chrome.tabs.getCurrent().then(tab=>reply({ok:!!rows.length,count:rows.length,tabId:tab?.id})).catch(()=>reply({ok:false}))
  return true
})
function preview(){
  const open=!$('setup').hidden
  const sources=open?pending:selected
  const chooser=$('selected')
  chooser.setAttribute('aria-expanded',String(open))
  chooser.replaceChildren(...sources.slice(0,3).map(badge),node('span','totalSites',sources.length+' 个来源'),node('span','chevron'))
  chooser.title=open?'收起来源并确认选择':'调整搜索来源'
  chooser.setAttribute('aria-label',chooser.title+' '+sources.map(name).join('、'))
  $('hints').hidden=open
  const hasEnglish=sources.some(id=>['github','hn','stackoverflow'].includes(id))
  $('english').hidden=document.querySelector('[for=english]').hidden=!hasEnglish
  const {p,manual,topic}=terms()
  updateGoogle(sources.includes('google'),topic)
  const deep=assistantMode().enabled
  $('deepInfo').hidden=!deep
  $('effortToggle').disabled=!deep||levels.length<2||checking
  $('foot').textContent=deep?'Codex · '+(efforts[assistantMode().effort]?.[0]||'低')+'强度':'本地整理'
  if(ext)$('disclosure').textContent=deep?'所选平台只收到检索词。已保存的兴趣词留在本机。':'检索词只发给所选平台。关注条件与兴趣词留在本机。'
  $('submit').querySelector('span').textContent=deep?'搜索并解读':'搜索'
  $('submit').setAttribute('aria-label',deep?'搜索并解读':'开始搜索')
  $('customize').classList.toggle('active',!!($('focus').value.trim()||manual))
  describeQueries($('preview'),sources.map(id=>({id,query:id==='google'?topic:platformTerm(id,p)})))
  if(deep)$('preview').append(node('p','','上面是基础词。Codex 会按话题调整，手填的英文词优先。'))
  $('termsTitle').textContent=deep?'基础检索词与手动调整':hasEnglish&&p.english&&p.local!==p.english?
    '英文检索词 · '+p.english+'　修改':'查看将发送的检索词'
  if(manual)$('termsTitle').textContent='手动英文检索词 · '+manual
}
// The installed agent advertises which reasoning levels are available.
// Browser-only searches never contact a local agent.
const efforts={
  low:['低','快速了解概念'],
  medium:['中','归纳几篇材料'],
  high:['高','比较方案，制定计划'],
  xhigh:['超高','交叉核对不同观点'],
  max:['最高','分析复杂取舍']
}
let levels=[],chosenEffort='low'
function meter(el,value){
  const n=Object.keys(efforts).indexOf(value)+1
  el.replaceChildren(...Array.from({length:5},(_,i)=>node('i',i<n?'lit':'')))
}
function selectEffort(value,remember=false){
  chosenEffort=value
  $('effortValue').textContent=efforts[value][0]
  $('effortToggle').setAttribute('aria-label','推理强度，当前为'+efforts[value][0])
  meter($('effortToggle').querySelector('.meter'),value)
  for(const input of $('effortOptions').querySelectorAll('input'))input.checked=input.value===value
  if(remember&&ext)chrome.storage.local.set({topicEffort:value}).catch(()=>notify('仅本次使用这个强度。'))
  if(!$('compose').hidden)preview()
}
function effortPanel(open){
  $('effortList').hidden=!open
  $('effortToggle').setAttribute('aria-expanded',String(open))
  if(open){
    const list=$('effortList')
    const room=innerHeight-$('effortToggle').getBoundingClientRect().bottom-16
    // Keep the question visible on short screens. Scroll the menu if needed.
    list.classList.toggle('above',room<180&&$('effortToggle').getBoundingClientRect().top>list.offsetHeight+16)
    list.querySelector(':checked')?.focus({preventScroll:true})
    list.scrollIntoView({block:'nearest'})
  }
}
$('effortToggle').onclick=()=>effortPanel($('effortList').hidden)
$('effortBox').onkeydown=e=>{
  if($('effortList').hidden)return
  if(e.key==='Escape'||e.key==='Enter'){
    e.preventDefault()
    effortPanel(false)
    $('effortToggle').focus()
  }
}
for(const event of ['pointerdown','focusin'])document.addEventListener(event,e=>{
  if(!$('effortList').hidden&&!$('effortBox').contains(e.target))effortPanel(false)
})
$('agentControls').hidden=!ext
const capabilities=ext?agentStatus():Promise.resolve({levels:[],code:'web'})
if(ext){
  $('deep').checked=prefs.topicAgent===true
  capabilities.then(info=>{
    levels=info.levels
    if(info.code!=='ready'||info.legacy||!levels.length){
      $('connectionHint').hidden=false
      const issue=info.code==='ready'?'更新本机助手后可选推理强度':agentReason(info.code)
      $('connectionHint').replaceChildren(issue+' ',link('配置 ↗','https://github.com/qiushuiwyh/rednote-brief#codex'))
    }
    for(const value of levels){
      const label=node('label'),mark=node('span','meter'),radio=node('input'),desc=node('span')
      radio.type='radio'
      radio.name='reasoning'
      radio.value=value
      radio.onchange=()=>selectEffort(value,true)
      radio.onclick=e=>{
        if(e.detail>0)requestAnimationFrame(()=>{effortPanel(false);$('effortToggle').focus()})
      }
      meter(mark,value)
      mark.setAttribute('aria-hidden','true')
      desc.append(node('b','',efforts[value][0]),node('small','',efforts[value][1]))
      label.append(mark,desc,radio)
      $('effortOptions').append(label)
    }
    selectEffort(levels.includes(prefs.topicEffort)?prefs.topicEffort:levels[0]||'low')
  })
}
$('deep').onchange=()=>{
  effortPanel(false)
  if(!$('deep').checked)$('share').checked=false
  if(ext)chrome.storage.local.set({topicAgent:$('deep').checked}).catch(()=>notify('未能记住设置，本次仍可使用。'))
  preview()
}
function setTopic(text){
  $('topic').value=text
  $('english').value=''
  if($('compose').hidden)compose(false,takeDraft())
  else preview()
  $('topic').focus()
}
function compose(open=false,draft=null){
  if(!selected.length)selected=['github','hn','wiki']
  if(!ext)$('disclosure').replaceChildren('只向已选平台发送检索词。',link('接入 Codex 深读 ↗','https://github.com/qiushuiwyh/rednote-brief#codex'))
  const examples=[['KV Cache','KV Cache 是什么？'],['注意力管理','如何做好注意力管理？'],['推理框架对比','开源推理框架对比']]
  const icons=$('hintIcons').content.children
  $('hints').replaceChildren(...examples.map(([short,t],i)=>{
    const b=button('',()=>setTopic(t))
    b.append(icons[i].cloneNode(true),node('span','wideHint',t),node('span','shortHint',short))
    b.title=t
    return b
  }))
  show('compose')
  $('setup').hidden=true
  $('submit').disabled=false
  if(open||draft)setup(draft)
  else preview()
}
function takeDraft(){
  const draft=current?.draft
  if(current)delete current.draft
  if(location.hash==='#demo')history.replaceState(null,'',location.pathname+location.search)
  return draft
}
$('change').onclick=()=>{compose(true,takeDraft());$('setup').scrollIntoView({block:'nearest'})}
$('selected').onclick=()=>{
  if(checking)return
  if($('setup').hidden){
    setup()
    $('setup').scrollIntoView({block:'nearest'})
  }else if(pending.length)confirmSources()
  else notify('请至少选择一个来源。')
}
$('back').onclick=()=>{
  $('setup').hidden=true
  $('submit').disabled=false
  preview()
  $('selected').focus()
}
$('customize').onclick=()=>{
  const preferences=$('preferences')
  preferences.hidden=!preferences.hidden
  $('customize').setAttribute('aria-expanded',String(!preferences.hidden))
  if(!preferences.hidden)$('focus').focus()
}
$('compose').addEventListener('keydown',e=>{
  if(e.key!=='Escape'||e.defaultPrevented||checking)return
  if(!$('setup').hidden)$('back').click()
  else if(!$('preferences').hidden){
    $('customize').click()
    $('customize').focus()
  }
})
$('again').onclick=()=>{$('googleClear').click();$('share').checked=false;compose(false,takeDraft());$('topic').select()}
$('about').onclick=$('footAbout').onclick=()=>{
  if(location.hash!=='#demo')history.replaceState(null,'','#about')
  $('story').showModal()
}
$('story').onclose=()=>{
  if(location.hash==='#about')history.replaceState(null,'',location.pathname+location.search)
}
$('storyDone').onclick=$('closeStory').onclick=()=>$('story').close()
$('topic').oninput=()=>{$('english').value='';preview()}
$('english').oninput=$('focus').oninput=preview
$('cancel').onclick=()=>active?.abort()
addEventListener('pagehide',()=>{active?.abort();authCheck?.abort()})

async function collect(id,query,controller,progress){
  if(id==='google')return {id,status:'ok',items:googleRows,message:'仅使用你选取的网页摘要。'}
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
  const {topic,basic,base,manual,invalid}=terms()
  if(!topic||!base.localQuery||!selected.length||invalid){
    const problem='请填写简短的公开话题，去掉链接、邮箱或密钥。'
    if(job)await finishJob(null,problem)
    compose()
    notify(problem)
    return
  }
  if(selected.includes('google')&&!googleRows.length){
    $('googleStatus').textContent='请先带回或粘贴 Google 结果，或在来源里取消勾选。'
    $('googleOpen').focus()
    return
  }
  const controller=active=new AbortController()
  const connected=assistantMode().enabled?await capabilities:null
  const mode=assistantMode()
  const focus=$('focus').value.trim()
  const {signal}=controller
  const phase=$('phase')
  $('progressTitle').textContent=topic
  $('jobs').replaceChildren()
  show('working')
  let report
  try{
    let plan=null,planError=''
    if(mode.enabled){
      phase.textContent='01　/　Codex 正在拆解问题 · '+(efforts[mode.effort]?.[0]||'默认')+'强度'
      $('jobs').append(node('li','','匹配检索词，区分概念、行动和比较问题'))
      const call=connected?.code==='ready'&&!connected.levels.includes(mode.effort)?
        {ok:false,code:'effort'}:await agentCall('plan',{topic},signal,mode.effort)
      if(signal.aborted)throw Error('cancelled')
      if(call.ok&&['zh','en','project'].every(k=>planTopic(call.data[k]).localQuery)){
        plan=call.data
      }else planError=call.code||'invalid'
    }
    phase.textContent=plan?'02　/　按平台检索':planError?agentReason(planError)+' · 使用基础词检索':'正在检索'
    $('jobs').replaceChildren()
    const words=enrichedTerms(base,plan,manual)
    const sources=await Promise.all(selected.map(async id=>{
      const query=id==='google'?topic:platformTerm(id,words)
      const li=node('li'),status=node('span','','检索中…')
      const label=node('div','jobName',name(id))
      label.append(node('small','',query))
      li.append(badge(id),label,status)
      $('jobs').append(li)
      const r=await collect(id,query,controller,s=>status.textContent=s)
      status.textContent=r.status==='ok'?'读到 '+r.items.length+' 条':stateName[r.status]||stateName.unavailable
      return {...r,query}
    }))
    if(signal.aborted)throw Error('cancelled')
    const aliases=plan||manual?[...new Set(sources.map(s=>s.query))]:[]
    const intent=plan?.intent||basic.intent
    const curated=curate(sources.flatMap(s=>s.items),{topic:base.localQuery,focus,interests:localTopics,aliases,intent})
    const canRead=mode.enabled&&(!planError||planError==='invalid')
    report={topic,focus,related:words.related,intent,plan,planError,sources,...curated,
      pending:canRead,effort:mode.effort,requested:mode.enabled,shared:mode.enabled&&mode.share,issue:canRead?'':planError}
    render(report)
    if(canRead){
      // Let the reader see the selections while Codex is working on them.
      const packet=readPacket(report,mode.share)
      const result=await agentCall('read',packet,signal,mode.effort)
      report.pending=false
      if(signal.aborted)report.issue='cancelled'
      else if(!result.ok||!attachReading(report,result.data))report.issue=result.code||'invalid'
      else report.picks.forEach((p,i)=>{p.readExcerpt=packet.picks[i].excerpt})
      showAnswer(report)
      showPicks()
    }
    if(job)await finishJob(report)
  }catch{
    if(job)await finishJob(null,signal.aborted?'已取消':'搜索未完成')
    if(report){
      report.pending=false
      report.issue='unavailable'
      showAnswer(report)
    }else{
      compose()
      if(!signal.aborted)notify('整理时出错，请调整话题重试。')
    }
  }finally{
    active=null
    $('share').checked=false
    $('change').disabled=$('again').disabled=false
  }
}
$('stopReading').onclick=()=>active?.abort()
$('ask').onsubmit=e=>{
  e.preventDefault()
  if(checking||active)return
  if(!$('setup').hidden)confirmSources(true)
  else if(ext&&!allowed(prefs.topicSources).length){
    // Persist the initial public choices only when first used.
    pending=[...selected]
    confirmSources(true)
  }else start()
}

const number=n=>String(n).padStart(2,'0')
const authorURL=p=>/^https:\/\/stackoverflow\.com\/users\/\d+$/.test(p.authorURL||'')?p.authorURL:''
const licenseURL=p=>/^CC BY-SA (2\.5|3\.0|4\.0)$/.test(p.license||'')?'https://creativecommons.org/licenses/by-sa/'+p.license.slice(-3)+'/':''
function ratingDetails(rating,i){
  const root=node('details','rating')
  const toggle=node('summary')
  toggle.setAttribute('aria-label','第 '+i+' 条推荐分 '+rating.score+'，满分 100，查看评分依据')
  toggle.append('推荐 ',node('b','',String(rating.score)),node('span','',' / 100'))
  const box=node('div','scoreBox')
  for(const part of rating.parts){
    const line=node('div','scoreLine')
    const bar=document.createElement('meter')
    bar.max=part.max
    bar.value=part.points
    bar.setAttribute('aria-label',part.name)
    line.append(node('b','',part.name),bar,node('span','',part.points+' / '+part.max),node('small','',part.reason))
    box.append(line)
  }
  box.append(node('p','','按本轮问题和摘录估算阅读优先级。分数不代表内容的真实性。'))
  root.append(toggle,box)
  return root
}
function article(p,i){
  const el=node('article')
  el.id='note-'+i
  el.tabIndex=-1
  const lead=node('div','lead')
  lead.append(badge(p.platform),node('b','',name(p.platform)),node('span','',Array.from(new Set([p.kind,p.source].filter(Boolean))).join(' · ')),publicationNode(p),node('span','num',number(i)))
  const title=node('h3')
  title.append(p.url==='#'?p.title:link(p.title,p.url))
  const value=node('p','value')
  value.append(node('b','','为什么值得看'),p.agentValue||p.value)
  el.append(lead)
  if(p.rating)el.append(ratingDetails(p.rating,i))
  el.append(title,node('p','excerpt',p.agentSummary||p.summary),value)
  if(p.agentSummary){
    lead.querySelector('b + span').textContent=p.kind+' · 中文归纳'
    const original=node('details','original')
    original.append(node('summary','',p.source+' · 展开摘录'),node('p','',p.readExcerpt||p.summary))
    el.append(original)
  }
  const by=node('div','by')
  if(p.author)by.append(authorURL(p)?link(p.author,authorURL(p)):p.author,' · ')
  if(licenseURL(p))by.append(link(p.license,licenseURL(p)),' · ')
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
  const openScores=new Set([...$('notes').querySelectorAll('article:has(.rating[open])')].map(el=>el.id))
  $('notes').replaceChildren(...picks.slice(0,n).map((p,i)=>{
    const entry=article(p,i+1)
    if(p.rating&&openScores.has(entry.id))entry.querySelector('.rating').open=true
    return entry
  }))
  if(!n)$('notes').append(node('p','empty','本次没有可推荐的内容。可以换一个更具体的关键词，或调整搜索来源。'))
  $('howmany').textContent=n?n+' / '+picks.length+' · 约 '+sum+' 秒':''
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
function showAnswer(data){
  const {sources,picks,advice,demo,issue,pending,intent}=data
  const total=sources.reduce((n,s)=>n+s.items.length,0)
  const noAccess=sources.every(s=>!isReady(s))
  const local=!pending&&!data.insight&&picks.length?localInsight(data):null
  const insight=data.insight||local
  const mode=demo?'演示 · 虚构材料':data.insight?(picks.length?'Codex 深读':'Codex 通用知识 · 无帖子佐证'):
    pending?(picks.length?'精选已到 · 正在解读':'正在解答'):data.plan?'Codex 拆词 · 本地整理':'本地整理'
  const level=data.insight&&data.effort?' · '+efforts[data.effort][0]+'强度':''
  $('reportLabel').textContent=mode+level+'　/　'+new Date().toLocaleDateString('zh-CN',{month:'short',day:'numeric'})
  $('foot').textContent=demo?'演示未联网':data.insight?'本机 Codex · 已完成':data.requested?'已请求 Codex':'本地整理'
  $('change').disabled=$('again').disabled=!!pending
  $('stopReading').hidden=!pending
  $('agentBar').hidden=!(pending||issue||data.planError||data.insight&&!picks.length)
  $('agentBar').classList.toggle('waiting',!!pending)
  $('agentText').textContent=pending?(picks.length?'Codex 正在归纳 '+picks.length+' 条精选，可先浏览原文。':'没有合适的帖子，Codex 正在单独解答。'):
      issue?reasonText(issue):data.insight&&!picks.length?'未读到合适的资料。以下是一般性说明，未获得本轮来源支持。':
      data.planError?'已按基础词检索，Codex 补充了解读。':''
  $('recLabel').textContent=insight?({concept:'概念解释',howto:'执行计划',explore:'我的建议'})[intent]:
    !picks.length?'暂不建议据此行动':pending?'先看一条原文线索':'最值得做的一件事'
  $('advice').textContent=insight?.answer||(pending?picks[0]?.summary:'')||advice.text||
    (noAccess?'所选来源都未能完成搜索，请检查登录或网络状态。':total?'读到的内容缺少足够相关的正文，先看看其他来源。':'这次没有找到相关条目，试试更短的关键词。')
  $('example').hidden=!insight?.example
  $('example').textContent=insight?.example||''
  $('refs').replaceChildren(...(insight?.refs||advice.refs).map(n=>button('依据 '+number(n)+' · '+name(picks[n-1].platform)+' ↓',()=>{
    if(!$('note-'+n)){expanded=true;showPicks()}
    $('note-'+n).focus({preventScroll:true})
    $('note-'+n).scrollIntoView({block:'center'})
  })))
  $('makePrompt').disabled=!!pending
  $('answerPanel').hidden=!(insight?.summary||insight?.steps?.length)
  $('synthesis').hidden=!insight?.summary
  $('synthesisLabel').textContent=data.insight?(picks.length?'精选摘要':'补充说明'):'原文线索'
  $('summary').textContent=insight?.summary||''
  $('plan').hidden=!insight?.steps?.length
  $('plan').open=false
  $('planLabel').textContent='分 '+(insight?.steps?.length||0)+' 步执行'
  $('steps').replaceChildren(...(insight?.steps||[]).map((step,i)=>{
    const li=node('li')
    li.append(node('b','',number(i+1)+'　'+step.when),node('p','',step.action),node('small','','验收　'+step.check))
    return li
  }))
  $('method').textContent=demo?'内容仅作功能演示，未调用模型。':data.insight&&!picks.length?'Codex 根据通用知识回答，缺少本轮来源佐证。':data.insight?
    'Codex 依据本轮摘录归纳，可能出错。点击依据查看相应卡片，展开摘录核对。':
    '本地按主题摘句，保留原文语言。时间按字数估算。帖子及项目自述未经独立核实。'
  $('copy').disabled=$('download').disabled=!!pending||(!picks.length&&!insight)
  for(const b of $('related').querySelectorAll('button'))b.disabled=!!pending
}
function openPrompt(){
  if(!current||current.pending)return
  const answer=current.insight||localInsight(current)
  $('promptTitle').textContent=({concept:'继续理解这个概念',howto:'把建议变成行动',explore:'继续核对与比较'})[current.intent]||'带着精选继续问'
  $('promptText').value=readingPrompt({...current,focus:current.shared?current.focus:'',insight:answer})
  $('promptState').textContent='本地生成 · 可编辑'
  $('promptDialog').showModal()
  $('promptText').scrollTop=0
}
$('makePrompt').onclick=openPrompt
$('closePrompt').onclick=()=>$('promptDialog').close()
$('copyPrompt').onclick=async()=>{
  const field=$('promptText')
  if(!field.value.trim())return
  try{await navigator.clipboard.writeText(field.value);$('promptState').textContent='已复制，可粘贴到 Codex'}
  catch{field.select();$('promptState').textContent='已选中，请手动复制'}
}
$('promptText').oninput=()=>$('promptState').textContent='已编辑，尚未复制'
$('promptDialog').onclose=()=>{$('promptText').value=''}
function render(data){
  current=data
  $('notes').replaceChildren()
  expanded=false
  const {sources,picks,advice,counts,related,topic,demo}=data
  const total=sources.reduce((n,s)=>n+s.items.length,0)
  const done=sources.filter(isReady).length
  $('reportTitle').textContent=topic
  $('stats').textContent=(demo?'模拟 '+done+' 个来源':done+' / '+sources.length+' 个来源已响应')+'　·　读到 '+total+' 条　·　精选 '+picks.length+' 条'
  showAnswer(data)
  $('ranQueries').hidden=!!demo
  if(!demo){
    describeQueries($('sent'),sources.filter(s=>s.id!=='google'))
    if(sources.some(s=>s.id==='google'))$('sent').append(node('p','','Google　→　手动选取的网页摘要'))
  }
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
  for(const b of $('related').querySelectorAll('button'))b.disabled=!!data.pending
  showPicks()
  show('result')
  $('reportTitle').focus({preventScroll:true})
}
function asText(){
  const {demo,topic,picks,advice}=current
  const insight=current.insight||localInsight(current)
  const lines=[(demo?'【虚构示例】':'')+'问一圈 · '+topic,'',$('reportLabel').textContent,$('recLabel').textContent+'　'+$('advice').textContent]
  if(insight?.example)lines.push(insight.example)
  if(insight?.summary)lines.push('','摘要　'+insight.summary)
  const refs=insight?.refs||advice.refs
  if(refs.length)lines.push('依据　'+refs.map(number).join('、'))
  for(const s of insight?.steps||[])lines.push('',s.when+'　'+s.action,'验收　'+s.check)
  if(picks.some(p=>p.rating))lines.push('','推荐分表示阅读优先级，无法判断事实真伪。')
  for(const [i,p] of picks.entries()){
    lines.push('',number(i+1)+'　'+name(p.platform)+' · '+p.title,publication(p).text)
    if(p.rating)lines.push('推荐分　'+p.rating.score+'/100　'+p.rating.parts.map(d=>d.name+' '+d.points+'/'+d.max).join('　'))
    if(p.agentSummary)lines.push('归纳　'+p.agentSummary)
    lines.push(p.source+'　'+p.summary,'用途　'+(p.agentValue||p.value))
    if(!demo)lines.push([p.author,authorURL(p),p.url,p.license,licenseURL(p)].filter(Boolean).join('　'))
  }
  return lines.concat('',$('method').textContent).join('\n')
}
$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(asText());notify(current.picks.length?'已复制简报和 '+current.picks.length+' 条精选':'已复制本轮解答')}
  catch{notify('无法写入剪贴板，可以点「导出」保存简报。')}
}
$('download').onclick=()=>{
  const a=node('a')
  a.href=URL.createObjectURL(new Blob([asText()],{type:'text/plain;charset=utf-8'}))
  a.download='问一圈-关联简报.txt'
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
  const dates=['2026-12-16T01:35:00Z','2026-12-15T11:20:00Z','2026-12-12','','2026-12-16T01:35:00Z']
  const items=examples.map(([platform,title,body,kind],i)=>({id:String(i),platform,title,kind,body,date:dates[i],demo:true,coverage:body?'body':'title'}))
  const sources=['zhihu','x','xhs'].map(id=>({id,status:'ok',items:items.filter(p=>p.platform===id)}))
  const draft=$('setup').hidden?null:[...pending]
  const report={demo:true,draft,topic:'如何做好注意力管理？',intent:'howto',related:planTopic(topic).related,sources,...curate(items,{topic,intent:'howto'})}
  const reviews={
    zhihu:['只留紧急通知，分别记录每个工作时段的中断次数。','测清楚一天里最常打断你的消息来自哪里。'],
    xhs:['通勤时按问题收集资料，留到整段时间核实。','把筛选和深读分开，减少任务切换。'],
    x:['睡前只选三篇，第二天回顾真正用到的内容。','用有没有改变做法来判断阅读价值。']
  }
  attachReading(report,{intent:'howto',summary:'工作时只留紧急提醒，通勤时按问题筛选资料，睡前只读三篇。',answer:'做两轮 25 分钟的对照，看看关掉普通通知后能少被打断几次。',example:'',refs:[1],steps:[
    {when:'第一轮',action:'照常工作，边做边记每次中断的原因。',check:'得到一份中断清单。'},
    {when:'第二轮',action:'只留紧急提醒，再做一段同类任务。',check:'记录中断数和完成量。'},
    {when:'收工前',action:'对照两轮记录，决定明天保留哪些提醒。',check:'中断减少且完成量未降，再保留新设置。'}
  ],cards:report.picks.map((p,i)=>({ref:i+1,summary:reviews[p.platform][0],value:reviews[p.platform][1]}))})
  render(report)
}
$('sample').onclick=sample
const native=(type,payload={})=>chrome.runtime.sendNativeMessage('org.rednotebrief.local',{type,job,...payload})
async function finishJob(data,error){
  const keys=['id','platform','title','url','summary','source','kind','why','value','author','license','authorURL','coverage','date','dateKind']
  const result={topic:data?.topic||$('topic').value,picks:data?.picks.map(p=>({...Object.fromEntries(keys.map(k=>[k,String(p[k]??'')])),rating:p.rating}))||[],
    advice:data?.advice||{text:'',refs:[]},sources:data?.sources.map(s=>({id:s.id,status:s.status,count:s.items.length}))||[]}
  if(data?.requested){
    result.agent=data.insight&&data.plan?'complete':data.issue==='cancelled'?'cancelled':data.plan||data.insight?'partial':'unavailable'
    if(data.plan)result.plan=data.plan
    if(data.insight)result.insight=data.insight
  }
  if(error)result.error=error
  try{
    const reply=await native('topic-finish',{result})
    if(!reply?.ok)throw Error()
  }catch{notify('简报未能交回本机助手。')}
  finally{job='';jobSettings=null}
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
  jobSettings={enabled:data.codex===true,share:data.share_focus===true,effort:data.effort||'low'}
  $('topic').value=data.topic
  $('focus').value=data.focus||''
  if(data.platforms?.length)selected=allowed(data.platforms)
  // Interactive Google selections are private to a single UI session.
  selected=selected.filter(id=>id!=='google')
  preview()
  if(!selected.length){
    await finishJob(null,'请在问一圈中选择来源，或显式指定搜索平台。')
    compose(true)
    return
  }
  return start()
}
const token=location.hash.match(/^#job=([a-f0-9]{24})$/)?.[1]
if(token&&ext)await runJob(token)
else if(location.hash==='#demo')sample()
else{
  compose()
  if(location.hash==='#about')$('story').showModal()
}
