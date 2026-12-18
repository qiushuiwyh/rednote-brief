// Only the public MediaWiki search + plain-text introduction APIs.
// Use a single language per request; keep the title so attribution stays visible.
export async function searchWiki(query,{signal}={}){
  const lang=/\p{Script=Han}/u.test(query)?'zh':'en'
  const base='https://'+lang+'.wikipedia.org'
  const url=new URL(base+'/w/api.php')
  url.search=new URLSearchParams({action:'query',generator:'search',gsrsearch:query,gsrlimit:'5',gsrnamespace:'0',
    prop:'extracts',exintro:'1',explaintext:'1',exchars:'1100',exlimit:'5',format:'json',formatversion:'2',origin:'*'})
  try{
    const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal})
    if(!response.ok)return {status:[403,429].includes(response.status)?'blocked':'unavailable',items:[]}
    const result=await response.json()
    if(result.error)throw Error('api')
    const items=(result.query?.pages||[]).slice(0,5).filter(p=>p.ns===0 && p.pageid && p.title && p.extract).map(p=>({
      id:lang+p.pageid,platform:'wiki',title:p.title.slice(0,160),
      url:base+'/wiki/'+encodeURIComponent(p.title.replaceAll(' ','_')),
      body:p.extract.slice(0,1200),coverage:'excerpt',kind:'条目引言',author:'维基百科贡献者',license:'CC BY-SA 4.0'
    }))
    return {status:items.length?'ok':'empty',items}
  }catch{return {status:'unavailable',items:[]}}
}
