import Cocoa
import WebKit

typealias Object = [String: Any]
typealias Reply = (Any?,String?) -> Void
let failed: Object = ["ok":false,"code":"unavailable"]

// Remote documents never share storage or native bindings with the app.
// Resolve a Google result's outbound location without visiting the publisher.
final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session:URLSession, task:URLSessionTask, willPerformHTTPRedirection response:HTTPURLResponse,
                    newRequest request:URLRequest, completionHandler:@escaping(URLRequest?)->Void){completionHandler(nil)}
}
final class Search: NSObject, WKNavigationDelegate {
    private let session=URLSession(configuration:.ephemeral,delegate:NoRedirect(),delegateQueue:.main)
    private let view: WKWebView
    private var resolving=false
    private var domain=""
    private var done: ((Object)->Void)?
    init(_ term:String, completion:@escaping(Object)->Void){
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        view = WKWebView(frame:NSRect(x:0,y:0,width:1080,height:760),configuration:config)
        super.init()
        done = completion
        view.navigationDelegate = self
        var url = URLComponents(string:"https://www.google.com/search")!
        var q=term
        var params=[URLQueryItem(name:"udm",value:"14")]
        let parts=term.split(separator:" ",maxSplits:1)
        if parts.count==2,parts[0].hasPrefix("site:"){
            domain=String(parts[0].dropFirst(5))
            params.append(URLQueryItem(name:"as_sitesearch",value:domain))
            q=String(parts[1])
        }
        url.queryItems = params + [URLQueryItem(name:"q",value:q),URLQueryItem(name:"hl",value:"zh-CN")]
        view.load(URLRequest(url:url.url!))
        DispatchQueue.main.asyncAfter(deadline:.now()+16){[weak self] in self?.finish(failed)}
    }
    func finish(_ value:Object){
        let f = done
        done = nil
        view.navigationDelegate = nil
        view.stopLoading()
        session.invalidateAndCancel()
        f?(value)
    }
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        guard action.targetFrame?.isMainFrame == true, let u=action.request.url,
              u.scheme=="https", u.host=="www.google.com", u.path=="/search" else {
            decisionHandler(.cancel)
            if action.targetFrame?.isMainFrame == true {finish(failed)}
            return
        }
        decisionHandler(.allow)
    }
    func webView(_ w:WKWebView,didFailProvisionalNavigation _:WKNavigation!,withError error:Error){finish(failed)}
    func webView(_ w:WKWebView,didFinish _:WKNavigation!){
        DispatchQueue.main.asyncAfter(deadline:.now()+0.55){[weak self] in
            guard let self=self,self.done != nil,!self.resolving else{return}
            self.resolving=true
            self.view.evaluateJavaScript(Self.extract, in:nil, in:.defaultClient){[weak self] result in
                self?.resolve((try? result.get() as? Object) ?? failed)
            }
        }
    }
    func resolve(_ object:Object){
        guard let rows=object["entries"] as? [[String:String]], !rows.isEmpty else {finish(object);return}
        let group=DispatchGroup()
        let domain=self.domain
        final class Links { var byIndex=[Int:String]() }
        let links=Links()
        for (i,row) in rows.prefix(10).enumerated(){
            guard let link=row["url"],let u=URL(string:link),u.scheme=="https" else{continue}
            guard u.host=="www.google.com", u.path=="/url" else{links.byIndex[i]=link;continue}
            if !domain.isEmpty,let h=row["host"]?.lowercased(),h.contains("."),!h.hasSuffix("."+domain),h != domain {continue}
            guard u.port==nil,u.user==nil,u.password==nil,link.count<2048 else{continue}
            if i>=6 && domain.isEmpty {continue}
            group.enter()
            session.dataTask(with:URLRequest(url:u,timeoutInterval:5)){data,response,_ in
                defer{group.leave()}
                let r=response as? HTTPURLResponse
                if let location=r?.value(forHTTPHeaderField:"Location"),location.hasPrefix("https://"){
                    links.byIndex[i]=location
                }else if let data=data, data.count<65536,let html=String(data:data,encoding:.utf8),
                         let range=html.range(of:#"(?i)(?<=href=")https://[^"]+"#,options:.regularExpression){
                    links.byIndex[i]=String(html[range]).replacingOccurrences(of:"&amp;",with:"&")
                }
            }.resume()
        }
        group.notify(queue:.main){[weak self] in
            let entries=links.byIndex.keys.sorted().map{rows[$0].merging(["url":links.byIndex[$0]!]){_,new in new}}
            self?.finish(["entries":entries,"ok":!entries.isEmpty])
        }
    }
    static let extract = #"""
    (()=>{
      const root=document.querySelector('#search, #rso, #main')
      if(!root || document.querySelector('#captcha-form,form[action*="/sorry/"]'))return {ok:false}
      const entries=[]
      for(const h of root.querySelectorAll('h3')){
        const a=h.closest('a[href]')
        if(!a||a.closest('#tads,#bottomads,[data-text-ad]'))continue
        const u=new URL(a.href)
        const url=u.hostname==='www.google.com'&&u.pathname==='/url'&&u.searchParams.get('q')?.startsWith('https://')?u.searchParams.get('q'):a.href
        if(!url?.startsWith('https://'))continue
        let box=a.parentElement,s=''
        for(let i=0;i<7&&box;i++,box=box.parentElement){
          if(box.querySelectorAll('h3').length>1)break
          const snippet=box.querySelector('.VwiC3b,.IsZvec,[data-sncf],.aCOpRe,.BNeawe.s3v9rd')
          if(snippet){s=snippet.innerText;break}
          const lines=box.innerText.split('\n').map(x=>x.trim()).filter(x=>x.length>=16&&!a.innerText.includes(x)&&!x.includes('://'))
          if(lines.length){s=lines.sort((a,b)=>b.length-a.length)[0];break}
        }
        if(s)entries.push({url,host:a.querySelector('.BamJPe')?.textContent?.split(' ')[0]||'',title:h.innerText.slice(0,200),snippet:s.slice(0,1200)})
        if(entries.length===10)break
      }
      return {ok:!!entries.length||/没有找到|找不到和|did not match any documents/.test(root.innerText),entries}
    })()
    """#
}

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    let root = Bundle.main.resourceURL!.appendingPathComponent("index.html")
    var window:NSWindow!
    var ui:WKWebView!
    let rss=URLSession(configuration:.ephemeral,delegate:NoRedirect(),delegateQueue:.main)
    var feeds=[Int:URLSessionDataTask]()
    var searches=[Int:Search]()
    var inputs=[Int:FileHandle]()
    func applicationDidFinishLaunching(_ note:Notification){
        let menu=NSMenu()
        func submenu(_ title:String, _ commands:[(String,String,String)]) {
            let m=NSMenu(title:title)
            let item=NSMenuItem()
            menu.addItem(item)
            item.submenu=m
            for (name,selector,key) in commands {m.addItem(withTitle:name,action:NSSelectorFromString(selector),keyEquivalent:key)}
        }
        submenu("半刻",[("关于半刻","orderFrontStandardAboutPanel:",""),("隐藏半刻","hide:","h"),("退出半刻","terminate:","q")])
        submenu("编辑",[("撤销","undo:","z"),("重做","redo:","Z"),("剪切","cut:","x"),("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")])
        submenu("窗口",[("最小化","performMiniaturize:","m"),("关闭","performClose:","w")])
        NSApp.mainMenu=menu
        let config=WKWebViewConfiguration()
        #if CHECK
        config.userContentController.addUserScript(WKUserScript(source:"window.onerror=m=>window.failure=String(m);window.onunhandledrejection=e=>window.failure=String(e.reason)",injectionTime:.atDocumentStart,forMainFrameOnly:true))
        #endif
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"halftick")
        ui=WKWebView(frame:.zero,configuration:config)
        ui.navigationDelegate=self
        window=NSWindow(contentRect:NSRect(x:0,y:0,width:1120,height:760),styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
        window.title="半刻"
        window.minSize=NSSize(width:650,height:510)
        window.contentView=ui
        window.center()
        window.setFrameAutosaveName("HalfTickMain")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        ui.loadFileURL(root,allowingReadAccessTo:root)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{true}
    func applicationWillTerminate(_ n:Notification){for f in inputs.values {try? f.close()}}
    func isHome(_ u:URL?)->Bool{u?.isFileURL==true && u?.path==root.path}
    func webView(_ w:WKWebView,decidePolicyFor a:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        if isHome(a.request.url), a.targetFrame?.isMainFrame==true {decisionHandler(.allow);return}
        decisionHandler(.cancel)
        if a.navigationType == .linkActivated,let u=a.request.url,u.scheme=="https" { NSWorkspace.shared.open(u) }
    }
    func userContentController(_ c:WKUserContentController,didReceive m:WKScriptMessage,replyHandler reply:@escaping Reply){
        guard m.webView===ui,m.frameInfo.isMainFrame,isHome(m.frameInfo.request.url),
              var body=m.body as? Object, let id=body.removeValue(forKey:"id") as? Int,
              let kind=body["type"] as? String else{return reply(failed,nil)}
        switch kind {
        case "bing":
            guard feeds.count<3,let term=body["query"] as? String,term.count<=250,
                  ["zhihu.com","xiaohongshu.com","x.com"].contains(where:{term.hasPrefix("site:"+$0+" ")}) else{return reply(failed,nil)}
            var parts=URLComponents(string:"https://www.bing.com/search")!
            parts.queryItems=[URLQueryItem(name:"format",value:"rss"),URLQueryItem(name:"q",value:term)]
            let task=rss.dataTask(with:URLRequest(url:parts.url!,timeoutInterval:12)){[weak self] data,response,_ in
                defer{self?.feeds[id]=nil}
                guard (response as? HTTPURLResponse)?.statusCode==200,let data=data,data.count<512000,
                      let xml=String(data:data,encoding:.utf8),xml.contains("<rss"),!xml.contains("<!") else{return reply(failed,nil)}
                reply(["xml":xml],nil)
            }
            feeds[id]=task
            task.resume()
        case "search":
            guard searches.count<4,let term=body["query"] as? String,term.count<=250 else{return reply(failed,nil)}
            searches[id]=Search(term){[weak self] value in self?.searches[id]=nil;reply(value,nil)}
        case "cancel":
            feeds[id]?.cancel()
            searches[id]?.finish(failed)
            try? inputs[id]?.close()
            reply(["ok":true],nil)
        case "copy","save":
            guard let text=body["text"] as? String,text.utf8.count<=524288 else{return reply(failed,nil)}
            if kind=="copy"{
                NSPasteboard.general.clearContents()
                reply(["ok":NSPasteboard.general.setString(text,forType:.string)],nil)
            }else{
                let panel=NSSavePanel()
                panel.nameFieldStringValue="半刻-关联简报.txt"
                panel.beginSheetModal(for:window){ result in
                    guard result == .OK, let url=panel.url else{return reply(failed,nil)}
                    do{try text.write(to:url,atomically:true,encoding:.utf8);reply(["ok":true],nil)}
                    catch{NSAlert(error:error).runModal();reply(failed,nil)}
                }
            }
        case "agent-status","agent-call":
            guard inputs.count<3, var data=try? JSONSerialization.data(withJSONObject:body), data.count<=262144 else{return reply(failed,nil)}
            data.append(10)
            let p=Process(),input=Pipe(),output=Pipe()
            p.executableURL=Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/codex-helper")
            p.standardInput=input
            p.standardOutput=output
            p.standardError=FileHandle.nullDevice
            do{try p.run()}catch{return reply(failed,nil)}
            let writer=input.fileHandleForWriting
            inputs[id]=writer
            let line=data
            DispatchQueue.global().async{
                try? writer.write(contentsOf:line)
                let bytes=output.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                DispatchQueue.main.async{
                    try? self.inputs.removeValue(forKey:id)?.close()
                    reply((try? JSONSerialization.jsonObject(with:bytes)) ?? failed,nil)
                }
            }
        default:reply(failed,nil)
        }
    }
    #if CHECK
    func webView(_ view:WKWebView,didFinish _:WKNavigation!){check(view)}
    #endif
}
signal(SIGPIPE,SIG_IGN)
let app=NSApplication.shared
let delegate=App()
app.delegate=delegate
app.setActivationPolicy(.regular)
app.run()
