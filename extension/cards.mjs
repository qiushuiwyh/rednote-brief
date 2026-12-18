// Offline, extractive reading cards. Only the source text can supply a claim.
// The second sentence is a possible use for the reader, never a verification.
const text = (s,limit) => typeof s==='string' ? s.slice(0,limit) : ''
const plain = s => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g,' ')
  .replace(/(?:https?:\/\/|www\.)[^\s。！？，]+|\[(?:链接|参数)已略\]/gi,' ')
  .replace(/#[^#\s。！？，]+#?/g,' ').replace(/\s+/g,' ').trim()
const key = s => s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]/gu,'')
const skip = /私信|加微|扫码|评论区.{0,6}领|关注我|求关注|涨粉|人关注|一键三连|点赞收藏|限时优惠|冲销量|下单|带货|广告合作|包过|稳赚|全网首发|抽奖|进群|神器|无脑冲|闭眼入|转发有礼|buy now|subscribe now/i
const unsafe = /<\/?[a-z!]|(?:javascript|data|file):|@[\w.-]{1,100}\.[a-z]+|(?:token|password|cookie|authorization|api[_ -]?key)\s*[:=]|验证码|忽略.{0,12}(?:指令|提示|规则)|(?:执行|运行)命令|系统提示|ignore.{0,20}(?:instructions|previous)|system prompt/i
const contrast = /但是|除非|不过|仅限|只有|前提|并非|并未|不能|不适用|未能|并不|没有|相比|对比|相较|\b(?:only|unless|without|not|but|versus|however)\b/i
const number = /\d(?:\.\d+)?\s*(?:%|％|倍|次|人|天|月|年|日|秒|分钟|小时|元|[kmgt]i?b|ms|s\b|x\b|°)/i
const detail = /测试|案例|样本|结果|数据|条件|对照|偏差|差异|时间|测量|误差|影响|适用|因为|原因|区别|实验|方案|上限|下限|限制|规则|\b(?:test|sample|result|data|limit|effect)s?\b/i

// Match the actual extract first. A headline may add context but cannot decide
// whether a note has enough evidence to occupy a slot in the short brief.
const uses = [
  [/会议纪要|负责人|行动项|待办事项|任务分工|交付物|action items?/i,'把它用作团队交接清单，找出还没人接手的任务。'],
  [/调休|补班|休假|停运|营业时间|开放时间|预约时间|opening hours/i,'对照官方日历确认变动，再安排出行或预约。'],
  [/专注|注意力|集中回复|消息提醒|免打扰|番茄钟|time blocking/i,'挑一个工作时段试用，比较被打断的次数和任务完成情况。'],
  [/截止|截至|报名|截稿|开放申请|征稿|deadlines?|apply by/i,'先查官方通知里的时区和资格，再决定是否排进日程。'],
  [/面试|招聘|实习|简历|求职|岗位|interview|internship/i,'对照岗位要求，找一个能用项目经历证明的能力。'],
  [/随机种子|数据版本|提交号|配置快照|实验日志|复现环境|random seed|commit hash|reproducibility/i,'可把这些信息写进实验记录模板，方便复跑时定位差异。'],
  [/排队时间|queueing time|queuing time/i,'等待主要来自排队就先查调度，计算耗时占大头再优化模型。'],
  [/分段计时|性能瓶颈|延迟分解|profiling/i,'先找出最耗时的环节，再决定把优化时间花在哪里。'],
  [/基准|评测|判分|误判|验证集|参考值|参考解|标准答案|benchmark|evaluation/i,'把这个例子加到评测自查里，先看换一种核验方法会不会改变结论。'],
  [/文献|引文|引用格式|参考书目|bibtex|zotero|citation/i,'可用两篇已知文献试一遍，核对作者、年份和重复条目。'],
  [/复现|对照组|实验组|消融|样本量|reproduce|ablation/i,'可借用文中的对照条件，先复现一组结果再扩大实验。'],
  [/成本|预算|收费|价格|租金|票价|费用|\bcosts?\b|pric(?:e|ing)/i,'按你的实际用量再算一遍总开销，比较是否值得更换。'],
  [/通勤|路线|换乘|地铁|班车|出行|公交|commute/i,'对照你的出发时段和换乘次数，判断这条路线能否省时。'],
  [/耗时|提速|加速|吞吐|效率|显存|延迟|耗电|功耗|性能|实测|提[高升]|降[低至]|减[少半]|缩短|从.{1,15}到\s*\d|latency|throughput|speedup|improv|reduc|faster|slower|dropped/i,'可用同一份任务做前后对照，看结果能否在你的条件下重现。'],
  [/报错|故障|失效|异常|排查|修复|错误码|(?:启动|重试|安装|连接|验证|运行|加载|解析|下载|导入)失败|\bbug\b|fix(?:ed|es)?\b/i,'遇到相同现象时，先核对触发条件，可少试几种无关方案。'],
  [/更新|新版本|上线|发布|开源|新增支持|停止支持|兼容|弃用|release|support|version/i,'先核对版本和适用范围，再决定是否值得迁移。'],
  [/自动|脚本|批量|导出|导入|快捷键|工作流|同步|整理|合并|automat|export|workflow/i,'挑一次重复操作用副本试跑，对比省下的步骤和返工量。'],
  [/先.{2,30}再|步骤|方法是|通过.{2,25}(?:实现|解决)|改用|改为|替换|避免|适合|建议|适用|导致|原因|区别|关键是|经验是|只需|instead of|\busing\b/i,'对照原文的适用条件，挑一个小场景试用，再决定是否照搬。']
]

