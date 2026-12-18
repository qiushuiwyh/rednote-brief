// No external requests. The only result is a synthetic MediaWiki response.
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const assert=require('node:assert/strict')
const file=pathToFileURL(path.resolve(__dirname,'../关联搜索.html')).href
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,headless:true})
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900},deviceScaleFactor:1})
  page.setDefaultTimeout(4500)
  let requests=[],errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')console.log('browser:',m.text().slice(0,110))})
  let mode='ok',release
  await page.route(/^https?:/,async route=>{
    const u=new URL(route.request().url())
    requests.push(u)
    if(mode==='wait')await new Promise(r=>release=r)
    const pages=mode==='ok'?[{ns:0,pageid:1,title:'大模型推理加速',extract:'大模型推理加速可以通过动态批处理提高吞吐，但应同时测量每次请求的首字延迟。'}]:[]
    await route.fulfill({status:mode==='blocked'?403:200,headers:{'access-control-allow-origin':'*'},json:{query:{pages}}}).catch(()=>{})
  })
  async function responsive(){
    for(const width of [320,390,720,940,1280]){
      await page.setViewportSize({width,height:900})
      const overflow=await page.evaluate(()=>document.body.scrollWidth-innerWidth)
      assert.equal(overflow,0,'overflow at '+width)
    }
  }
  await page.goto(file)
  assert.deepEqual(errors,[])
  const visible=selector=>page.locator(selector).first().waitFor({state:'visible'})
  await visible('#setup')
  assert.equal(await page.locator('.choice').count(),7)
  assert.equal(await page.locator('.choice button:disabled').count(),3)
  await responsive()
  await page.click('#sample')
  await visible('#notes article')
  assert.ok((await page.locator('#reportLabel').innerText()).includes('虚构'))
  assert.equal(requests.length,0)
  await page.click('[data-time="15"]')
  assert.equal(await page.locator('#notes article').count(),1)
  await page.click('#more')
  assert.ok(await page.locator('#notes article').count()>1)
  await page.click('[data-time="30"]')
  await responsive()
  if(process.env.SHIDU_SEARCH_SCREENSHOT)await page.screenshot({path:'docs/search.png'})
  await page.click('#again')
  for(const id of ['github','hn'])await page.click('button[data-id="'+id+'"]')
  await page.click('#connect')
  await page.fill('#topic','大模型推理加速')
  await page.fill('#focus','private-focus')
  await responsive()
  await page.click('#submit')
  await visible('#notes article')
  assert.equal(requests.length,1)
  assert.ok(requests[0].hostname==='zh.wikipedia.org'&&!requests[0].href.includes('private-focus'))
  assert.equal(requests[0].searchParams.get('gsrsearch'),'大模型推理加速')
  await page.click('#refs button')
  const dl=page.waitForEvent('download')
  await page.click('#download')
  const text=await require('node:fs/promises').readFile(await (await dl).path(),'utf8')
  assert.ok(text.includes('CC BY-SA')&&!text.includes('private-focus')&&text.includes('https://zh.wikipedia.org/wiki/'))
  for(mode of ['empty','blocked']){
    await page.click('#again')
    await page.click('#submit')
    await visible('#notes .empty')
    assert.ok((await page.innerText('#advice')).includes(mode==='blocked'?'未能完成':'没有找到'))
    assert.equal(await page.locator('#notes article').count(),0)
  }
  mode='wait'
  await page.click('#again')
  await page.click('#submit')
  await visible('#working')
  await page.click('#cancel')
  await visible('#compose')
  if(release)release()
  assert.deepEqual(errors,[])
  console.log('Search page PASS · setup, preview, 5 widths, sources, privacy, attribution, limits, export, empty, blocked, cancellation')
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
