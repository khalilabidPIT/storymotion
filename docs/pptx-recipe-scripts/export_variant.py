import re
src = r'C:\Users\Khalil_ABID\Downloads\KG_for_Data_Models_TC_to_TC.html'
out = r'C:\tmp\kgdeck\out\export_deck.html'
h = open(src, encoding='utf8').read()

# Sims jump to their final state on entry; the CSS transitions/animations below then stage them.
h = re.sub(r'body\.still \*,body\.still \*::before,body\.still \*::after\{[^}]*\}', '', h)
h = h.replace("/[?&]still/.test(location.search)", "true")
h = h.replace('setTimeout(r, ms)', 'setTimeout(r, ms >= 300 ? ms * 0.4 : ms)')

# no looping motion (PowerPoint cannot loop it and the exporter would turn each loop into extra effects)
h = re.sub(r'animation:[^;}]*infinite[^;}]*;?', '', h)
h = re.sub(r'<circle r="[\d.]+" fill="#fff">\s*<animateMotion[^>]*?(?:/>|>.*?</animateMotion>)\s*</circle>', '', h, flags=re.S)
h = re.sub(r'<animate [^>]*repeatCount="indefinite"[^>]*/>', '', h)

# slide 6: the cursor sits on the slide itself (inside the table card it broke the card's pictures)
m = re.search(r'<div class="cur6" id="s6cur">.*?</svg></div>', h, flags=re.S)
if m:
    cur = m.group(0); h = h.replace(cur, '', 1)
    cur = '<div class="cur6" id="s6cur"><span class="curg">↖</span></div>'
    a = h.index('class="slide s6"'); e = h.index('</section>', a)
    h = h[:e] + cur + chr(10) + h[e:]

# the names the PowerPoint exporter looks for
h = h.replace('id="vp"', 'id="ipx-viewport"').replace('id="stage"', 'id="ipx-stage"').replace('id="slides"', 'id="ipx-slides"')
h = h.replace('#vp{', '#ipx-viewport{').replace('#stage{', '#ipx-stage{')
h = h.replace("getElementById('stage')", "getElementById('ipx-stage')")
h = re.sub(r'(?<![\w-])\.slide(?![\w-])', '.ipx-slide', h)
h = re.sub(r'class="slide(\s|")', r'class="ipx-slide\1', h)

# staged reveals for slides 5 and 8 (CSS transitions the exporter reads as entrance effects)
extra = '''
.top,.rail,.dots,.lightbox{display:none!important}
.s5 .gn,.s5 .gn.on{transform:none!important}
.s5 .xmlbox .code span.ln{transition-delay:calc(var(--l)*.14s + .8s)!important}
.s5 .pstrip .pb i{transition:width 2s linear .8s!important}
.s5 #n-cls{transition-delay:.9s!important}.s5 #n-par{transition-delay:1.3s!important}.s5 #e-par{transition-delay:1.4s!important}
.s5 #n-a1{transition-delay:1.9s!important}.s5 #e-a1{transition-delay:2s!important}
.s5 #n-a2{transition-delay:2.5s!important}.s5 #e-a2{transition-delay:2.6s!important}
.s5 #n-a3{transition-delay:3.1s!important}.s5 #e-a3{transition-delay:3.2s!important}
.s5 #n-c1{transition-delay:3.9s!important}.s5 #e-c1{transition-delay:4s!important}.s5 #n-c2{transition-delay:4.2s!important}.s5 #e-c2{transition-delay:4.3s!important}.s5 #n-c3{transition-delay:4.5s!important}.s5 #e-c3{transition-delay:4.6s!important}
.s5 .elab text{transition-delay:4.8s!important}
.s5 .msg.u.show{animation-delay:5.6s;animation-fill-mode:both}
.s5 .msg.a.show{animation-delay:6.6s;animation-fill-mode:both}
.s5 .sg.show{animation-delay:7.6s;animation-fill-mode:both}
.s8 #s8fill{transition:height 11s linear 1s!important}
.s8 .stg:nth-child(3) .rv{transition-delay:calc(var(--k)*.28s + 1s)!important}
.s8 .stg:nth-child(4) .rv{transition-delay:calc(var(--k)*.28s + 3.2s)!important}
.s8 .stg:nth-child(5) .rv{transition-delay:calc(var(--k)*.28s + 5.4s)!important}
.s8 .stg:nth-child(6) .rv{transition-delay:calc(var(--k)*.28s + 8s)!important}
.s8 .stg:nth-child(7) .rv{transition-delay:calc(var(--k)*.28s + 10s)!important}
.s8 .stg:nth-child(3) .tp{transition-delay:calc(var(--k)*.28s + 1s)!important}
.s8 .io.tgt .okb{transition-delay:12s!important}
.label{white-space:nowrap;letter-spacing:.14em}
.sec .big{display:none!important}
.s6 .cur6{display:none!important}
.s6 .cur6x{position:absolute;left:0;top:0;width:44px;height:50px;filter:none!important}
.s6 .cur6 .curg{display:block;font:700 46px/1 Arial,sans-serif;color:#fff;text-shadow:0 2px 3px rgba(0,0,0,.6),0 0 2px #000}
.s8 .io .okb{background:transparent!important;box-shadow:none!important;color:#fff!important;font:700 14px var(--font)!important;transform:none!important;opacity:0;transition:opacity .6s 12s!important}
.s8 .io.ok .okb{opacity:1}
.pill{letter-spacing:.06em}
@keyframes okpop2{from{opacity:0;transform:scale(.7)}to{opacity:1;transform:none}}
.s6 .cur6{opacity:1!important;transition:none!important;animation:curgo 1.4s 1.5s cubic-bezier(.45,.05,.2,1) both!important}
@keyframes curgo{from{opacity:0;transform:translate(592px,517px)}to{opacity:1;transform:translate(784px,439px)}}
.s6 .btn.ok{animation:none!important}
.s6 #s6app.btn.ok{animation:okpop2 .6s 4.6s both!important}
.s6 .trow.okflash{animation:okf 1.6s 4.6s both}
.s6 .toast6.show{transition-delay:5.4s!important}
.s6 .tbl .bar .cnt.full{transition-delay:4.8s}
.pipe .o{opacity:0;transition:opacity .4s calc(var(--i)*.55s + 1s)!important}
.slide.is-active .pipe .o,.ipx-slide.is-active .pipe .o{opacity:1}
.pipe .n::after{width:100%!important;opacity:0;transition:opacity .5s calc(var(--i)*.55s + .6s)!important}
.ipx-slide.is-active .pipe .n::after{opacity:1}
.s9 .tg i{opacity:0;transition:opacity .4s calc(var(--i)*.35s + 1s)!important;background:#00E0CB!important}
.s9 .tg i::after{transform:translateX(15px)!important;transition:none!important}
.ipx-slide.is-active .s9 .tg i,.s9.ipx-slide.is-active .tg i{opacity:1}
'''
h = h.replace('</style>', extra + '</style>', 1)
open(out, 'w', encoding='utf8').write(h)
print('ok', len(h) // 1024, 'KB', 'infinite left:', h.count('infinite'))
