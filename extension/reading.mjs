// Decide what fits before rendering. A short item must not displace the lead.
export function readingPlan(notes,seconds=30) {
  const budget=[15,30,60].includes(seconds) ? seconds : 30
  const limit={15:1,30:2,60:3}[budget]
  const visible=[], later=[]
  let total=0,skipped=0
  for (const note of notes) {
    const b=note.brief
    if (b?.eligible!==true || !b.summary || !b.value || !Number.isSafeInteger(b.seconds) || b.seconds<=0) {
      skipped++
      continue
    }
    if (visible.length>=limit || (visible.length && total+b.seconds>budget)) {
      later.push(note)
      continue
    }
    visible.push(note)
    total+=b.seconds
  }
  return {budget,total,visible,later,skipped}
}

// These examples are invented. They have no source IDs and never enter feedback or exports.
export const examples = [
  {date:'2026-12-16T01:35:00Z',title:'模型更快，用户却等得更久？',body:'对比两种推理服务时，我们固定请求长度与并发数，把排队时间和模型计算时间分开记录。',topics:['AI Infra']},
  {date:'2026-12-15',title:'让下一位同事能复现实验',body:'每次跑实验都把数据版本、代码提交号和随机种子写进同一个结果目录。',topics:['科研工具']},
  {date:'2026-12-14T07:12:00Z',title:'开完会，谁来跟进？',body:'把每项决议整理成一行，标记负责人、交付物和截止时间，散会前留两分钟逐条确认。',topics:['工作效率']},
  {title:'这个神器一定要试试',body:''}
]
