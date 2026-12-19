// Navigate from the actual single-action launcher through the opt-in path.
// An isolated extension profile, with no account or external pages needed.
const {chromium}=require('playwright')
const path=require('node:path')
const assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')

async function run(){
  const dir=path.resolve(__dirname,'../extension')
  const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,
    executablePath:process.env.CHROME_BIN||undefined,deviceScaleFactor:2,
    args:['--disable-background-networking','--disable-gpu','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except='+dir,'--load-extension='+dir]})
  try{
    ctx.setDefaultTimeout(5500)
    const requests=[],errors=[]
    await ctx.route(/^https?:/,route=>{requests.push(route.request().url());return route.abort()})
    const ui=ctx.pages()[0]
    await ui.goto('chrome://extensions')
    const id=await ui.locator('extensions-item').filter({hasText:'半刻'}).first().getAttribute('id')
    const root='chrome-extension://'+id+'/'
    ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)))
    const popup=await ctx.newPage()
    await popup.setViewportSize({width:336,height:220})
    await popup.emulateMedia({colorScheme:'dark'})
    await popup.goto(root+'launcher.html')
    await popup.waitForSelector('#search')
    assert.deepEqual(await popup.locator('main button:visible b').allTextContents(),['关联搜索'])
    assert.equal(await popup.locator('#read').count(),0)
    assert.ok(!(await popup.innerText('body')).includes('小红书'))
    const out=process.env.HALFTICK_SHOTS
    if(out)await popup.locator('body').screenshot({path:path.join(out,'launcher.png')})
    const searchReady=ctx.waitForEvent('page')
    await popup.click('#search')
    const search=await searchReady
    await search.waitForURL(root+'search.html')
    await search.waitForSelector('#topic')
    const request='帮我精读小红书里的帖子'
    const offer=search.locator('#readerOffer')
    assert.equal(await offer.isVisible(),false)
    await search.fill('#topic',request)
    assert.equal(await offer.isVisible(),true)
    assert.ok(await search.isVisible('#submit'))
    for(const width of [320,375,960]){
      await search.setViewportSize({width,height:720})
      assert.equal(await search.evaluate(()=>document.body.scrollWidth-innerWidth),0)
    }
    if(out)await search.locator('#ask').screenshot({path:path.join(out,'offer.png')})
    await search.fill('#topic','小红书上有哪些英语精读帖子')
    assert.equal(await offer.isVisible(),false)
    await search.fill('#topic',request)
    await search.press('#topic','Enter')
    assert.ok(await offer.evaluate(el=>document.activeElement===el))
    assert.deepEqual(requests,[])
    assert.equal(ctx.pages().filter(p=>p.url().includes('#reader')).length,0)
    const tabReady=ctx.waitForEvent('page')
    await offer.click()
    const reader=await tabReady
    await reader.waitForURL(root+'index.html#reader')
    await reader.waitForSelector('#openFeed')
    assert.deepEqual(await reader.evaluate(()=>chrome.storage.session.get(null)),{})
    assert.deepEqual(await search.evaluate(()=>chrome.storage.local.get('topicSources')),{})
    await reader.close()
    await search.evaluate(()=>chrome.storage.local.set({topicSources:['xhs']}))
    await search.reload()
    await search.waitForSelector('#topic')
    await search.fill('#topic','如何做好时间管理')
    assert.equal(await offer.isVisible(),false)
    await search.goto(root+'launcher.html')
    assert.deepEqual(await search.locator('button:visible b').allTextContents(),['关联搜索'])
    await search.goto(pathToFileURL(path.resolve(__dirname,'../关联搜索.html')).href)
    await search.fill('#topic',request)
    assert.equal(await offer.isVisible(),false)
    assert.deepEqual(errors,[])
    assert.deepEqual(requests,[])
    console.log('PASS · 单一常驻入口、精读意图、无自动读取、选择不变、窄屏与网页版')
  }finally{await ctx.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
