"""Builds storymotion-live.html: a StoryMotion-format deck (same runtime and look as
storymotion-phase1.html) telling the story of the intro video, for a live meeting.
Run:  python build_live_deck.py   (reads the reference deck for its CSS + runtime)
"""
import json, re, sys, pathlib

REF = pathlib.Path(r"C:\Users\Khalil_ABID\Downloads\storymotion-phase1.html")
OUT = pathlib.Path(__file__).with_name("storymotion-live.html")
ref = REF.read_text(encoding="utf8")

css = ref[ref.index("<style>") + 7: ref.index("</style>")]
m = re.search(r'<script type="application/json" id="ipx-data">(.*?)</script>', ref, re.S)
refdata = json.loads(m.group(1))
runtime = ref[m.end():]                     # <script>…runtime…</script></body></html>
body_start = ref.index("<body>")
body_html = ref[body_start: ref.index('<script type="application/json"')]

FONTS = """
@font-face{font-family:"Ubuntu";font-weight:400;src:url(fonts/ubuntu-400.woff2) format("woff2")}
@font-face{font-family:"Ubuntu";font-weight:500;src:url(fonts/ubuntu-500.woff2) format("woff2")}
@font-face{font-family:"Ubuntu";font-weight:700;src:url(fonts/ubuntu-700.woff2) format("woff2")}
"""
EXTRA = """
/* Capgemini template look: flat, light Ubuntu headings, thin coloured rules, navy / blue / photo slides */
.ipx-ambient,.ipx-grid{display:none}
.ipx-brand::before{background:var(--accent);box-shadow:none}
.ipx-slide .grad{background:none;-webkit-background-clip:border-box;background-clip:border-box;color:var(--accent);-webkit-text-fill-color:currentColor;animation:none}
.ipx-slide .title,.ipx-slide .h2,.ipx-slide .statement{font-weight:400;letter-spacing:-.02em;text-align:left;margin-inline:0}
.ipx-slide .center .statement,.ipx-slide .center .title{text-align:center}
.ipx-slide .kicker{font:700 20px/1.2 var(--font-body);letter-spacing:0;text-transform:none;color:#0058ab}
.ipx-slide .card .kicker{font-size:17px}
.ipx-slide .card{background:transparent;border:0;border-top:3px solid #00d5d0;border-radius:0;box-shadow:none;padding:22px 4px 0;backdrop-filter:none}
.ipx-slide .card:nth-child(3n+2){border-top-color:#feb100}
.ipx-slide .card:nth-child(3n){border-top-color:#ff806e}
.ipx-slide .card p{font-size:20px}
.ipx-slide .chip{border-radius:2px;font:500 15px/1 var(--font-body);letter-spacing:0;text-transform:none;background:transparent}
.ipx-slide .shot{border-radius:0;box-shadow:none;padding:0;border:1px solid var(--line2);background:#fff;color:#121a38}
.ipx-slide .shot img{border-radius:0}
.ipx-slide .shot figcaption{font:500 16px/1.4 var(--font-body);letter-spacing:0;text-transform:none;padding:8px 0}
.ipx-slide .step>b{background:#121a38;color:#1db8f2;border:2px solid #1db8f2;box-shadow:none;font-family:var(--font-body);font-weight:700}
.ipx-slide .timeline::before{background:#1db8f2;opacity:1;height:1.5px;top:20px}
.ipx-slide .checks li::before{color:#00d5d0}
.ipx-slide .amberbox{background:#121a38;color:#fff;border-radius:2px;padding:26px 34px;display:flex;align-items:center;gap:24px}
.ipx-slide .amberbox .addr{font:700 44px/1 var(--font-display);color:#feb100;letter-spacing:-.01em;white-space:nowrap}
.ipx-slide .amberbox .kicker{color:#7fd6f7}
/* dark / blue / photo slides: the stage switches its colour tokens so the chrome stays readable */
.ipx-slide,.ipx-slide.dark,.ipx-slide.photo{color:#fff;background:transparent}
#ipx-stage{background:#121a38!important}
#ipx-stage{background:#121a38;--fg:#fff;--muted:rgba(255,255,255,.78);--faint:rgba(255,255,255,.55);--line:rgba(255,255,255,.18);--line2:rgba(255,255,255,.35);--panel:transparent;--accent:#1db8f2}
.ipx-slide .kicker{color:#7fd6f7}
.ipx-slide .grad{color:#1db8f2}
.ipx-slide.blue .grad{color:#7fd6f7}
.ipx-slide.dark .card p.h3,.ipx-slide.dark .h3{color:#fff!important}
.ipx-slide .bg{position:absolute;inset:0;z-index:-1}
.ipx-slide .bg img,.ipx-slide .bg video{width:100%;height:100%;object-fit:cover;display:block}
.ipx-slide .bg.cine::after{display:none}
.ipx-slide .bg::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgba(6,28,56,.55),rgba(6,28,56,.1))}
.ipx-slide .wm{position:absolute;right:64px;bottom:58px;height:46px;width:auto}
/* larger type for a shared screen */
.ipx-slide .h2{font-size:96px}
.ipx-slide .lead{font-size:42px}
.ipx-slide p{font-size:32px}
.ipx-slide .kicker{font-size:28px}
.ipx-slide .card .kicker{font-size:24px}
.ipx-slide .card .h3,.ipx-slide .step .h3,.ipx-slide .card p.h3{font-size:44px}
.ipx-slide .card p,.ipx-slide .step p{font-size:30px}
.ipx-slide .chip{font-size:26px;padding:12px 20px}
.ipx-slide .checks li{font-size:38px}
.ipx-slide .step>b{min-width:48px;height:48px;font-size:20px}
.ipx-slide .timeline::before{top:24px}
.ipx-slide .step{padding-top:68px}
.ipx-slide .shot figcaption{font-size:26px}
.ipx-slide .amberbox .addr{font-size:72px}
.ipx-slide .amberbox .kicker{font-size:22px}
"""

