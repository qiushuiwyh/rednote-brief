import test from 'node:test'
import assert from 'node:assert/strict'
import {slides,imageStep} from '../extension/slides.mjs'
const id='a'.repeat(24)

test('reading the 10th slide does not require carousel animation or focusing Chrome',()=>{
  const img={src:'https://img.xhscdn.com/post.jpg',loading:'lazy',naturalWidth:0}
  const pages=Array.from({length:12},(_,k)=>({
    dataset:{swiperSlideIndex:String(k)}, querySelector:()=>k===9?img:null
  })).reverse()
  globalThis.location={pathname:'/explore/'+id}
  globalThis.document={querySelector:()=>({querySelectorAll:()=>pages})}
  try{
    assert.deepEqual(imageStep(id,9),{wait:true,pages:12})
    assert.equal(img.loading,'eager')
    img.loading='lazy'
    img.src='https://img.xhscdn.com.invalid/post.jpg'
    assert.deepEqual(imageStep(id,9),{stop:true,pages:12})
    assert.equal(img.loading,'lazy')
  }finally{delete globalThis.location;delete globalThis.document}
})
test('enforce both budgets, skip blank OCR results, never auto-read a foreground tab', async()=>{
  const mock={active:false,pinned:false}
  const read=async(tab,func,key,i)=>({image:String(i+1),pages:20})
  globalThis.chrome={tabs:{get:async()=>mock},runtime:{sendNativeMessage:async(_,r)=>r.image==='1'?{ok:false}:{ok:true,text:r.image}}}
  try{
    const full=await slides(1,id,18,read)
    assert.equal(full.checked,12)
    assert.match(full.text,/已识别 11 页/)
    assert.match(full.text,/图 10 \/ 20 识字 · 10/)
    assert.doesNotMatch(full.text,/图 13/)
    const limited=await slides(1,id,18-full.checked,read)
    assert.equal(limited.checked,6)
    mock.active=true
    assert.deepEqual(await slides(1,id,18,read),{checked:0,text:''})
    mock.active=false;mock.pinned=true
    assert.equal((await slides(1,id,18,read)).checked,0)
  }finally{ delete globalThis.chrome }
})
