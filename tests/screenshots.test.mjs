import test from 'node:test'
import assert from 'node:assert/strict'
import {parseScreens} from '../extension/screenshots.mjs'
import {merge,packet} from '../extension/core.mjs'
test('同一张图合并，保留截图证据类型，不生成虚假链接',async()=>{
  const doc='# 小红书截图速读\n\n## 截图 2\n\n```text\n图中信息\n```\n'
  const rows=merge([],await parseScreens(doc+doc))
  assert.equal(rows.length,1)
  const copy=packet(rows)
  assert.match(copy,/图中信息/)
  assert.match(copy,/截图 2/)
  assert.doesNotMatch(copy,/xiaohongshu.com|screen-/)
})
