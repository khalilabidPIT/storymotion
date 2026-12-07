"""Per slide: shapes whose last effect is an exit (gone at the end of the slide), and whether a
"Finished demo" picture entering last covers them. Reads the slide XML only (no PowerPoint)."""
import re, sys, zipfile

EMU = 914400 / 160  # EMU per stage px (16:9, 10 in wide = 1600 px)

def boxes(xml):
    out = {}
    for m in re.finditer(r'<p:(pic|sp)>([\s\S]*?)</p:\1>', xml):
        body = m.group(2)
        i = re.search(r'<p:cNvPr id="(\d+)" name="([^"]*)"', body)
        o = re.search(r'<a:off x="(-?\d+)" y="(-?\d+)"\s*/>\s*<a:ext cx="(\d+)" cy="(\d+)"\s*/>', body)
        if i and o:
            x, y, w, h = (int(v) / EMU for v in o.groups())
            out[i.group(1)] = (i.group(2), x, y, w, h)
    return out

def effects(xml):
    out = []
    for m in re.finditer(r'<p:cTn id="\d+" presetID="\d+" presetClass="(\w+)"[^>]*?>\s*<p:stCondLst><p:cond delay="(\d+)"/>([\s\S]*?)</p:childTnLst></p:cTn></p:par>', xml):
        spid = re.search(r'<p:spTgt spid="(\d+)"', m.group(3))
        if spid:
            out.append((int(m.group(2)), m.group(1), spid.group(1)))
    return sorted(out)

z = zipfile.ZipFile(sys.argv[1])
slides = sorted(int(re.search(r'(\d+)', n).group(1)) for n in z.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n))
for n in slides:
    xml = z.read(f'ppt/slides/slide{n}.xml').decode('utf8')
    bx, fx = boxes(xml), effects(xml)
    last = {}
    for t, cls, spid in fx:
        if cls != 'emph' and cls != 'path':
            last[spid] = (t, cls)
    gone = [s for s, (t, c) in last.items() if c == 'exit']
    fin = [s for s, b in bx.items() if b[0] == 'Finished demo']
    cover = bx[fin[0]] if fin else None
    def covered(s):
        if not cover or s not in bx: return False
        _, x, y, w, h = bx[s]; _, cx, cy, cw, ch = cover
        return x >= cx - 2 and y >= cy - 2 and x + w <= cx + cw + 2 and y + h <= cy + ch + 2
    bare = [s for s in gone if not covered(s)]
    kinds = {}
    for _, c, _ in fx: kinds[c] = kinds.get(c, 0) + 1
    print(f'slide {n:2}: effects {kinds}, end hidden {len(gone)}, of which not covered by the finished picture {len(bare)}' + (f'  e.g. {[bx[s][0] + " @%d,%d %dx%d" % tuple(int(v) for v in bx[s][1:]) for s in bare[:4] if s in bx]}' if bare else ''))
