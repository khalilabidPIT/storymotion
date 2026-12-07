"""Synthesize a 64 s modern electronic launch track (120 BPM, C-G-Am-F), synced to scene cuts.
v8 cuts: 4, 10, 18, 24, 38, 42, 52 s (all on bar lines)."""
import numpy as np
from scipy.signal import butter, sosfilt, lfilter
from scipy.io import wavfile

SR = 44100
DUR = 64.0
N = int(SR * DUR)
BPM = 120
BEAT = 60 / BPM          # 0.5 s
BAR = BEAT * 4           # 2 s
rng = np.random.default_rng(7)
t = np.arange(N) / SR


def midi(n):
    return 440 * 2 ** ((n - 69) / 12)


def env_ad(length, a, d, curve=3.0):
    x = np.arange(length) / SR
    e = np.minimum(x / max(a, 1e-4), 1) * np.exp(-x / d * curve)
    return e


def lp(x, fc, order=2):
    sos = butter(order, min(fc, SR / 2 - 100), btype="low", fs=SR, output="sos")
    return sosfilt(sos, x)


def hp(x, fc, order=2):
    sos = butter(order, fc, btype="high", fs=SR, output="sos")
    return sosfilt(sos, x)


def saw(freq, n, phase=0.0):
    ph = (phase + np.cumsum(np.full(n, freq / SR))) % 1.0
    return 2 * ph - 1


def add(buf, sig, start_s, gain=1.0):
    i = int(start_s * SR)
    if i >= len(buf):
        return
    j = min(len(buf), i + len(sig))
    buf[i:j] += sig[: j - i] * gain


L = np.zeros(N)
R = np.zeros(N)
kick_env = np.zeros(N)   # for sidechain

CHORDS = [  # (root midi bass, chord tones)
    (36, [60, 64, 67, 71]),   # Cmaj7
    (43, [59, 62, 67, 71]),   # G
    (45, [57, 60, 64, 67]),   # Am7
    (41, [57, 60, 65, 69]),   # F
]


def chord_at(bar_idx):
    return CHORDS[bar_idx % 4]


# ---------- sections ----------
DROP = 4.0


def energy(tt):  # 0..1 master intensity
    if tt < DROP:
        return 0.35 + 0.65 * (tt / DROP) ** 2
    return 1.0


# ---------- pad (always, slow swell) ----------
for b in range(int(DUR / BAR)):
    st = b * BAR
    root, tones = chord_at(b)
    n = int(BAR * SR) + int(0.6 * SR)
    pad = np.zeros(n)
    for k, m in enumerate(tones):
        for det in (-0.12, 0.0, 0.12):
            pad += saw(midi(m - 12) * (1 + det * 0.01 * 6), n, rng.random()) * 0.12
    pad = lp(pad, 900 + 3500 * min(1, st / 20))
    x = np.arange(n) / SR
    e = np.minimum(x / 0.5, 1) * np.minimum((BAR + 0.6 - x) / 0.6, 1)
    pad *= e
    sh = int(0.011 * SR)
    add(L, pad, st, 0.9)
    add(R, np.roll(pad, sh), st, 0.9)

# ---------- bass (from drop; octave pulse 8ths) ----------
for b in range(int(DROP / BAR), int(DUR / BAR)):
    st = b * BAR
    root, _ = chord_at(b)
    for s8 in range(8):
        ts = st + s8 * BEAT / 2
        if ts >= DUR - 1.5:
            continue
        m = root if s8 % 2 == 0 else root + 12
        if s8 in (3, 7):
            m = root + 7
        n = int(0.25 * SR)
        f = midi(m)
        tone = np.sin(2 * np.pi * f * np.arange(n) / SR) * 0.7 + saw(f, n) * 0.25
        tone = lp(tone, 700) * env_ad(n, .005, .25, 4)
        add(L, tone, ts, 0.8)
        add(R, tone, ts, 0.8)

# ---------- kick (4 on the floor from drop) ----------
def kick():
    n = int(0.35 * SR)
    x = np.arange(n) / SR
    f = 45 + 110 * np.exp(-x * 28)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-x * 9) * 1.1 + np.sin(ph * 2) * np.exp(-x * 40) * 0.1

K = kick()
def in_break(tt):  # tension break before the email scene
    return 40.0 <= tt < 42.0

