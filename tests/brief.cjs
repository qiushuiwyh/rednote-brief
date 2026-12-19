// Uses invented local examples only. Optionally regenerate the README screenshot.
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const assert=require('node:assert/strict')
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined})
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1.5})
  page.setDefaultTimeout(4500)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(/^https?:/,r=>{errors.push('Unexpected network access');return r.abort()})
  const url=pathToFileURL(path.resolve(__dirname,'../问一圈.html')).href
  await page.goto(url)
  await page.click('.trySample')
  for(const width of [320,390,720]){
   await page.setViewportSize({width,height:870})
   for(const [budget,count] of [[15,1],[60,3],[30,2]]){
    await page.click('[data-seconds="'+budget+'"]')
    assert.equal(await page.locator('.quick').count(),count)
    assert.equal(await page.locator('.quick .cardSource time').count(),count)
    assert.equal(await page.locator('.quick .use').count(),count)
    assert.equal(await page.locator('.quick .what').count(),count)
    assert.equal(await page.locator('#reading a').count(),0)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    assert.match(await page.innerText('#endnote'),/略过 1 篇/)
   }
  }
  await page.locator('#expandCards').click()
  assert.equal(await page.locator('.quick').count(),3)
  await page.locator('#expandCards').click()
  assert.equal(await page.locator('.quick').count(),2)
  if(process.env.SHIDU_DEMO_SCREENSHOT==='1'){
   await page.evaluate(()=>document.fonts.ready)
   await page.locator('body').screenshot({path:path.resolve(__dirname,'../docs/preview.png')})
  }
  await page.click('#exitSample')
  assert.equal(await page.locator('#list article').count(),0)
  const raw='---\nplatform: xiaohongshu\nnote_id: '+'a'.repeat(24)+'\ntitle: 研究记录\n---\n## 正文\n复现实验时记录随机种子、数据版本和批大小。'
  await page.setInputFiles('#files',{name:'test.md',mimeType:'text/plain',buffer:Buffer.from(raw)})
  await page.waitForSelector('.quick')
  assert.match(await page.innerText('#reading'),/记录随机种子/)
  assert.doesNotMatch(await page.innerText('#reading'),/虚构|并发数/)
  assert.match(await page.innerText('#reading'),/发布时间未知/)
  await page.click('#clear')
  assert.equal(await page.locator('#reading').isVisible(),false)
  assert.deepEqual(errors,[])
  console.log('PASS · 双句短卡、时间档、零网络请求、窄屏、退出示例与导入替换')
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
