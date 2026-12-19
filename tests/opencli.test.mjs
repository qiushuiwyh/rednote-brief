import test from 'node:test'
import assert from 'node:assert/strict'
import {parseFeed} from '../extension/opencli.mjs'
import {merge, scope} from '../extension/core.mjs'

const id = 'a'.repeat(24)
const other = 'b'.repeat(24)
const signed = 'https://www.xiaohongshu.com/explore/' + id + '?xsec_token=PRIVATE'
const card = {id, title:'模拟电路', author:'示例作者', type:'normal', likes:'9', url:signed}
const expected = {id, title:card.title, author:card.author, body:'', opened:false}

test('列表导入只认明确发布字段，重复卡片可补发布时间',()=>{
  const date='2025-03-01T01:02:03.000Z'
  for (const stamp of [Date.parse(date),Date.parse(date)/1000]){
    const rows=[card,{...card,publish_time:stamp}]
    assert.deepEqual(parseFeed(JSON.stringify(rows)),[{...expected,date}])
  }
  const items=[{...card,note_id:id,published_at:'2026-01-01'}]
  assert.equal(parseFeed(JSON.stringify({source:'home_feed',items}))[0].date,'2026-01-01')
  for (const invalid of [{date,time:date,updated_at:date,imported_at:date},{published_at:'昨天'},
    {publishTime:'05-06'},{published:date+'?xsec_token=PRIVATE'},{publish_time:{date}}]){
    assert.deepEqual(parseFeed(JSON.stringify([{...card,...invalid}])),[expected])
  }
})

test('OpenCLI 支持 JSON 包装、数组、单行及多行 JSONL，按编号去重',()=>{
  for (const raw of [{ok:true,data:[card]},[card],card]) {
    assert.deepEqual(parseFeed(JSON.stringify(raw,null,2)), [expected])
  }
  const rows = [card,{...card,id:id.toUpperCase()},{...card,id:other}]
  assert.deepEqual(parseFeed('\uFEFF'+rows.map(x=>JSON.stringify(x)).join('\r\n\r\n')+'\n'),
                   [expected,{...expected,id:other}])
})

test('xhs-favorites home-feed 只用 note_id，丢弃令牌、地址和无效编号',()=>{
  for (const provider of ['api','playwright']) {
    const items = [{note_id:null,note_url:signed},
      {...card,note_id:id,id:other,xsec_token:'PRIVATE',note_url:signed,cover_url:signed}]
    const text = JSON.stringify({source:'home_feed',provider,items,next_cursor:'PRIVATE'})
    assert.deepEqual(parseFeed(text),[expected])
  }
})

test('不导入正文、阅读状态、内嵌链接和访问参数，已有正文不丢失',()=>{
  for (const tail of [signed,'xsecToken=PRIVATE','\u200bxsec_token: PRIVATE',
                      'Authorization: Bearer PRIVATE','//www.rednote.com/PRIVATE','access_token=PRIVATE']) {
    const raw = {...card,title:card.title+' '+tail, author:card.author+' '+tail, opened:true, body:'PRIVATE'}
    const rows = parseFeed(JSON.stringify([raw]))
    assert.deepEqual(rows,[expected])
    assert.equal(scope(rows[0]),'仅标题')
    assert.equal(merge([{...expected, opened:true, body:'先前正文'}],rows)[0].body,'先前正文')
  }
})

test('非字符串字段不会变成正文，最多保留前 100 个有效且不重复的编号',()=>{
  const entries = Array.from({length:106},(_,n)=>({
    id:n.toString(16).padStart(24,'0'),title:null,author:{url:signed}
  }))
  const rows = parseFeed(JSON.stringify([null,{},entries[0],...entries]))
  assert.equal(rows.length,100)
  assert.equal(rows[99].id,entries[99].id)
  assert.equal(scope(rows[0]),'无标题')
  assert.equal(rows[0].author,'')
})

test('格式错误、非首页数据或无有效编号时拒绝整份导入，错误不回显原文',()=>{
  const bad = [null,'','  ','[]',JSON.stringify({ok:false,data:[card]}),
    JSON.stringify({source:'saved_notes',items:[{note_id:id}]}),
    JSON.stringify([{id:'g'.repeat(24)},{id:id+'f'},{id:id.slice(1)},{url:signed}]),
    JSON.stringify(card)+'\n{"PRIVATE":"broken"', 'PRIVATE']
  for (const raw of bad) {
    assert.throws(()=>parseFeed(raw), e=>e instanceof Error && !/PRIVATE|token/.test(e.message))
  }
})
