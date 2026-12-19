"""Share the search frontend, add the offline Mac bridge and Mac help."""
from pathlib import Path
import sys
import re
base = Path(__file__).resolve().parent
sys.path.insert(0, str(base.parents[1]))
from build import bundle

html = bundle('search','search','search')
html = html.replace('<script type="module">','<script>'+ (base/'desktop.js').read_text()+'</script><script type="module">',1)
html = html.replace('网页版</button>','快速上手</button>').replace('Chrome 扩展</button>','公开帖子</button>').replace('Mac 与桌面</button>','Mac 版</button>')
html = html.replace('打开就能搜，无需注册或下载','一条问题，多个来源').replace('网页可以摘取原文、生成提问提示词。示例用虚构材料演示扩展版的 AI 解读。','普通搜索在本机整理。示例使用虚构材料，不会消耗模型额度。')
def section(key, text):
    global html
    html,n = re.subn('(<section id="guide'+key+'" hidden>).*?</section>',r'\1'+text+'</section>',html,flags=re.S)
    assert n==1
section('Extension','''<h3>搜索社交平台的公开帖子</h3>
<p>点搜索框里的来源数量，勾选小红书、知乎或 X。可选 Google 或 Bing 限定网站搜索，只整理公开摘要。</p>
<p>例如选中 Google 和知乎，搜索「KV Cache」时会向 Google 发送「site:zhihu.com KV Cache」。</p>
<p class="guideTip">搜索引擎可能漏收或要求验证。此时可点来源旁的链接在浏览器核对。半刻不会读取登录信息或个人推荐流。</p>''')
section('Codex','''<h3>用本机 Codex 解读</h3>
<p>安装并登录本机 Codex 后，打开「Codex 深读」。半刻会读取可用模型，允许分别选择模型、推理强度和回答详略。</p>
<p>一次深读通常调用两次模型，先拆解问题，再阅读精选摘录。使用你的账户额度，关闭后只在本机整理。</p>
<p class="guideTip">话题与入选摘录会交给 Codex。只有主动勾选，才会一并发送关注点。</p>''')
section('Desktop','''<h3>半刻 · Mac 预览版</h3>
<p>半刻可以独立运行。按 ⌘ Q 退出，按 ⌘ C 复制文本。点标题可在默认浏览器查看原文，点「导出」保存简报。</p>
<p>来源、阅读时长和模型偏好保存在这台 Mac 上。搜索需要联网。</p>''')
Path(sys.argv[1]).write_text(html)
