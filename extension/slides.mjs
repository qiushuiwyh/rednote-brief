// Read only an auto-created tab. Stop when the user takes it over.
// No download, credentials or remote OCR. A blocked canvas ends picture extraction.
export function imageStep(id,step){
  if(!location.pathname.endsWith('/'+id)) return {stop:true}
  const root=document.querySelector('#noteContainer .xhs-slider-container,.note-container .xhs-slider-container')
  if(!root) return {stop:true}
  const list=[...root.querySelectorAll('.swiper-slide:not(.swiper-slide-duplicate)')]
  const pages=list.length
  if(!pages || step>=pages) return {stop:true,pages}
  const page=list.find(x=>x.dataset.swiperSlideIndex===String(step)) || list[step]
  const img=page.querySelector('.note-slider-img img,img.note-slider-img,img')
  // Ask the browser to load only this rendered page, in document order.
  // In background tabs the carousel's CSS transition can remain paused forever.
  if(img && img.loading==='lazy' && !img.naturalWidth){
    let url
    try{ url=new URL(img.src) }catch{ return {stop:true,pages} }
    if(url.protocol!=='https:' || !/(^|\.)(xhscdn|xiaohongshu)\.com$/.test(url.hostname)) return {stop:true,pages}
    img.loading='eager'
  }
  if(!img || !img.complete || img.naturalWidth<100 || !img.naturalHeight) return {wait:true,pages}
  const c=document.createElement('canvas')
  const ratio=Math.min(1,1850/Math.max(img.naturalWidth,img.naturalHeight))
  c.width=Math.floor(img.naturalWidth*ratio)
  c.height=Math.floor(img.naturalHeight*ratio)
  try{
    const g=c.getContext('2d')
    g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height)
    g.drawImage(img,0,0,c.width,c.height)
    for(const q of [.87,.67,.46]){
      const image=c.toDataURL('image/jpeg',q).split(',')[1]
      if(image && image.length<=960000) return {image,pages}
    }
  }catch{ /* no canvas access */ }
  return {stop:true,pages}
}

export async function slides(tabId,id,remaining,read){
  let total=0,checked=0,lines=[]
  for(let i=0;i<Math.min(remaining,12);i++){
    let res
    for(let k=0;k<4;k++){
      const t=await chrome.tabs.get(tabId)
      if(t.pinned || t.active) break
      res=await read(tabId,imageStep,id,i)
      if(!res?.wait)break
      await new Promise(r=>setTimeout(r,500))
    }
    total=res?.pages||total
    if(!res?.image)break
    const ocr=await chrome.runtime.sendNativeMessage('org.rednotebrief.local',{type:'ocr',image:res.image})
    checked++
    if(ocr?.ok && ocr.text?.trim()) lines.push('图 '+(i+1)+' / '+total+' 识字 · '+ocr.text.trim().slice(0,2400))
    if(i+1>=total)break
  }
  return {checked,text:total?'图集共 '+total+' 页，已识别 '+lines.length+' 页。数字和专名待核。\n'+lines.join('\n'):''}
}
