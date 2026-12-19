// Only compiled for CHECK=1. Isolated bundle ID, no paid calls.
import Cocoa
import WebKit
func check(_ w:WKWebView){
    let path=ProcessInfo.processInfo.environment["PREVIEW"]
    func run(){
        let js = #"""
        const $=id=>document.getElementById(id),d=window.halftickDesktop
        const wait=ms=>new Promise(done=>setTimeout(done,ms))
        await wait(400)
        if(!d || !$('submit').onclick && !$('ask').onsubmit)throw Error('UI '+window.failure)
        const state=await d.send({type:'agent-status'})
        const invalid=await d.send({type:'agent-call',stage:'invalid',data:{}})
        if(invalid.ok||invalid.code!=='input')throw Error('channel failed '+JSON.stringify(invalid))
        if(!$('deep').checked)$('deep').click()
        for(let i=0;i<80&&$('modelToggle').disabled;i++)await wait(100)
        if(state.models?.length&&!$('modelOptions').childElementCount)throw Error('no model choices')
        $('deep').click()
        $('topic').value='KV Cache 是什么？'
        $('topic').dispatchEvent(new Event('input'))
        $('selected').click()
        const engine=document.querySelector('.sourceName select');engine.value='Bing';engine.dispatchEvent(new Event('change'))
        const desired=['github','hn','wiki','zhihu','google','x','xhs']
        for(const el of document.querySelectorAll('.choice button[data-id]')){
          if(desired.includes(el.dataset.id)!==(el.getAttribute('aria-pressed')==='true'))el.click()
        }
        $('connect').click()
        await wait(100)
        $('submit').click()
        for(let i=0;i<240&&$('result').hidden;i++)await wait(100)
        if($('result').hidden)throw Error('not done '+window.failure+' '+document.body.innerText.slice(-350))
        if(testRead){
          const answer=await d.call('read',{topic:'KV Cache 是什么？',focus:'',intent:'concept',picks:[]},null,
            {model:'gpt-6-luna',effort:'low',detail:'brief'})
          if(!answer.ok||!answer.data.answer)throw Error('Codex read '+answer.code)
        }
        if(window.failure)throw Error(window.failure)
        return {available:state.available,models:state.models?.length,stats:$('stats').innerText,coverage:$('coverage').innerText,errors:window.failure||''}
        """#
        w.callAsyncJavaScript(js,arguments:["testRead":ProcessInfo.processInfo.environment["TEST_READ"]=="1"],in:nil,in:.page){result in
            if case .success(let obj) = result, let dict = obj as? Object {print(dict["stats"] as? String ?? "", dict["models"] ?? 0, dict["coverage"] as? String ?? "")}else{print(result)}
            if case .failure = result {exit(1)}
            exit(0)
        }
    }
    DispatchQueue.main.asyncAfter(deadline:.now()+0.55){
        guard let path=path else{return run()}
        w.takeSnapshot(with:nil){image,_ in
            if let tiff=image?.tiffRepresentation,let bitmap=NSBitmapImageRep(data:tiff){
                try? bitmap.representation(using:.png,properties:[:])?.write(to:URL(fileURLWithPath:path))
            }
            run()
        }
    }
}
