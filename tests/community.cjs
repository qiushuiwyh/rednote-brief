// Isolated extension profile, synthetic pages, all HTTP(S) traffic intercepted.
// No account, native helper, or real credentials are used.
const {chromium}=require('playwright')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const assert=require('node:assert/strict')
const xhs='https://www.xiaohongshu.com'
const zhihu='https://www.zhihu.com'
const x='https://x.com'
const sideNav='<button data-testid="SideNav_AccountSwitcher_Button">private</button>'
const post=(n,more='',href='/reader_01/status/'+n,text='模型速度实测记录，第 '+n+' 组')=>
  '<article data-testid="tweet"><a href="'+href+'?s=TEST_ONLY"><time datetime="2026-01-02T10:00:00Z">2 小时</time></a>'+
  '<div data-testid="tweetText">'+text+'</div>'+more+'</article>'
const timeline='<main><div data-testid="primaryColumn">'+
  post(11,'<span>Promoted</span>')+post(12,'<svg aria-label="Protected account"></svg>')+
  post(13,'','https://x.com.invalid/reader/status/13')+post(14,'','/messages/14')+
  post(15,'','/i/status/15')+post(16,'<span>广告</span>')+
  '<div data-testid="placementTracking">'+post(17)+'</div>'+
  '<div data-testid="DMDrawer">'+post(18)+'</div>'+
  '<article data-testid="tweet"><div role="link"><a href="/someone/status/19"><time>今天</time></a>'+
  '<div data-testid="tweetText">private quote</div></div></article>'+
  post(1,'<div data-testid="tweetText">private quote</div>')+post(1)+post(2)+post(3)+post(4)+post(5)+post(6)+post(7)+
  '</div>'+post(8)+'</main>'
const query='模型速度 & 并发 + 1'
const id=k=>k.repeat(24)
const me='<div class="side-bar"><a href="/user/profile/private">我</a></div>'
const profile='<header><button class="AppHeader-profileEntry">private</button></header>'
const login='<div class="login-modal">立即登录</div>'
const verify='<div class="verify-container">安全验证</div>'
const card=(k,title,host='')=>'<section class="note-item"><a hidden href="'+host+'/explore/'+id(k)+'"></a>'+
  '<a class="cover" href="'+host+'/explore/'+id(k)+'?xsec_token=TEST_ONLY">图</a>'+
  (k==='1'?'<span class="date">2025-12-10 北京</span>':'')+
  '<div class="title">'+title+'</div><div class="footer"><span class="name">作者 '+k+'</span></div></section>'
const detail=k=>'<div id="noteContainer"><div id="detail-title">模型速度 '+k+'</div>'+
  '<div id="detail-desc">固定并发数后，模型速度提高 3%。https://example.invalid/?token=TEST_ONLY</div>'+
  '<div class="comments-container">private comment<span class="date">2025-12-24</span></div>'+
  '<span class="date" hidden>2025-12-01</span><span class="date">'+
  (k==='3'?'<time datetime="2025-12-23T08:00:00Z">昨天</time>':'编辑于 2025-12-20 广东')+'</span></div>'
const result=(url,title,body='',time='')=>'<div class="Card SearchResult-Card"><h2 class="ContentItem-title"><a href="'+url+'">'+title+'</a></h2>'+
  '<span class="RichText ztext">'+body+'</span><p>private</p>'+time+'</div>'

