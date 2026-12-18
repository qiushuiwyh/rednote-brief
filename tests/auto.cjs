// Run only in a disposable Chrome profile. All web requests are fulfilled by
// these synthetic fixtures or blocked. No native host or user account is used.
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require('playwright')
const extension = path.resolve(__dirname,'../extension')
const site = 'https://www.xiaohongshu.com'
const id = ch => ch.repeat(24)
const note = ch => '/explore/'+id(ch)
const me = '<a href="/user/profile/test">我</a>'
const challenge = '<div class="login-modal"><button>登录</button></div>'
function card(ch,title,more='',host='') {
  return '<section class="note-item"><a hidden href="'+host+note(ch)+'"></a><a class="cover" href="'+host+note(ch)+'?xsec_token=TEST_ONLY">查看</a>'+
     '<div class="title">'+title+'</div><div class="footer"><span class="name">合成作者</span></div>'+more+'</section>'
}
const home = [
  card('1','ADC 功耗测试'),card('1','同一条笔记重复出现'),
  card('2','GPU 实验周记'),card('3','ICML 截稿提醒'),card('4','实习岗位'),
  card('5','ISSCC 已读'),card('6','ISSCC 已推送'),
  card('7','ADC 推广','<span class="ad-tag">广告</span>'),
  card('8','ADC 排除词'),card('9','ADC 站外链接','',site+'.invalid'),
  card('a','重磅！ADC 功耗测试')
].join('')
function detail(ch) {
  return '<div id="noteContainer"><div id="detail-title">文章 '+ch+'</div>'+
    '<div id="detail-desc">合成正文 '+ch+'。arXiv: 2601.12345 '+
    '<a href="https://github.com/example/test?token=TEST_ONLY#demo">仓库</a>'+
    '<a href="https://github.com.invalid/example">伪装域名</a>'+
    '<a href="https://doi.org/10.123/test#demo">参考文献</a></div>'+
    '<div class="comments-container">不可复制的评论</div></div>'
}

