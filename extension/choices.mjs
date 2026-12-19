// Keep the three preferences separate. A stale model or level must not be sent.
export const efforts={
  low:['低','快速浏览'], medium:['中','日常归纳'], high:['高','比较方案'],
  xhigh:['超高','交叉核对'], max:['Max','复杂取舍'],
  ultra:['Ultra','深入分析'], persistent:['持续','长任务 · 单步最长 4 分钟']
}
export const details={
  brief:['简洁','先给结论，只留必要依据'],
  standard:['标准','结论、依据和一个例子'],
  detailed:['详细','展开原理、取舍和执行步骤']
}
export function matchChoice(info,prefs,previous){
  const models=info.models||[], detailIds=info.details||[]
  const model=models.find(m=>m.id===prefs.topicModel)||models[0]
  const levels=model?.efforts||info.levels||[]
  const last=model?prefs.topicEfforts?.[model.id]:null
  // Migrate the old single effort preference only on initial selection.
  const requested=last||(!prefs.topicModel||!model?prefs.topicEffort:previous)
  const effort=levels.includes(requested)?requested:model?.defaultEffort||levels[0]||'low'
  const detail=detailIds.includes(prefs.topicDetail)?prefs.topicDetail:
    detailIds.includes('standard')?'standard':detailIds[0]
  return {model:model?.id,modelName:model?.name,effort,detail,levels}
}

