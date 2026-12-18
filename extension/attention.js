// Only count engaged, foreground detail views. Do not observe the actual key,
// mouse position or text typed. Never report card impressions or passive skips.
(() => {
  let id='', seconds=0, engaged=false, sent=false, last=0
  const current=()=>location.pathname.match(/^\/(?:explore|search_result|discovery\/item)\/([a-f\d]{24})\/?$/i)?.[1] || ''
  function sync(){
    if(current()!==id){ id=current(); seconds=0; engaged=false; sent=false; last=0 }
    return id && document.visibilityState==='visible' && document.hasFocus() && !sent
  }
  for(const event of ['wheel','pointerdown','keydown','touchmove']){
    addEventListener(event,e=>{
      if(e.isTrusted && sync() && !e.target?.closest?.('input,textarea,[contenteditable="true"]')){
        engaged=true
        last=Date.now()
      }
    },{capture:true,passive:true})
  }
  setInterval(()=>{
    if(!sync() || !engaged || Date.now()-last>45000) return
    if(++seconds<20) return
    const title=document.querySelector('#detail-title')?.innerText||''
    const body=document.querySelector('#detail-desc')?.innerText||''
    if(!(title||body)) return
    sent=true
    if (chrome.runtime?.id) chrome.runtime.sendMessage({op:'engaged',id,title:title.slice(0,140),body:body.slice(0,800)}).catch(()=>{})
  },1000)
})()