async function scenarioTest(ctx){
  const nav=[],unexpected=[],errors=[]
  let scenario=''
  await ctx.route(/^https?:/,async route=>{
    const req=route.request(),u=new URL(req.url())
    if(u.pathname==='/favicon.ico')return route.abort()
    if(![xhs,zhihu,x].includes(u.origin)||req.resourceType()!=='document'||req.method()!=='GET'){
      unexpected.push(req.url())
      return route.abort()
    }
    nav.push(u)
    let html
    if(u.origin===xhs){
      if(u.pathname==='/explore')html=me
      if(u.pathname==='/search_result'){
        html=me+card('1','排队时间')+card('2','模型速度')+card('3','模型速度与并发')+
          card('3','重复')+card('4','其他')+card('5','站外',xhs+'.invalid')
      }
      if(u.pathname.startsWith('/explore/')){
        if(u.searchParams.get('xsec_token')!=='TEST_ONLY')unexpected.push('wrong card link')
        html=scenario==='midBlock'&&nav.length===3?verify:detail(u.pathname.at(-1))
      }
    }else if(u.origin===x){
      if(u.pathname==='/home')html=sideNav
      if(u.pathname==='/search')html=sideNav+timeline
    }else{
      html=profile
      if(u.pathname==='/search'){
        html+=result('https://[invalid/','畸形链接')+
          result('//www.zhihu.com/question/123/answer/456?token=TEST_ONLY','模型速度与并发','并发增大后排队时间比计算时间更长。阅读全文',
            '<div class="ContentItem-time"><span data-tooltip="发布于 2025-09-18 09:12">编辑于 2025-10-01</span></div>')+
          result('//zhuanlan.zhihu.com/p/987?key=TEST_ONLY','并发测试','实测延迟下降。','<div class="SearchItem-time">编辑于 2025-12-31</div>')+
          result('/question/123/answer/456#comment','重复')+
          result('/question/778','相关问题')+
          result('//www.zhihu.com.invalid/question/9','站外')+
          result('//user@www.zhihu.com/question/10','带账号')+
          '<div hidden>'+result('/question/5','隐藏')+'</div>'
      }
    }
    if(scenario==='login')html=(u.origin===x?'<a data-testid="loginButton" href="/i/flow/login">Log in</a>':login)+html
    if(scenario==='redirect')html='<script>history.replaceState(null,"","/i/flow/login")</script>'+html
    if(scenario==='block')html=(u.origin===x?'<div role="alert">Rate limit exceeded</div>':verify)+html
    if(scenario==='empty')html=(u.origin===xhs?me:profile)+'<div class="Search-empty">暂无相关结果</div>'
    if(scenario==='empty'&&u.origin===x)html=sideNav+'<div data-testid="emptyState">No results</div>'
    if(!html){unexpected.push(req.url());return route.abort()}
    await route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8">'+html})
  })
  const ui=ctx.pages()[0]
  ui.setDefaultTimeout(8000)
  ui.on('pageerror',e=>errors.push(e.message))
  await ui.goto('chrome://extensions')
  const eid=await ui.locator('extensions-item').filter({hasText:'Test Community'}).first().getAttribute('id')
  await ui.goto('chrome-extension://'+eid+'/search.html')
  await ui.bringToFront()
  const intercepted=new WeakSet()
  await ui.exposeFunction('awaitRoute',async()=>{
    const fresh=p=>p!==ui&&!intercepted.has(p)
    let page
    while(!(page=ctx.pages().find(fresh)))await ctx.waitForEvent('page',{timeout:3000})
    intercepted.add(page)
    await page.evaluate(()=>document.readyState)
  })
  async function prepare(){await ui.evaluate(async()=>{
    const create=chrome.tabs.create.bind(chrome.tabs)
    chrome.tabs.create=async opts=>{
      const tab=await create({...opts,url:'about:blank'})
      await window.awaitRoute()
      const actual=await chrome.tabs.update(tab.id,{url:opts.url})
      if(window.takeOver)await chrome.tabs.update(tab.id,{active:true})
      return actual
    }
    const contains=chrome.permissions.contains.bind(chrome.permissions)
    chrome.permissions.contains=opts=>window.deny?Promise.resolve(false):contains(opts)
    await chrome.storage.session.set({autoTabs:[998877]})
    window.community=await import(chrome.runtime.getURL('community.mjs'))
  })}
  await prepare()
  async function run(platform,mode='search',name=''){
    scenario=name
    nav.length=0
    const data=await ui.evaluate(async({platform,mode,name,query})=>{
      window.takeOver=name==='user'
      window.deny=name==='denied'
      const ctrl=new AbortController()
      const options={signal:ctrl.signal,interests:'模型速度'}
      if(name==='cancel')setTimeout(()=>ctrl.abort(),180)
      if(name==='preabort')ctrl.abort()
      let result
      try{
        result=mode==='check'?await community.checkCommunity(platform,options):await community.searchCommunity(platform,query,options)
      }catch(e){if(e.name!=='AbortError')throw e;result={status:'aborted'}}
      return {result,marked:(await chrome.storage.session.get('autoTabs')).autoTabs,other:(await chrome.tabs.query({})).length-1}
    },{platform,mode,name,query})
    assert.deepEqual(data.marked,[998877])
    assert.equal(data.other,name==='user'?1:0,'temporary tabs')
    assert.doesNotMatch(JSON.stringify(data.result),/TEST_ONLY|private|invalid|xsec_token|重复|隐藏|带账号/)
    assert.deepEqual(unexpected,[])
    return data.result
  }
  assert.equal((await run('xhs','check','denied')).status,'permission')
  assert.equal(nav.length,0)
  assert.equal((await run('zhihu','search','preabort')).status,'aborted')
  assert.equal(nav.length,0)
  assert.equal((await run('zhihu','search','cancel')).status,'aborted')
  assert.equal((await run('x','search','redirect')).status,'login')
  for(const site of ['xhs','zhihu','x']){
    assert.equal((await run(site,'check')).status,'ready')
    assert.equal((await run(site,'check','login')).status,'login')
    assert.equal((await run(site,'search','block')).status,'blocked')
    assert.equal(nav.length,1)
    assert.equal((await run(site,'search','empty')).status,'empty')
  }
  const a=await run('zhihu')
  assert.equal(a.status,'ok')
  assert.equal(nav.length,1)
  assert.equal(nav[0].searchParams.get('q'),query)
  assert.deepEqual(a.items.map(x=>x.url),[zhihu+'/question/123/answer/456','https://zhuanlan.zhihu.com/p/987',zhihu+'/question/778'])
  assert.deepEqual(a.items.map(x=>x.coverage),['excerpt','excerpt','title'])
  assert.deepEqual(a.items.map(x=>x.date),['2025-09-18T09:12:00+08:00','2025-12-31',undefined])
  assert.equal(a.items[1].dateKind,'updated')
  assert.doesNotMatch(a.items[0].body,/阅读全文/)
  const xposts=await run('x')
  assert.equal(xposts.status,'ok')
  assert.equal(nav.length,1)
  assert.equal(nav[0].searchParams.get('q'),query)
  assert.equal(nav[0].searchParams.get('src'),'typed_query')
  assert.deepEqual(xposts.items.map(r=>r.url),[1,2,3,4,5,6].map(n=>x+'/reader_01/status/'+n))
  assert.ok(xposts.items.every(r=>r.date==='2026-01-02T10:00:00Z'&&r.author==='@reader_01'&&r.coverage==='excerpt'&&r.platform==='x'))
  const b=await run('xhs')
  assert.equal(b.status,'ok')
  assert.equal(nav[0].searchParams.get('keyword'),query)
  assert.equal(nav.length,4)
  assert.deepEqual(b.items.map(x=>x.id),['3','2','1'].map(id))
  assert.deepEqual(b.items.map(x=>x.date),['2025-12-23T08:00:00Z','2025-12-20','2025-12-10'])
  assert.deepEqual(b.items.map(x=>x.dateKind),[undefined,'updated',undefined])
  assert.ok(b.items.every(x=>x.coverage==='body'&&x.body.includes('3%')&&x.url===xhs+'/explore/'+x.id))
  const stopped=await run('xhs','search','midBlock')
  assert.equal(stopped.status,'blocked')
  assert.deepEqual(stopped.items,[])
  assert.equal(nav.length,3)
  scenario=''
  const concurrent=await ui.evaluate(query=>navigator.locks.request('shidu-batch',async()=>{
    const jobs=['xhs','zhihu','x'].map(site=>community.searchCommunity(site,query))
    const busy=await navigator.locks.request('shidu-batch',{ifAvailable:true},lock=>!lock)
    const results=await Promise.all(jobs)
    return {busy,status:results.map(r=>r.status),marked:(await chrome.storage.session.get('autoTabs')).autoTabs,
      others:(await chrome.tabs.query({})).length-1}
  }),query)
  assert.deepEqual(concurrent,{busy:true,status:['ok','ok','ok'],marked:[998877],others:0})
  async function until(check){
    for(let i=0;i<100;i++){
      if(await check())return
      await new Promise(resolve=>setTimeout(resolve,35))
    }
    assert.fail('worker did not restore expected tabs')
  }
  // Destroy the caller while the first detail page is being read.
  await ui.evaluate(()=>{void community.searchCommunity('xhs','模型速度')})
  await until(()=>ui.evaluate(async()=>(await chrome.storage.session.get('autoTabs')).autoTabs.length===2))
  await ui.reload()
  await until(()=>ui.evaluate(async()=>(await chrome.tabs.query({})).length===1&&
    (await chrome.storage.session.get('autoTabs')).autoTabs.length===1))
  await prepare()
  // Do not close a claimed tab even if the user has already returned to search.
  await ui.evaluate(()=>{void community.checkCommunity('x')})
  await until(()=>ctx.pages().some(p=>p.url()===x+'/home'))
  const owned=ctx.pages().find(p=>p.url()===x+'/home')
  await owned.bringToFront()
  await ui.bringToFront()
  await ui.reload()
  await ui.waitForTimeout(500)
  assert.ok(!owned.isClosed())
  await owned.close()
  await prepare()
  assert.equal((await run('xhs','search','user')).status,'unavailable')
  await ctx.pages().find(p=>p!==ui).close()
  await ui.bringToFront()
  scenario=''
  await ui.evaluate(()=>{
    window.takeOver=false
    void community.checkCommunity('x')
    void community.checkCommunity('zhihu')
  })
  await until(()=>ctx.pages().some(p=>p.url()===x+'/home')&&ctx.pages().some(p=>p.url()===zhihu+'/'))
  // A tab moved to another origin must survive closing the search page.
  const moved=ctx.pages().find(p=>p.url()===x+'/home')
  await moved.goto(xhs+'/explore')
  await ui.close()
  await until(()=>ctx.pages().length===1)
  assert.equal(ctx.pages()[0],moved)
  assert.equal(moved.url(),xhs+'/explore')
  assert.deepEqual(errors,[])
}

async function main(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'rednote-community-'))
  let ctx
  try{
    await fs.writeFile(path.join(root,'manifest.json'),JSON.stringify({
      manifest_version:3,name:'Test Community',version:'1.0.0',
      permissions:['storage','scripting'],host_permissions:[xhs+'/*',zhihu+'/*',x+'/*'],
      action:{},background:{service_worker:'feedback.mjs',type:'module'}
    }))
    for(const name of ['community','core','slides','reader','feedback','interest','action'])await fs.copyFile(path.resolve(__dirname,'../extension/'+name+'.mjs'),path.join(root,name+'.mjs'))
    await fs.writeFile(path.join(root,'search.html'),'<!doctype html><title>Community test</title>')
    ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,executablePath:process.env.CHROME_BIN||undefined,
      args:['--disable-background-networking','--disable-gpu','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND',
            '--disable-extensions-except='+root,'--load-extension='+root]})
    await scenarioTest(ctx)
    console.log('PASS · 小红书、知乎与 X 搜索、登录状态、权限、去重、链接清洗、登录验证、取消、接管与标签隔离')
  }finally{
    await ctx?.close()
    await fs.rm(root,{recursive:true,force:true})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
