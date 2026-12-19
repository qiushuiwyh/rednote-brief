import test from 'node:test'
import assert from 'node:assert/strict'
import {searchPublic} from '../extension/public.mjs'
import {sourceDate} from '../extension/publication.mjs'
import {searchWiki} from '../extension/wiki.mjs'

const res=value=>Response.json(value)
function setup(t,reply){
  const calls=[]
  t.mock.method(globalThis,'fetch',async (address,init)=>{
    calls.push({url:new URL(address),init})
    return reply(new URL(address),init)
  })
  return calls
}
function check(calls,origin,query){
  for(const {url,init} of calls){
    assert.equal(url.origin,origin)
    assert.equal(url.username+url.password+url.hash,'')
    if(url.searchParams.has('q')||url.searchParams.has('query')){
      const q=url.searchParams.get('q')||url.searchParams.get('query')
      assert.ok(q.startsWith(query))
    }
    assert.equal(init.method,'GET')
    assert.equal(init.credentials,'omit')
    assert.equal(init.redirect,'error')
    assert.equal(init.referrerPolicy,'no-referrer')
    assert.equal(init.mode,'cors')
    assert.ok(!init.body && !init.headers)
    assert.doesNotMatch(url.search,/HIDDEN/)
  }
}
const ghItem={title:'Cache results',repository_url:'https://api.github.com/repos/acme/tool',number:42,
  body:'<!-- A -->Measure **latency** in a fixed workload. [Example](https://untrusted.invalid/q?a=x) <script>HIDDEN()</script>',
  html_url:'https://untrusted.invalid/foo',user:{login:'author'},created_at:'2024-04-18T01:02:03Z',
  updated_at:'2025-04-18T00:00:00Z',comments:4}
const ghRepo={full_name:'acme/app',description:'Benchmark client',owner:{login:'developer'},stargazers_count:5,
  created_at:'2018-10-09T22:07:06Z',updated_at:'2025-12-01T13:10:00Z',pushed_at:'2025-11-01T02:01:00Z'}
test('GitHub searches both public types. The topic alone goes to the API and paths are built locally',async t=>{
  const calls=setup(t,url=>res({items:url.pathname.endsWith('issues')?
    [ghItem,ghItem,{...ghItem,number:55,pull_request:{}},{...ghItem,repository_url:'https://malicious.invalid/test/test'}]:
    [ghRepo,{...ghRepo,full_name:'acme/..'},{...ghRepo,full_name:'bad#news'},{...ghRepo,full_name:'acme/private',private:true}]}))
  const result=await searchPublic('github','Cache & latency',{interests:'HIDDEN'})
  assert.equal(result.status,'ok')
  assert.equal(calls.length,2)
  check(calls,'https://api.github.com','Cache & latency')
  assert.deepEqual(result.items.map(x=>x.kind),['GitHub Issue','GitHub 仓库简介'])
  assert.deepEqual(result.items.map(x=>x.url),['https://github.com/acme/tool/issues/42','https://github.com/acme/app'])
  assert.equal(Date.parse(result.items[0].date),Date.parse(ghItem.created_at))
  assert.equal(Date.parse(result.items[1].date),Date.parse(ghRepo.created_at))
  assert.equal(result.items[0].dateKind,undefined)
  assert.equal(result.items[1].dateKind,'created')
  assert.equal(result.items[1].coverage,'excerpt')
  assert.doesNotMatch(JSON.stringify(result),/HIDDEN|untrusted|malicious|<script>/)
})
test('A failed partial query keeps valid results. Trim bodies and enforce per-source cap',async t=>{
  setup(t,url=>url.pathname.endsWith('/repositories')?new Response('',{status:503}):
    res({items:Array.from({length:12},(_,i)=>({...ghItem,number:i+1,body:'a'.repeat(3500)}))}))
  const r=await searchPublic('github','cache')
  assert.equal(r.status,'ok')
  assert.equal(r.items.length,8)
  assert.match(r.message,/Issue/)
  assert.ok(r.items.every(x=>x.coverage==='excerpt'&&x.body.length<=2600))
})

