// Exercise the actual extension UI and its model boundary with synthetic data.
// The disposable extension has NO nativeMessaging permission or real host access.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')

function stub(){
  const fake=window.fake={calls:[],hosts:[],closed:[],statusCalls:0}
  chrome.runtime.sendNativeMessage=async(host,request)=>{
    if(request.type!=='agent-status')throw Error('Unexpected native request')
    fake.hosts.push(host)
    fake.statusCalls++
    if(fake.hold)await new Promise(resolve=>{fake.resume=resolve})
    const modes=location.hash==='#legacy'?{}:{efforts:location.hash==='#limited'?['low','medium','other']:['low','medium','high','xhigh','max']}
    if(location.hash==='#catalog'){
      modes.efforts=['low','medium','high','xhigh','max','ultra','persistent']
      modes.models=[
        {id:'gpt-6.3-astra',name:'GPT-6.3-Astra',efforts:modes.efforts,defaultEffort:'medium'},
        {id:'gpt-6-luna',name:'GPT-6-Luna',efforts:['low','high'],defaultEffort:'low'}
      ]
      if(fake.extraModel)modes.models.push({id:'extra-model',name:'Extra model',efforts:['medium'],defaultEffort:'medium'})
      modes.details=['brief','standard','detailed']
    }
    return {ok:true,available:true,version:1,...modes}
  }
  chrome.runtime.connectNative=host=>{
    fake.hosts.push(host)
    let receive,stage
    return {
      onMessage:{addListener(fn){receive=fn}},
      onDisconnect:{addListener(){}},
      disconnect(){fake.closed.push(stage)},
      postMessage(frame){
        stage=frame.stage
        fake.calls.push({frame,visible:!document.getElementById('result').hidden,
          cards:document.querySelectorAll('#notes article').length})
        if(stage==='plan'){
          const intent=frame.data.topic.startsWith('如何')?'howto':'concept'
          const data={intent,zh:'键值缓存原理',en:'key value cache',project:'kv-cache',related:['显存预算']}
          queueMicrotask(()=>receive({ok:true,data}))
        }else if(stage==='read'){
          // Hold the response until the test checks that the source is already readable.
          fake.respond=data=>receive({ok:true,data})
        }else throw Error('Unexpected stage')
      }
    }
  }
}

const focus='PRIVATE_FOCUS_ONLY'
const material={ns:0,pageid:1,title:'KV cache',extract:'KV cache 可复用前文的键和值，长上下文服务要关注显存占用。'}
const skipped={ns:0,pageid:2,title:'不相关',extract:'这是一句和主题无关的 EXCLUDED_DATA。'}
const card={ref:1,summary:'作者介绍了缓存的复用与显存成本。',value:'可对照设备预算。'}
const report={intent:'concept',refs:[1],cards:[card],steps:[],summary:'模型归纳的内容是缓存与显存之间的取舍。',
  answer:'KV 缓存让模型复用已有的计算。',example:'例如写到第三个字时，可以复用前两个字的记录。'}
const plan={...report,intent:'howto',answer:'先固定模型和设备。',example:'',steps:[
  {when:'今天',action:'准备两条长短不同的输入。',check:'记录各自的长度。'},
  {when:'明天',action:'分别运行并对照显存。',check:'得到两条实测记录。'}
]}

