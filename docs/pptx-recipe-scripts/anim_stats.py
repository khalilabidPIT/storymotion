import zipfile, re, sys
def stats(path):
    z = zipfile.ZipFile(path); out = {}
    for n in z.namelist():
        m = re.match(r'ppt/slides/slide(\d+)\.xml$', n)
        if m:
            x = z.read(n).decode('utf8')
            out[int(m.group(1))] = dict(
                nodes=x.count('<p:cTn '), pics=x.count('<p:pic>'),
                entr=x.count('presetClass="entr"'), exit=x.count('presetClass="exit"'),
                path=x.count('presetClass="path"'), motion=x.count('animMotion'))
    return out
a = stats(r'C:\Users\Khalil_ABID\Downloads\Connect2_Migration_Factory_editable.pptx')
b = stats(sys.argv[1])
for i in sorted(a):
    print(i, 'before', a[i], '\n  now   ', b[i])
