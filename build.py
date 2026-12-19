"""Bundle the local reader into one offline HTML file, no external build tools."""
from pathlib import Path
import re
from base64 import b64encode

root = Path(__file__).resolve().parent
ext = root / "extension"

def code(module):
    return (ext / (module + ".mjs")).read_text(encoding="utf8")

def bundle(page='index', style='style', entry='popup'):
    search = entry=='search'
    index = (ext / (page + ".html")).read_text(encoding="utf8")
    mark = b64encode((ext / "mark.svg").read_bytes()).decode("ascii")
    index = index.replace('"mark.svg"', '"data:image/svg+xml;base64,' + mark + '"')
    css = (ext / (style + ".css")).read_text(encoding="utf8")
    js = code(entry)
    modules = re.findall(r"^import \{(.+?)\} from '\./(\w+)\.mjs'$", js, re.M)
    parts = []
    for symbols, module in modules:
        body = re.sub(r"^import .*?$", "", code(module), flags=re.M)
        if search and module == "community":
            body = "const checkCommunity=()=>({status:'permission'}), searchCommunity=checkCommunity"
        body = re.sub(r"^export ", "", body, flags=re.M)
        parts.append("const {" + symbols + "} = (()=>{\n" + body + "\nreturn {" + symbols + "}})()\n")
    js = "\n".join(parts) + re.sub(r"^import .*?$", "", js, flags=re.M)
    assert "</script" not in js.lower()
    index = index.replace('<link rel="stylesheet" href="'+style+'.css">','<style>'+css+'</style>')
    index = index.replace('<script type="module" src="' + entry + '.mjs"></script>', '<script type="module">'+js+'</script>')
    index = index.replace('<head>', """<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">""")
    if search:
        hosts = " ".join("https://"+site for site in (
            "api.github.com","api.stackexchange.com","hn.algolia.com","zh.wikipedia.org","en.wikipedia.org"))
        index = index.replace("base-uri 'none';", "connect-src " + hosts + "; base-uri 'none';",1)
    return index

if __name__ == "__main__":
    (root / "半刻.html").write_text(bundle(),encoding="utf8")
    search = bundle("search","search","search")
    (root / "关联搜索.html").write_text(search, encoding="utf8")
    # Only the hosted edition loads the install manifest and icon assets.
    hosted = search.replace("img-src data:;", "manifest-src 'self'; img-src 'self' data:;", 1)
    hosted = hosted.replace("</head>", """<link rel="manifest" href="./manifest.webmanifest">
<link rel="apple-touch-icon" href="./web192.png">
<meta name="theme-color" content="#f8f7f2" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#191715" media="(prefers-color-scheme: dark)">
</head>""", 1)
    # Use the same versioned release asset in the header and the install guide.
    package = re.search(r'id="macPackage" href="([^"]+)"', hosted).group(1)
    header = f"""<a id="downloadMac" href="{package}" title="Apple 芯片 · macOS 14 及以上 · 未经 Apple 公证">
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.85"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>下载 Mac 版</a>"""
    hosted = hosted.replace('<a id="repo"', header + '\n <a id="repo"', 1)
    hosted = hosted.replace("</style>", """
#downloadMac{display:inline-flex;gap:7px;align-items:center;padding:8px 14px;border-radius:22px;background:var(--wash);color:var(--active);font-size:13px;font-weight:600}
#downloadMac:hover{background:var(--hover);text-decoration:none}
.rail:has(#guideButton[hidden]) #downloadMac{display:none}
@media(max-width:685px){#downloadMac{display:none}}
</style>""", 1)
    (root / "docs").mkdir(exist_ok=True)
    (root / "docs" / "index.html").write_text(hosted, encoding="utf8")
