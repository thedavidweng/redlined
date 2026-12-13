# Pure report rendering for ipa_inventory.py: no macOS tools, subprocesses or IPA extraction here.
import re

BRAND = re.compile(r'logo|brand|wordmark|splash|launch', re.I)
MARKER = re.compile(r'marker|(?<![a-z])[Pp]in(?![a-z])|annotation|cluster|scooter|bike|vehicle|parking|zone|(?<![a-z])[Mm]ap(?![a-z])')
THIRD_PARTY = re.compile(r'/(Frameworks|PlugIns)/|Stripe|Primer|braze|Mapbox|Veriff|Luciq|Persona|Intercom|Zendesk|Sentry|Firebase|Google|Messaging|CommonUI', re.I)
SELECTED = re.compile(r'select|active|highlight|focus', re.I)

BRAND_PARTS = ('logo', 'brand', 'wordmark', 'splash', 'launch')


def md_table(head, rows):
    if not rows:
        return '_none_\n'
    esc = lambda c: str(c).replace('|', '\\|').replace('\n', ' ')
    return '\n'.join(['| ' + ' | '.join(head) + ' |', '|' + '---|' * len(head)] + ['| ' + ' | '.join(esc(c) for c in r) + ' |' for r in rows]) + '\n'


def hexof(c, space):
    if space in ('srgb', 'p3', 'extended srgb', 'display p3') and len(c) >= 3:
        return '#' + ''.join(f'{max(0, min(255, round(v * 255))):02X}' for v in c[:3]), (c[3] if len(c) > 3 else 1)
    if 'gray' in space and len(c) >= 1:
        g = max(0, min(255, round(c[0] * 255)))
        return f'#{g:02X}{g:02X}{g:02X}', (c[1] if len(c) > 1 else 1)
    return None, None


def extract_colors(sections):
    rows = []
    for s in sections:
        for x in s['info']:
            if x.get('AssetType') == 'Color':
                h, a = hexof(x.get('Color components', []), x.get('Colorspace', ''))
                if h:
                    rows.append((x['Name'], h, a, x.get('Colorspace'), x.get('Appearance', ''), s['rel']))
    return rows


def extract_candidates(sections, loose, raw):
    cand, sdk = [], {}
    rel = lambda f: f.relative_to(raw).as_posix()
    for s in sections:
        main = not THIRD_PARTY.search(s['rel'])
        seen = set()
        for r in s['rows']:
            if r[1] not in ('Image', 'PackedImage') or not r[8] or r[0] in seen:
                continue
            if BRAND.search(r[0]) or MARKER.search(r[0]):
                seen.add(r[0])
                if main:
                    kind = 'brand/logo' if BRAND.search(r[0]) else 'map marker'
                    cand.append((kind, 'selected/active' if SELECTED.search(r[0]) else '', r[0], f'assetcatalog/{s["slug"]}/png/' + sorted(r[8].split(';'))[-1], f'{r[3]}x{r[4]}', r[9]))
                else:
                    sdk[s['rel']] = sdk.get(s['rel'], 0) + 1
    for f in loose:
        if (BRAND.search(f.name) or MARKER.search(f.name)) and 'Frameworks' not in f.parts and not any(p.endswith('.bundle') for p in f.parts):
            cand.append(('brand/logo' if BRAND.search(f.name) else 'map marker', 'selected/active' if SELECTED.search(f.name) else '', f.name, f'raw/{rel(f)}', '', rel(f)))
    cand.sort()
    return cand, sdk


