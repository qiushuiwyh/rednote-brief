import {test} from 'node:test'
import assert from 'node:assert/strict'
import {publication} from '../extension/publication.mjs'

test('publication format keeps days intact and converts only unambiguous clock times',()=>{
  assert.equal(publication({date:'2026-12-01'}).text,'发布于 2026-12-01')
  assert.equal(publication({date:'2026-11-30T20:10:00Z'}).text,'发布于 2026-12-01 04:10')
  assert.equal(publication({date:'2026-12-01T04:10:01+08:00'}).text,'发布于 2026-12-01 04:10')
  for (const date of ['2026-02-29','2026-11-01T08:45',0,null,'',undefined])
    assert.deepEqual(publication({date}),{text:'发布时间未知'})
})
test('repository creation and article updates are not published posts',()=>{
  assert.equal(publication({date:'2026-02-14',dateKind:'created'}).text,'创建于 2026-02-14')
  assert.equal(publication({date:'2026-02-14',dateKind:'updated'}).text,'更新于 2026-02-14')
  assert.equal(publication({platform:'wiki'}).text,'更新时间未知')
  assert.equal(publication({kind:'GitHub 仓库简介'}).text,'创建时间未知')
})
