"""Build storymotion-landing.html: index.html with fonts, images and the poster embedded.
The intro video (media/storymotion-intro.mp4) and the two example decks (decks/) stay external."""
import base64, re, os, glob
os.chdir(os.path.dirname(os.path.abspath(__file__)))
MIME = {".woff2": "font/woff2", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml"}

def uri(path):
    ext = os.path.splitext(path)[1]
    return "data:%s;base64,%s" % (MIME[ext], base64.b64encode(open(path, "rb").read()).decode())

s = open("index.html", encoding="utf8").read()
s = re.sub(r"url\((fonts/[^)]+|img/cover\.jpg)\)", lambda m: "url(%s)" % uri(m.group(1)), s)
s = re.sub(r'src="(img/[^"]+.(?:jpg|png|svg))"', lambda m: 'src="%s"' % uri(m.group(1)), s)
s = s.replace('poster="media/poster.jpg"', 'poster="%s"' % uri("media/poster.jpg"))
imgs = {os.path.splitext(os.path.basename(p))[0]: uri(p) for p in sorted(glob.glob("img/old-*.jpg") + glob.glob("img/new-*.jpg"))}
old = 'imgOld.src="img/old-"+s.n+".jpg";imgNew.src="img/new-"+s.n+".jpg";'
assert old in s
s = s.replace(old, 'imgOld.src=IMGS["old-"+s.n];imgNew.src=IMGS["new-"+s.n];')
js = "<script>var IMGS=%s;</script>\n" % ("{" + ",".join('"%s":"%s"' % kv for kv in imgs.items()) + "}")
i = s.rindex("<script>")
s = s[:i] + js + s[i:]
assert 'src="img/' not in s and "url(img/" not in s and "url(fonts/" not in s
open("storymotion-landing.html", "w", encoding="utf8").write(s)
print("wrote storymotion-landing.html", round(len(s) / 1e6, 2), "MB")
