#!/bin/bash
set -euo pipefail
[[ $# == 1 && -d "$1" && ! -e "$1/codex-helper" && $(uname -m) == arm64 ]]
dest=$(cd "$1" && pwd)
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d "$dest/.helper.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
export PYTHONDONTWRITEBYTECODE=1 PYINSTALLER_CONFIG_DIR="$tmp/cache"
build_python() {
    uv run --no-project --python 3.10.22 --with pyinstaller==6.22.3 python "$@"
}
build_python - <<'PY'
from importlib.metadata import distribution
from pathlib import Path
from shutil import copyfile
import sysconfig

dist = distribution('pyinstaller')
copyfile(next(p.locate() for p in dist.files if p.name == 'COPYING.txt'), 'PyInstaller-COPYING.txt')
copyfile(Path(sysconfig.get_path('stdlib')) / 'LICENSE.txt', 'Python-LICENSE.txt')
PY
build_python -m PyInstaller --onefile --name codex-helper --target-arch arm64 \
    --paths "$root/bridge" --log-level WARN \
    --add-data 'Python-LICENSE.txt:licenses' --add-data 'PyInstaller-COPYING.txt:licenses' \
    --add-data "$root/LICENSE:licenses" "$root/mac/desktop/helper.py"
codesign --force --sign - dist/codex-helper
codesign --verify --strict dist/codex-helper
mv dist/codex-helper "$dest/"
