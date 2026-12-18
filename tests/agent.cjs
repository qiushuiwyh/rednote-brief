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
    return {ok:true,available:true,version:1}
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
  const id=await page.locator('extensions-item').filter({hasText:'Shidu Agent Test'}).first().getAttribute('id')
  const view=s=>page.locator(s).first().waitFor({state:'visible'})
  const hide=s=>page.locator(s).first().waitFor({state:'hidden'})
  const response=data=>page.evaluate(d=>window.fake.respond(d),data)
  await page.goto('chrome-extension://'+id+'/search.html')
  await view('#setup')
  assert.deepEqual(errors,[])
  assert.equal(await page.evaluate(()=>chrome.runtime.getManifest().permissions.includes('nativeMessaging')),false)
  assert.equal(await page.evaluate(()=>window.fake.statusCalls),1)
  for(const id of ['github','hn'])await page.click('button[data-id="'+id+'"]')
  await page.click('#connect')
  await view('#deep')
  assert.equal(await page.isChecked('#deep'),false)
  await page.check('#deep')
  await view('#share')
  const topic='KV cache 是什么？'
  const how='如何优化 KV cache？'
  async function start(question,share=false){
    assert.equal(await page.isChecked('#share'),false)
    if(share)await page.check('#share')
    await page.fill('#topic',question)
    await page.fill('#focus',focus)
    const n=queries.length
    await page.click('#submit')
    await view('#stopReading')
    const {calls,hosts}=await page.evaluate(()=>({calls:fake.calls,hosts:fake.hosts}))
    assert.ok(hosts.every(h=>h==='org.rednotebrief.local'))
    assert.equal(queries.length,n+1)
    assert.equal(queries[n],'键值缓存原理')
    assert.equal(calls.length,(n+1)*2)
    const [before,after]=calls.slice(-2)
    assert.deepEqual(before.frame,{type:'agent-call',stage:'plan',data:{topic:question}})
    assert.equal(after.frame.stage,'read')
    assert.ok(after.visible,'精选应在请求解读之前出现')
    assert.equal(after.cards,empty?0:1)
    const packet=after.frame.data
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
  await page.click('#refs button')
  assert.equal(await page.evaluate(()=>document.activeElement.id),'note-1')
  await checkPrompt(topic,report.answer)
  await page.click('#again')
  await start(how,true)
  await response(plan)
  await hide('#stopReading')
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
  assert.deepEqual(errors,[])
}

async function main(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'shidu-agent-test-'))
  const dir=path.resolve(__dirname,'../extension')
  let ctx
  try{
    await fs.writeFile(path.join(root,'manifest.json'),JSON.stringify({
      manifest_version:3,name:'Shidu Agent Test',version:'1.0.0',permissions:['storage']
    }))
    for(const name of await fs.readdir(dir)){
      if(/^[a-z]+\.(?:mjs|css)$/.test(name))await fs.copyFile(path.join(dir,name),path.join(root,name))
    }
    await fs.writeFile(path.join(root,'mock.js'),'('+stub.toString()+')()')
    const html=await fs.readFile(path.join(dir,'search.html'),'utf8')
    await fs.writeFile(path.join(root,'search.html'),html.replace('<head>','<head><script src="mock.js"></script>'))
    ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,executablePath:process.env.CHROME_BIN||undefined,
      args:['--disable-background-networking','--disable-gpu','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND',
            '--disable-extensions-except='+root,'--load-extension='+root]})
    await scenario(ctx)
    console.log('PASS · Codex 模拟拆词、先出精选、隐私、概念和计划、Prompt、中止、引用错位及无来源')
  }finally{
    await ctx?.close()
    await fs.rm(root,{recursive:true,force:true})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
