// Synthetic clipboard content in an isolated, offline, temporary Chrome page.
const {chromium}=require('playwright')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const assert=require('node:assert/strict')
const src=readFileSync(join(__dirname,'../extension/google.mjs'),'utf8')
const card=(url,title,body)=>'<div><div><a href="'+url+'"><cite>站点</cite><h3>'+title+'</h3></a></div>'+
  '<div class="VwiC3b">'+body+'</div></div>'
const one='https://www.example.org/a/post'
const two='https://papers.example.com/docs/second'
const title='如何管理注意力？'
const body='关闭群聊通知，先比较两种设置下的中断次数。'
async function main(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined})
  try{
    const context=await browser.newContext({offline:true})
    const requests=[],errors=[]
    await context.route('**/*',route=>{requests.push(route.request().url());return route.abort()})
    const page=await context.newPage()
    page.on('pageerror',e=>errors.push(e.message))
    await page.addScriptTag({content:src.replace(/^export /gm,'')})
    const parse=(text,html)=>page.evaluate(args=>parseGoogleResults(...args),[text,html||''])
    const html=card(one+'?utm_source=HIDDEN#HIDDEN','如何管理<em>注意力</em>？','2024年2月29日 — '+body)+
      card(two,'Another article','Oct 12, 2025 — Here is another search result.')+
      card(one+'?duplicate=yes','Another duplicate','Repeated search result should not appear.')
    const picks=await parse('Google 账号 HIDDEN',html)
    assert.deepEqual(picks[0],{platform:'google',id:'google-1',url:one,title,author:'www.example.org',
      coverage:'excerpt',kind:'网页摘要',date:'2024-02-29',body})
    assert.equal(picks.length,2)
    assert.equal(picks[1].url,two)
    assert.equal(picks[1].date,'2025-10-12')
    assert.doesNotMatch(JSON.stringify(picks),/HIDDEN|duplicate/)
    const plain=title+'\n'+one+'?q=HIDDEN\n2024-02-29 — '+body
    assert.deepEqual(await parse(plain),[picks[0]])
    assert.deepEqual(await parse(plain,'<pre>'+plain+'</pre>'),[picks[0]])
    const entries=[null,{}, {url:two,title,snippet:''},{title,url:'https://localhost/private',snippet:body},
      {title,url:one+'?s=HIDDEN',snippet:'2024-02-29 — '+body,extra:'HIDDEN'}]
    assert.deepEqual(await page.evaluate(rows=>parseGoogleResults('','',rows),entries),[picks[0]])
    const many=await parse(plain+'\n\nOther result\n'+two+'\n3 days ago — Here is another result.')
    assert.equal(many.length,2)
    assert.equal(many[1].date,undefined)
    assert.equal((await parse(two+'\n'+title+'\n'+body))[0].url,two)
    assert.equal((await parse(title+'\n'+one+'\n2023-02-29 — '+body))[0].date,undefined)
    assert.deepEqual(await parse(title+'\nhttps://www.example.org › path\n'+body),[])
    assert.deepEqual(await parse(title+'\n'+one),[])
    assert.equal((await parse(title+'\n'+one+'\nA second website\n'+two+'\n'+body))[0].url,two)
    assert.deepEqual(await parse('Sponsored\n'+plain),[])
    assert.deepEqual(await parse('广告\n'+plain),[])
    assert.equal((await parse('',Array.from({length:25},(_,i)=>card(one+i,title,body)).join(''))).length,10)
    const bad=['http://example.org/path','https://example.org/','https://example.org:443/path',
      'https://name:pw@example.org/path','https://127.0.0.1/admin','https://[::1]/admin',
      'https://a.local/file','https://localhost/home','https://intranet.corp/report',
      'https://news.google.com/url?url='+one,'https://www.google.com/search?q=hello',
      'https://googleadservices.com/pagead/aclk','https://bit.ly/sample',
      'https://example.org/redirect?url='+one,'https://example.org/path%0Asecret',
      'https://example.org/%2e%2e/account','https://example.org/dir/../path',
      'https://example.org/path%2fpart','https://中文.com/path','javascript:alert(1)',
      'file:///Users/HIDDEN/file','https://foo.test/report','/search?token=HIDDEN']
    assert.deepEqual(await page.evaluate(urls=>urls.filter(s=>safeGoogleURL(s)),bad),[])
    assert.deepEqual(await parse('',bad.map(url=>card(url,title,body)).join('')),[])
    assert.deepEqual(await parse('',card(one,title,'')),[])
    assert.deepEqual(await parse('',card(one,title,'HIDDEN@example.org '+body)),[])
    assert.deepEqual(await parse('',card(one,title,'token=HIDDEN '+body)),[])
    assert.deepEqual(await parse('',card(one,title,'ｔｏｋｅｎ＝HIDDEN '+body)),[])
    for(const attr of ['data-text-ad','data-personalized','data-ai-overview','aria-label="Ads"','style="visibility:hidden"']){
      assert.deepEqual(await parse(plain,'<section '+attr+'>'+html+'</section>'),[])
    }
    const attack='<base href="https://hidden.invalid/"><img src="https://hidden.invalid/image" onerror="window.pwn=1">'+
      '<iframe src="https://hidden.invalid/frame"></iframe><link rel="stylesheet" href="https://hidden.invalid/style">'+
      '<script>window.pwn=2</script><svg onload="window.pwn=3"></svg>'+
      '<span style="display:none">HIDDEN</span><span hidden>HIDDEN</span>'
    const guarded=await parse('',card(one,title,attack+body))
    assert.equal(guarded[0].body,body)
    await page.waitForTimeout(100)
    assert.ok(await page.evaluate(()=>!window.pwn&&!document.querySelector('img,iframe,svg,base')))
    assert.deepEqual(errors,[])
    assert.deepEqual(requests,[])
    console.log('Google clipboard parsing, URL policy, date handling and offline isolation passed')
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
