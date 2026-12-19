// Synthetic pages only. All requests, including the launcher modules, stay local.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
async function main(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--no-proxy-server']})
  try{
    const context=await browser.newContext({serviceWorkers:'block'})
    const google='https://www.google.com/search?q=AI+%26+IC'
    const launcher='https://popup.invalid/launcher.html'
    const unexpected=[],errors=[]
    await context.route('**/*',async route=>{
      const href=route.request().url()
      if(href===google)return route.fulfill({contentType:'text/html',body:'<!doctype html><main id="rso"></main>'})
      if(/^https:\/\/popup\.invalid\/(?:launcher\.(?:html|mjs|css)|google\.mjs|action\.mjs|mark\.svg)$/.test(href))
        return route.fulfill({path:path.join(__dirname,'../extension',path.basename(href)),
          ...(href.endsWith('.mjs')?{contentType:'application/javascript'}:{})})
      unexpected.push(href)
      await route.abort()
    })
    const source=await context.newPage()
    const popup=await context.newPage()
    popup.on('pageerror',e=>errors.push(e.message))
    popup.setDefaultTimeout(4000)
    await source.goto(google)
    await popup.exposeFunction('injectFixture',(fn,args)=>source.evaluate('('+fn+')(...'+JSON.stringify(args)+')'))
    await popup.addInitScript(({google})=>{
      window.active={id:51,url:google}
      window.calls=[]
      window.probes=[]
      window.pending={query:'AI & IC'}
      window.reply={ok:true,count:1,tabId:93}
      window.close=()=>calls.push('close')
      window.chrome={
        action:{setPopup:async opts=>calls.push({popup:opts})},
        tabs:{query:async()=>[active],getCurrent:async()=>undefined,
          create:async opts=>calls.push({create:opts}),update:async(id,options)=>calls.push({id,options})},
        runtime:{getURL:path=>'chrome-extension://mock/'+path,sendMessage:async msg=>{
          if(msg.type==='google-pending'){
            probes.push(msg)
            return pending
          }
          calls.push(msg)
          return reply
        }},
        scripting:{executeScript:async({target,func,args})=>{
          calls.push(target)
          return [{result:await injectFixture(func.toString(),args)}]
        }}
      }
      if(location.hash)active.url=location.hash.slice(1)
    },{google})
    const show=async html=>{
      await source.locator('main').evaluate((root,text)=>root.innerHTML=text,html)
      await popup.goto(launcher)
      await popup.waitForSelector('#google')
      assert.deepEqual(await popup.evaluate(()=>calls),[])
      assert.deepEqual(await popup.evaluate(()=>probes),[{type:'google-pending',tabId:51}])
    }
    const result=(id,attr='',snippet='这是来自网页的摘录，用于对比实验方法和应用条件。')=>
      '<div class="g" '+attr+'><a href="https://example.org/article/'+id+'?token=private#private"><h3>测试网页 '+id+'</h3></a>'+
      (snippet?'<div class="VwiC3b">'+snippet+'</div>':'')+'</div>'
    const fixture=result(1,'data-text-ad')+result(2,'hidden')+result(3,'aria-label="AI Overview"')+
      result(4,'data-personalized')+result(5,'','')+result(6,'','账号 private@example.org 不应被带回')+
      result(7).replace('example.org','localhost')+result(8)+result(8)+
      result(9,'aria-label="登录"')+result(10,'aria-label="个性化结果"')
    await show(fixture)
    await popup.click('#google')
    await popup.waitForFunction(()=>calls.includes('close'))
    assert.deepEqual(await popup.evaluate(()=>calls),[{tabId:51},
      {type:'google-selection',tabId:51,query:'AI & IC',entries:[
        {title:'测试网页 8',url:'https://example.org/article/8',snippet:'这是来自网页的摘录，用于对比实验方法和应用条件。'}
      ]},{id:93,options:{active:true}},'close'])
    await show(Array.from({length:12},(_,i)=>result(i)).join(''))
    await popup.evaluate(()=>window.reply=undefined)
    await popup.click('#google')
    await popup.waitForSelector('#notice')
    assert.match(await popup.innerText('#notice'),/从半刻发起/)
    assert.equal(await popup.evaluate(()=>calls[1].entries.length),10)
    assert.equal(await popup.evaluate(()=>calls.length),2)
    await popup.evaluate(()=>window.reply={ok:true,count:0,tabId:93})
    await popup.click('#google')
    await popup.waitForSelector('#notice')
    assert.equal(await popup.evaluate(()=>calls.length),4)
    await popup.evaluate(()=>window.active.id=52)
    await popup.click('#google')
    await popup.waitForSelector('#google',{state:'hidden'})
    assert.equal(await popup.evaluate(()=>calls.length),4)
    await show(fixture)
    await popup.evaluate(()=>window.pending=undefined)
    await popup.click('#google')
    await popup.waitForSelector('#google',{state:'hidden'})
    assert.deepEqual(await popup.evaluate(()=>calls),[])
    await show('<form id="captcha-form">blocked</form>'+result(1))
    await popup.click('#google')
    await popup.waitForSelector('#notice')
    assert.match(await popup.innerText('#notice'),/手动复制/)
    assert.deepEqual(await popup.evaluate(()=>calls),[{tabId:51}])
    for(const url of ['https://www.google.com.invalid/search?q=x','https://www.google.com/search','https://www.google.com/mail?q=x',
      'https://www.google.com/search?q=unrelated','https://www.xiaohongshu.com/explore']){
      await popup.goto('about:blank')
      await popup.goto(launcher+'#'+url)
      await popup.waitForFunction(()=>calls.includes('close'))
      assert.equal(await popup.isVisible('#google'),false)
      assert.equal(await popup.isVisible('#search'),false)
      assert.equal(await popup.locator('#read').count(),0)
      assert.equal(await popup.locator('main button:visible').count(),0)
      assert.deepEqual(await popup.evaluate(()=>probes),url.endsWith('q=unrelated')?[{type:'google-pending',tabId:51}]:[])
      assert.deepEqual(await popup.evaluate(()=>calls),[
        {popup:{tabId:51,popup:''}},{create:{url:'chrome-extension://mock/search.html'}},'close'])
    }
    assert.deepEqual(unexpected,[])
    assert.deepEqual(errors,[])
    console.log('PASS · Google 主动带回、内容过滤、上限、接收确认和无关页面')
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