# ---------------------------------------------------------------- slide fragments
def slide(sid, title, html, chapter=None):
    d = {"id": sid, "title": title, "status": "ready", "html": html.strip()}
    if chapter: d["chapter"] = chapter
    return d

S = []

# 1 Title
S.append(slide("t1", "Your slides, in motion.", """
<div class="bg"><img src="img/cover.jpg" alt=""></div>
<div class="stack" style="gap:26px;max-width:1000px">
  <h1 class="title" style="font-size:156px;line-height:1.0;color:#fff" data-reveal>Your slides,<br>in motion.</h1>
  <p class="lead" style="color:#fff;font-size:48px;max-width:26ch" data-reveal>Send us your content and your template. Get back a modern, animated presentation.</p>
  <p style="font:700 34px/1.3 var(--font-body);color:#fff" data-reveal>StoryMotion · Phase 1 · managed service</p>
  <p style="font:400 34px/1.3 var(--font-body);color:#fff;margin-top:18px" data-reveal>Khalil Abid</p>
</div>
<img class="wm" src="img/capgemini-wordmark.png" alt="Capgemini">
<script>slide.classList.add('photo');</script>
""", "Intro"))

# 2 Problem
S.append(slide("p2", "It works, but it does not move.", """
<div class="stack" style="gap:34px">
  <div data-reveal>
    <div class="kicker">THE STARTING POINT</div>
    <h2 class="h2" style="margin-top:14px">It works. But it does not move, and it <span class="grad">does not stand out.</span></h2>
  </div>
  <div class="cols-3 IPXID-g">
    <figure class="shot" data-reveal="scale"><img src="img/old-18.jpg" alt="Old slide 18"><figcaption>Data model</figcaption></figure>
    <figure class="shot" data-reveal="scale"><img src="img/old-6.jpg" alt="Old slide 6"><figcaption>Technical flow</figcaption></figure>
    <figure class="shot" data-reveal="scale"><img src="img/old-40.jpg" alt="Old slide 40"><figcaption>Method</figcaption></figure>
  </div>
  <p class="muted small" data-reveal>Real slides from one of our PLM migration decks.</p>
</div>
<style>.ipx-IPXID .IPXID-g{gap:28px}.ipx-IPXID .IPXID-g .shot img{max-height:280px}</style>
""", "The problem"))