tt = DROP
while tt < DUR - 1.2:
    if not in_break(tt):
        add(L, K, tt, 1.0)
        add(R, K, tt, 1.0)
        i = int(tt * SR)
        ke = np.exp(-np.arange(int(0.35 * SR)) / SR * 6)
        kick_env[i:i + len(ke)] = np.maximum(kick_env[i:i + len(ke)], ke[: N - i])
    tt += BEAT

# ---------- clap on 2 & 4 ----------
def clap():
    n = int(0.25 * SR)
    nz = hp(rng.standard_normal(n), 1200) * env_ad(n, .001, .12, 5)
    return lp(nz, 9000) * 0.5

C = clap()
tt = DROP + BEAT
while tt < DUR - 1.2:
    if not in_break(tt):
        add(L, C, tt, 0.7)
        add(R, C, tt, 0.7)
    tt += 2 * BEAT

# ---------- hats (off-beat 8ths + 16ths in energetic sections) ----------
def hat(open_=False):
    n = int((0.18 if open_ else 0.05) * SR)
    nz = hp(rng.standard_normal(n), 7000) * env_ad(n, .0005, .18 if open_ else .04, 5)
    return nz * 0.25

H, HO = hat(), hat(True)
tt = DROP
while tt < DUR - 1.2:
    pos = ((tt - DROP) / (BEAT / 2))
    k = int(round(pos))
    if in_break(tt):
        pass
    elif k % 2 == 1:
        add(L, HO, tt, 0.6)
        add(R, HO, tt, 0.6)
    else:
        add(L, H, tt, 0.35)
        add(R, H, tt, 0.35)
    tt += BEAT / 2

# ---------- arpeggio / pluck (from t=0 sparse, full from drop) ----------
def pluck(m, dur=0.4):
    n = int(dur * SR)
    f = midi(m)
    x = np.arange(n) / SR
    s = saw(f, n) * 0.5 + saw(f * 1.006, n) * 0.5
    cutoff = 700 + 5000 * np.exp(-x * 14)
    # time-varying lowpass via blocks
    out = np.zeros(n)
    blk = 256
    z = None
    for i in range(0, n, blk):
        sos = butter(2, float(min(cutoff[i], 12000)), btype="low", fs=SR, output="sos")
        seg, z = sosfilt(sos, s[i:i + blk], zi=(z if z is not None else np.zeros((sos.shape[0], 2))))
        out[i:i + blk] = seg
    return out * env_ad(n, .003, dur, 4)

pat = [0, 1, 2, 3, 2, 1, 2, 3]   # chord-tone indices over 8 eighths
for b in range(int(DUR / BAR)):
    st = b * BAR
    root, tones = chord_at(b)
    for s8 in range(8):
        ts = st + s8 * BEAT / 2
        if ts >= DUR - 1.5:
            continue
        if ts < DROP and s8 % 2 == 1:
            continue
        g = 0.28 * (0.4 + 0.6 * energy(ts)) * (1.0 if ts >= DROP else 0.8)
        m = tones[pat[s8]] + 12
        p = pluck(m)
        # sidechain-ish: slight duck by kick
        pan = 0.5 + 0.35 * np.sin(ts * 1.7)
        add(L, p, ts, g * (1 - pan * 0.6))
        add(R, p, ts, g * (0.4 + pan * 0.6))

# ---------- lead hook (top voice, from 6s, 2-bar phrase) ----------
LEAD = {0: [(0, 79), (1.5, 76), (2, 79), (3, 83)], 1: [(0, 81), (1.5, 79), (2, 76), (3, 74)]}
def lead(m, dur):
    n = int(dur * SR)
    f = midi(m)
    x = np.arange(n) / SR
    s = (saw(f, n) + saw(f * 1.005, n) + saw(f * .995, n)) / 3
    s = lp(s, 4200) * np.minimum(x / .01, 1) * np.exp(-x * 1.2) * np.minimum((dur - x) / .08, 1)
    return s

for b in range(int(10 / BAR), int(DUR / BAR) - 1):
    ph = b % 2
    if b * BAR < 10 or b * BAR >= 52:
        continue
    for off, m in LEAD[ph]:
        ts = b * BAR + off * BEAT
        d = BEAT * (1.3 if off != 1.5 else .6)
        sig = lead(m, d)
        add(L, sig, ts, 0.14)
        add(R, np.roll(sig, int(.014 * SR)), ts, 0.14)

