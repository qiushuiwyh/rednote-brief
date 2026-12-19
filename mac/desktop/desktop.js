// Loaded only into the bundled local UI. Remote search pages never get this channel.
globalThis.halftickDesktop = (()=>{
  const sites={zhihu:'zhihu.com',xhs:'xiaohongshu.com',x:'x.com'}
  const channel=window.webkit.messageHandlers.halftick
  const key='halftick.preferences.1'
  const store={
    async get(keys){
      const values=JSON.parse(localStorage.getItem(key)||'{}')
      return Object.fromEntries(keys.filter(k=>Object.hasOwn(values,k)).map(k=>[k,values[k]]))
    },
    async set(values){localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)||'{}'),...values}))}
  }
  let serial=0
  async function send(frame,signal){
    if(signal?.aborted)return {ok:false,code:'cancelled'}
    const id=++serial
    const cancel=()=>channel.postMessage({type:'cancel',id}).catch(()=>{})
    signal?.addEventListener('abort',cancel,{once:true})
    try{return await channel.postMessage({...frame,id})}
    catch{return {ok:false,code:'unavailable'}}
    finally{signal?.removeEventListener('abort',cancel)}
  }
  function query(id,text){return sites[id]?'site:'+sites[id]+' '+text:text}
  let engine=localStorage.getItem('halftick.engine')==='Bing'?'Bing':'Google'
  function select(value){
    engine=value==='Bing'?'Bing':'Google'
    localStorage.setItem('halftick.engine',engine)
  }
  function via(id){return sites[id]?engine:'Google'}
  function link(id,text){return 'https://www.'+via(id).toLowerCase()+'.com/search?q='+encodeURIComponent(query(id,text))}
  function rss(xml){
    const doc=new DOMParser().parseFromString(xml,'application/xml')
    return [...doc.querySelectorAll('channel > item')].map(e=>{
      const get=key=>e.querySelector(key)?.textContent||''
      return {title:get('title'),url:get('link'),snippet:get('description')}
    })
  }
  function filter(id,rows){
    if(!sites[id])return rows
    return rows.filter(({url})=>{
      const {hostname:h,pathname:p}=new URL(url)
      if(id==='x')return h==='x.com'&&/^\/[\w]+\/status\/\d+\/?$/.test(p)
      if(id==='zhihu')return ['www.zhihu.com','zhuanlan.zhihu.com'].includes(h)&&/^\/(question|p|answer|pin)\//.test(p)
      return ['www.xiaohongshu.com','xiaohongshu.com'].includes(h)&&/^\/(explore|discovery\/item)\//.test(p)
    }).map((r,i)=>({...r,id:id+'-'+i,platform:id,kind:via(id)+' 公开摘要'}))
  }
  async function search(id,text,signal,parse){
    const provider=via(id)
    const reply=await send({type:provider==='Bing'?'bing':'search',query:query(id,text)},signal)
    if(reply.xml){reply.entries=rss(reply.xml);reply.ok=true}
    const items=filter(id,parse('','',reply.entries||[]))
    if(!items.length)return {id,items,status:reply.ok?'empty':'blocked',message:provider+(reply.ok?' 未返回匹配的公开摘要。':' 暂时无法提取摘要。')}
    return {id,items,status:'ok',message:'来自 '+provider+' 公开摘要，未读取全文。'}
  }
  function call(stage,data,signal,{model,effort,detail}){
    return send({type:'agent-call',stage,data,effort,detail,...(model?{model}:{})},signal)
  }
  return {store,send,call,query,link,search,filter,via,select}
})()