async function test() {
  const ctx = await chromium.launchPersistentContext('',{
    channel:'chromium',headless:true,executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--disable-gpu','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND',
          '--disable-extensions-except='+extension,'--load-extension='+extension]
  })
  try {
    const unexpected=[], requests=[], errors=[]
    let scenario=''
    await ctx.route(/^https?:/i, async route=>{
      const req=route.request(), url=new URL(req.url())
      let body
      if (req.method()==='GET' && url.origin===site && req.resourceType()==='document') {
        requests.push(url.pathname)
        if (url.pathname==='/explore') {
          body=(scenario==='locked' ? challenge : '')+(scenario==='unknown' ? '' : me)+home
        } else if (/^\/explore\/[0-9a-f]{24}$/.test(url.pathname)) {
          if(!url.searchParams.has('xsec_token') && scenario!=='feedback') unexpected.push('hidden card selected')
          body=scenario==='blocked-detail' || (scenario==='blocked-next' && url.pathname===note('2')) ? challenge : detail(url.pathname.at(-1))
        }
      }
      if (body===undefined) {
        if (url.origin!==site || url.pathname!=='/favicon.ico') unexpected.push(url.origin+url.pathname)
        return route.abort()
      }
      return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8">'+body})
    })
    const ui=ctx.pages()[0]
    ui.setDefaultTimeout(6000)
    ui.on('pageerror',error=>errors.push(error.message))
    await ui.goto('chrome://extensions')
    const ext=ui.locator('extensions-item').filter({hasText:'Rednote Brief'}).first()
    const extId=await ext.getAttribute('id')
    await ui.goto('chrome-extension://'+extId+'/index.html')
    await ui.bringToFront()
    // A navigation initiated directly by chrome.tabs.create may start before
    // Playwright attaches. Start the same background tab blank, wait for its
    // interception rules, then navigate it. Real injection and reads are intact.
    await ui.exposeFunction('awaitFixtureTab', async ()=>{
      const tab=ctx.pages().find(p=>p!==ui && p.url()==='about:blank') ||
        await ctx.waitForEvent('page',{timeout:3000})
      await tab.evaluate(()=>document.readyState)
    })
    await ui.evaluate(()=>{
      const create=chrome.tabs.create.bind(chrome.tabs)
      chrome.tabs.create=async opts=>{
        const tab=await create({...opts,url:'about:blank'})
        await window.awaitFixtureTab()
        return chrome.tabs.update(tab.id,{url:opts.url})
      }
    })
    const allowed=await ui.evaluate(async ({site,key})=>{
      const {allowCard}=await import(chrome.runtime.getURL('batch.mjs'))
      const path='/explore/'+key
      return [site+path+'?xsec_token=TEST_ONLY',site+'.invalid'+path,'https://a@www.xiaohongshu.com'+path,
        site+path+'a',site+'/user/profile/'+key,site+'/explore/'+'2'.repeat(24)].map(url=>allowCard(url,key))
    },{site,key:id('1')})
    assert.deepEqual(allowed,[true,false,false,false,false,false])

    const fresh={when:Date.now(),level:0}
    const initial={topics:'ADC,GPU,ICML',profile:{},seen:{[id('5')]:fresh},presented:{[id('6')]:fresh},mute:'排除词',learning:true,daily:true}
    async function run(which,overrides={}) {
      scenario=which
      requests.length=0
      const prefs={...initial,...overrides}
      const result=await ui.evaluate(async prefs=>{
        const {batch}=await import(chrome.runtime.getURL('batch.mjs'))
        await chrome.storage.local.set(prefs)
        const mutations=[]
        const watch=(changes,area)=>{
          if (area==='local') mutations.push(...Object.keys(changes))
        }
        chrome.storage.onChanged.addListener(watch)
        try {
          const out=await batch('fixture000001')
          return {out,mutations,local:await chrome.storage.local.get(Object.keys(prefs)),
            session:await chrome.storage.session.get('autoTabs'),
            remaining:(await chrome.tabs.query({url:'https://www.xiaohongshu.com/*'})).length}
        } finally { chrome.storage.onChanged.removeListener(watch) }
      },prefs)
      assert.deepEqual(result.local,prefs,'自动任务不得写入学习或已读记录')
      assert.deepEqual(result.mutations,[])
      assert.deepEqual(result.session.autoTabs||[],[])
      assert.equal(result.remaining,0,'自动生成的后台标签页应被清理')
      assert.deepEqual(unexpected,[])
      assert.doesNotMatch(JSON.stringify(result.out),/TEST_ONLY|xsec_token|不可复制|\.invalid/)
      return result.out
    }

    const paused=await run('paused',{daily:false})
    assert.equal(paused.status,'empty')
    assert.deepEqual(requests,[])

    const success=await run('ok')
    assert.equal(success.status,'ok',success.reason)
    assert.equal(success.feedCount,8)
    assert.equal(success.items.length,3)
    assert.deepEqual(requests,['/explore',note('1'),note('2'),note('3')])
    assert.deepEqual(success.items.map(r=>r.id),['1','2','3'].map(id))
    for (const item of success.items) {
      assert.ok(item.body.includes('合成正文 '+item.id[0]))
      assert.ok(item.reasons.length)
      assert.deepEqual([...item.references].sort(),[
        'https://arxiv.org/abs/2601.12345','https://doi.org/10.123/test','https://github.com/example/test'])
    }

    assert.equal(success.budget,30)
    assert.equal(typeof success.items[0].brief.value,'string')
    const byBody=await run('muted-body',{mute:'排除词，合成正文',budget:15})
    assert.equal(byBody.status,'empty')
    assert.equal(byBody.budget,15)
    assert.deepEqual(byBody.items,[])
    const muted=await run('empty',{mute:'ADC，GPU，ICML，实习，ISSCC'})
    assert.equal(muted.status,'empty')
    assert.deepEqual(requests,['/explore'])

    for(const [scenario,reason,paths] of [
      ['locked',/登录|验证/,['/explore']],
      ['blocked-detail',/登录|验证/,['/explore',note('1')]],
      ['blocked-next',/登录|验证/,['/explore',note('1'),note('2')]],
      ['unknown',/未确认登录/,['/explore']]
    ]){
      const out=await run(scenario)
      assert.equal(out.status,'error')
      assert.match(out.reason,reason)
      assert.deepEqual(out.items,[])
      assert.deepEqual(requests,paths,'只允许等待本页渲染，不能重新加载或继续访问下一篇')
    }
    // Challenge the service worker directly. Even a foreground tab reporting
    // engagement must not count while it is assigned to a background batch.
    // An untagged positive control makes a disconnected worker fail this test.
    scenario='feedback'
    requests.length=0
    const control=await ctx.newPage()
    await control.goto(site+note('1'))
    await control.bringToFront()
    const feedback=await ui.evaluate(async key=>{
      const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
      const send=()=>chrome.scripting.executeScript({
        target:{tabId:tab.id},args:[key],
        func:async id=>chrome.runtime.sendMessage({op:'engaged',id,title:'ADC 功耗测试',body:'实验记录'}).catch(()=>false)
      })
      await chrome.storage.session.set({autoTabs:[tab.id]})
      await send()
      const tagged=await chrome.storage.local.get(['profile','seen'])
      await chrome.storage.session.set({autoTabs:[]})
      await send()
      const untagged=await chrome.storage.local.get(['profile','seen'])
      return {tagged,untagged}
    },id('1'))
    assert.deepEqual(feedback.tagged,{profile:initial.profile,seen:initial.seen})
    assert.ok(feedback.untagged.profile[id('1')] && feedback.untagged.seen[id('1')])
    assert.deepEqual(requests,[note('1')])
    assert.deepEqual(unexpected,[])
    await control.close()
    assert.deepEqual(errors,[])
    console.log('PASS · 自动精读上限、去重、正文、来源、暂停、登录保护、不重试、无反馈写入')
  } finally {
    await ctx.close()
  }
}
test().catch(error=>{console.error(error);process.exitCode=1})
