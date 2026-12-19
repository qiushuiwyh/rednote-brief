import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../extension/partner.mjs'
import {matchChoice} from '../extension/choices.mjs'

const status=catalog({
  models:[
    {id:'one',name:'One',efforts:['high','low','medium','other'],defaultEffort:'medium'},
    {id:'two',efforts:['low','high'],defaultEffort:'high'},
    {id:'two',efforts:['unknown']},{id:'gone',efforts:[]},{id:'--flag',efforts:['low']}
  ],
  efforts:['low','medium'],details:['brief','standard','detailed','bogus']
})

test('only known, selectable options survive catalog normalization',()=>{
  assert.deepEqual(status.models.map(m=>m.id),['one','two'])
  assert.deepEqual(status.models[0].efforts,['low','medium','high'])
  assert.deepEqual(status.details,['brief','standard','detailed'])
})

test('a remembered effort is scoped to the model, not the detail',()=>{
  const prefs={topicEfforts:{one:'low',two:'medium'},topicDetail:'detailed'}
  assert.equal(matchChoice(status,{...prefs,topicModel:'one'},'high').effort,'low')
  const result=matchChoice(status,{...prefs,topicModel:'two'},'low')
  assert.equal(result.effort,'high')
  assert.equal(result.detail,'detailed')
  assert.equal(matchChoice(status,{topicEffort:'high'}).effort,'high')
})

test('stale model and detail are never sent, legacy helper omits both',()=>{
  const prefs={topicModel:'removed',topicDetail:'long',topicEffort:'unsupported'}
  const current=matchChoice(status,prefs)
  assert.deepEqual([current.model,current.effort,current.detail],['one','medium','standard'])
  const legacy=matchChoice(catalog({}),prefs)
  assert.deepEqual([legacy.model,legacy.effort,legacy.detail],[undefined,'low',undefined])
})
