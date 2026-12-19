// Optional Playwright smoke test. The test profile is disposable, both page bodies
// are synthetic, and all HTTP(S) requests are intercepted locally.
const {chromium} = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const root = path.resolve(__dirname,'../extension')
const origin = 'https://www.xiaohongshu.com'
const id = '1'.repeat(24)
const link = origin+'/explore/'+id
function card(c,title='',style='') {
  return '<section class="note-item" '+style+'><a class="cover" href="/explore/'+c.repeat(24)+'?xsec_token=FAKE">图</a>'+
    '<div class="footer"><div class="title"><span>'+title+'</span></div><div class="name">作者'+c+'</div></div></section>'
}
const feed = card('1','科研中的 Agent 实验')+card('1','重复')+card('2','读懂模拟电路')+card('3','AI Infra 周记')+
  card('4','徒步清单')+card('5')+card('6','隐藏','hidden')+card('7','展示','style="display:none"')
const detail = '<div id="noteContainer"><div class="author-wrapper"><div class="name">作者1</div></div>'+
  '<div id="detail-title">科研中的 Agent 实验</div><div id="detail-desc">对比了两组实验。&lt;img src=x&gt;'+
  ' https://example.org/?xsec_token=FAKE</div><div class="comments-container">不应复制的评论</div></div>'
