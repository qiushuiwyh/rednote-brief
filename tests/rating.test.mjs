import {test} from 'node:test'
import assert from 'node:assert/strict'
import {curate} from '../extension/relevance.mjs'

const post=(id,title,body,extra={})=>({
  id:String(id),platform:'zhihu',demo:true,coverage:'body',title,body,...extra
})
const topic='注意力管理'
const method=post(1,'注意力管理实验','注意力管理实验里，我先关闭群聊通知，只保留紧急联系人的提醒，然后记录每个时段被打断的次数。')
const example=post(2,'睡前少刷一会儿','为了减少睡前分心，我把阅读清单限制在三篇，第二天只记下真正用过的一条信息。',{platform:'x'})
const rate=(item,settings={})=>curate([item],{topic,...settings}).picks[0].rating
const points=(rating,name)=>rating.parts.find(p=>p.name===name)?.points

test('分项可加，固定五分一档。空偏好不丢分，中文数量词也能识别',()=>{
  const first=rate(method)
  assert.equal(first.score,95)
  assert.deepEqual(first,rate(method,{focus:'  '}))
  assert.deepEqual(first.parts.map(p=>p.max),[50,30,20])
  assert.equal(rate(example).score,75)
  assert.equal(rate({...example,body:example.body.replace('三篇','3篇')}).score,75)
  for(const focus of ['','睡前阅读']){
    const result=curate([example,method],{topic,focus})
    assert.equal(result.picks.length,2)
    for(const {rating:{score,parts}} of result.picks){
      assert.equal(score,parts.reduce((s,p)=>s+p.points,0))
      assert.equal(100,parts.reduce((s,p)=>s+p.max,0))
      assert.ok(parts.every(p=>p.reason&&p.name&&p.points<=p.max&&p.points>=0&&p.points%5===0))
      assert.equal(score%5,0)
    }
  }
})

test('命中设备条件的内容优先，不暴露关注词或因流量和外部评分改变推荐分',()=>{
  const a=post(1,'KV Cache on one GPU','On a single GPU the KV cache used only 2 GB of memory.')
  const b=post(2,'KV Cache 实测','多卡训练时，KV Cache 的显存占用记录为 12GB。')
  const query={topic:'KV Cache',focus:'手头只有一张显卡 PRIVATE',interests:'PRIVATE2'}
  const out=curate([b,a],query)
  assert.deepEqual(out.picks.map(p=>p.id),['1','2'])
  assert.deepEqual(out.picks.map(p=>points(p.rating,'关注条件')),[15,0])
  assert.match(out.picks[1].rating.parts[1].reason,/不符/)
  assert.doesNotMatch(JSON.stringify(out.picks),/PRIVATE/)
  assert.deepEqual(out.picks[0].rating,rate({...a,popularity:1e9,rating:{score:1}},query))
  assert.deepEqual(out.picks[1].rating,rate(b,query))
})

test('节选、识字、提问与不确定表述都保留原因',()=>{
  const short=rate({...method,coverage:'excerpt'})
  const image=rate({...method,body:'',ocr:method.body})
  assert.ok(rate(method).score>short.score&&short.score>image.score)
  assert.match(image.parts.at(-1).reason,/识字/)
  const issue=rate({...method,kind:'问题'})
  assert.ok(points(issue,'内容具体度')<points(rate(method),'内容具体度'))
  assert.match(issue.parts[1].reason,/问题记录/)
  assert.match(rate({...method,body:'没记错的话，'+method.body}).parts[1].reason,/不确定/)
})

test('先兼顾来源多样性，按分数降序展示，引用编号从最终首条开始',()=>{
  const list=[
    post(1,'注意力管理与通知','注意力管理实验固定了时长，每天记录对照组被打断 3 次。'),
    post(2,'注意力管理与打断','注意力管理可以先关闭弹窗，再记录编程期间的中断次数。'),
    post(3,'注意力管理与工时','注意力管理也可以对比午休后和清晨完成项目的差别。'),
    post(4,'注意力管理与会议','注意力管理需要关闭通知，集中回复群聊。',{platform:'x'})
  ]
  const out=curate(list,{topic,limit:3})
  assert.deepEqual(out.picks.map(p=>p.rating.score),[100,95,90])
  assert.ok(out.picks.some(p=>p.platform==='x'))
  assert.equal(out.picks[0].id,list[0].id)
  assert.match(out.advice.text,/打断/)
  assert.equal(out.advice.text,curate([list[0]],{topic}).advice.text)
  assert.deepEqual(out.advice.refs,[1])
  assert.deepEqual(out.picks,curate(list,{topic,limit:3}).picks)
})

test('名词查询优先解释，行动查询优先方法；仅提及术语、个人感受和推测不等价',()=>{
  const notes=[
    post(1,'KV cache / background','The article mentions a gap between volatile KV cache and permanent weights.'),
    post(2,'KV cache / proposal','I am thinking about having a distributed KV cache for fault tolerance.'),
    post(3,'KV cache / definition','The paged KV cache stores keys and values from previous tokens for later reuse.'),
    post(4,'KV cache / feedback','I am very impressed with the KV cache optimizations announced in the launch.'),
    post(5,'KV cache / 使用方法','先固定测试输入，再调整 KV cache 上限，记录相同负载下的吞吐变化。')
  ]
  const results=intent=>curate(notes,{topic:'KV cache',intent}).picks
  const concept=results('concept'),howto=results('howto')
  const score=(picks,id)=>picks.find(p=>p.id===String(id)).rating.score
  assert.equal(concept[0].id,'3')
  assert.equal(howto[0].id,'5')
  assert.ok(score(concept,3)>score(concept,1))
  assert.ok(score(concept,1)>score(concept,2))
  assert.ok(score(concept,1)>score(concept,4))
  assert.match(concept[0].rating.parts[0].reason,/机制/)
  assert.match(howto[0].rating.parts[0].reason,/操作/)
  assert.equal(score(concept,4),score(concept,2)) // Genuine ties stay ties.
})
