import subprocess, os  # v1 (slideshow version, superseded by comp.html motion version)
from PIL import Image, ImageDraw, ImageFont

os.chdir(os.path.dirname(os.path.abspath(__file__)))
W, H = 1920, 1080
FONT = "C:/Windows/Fonts/segoeui.ttf"
FONTB = "C:/Windows/Fonts/segoeuib.ttf"
os.makedirs("seg", exist_ok=True)

# (name, source, kind, trim_start, duration, badge, caption)
SEGS = [
    ("s1_hook", "vid/hook.mp4", "clip", 0.3, 4.0, None, None),
    ("s2_old18", "vid/old18.png", "img", 0, 4.0, "BEFORE", "A real slide from a PLM migration deck"),
    ("s3_new18", "vid/n18.mp4", "clip", 0.9, 9.0, "AFTER \u00b7 StoryMotion", "Same content. New design. Delivered in 24h."),
    ("s4_old6", "vid/old6.png", "img", 0, 3.0, "BEFORE", "Technical flows, buried in XML snippets"),
    ("s5_new6", "vid/n6.mp4", "clip", 0.9, 8.0, "AFTER \u00b7 StoryMotion", "The flow, traced from input to output"),
    ("s6_old40", "vid/old40.png", "img", 0, 3.0, "BEFORE", "Dense text and a speech bubble"),
    ("s7_new40", "vid/n40.mp4", "clip", 0.9, 8.0, "AFTER \u00b7 StoryMotion", "A story that builds, step by step"),
    ("s8_email", "vid/email.mp4", "clip", 0.3, 13.0, None, "Send an email. Get a ticket. Receive your deck."),
    ("s9_cta", "vid/cta.mp4", "clip", 0.3, 8.0, None, None),
]


def caption_png(name, badge, text):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    fb, ft = ImageFont.truetype(FONTB, 30), ImageFont.truetype(FONT, 40)
    items = []
    x = 0
    if badge:
        bw = d.textlength(badge, font=fb) + 44
        items.append(("badge", bw))
    tw = d.textlength(text, font=ft) if text else 0
    total = sum(w for _, w in items) + (18 if badge and text else 0) + tw + 56
    bar_h = 84
    x0 = (W - total) / 2
    y0 = H - 120
    d.rounded_rectangle([x0, y0, x0 + total, y0 + bar_h], radius=42, fill=(18, 26, 56, 225))
    x = x0 + 28
    if badge:
        bw = items[0][1]
        col = (229, 72, 77, 255) if badge == "BEFORE" else (29, 184, 242, 255)
        d.rounded_rectangle([x, y0 + 16, x + bw, y0 + bar_h - 16], radius=26, fill=col)
        d.text((x + 22, y0 + bar_h / 2), badge, font=fb, fill=(255, 255, 255, 255), anchor="lm")
        x += bw + 18
    if text:
        d.text((x, y0 + bar_h / 2), text, font=ft, fill=(255, 255, 255, 255), anchor="lm")
    p = f"seg/{name}_cap.png"
    im.save(p)
    return p


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        print(r.stderr[-1500:])
        raise SystemExit(1)


files = []
for name, src, kind, ss, dur, badge, text in SEGS:
    out = f"seg/{name}.mp4"
    cap = caption_png(name, badge, text) if text else None
    vf = f"fps=30,scale={W}:{H}:flags=lanczos,setsar=1,format=yuv420p"
    if kind == "img":
        inp = ["-loop", "1", "-framerate", "30", "-i", src]
    else:
        inp = ["-ss", str(ss), "-i", src]
    cmd = ["ffmpeg", "-v", "error", "-y"] + inp
    if cap:
        cmd += ["-i", cap]
        fc = f"[0:v]{vf}[b];[b][1:v]overlay=0:0:format=auto[o];"
    else:
        fc = f"[0:v]{vf}[o];"
    fc += f"[o]fade=t=in:st=0:d=0.3:color=white,fade=t=out:st={dur-0.3}:d=0.3:color=white,format=yuv420p[v]"
    cmd += ["-filter_complex", fc, "-map", "[v]", "-t", str(dur), "-r", "30",
            "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p", out]
    run(cmd)
    files.append(out)

with open("seg/list.txt", "w") as f:
    for p in files:
        f.write(f"file '{os.path.basename(p)}'\n")

final = "StoryMotion_60s_intro.mp4"
run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", "seg/list.txt",
     "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-shortest",
     "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p",
     "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", final])
print("done", final)
