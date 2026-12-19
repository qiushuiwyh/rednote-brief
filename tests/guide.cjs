// Exercise the hosted build with only local fixtures, plus the standalone file.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const fs=require('node:fs/promises')
const docs=path.resolve(__dirname,'../docs')
const origin='https://halftick.invalid/rednote-brief/'
async function run(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN,
   args:['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  const page=await browser.newPage()
  page.setDefaultTimeout(4500)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(/^https?:/,async r=>{
    const url=r.request().url().split('#')[0]
    if(!url.startsWith(origin)||!['','web192.png','web512.png','manifest.webmanifest'].includes(url.slice(origin.length))){
      errors.push(url)
      return r.abort()
    }
    const name=url.slice(origin.length)||'index.html'
    return r.fulfill({path:path.join(docs,name)})
  })
  const pkg='https://github.com/qiushuiwyh/rednote-brief/releases/download/v0.11.0/Halftick-0.11.0-arm64.dmg'
  await page.goto(origin)
  assert.ok(await page.isVisible('#downloadMac'))
  assert.equal(await page.getAttribute('#downloadMac','href'),pkg)
  await page.goto(origin+'#intro')
  await page.reload()
  await page.waitForSelector('#guide[open]')
  const manifest=JSON.parse(await fs.readFile(path.join(docs,'manifest.webmanifest')))
  assert.equal(await page.getAttribute('link[rel=manifest]','href'),'./manifest.webmanifest')
  assert.equal(new URL(manifest.start_url,origin).href,origin)
  for(const icon of manifest.icons){
    const data=await fs.readFile(path.join(docs,icon.src))
    assert.equal(icon.sizes,data.readUInt32BE(16)+'x'+data.readUInt32BE(20))
  }
  for(const width of [320,375,768,1240]){
   await page.setViewportSize({width,height:width===320?600:830})
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   for(const key of ['intro','install','desktop','codex']){
     await page.click('[data-guide="'+key+'"]')
     assert.equal(new URL(page.url()).hash,'#'+key)
     assert.equal(await page.locator('.guidePages section:visible').count(),1)
     assert.ok(await page.locator('#guide').evaluate(d=>d.clientWidth>=d.scrollWidth))
   }
  }
  await page.keyboard.press('Escape')
  await page.waitForURL(origin)
  await page.fill('#topic','我还没写完的问题')
  await page.click('#guideButton')
  assert.ok(await page.isHidden('#guideTry'))
  await page.click('#guideStart')
  assert.equal(await page.inputValue('#topic'),'我还没写完的问题')
  await page.click('#guideButton')
  await page.click('#guideDemo')
  await page.waitForSelector('#notes article')
  assert.match(await page.innerText('#reportLabel'),/虚构/)
  await page.click('#again')
  assert.equal(await page.inputValue('#topic'),'我还没写完的问题')
  await page.fill('#topic','')
  await page.click('#guideButton')
  await page.click('#guideTry')
  assert.equal(await page.inputValue('#topic'),'KV Cache 是什么？')
  assert.equal(await page.evaluate(()=>document.activeElement.id),'topic')
  await page.goto(origin+'#desktop')
  await page.reload()
  await page.waitForSelector('#guideDesktop')
  assert.equal(await page.getAttribute('#macPackage','href'),pkg)
  assert.match(await page.innerText('#guideDesktop'),/未经 Apple 公证/)
  assert.match(await page.innerText('#guideDesktop'),/macOS 14/)
  await page.evaluate(()=>window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'),{prompt(){window.didPrompt=true}})))
  assert.equal(await page.evaluate(()=>!!window.didPrompt),false)
  await page.click('#installWeb')
  assert.equal(await page.evaluate(()=>!!window.didPrompt),true)
  assert.ok(await page.isHidden('#installWeb'))
  await page.goto(pathToFileURL(path.resolve(__dirname,'../关联搜索.html')).href+'#install')
  await page.waitForSelector('#guideExtension')
  assert.equal(await page.locator('link[rel=manifest]').count(),0)
  assert.ok(await page.isHidden('#copyShortcut'))
  await page.click('#closeGuide')
  await page.waitForSelector('#topic')
  assert.deepEqual(errors,[])
  console.log('PASS · 使用指南、保留草稿、虚构演示、四个入口、桌面安装请求、独立页隔离')
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