export function setupChoices({prefs,status,changed,notify,reason,storage=chrome.storage.local}){
  const $=id=>document.getElementById(id)
  const types={model:'模型',effort:'推理强度',detail:'回答详略'}
  let info={levels:[]},choice=matchChoice(info,prefs),opened='',loading=false,ready
  function save(changes){
    Object.assign(prefs,changes)
    storage.set(changes).catch(()=>notify('未能记住设置，本次仍可使用。'))
  }
  function meter(el,value){
    const n=Object.keys(efforts).indexOf(value)
    const count=[1,2,3,4,5,5,5][n]||0
    el.replaceChildren(...Array.from({length:5},(_,i)=>{
      const bar=document.createElement('i')
      if(i<count)bar.className='lit'
      return bar
    }))
  }
  function close(restore=false){
    if(!opened)return
    const toggle=$(opened+'Toggle')
    $(opened+'List').hidden=true
    toggle.setAttribute('aria-expanded','false')
    opened=''
    if(restore)toggle.focus({preventScroll:true})
  }
  function position(){
    if(!opened)return
    const list=$(opened+'List'),rect=$(opened+'Toggle').getBoundingClientRect()
    const below=innerHeight-rect.bottom-14,above=rect.top-14
    const up=below<list.scrollHeight+2&&above>below
    list.classList.toggle('above',up)
    list.style.maxHeight=Math.max(96,up?above:below)+'px'
    list.style.left='0px'
    const bounds=list.getBoundingClientRect()
    const x=Math.min(Math.max(10,rect.left),innerWidth-bounds.width-10)
    list.style.left=(x-bounds.left)+'px'
  }
  function open(type){
    close()
    opened=type
    const toggle=$(type+'Toggle'),list=$(type+'List')
    list.hidden=false
    toggle.setAttribute('aria-expanded','true')
    position()
    const selected=list.querySelector(':checked')
    if(selected){
      selected.focus({preventScroll:true})
      const r=selected.getBoundingClientRect(),l=list.getBoundingClientRect()
      if(r.bottom>l.bottom||r.top<l.top)list.scrollTop+=r.top-l.top-list.clientHeight/2
    }else if(type==='model')$('refreshModels').focus({preventScroll:true})
  }
  function pick(type,value){
    if(type==='model'){
      const next=matchChoice(info,{...prefs,topicModel:value},choice.effort)
      const byModel={...prefs.topicEfforts,[choice.model]:choice.effort,[value]:next.effort}
      save({topicModel:value,topicEffort:next.effort,topicEfforts:byModel})
      choice=next
      paintEfforts()
    }else if(type==='effort'){
      choice.effort=value
      save({topicEffort:value,...(choice.model?{topicModel:choice.model,
        topicEfforts:{...prefs.topicEfforts,[choice.model]:value}}:{})})
    }else{
      choice.detail=value
      save({topicDetail:value})
    }
    labels()
    changed()
  }
  function draw(type,rows){
    const options=$(type+'Options')
    options.replaceChildren()
    for(const [id,name,hint] of rows){
      const label=document.createElement('label'),radio=document.createElement('input')
      radio.type='radio'
      radio.name=type
      radio.value=id
      radio.checked=id===choice[type]
      radio.onchange=()=>pick(type,id)
      radio.onclick=e=>{if(e.detail>0)requestAnimationFrame(()=>{if(opened===type)close(true)})}
      if(type==='effort'){
        const bars=document.createElement('span')
        bars.setAttribute('aria-hidden','true')
        bars.className='meter'
        meter(bars,id)
        label.append(bars)
      }
      const title=document.createElement('b')
      title.textContent=name
      label.append(title)
      if(hint){
        const sub=document.createElement('small')
        sub.textContent=hint
        label.append(sub)
      }
      label.append(radio)
      options.append(label)
    }
  }
  function paintEfforts(){
    draw('effort',choice.levels.map(k=>[k,...efforts[k]]))
  }
  function labels(){
    $('modelValue').textContent=choice.modelName||'Codex 默认'
    $('effortValue').textContent=efforts[choice.effort][0]
    $('detailValue').textContent=choice.detail?details[choice.detail][0]:'默认'
    meter($('effortToggle').querySelector('.meter'),choice.effort)
    for(const [key,label] of Object.entries(types)){
      const title=label+'，当前为'+$(key+'Value').textContent
      $(key+'Toggle').title=title
      $(key+'Toggle').setAttribute('aria-label',title)
    }
  }
  function sync(enabled){
    if(!enabled)close()
    $('connectionHint').hidden=!enabled||!$('connectionHint').hasChildNodes()
    $('modelToggle').disabled=!enabled||loading
    $('effortToggle').disabled=!enabled||loading||choice.levels.length<2
    $('detailToggle').disabled=!enabled||loading||!info.details?.length
  }
  async function load(){
    loading=true
    close()
    sync(false)
    info=await status()
    choice=matchChoice(info,prefs)
    const models=info.models||[]
    draw('model',models.map(m=>[m.id,m.name]))
    paintEfforts()
    draw('detail',(info.details||[]).map(k=>[k,...details[k]]))
    labels()
    const issue=info.code!=='ready'?reason(info.code):info.legacy||!info.details?.length?
      '更新本机助手后可选择模型和回答详略':!models.length?
      '暂未读到本机模型，使用 Codex 默认。打开 Codex 后可刷新。':''
    const hint=$('connectionHint')
    hint.replaceChildren()
    if(issue){
      const link=document.createElement('a')
      link.href='https://github.com/qiushuiwyh/rednote-brief#codex'
      link.target='_blank'
      link.rel='noopener noreferrer'
      link.textContent='配置 ↗'
      hint.append(issue+' ',link)
    }
    if(prefs.topicModel&&models.length&&prefs.topicModel!==choice.model)
      notify('原模型已不在列表，本次选中 '+choice.modelName+'。')
    loading=false
    changed()
    return info
  }
  for(const type of Object.keys(types)){
    $(type+'Toggle').onclick=()=>opened===type?close():open(type)
    $(type+'Box').onkeydown=e=>{
      if(opened&&(e.key==='Escape'||(e.key==='Enter'&&e.target.type==='radio'))){
        e.preventDefault()
        close(true)
      }else if(!opened&&e.key==='ArrowDown'){
        e.preventDefault()
        open(type)
      }
    }
  }
  for(const event of ['pointerdown','focusin'])document.addEventListener(event,e=>{
    if(opened&&!$(opened+'Box').contains(e.target))close()
  })
  window.addEventListener('resize',position)
  $('refreshModels').onclick=async()=>{
    ready=load()
    await ready
    if(!$('modelToggle').disabled)open('model')
  }
  ready=load()
  return {sync,close,get loading(){return loading},get choice(){return choice},get ready(){return ready}}
}
