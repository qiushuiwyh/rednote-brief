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
document.querySelector('#read').addEventListener('click',()=>location.replace('index.html'))

// A failed preferences read must not stop either entry point.
try{
  const {topicSources}=await chrome.storage.local.get('topicSources')
  if(Array.isArray(topicSources)){
    const count=new Set(topicSources.filter(s=>typeof s==='string'&&s.trim())).size
    if(count)document.querySelector('#sources').textContent='已选 '+count+' 个来源'
  }
}catch{}
