# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools"]
# ///
# Unpacks an iOS .ipa into .scratch/<product>/ipa/ and writes inventory.md: Info.plist facts, tech stack guess
# (with evidence), Asset Catalog dump + PNG export, loose images/PDF/SVG, Lottie JSON, fonts, colours, brand/map candidates.
# Local reference only: output stays in .scratch/ (gitignored), never published. Run by hand (macOS: needs
# otool, nm, xcrun assetutil, swiftc; fontTools is the only package):
#   uv run _tools/ipa_inventory.py .scratch/IPA/com.limebike-3.285.0.ipa lime
# Output: ipa/raw/ (unzipped IPA), ipa/assetcatalog/<car>/ (info.json, index.csv, png/), ipa/inventory.md.
# PNG export goes through the private CoreUI framework (assetutil can only dump metadata); vectors and
# named gradients can't be exported that way and are listed with that reason.
import csv, json, os, pathlib, plistlib, re, shutil, subprocess, sys, tempfile, zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import ipa_report

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOOSE = {'.png', '.jpg', '.jpeg', '.pdf', '.svg', '.webp', '.gif', '.heic', '.mp4', '.mov'}
FONTS = {'.ttf', '.otf', '.ttc'}

SWIFT = r'''
import Foundation
import ImageIO
import UniformTypeIdentifiers
// usage: car <Assets.car> <outdir>; prints OK/SKIP lines as tab-separated
let a = CommandLine.arguments
dlopen("/System/Library/PrivateFrameworks/CoreUI.framework/CoreUI", RTLD_NOW)
let cls = NSClassFromString("CUICatalog") as! NSObject.Type
let cat = cls.perform(NSSelectorFromString("alloc"))!.takeUnretainedValue() as! NSObject
var err: NSError? = nil
typealias InitFn = @convention(c) (AnyObject, Selector, NSURL, UnsafeMutablePointer<NSError?>) -> AnyObject?
let fn = unsafeBitCast(cat.method(for: NSSelectorFromString("initWithURL:error:")), to: InitFn.self)
guard let c = fn(cat, NSSelectorFromString("initWithURL:error:"), NSURL(fileURLWithPath: a[1]), &err) as? NSObject else { print("ERR\topen failed"); exit(1) }
let out = URL(fileURLWithPath: a[2])
for name in c.value(forKey: "allImageNames") as! [String] {
  let r = c.perform(NSSelectorFromString("imagesWithName:"), with: name)?.takeUnretainedValue() as? [NSObject] ?? []
  for im in r {
    guard im.responds(to: NSSelectorFromString("image")), let p = im.perform(NSSelectorFromString("image"))?.toOpaque() else { print("SKIP\t\(name)\t\(type(of: im))"); continue }
    let scale = (im.responds(to: NSSelectorFromString("scale")) ? im.value(forKey: "scale") as? NSNumber : nil)?.intValue ?? 1
    let safe = name.replacingOccurrences(of: "/", with: "__")
    var k = 1; var u = out.appendingPathComponent("\(safe)@\(scale)x.png")
    while FileManager.default.fileExists(atPath: u.path) { k += 1; u = out.appendingPathComponent("\(safe)@\(scale)x-\(k).png") }
    guard let d = CGImageDestinationCreateWithURL(u as CFURL, UTType.png.identifier as CFString, 1, nil) else { print("SKIP\t\(name)\tno destination"); continue }
    CGImageDestinationAddImage(d, Unmanaged<CGImage>.fromOpaque(p).takeUnretainedValue(), nil)
    print(CGImageDestinationFinalize(d) ? "OK\t\(name)\t\(u.lastPathComponent)" : "SKIP\t\(name)\twrite failed")
  }
}
'''