# 3 Meet StoryMotion
S.append(slide("m3", "Meet StoryMotion.", """
<div class="stack" style="gap:44px">
  <div data-reveal>
    <div class="kicker">WHAT IT IS</div>
    <h2 class="h2" style="margin-top:14px">Same content. Sent to StoryMotion. <span class="grad">Back in 24 hours.</span></h2>
  </div>
  <div class="timeline">
    <div class="step" data-reveal="left"><b>01</b><h3 class="h3">You bring</h3><p>Your content (PowerPoint, PDF or Word) and the template to use.</p></div>
    <div class="step" data-reveal="left"><b>02</b><h3 class="h3">We transform</h3><p>The StoryMotion team turns it into a story that builds and moves.</p></div>
    <div class="step" data-reveal="left"><b>03</b><h3 class="h3">You get</h3><p>An editable PowerPoint and an animated HTML version, in any browser.</p></div>
  </div>
</div>
""", "What it is"))

def cine(sid, n, title, chapter):
    h = """
<div class="bg cine"><video muted playsinline preload="auto" src="media/transform-@@n@@.mp4"></video></div>
<script>
var v=slide.querySelector('video');
function play(){try{v.currentTime=0;var r=v.play();if(r&&r.catch)r.catch(function(){});}catch(e){}}
slide.addEventListener('click',play);
ipx.onEnter(function(){play();return function(){try{v.pause();}catch(e){}};});
</script>
""".replace("@@n@@", str(n))
    return slide(sid, title, h, chapter)

S.append(slide("c4", "From an old slide to a new one.", """
<div class="bg cine">
  <video muted playsinline preload="auto" src="media/transform-18.mp4"></video>
  <video muted playsinline preload="auto" src="media/transform-6.mp4"></video>
</div>
<div class="IPXID-pills">
  <button type="button" data-i="0"><b>1</b> Data model</button>
  <button type="button" data-i="1"><b>2</b> Technical flow</button>
</div>
<style>
.ipx-IPXID .bg.cine video{position:absolute;inset:0;opacity:0;transition:opacity .6s ease}
.ipx-IPXID .bg.cine video.on{opacity:1}
.ipx-IPXID .IPXID-pills{position:absolute;left:50%;bottom:84px;transform:translateX(-50%);display:flex;gap:14px;z-index:6}
.ipx-IPXID .IPXID-pills button{display:flex;align-items:center;gap:12px;padding:12px 22px;border-radius:99px;border:1.5px solid rgba(255,255,255,.45);background:rgba(7,22,48,.55);color:#fff;font:500 22px/1 var(--font-body);cursor:pointer;backdrop-filter:blur(8px)}
.ipx-IPXID .IPXID-pills button b{display:grid;place-items:center;width:30px;height:30px;border-radius:50%;border:1.5px solid #1db8f2;color:#1db8f2;font-size:16px}
.ipx-IPXID .IPXID-pills button.on{background:#0058ab;border-color:#1db8f2}
.ipx-IPXID .IPXID-pills button.on b{background:#1db8f2;color:#0b2a4a}
</style>
<script>
var vs=[].slice.call(slide.querySelectorAll('video')),bt=[].slice.call(slide.querySelectorAll('.IPXID-pills button')),cur=0,live=false;
function show(i){cur=i;vs.forEach(function(v,k){v.classList.toggle('on',k===i);if(k!==i)try{v.pause();}catch(e){}});bt.forEach(function(b,k){b.classList.toggle('on',k===i);});
 var v=vs[i];try{v.currentTime=0;var r=v.play();if(r&&r.catch)r.catch(function(){});}catch(e){}}
vs.forEach(function(v,k){v.addEventListener('ended',function(){if(live&&k===cur&&k<vs.length-1)show(k+1);});});
bt.forEach(function(b,k){b.addEventListener('click',function(e){e.stopPropagation();show(k);});});
slide.addEventListener('click',function(){show(cur);});
ipx.onEnter(function(){live=true;show(0);return function(){live=false;vs.forEach(function(v){try{v.pause();}catch(e){}});};});
</script>
""", "Before / after"))

