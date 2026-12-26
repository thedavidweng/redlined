# Builds the public site into _site/ for GitHub Pages (.github/workflows/pages.yml runs it on every push to main).
# Same files and relative paths as the repo, so the site behaves exactly like double-clicking index.html, minus what
# only matters for authoring and posting: tooling, docs, READMEs, GIFs and every media/ folder (recorded clips are
# local-only, for X; the pages run the mocks live through _tools/stage.html). Run by hand:
#   python3 _tools/build.py   → _site/  (preview: cd _site && python3 -m http.server)
import os, pathlib, shutil, sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from sync import ROOT, sync

OUT = ROOT / '_site'
SKIP_DIRS = {'.git', '.github', '.lody', '.cache', '.scratch', '_site', 'docs', '__pycache__', 'node_modules', 'media'}
SKIP_SUFFIXES = {'.md', '.py', '.mjs', '.gif', '.json'}
SKIP_NAMES = {'.DS_Store', '.gitignore', 'frame.css', 'serve.py'}
KEEP = {'_tools/brand.css', '_tools/logo.svg', '_tools/stage.html', '_tools/play.js',
        '_tools/previewer.css', '_tools/previewer.js'}  # the only _tools/ files pages link to


def wanted_parts(parts, name, suffix):
    if parts[0] == '_tools':
        return '/'.join(parts) in KEEP
    return not (any(part in SKIP_DIRS for part in parts) or suffix in SKIP_SUFFIXES or name in SKIP_NAMES
                or any(part.startswith('.frames-') for part in parts))


def wanted(rel):
    return wanted_parts(rel.parts, rel.name, rel.suffix)


def suffix(name):
    dot = name.rfind('.')
    return name[dot:] if 0 < dot < len(name) - 1 else ''


def wanted_files():
    files = []
    root = os.fspath(ROOT)
    rootlen = len(root) + 1
    for dirpath, dirnames, filenames in os.walk(root, topdown=True):
        dirnames[:] = [name for name in dirnames if name not in SKIP_DIRS and not name.startswith('.frames-')]
        reldir = dirpath[rootlen:]
        for name in filenames:
            src = dirpath + os.sep + name
            rel = reldir + os.sep + name if reldir else name
            if wanted_parts(rel.split(os.sep), name, suffix(name)) and os.path.isfile(src):
                files.append((rel, src))
    return [(src, rel) for rel, src in sorted(files)]


def build():
    sync()
    shutil.rmtree(OUT, ignore_errors=True)
    total = copied = 0
    copied_nojekyll = False
    for src, rel in wanted_files():
        dst = OUT / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        copied += 1
        copied_nojekyll |= rel == '.nojekyll'
        total += dst.stat().st_size
    (OUT / '.nojekyll').touch()  # folders like _tools/ and _shared/ must be served as-is
    print(f'_site: {copied + (0 if copied_nojekyll else 1)} files, {total / 1e6:.1f} MB')


if __name__ == '__main__':
    build()