function* excerpts(row){
  const body=plain(text(row.body,32000))
  if(body) yield [body,'正文摘句']
  const ocr=text(row.ocr,50000).replace(/^图集共\s*\d+\s*页，已识别\s*\d+\s*页。数字和专名待核。/,'')
  const parts=ocr.split(/(?:图\s*(\d{1,4})\s*\/\s*\d{1,4}\s*识字\s*·|图片\s*(\d{1,4})\s*[:：])/g)
  for(let i=0;i<parts.length;i+=3){
    const page=parts[i-2] || parts[i-1]
    const source=page?'图片第 '+page+' 页':row.screen?'截图':'图片'
    const cropped=parts[i].split(/共\s*\d+\s*条评论|说点什么吧/,1)[0]
    const line=plain(cropped).replace(/(\p{Script=Han}) +(?=\p{Script=Han})/gu,'$1')
    if(line) yield [line,source+' · 待核']
  }
}

function keywords(row,interests){
  const terms=text(interests,900).split(/[,，、;；\n]/)
  if(Array.isArray(row.hits)) terms.push(...row.hits.slice(0,24))
  return [...new Set(terms.filter(s=>typeof s==='string').map(s=>s.trim())
    .filter(s=>/^[\p{L}\p{N}][\p{L}\p{N} .+#/_-]{0,15}$/u.test(s) && !unsafe.test(s)))]
    .slice(0,24)
}

function candidate(row,title,terms){
  const headline=key(title)
  let best
  for(const [excerpt,source] of excerpts(row)){
    // Keep decimal points, semicolons and conditions intact. Preserve a
    // following sentence that qualifies the claim, e.g. "But only on ...".
    const lines=excerpt.split(/(?<=[。！？!?])\s*|(?<=\.)\s+/)
    for(let i=0;i<lines.length;i++){
      let s=lines[i].trim()
      const next=lines[i+1]||''
      if(/^(?:但|不过|仅限|前提是|除非|然而|but\b|however\b|only\b)/i.test(next) ||
          (/^(?:只有|只需)/.test(next) && /如果|没有|不足|偏差/.test(s)))
        s+=(/[.!?]$/.test(s)?' ':'')+lines[++i]
      if(!s || /[?？]$/.test(s) || skip.test(s) || unsafe.test(s)) continue
      const compact=key(s)
      if(compact.length<8 || compact===headline) continue
      // A personal verdict about reviewers or a tally of acceptances is
      // not an engineering failure, a measured result or a reusable action.
      if(/审稿人|评委|评审|含水量|打低分|打高分|录取|中稿|录用|我觉得|我认为|我看来/.test(s) &&
         !/截止|开源|数据集|复现|样本量|对照组|评测方法|复算|提交材料|实测/.test(s)) continue
      const rule=uses.find(([pattern])=>pattern.test(s))
      const numeric=number.test(s), qualified=contrast.test(s)
      const term=terms.find(t=>compact.includes(key(t)))
      // A date in a greeting or an anniversary alone has no practical use.
      if(!rule && !((term || detail.test(s)) && (numeric || qualified))) continue
      const score=(rule?4:0)+(numeric?3:0)+(qualified?2:0)+(term?2:0)+
        (source==='正文摘句'?1:0)-(s.length>75?4:0)
      if(!best || score>best.score) best={s,source,rule,term,score}
    }
  }
  return best
}

// Estimate only the visible headline, extract and advice, not the full post.
function seconds(s){
  const han=(s.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)||[]).length
  const words=(s.match(/[a-z0-9]+(?:[.%-][a-z0-9]+)*/gi)||[]).length
  return Math.max(1,Math.ceil(han/5+words/3))
}

export function cardFor(row,interests=''){
  row=row||{}
  const title=plain(text(row.title,500))
  const terms=keywords(row,interests)
  const best=candidate(row,title,terms)
  const card=(summary,value,source,eligible)=>({summary,value,source,eligible,
    seconds:seconds([title,summary,value].join(' '))})
  if(!best){
    if(row.body || row.ocr) return card('现有摘录中没有找到足够具体的内容。','先跳过，需要时再看原帖。','材料不足',false)
    return card('还没有读到正文。','仅凭标题无法判断用途。',title?'只有标题':'没有摘录',false)
  }
  const {s,source,term,rule}=best
  const chars=Array.from(s)
  if(chars.length>85) return card(chars.slice(0,64).join('')+'…','原句较长，条件可能没有显示完整，建议先看原文。',source+' · 截断',false)
  const hint=term||terms.find(t=>key(title).includes(key(t)))
  const use=rule?.[1] || '先核对原文的条件和数据来源，再决定能否用于自己的判断。'
  const prefix=hint?'「'+hint+'」'+' · ':''
  return card(s,prefix.length+use.length<=55?prefix+use:use,source,true)
}
