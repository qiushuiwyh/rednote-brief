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
    (root / "问一圈.html").write_text(bundle(),encoding="utf8")
    search = bundle("search","search","search")
    for target in (root / "关联搜索.html", root / "docs" / "index.html"):
        target.parent.mkdir(exist_ok=True)
        target.write_text(search, encoding="utf8")