test('HN separates a self-post from its reader comments, never visits outbound URLs or unrelated threads',async t=>{
  const story={objectID:'300',author:'Alice',title:'How to improve caching',url:'https://unknown.invalid/',num_comments:92,points:234,
    created_at:'2024-11-14T17:42:00Z'}
  const comment={objectID:'990',story_id:301,author:'Bob',created_at:'2024-11-15T14:22:11.000Z',
    comment_text:'<p>Author&#x27;s test measured a difference of 10% between the two server configurations.</p><pre>HIDDEN()</pre>'}
  const calls=setup(t,url=>res({hits:url.searchParams.get('tags')==='story'?
    [{...story,story_text:'<p>My post, direct text.</p>'},{...story,objectID:'301'}, {...story,objectID:'302'}, {...story,objectID:'unsafe'}]:
    [{...comment,story_id:500,comment_text:'HIDDEN'.repeat(15)},comment, {...comment,objectID:'995'}]}))
  const r=await searchPublic('hn','cache')
  assert.equal(calls.length,2)
  check(calls,'https://hn.algolia.com','cache')
  assert.equal(calls[1].url.searchParams.get('tags'),'comment,(story_301,story_302)')
  assert.equal(r.status,'ok')
  assert.deepEqual(r.items.map(x=>x.kind),['HN 帖子','HN 评论','HN 帖子'])
  assert.equal(r.items[0].body,'My post, direct text.')
  assert.equal(Date.parse(r.items[0].date),Date.parse(story.created_at))
  assert.equal(Date.parse(r.items[1].date),Date.parse(comment.created_at))
  assert.equal(r.items[1].author,'Bob')
  assert.match(r.items[1].body,/Author's test/)
  assert.equal(r.items[1].url,'https://news.ycombinator.com/item?id=990')
  assert.equal(r.items[2].coverage,'title')
  assert.doesNotMatch(JSON.stringify(r),/HIDDEN|unknown/)
})
const question={question_id:30,accepted_answer_id:103,title:'How can I use &#39;yield&#39;?',body:'The question.',
  owner:{user_id:7,display_name:'Original user'},creation_date:1704067201,last_edit_date:1714067200}
const answer={question_id:30,answer_id:103,is_accepted:true,body:'<p>You may use it inside a generator.</p>',
  owner:{display_name:'J&amp;S',user_id:17},content_license:'CC BY-SA 4.0',creation_date:1704067232,last_edit_date:1724067200}
test('Stack Overflow batch-fetches accepted answers with answer provenance, falling back to a labeled question',async t=>{
  const calls=setup(t,url=>res({items:url.pathname.endsWith('advanced')?
    [question,{...question,question_id:31,accepted_answer_id:104},{...question,question_id:'../'}]:
    [answer,{...answer,answer_id:104,question_id:999}]}))
  const r=await searchPublic('stackoverflow','python yield')
  assert.equal(calls.length,2)
  check(calls,'https://api.stackexchange.com','python yield')
  assert.equal(calls[1].url.pathname,'/2.3/answers/103;104')
  assert.equal(r.items.length,2)
  const [a,b]=r.items
  assert.equal(a.title,"How can I use 'yield'?")
  assert.match(a.kind,/采纳回答/)
  assert.equal(a.url,'https://stackoverflow.com/a/103')
  assert.equal(a.author,'J&S')
  assert.equal(a.authorURL,'https://stackoverflow.com/users/17')
  assert.equal(a.license,'CC BY-SA 4.0')
  assert.match(b.kind,/提问/)
  assert.equal(b.body,'The question.')
  assert.equal(b.url,'https://stackoverflow.com/questions/31')
  assert.equal(Date.parse(a.date),answer.creation_date*1000)
  assert.equal(Date.parse(b.date),question.creation_date*1000)
})
test('保留来源时区和日期精度，拒绝非法日期、无时区时刻和附加文本',()=>{
  for(const s of ['2024-02-29','2024-11-02T23:45:06Z','2025-01-01T01:22:33.123+08:00','2024-11-02T23:45:06-04:00'])
    assert.equal(sourceDate(s),s)
  for(const bad of [null,false,0,{},['2024-02-29'],'','0000-01-01','2023-02-29','2024-02-30T12:54:00Z',
    '2024-10-01T12:00:00','2024-01-01T24:00:00Z','2024-01-01T00:00:00+14:30','2024-01-01 token=HIDDEN'])
    assert.equal(sourceDate(bad),'')
})
test('不拿更新时间、提问或主帖时间填补缺失的发表时间',async t=>{
  setup(t,url=>{
    if(url.hostname==='api.github.com')return res({items:url.pathname.endsWith('issues')?
      [{...ghItem,created_at:null}]:[{...ghRepo,created_at:'2023-02-29'}]})
    if(url.hostname==='api.stackexchange.com')return res({items:url.pathname.endsWith('advanced')?
      [question]:[{...answer,creation_date:0}]})
    return res({hits:url.searchParams.get('tags')==='story'?
      [{objectID:'12',title:'Cache',created_at:'2024-01-01T12:00:00Z',num_comments:1},
       {objectID:'13',title:'Cache setup',created_at_i:1704067201,story_text:'A standalone post.'}]:
      [{objectID:'14',story_id:12,comment_text:'This comment was added later, but has no known publication date.'}]})
  })
  const gh=await searchPublic('github','cache')
  assert.deepEqual(gh.items.map(x=>x.date),['',''])
  assert.equal(gh.items[1].dateKind,undefined)
  const so=await searchPublic('stackoverflow','cache')
  assert.equal(so.items[0].kind,'Stack Overflow 采纳回答')
  assert.equal(so.items[0].date,'')
  const hn=await searchPublic('hn','cache')
  assert.equal(hn.items[0].kind,'HN 评论')
  assert.equal(hn.items[0].date,'')
  assert.equal(Date.parse(hn.items[1].date),1704067201000)
})
test('维基百科同一次请求只取最近修订时间，缺少修订时不借用抓取时间',async t=>{
  const page={ns:0,pageid:1,title:'注意力',extract:'注意力是人们专注于特定对象的能力。'}
  const timestamp='2024-02-29T22:11:00Z'
  const calls=setup(t,()=>res({curtimestamp:'2026-12-01T21:01:00Z',query:{pages:[
    {...page,revisions:[{timestamp,user:'HIDDEN'}]},
    {...page,pageid:2,touched:'2026-01-12T08:21:03Z'},
    {...page,pageid:3,revisions:[{timestamp:'2024-02-30T22:11:00Z'}]}
  ]}}))
  const r=await searchWiki('注意力')
  assert.equal(calls.length,1)
  const {url,init}=calls[0]
  assert.equal(url.origin,'https://zh.wikipedia.org')
  assert.equal(url.searchParams.get('prop'),'extracts|revisions')
  assert.equal(url.searchParams.get('rvprop'),'timestamp')
  assert.equal(init.credentials,'omit')
  assert.equal(init.redirect,'error')
  assert.equal(init.referrerPolicy,'no-referrer')
  assert.deepEqual(r.items.map(x=>[x.date,x.dateKind]),[[timestamp,'updated'],['',undefined],['',undefined]])
  assert.doesNotMatch(JSON.stringify(r),/HIDDEN|2026-/)
})
test('No request on unsupported source, empty input, pre-abort. Stop on malformed or redirected responses',async t=>{
  const mock=setup(t,url=>url.searchParams.get('query')==='oversize' ?
    new Response('x'.repeat(1600001)) : new Response('HIDDEN',{status:302,headers:{Location:'https://example.invalid/'}}))
  for(const [id,q,opts] of [['hn',''],['constructor','ABC'],['hn','a'.repeat(181)],['github','query',{signal:AbortSignal.abort()}]]){
    assert.deepEqual((await searchPublic(id,q,opts)).items,[])
  }
  assert.equal(mock.length,0)
  for(const q of ['bad','oversize']){
    const r=await searchPublic('hn',q)
    assert.equal(r.status,'unavailable')
    assert.doesNotMatch(r.message,/HIDDEN|example/)
  }
  assert.equal(mock.length,2)
})
test('A caller abort interrupts in-flight requests without another network visit',async t=>{
  const controller=new AbortController()
  const calls=setup(t,(_,init)=>new Promise((_,reject)=>{
    init.signal.addEventListener('abort',()=>reject(Error('abort')),{once:true})
    controller.abort()
  }))
  const r=await searchPublic('hn','search',{signal:controller.signal})
  assert.equal(calls.length,1)
  assert.match(r.message,/停止/)
})
test('Missing hits, throttling, and Stack Exchange backoff are distinct and cannot cause instant retries',async t=>{
  const calls=setup(t,url=>url.hostname==='api.stackexchange.com'?res({items:[question],backoff:5}):
    url.searchParams.get('query')==='missing'?res({hits:[]}):new Response('',{status:429}))
  assert.equal((await searchPublic('hn','missing')).status,'empty')
  assert.equal((await searchPublic('hn','blocked')).status,'blocked')
  assert.equal((await searchPublic('hn','again')).status,'blocked')
  const item=await searchPublic('stackoverflow','yield')
  assert.match(item.items[0].kind,/提问/)
  assert.equal((await searchPublic('stackoverflow','retry')).status,'blocked')
  assert.equal(calls.length,3)
})
