// Parse the fenced blocks emitted by mac/vision.js. Local screen excerpts
// never acquire a social-media URL or a guessed account identity.
export async function parseScreens(text) {
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/)
  if (lines[0]!=='# 小红书截图速读') throw new Error('文件类型不符')
  const results=[]
  for (let i=1;i<lines.length && results.length<100;i++){
    const section=/^## 截图 ([1-9]\d{0,4})$/.exec(lines[i])
    if(!section) continue
    const fence=/^(`{3,})text$/.exec(lines[i+2]||'')
    if (!fence) continue
    const end=lines.indexOf(fence[1],i+3)
    if(end<0) break
    const ocr=lines.slice(i+3,end).join(' ').trim().replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g,'$1')
    i=end
    if(!ocr) continue
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ocr))
    const id='screen-'+Array.from(new Uint8Array(bytes).slice(0,12),b=>b.toString(16).padStart(2,'0')).join('')
    results.push({id,screen:true,title:'截图 '+section[1],ocr,opened:true})
  }
  if(!results.length) throw new Error('没有识别结果')
  return results
}