# ---------- risers + impacts at boundaries ----------
def riser(length, f0, f1):
    n = int(length * SR)
    x = np.arange(n) / SR
    nz = rng.standard_normal(n)
    out = np.zeros(n)
    blk = 512
    z = None
    for i in range(0, n, blk):
        fc = f0 * (f1 / f0) ** (i / n)
        sos = butter(2, float(fc), btype="high", fs=SR, output="sos")
        seg, z = sosfilt(sos, nz[i:i + blk], zi=(z if z is not None else np.zeros((sos.shape[0], 2))))
        out[i:i + blk] = seg
    return out * (x / length) ** 2.2 * 0.5


def impact():
    n = int(1.6 * SR)
    x = np.arange(n) / SR
    boom = np.sin(2 * np.pi * (38 + 60 * np.exp(-x * 9)) * x) * np.exp(-x * 2.2)
    nz = lp(rng.standard_normal(n), 3500) * np.exp(-x * 5) * 0.5
    return boom * 0.9 + nz

IMP = impact()
for b, rl in [(4.0, 3.5), (10.0, 2.0), (18.0, 2.0), (24.0, 2.0), (38.0, 2.0), (42.0, 3.0), (52.0, 2.0)]:
    r = riser(rl, 400, 9000)
    add(L, r, b - rl, 0.5)
    add(R, r, b - rl, 0.5)
    add(L, IMP, b, 0.75 if b != 4.0 else 1.0)
    add(R, IMP, b, 0.75 if b != 4.0 else 1.0)

# ---------- scan-whoosh at the old->new reveals ----------
def whoosh(length=1.1):
    n = int(length * SR)
    x = np.arange(n) / SR
    nz = rng.standard_normal(n)
    out = np.zeros(n)
    blk = 512
    z = None
    for i in range(0, n, blk):
        fc = 300 + 7000 * np.sin(np.pi * i / n)
        sos = butter(2, [float(fc * .6), float(min(fc * 1.6, 20000))], btype="band", fs=SR, output="sos")
        seg, z = sosfilt(sos, nz[i:i + blk], zi=(z if z is not None else np.zeros((sos.shape[0], 2))))
        out[i:i + blk] = seg
    return out * np.sin(np.pi * x / length) ** 1.5 * 0.9

W = whoosh()
for tt in (12.0, 19.7, 24.5):
    add(L, W, tt, 0.6)
    add(R, np.roll(W, int(.02 * SR)), tt, 0.6)

# ---------- email scene: soft key ticks + confirm chime ----------
def tick():
    n = int(0.05 * SR)
    return hp(rng.standard_normal(n), 3000) * env_ad(n, .0005, .02, 6) * 0.2

TK = tick()
for ts in np.arange(42.75, 46.6, 0.075):
    add(L, TK, ts, 0.35)
    add(R, TK, ts, 0.35)

def chime(m):
    n = int(1.4 * SR)
    x = np.arange(n) / SR
    f = midi(m)
    return (np.sin(2 * np.pi * f * x) + .4 * np.sin(2 * np.pi * f * 2 * x)) * np.exp(-x * 3.5) * .5

for ts, m in ((48.9, 84), (49.02, 88), (49.14, 91)):   # ticket confirmed (check mark draws at ~49.0)
    c = chime(m)
    add(L, c, ts, 0.5)
    add(R, c, ts, 0.5)

# ---------- final chord + tail (CTA button feel) ----------
fin = np.zeros(int(3.0 * SR))
for m in (60, 64, 67, 71, 74):
    x = np.arange(len(fin)) / SR
    fin += np.sin(2 * np.pi * midi(m) * x) * np.exp(-x * 1.4) * 0.12
    fin += saw(midi(m), len(fin)) * np.exp(-x * 2.2) * 0.03
fin = lp(fin, 3500)
add(L, fin, 61.0, 0.9)
add(R, fin, 61.0, 0.9)

# ---------- sidechain pumping on pads/arps/bass (ducking by kick) ----------
duck = 1 - 0.28 * kick_env
# apply ducking only to non-drums mix (approximation: apply mild ducking to everything except first kick)
# (drums are loud transients; a mild global duck keeps the groove)
L *= duck
R *= duck

# ---------- master ----------
fade_in = np.minimum(t / 0.4, 1)
fade_out = np.minimum((DUR - t) / 1.6, 1)
L *= fade_in * fade_out
R *= fade_in * fade_out
mix = np.stack([L, R], 1)
mix = np.tanh(mix * 1.15) / np.tanh(1.15)
peak = np.max(np.abs(mix))
mix = mix / peak * 0.89
wavfile.write("music.wav", SR, (mix * 32767).astype(np.int16))
print("peak before norm", peak)
