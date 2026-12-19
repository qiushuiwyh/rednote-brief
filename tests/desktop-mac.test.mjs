import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {parseGoogleResults} from '../extension/google.mjs'
function desktop(){
  const prefs=new Map(),calls=[]
  const ctx={URL,localStorage:{getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)},
    window:{webkit:{messageHandlers:{halftick:{postMessage:async f=>{calls.push(f);return {ok:true,entries:[]}}}}}}}
  runInNewContext(readFileSync(new URL('../mac/desktop/desktop.js',import.meta.url),'utf8'),ctx)
  return {app:ctx.halftickDesktop,calls}
}
test('Desktop keeps site results separate and rejects invalid result links',()=>{
  const {app}=desktop()
  const entries=['https://x.com/user/status/123','https://x.com/not-a-post','https://x.com.other.org/user/status/147',
    'https://www.xiaohongshu.com/explore/abc','https://www.xiaohongshu.com/user/profile/abc',
    'https://zhuanlan.zhihu.com/p/456','https://www.zhihu.com/question/42','https://www.zhihu.com/people/foo',
    'https://www.zhihu.com.evil.org/question/123','http://127.0.0.1/p/123'].map(url=>({url,title:'Example post',snippet:'This public example has enough characters.'}))
  const rows=parseGoogleResults('','',entries)
  for(const [platform,n] of [['x',1],['xhs',1],['zhihu',2]]){
    const kept=app.filter(platform,rows)
    assert.equal(kept.length,n)
    assert.ok(kept.every(r=>r.platform===platform&&r.coverage==='excerpt'))
  }
})
test('One request per selection. No silent provider fallback or Codex use.',async()=>{
  const {app,calls}=desktop()
  const c=new AbortController()
  await app.search('x','test',c.signal,parseGoogleResults)
  app.select('Bing')
  await app.search('zhihu','test',c.signal,parseGoogleResults)
  await app.search('google','test',c.signal,parseGoogleResults)
  c.abort()
  await app.search('xhs','test',c.signal,parseGoogleResults)
  assert.deepEqual(calls.map(r=>[r.type,r.query]),[['search','site:x.com test'],['bing','site:zhihu.com test'],['search','test']])
})