# 7 Another case (ring animation)
S.append(slide("r8", "A whole product story, in motion.", """
<div class="bg cine"><video muted playsinline preload="auto" src="media/ring.mp4"></video></div>
<div class="IPXID-k">ANOTHER CASE</div>
<style>
.ipx-IPXID .bg.cine{background:#020711}
.ipx-IPXID .bg.cine video{object-fit:contain}
.ipx-IPXID .IPXID-k{position:absolute;left:0;right:0;top:10px;text-align:center;font:700 22px/1 var(--font-body);letter-spacing:.34em;color:#feb100}
</style>
<script>
var v=slide.querySelector('video');
function play(){try{v.currentTime=0;var r=v.play();if(r&&r.catch)r.catch(function(){});}catch(e){}}
slide.addEventListener('click',play);
ipx.onEnter(function(){play();return function(){try{v.pause();}catch(e){}};});
</script>
""", "Another case"))

# 8 Bridge
S.append(slide("b8", "Something cooler.", """
<div class="stack" style="gap:34px">
  <div class="kicker" data-reveal>Your turn</div>
  <h2 class="statement" style="font-size:140px;line-height:1.0;color:#1db8f2;max-width:1344px" data-reveal>You can also turn your presentation into something cooler.</h2>
  <p class="lead" style="color:#fff;font-size:52px" data-reveal>Just send us a request.</p>
</div>
""", "Get started"))

# 9 How to start
S.append(slide("h9", "How to start", """
<div class="stack" style="gap:34px">
  <div data-reveal>
    <div class="kicker">NO ACCOUNT · NO INSTALLATION · JUST AN EMAIL</div>
    <h2 class="h2" style="margin-top:14px">Send one email. <span class="grad">We handle the rest.</span></h2>
  </div>
  <div class="amberbox" data-reveal="scale">
    <svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="#7fd6f7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M4 7l8 6 8-6"/></svg>
    <div class="stack" style="gap:8px"><span class="kicker">SEND YOUR REQUEST TO</span><span class="addr">storymotion@piterion.com</span></div>
  </div>
  <div class="cols-4">
    <div class="card" data-reveal="scale"><div class="kicker">01 · ATTACH</div><p class="h3" style="color:var(--fg)">Your inputs</p><p>PowerPoint, PDF or Word.</p></div>
    <div class="card" data-reveal="scale"><div class="kicker">02 · NAME</div><p class="h3" style="color:var(--fg)">Your template</p><p>For example the Capgemini template.</p></div>
    <div class="card" data-reveal="scale"><div class="kicker">03 · BRIEF</div><p class="h3" style="color:var(--fg)">A few lines</p><p>Audience, goal, slides, language, deadline.</p></div>
    <div class="card" data-reveal="scale"><div class="kicker">04 · RECEIVE</div><p class="h3" style="color:var(--fg)">Ticket, then deck</p><p>Within 24h, 48h at peak.</p></div>
  </div>
</div>
<script>slide.classList.add('dark');</script>
""", "Get started"))

# 10 What you get
S.append(slide("g10", "What you get", """
<div class="stack" style="gap:34px">
  <div data-reveal>
    <div class="kicker">THE DELIVERABLE</div>
    <h2 class="h2" style="margin-top:14px">Editable. Animated. <span class="grad">Yours to adjust.</span></h2>
  </div>
  <div class="cols-3" style="gap:22px">
    <div class="card" data-reveal="scale"><div class="h3">Editable PowerPoint</div><p>A .pptx you can open and adjust. StoryMotion does not replace PowerPoint, it produces it.</p></div>
    <div class="card" data-reveal="scale"><div class="h3">Animated HTML</div><p>Plays in any browser and can be shared as a single file.</p></div>
    <div class="card" data-reveal="scale"><div class="h3">Your template</div><p>The look of your template is kept. Your pictures and diagrams are placed in the new design.</p></div>
    <div class="card" data-reveal="scale"><div class="h3">Free, no limit</div><p>An internal tool, free for all Capgemini employees. No limit on requests.</p></div>
    <div class="card" data-reveal="scale"><div class="h3">Need changes?</div><p>Reply to the same email with your ticket number.</p></div>
    <div class="card" data-reveal="scale"><div class="h3">Safe</div><p>Your files are processed locally and internally, not sent to outside services.</p></div>
  </div>
</div>
""", "Get started"))

