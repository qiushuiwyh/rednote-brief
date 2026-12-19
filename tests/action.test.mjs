import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

test('工具栏点击只新开关联搜索，不检查或覆盖当前页',async t=>{
  const manifest=JSON.parse(await readFile(new URL('../extension/manifest.json',import.meta.url),'utf8'))
  assert.equal(manifest.action.default_popup,undefined)
  const taps=[],opened=[]
  const ignored={addListener(){}}
  globalThis.chrome={
    action:{onClicked:{addListener:fn=>taps.push(fn)}},
    runtime:{onConnect:ignored,onMessage:ignored,getURL:path=>'chrome-extension://test/'+path},
    tabs:{create:async props=>opened.push(props)},
    storage:{local:{setAccessLevel(){}}}
  }
  t.after(()=>{delete globalThis.chrome})
  await import('../extension/'+manifest.background.service_worker)
  assert.equal(taps.length,1)
  assert.equal(opened.length,0)
  const current={get url(){assert.fail('普通点击不应读取标签页地址')}}
  for(let i=0;i<2;i++)await taps[0](current)
  assert.deepEqual(opened,[{url:'chrome-extension://test/search.html'},{url:'chrome-extension://test/search.html'}])
})
