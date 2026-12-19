// Keep day-only dates independent of the viewer's time zone. Never let
// Date.parse guess a zone or silently roll an impossible day into next month.
const timestamp=/^(?!0000)\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)))?$/
export function sourceDate(input){
  if(typeof input!=='string'||!timestamp.test(input))return ''
  const day=input.slice(0,10),d=new Date(day)
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===day?input:''
}

// Date-only metadata is a calendar day, never an implicit UTC midnight.
const beijing = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', minute:'2-digit', hourCycle:'h23'
})
export function publication(row){
  const date=sourceDate(row.date)
  // Search snippets can show the original publication OR the last update.
  if(row.platform==='google')return date?{date,text:'网页标注 '+date.slice(0,10)}:{text:'网页日期未知'}
  const kind=row.dateKind||(row.platform==='wiki'?'updated':row.kind==='GitHub 仓库简介'?'created':'published')
  const created=kind==='created'
  if(!date)return {text:created?'创建时间未知':kind==='updated'?'更新时间未知':'发布时间未知'}
  const stamp=new Date(date)
  const label=created?'创建于':kind==='updated'?'更新于':'发布于'
  const exact=date.length>10
  return {text:label+' '+(exact?beijing.format(stamp):date),date,exact}
}

export function publicationNode(row){
  const {date,text,exact}=publication(row)
  const el=document.createElement(date?'time':'span')
  el.className='publication'
  el.textContent=text
  if(date)el.dateTime=date
  if(exact)el.title='北京时间（UTC+8）'
  return el
}