# 11 Roadmap
S.append(slide("r11", "From request to self-service.", """
<div class="stack" style="gap:44px">
  <div data-reveal>
    <div class="kicker">ROADMAP</div>
    <h2 class="h2" style="margin-top:14px">Today by email. <span class="grad">From April 2027, do it yourself.</span></h2>
  </div>
  <div class="cols-2" style="gap:28px">
    <div class="card" data-reveal="left" style="gap:16px"><div class="kicker">PHASE 1 · OCT 2026 → MAR 2027</div><div class="h3" style="font-size:44px">Managed service</div><ul class="checks"><li>Send an email, we do the work</li><li>PLM community first</li><li>24h turnaround</li></ul></div>
    <div class="card" data-reveal="left" style="gap:16px;border-color:var(--accent)"><div class="kicker">PHASE 2 · FROM APRIL 2027</div><div class="h3" style="font-size:44px">Self-service tool</div><ul class="checks"><li>Open to all Capgemini employees</li><li>Import your material</li><li>Shape the story in a guided wizard</li><li>Export as PPT or animated HTML</li></ul></div>
  </div>
</div>
""", "Roadmap"))

# 12 CTA
S.append(slide("z12", "Send your first request today.", """
<div class="stack" style="gap:34px;max-width:1344px">
  <h2 class="statement" style="font-size:150px;line-height:1.0;color:#fff" data-reveal>Send your first request today.</h2>
  <div class="amberbox" data-reveal="scale"><span class="addr" style="font-size:92px">storymotion@piterion.com</span></div>
  <div class="chips" data-reveal><span class="chip" style="color:#fff">Attach your files</span><span class="chip" style="color:#fff">Name your template</span><span class="chip" style="color:#fff">Add a short brief</span></div>
  </div>
""", "Get started"))
S.append(slide("y13", "Thank you.", """
<div class="bg"><img src="img/cover.jpg" alt=""></div>
<div class="stack" style="gap:30px;max-width:1344px">
  <h2 class="statement" style="font-size:190px;line-height:1.0;color:#fff" data-reveal>Thank you.</h2>
  <p class="lead" style="color:#fff;font-size:68px" data-reveal>Questions?</p>
  <p style="font:700 64px/1.2 var(--font-body);color:#feb100" data-reveal>storymotion@piterion.com</p>
</div>
<img class="wm" src="img/capgemini-wordmark.png" alt="Capgemini">
<script>slide.classList.add('photo');</script>
""", "Thank you"))

def FLAT(t):
    t = re.sub(r"--grad:[^;]*;", "--grad:#0058ab;", t)
    t = re.sub(r"--grad-soft:.*?;--on-accent", "--grad-soft:#eaf2fa;--on-accent", t)
    t = re.sub(r"--shadow:.*?;--glow", "--shadow:none;--glow", t)
    t = t.replace("--display-weight:500", "--display-weight:400")
    return t

# ---------------------------------------------------------------- assemble
data = {
    "title": "StoryMotion",
    "live": False,
    "index": 0,
    "brand": dict(refdata["brand"], logoUrl=None, fontHref=None, tokens=FLAT(refdata["brand"]["tokens"])),
    "slides": S,
    "assets": {},
}
js = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")

html = (
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    '<title>StoryMotion live</title>\n<style>' + FONTS + css + EXTRA + '</style>\n</head>\n'
    + body_html + '<script type="application/json" id="ipx-data">' + js + '</script>\n' + runtime
)
html = html.replace('<link rel="stylesheet" id="ipx-font"', '<!-- font link removed --><link rel="stylesheet" id="ipx-font" disabled')
OUT.write_text(html, encoding="utf8")
print("wrote", OUT, len(html), "bytes,", len(S), "slides")
