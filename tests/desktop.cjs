// Offline end-to-end check of the bundled reader. Uses only synthetic documents,
// or a specifically provided, locally generated OCR draft as an extra check.
const {chromium}=require('playwright')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const data='1'.repeat(24)
const file=(name,content)=>({name,buffer:Buffer.from(content),mimeType:'text/plain'})
const inputs=[
  file('list.jsonl',JSON.stringify({id:data,title:'科研',author:'测试',url:'https://example.invalid/?xsec_token=FAKE'})),
  file('post.md','---\nplatform: xiaohongshu\nnote_id: '+data+'\ntitle: 测试科研\n---\n## 正文\n一条笔记。\n## 图片文字\n### 图片 1\n实验图表。'),
  file('home.json',JSON.stringify({source:'home_feed',items:[{note_id:'2'.repeat(24),title:'GPU 周报'}]})),
  file('article.md','---\ntitle: 读书笔记\nsource: https://www.xiaohongshu.com/explore/'+'3'.repeat(24)+'\nImported At: 2026-01-01\ncategory: read\ndate: 2026-01-01\n---\n# 读书笔记\n另一条。')
]
async function run(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined})
 try {
   const p=await browser.newPage({viewport:{width:390,height:820}})
   const external=[],errors=[]
   await p.route(/^https?:/,r=>{external.push(r.request().url());r.abort()})
   p.on('pageerror',e=>errors.push(e.message))
   p.setDefaultTimeout(4000)
   await p.goto(pathToFileURL(path.resolve(__dirname,'../问一圈.html')).href)
   assert.deepEqual(errors,[])
   await p.setInputFiles('#files',inputs)
   await p.waitForFunction(()=>document.querySelectorAll('#list article').length===3)
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390)
   assert.match(await p.innerText('#list'),/正文＋图片识字/)
   const save=p.waitForEvent('download')
   await p.click('#save')
   const payload=await fs.readFile(await (await save).path(),'utf8')
   assert.doesNotMatch(payload,/FAKE|xsec_token/)
   assert.match(payload,/实验图表。/)
   assert.match(payload,/另一条。/)
   assert.match(payload,/GPU 周报/)
   await p.click('#mark')
   await p.waitForSelector('#list .empty h1')
   await p.locator('summary').first().click()
   await p.click('#forget')
   await p.waitForSelector('#list article')
   await p.locator('summary').first().click()
   await p.click('#clear')
   if(process.env.OCR_DRAFT) {
     await p.setInputFiles('#files',process.env.OCR_DRAFT)
     await p.waitForFunction(()=>document.querySelectorAll('#list .screen').length===2)
     assert.equal(await p.locator('article a').count(),0)
     if(process.env.SHIDU_SHOTS) await p.screenshot({path:path.join(process.env.SHIDU_SHOTS,'screen.png'),fullPage:true})
   }
   assert.deepEqual(errors,[])
   assert.deepEqual(external,[])
   console.log('PASS · 四种上游文件合并、图片图号、导出、已读与恢复、无外部网络请求'+(process.env.OCR_DRAFT?'、双截图识字稿':''))
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
