// Only extension pages have a native channel. Nothing runs on page open.
const host='org.rednotebrief.local'
export async function agentStatus(){
  if(globalThis.location.protocol!=='chrome-extension:')return 'web'
  try{
    const r=await chrome.runtime.sendNativeMessage(host,{type:'agent-status'})
    return r?.ok&&r.version===1?(r.available?'ready':'not_installed'):'update'
  }catch{return 'update'}
}
export function agentCall(stage,data,signal){
  return new Promise(resolve=>{
    let port,timer,ended=false
    const finish=result=>{
      if(ended)return
      ended=true
      clearTimeout(timer)
      signal.removeEventListener('abort',cancel)
      if(port)try{port.disconnect()}catch{}
      resolve(result)
    }
    const cancel=()=>finish({ok:false,code:'cancelled'})
    if(signal.aborted)return cancel()
    if(globalThis.location.protocol!=='chrome-extension:')return finish({ok:false,code:'web'})
    try{
      port=chrome.runtime.connectNative(host)
      signal.addEventListener('abort',cancel,{once:true})
      port.onDisconnect.addListener(()=>{
        void chrome.runtime.lastError
        finish({ok:false,code:'unavailable'})
      })
      port.onMessage.addListener(r=>finish(r?.ok&&r.data?{ok:true,data:r.data}:{ok:false,code:r?.code||'update'}))
      timer=setTimeout(()=>finish({ok:false,code:'timeout'}),stage==='plan'?36000:75000)
      port.postMessage({type:'agent-call',stage,data})
    }catch{finish({ok:false,code:'unavailable'})}
  })
}

// Ship just the selected excerpts, not the search feed, interest profile,
// account details, URLs, or private goal unless the user explicitly opts in.
export function readPacket(report,share){
  const clip=(text,n)=>Array.from(String(text||'')).slice(0,n).join('')
  return {topic:report.topic,focus:share?report.focus:'',intent:report.intent,picks:report.picks.map(p=>{
    const full=/图|图片/.test(p.source)?p.ocr:p.body
    let excerpt=p.summary
    if(full && !full.includes(p.summary))excerpt+='\n'+full
    else if(full){
      let a=Math.max(0,full.indexOf(p.summary)-330)
      if(/[\uDC00-\uDFFF]/.test(full[a]))a--
      excerpt=clip(full.slice(a),1200)
    }
    return {platform:p.platform,title:clip(p.title,240),kind:clip([p.kind,p.source].filter(Boolean).join(' · '),80),excerpt:clip(excerpt,1200)}
  })}
}

const labels={login:'请在本机登录 Codex',timeout:'Codex 等待超时',busy:'Codex 正在处理另一份简报',cancelled:'已停止深读',
  input:'材料未通过输入检查',invalid:'解读未通过引用或格式检查',update:'请安装或更新拾读本机助手',
  not_installed:'未检测到 Codex 命令行工具',unavailable:'暂时无法连接 Codex'}
export const agentReason=code=>labels[code]||labels.unavailable

export function enrichedTerms(base,plan,manual){
  const english=manual||plan?.en||base.englishQuery
  return {local:plan?.zh||base.localQuery,english,project:manual||plan?.project||english,
    related:[...new Set([...(plan?.related||[]),...base.related])].slice(0,5)}
}
export function platformTerm(id,terms){
  if(id==='github')return terms.project
  if(id==='hn'||id==='stackoverflow')return terms.english
  return terms.local
}

export function attachReading(data,insight){
  const count=data.picks.length
  if(!insight||insight.intent!==data.intent||!Array.isArray(insight.cards)||!Array.isArray(insight.refs)||
      !Array.isArray(insight.steps)||!insight.answer||insight.cards.length!==count||
      !insight.refs.every(n=>Number.isInteger(n)&&n>0&&n<=count)||
      (count&&(!insight.summary||!insight.refs.length)))return false
  const map=new Map(insight.cards.map(c=>[c.ref,c]))
  if(!data.picks.every((_,i)=>map.get(i+1)?.summary&&map.get(i+1)?.value))return false
  data.picks.forEach((p,i)=>{
    const c=map.get(i+1)
    p.agentSummary=c.summary
    p.agentValue=c.value
    const text=p.title+c.summary+c.value
    p.seconds=Math.max(1,Math.ceil((text.match(/\p{Script=Han}/gu)||[]).length/5+(text.match(/[A-Za-z0-9]+/g)||[]).length/3))
  })
  data.insight=insight
  data.advice={text:insight.answer,refs:insight.refs}
  return true
}
