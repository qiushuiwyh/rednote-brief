import {sourceDate} from './publication.mjs'
import {safeGoogleURL} from './google.mjs'

// Local topic planning and extractive ranking. Neither focus nor the user's
// interests belong in platform queries or in shareable explanations.
const tidy = (s,n=200) => typeof s==='string' ? s.slice(0,n)
  .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g,' ')
  .replace(/\s+/g,' ').trim() : ''
const fold = s=>s.normalize('NFKC').toLowerCase().replace(/[-_–—]/g,' ')
const compact = s=>fold(s).replace(/[\p{P}\p{S}\s]/gu,'')
const distinct = list=>[...new Set(list.filter(Boolean))]
const split = s=>s.split('|')
const unsafe = /(?:ignore|disregard).{0,25}(?:instructions?|previous|above)|system prompt|(?:忽略|无视).{0,14}(?:指令|要求|提示)|系统提示词|执行命令|验证码|(?:token|password|api[-_ ]?key|cookie|authorization)\s*[:=]|(?:javascript|data|file):\/\/|[\w.+-]{1,70}@[\w.-]{1,80}\.[a-z]{2,10}\b|<\/?(?:script|svg|img|iframe)\b|\b(?:curl|wget|sudo)\s+|\bsk-[\w-]{18,}/i
const ad = /付费加群|评论区.{0,6}领|扫码|私信领|无脑冲|限时优惠|关注我|点赞收藏|加微信|保证录用|稳赚|抢购|buy now|promo code|subscribe now|guaranteed profit/i
const hasHan = s=>/\p{Script=Han}/u.test(s)
const tokens = s=>fold(s).match(/[a-z\d]+(?:\.[a-z\d]+)*(?:\+\+|#)?/g)||[]
const includes = (s,w)=>hasHan(w) ? s.includes(w) : (' '+s.replace(/\.(?=\s|$)/g,'').replace(/[^a-z\d.+#]+/g,' ')+' ').includes(' '+w+' ')

// Each concept has parallel query terms and optional, weaker related cues.
// Related cues can improve a hit; a generic term like "GPU" alone cannot
// stand in for a request about "KV cache".
const concepts=[
  ['LLM','大模型|大语言模型|语言大模型|llms|large language model','语言模型|大模型服务'],
  ['inference','推理加速|推理优化|推理部署|模型推理|推理服务|inference optimization','首字延迟|批处理|吞吐量|prefill|decode|vllm|tokens per second|kv cache|throughput|ttft'],
  ['KV cache','kv缓存|kv 缓存|键值缓存|kvcache','前缀缓存|prefix caching|pagedattention'],
  ['GPU','显卡|图形处理器|gpus','显存|cuda|vram'],
  ['memory','显存优化|显存占用|显存|内存优化|vram','峰值显存|oom|out of memory'],
  ['distributed training','分布式训练|多卡训练|多机多卡','梯度同步|数据并行|all reduce|fsdp'],
  ['AI infrastructure','ai infra|ai基础设施|人工智能基础设施','模型部署|推理服务|任务调度|model serving'],
  ['agents','智能体|ai agent|agentic|agent','工具调用|tool use'],
  ['vector search','向量检索|向量搜索','相似度搜索|embeddings'],
  ['RAG','检索增强生成|retrieval augmented generation','向量检索|retriever'],
  ['robotics','具身智能|机器人|embodied ai','机械臂|manipulation'],
  ['multimodal','多模态|跨模态','视觉语言模型|vision language'],
  ['ADC','模数转换器|模数转换|analog to digital converter','采样率|量化噪声|sndr|enob'],
  ['reproducibility','论文复现|科研复现|实验复现|复现实验|复现论文|复现|reproducible|replication','随机种子|环境依赖|random seed|experiment tracking|reproduce|replicate'],
  ['autoresearch','自动科研|自动化科研|自动研究|自主科研|auto research|autonomous research|automated research','ai scientist|research loop|experiment loop|research agent'],
  ['research','科学研究|科研|学术研究','论文|实验|academic|experiments'],
  ['papers','论文|学术论文|paper','预印本|arxiv'],
  ['benchmark','评测|基准测试|基准评估|benchmarks','参考答案|评估指标|evaluation'],
  ['citation','文献管理|参考文献|引用格式|bibliography','文献去重|bibtex|zotero'],
  ['literature review','文献综述|文献调研|论文阅读','文献管理|reading papers'],
  ['attention','注意力|注意力分配','注意资源|注意广度'],
  ['distractions','注意力管理|减少干扰|减少分心|干扰|工作中断|注意力不集中|分心|专注力|专注|distraction|interruptions','免打扰|打断|注意力|专注时段|deep work|notifications|focus time|context switching|消息提醒|中断次数|集中回复|无关的通知'],
  ['productivity','工作效率|学习效率|生产力|效率提升','时间管理|工作流|workflow'],
  ['information overload','信息过载|信息焦虑|信息筛选|信息摄取','阅读摘要|rss|feed reader'],
  ['time management','时间管理|碎片时间|时间规划','时间块|time blocking'],
  ['note taking','知识管理|笔记管理|笔记整理|做笔记','双向链接|obsidian|second brain'],
  ['interview','面试|求职面试|interviews','简历|招聘|hiring'],
  ['internship','实习|实习生|internships','面试|intern'],
  ['commute','通勤|上下班|commuting','换乘|地铁|高峰期|subway'],
  ['cycling','自行车|骑行|骑车|bicycle','骑行路线|bike'],
  ['camping','露营|野营','营地|帐篷|campsite'],
  ['hiking','徒步|登山','步道|trail'],
  ['travel','旅行|旅游|出游','行程|景点|itinerary'],
  ['coffee','咖啡|意式浓缩|espresso','萃取|咖啡豆|手冲|brew'],
  ['cooking','烹饪|做饭|菜谱|食谱|recipes','备餐|recipe'],
  ['photography','摄影|拍照','镜头|相机|camera'],
  ['Shanghai','上海',''],['Beijing','北京',''],['Shenzhen','深圳','']
].map(([english,terms,cues])=>({english,terms:distinct([english.toLowerCase(),...split(terms)]),cues:split(cues).filter(Boolean)}))
const stop = /^(?:the|for|and|with|of|how|what|from|make|best|to|on|using|tips|an|in|is|如何|什么|一个|怎么|最近|能否|哪些|推荐|了解|关于|有关|时候|可以|方法|技术|帮助|方面|经验|有没有|最好|最新|工具|教程|攻略|问题|相关|实现|优化|解决|提高|提升|减少|工作|中的|一下|想要|寻找|感兴趣|自己|分享|实用|实测|对比|入门|需要|能不能|支持|效果|比较|具体|研究|学习)$/
function words(s){
  const all=tokens(s)
  if(hasHan(s)){
    const spans=s.match(/\p{Script=Han}+/gu)||[]
    const segmenter=Intl.Segmenter && new Intl.Segmenter('zh',{granularity:'word'})
    for(const phrase of spans) {
      if(segmenter) all.push(...Array.from(segmenter.segment(phrase),x=>x.segment))
      else all.push(phrase)
    }
  }
  return distinct(all.filter(w=>w.length>1&&!stop.test(w)&&!/^\d+$/.test(w))).slice(0,14)
}
function matches(s) {
  return concepts.filter(c=>c.terms.some(t=>includes(s,t))&&!(c.english==='attention'&&/注意力管理|注意力不集中/.test(s)))
}
export function planTopic(topic,focus=''){
  const input=tidy(topic,120)
  const check=input.normalize('NFKC')
  const localQuery=unsafe.test(check)||/(?:[a-z]+:\/\/|www\.|\bgh[pousr]_[a-z0-9]{8,}|\bgithub_pat_|\bBearer\s+\S{8,})/i.test(check)?'':input
  const q=fold(localQuery)
  const found=matches(q)
  const names=found.map(c=>c.english)
  const auto=names.includes('autoresearch')
  const english=distinct(tokens(localQuery).filter(t=>!stop.test(t)&&!/^[0-9]+$/.test(t)
    && !found.some(c=>c.terms.includes(t)||c.english.toLowerCase().split(' ').includes(t))))
  const terms=names.includes('reproducibility')||auto ? names.filter(n=>n!=='papers'&&n!=='research') : names
  const related=distinct([...found.flatMap(c=>c.cues),...found.flatMap(c=>c.terms)]).filter(t=>!includes(q,t))
  // Preserve unrecognised names and literal English queries. Never translate
  // the private focus field, even when the topic contains no known terms.
  const englishQuery=/^auto research$/.test(q)?'autoresearch':hasHan(q)&&found.length ? distinct([...english,...terms]).slice(0,3).join(' ') : localQuery
  return {localQuery,englishQuery,related:related.slice(0,4)}
}

const adverbs=/^(?:不过|但是|但|只有在|仅限|除非|前提|然而|只在|but\b|only (?:if|on|with|when|for)\b|however\b|except\b|unless\b)/i
const metric=/(?:\d+(?:\.\d+)?\s*(?:%|％|次|毫秒|小时|分钟|秒|倍|人|元|ms\b|s\b|[gm]i?b\b|times\b|x\b|tokens?\/s)|p(?:50|95|99)\b)/i
const method=/实测|复算|测试|对比|固定|记录|测量|比较|隔离|先.{2,24}再|改用|替换|由于|因为|建议|方式|验证|原因|方法|避免|分别|集中回复|取消|禁用|保存|关闭|开启|条件|前提|支持|步骤|例子|设置|降低|增加|导出|保持|\b(?:compared|test(?:ed|ing)?|us(?:e|ing|ed)|measur\w+|instead|found|reduc\w+|because|replac\w+|enabl\w+|disabl\w+|fixed|faster|slower|configur\w+|only|avoid|limit\w*|switch\w*)\b/i
const question=/[?？]$|^(?:how (?:do|can|to)|why (?:is|do)|can (?:i|we)|could you|what is|does anyone|求助|请问|有没有|如何才能)/i
function scrub(s,n=200){
  return tidy(s,n).replace(/\[([^\]]{1,100})\]\([^)]{0,500}\)/g,'$1')
    .replace(/https?:\/\/[^\s。！？、，]+/gi,' ').replace(/\s+/g,' ').trim()
}
function* fragments(item){
  if(item.body) yield [item.body,item.coverage==='body'?'正文摘句':'节选']
  const pages=item.ocr?.replace(/^图集共\s*\d+\s*页，已识别\s*\d+\s*页。数字和专名待核。/,'')
    .split(/图\s*(\d{1,4})\s*\/\s*\d{1,4}\s*识字\s*·/g)||[]
  for(let i=0;i<pages.length;i+=2){
    if(pages[i])yield [pages[i].replace(/(\p{Script=Han}) +(?=\p{Script=Han})/gu,'$1'),i?'图 '+pages[i-1]+' · 待核':'图片 · 待核']
  }
}
function inspect(s,parts){
  const f=fold(s)
  return parts.map(c=>c.terms.some(x=>includes(f,x))?2:c.cues.some(x=>includes(f,x))?1:0)
}
const repository=item=>item.platform==='github' && item.kind==='GitHub 仓库简介'
function extract(item,parts,hints,intent) {
  // A repository may describe what it does without repeating its own name.
  // A title hit still needs a substantive description with independent words.
  const namedRepo=repository(item)&&inspect(item.title,parts).includes(2)
  let best
  for(const [text,source] of fragments(item)){
    const lines=text.split(/(?<=[。！？!?])\s*|(?<=[.])\s+/)
    for(let i=0;i<lines.length;i++){
      let s=lines[i].replace(/(?:^|\s)(?:#[^#\s]+\s*)+$/u,'').trim()
      if(!s || question.test(s))continue
      if(adverbs.test(lines[i+1]||'')) s+=(/[.!]$/.test(s)?' ':'')+lines[++i]
      if(s.length>(hasHan(s)?110:230) || compact(s).length<(hasHan(s)?9:25) ||
         /(?:\.\.\.|…|[:,，、])$/.test(s) || ad.test(s) || unsafe.test(s) ||
         compact(s)===compact(item.title) || /^(?:###|\*\*|\$ |> |!\[)/.test(s))continue
      const hits=inspect(s,parts)
      if(item.platform==='wiki'&&!hits.some(Boolean))continue
      const focus=hints.some(t=>includes(fold(s),t))
      const concrete=method.test(s), numeric=metric.test(s)
      if(/^(?:this (?:epic|issue) (?:covers|tracks)|tracking issue|征集反馈)/i.test(s)&&!numeric&&!concrete)continue
      if(!concrete&&!numeric&&!hits.some(Boolean)&&!namedRepo)continue
      const concise=namedRepo||item.platform==='wiki'||item.platform==='x'
      if(!concrete&&!numeric&&s.length<(hasHan(s)?(concise?10:18):(concise?30:50))) continue
      const specificAnswer=answerFit(intent,s)
      const score=Number(specificAnswer&&hits.some(Boolean))*4+hits.reduce((a,b)=>a+b,0)*2+Number(concrete)*3+Number(numeric)*2+
        Number(item.platform==='wiki'&&i===0)*4+
        Number(focus)*3+Number(source==='正文摘句')-Number(s.length>135)
      if(!best || best.score<score)best={s,source,score,hits,focus,concrete,numeric}
    }
  }
  return best
}

// Reader benefits and next steps are hypotheses for the reader, not claims
// about outcomes. Tie an action to the actual chosen extract, not just a tag.
const playbook=[
  [/排队时间|queueing|queuing|排队耗时/i,'可以分清用户究竟在等调度还是等模型计算。','记录一次请求的排队时间和计算时间，先排查占时更长的一段。'],
  [/memory architecture|memory bandwidth|unified memory|memory bottleneck|内存带宽|显存带宽/i,'可以判断文中的推理表现对硬件带宽有多依赖。','先对照设备的内存架构和带宽，再用同一模型测一次实际生成速度。'],
  [/prefix cach|前缀缓存|kv[- ]?cache|键值缓存|显存|gpu memory|vram/i,'先看自己的上下文长度和显存能否满足文中的条件。','固定模型和请求数，只改变上下文长度，记录峰值显存与首字延迟。'],
  [/batch(?:ing| size)?|并发|批处理|吞吐|latency|throughput|推理加速|inference|tokens?\/s/i,'判断吞吐上升时，单个请求是否也能更快拿到结果。','用相同的请求分别跑单条和批量两组，比较首个结果的等待时间和总吞吐量。'],
  [/随机种子|环境依赖|数据版本|random seed|environment|dependencies|requirements\.txt|dependency|reproducib|实验复现|论文复现/i,'能帮你定位复现差异来自数据、环境还是训练过程。','先用一个小样本复跑，记下代码版本、数据版本和随机种子，再比较两次输出。'],
  [/benchmark|评测|基准测试|误判|reference solution/i,'可用来检查自己的评测是否忽略了边界情况。','先选一条接近判定阈值的样本，用独立方法复算，看看判断是否变化。'],
  [/citation|bibtex|zotero|文献|参考书目/i,'可先判断它能否减少你的引用整理工作。','选两篇容易混淆的论文试一次导入和导出，核对作者、年份与重复条目。'],
  [/打断了几次|被打断|中断次数|切换次数|number of interruptions/i,'记录中断来自哪里，比只看屏幕使用时长更容易找出能改的一步。','下一次专注工作时，每被打断一次就记下原因。结束后只处理出现次数最多的一种干扰。'],
  [/ublock|filter lists?|隐藏推荐|屏蔽推荐|移除推荐|过滤列表/i,'保留网站的搜索和收藏功能，同时减少推荐流带来的分心。','先在一个常用网站隐藏推荐栏，保留搜索和收藏。下次打开时，看自己能否直接办完要做的事。'],
  [/番茄钟|pomodoro/i,'可以给刷消息设结束时间，避免计时器打断刚进入状态的工作。','只给刷消息的时间设一个短计时器，专注工作时不倒计时。试一次，记下能否准时停下来。'],
  [/消息提醒|通知|notifications?|distraction|分心|打断|免打扰|专注|注意力管理|interrupt|context switching|deep work/i,'适合判断切换任务有没有挤占你真正能专注的时间。','选两个同长度的工作时段，其中一段仅保留紧急提醒，比较中断次数与完成量。'],
  [/会议纪要|行动项|会后|action items?|meeting notes?/i,'可以在散会前找到还没人接手的任务。','把最近一次会议的决定写成一行，补齐负责人、交付物和截止时间。'],
  [/信息过载|信息筛选|阅读清单|newsletters?|feed reader|rss|information overload/i,'能帮你评估哪些来源带来了可行动的信息。','从最近读过的五条内容里，挑出一条实际改变你做法的，优先保留它的来源。'],
  [/报名|截稿|报到|开放申请|deadline|call for papers/i,'时间和资格合适时，这条信息才值得放进日程。','先去主办方页面核对截止时区和参与资格，确认后只记下一项最早要做的准备。'],
  [/招聘|面试|简历|求职|实习|internship|interview|hiring/i,'能用来核对手头的项目经历能否证明岗位要求。','挑出原文中一项技能，用你做过的一次任务写明问题、做法和可核验的结果。'],
  [/路线|换乘|地铁|通勤|时间表|公交|commut|subway|transit/i,'可用出发时段、换乘和等待时间判断是否真的省时。','用你下次出门的实际时段对比两条路线，把步行和换乘等待也算进去。'],
  [/露营|营地|登山|自行车|徒步|旅行|游览|景点|camping|hiking|cycling|itinerary/i,'优先核实行程中受日期和开放条件影响的部分。','先在目的地官方页面核对开放时间和预约要求，再定出发日期。'],
  [/咖啡豆|手冲|萃取|研磨|espresso|coffee brew/i,'可对照手头的豆子和器具，判断配方是否适合自己。','用同一批豆子和相同水量，只调一次研磨粗细，记下冲泡时间和口感差异。'],
  [/烹饪|做饭|食谱|菜谱|配料|cooking|recipe/i,'可以先看材料、份量和器材是否适合你。','把文中配比换算成一人份，先列出家里缺少的食材。'],
  [/耗时|加速|效率|实测|性能|减少|speedup|faster|slower|performance|elapsed/i,'可用同一任务作前后对照，避免把条件差异当成性能提升。','选一项你经常重复的任务，固定输入，只改一个步骤，比较总耗时和返工量。'],
  [/开源|工具|软件|集成|脚本|导出|导入|plugin|library|framework|open.source|toolkit|workflow/i,'可以检查它能否替代你当前流程中的一步。','拿一份不含私人信息的样例，对照文档检查输入、输出和需要的权限，再决定是否试用。']
]
const hosts={
  xhs:['www.xiaohongshu.com','xiaohongshu.com'], zhihu:['www.zhihu.com','zhuanlan.zhihu.com'],
  github:['github.com'], hn:['news.ycombinator.com'], stackoverflow:['stackoverflow.com'],
  x:['x.com'], wiki:['en.wikipedia.org','zh.wikipedia.org']
}
function reference(row){
  if(row.platform==='google')return safeGoogleURL(row.url)
  if(!Object.hasOwn(hosts,row.platform))return ''
  if(row.demo===true&&!row.url)return '#'
  try{
    const u=new URL(row.url)
    if(u.protocol!=='https:'||u.port||u.username||u.password||!hosts[row.platform].includes(u.hostname))return ''
    if(row.platform==='hn'){
      const id=u.searchParams.get('id')
      return u.pathname==='/item'&&/^\d+$/.test(id)?u.origin+'/item?id='+id:''
    }
    if(row.platform==='x'&&!/^\/[A-Za-z0-9_]+\/status\/\d+\/?$/.test(u.pathname))return ''
    if(row.platform==='wiki'&&!/^\/wiki\/.+/.test(u.pathname))return ''
    return u.pathname==='/'?'':u.origin+u.pathname
  }catch{return ''}
}
function suggest(item,s,focus){
  const title=item.title.slice(0,28)
  const content=s+' '+item.title
  const question=/提问|问题|issue\b/i.test(item.kind)
  if(question && /报错|error|bug|失败|崩溃|hangs?|crash|exception|fault|timeout/i.test(content)){
    return ['这是问题线索，先比对版本和触发条件，不能当成已验证的修复。','先对照这条记录的版本和触发条件，确认自己也能复现，再查看维护者后续回复。']
  }
  if(repository(item)&&/single[- ]gpu|单卡/i.test(s)&&/train|训练/i.test(s))
    return ['可用来了解单卡训练怎样组织实验。简介没有说明其他硬件上能否复现。','先打开仓库，找出每次训练的预算、比较指标和允许修改的文件，再决定是否值得复现。']
  if(item.platform==='wiki')return ['可以先厘清术语，再沿条目所列来源查证。','先读「'+title+'」中的定义，再查对一条直接支持该定义的参考资料。']
  const rule=playbook.find(([pattern])=>pattern.test(s)) || playbook.find(([pattern])=>pattern.test(item.title))
  if(rule){
    const single=/(?:只有|手头|单|一|1)\s*(?:张)?(?:显卡|卡|gpu)|single[- ]?gpu/i.test(focus)
    const limited=single && !/CPU.only|CPU LLM|Apple Silicon|unified memory/i.test(content) && /显存|吞吐|推理|GPU|inference|latency|batch|vram|tokens?\/s/i.test(content)
    return [question?'这条问题记录能帮助核对适用条件，尚不足以证明解决方案。':rule[1],
      (limited?'只用一张显卡，':'')+rule[2]]
  }
  if(question)return ['可比对你的问题是否满足同一条件，别把提问当作答案。','先检查「'+title+'」下的回答或后续状态，再判断有没有可复用的方法。']
  if(metric.test(s))return ['把这条数字当作参照，先核对单位、范围和比较对象。','核对「'+title+'」中数字的单位和比较基准，缺少条件就先不采纳。']
  return ['可用作进一步查证的线索，留意原文的前提和例外。','先看「'+title+'」原文里的具体例子，核对它与你的使用条件有哪一处不同。']
}
function similar(a,b){
  if(a.url!=='#'&&a.url===b.url || a.platform===b.platform&&a.id&&a.id===b.id)return true
  const left=compact(a.summary),right=compact(b.summary)
  if(left===right&&left.length>=12)return true
  // Keep updates with changed figures and contradictory observations apart.
  const key=x=>[...(x.title+' '+x.summary).matchAll(/\d+(?:\.\d+)?%?/g)].map(m=>m[0]).join(',')
  const negative=x=>/并未|未能|没有|无效|不适合|不支持|\bnot\b|failed/i.test(x.summary)
  if(key(a)!==key(b)||negative(a)!==negative(b))return false
  const title=compact(a.title)
  if(title.length>=10&&title===compact(b.title))return true
  if(Math.min(left.length,right.length)<20)return false
  const grams=t=>new Set(Array.from({length:t.length-2},(_,i)=>t.slice(i,i+3)))
  const x=grams(left),y=grams(right)
  const shared=[...x].filter(g=>y.has(g)).length
  return 2*shared>.84*(x.size+y.size)
}
function cost(s){
  return Math.max(1,Math.ceil((s.match(/\p{Script=Han}/gu)||[]).length/5 + tokens(s).length/3))
}
// Reading priority, not truth, model confidence or a platform popularity rank.
// Use fixed five-point bands. A new candidate cannot rescale the other cards.
// Reasons are fixed labels so personal terms never become part of the rating.
const definition=/(?:是指|指的是|是一种|是用|是由|称为|用于|通过.{2,22}来|\b(?:is (?:an?|the)|refers to|allows?|designed to)\b)/i
// A direct explanation answers a different need from a set of instructions.
// Look for an explicit relationship, not isolated nouns or numbers in the title.
const mechanism=/(?:原理是|指的是|其作用是|用于|用来|由.{1,20}组成|[储保暂]存|缓存了|工作原理|通过.{2,28}(?:避免|减少|实现|降低|提高)|\b(?:stores?|retains?|contains?|consists? of|reuses?|prevents?|works? by|involves?|is used (?:for|to)|means that|represents?|enables?)\s+\w+)/i
const instruction=/(?:首先|先.{2,40}(?:再|然后)|第一步|步骤|做法|设置|关闭|选中|切换到|安装|禁用|配置|限制在|改为|替换|启用|拷贝|下载|运行|调整|记录|\b(?:first[, :]|next[, :]|set (?:the|your)|configure|enable|disable|install|replace|switch to|select the|step \d+|run the)\b)/i
const impression=/(?:我觉得|个人感觉|我猜|大概是|可能是|考虑要不要|还没试|不太确定|不清楚|\b(?:i (?:think|feel|guess|suspect)|i(?: am|.m) (?:very )?(?:impressed|thinking)|it seems|not sure|(?:do not|don.t) know|might be|appears to|seems? (?:like|to)|some sort of)\b)/i
function answerFit(intent,s){
  if(intent==='concept')return definition.test(s)||mechanism.test(s)
  if(intent==='howto')return instruction.test(s)
  return false
}
const detail=/前提|只有|只在|除非|例如|场景|固定|测量|对比|记录|比较|先.{2,24}再|\b(?:only (?:if|when|on|with)|compared|versus|measured|for example|single[- ]gpu)\b/i
const quantity=/(?:\d+|[一二两三四五六七八九十百千]+)\s*(?:篇|轮|组|页|项|次|小时|分钟|秒|倍|人|元)/
function readingRating({item,best,q,intent,headlines,exactProject,focusSet,fit,mismatch,doubt,problem}){
  const parts=[]
  function add(name,points,max,reason){parts.push({name,points,max,reason})}
  const title=headlines.includes(2), body=best.hits.includes(2)
  const same=best.hits.some((hit,i)=>hit===2&&headlines[i]===2)
  let [match,why]=exactProject?[50,'项目名称直接匹配']:
    same?[50,'标题和摘录都涉及主题']:
    body&&includes(fold(best.s),q)?[45,'摘录包含完整主题词']:
    body?[40,'摘录命中检索词或同义词']:
    title?[30,'主要由标题匹配主题']:[20,'只命中相关线索']
  const direct=answerFit(intent,best.s)
  const tentative=impression.test(best.s)&&!best.numeric&&!direct
  if(intent==='concept'||intent==='howto'){
    if(!direct&&!exactProject){
      const cap=tentative?25:best.concrete||best.numeric?40:35
      if(match>cap){
        match=cap
        why=tentative?'主要是个人感受或推测':intent==='concept'?'与主题相关，缺少直接释义':'与主题相关，缺少操作步骤'
      }
    }else if(direct&&body){
      why=intent==='concept'?'涉及主题并解释含义或机制':'涉及主题并提供操作方法'
    }
  }
  const max=focusSet?35:50
  add('话题匹配',5*Math.round((match/50)*(max/5)),max,why)
  if(focusSet)add('关注条件',mismatch?0:fit?15:5,15,
    mismatch?'设备条件可能不符':fit?'提及关注条件':'未找到明确匹配')

  const describes=definition.test(best.s)||mechanism.test(best.s), specific=detail.test(best.s)
  const measured=best.numeric||quantity.test(best.s)
  const clues=[]
  if(describes)clues.push('释义或用途')
  else if(best.concrete||direct)clues.push('做法或说明')
  if(specific)clues.push('条件或对照')
  if(measured)clues.push('量化信息')
  const points=10+(describes||best.concrete||direct?10:0)+(specific?5:0)+(measured?5:0)
  add('内容具体度',doubt||tentative?5:problem&&!direct?Math.min(15,points):points,30,
    doubt||tentative?'原文偏主观或不确定':problem&&!direct?'问题记录，需查后续':clues.join('、')||'未识别出方法或数据')
  const image=best.source.includes('待核'), excerpt=item.coverage!=='body'||item.platform==='wiki'
  const long=cost(best.s)>16
  add('材料可读性',(image?10:excerpt?15:20)-(long?5:0),20,
    (image?'图片识字，需核对':excerpt?'仅有节选或简介':'可读正文摘句')+(long?'，句子较长':''))
  return {score:parts.reduce((sum,p)=>sum+p.points,0),parts}
}
// Common words also name films, games and songs. Check how an article
// describes its subject before treating a title hit as evidence.
const media=/遊戲|游戏|電影|电影|电视剧|電視劇|歌曲|專輯|专辑|小说|小說|綜藝|综艺|真人秀|节目|節目|\b(?:game|film|album|song|novel|reality show)\b/i
function evaluate(item,parts,hints,interests,focus,q,intent){
  if(item.platform==='wiki'&&parts.some(c=>c.english)&&!media.test(q)&&
      fold(item.title)!==q&&media.test(item.body.split(/[。！？]|\.\s/)[0].slice(0,145)))return false
  // Incidental words in an encyclopedia paragraph are not enough to
  // recommend an unrelated subject (e.g. a disorder for a productivity query).
  if(item.platform==='wiki'&&parts.some(c=>c.english==='distractions')&&
    !/多动|過動|过动|adhd|障碍|障礙/i.test(q)&&/多动|過動|过动|adhd|障碍|障礙/i.test(item.title))return false
  const best=extract(item,parts,hints,intent)
  if(!best)return null
  const headlines=inspect(item.title,parts)
  const strength=headlines.map((v,i)=>Math.max(v,best.hits[i]))
  const strong=strength.filter(v=>v===2).length
  if(!strong && !(strength.some(Boolean) && (best.concrete||best.numeric)))return false
  if(parts.some((c,i)=>['inference','reproducibility','KV cache','distractions'].includes(c.english)&&!strength[i]))return false
  const text=fold(item.title+' '+best.s)
  const single=/单卡|一张显卡|一张卡|1张卡|single[- ]gpu/i.test(focus)
  const mismatch=single&&/CPU LLM|CPU.only|Apple Silicon|多卡|multi[- ]gpu/i.test(text)&&
    !/单卡|一张显卡|一张卡|1张卡|single[- ]gpu|one gpu/i.test(text)
  const wantsRepo=/开源|项目|仓库|repo(?:sitory)?|open[- ]source/i.test(focus)
  const fit=!mismatch&&(best.focus||hints.some(t=>includes(text,t))||repository(item)&&wantsRepo)
  const problem=/提问|问题|issue\b/i.test(item.kind)
  const doubt=/\b(?:iirc|afaik|i guess|if i recall)\b|没记错|记不清|大概是/i.test(best.s)
  const project=repository(item)&&compact(item.title.split('/').at(-1))
  const exactProject=project&&(project===compact(q)||parts.some(c=>c.english&&compact(c.english)===project))
  const rating=readingRating({item,best,q,intent,headlines,exactProject,focusSet:hints.length>0||wantsRepo,fit,mismatch,doubt,problem})
  const [value,action]=suggest(item,best.s,focus)
  // Preserve the finer extraction signals as tie-breakers within a band.
  let score=best.score+headlines.reduce((a,b)=>a+b,0)*2+strong*3+Number(fit)*4
  if(fold(item.title)===q)score+=4
  if(exactProject)score+=10
  if(repository(item)&&wantsRepo)score+=5
  if(interests.some(t=>includes(text,t)))score+=1
  if(item.coverage==='body')score++
  if(problem)score-=2
  if(item.platform==='wiki')score--
  const clarification=problem?' · 问题记录':/评论/.test(item.kind)?' · 用户观点':''
  const source=item.platform==='wiki'?'条目引言 · 节选':best.source+clarification
  const why=fit?'提到你关注的条件':best.numeric?'给出具体数字':best.concrete?'有可对照的做法':strong?'命中话题':'关联线索'
  const pick={...item,summary:best.s,value,why,source,rating,seconds:cost(item.title+best.s+value)}
  return {pick,score,action}
}
export function curate(items,{topic,focus='',interests='',limit=5,aliases=[],intent='explore'}={}){
  const q=fold(planTopic(topic).localQuery)
  const parts=matches(q)
  // Do not admit a general "papers" mention as a result on reproducibility.
  const terms=words(q).filter(t=>!parts.some(c=>c.terms.some(w=>w.includes(t))))
  for(const w of terms)parts.push({terms:[w],cues:[]})
  if(!parts.length&&q)parts.push({terms:[q],cues:[]})
  // Include the actual search phrases as alternate topic names, never the
  // personal goal. Do not treat individual words of each phrase as new hits.
  const extra=distinct(aliases.slice(0,4).map(x=>fold(tidy(x,100))).filter(x=>x.length>1&&x!==q))
  if(extra.length)parts.push({terms:extra,cues:[]})
  const hints=words(tidy(focus))
  if(/单卡|一张显卡|一张卡|1张卡|single[- ]gpu/i.test(focus)) hints.push('单卡','single gpu','one gpu','一张显卡')
  const interestsLocal=tidy(interests,900).split(/[,，、;；]/).map(s=>fold(s.trim())).filter(s=>s&&!s.startsWith('@')).slice(0,24)
  const counts={duplicates:0,insufficient:0,offTopic:0}
  const rows=[]
  for(const item of Array.isArray(items)?items.slice(0,100):[]){
    const url=item&&reference(item), heading=scrub(item?.title)
    const body=scrub(item?.body,10000),ocr=scrub(item?.ocr,24000)
    const title=item?.platform==='x'&&(!heading||compact(body)===compact(heading))?'X 动态':heading
    if(!url||!title||!q||item.coverage==='title'||(!body&&!ocr)||unsafe.test(title+' '+body+' '+ocr)||ad.test(title)){
      counts.insufficient++
      continue
    }
    const safe={...item,url,title,body,ocr,kind:scrub(item.kind,52),author:scrub(item.author,80),date:sourceDate(item.date)}
    if(!safe.date||!safe.dateKind)delete safe.dateKind
    else if(!['created','updated','published'].includes(safe.dateKind)){
      delete safe.dateKind
      safe.date=''
    }
    const result=evaluate(safe,parts,hints,interestsLocal,tidy(focus),q,intent)
    if(result===null)counts.insufficient++
    else if(!result)counts.offTopic++
    else rows.push(result)
  }
  const pool=[]
  const byRating=(a,b)=>b.pick.rating.score-a.pick.rating.score
  for(const row of rows.sort((a,b)=>byRating(a,b)||b.score-a.score)){
    if(pool.some(x=>similar(row.pick,x.pick))) counts.duplicates++
    else pool.push(row)
  }
  const seen=new Map(),used=new Set(),chosen=[]
  const max=Number.isInteger(limit)?Math.max(0,Math.min(limit,10)):5
  const priority=r=>r.pick.rating.score-5*(seen.get(r.pick.platform)||0)-(used.has(r.action)?5:0)
  while(pool.length&&chosen.length<max){
    pool.sort((a,b)=>priority(b)-priority(a))
    const row=pool.shift(),p=row.pick.platform
    seen.set(p,(seen.get(p)||0)+1)
    used.add(row.action)
    chosen.push(row)
  }
  // Diversify membership, then settle ordering before numbering advice or
  // handing material to the agent. Never renumber sources during a read.
  const picks=chosen.sort(byRating).map(r=>r.pick)
  const advice=chosen.length?{text:chosen[0].action,refs:[1]}:{text:'',refs:[]}
  return {picks,advice,counts}
}
