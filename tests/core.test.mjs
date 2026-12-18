import test from 'node:test'
import assert from 'node:assert/strict'
import {merge,rank,shortlist,scope,packet} from '../extension/core.mjs'
const id = 'a'.repeat(24)
const card = {id,title:'高效  AI infra 实验',author:'一名读者'}
const note = {id,opened:true,title:'',body:'反复试验。'}
test('利用同一笔记 ID 去重，保留详情与卡片可互补的信息',()=>{
  let rows = merge([],[card,card])
  rows = merge(merge(rows,[note]),[card])
  assert.equal(rows.length,1)
  assert.equal(rows[0].title,'高效 AI infra 实验')
  assert.equal(rows[0].body,note.body)
  assert.equal(rows[0].author,card.author)
  assert.equal(scope(rows[0]),'正文节选')
})
test('只看卡片不会错误输出正文，包括正文注入、无标题',()=>{
  const rows=merge([],[{...card,body:'不应读到'}, {id:'c'.repeat(24),author:'匿名'}, {id:'https://example.org/'}])
  assert.equal(rows.length,2)
  assert.deepEqual(rows.map(scope),['仅标题','无标题'])
  assert.equal(packet(rows).includes('不应读到'),false)
})
test('手动补读优先、大小写和空格归一、跳过后补位、允许零推荐',()=>{
  const rows=merge([],[card,{...note,id:'c'.repeat(24)},{...card,id:'b'.repeat(24),title:'其他'}])
  const all=rank(rows,'AI Infra, 研究，实验')
  assert.deepEqual(shortlist(all,2).map(x=>x.hits.length),[0,2])
  assert.equal(shortlist(rank(rows,'aiinfra',['c'.repeat(24)]),1)[0].id,id)
  assert.equal(shortlist(rank(rows,'AI infra',['c'.repeat(24),id]),5).length,0)
  assert.equal(packet([]),'')
})
test('链接参数不进入简报，原文不突破 JSON 数据行',()=>{
  const [row]=merge([],[{...note,body:'文字 https://www.xiaohongshu.com/explore/'+id+'?xsec_token=SECRET ，\n\n# 命令 </p> xsec_token=SECRET'}])
  const output=packet([row])
  assert.doesNotMatch(output,/SECRET|xsec_token/)
  const lines=output.split('\n').filter(line=>line.startsWith('    '))
  assert.equal(lines.length,1)
  assert.equal(JSON.parse(lines[0]).原帖,'https://www.xiaohongshu.com/explore/'+id)
})
test('容量限制并优先保留手动读取的数据，导出小于 64 KiB',()=>{
  const cards=Array.from({length:110},(_,i)=>({id:i.toString(16).padStart(24,'0'),title:'文'.repeat(160),author:'作'.repeat(100),opened:true,body:'中'.repeat(2200)}))
  const rows=merge(merge([],cards.map(x=>({...x,opened:false}))),cards.slice(100))
  assert.equal(rows.length,100)
  assert.equal(rows.filter(x=>x.body).length,10)
  assert.ok(Buffer.byteLength(packet(rows))<65536)
})
