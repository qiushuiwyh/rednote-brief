import {batch} from './batch.mjs'
import {pruneSeen} from './core.mjs'
const runId=new URL(location.href).searchParams.get('job')
const progress=text=>{document.getElementById('work').textContent=text}
async function run(lock){
  if(!lock) throw new Error('busy')
  const payload=await batch(runId,progress)
  const result=await chrome.runtime.sendNativeMessage('org.rednotebrief.local',{type:'save',payload})
  if(!result?.ok)throw new Error('host')
  if(payload.status==='ok'){
    const {presented={}}=await chrome.storage.local.get('presented')
    for(const x of payload.items) if(x.brief?.eligible) presented[x.id]={when:Date.now(),level:0}
    await chrome.storage.local.set({presented:pruneSeen(presented)})
    await chrome.storage.session.set({latest:payload.items.map(({id,title,author,brief,date,dateKind})=>({id,title,author,brief,date,dateKind}))})
  } else await chrome.storage.session.remove('latest')
  await chrome.storage.local.set({lastResult:{at:Date.now(),count:payload.items.length,total:payload.feedCount,reason:payload.reason}})
  document.title='问一圈 · 已完成'
  progress('已交给本机简报。')
  setTimeout(()=>window.close(),800)
}
if(/^[A-Za-z0-9]{12,48}$/.test(runId||'')){
  navigator.locks.request('shidu-batch',{ifAvailable:true},run).catch(()=>{
    document.title='问一圈 · 未送达'
    progress('有任务正在运行或本机助手未连接。没有自动重试。')
  })
} else progress('请从本机的简报任务启动。')
