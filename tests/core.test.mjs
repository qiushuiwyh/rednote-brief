import test from 'node:test'
import assert from 'node:assert/strict'
import {merge,rank,shortlist,scope,packet,normalizeSocialDate} from '../extension/core.mjs'
const id = 'a'.repeat(24)
const card = {id,title:'高效  AI infra 实验',author:'一名读者'}
const note = {id,opened:true,title:'',body:'反复试验。'}
test('可见发布日期按北京时间解析，省略相对时间没有提供的时分和不能确认的跨年日期',()=>{
  const now=Date.parse('2026-01-02T00:30:00+08:00')
  for (const [value,expected] of [
    ['发布于 2024年2月29日 18:39 上海','2024-02-29T18:39:00+08:00'],
    ['2026-01-01T19:23:00.123Z','2026-01-01T19:23:00.123Z'],
    ['2025/4/9','2025-04-09'],['01-01 北京','2026-01-01'],['12-31',''],
    ['昨天 23:15','2026-01-01T23:15:00+08:00'],['前天','2025-12-31'],['刚刚','2026-01-02'],
    ['3 天前','2025-12-30'],['5分钟前','2026-01-02'],['5 分钟前','2026-01-02'],['1小时前','2026-01-01'],['30分钟前','']
  ])assert.equal(normalizeSocialDate(value,now),expected,value)
  for(const bad of [null,{},'0000000000','2026-02-29','2025-03-30T24:00:00Z','2025-03-30T18:00:00+14:01',
    '2025-03-30?token=private','编辑于 2026-01-01','更新于 2026-01-01','第 1 条回复 · 2026-01-01']){
    assert.equal(normalizeSocialDate(bad,now),'')
  }
  for(const label of ['昨天','03-09','刚刚','1天前'])assert.equal(normalizeSocialDate(label,null),'')
})
test('发布时间优先于编辑时间，合并详情、再次读卡片和导出都保留精度',()=>{
  const edited={...note,date:'2026-01-03',dateKind:'updated'}
  const published={...card,date:'2025-12-30'}
  const precise={...note,date:'2025-12-30T23:00:00+08:00'}
  const [update]=merge([],[edited])
  assert.equal(update.dateKind,'updated')
  assert.match(packet([update]),/"更新时间":"2026-01-03"/)
  assert.doesNotMatch(packet([update]),/发布时间/)
  for(const entries of [[edited,published],[published,edited]]){
    const [row]=merge([],entries)
    assert.equal(row.date,published.date)
    assert.equal(row.dateKind,undefined)
    const [again]=merge([row],[precise,card,published,edited,note])
    assert.equal(again.date,precise.date)
    assert.match(packet([again]),/"发布时间":"2025-12-30T23:00:00\+08:00"/)
  }
  assert.equal(merge([{...card,date:'昨天'}],[note])[0].date,undefined)
  assert.equal(merge([],[{...card,screen:true,id:'screen-'+id,date:published.date}])[0].date,undefined)
})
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
