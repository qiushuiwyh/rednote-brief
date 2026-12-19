const search=document.querySelector('#search')
search.addEventListener('click',async()=>{
  search.disabled=true
  try{
    await chrome.tabs.create({url:chrome.runtime.getURL('search.html')})
    window.close()
  }catch{
    search.disabled=false
    document.querySelector('#error').hidden=false
  }
})

// This function is serialized into the active tab only after a separate click.
function googleSelection(query){
  const page=new URL(location.href)
  if(page.origin!=='https://www.google.com'||page.pathname!=='/search'||page.searchParams.get('q')!==query)return []
  const visible=el=>el && el.getClientRects().length && !el.closest('[hidden],[aria-hidden="true"],[inert]') &&
    (!el.checkVisibility || el.checkVisibility({visibilityProperty:true,opacityProperty:true}))
  if([...document.querySelectorAll('#captcha-form,#recaptcha,iframe[src*="recaptcha"],form[action*="/sorry/"],[aria-modal="true"]')].some(visible))return []
  const root=document.querySelector('#rso') || document.querySelector('#search')
  if(!root)return []
  const exclude='aside,nav,form,header,footer,#tads,#tadsb,#bottomads,#rhs,.ads-ad,.uEierd,.commercial-unit-desktop-top,'+
    '[data-text-ad],[data-ad-slot],[data-ad-client],[data-ta-slot],[data-ad],[aria-label="Ads" i],[aria-label*="广告"],[aria-label*="sponsored" i],'+
    '[data-personalized],[data-personal-result],.personal-results,[aria-label*="personal" i],[aria-label*="个人"],[aria-label*="个性化"],'+
    '[data-attrid],[data-ai-overview],.ai-overview,[aria-label*="AI Overview" i],[aria-label*="AI 摘要"],[aria-label*="AI 概览"],'+
    '#gb,[data-signin],[aria-label*="sign in" i],[aria-label*="登录"],.related-question-pair,.kp-wholepage,[role="dialog"]'
  const marker=/(?:^|\n)\s*(?:广告|赞助商?(?:广告)?|廣告|贊助|sponsored|ads?|advertisement|AI\s*(?:overview|摘要|概览|概述)|个人结果|个性化结果|仅您可见|登录|sign in|personal results|only you can see|personalized for you)(?:\s|$)/i
  const clean=el=>el.innerText.replace(/[\s\p{Cc}\p{Cf}]+/gu,' ').trim()
  const entries=[]
  for(const heading of root.querySelectorAll('h3')){
    if(!visible(heading)||heading.closest(exclude))continue
    const link=heading.closest('a[href]') || heading.querySelector('a[href]')
    const card=heading.closest('.tF2Cxc,.g,.MjjYud,.Gx5Zad,.Ww4FFb')
    if(!visible(link) || !card || !root.contains(card) || card.querySelectorAll('h3').length!==1 || card.querySelector(exclude))continue
    const group=card.closest('.MjjYud') || card
    const before=group.previousElementSibling
    if(marker.test(group.innerText)||(before&&!before.querySelector('h3')&&marker.test(before.innerText?.trim().slice(0,64)||'')))continue
    const snippet=card.querySelector('.VwiC3b,.aCOpRe,.st,.yXK7lf,.lEBKkf') || card.querySelector('.IsZvec,[data-sncf]')
    if(!visible(snippet)||snippet.closest('a')||snippet.contains(heading))continue
    const url=link.getAttribute('href')
    if(!url.startsWith('https://') || url.length>2048)continue
    entries.push({title:clean(heading).slice(0,200),url,snippet:clean(snippet).slice(0,1500)})
    if(entries.length===10)break
  }
  return entries
}

async function googleTab(){
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
  if(!tab?.url||tab.pendingUrl||!Number.isInteger(tab.id))return
  const page=new URL(tab.url)
  const query=page.searchParams.get('q')
  if(page.origin==='https://www.google.com' && page.pathname==='/search' && !page.username && !page.password &&
      query?.trim() && query.length<=200 && page.searchParams.getAll('q').length===1){
    // Ask only about the tab ID. An unrelated Google query stays in this popup.
    const pending=await chrome.runtime.sendMessage({type:'google-pending',tabId:tab.id}).catch(()=>null)
    if(pending?.query===query)return {tabId:tab.id,query}
  }
}
async function enableGoogle(){
  const source=await googleTab()
  if(!source)return
  const button=document.querySelector('#google'), notice=document.querySelector('#notice')
  button.hidden=false
  button.addEventListener('click',async()=>{
    const manual='未读到可用的普通网页摘要。请手动复制结果，粘贴到半刻。'
    let message=manual
    button.disabled=true
    notice.hidden=true
    try{
      const current=await googleTab()
      if(current?.tabId!==source.tabId||current.query!==source.query){
        button.hidden=true
        return
      }
      const {safeGoogleURL,parseGoogleResults}=await import('./google.mjs')
      const [{result}]=await chrome.scripting.executeScript({target:{tabId:source.tabId},func:googleSelection,args:[source.query]})
      const entries=[], seen=new Set()
      for(const {title,url:raw,snippet} of result){
        const url=safeGoogleURL(raw)
        if(!url||seen.has(url)||!parseGoogleResults('','',[{title,url,snippet}]).length)continue
        seen.add(url)
        entries.push({title,url,snippet})
      }
      if(!entries.length)throw new Error()
      message='请先从半刻发起 Google 搜索，或手动复制结果后粘贴。'
      const reply=await chrome.runtime.sendMessage({type:'google-selection',...source,entries})
      if(reply?.ok!==true||!Number.isInteger(reply.count)||reply.count<=0||!Number.isInteger(reply.tabId)||reply.tabId<0||reply.tabId===source.tabId)throw new Error()
      await chrome.tabs.update(reply.tabId,{active:true})
      window.close()
    }catch{
      notice.textContent=message
      notice.hidden=false
      button.disabled=false
    }
  })
}
enableGoogle().catch(()=>{})

// The source count is optional. Search always works without it.
try{
  const {topicSources}=await chrome.storage.local.get('topicSources')
  if(Array.isArray(topicSources)){
    const count=new Set(topicSources.filter(s=>typeof s==='string'&&s.trim())).size
    if(count)document.querySelector('#sources').textContent='已选 '+count+' 个来源'
  }
}catch{}