async function scenario(ctx){
  const queries=[],errors=[]
  let empty=false
  await ctx.route(/^https?:/,async route=>{
    const u=new URL(route.request().url())
    if(u.origin!=='https://zh.wikipedia.org'||u.pathname!=='/w/api.php'||route.request().method()!=='GET'){
      errors.push('Unexpected network request '+u.href)
      return route.abort()
    }
    queries.push(u.searchParams.get('gsrsearch'))
    if(decodeURIComponent(u.href).includes(focus))errors.push('Private condition sent to a public site')
    await route.fulfill({headers:{'access-control-allow-origin':'*'},json:{query:{pages:empty?[]:[material,skipped]}}})
  })
  const page=ctx.pages()[0]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(5000)
  await page.goto('chrome://extensions')
  const id=await page.locator('extensions-item').filter({hasText:'Halftick Agent Test'}).first().getAttribute('id')
  const view=s=>page.locator(s).first().waitFor({state:'visible'})
  const hide=s=>page.locator(s).first().waitFor({state:'hidden'})
  const response=data=>page.evaluate(d=>window.fake.respond(d),data)
  await page.goto('chrome-extension://'+id+'/search.html')
  await view('#selected')
  assert.equal(await page.isVisible('#setup'),false)
  await page.click('#selected')
  await view('#setup')
  assert.deepEqual(errors,[])
  assert.equal(await page.evaluate(()=>chrome.runtime.getManifest().permissions.includes('nativeMessaging')),false)
  assert.equal(await page.evaluate(()=>window.fake.statusCalls),1)
  for(const id of ['github','hn'])await page.click('button[data-id="'+id+'"]')
  await page.click('#connect')
  await view('#deep')
  assert.equal(await page.isChecked('#deep'),false)
  assert.equal(await page.isDisabled('#effortToggle'),true)
  await page.check('#deep')
  await view('#share')
  const effortValue=()=>page.innerText('#effortValue')
  assert.equal(await effortValue(),'低')
  assert.equal(await page.locator('#effortOptions input').count(),5)
  async function selectSetting(key,value){
    await page.click('#'+key+'Toggle')
    await page.locator('#'+key+'Options label:has(input[value="'+value+'"])').click()
    await hide('#'+key+'List')
  }
  async function checkMenus(width,height,keys,prefix=''){
    await page.setViewportSize({width,height})
    await page.emulateMedia({colorScheme:width===375?'dark':'light'})
    for(const key of keys){
      await page.click('#'+key+'Toggle')
      const list=page.locator('#'+key+'List')
      await list.waitFor({state:'visible'})
      const menu=await list.boundingBox()
      assert.ok(menu.x>=0&&menu.x+menu.width<=width+1&&menu.y>=0&&menu.y+menu.height<=height+1,
        key+' clipped '+JSON.stringify({width,height,menu}))
      assert.ok(await list.evaluate(el=>el.scrollWidth<=el.clientWidth+1),key+' content overflow')
      assert.equal(await page.evaluate(()=>document.body.scrollWidth-innerWidth),0)
      if(process.env.SHIDU_UI_DIR)await page.screenshot({path:path.join(process.env.SHIDU_UI_DIR,(prefix||key)+'-'+width+'.png')})
      await page.keyboard.press('Escape')
      await hide('#'+key+'List')
      assert.equal(await page.getAttribute('#'+key+'Toggle','aria-expanded'),'false')
    }
  }
  await selectSetting('effort','high')
  assert.equal(await effortValue(),'高')
  await page.reload()
  await view('#share')
  assert.equal(await effortValue(),'高')
  await page.fill('#topic','KV Cache 是什么？')
  for(const [width,height] of [[320,870],[375,667],[390,870],[760,870],[825,870],[1280,870]]){
    await checkMenus(width,height,['effort'],'agent')
  }
  assert.equal(await page.evaluate(()=>fake.calls.length),0)
  const topic='KV cache 是什么？'
  const how='如何优化 KV cache？'
  async function start(question,share=false,settings={effort:'high'}){
    assert.equal(await page.isChecked('#share'),false)
    if(share)await page.check('#share')
    await page.fill('#topic',question)
    await page.click('#customize')
    await page.fill('#focus',focus)
    await page.keyboard.press('Escape')
    await hide('#preferences')
    assert.equal(await page.isChecked('#share'),share)
    const n=queries.length
    const previous=await page.evaluate(()=>fake.calls.length)
    await page.click('#submit')
    await view('#stopReading')
    const {calls,hosts}=await page.evaluate(()=>({calls:fake.calls,hosts:fake.hosts}))
    assert.ok(hosts.every(h=>h==='org.rednotebrief.local'))
    assert.equal(queries.length,n+1)
    assert.equal(queries[n],'键值缓存原理')
    assert.equal(calls.length,previous+2)
    const [before,after]=calls.slice(-2)
    assert.deepEqual(before.frame,{type:'agent-call',stage:'plan',...settings,data:{topic:question}})
    const {data:packet,...header}=after.frame
    assert.deepEqual(header,{type:'agent-call',stage:'read',...settings})
    assert.ok(after.visible,'精选应在请求解读之前出现')
    assert.equal(after.cards,empty?0:1)
    assert.deepEqual(Object.keys(packet).sort(),['focus','intent','picks','topic'])
    assert.equal(packet.topic,question)
    assert.equal(packet.intent,question===how?'howto':'concept')
    assert.equal(packet.focus,share?focus:'')
    assert.equal(packet.picks.length,after.cards)
    assert.ok(!JSON.stringify(packet).includes('EXCLUDED_DATA'))
    if(!empty){
      assert.deepEqual(Object.keys(packet.picks[0]).sort(),['excerpt','kind','platform','title'])
      assert.equal(packet.picks[0].excerpt,material.extract)
      assert.equal(await page.innerText('#notes .excerpt'),material.extract)
    }
  }
  async function checkPrompt(question,answer,share=false){
    await page.click('#makePrompt')
    await view('#promptDialog')
    const text=await page.inputValue('#promptText')
    assert.ok(text.includes(question)&&text.includes(answer))
    assert.equal(text.includes(focus),share)
    assert.ok(text.includes('https://zh.wikipedia.org/wiki/'))
    assert.ok(text.includes(card.summary)&&text.includes(material.extract))
    if(question===how)for(const step of plan.steps)assert.ok(text.includes(step.action))
    assert.equal(await page.isEditable('#promptText'),true)
    await page.fill('#promptText','自定义条件')
    await page.click('#closePrompt')
    await hide('#promptDialog')
  }
  await start(topic)
  await response(report)
  await hide('#stopReading')
  await view('#example')
  assert.equal(await page.innerText('#summary'),report.summary)
  assert.ok((await page.innerText('#example')).includes(report.example))
  assert.equal(await page.innerText('#notes .excerpt'),card.summary)
  assert.ok((await page.innerText('#notes article')).includes(card.value))
  assert.equal(await page.locator('#steps li').count(),0)
  assert.equal(await page.isVisible('#plan'),false)
  await page.click('#refs button')
  assert.equal(await page.evaluate(()=>document.activeElement.id),'note-1')
  await checkPrompt(topic,report.answer)
  await page.click('#again')
  await start(how,true)
  await response(plan)
  await hide('#stopReading')
  await view('#planLabel')
  assert.equal(await page.isVisible('#steps'),false)
  await page.click('#planLabel')
  await view('#steps li')
  assert.equal(await page.locator('#steps li').count(),plan.steps.length)
  for(const [i,step] of plan.steps.entries()){
    const line=await page.locator('#steps li').nth(i).innerText()
    for(const text of Object.values(step))assert.ok(line.includes(text))
  }
  await checkPrompt(how,plan.answer,true)
  await page.click('#again')
  await start(topic)
  await page.click('#stopReading')
  await hide('#stopReading')
  await response(report) // A late model response must not overwrite the original.
  assert.match(await page.innerText('#agentText'),/停止|取消/)
  assert.equal(await page.innerText('#notes .excerpt'),material.extract)
  assert.equal(await page.evaluate(()=>fake.closed.filter(s=>s==='read').length),3)
  await page.click('#again')
  await start(topic)
  await response({...report,refs:[2]})
  await hide('#stopReading')
  assert.match(await page.innerText('#agentText'),/引用|格式/)
  assert.equal(await page.innerText('#notes .excerpt'),material.extract)
  assert.ok(!(await page.innerText('#result')).includes(report.summary))
  await page.click('#again')
  empty=true
  await start(topic)
  await response({...report,refs:[],cards:[],summary:''})
  await hide('#stopReading')
  assert.equal(await page.innerText('#advice'),report.answer)
  assert.equal(await page.locator('#refs button').count(),0)
  assert.match(await page.innerText('#result'),/通用知识|无原帖|无材料/)
  await page.click('#again')
  await page.uncheck('#deep')
  empty=false
  await page.fill('#topic','键值缓存原理')
  await page.click('#submit')
  await view('#notes article')
  assert.equal(await page.evaluate(()=>fake.calls.length),10)
  await page.goto('chrome-extension://'+id+'/search.html#limited')
  await page.reload()
  await view('#deep')
  await page.waitForFunction(()=>document.querySelectorAll('#effortOptions input').length===2)
  assert.equal(await effortValue(),'低')
  await page.goto('chrome-extension://'+id+'/search.html#legacy')
  await page.reload()
  await hide('#connectionHint')
  await page.check('#deep')
  await view('#connectionHint')
  assert.equal(await page.isDisabled('#effortToggle'),true)
  assert.equal(await page.locator('#effortOptions input').count(),1)

  // Only the newer bridge exposes a model catalog and independent answer detail.
  await page.goto('chrome-extension://'+id+'/search.html#catalog')
  await page.reload()
  await view('#modelToggle')
  const options=key=>page.locator('#'+key+'Options input').evaluateAll(list=>list.map(i=>i.value))
  const chosen=key=>page.locator('#'+key+'Options input:checked').inputValue()
  await selectSetting('model','gpt-6.3-astra')
  assert.deepEqual(await options('effort'),['low','medium','high','xhigh','max','ultra','persistent'])
  assert.deepEqual(await options('detail'),['brief','standard','detailed'])
  await selectSetting('effort','ultra')
  await selectSetting('detail','detailed')
  assert.equal(await chosen('effort'),'ultra')
  assert.equal(await page.innerText('#modelValue'),'GPT-6.3-Astra')
  for(const [width,height] of [[320,568],[375,667],[1280,870]]){
    await checkMenus(width,height,['model','effort','detail'])
  }
  await selectSetting('model','gpt-6-luna')
  assert.deepEqual(await options('effort'),['low','high'])
  assert.equal(await chosen('effort'),'low')
  assert.equal(await chosen('detail'),'detailed')
  await selectSetting('effort','high')
  await selectSetting('model','gpt-6.3-astra')
  assert.equal(await chosen('effort'),'ultra')
  await selectSetting('model','gpt-6-luna')
  assert.equal(await chosen('effort'),'high')
  assert.equal(await chosen('detail'),'detailed')
  assert.equal(await page.evaluate(()=>fake.calls.length),0)
  await page.reload()
  await view('#modelToggle')
  const saved={model:'gpt-6-luna',effort:'high',detail:'detailed'}
  for(const [key,value] of Object.entries(saved))assert.equal(await chosen(key),value)
  assert.deepEqual(await options('effort'),['low','high'])
  assert.ok(!(await options('model')).includes('extra-model'))
  await page.click('#modelToggle')
  await page.evaluate(()=>{fake.extraModel=true;fake.hold=true})
  await page.click('#refreshModels')
  await page.fill('#topic',topic)
  await page.keyboard.press('Enter')
  assert.ok(await page.isVisible('#compose'))
  assert.equal(await page.evaluate(()=>fake.calls.length),0)
  await page.evaluate(()=>{fake.hold=false;fake.resume()})
  await page.waitForSelector('#modelOptions input[value="extra-model"]',{state:'attached'})
  await page.keyboard.press('Escape')
  await hide('#modelList')
  for(const [key,value] of Object.entries(saved))assert.equal(await chosen(key),value)
  assert.equal(await page.evaluate(()=>fake.calls.length),0)
  await start(topic,false,saved)
  await response(report)
  await hide('#stopReading')
  const label=await page.innerText('#reportLabel')
  assert.ok(label.includes('GPT-6-Luna · 高强度 · 详细'),label)
  const download=page.waitForEvent('download')
  await page.click('#download')
  const text=await fs.readFile(await (await download).path(),'utf8')
  assert.ok(text.includes(label))
  assert.ok(!text.includes(focus))
  assert.deepEqual(errors,[])
}

