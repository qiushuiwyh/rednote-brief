import test from 'node:test'
import assert from 'node:assert/strict'
import {learn,pick,describe} from '../extension/interest.mjs'

const now=1_800_000_000_000, day=86_400_000
const card=(num,title,extra={})=>({
  id:num.toString(16).padStart(24,'0'),title,author:'测试作者',...extra
})
const adc=card(1,'ISSCC 新型 ADC 架构')
const gpu=card(2,'GPU 推理加速的测试方法')
const job=card(3,'芯片实习面试的一些体会')
const feedback=card(4,'校招求职交流')
const queue=[adc,gpu,job]
const first=(profile={},time=now)=>pick(queue,profile,1,time,'ADC，ISSCC，新型，架构')[0].id

test('同一组输入，主动反馈改变排序，重复不叠加，撤销恢复初始结果',()=>{
  const empty=Object.freeze({})
  assert.equal(first(empty),adc.id)
  const read=learn(empty,feedback,'read',now)
  assert.equal(first(read),job.id)
  const boosted=learn(read,feedback,'useful',now)
  assert.equal(first(boosted),job.id)
  assert.match(describe(boosted,now),/实习与就业/)
  assert.ok(pick(queue,boosted,1,now)[0].score>pick(queue,read,1,now)[0].score)
  assert.deepEqual(learn(boosted,feedback,'useful',now+day),boosted)
  assert.deepEqual(learn(boosted,feedback,'read',now+day),boosted)
  const undo=learn(boosted,feedback,'undo',now+day)
  assert.deepEqual(undo,{})
  assert.equal(first(undo),adc.id)
  assert.match(describe(undo,now+day),/暂无主动反馈/)
  assert.deepEqual(empty,{})
})

test('短暂停留、自动浏览和打开页面不影响偏好，手动跳过才降权',()=>{
  for (const action of ['dwell','auto','view',undefined,'open','__proto__']) {
    assert.deepEqual(learn({},feedback,action,now),{})
  }
  for (const meta of [{auto:true},{automated:true},{source:'auto'},{manual:false},{autoRead:true}]) {
    assert.deepEqual(learn({},{...feedback,...meta},'read',now),{})
  }
  const pre=pick(queue,{},3,now)
  const post=pick([adc,gpu,{...job,opened:true,dwellMs:100}],{},3,now)
  assert.deepEqual(pre.map(x=>x.score),post.map(x=>x.score))
  const skip=learn({},card(30,'ADC 噪声设计'),'skip',now)
  assert.equal(first(skip),gpu.id)
  assert.match(describe(skip,now),/少看ADC/)
  const lower=pick([adc],skip,1,now)[0]
  assert.ok(lower.score<pre[0].score)
  assert.ok(lower.reasons.some(reason=>reason.includes('降权')))
  assert.deepEqual(pick([job],learn({},job,'skip',now),1,now),[])
})

test('保留的仅有受限编号、时间与预设权重，丢弃隐私、伪造主题和意外指令',()=>{
  const row=card(88,'ADC 隐私文字',{author:'私密昵称',body:'疑似敏感内容 token=SECRET',ocr:'OCR9000'})
  const bad={SECRET:'昵称',[job.id]:{when:now,weights:{private:1},raw:'私密昵称'}}
  const saved=learn(bad,row,'read',now)
  assert.deepEqual(saved,{[row.id]:{when:now,weights:{adc:1}}})
  assert.doesNotMatch(JSON.stringify(saved),/SECRET|隐私|昵称|OCR9000/)
  assert.deepEqual(learn({},card(0,'实习',{id:'foreign-token'}),'read',now),{})
  assert.deepEqual(learn({},card(0,'随便看看'),'read',now),{})
  assert.equal(pick([card(44,'随便看看',{opened:true})],saved,3,now).length,0)
  assert.equal(pick([card(55,'GPU 自动点赞关注')],{},1,now).length,0)
})

test('衰减、到期、存储上限、截图编号',()=>{
  const note=card(42,'截图 1',{screen:true,id:'screen-'+job.id,ocr:'实习分享'})
  let p=learn({},note,'useful',now)
  assert.equal(first(p),job.id)
  const score=t=>pick([job],p,1,t)[0].score
  assert.ok(score(now)>score(now+30*day))
  assert.equal(first(p,now+90*day),adc.id)
  assert.deepEqual(learn(p,note,'view',now+90*day),{})
  for(let i=1;i<=260;i++) p=learn(p,card(i,'GPU 训练'),'read',now+i)
  assert.equal(Object.keys(p).length,256)
  assert.equal(p[adc.id],undefined)
  assert.ok(p[card(260,'').id])
})

test('近 30 天同一阅读范围去重，补正文或图片可再出现，与排除词和作者规则兼容',()=>{
  const seen={[adc.id]:{when:now,level:0}}
  const select=(row,time,mute='')=>pick([row],{},1,time,'',mute,seen)
  assert.equal(select(adc,now+29*day).length,0)
  assert.equal(select(adc,now+30*day).length,1)
  assert.equal(select({...adc,body:'正文内容'},now).length,1)
  assert.equal(select({...adc,ocr:'图片文字'},now).length,1)
  assert.equal(select({...adc,body:'说明'},now,'说明').length,0)
  assert.equal(select(adc,now+31*day,'@测试作者').length,0)
  const custom=card(99,'随笔')
  assert.equal(pick([custom],{},1,now,'@测试作者')[0].id,custom.id)
  assert.deepEqual(pick(queue,{},0,now),[])
})

test('相同新闻合并，不同版本保留，领域多样，结果可解释且不改动原始卡片',()=>{
  const original=Object.freeze(card(10,'重磅！ISSCC 2027 论文完整名单公布'))
  const copies=[original,{...original},card(11,'最新 ISSCC 2027 论文完整名单公布！')]
  const different=card(12,'ISSCC 2028 论文完整名单公布')
  const choices=pick([...copies,different,job],{},5,now)
  assert.deepEqual(choices.map(x=>x.id),[original.id,job.id,different.id])
  for(const x of choices){
    assert.ok(x.reasons.length && x.reasons.every(s=>typeof s==='string'))
    assert.ok(Array.isArray(x.topics) && Number.isFinite(x.score))
    assert.equal(x.author,original.author)
  }
  assert.equal(original.score,undefined)
})

test('连写会议年份与工具名能识别，低相关或同主题多次被跳过允许不推荐',()=>{
  const papers=card(15,'ICLR2027 结果公布')
  const tools=card(16,'Zotero 更新')
  const work=card(17,'Codex 使用小技巧')
  const preferences=learn({},card(18,'CCF-A 投稿'),'useful',now)
  const selected=pick([adc,papers,tools,work],preferences,4,now)
  assert.equal(selected[0].id,papers.id)
  assert.deepEqual(selected.map(x=>x.topics[0]),['CCF-A 与投稿','ADC / ISSCC','科研工具','工作效率'])
  const skipped=learn(learn({},card(19,'ADC 仿真'),'skip',now),card(20,'ISSCC2027'),'skip',now)
  assert.deepEqual(pick([adc],skipped,1,now,'ADC,ISSCC,架构,新型'),[])
})
