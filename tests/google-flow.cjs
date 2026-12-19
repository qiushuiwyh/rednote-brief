// Only synthetic pages. Test both the packaged website and the real extension
// message boundary. No user profile, search account or native host is used.
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const question='如何做好注意力管理？'
const title='注意力管理实验'
const snippet='2026年3月8日 — 为了做好注意力管理，先关闭群聊通知，再记录每个工作时段被打断的次数。'
const href='https://www.example.org/reading/attention'

async function run(){
 const dir=path.resolve(__dirname,'../extension')
 const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,executablePath:process.env.CHROME_BIN||undefined,
   args:['--disable-background-networking','--disable-gpu','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND',
     '--disable-extensions-except='+dir,'--load-extension='+dir]})
 try{
  const requests=[],errors=[]
  ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)))
  await ctx.route(/^https?:/,async route=>{
    requests.push(route.request().url())
    await route.fulfill({contentType:'text/html',body:'<!doctype html><title>Test only</title>'})
  })
  const ui=ctx.pages()[0]
  await ui.goto('chrome://extensions')
  const id=await ui.locator('extensions-item').filter({hasText:'半刻'}).first().getAttribute('id')
  const root='chrome-extension://'+id+'/'
  for(const ext of [false,true]){
    const page=await ctx.newPage()
    page.setDefaultTimeout(5000)
    await page.goto(ext?root+'search.html':pathToFileURL(path.resolve(__dirname,'../关联搜索.html')).href)
    await page.fill('#topic',question)
    await page.click('#customize')
    await page.fill('#focus','LOCAL_FOCUS')
    await page.click('#customize')
    await page.click('#selected')
    for(const site of ['github','hn','wiki','google'])await page.click('button[data-id="'+site+'"]')
    await page.click('#connect')
    await page.waitForSelector('#setup',{state:'hidden'})
    await page.click('#submit')
    assert.match(await page.innerText('#googleStatus'),/先带回/)
    assert.equal(requests.length,0)
    let pending
    if(ext){
      const popupFor=(tabId)=>page.evaluate(id=>chrome.action.getPopup(id===null?{}:{tabId:id}),tabId)
      assert.equal(await popupFor(null),'')
      // Attach interception to a blank tab before navigating to the fixture.
      await page.evaluate(()=>{
        const create=chrome.tabs.create.bind(chrome.tabs)
        chrome.tabs.create=async({url})=>{
          const tab=await create({url:'about:blank'})
          return chrome.tabs.update(tab.id,{url})
        }
      })
      const googleTab=ctx.waitForEvent('page')
      await page.click('#googleOpen')
      const target=await googleTab
      await target.waitForURL('https://www.google.com/search?**',{waitUntil:'commit',timeout:4500})
      const u=new URL(target.url())
      assert.equal(u.origin+u.pathname,'https://www.google.com/search')
      assert.equal(u.searchParams.get('q'),question)
      assert.deepEqual([...u.searchParams.keys()],['q'])
      const launcher=await ctx.newPage()
      await launcher.goto(root+'launcher.html')
      const tabId=await launcher.evaluate(async()=>{const current=await chrome.tabs.getCurrent();return (await chrome.tabs.query({index:current.index-1,currentWindow:true}))[0].id})
      const armed=id=>page.waitForFunction(async tabId=>!!(await chrome.action.getPopup({tabId})),id)
      await armed(tabId)
      assert.equal(await popupFor(tabId),root+'launcher.html')
      assert.equal(await popupFor(null),'')
      let currentTab=tabId
      pending=(id=currentTab)=>launcher.evaluate(tabId=>chrome.runtime.sendMessage({type:'google-pending',tabId}).catch(()=>null),id)
      assert.equal((await pending(tabId+1))?.query,undefined)
      assert.deepEqual(await pending(),{query:question})
      await page.fill('#topic','不同的话题')
      assert.equal((await pending())?.query,undefined)
      assert.equal(await popupFor(tabId),'')
      await page.fill('#topic',question)
      assert.equal((await pending())?.query,undefined)
      const ids=()=>launcher.evaluate(async()=>(await chrome.tabs.query({currentWindow:true})).map(tab=>tab.id))
      const reopen=async()=>{
        const prior=await ids()
        const nextTab=ctx.waitForEvent('page')
        await page.click('#googleOpen')
        const target=await nextTab
        await target.waitForURL('https://www.google.com/search?**',{timeout:4500})
        const id=(await ids()).find(id=>!prior.includes(id))
        assert.ok(Number.isInteger(id))
        await armed(id)
        return {id,target}
      }
      const cancelled=await reopen()
      assert.equal(await page.innerText('#googleClear'),'取消带回')
      await page.click('#googleClear')
      assert.equal(await popupFor(cancelled.id),'')
      assert.equal((await pending(cancelled.id))?.query,undefined)
      assert.ok(!cancelled.target.isClosed())
      const moved=await reopen()
      await moved.target.goto('about:blank')
      assert.equal(await popupFor(moved.id),'')
      assert.equal((await pending(moved.id))?.query,undefined)
      const {id:freshId}=await reopen()
      assert.equal((await pending())?.query,undefined)
      assert.deepEqual(await pending(freshId),{query:question})
      assert.equal(await popupFor(freshId),root+'launcher.html')
      const send=(query,tabId)=>launcher.evaluate(async ({query,tabId,entries})=>chrome.runtime.sendMessage(
        {type:'google-selection',query,tabId,entries}).catch(()=>null),{query,tabId,entries:[{url:href,title,snippet}]})
      assert.equal((await send('another question',freshId))?.ok,undefined)
      assert.equal((await send(question,tabId))?.ok,undefined)
      assert.equal(await page.locator('#googleList li').count(),0)
      assert.equal((await send(question,freshId))?.count,1)
      assert.equal(await popupFor(freshId),'')
      assert.equal((await send(question,freshId))?.ok,undefined)
      currentTab=freshId
    }else{
      const transfer=async()=>page.locator('#googlePaste').evaluate((el,data)=>{
        const clip=new DataTransfer()
        clip.setData('text/plain',data)
        el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:clip,bubbles:true,cancelable:true}))
      },[title,href+'?utm_source=PRIVATE',snippet].join('\n'))
      await transfer()
      await page.click('#googleList button')
      assert.equal(await page.locator('#googleList li').count(),0)
      await transfer()
    }
    assert.equal(await page.locator('#googleList a').getAttribute('href'),href)
    for(const width of [320,390,1280]){
      await page.setViewportSize({width,height:830})
      assert.equal(await page.evaluate(()=>document.body.scrollWidth-innerWidth),0)
    }
    await page.click('#submit')
    await page.waitForSelector('#result')
    if(ext)assert.equal((await pending())?.query,undefined)
    assert.equal(await page.locator('#notes h3 a').getAttribute('href'),href)
    assert.equal(await page.locator('.lead time').innerText(),'网页标注 2026-03-08')
    const dl=page.waitForEvent('download')
    await page.click('#download')
    const text=await fs.readFile(await (await dl).path(),'utf8')
    assert.ok(text.includes('网页标注 2026-03-08')&&text.includes(href))
    assert.doesNotMatch(text,/PRIVATE|LOCAL_FOCUS/)
    await page.click('#again')
    if(ext)assert.equal((await pending())?.query,undefined)
    await page.fill('#topic','新问题')
    assert.equal(await page.locator('#googleList li').count(),0)
    assert.equal(requests.length,ext?4:0)
    await page.close()
  }
  assert.deepEqual(errors,[])
  console.log('PASS · 网页粘贴、扩展消息、标签和话题绑定、署名时间、导出与清空')
 }finally{await ctx.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