async function run() {
  const {readPage,locateCard}=await import('../extension/reader.mjs')
  const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,
    executablePath:process.env.CHROME_BIN || undefined,args:['--disable-gpu','--disable-background-networking',
      '--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND','--disable-extensions-except='+root,'--load-extension='+root]})
  try {
    await ctx.route(/^https?:/,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:r.request().url()===link?detail:feed}))
    const popup=ctx.pages()[0]
    popup.setDefaultTimeout(5000)
    const errors=[]
    popup.on('pageerror',e=>errors.push(e.message))
    await popup.goto('chrome://extensions')
    const ext=popup.locator('extensions-item').filter({hasText:'半刻'}).first()
    const extId=await ext.getAttribute('id')
    const url='chrome-extension://'+extId+'/index.html'
    const web=await ctx.newPage()
    await web.goto(origin+'/explore')
    assert.equal((await web.evaluate(readPage)).items.length,6)
    assert.equal(await web.evaluate(locateCard,id),true)
    await web.evaluate(()=>document.body.insertAdjacentHTML('afterbegin','<div class="login-modal">登录</div>'))
    assert.match((await web.evaluate(readPage)).error,/登录/)
    await web.goto(origin+'/notification')
    assert.ok((await web.evaluate(readPage)).error)
    await web.goto('https://www.xiaohongshu.com.invalid/explore')
    assert.ok((await web.evaluate(readPage)).error)
    await web.goto(origin+'/explore')
    await popup.setViewportSize({width:428,height:600})
    await popup.goto(url)
    await popup.bringToFront()
    await popup.waitForSelector('#list .empty h1')
    const snap=async name=>{
      if(process.env.SHIDU_SHOTS) await popup.screenshot({path:path.join(process.env.SHIDU_SHOTS,name+'.png')})
    }
    await snap('empty')
    // A background tab cannot actually grant activeTab. Only the tab selection
    // and injection boundary are substituted, using the real page reader above.
    await popup.exposeFunction('readFixture',async()=>await web.evaluate(readPage))
    const inject=()=>popup.evaluate(()=>{
      chrome.tabs.query=async()=>[{url:'https://www.xiaohongshu.com/explore',id:10}]
      chrome.scripting.executeScript=async()=>[{result:await window.readFixture()}]
    })
    await inject()
    await popup.click('#scan')
    await popup.waitForSelector('#list article')
    assert.equal(await popup.locator('#list article').count(),3)
    assert.match(await popup.innerText('#more'),/1 条无标题/)
    await snap('triage')
    await web.goto(link)
    await popup.click('#scan')
    await popup.waitForSelector('b.read')
    await popup.reload()
    await popup.waitForSelector('b.read')
    assert.equal(await popup.locator('#list img').count(),0)
    assert.equal(await popup.locator('#list article').count(),3)
    await snap('read')
    await popup.click('#copy')
    await popup.waitForFunction(()=>document.querySelector('#status').innerText.includes('已复制'))
    const download=popup.waitForEvent('download')
    await popup.click('#save')
    const payload=await fs.readFile(await (await download).path(),'utf8')
    assert.match(payload,/对比了两组实验/)
    assert.match(payload,/仅标题/)
    assert.doesNotMatch(payload,/FAKE|xsec_token|不应复制的评论|徒步清单|重复/)
    await popup.locator('#list button').first().click()
    await popup.waitForFunction(()=>document.querySelectorAll('#list article').length===2)
    await popup.click('#clear')
    await popup.waitForSelector('#list .empty h1')
    assert.deepEqual(await popup.evaluate(()=>chrome.storage.session.get(null)),{})
    const opened=ctx.waitForEvent('page')
    await popup.click('#import')
    const desk=await opened
    desk.setDefaultTimeout(5000)
    await desk.waitForSelector('#help')
    assert.ok(await desk.isHidden('#readerPages'))
    await desk.setInputFiles('#files',{name:'list.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify([{id:'9'.repeat(24),title:'科研实验'}]))})
    await desk.waitForSelector('#list article')
    await desk.click('#mark')
    await desk.waitForSelector('#list .empty h1')
    await desk.reload()
    await desk.waitForSelector('#list .empty h1')
    await desk.locator('summary').first().click()
    await desk.click('#forget')
    await desk.waitForSelector('#list article')
    await desk.click('#clear')
    await desk.waitForSelector('#list .empty h1')
    // Explicit reader page. Use real tabs and scripting against local fixtures,
    // without redirecting a normal popup or changing a saved source preference.
    const reader=await ctx.newPage()
    reader.on('pageerror',e=>errors.push(e.message))
    reader.setDefaultTimeout(5000)
    await reader.setViewportSize({width:355,height:810})
    await web.goto(origin+'/notification')
    await reader.goto(url+'#reader')
    await reader.waitForSelector('#openFeed')
    assert.ok(await reader.isHidden('#scan'))
    // Chrome can start the first navigation of a tabs.create URL before
    // Playwright attaches. Capture that request and route a controlled tab.
    await reader.evaluate(()=>{
      chrome.tabs.create=async options=>{window.requestedFeed=options.url}
    })
    await reader.click('#openFeed')
    assert.equal(await reader.evaluate(()=>window.requestedFeed),origin+'/explore')
    const target=await ctx.newPage()
    await target.goto(origin+'/explore')
    await target.waitForSelector('.note-item .title')
    assert.equal(await target.locator('.note-item').count(),8)
    await reader.bringToFront()
    await reader.click('#refreshPages')
    await reader.waitForSelector('#scan')
    assert.equal(await reader.locator('#readerTarget option').count(),1)
    assert.equal(await reader.evaluate(()=>document.documentElement.scrollWidth),355)
    assert.deepEqual(await reader.evaluate(()=>chrome.storage.session.get(null)),{})
    await reader.click('#scan')
    await reader.waitForSelector('#list article')
    assert.equal(await reader.locator('b.read').count(),0)
    await web.goto(link)
    await reader.click('#refreshPages')
    await reader.waitForFunction(()=>document.querySelector('#readerTarget').length===2)
    const detailId=await reader.locator('#readerTarget option',{hasText:'笔记'}).getAttribute('value')
    await reader.selectOption('#readerTarget',detailId)
    // A scheduled search that takes over the selected tab must block reading.
    await reader.evaluate(id=>chrome.storage.session.set({autoTabs:[Number(id)]}),detailId)
    await reader.click('#scan')
    await reader.waitForFunction(()=>document.querySelector('#status').textContent.includes('页面已变化'))
    assert.equal(await reader.locator('#readerTarget option').count(),1)
    assert.equal(await reader.locator('b.read').count(),0)
    await reader.evaluate(()=>chrome.storage.session.remove('autoTabs'))
    await reader.click('#refreshPages')
    await reader.selectOption('#readerTarget',detailId)
    await reader.click('#scan')
    await reader.waitForSelector('b.read')
    await reader.click('#clear')
    await reader.waitForSelector('#list .empty h1')
    await reader.close()
    await target.close()
    // Simulate restored session cards, including a note whose only useful text was in a picture.
    await popup.evaluate(async id=>{
      const {cardFor}=await import(chrome.runtime.getURL('cards.mjs'))
      const row={id,title:'加速实验',ocr:'图 3 / 6 识字 · 固定并发数后，实测延迟降低 10%。'}
      await chrome.storage.local.set({learning:false,lastResult:{at:Date.now(),count:1,total:30}})
      await chrome.storage.session.set({latest:[{id,title:row.title,brief:cardFor(row)}]})
    },id)
    await popup.reload()
    await popup.waitForSelector('#reading .quick')
    assert.match(await popup.innerText('#reading'),/图片第 3 页/)
    assert.match(await popup.innerText('#reading'),/对你有什么用/)
    await popup.click('[data-seconds="15"]')
    assert.equal((await popup.evaluate(()=>chrome.storage.local.get('budget'))).budget,15)
    await popup.evaluate(()=>chrome.storage.local.set({lastResult:{at:Date.now()-90000000,count:1,total:30}}))
    await popup.reload()
    await popup.waitForSelector('#list .empty h1')
    assert.equal(await popup.locator('#reading').isVisible(),false)
    assert.deepEqual(errors,[])
    console.log('PASS · 本地模拟页面、渲染、去重、正文补全、复制、导出、跳过与清空')
  }finally{await ctx.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