def run(*cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def find_app(raw):
    apps = list((raw / 'Payload').glob('*.app'))
    if not apps:
        sys.exit('no Payload/*.app in the IPA')
    return apps[0]


def plist_summary(app):
    p = plistlib.loads((app / 'Info.plist').read_bytes())
    perms = {k: v for k, v in p.items() if k.endswith('UsageDescription')}
    schemes = [s for t in p.get('CFBundleURLTypes', []) for s in t.get('CFBundleURLSchemes', [])]
    rows = [('bundle id', p.get('CFBundleIdentifier')), ('name', p.get('CFBundleDisplayName') or p.get('CFBundleName')),
            ('version', f"{p.get('CFBundleShortVersionString')} ({p.get('CFBundleVersion')})"),
            ('min iOS', p.get('MinimumOSVersion')), ('executable', p.get('CFBundleExecutable')),
            ('device family', p.get('UIDeviceFamily')),
            ('orientations (iPhone)', p.get('UISupportedInterfaceOrientations')),
            ('orientations (iPad)', p.get('UISupportedInterfaceOrientations~ipad')),
            ('UIAppFonts', p.get('UIAppFonts')), ('URL schemes', schemes),
            ('LSApplicationQueriesSchemes', p.get('LSApplicationQueriesSchemes')),
            ('launch screen', p.get('UILaunchStoryboardName') or p.get('UILaunchScreen')),
            ('UIUserInterfaceStyle', p.get('UIUserInterfaceStyle'))]
    return p, rows, perms


def detect_stack(app, exe_name):
    ev, exe = [], app / exe_name
    fw = app / 'Frameworks'
    names = {x.name for x in fw.iterdir()} if fw.is_dir() else set()
    flags = {'flutter': False, 'rn': False, 'swiftui': False, 'other': []}
    if 'Flutter.framework' in names:
        flags['flutter'] = True
        ev.append('Frameworks/Flutter.framework present')
    if (fw / 'App.framework' / 'flutter_assets').is_dir():
        flags['flutter'] = True
        ev.append('Frameworks/App.framework/flutter_assets present')
    for j in sorted(app.glob('*.jsbundle')):
        flags['rn'] = True
        ev.append(f'{j.relative_to(app)} (JS bundle, {j.stat().st_size} bytes)')
    for n in sorted(names):
        if n.lower().startswith(('hermes', 'react')):
            flags['rn'] = True
            ev.append(f'Frameworks/{n} present')
    for n in ('Capacitor', 'Cordova', 'Xamarin', 'UnityFramework'):
        if any(x.startswith(n) for x in names) or (app / 'www').is_dir() and n in ('Cordova', 'Capacitor'):
            flags['other'].append(n)
            ev.append(f'{n} marker found')
    if exe.is_file():
        crypt = run('otool', '-arch', 'arm64', '-l', str(exe)).stdout
        m = re.search(r'cryptid (\d)', crypt)
        encrypted = bool(m and m.group(1) == '1')
        libs = run('otool', '-arch', 'arm64', '-L', str(exe)).stdout
        if 'SwiftUI.framework' in libs:
            flags['swiftui'] = True
            ev.append('main binary links SwiftUI.framework (otool -L)')
        if 'libswiftCore' in libs or 'Swift' in libs:
            ev.append('main binary links Swift runtime')
        if 'UIKit.framework' in libs:
            ev.append('main binary links UIKit.framework')
        if encrypted:
            ev.append('main binary is FairPlay encrypted (cryptid 1): symbols/strings are not readable, so SwiftUI/RN '
                      'checks on the binary are inconclusive; only linked libraries and bundle files count')
        else:
            syms = run('nm', '-arch', 'arm64', str(exe)).stdout
            if re.search(r'\$s7SwiftUI|SwiftUI\.', syms):
                flags['swiftui'] = True
                ev.append('SwiftUI symbols in main binary (nm)')
            if re.search(r'RCTBridge|RCTRootView|facebook.*react', syms):
                flags['rn'] = True
                ev.append('React Native symbols in main binary (nm)')
        for ext in ('SwiftUI', 'Lottie', 'Mapbox', 'GoogleMaps', 'MapKit', 'MapLibre'):
            if ext in libs or any(ext.lower() in n.lower() for n in names):
                ev.append(f'links/embeds {ext}')
    if flags['flutter']:
        stack = 'Flutter'
    elif flags['rn']:
        stack = 'React Native'
    elif flags['other']:
        stack = '/'.join(flags['other'])
    elif flags['swiftui']:
        stack = 'Native iOS (SwiftUI linked; likely mixed with UIKit)'
    else:
        stack = 'Native iOS (UIKit)'
    return stack, ev


def fonts_info(files, raw, TTFont):
    rows = []
    for f in files:
        try:
            coll = [TTFont(f, fontNumber=0)] if f.suffix != '.ttc' else None
            if coll is None:
                from fontTools.ttLib import TTCollection
                coll = list(TTCollection(f).fonts)
        except Exception as e:
            rows.append((f.name, 'unreadable: ' + str(e)[:60], '', '', f.relative_to(raw).as_posix()))
            continue
        for t in coll:
            n = t['name']
            ps = n.getDebugName(6) or ''
            fam = n.getDebugName(16) or n.getDebugName(1) or ''
            w = t['OS/2'].usWeightClass if 'OS/2' in t else '?'
            var = 'variable' if 'fvar' in t else ''
            rows.append((f.name, ps, f'{fam} / {n.getDebugName(2) or ""}', f'{w} {var}'.strip(), f.relative_to(raw).as_posix()))
    return rows


def read_lottie(f):
    try:
        if zipfile.is_zipfile(f):
            found = []
            with zipfile.ZipFile(f) as z:
                for n in z.namelist():
                    if n.endswith('.json') and 'manifest' not in n:
                        d = json.loads(z.read(n))
                        if isinstance(d, dict) and 'v' in d and isinstance(d.get('layers'), list):
                            found.append((d, f'{n} inside zip'))
            return found
        data = json.loads(f.read_bytes())
    except Exception:
        return []
    return [(data, '')] if isinstance(data, dict) and 'v' in data and isinstance(data.get('layers'), list) else []


def scan_bundle(raw, app):
    """Classify every extracted bundle file in one filesystem walk."""
    scan = {'loose': [], 'fonts': [], 'lotties': [], 'flutter': [], 'rn': [], 'nibs': 0}
    raw_s, app_s = str(raw), str(app)
    raw_prefix, app_prefix = raw_s + os.sep, app_s + os.sep
    for base, dirs, files in os.walk(raw_s):
        for d in dirs:
            path = base + os.sep + d
            if path.startswith(app_prefix) and os.path.splitext(d)[1] in ('.nib', '.storyboardc'):
                scan['nibs'] += 1
        for name in files:
            path = base + os.sep + name
            ext = os.path.splitext(name)[1]
            suffix = ext.lower()
            rel = path[len(raw_prefix):] if path.startswith(raw_prefix) else os.path.relpath(path, raw_s)
            if suffix in LOOSE:
                scan['loose'].append(pathlib.Path(path))
            if suffix in FONTS:
                scan['fonts'].append(pathlib.Path(path))
            if suffix in ('.json', '.lottie') and os.path.getsize(path) < 20_000_000:
                for data, note in read_lottie(pathlib.Path(path)):
                    scan['lotties'].append((pathlib.Path(path), data, note))
            if 'flutter_assets' in rel.split(os.sep):
                scan['flutter'].append(rel)
            if path.startswith(app_prefix):
                if ext in ('.jsbundle', '.hbc', '.bundle'):
                    scan['rn'].append(rel)
                if ext in ('.nib', '.storyboardc'):
                    scan['nibs'] += 1
    scan['loose'].sort()
    scan['fonts'].sort()
    scan['lotties'].sort(key=lambda x: x[0])
    scan['flutter'].sort()
    scan['rn'].sort()
    return scan


def catalogs(app, raw, out, swiftbin):
    sections, summary = [], []
    for car in sorted(app.rglob('*.car')):
        rel = car.relative_to(raw).as_posix()
        slug = re.sub(r'[^A-Za-z0-9]+', '_', car.relative_to(app).as_posix()[:-4]).strip('_')
        d = out / 'assetcatalog' / slug
        (d / 'png').mkdir(parents=True, exist_ok=True)
        r = run('xcrun', 'assetutil', '--info', str(car))
        try:
            info = json.loads(r.stdout)
        except Exception:
            summary.append((rel, 'assetutil --info failed: ' + r.stderr.strip()[:100], '', ''))
            continue
        (d / 'info.json').write_text(json.dumps(info, indent=1))
        types = {}
        for x in info:
            if x.get('AssetType'):
                types[x['AssetType']] = types.get(x['AssetType'], 0) + 1
        exp = run(str(swiftbin), str(car), str(d / 'png')) if swiftbin else None
        ok, skipped = {}, []
        for line in (exp.stdout.splitlines() if exp else []):
            p = line.split('\t')
            if p[0] == 'OK':
                ok.setdefault(p[1], []).append(p[2])
            elif p[0] == 'SKIP':
                skipped.append((p[1], p[2]))
        if exp and exp.returncode:
            skipped.append(('(whole catalog)', 'CoreUI export failed: ' + (exp.stdout + exp.stderr)[-150:]))
        rows = []
        for x in info:
            t = x.get('AssetType')
            if not t:
                continue
            nm = x.get('Name', '')
            files = ';'.join(ok.get(nm, [])) if t in ('Image', 'PackedImage', 'Icon Image', 'MultiSized Image', 'IconImageStack', 'IconGroup') else ''
            rows.append((nm, t, x.get('Scale', ''), x.get('PixelWidth', ''), x.get('PixelHeight', ''), x.get('Idiom', ''),
                         x.get('Appearance', ''), x.get('RenditionName', ''), files, rel))
        with open(d / 'index.csv', 'w', newline='') as fh:
            w = csv.writer(fh)
            w.writerow(['name', 'type', 'scale', 'px_w', 'px_h', 'idiom', 'appearance', 'rendition', 'exported_png', 'source_in_ipa'])
            w.writerows(rows)
        sections.append(dict(rel=rel, slug=slug, rows=rows, info=info, ok=ok, skipped=skipped, types=types))
        summary.append((rel, ', '.join(f'{k} {v}' for k, v in sorted(types.items())),
                        sum(len(v) for v in ok.values()), len(skipped)))
    return sections, summary


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    ipa, product = pathlib.Path(sys.argv[1]).resolve(), sys.argv[2]
    try:
        from fontTools.ttLib import TTFont
    except ImportError:
        sys.exit('needs fontTools: uv run _tools/ipa_inventory.py <ipa> <product>')
    out = ROOT / '.scratch' / product / 'ipa'
    if out.exists():
        shutil.rmtree(out)
    raw = out / 'raw'
    raw.mkdir(parents=True)
    with zipfile.ZipFile(ipa) as z:
        z.extractall(raw)
    app = find_app(raw)
    plist, plist_rows, perms = plist_summary(app)
    stack, evidence = detect_stack(app, plist.get('CFBundleExecutable', ''))

    tmp = pathlib.Path(tempfile.mkdtemp())
    (tmp / 'car.swift').write_text(SWIFT)
    sb = run('swiftc', '-O', str(tmp / 'car.swift'), '-o', str(tmp / 'car'))
    swiftbin = tmp / 'car' if sb.returncode == 0 else None
    cat_note = '' if swiftbin else f'CoreUI export helper failed to compile: {sb.stderr[-200:]}'
    sections, cat_summary = catalogs(app, raw, out, swiftbin)
    shutil.rmtree(tmp, ignore_errors=True)

    scan = scan_bundle(raw, app)
    scan['raw'] = raw
    frows = fonts_info(scan['fonts'], raw, TTFont)
    markdown, crow, cand = ipa_report.render_inventory_md(product, ipa.name, plist, plist_rows, perms, stack, evidence, scan['nibs'], cat_note, sections, cat_summary, scan, frows)
    (out / 'inventory.md').write_text(markdown)
    print(f'{product}: {stack}; catalogs {len(sections)}, PNG {sum(len(v) for s in sections for v in s["ok"].values())}, '
          f'loose {len(scan["loose"])}, fonts {len(frows)}, lottie {len(scan["lotties"])}, colours {len(crow)}, candidates {len(cand)} -> {out / "inventory.md"}')


if __name__ == '__main__':
    main()