async function main(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'shidu-agent-test-'))
  const dir=path.resolve(__dirname,'../extension')
  let ctx
  try{
    await fs.writeFile(path.join(root,'manifest.json'),JSON.stringify({
      manifest_version:3,name:'Halftick Agent Test',version:'1.0.0',permissions:['storage']
    }))
    for(const name of await fs.readdir(dir)){
      if(/^[a-z]+\.(?:mjs|css)$/.test(name)||name==='mark.svg')await fs.copyFile(path.join(dir,name),path.join(root,name))
    }
    await fs.writeFile(path.join(root,'mock.js'),'('+stub.toString()+')()')
    const html=await fs.readFile(path.join(dir,'search.html'),'utf8')
    await fs.writeFile(path.join(root,'search.html'),html.replace('<head>','<head><script src="mock.js"></script>'))
    ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,executablePath:process.env.CHROME_BIN||undefined,
      args:['--disable-background-networking','--disable-gpu','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND',
            '--disable-extensions-except='+root,'--load-extension='+root]})
    await scenario(ctx)
    console.log('PASS · Codex 模拟拆词、模型与强度联动、独立详略、设置保存、导出、窄屏、隐私和兼容旧助手')
  }finally{
    await ctx?.close()
    await fs.rm(root,{recursive:true,force:true})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
