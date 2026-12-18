import test from 'node:test'
import assert from 'node:assert/strict'
import {readingPlan} from '../extension/reading.mjs'
import {packet} from '../extension/core.mjs'
const row=(seconds,eligible=true)=>({brief:{summary:'摘句',value:'用途',seconds,eligible}})
test('先保留首条，可跳过超时的次条，余量给短条',()=>{
  const list=[row(16),row(16),row(10),row(9)]
  const plan=readingPlan(list,30)
  assert.deepEqual(plan.visible,[list[0],list[2]])
  assert.deepEqual(plan.later,[list[1],list[3]])
  assert.equal(plan.total,26)
  assert.equal(readingPlan(list,15).total,16)
  assert.equal(readingPlan(list,60).visible.length,3)
  assert.equal(readingPlan([row(4),row(3)],15).visible.length,1)
})
test('无材料可不推荐；非法预算恢复 30 秒',()=>{
  const plan=readingPlan([{},row(5,false),row(0),row(null)],-1)
  assert.equal(plan.visible.length,0)
  assert.equal(plan.skipped,4)
  assert.equal(plan.budget,30)
  const prompt=packet([{title:'标题',body:'内容'}],15)
  assert.match(prompt,/15 秒.*最多 1 条/)
  assert.match(prompt,/讲了什么.*对你有什么用/)
})
