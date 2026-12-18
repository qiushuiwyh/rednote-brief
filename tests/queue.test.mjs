import test from 'node:test'
import assert from 'node:assert/strict'
import {merge,rank,shortlist,packet,level,pruneSeen} from '../extension/core.mjs'
const id='1'.repeat(24)
const card={id,title:'模型实验的新进展',author:'甲'}
const other={...card,id:'2'.repeat(24),title:'模型实验的新进展！',author:'乙'}
test('同标题的推荐仅占一席，已点开的不同笔记保留',()=>{
  assert.equal(shortlist(rank(merge([],[card,other]),'实验'),3).length,1)
  assert.equal(shortlist(rank(merge([],[card,other].map(x=>({...x,opened:true}))),'实验'),3).length,2)
})
test('精确作者选择、正文排除词、选择零条',()=>{
  const rows=merge([],[card,other])
  assert.equal(shortlist(rank(rows,'@乙'),3)[0].author,'乙')
  assert.equal(shortlist(rank(rows,'进展',[],'@甲'),3)[0].author,'乙')
  assert.equal(shortlist(rank(rows,'进展',[],'实验'),3).length,0)
})
test('只记手动已读，标题升级后重新入选，三十天后过期',()=>{
  const now=Date.now(), seen={[id]:{when:now,level:level(card)}}
  assert.equal(shortlist(rank(merge([],[card]),'实验',[],'',seen),3).length,0)
  const rows=merge([card],[{id,opened:true,ocr:'图片 2：图中实验数据'}])
  const copy=packet(shortlist(rank(rows,'实验',[],'',seen),3))
  assert.match(copy,/图片识字节选/)
  assert.match(copy,/图片 2/)
  assert.deepEqual(pruneSeen(seen,now+30*86400000),{})
})