def render_inventory_md(product, ipa_name, plist, plist_rows, perms, stack, evidence, nibs, cat_note, sections, cat_summary, scan, frows):
    loose = scan['loose']
    lotties = scan['lotties']
    flutter = scan['flutter']
    rn = scan['rn']
    rel = lambda f: f.relative_to(scan['raw']).as_posix()
    L = [f'# IPA inventory: {product}', '', f'Source IPA: `{ipa_name}`. Extracted to `.scratch/{product}/ipa/raw/` (local only, never committed or published).', '',
         '**Cannot be recovered from an IPA: UI structure, widget/view tree, layout, spacing, navigation or interaction logic.** '
         'Only assets (images, fonts, colours, animations) and metadata are listed here. Layout must come from reference screenshots.', '',
         '## Info.plist', '', md_table(['key', 'value'], plist_rows), '### Permission descriptions', '',
         md_table(['key', 'text'], sorted(perms.items())), f'## Tech stack: {stack}', '', *[f'- {e}' for e in evidence], '',
         f'Compiled UI files in bundle (`.nib` / `.storyboardc`): {nibs}. They are compiled and not reconstructed here.', '',
         '## Asset catalogs', '', cat_note, md_table(['catalog (source path)', 'asset types', 'PNG exported', 'not exported'], cat_summary)]
    for s in sections:
        L += [f'### `{s["rel"]}`', '', f'Full list with original names, scales and exported file: `assetcatalog/{s["slug"]}/index.csv` (raw dump: `info.json`, PNGs: `png/`).', '']
        if s['skipped']:
            reasons = {}
            for n, why in s['skipped']:
                reasons.setdefault(why, []).append(n)
            L += ['Not exported:', '']
            for why, ns in reasons.items():
                note = {'CUINamedMultisizeImageSet': 'multi-size set (app icon); individual sizes appear as separate Image rows',
                        'CUINamedVectorGlyph': 'vector glyph (SF-style symbol), CoreUI gives no bitmap',
                        'CUINamedVectorImage': 'vector (PDF/SVG-backed) asset: CoreUI only renders it at runtime'}.get(why, why)
                L.append(f'- {len(ns)} x {note}: {", ".join(sorted(set(ns))[:12])}{" ..." if len(set(ns)) > 12 else ""}')
            L.append('')
        vec = [r for r in s['rows'] if r[1] == 'Vector']
        if vec:
            L += [f'Vector assets ({len(vec)}) are listed in index.csv with no bitmap: assetutil only reports metadata for them and CoreUI draws them at runtime.', '']
    crow = extract_colors(sections)
    L += ['## Colours (named colours from Asset Catalog)', '', 'Hex is the raw component values in the stated colour space (P3 values are not converted to sRGB). Only named catalog colours are listed; colours hard-coded in code or in the binary are not recoverable.', '',
          md_table(['name', 'hex', 'alpha', 'colorspace', 'appearance', 'source'], crow)]
    cand, sdk = extract_candidates(sections, loose, scan['raw'])
    L += ['## Brand logo and map marker candidates', '', 'Matched by name only (logo, brand, splash, marker, pin, annotation, cluster, scooter, bike, vehicle, parking, zone, map), from the app\'s own catalogs (everything not under Frameworks/, PlugIns/ or a known SDK name) and loose app-root files; one row per asset name, path shows the highest-scale PNG. Look at the PNGs before using one.', '',
          md_table(['kind', 'state', 'original name', 'exported / file (under ipa/)', 'px', 'source in IPA'], cand),
          'Name matches inside SDK/third-party catalogs (not listed, see each index.csv): ' + (', '.join(f'`{k}` {v}' for k, v in sdk.items()) or 'none') + '.', '']
    L += ['## Loose image, PDF, SVG and media files', '', f'{len(loose)} files outside Asset Catalogs. By extension: ' +
          ', '.join(f'{e} {sum(1 for f in loose if f.suffix.lower() == e)}' for e in sorted({f.suffix.lower() for f in loose})) + '.', '']
    L.append(md_table(['original name', 'size', 'source in IPA'], [(f.name, f.stat().st_size, rel(f)) for f in loose[:400]]))
    if len(loose) > 400:
        L.append(f'_{len(loose) - 400} more not shown; use `find raw -type f`._\n')
    L += ['## Lottie animations', '', 'Recognised by JSON with `v` and `layers` fields.', '',
          md_table(['original name', 'lottie v', 'layers', 'size WxH', 'source in IPA'],
                   [(f.name + (f' ({note})' if note else ''), d.get('v'), len(d['layers']), f'{d.get("w")}x{d.get("h")}', rel(f)) for f, d, note in lotties])]
    L += ['## Fonts', '', f'Font files are for local reference only; do not commit or publish them (licensing). UIAppFonts: {plist.get("UIAppFonts")}.', '',
          md_table(['file', 'PostScript name', 'family / style', 'weight class (400 regular, 700 bold)', 'source in IPA'], frows)]
    L += ['## Flutter artefacts', '', f'{len(flutter)} files under flutter_assets.' if flutter else '_none_', '']
    if flutter:
        L.append(md_table(['source in IPA'], [(x,) for x in flutter[:300]]))
    L += ['## React Native artefacts', '', md_table(['source in IPA'], [(x,) for x in rn])]
    return '\n'.join(L), crow, cand
