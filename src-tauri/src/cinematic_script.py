#!/usr/bin/env python3
"""Iklan Produk Sinematik — pipeline Editor final di VPS (backend Rust).

Akun Muse tetap mesin generate visual bersih; skrip ini hanya menjalankan
pipeline deterministik di VPS milik user (InstaBox): satu visual bersih
dibagi menjadi segmen per shot sebanding durasi shot, dinormalisasi ke
rasio terpilih dengan latar buram, digabung dengan transisi antar-shot,
tipografi ASS deterministik (teks per shot, headline, subheadline, CTA,
disclosure, label konsep), SFX preset hasil sintesis (tanpa musik),
loudnorm, MP4 H.264/AAC faststart.

Semua teks user dibaca dari file JSON yang diunggah backend; perintah
eksternal selalu dijalankan sebagai daftar argumen (subprocess), tidak
pernah diinterpolasi ke shell. Nama file kerja dibuat backend.

Mode:
  render <job.json>  -> final.mp4 di folder kerja + baris CINEMATIC_RESULT
"""
import glob
import json
import math
import os
import random
import re
import struct
import subprocess
import sys
import urllib.parse
import urllib.request
import wave

LOG_LINES = []

TRANSITIONS = {
    "none", "fade", "blur", "zoom", "reveal", "freeze", "slide",
    "dip-black", "dip-white", "light-sweep", "scale-pop",
}
SFX_PRESETS = {"none", "whoosh", "pop", "click", "shimmer"}

# Pemetaan id transisi panel ke transisi xfade FFmpeg. "freeze" tidak punya
# padanan xfade dan didekati dengan fade (+peringatan jujur); "light-sweep"
# memakai fade sebagai dasar lalu sapuan cahaya digambar di tiap batas shot.
XFADE_MAP = {
    "fade": "fade",
    "blur": "hblur",
    "zoom": "zoomin",
    "scale-pop": "zoomin",
    "reveal": "wipeleft",
    "slide": "slideleft",
    "dip-black": "fadeblack",
    "dip-white": "fadewhite",
    "freeze": "fade",
    "light-sweep": "fade",
}


def log(msg):
    LOG_LINES.append(str(msg))
    print("LOG " + str(msg), flush=True)


def run(args, timeout=900, check=True):
    """Jalankan perintah sebagai daftar argumen; kembalikan CompletedProcess."""
    proc = subprocess.run(
        args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, timeout=timeout,
    )
    if check and proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip()[-600:]
        raise RuntimeError(f"Perintah {args[0]} gagal: {tail}")
    return proc


def probe(path):
    """Kembalikan (durasi_detik, punya_audio) dari ffprobe."""
    proc = run([
        "ffprobe", "-v", "error", "-show_entries",
        "format=duration:stream=codec_type", "-of", "json", path,
    ], timeout=120)
    data = json.loads(proc.stdout or "{}")
    duration = float(data.get("format", {}).get("duration") or 0.0)
    has_audio = any(
        s.get("codec_type") == "audio" for s in data.get("streams", []))
    return duration, has_audio


# ----------------------------------------------------------------- font ----

# Keluarga font preset Style Font (src/studio-fonts.ts). Hanya keluarga ini
# yang boleh diunduh; nama lain dari request tidak pernah jadi URL.
FONT_ALLOWLIST = {
    "Archivo", "Inter", "Montserrat", "Poppins", "Barlow Condensed",
    "Barlow", "Anton", "Bangers", "Fredoka", "Nunito", "Playfair Display",
    "IBM Plex Serif", "IBM Plex Sans", "Space Grotesk", "Patrick Hand",
}


def _download(url, timeout=60):
    req = urllib.request.Request(
        url, headers={"User-Agent": "Mozilla/5.0 StudioKita"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def ensure_fonts(cfg, warnings):
    """Unduh font preset terpilih dari Google Fonts ke cache VPS (sekali).

    Kembalikan folder font untuk opsi fontsdir filter ass, atau None bila
    tidak ada font preset yang berhasil disiapkan (tipografi lalu memakai
    font sistem VPS dan peringatan jujur ditambahkan).
    """
    wanted = []
    for key in ("fontFamily", "supportFontFamily"):
        family = str(cfg.get(key) or "").strip()
        if not family or family == "DejaVu Sans":
            continue
        if family not in FONT_ALLOWLIST:
            warnings.append(
                f"Font \"{family}\" bukan font preset Style Font; "
                "tipografi memakai font pengganti yang tersedia di VPS.")
            continue
        if family not in wanted:
            wanted.append(family)
    if not wanted:
        return None
    fonts_dir = os.path.expanduser("~/.cache/studio-kita/fonts")
    os.makedirs(fonts_dir, exist_ok=True)
    ready = 0
    for family in wanted:
        slug = re.sub(r"[^a-z0-9]+", "-", family.lower()).strip("-")
        if glob.glob(os.path.join(fonts_dir, slug + "-*.ttf")):
            ready += 1
            continue
        try:
            query = urllib.parse.quote(family)
            css = _download(
                "https://fonts.googleapis.com/css2"
                f"?family={query}:wght@400;700&display=swap"
            ).decode("utf-8", "replace")
            faces = re.findall(
                r"font-weight:\s*(\d+);[^}]*?url\((https://[^)]+\.ttf)\)",
                css, re.S)
            if not faces:
                raise RuntimeError("tidak ada file font di respons")
            for weight, url in faces:
                data = _download(url)
                if len(data) < 10000 or data[:4] not in (
                        b"\x00\x01\x00\x00", b"OTTO", b"true"):
                    raise RuntimeError("file font tidak valid")
                dest = os.path.join(fonts_dir, f"{slug}-{weight}.ttf")
                tmp = dest + ".tmp"
                with open(tmp, "wb") as fh:
                    fh.write(data)
                os.replace(tmp, dest)
            ready += 1
            log(f"Font \"{family}\" terpasang di VPS untuk tipografi iklan.")
        except Exception:
            warnings.append(
                f"Font \"{family}\" gagal diunduh ke VPS; tipografi "
                "memakai font pengganti terdekat yang tersedia di VPS.")
    return fonts_dir if ready else None


def _filter_path(path):
    return path.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


# ------------------------------------------------------------------ ASS ----

def ass_color(hex_color):
    h = str(hex_color or "#FFFFFF").lstrip("#")
    if len(h) != 6:
        h = "FFFFFF"
    r, g, b = h[0:2], h[2:4], h[4:6]
    return f"&H00{b}{g}{r}".upper()


def ass_escape(text):
    text = str(text).replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")
    return text.replace("\n", "\\N")


def ass_time(t):
    t = max(0.0, t)
    h = int(t // 3600)
    m = int((t % 3600) // 60)
    s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def _luminance(hex_color):
    h = str(hex_color or "#000000").lstrip("#")
    if len(h) != 6:
        return 0.0
    r, g, b = (int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def build_ass(cfg, shots, eff_starts, total_eff, width, height):
    """Tipografi deterministik: label konsep, headline/subheadline di awal,
    teks per shot di sepertiga bawah, CTA di shot terakhir, disclosure
    kecil di paling bawah selama video."""
    font = cfg.get("fontFamily") or "DejaVu Sans"
    support = cfg.get("supportFontFamily") or font
    text_color = ass_color(cfg.get("textColor") or "#FFFFFF")
    accent_hex = cfg.get("accentColor") or "#FFD54F"
    accent = ass_color(accent_hex)
    # Teks di atas kotak CTA berwarna aksen: hitam/putih menurut luminansi.
    cta_text = "&H00000000" if _luminance(accent_hex) > 0.45 \
        else "&H00FFFFFF"
    headline_size = max(40, int(height * 0.056))
    sub_size = max(28, int(height * 0.034))
    shot_size = max(32, int(height * 0.044))
    cta_size = max(36, int(height * 0.048))
    small_size = max(20, int(height * 0.022))
    margin_x = int(width * 0.07)
    lines = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {width}",
        f"PlayResY: {height}",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, "
        "ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Headline,{font},{headline_size},{text_color},{accent},"
        f"&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,3,1,8,"
        f"{margin_x},{margin_x},{int(height * 0.075)},1",
        f"Style: Subheadline,{support},{sub_size},{accent},{accent},"
        f"&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2,1,8,"
        f"{margin_x},{margin_x},{int(height * 0.185)},1",
        f"Style: ShotText,{font},{shot_size},{text_color},{accent},"
        f"&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,3,1,2,"
        f"{margin_x},{margin_x},{int(height * 0.13)},1",
        # BorderStyle 3 = kotak buram berwarna aksen di belakang teks CTA.
        f"Style: Cta,{font},{cta_size},{cta_text},{cta_text},"
        f"{accent},{accent},-1,0,0,0,100,100,0,0,3,14,0,2,"
        f"{margin_x},{margin_x},{int(height * 0.055)},1",
        f"Style: Disclosure,{support},{small_size},{text_color},{accent},"
        f"&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,2,"
        f"{margin_x},{margin_x},{int(height * 0.018)},1",
        f"Style: Concept,{support},{small_size},{accent},{accent},"
        f"&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2,0,7,"
        f"{int(width * 0.045)},{margin_x},{int(height * 0.028)},1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, "
        "MarginV, Effect, Text",
    ]

    def add(layer, start, end, style, text, fade_ms=200):
        text = (text or "").strip()
        if not text or end <= start:
            return
        lines.append(
            f"Dialogue: {layer},{ass_time(start)},{ass_time(end)},"
            f"{style},,0,0,0,,{{\\fad({fade_ms},{fade_ms})}}"
            f"{ass_escape(text)}")

    n = len(shots)
    # Headline (+subheadline): dua shot pertama bila ada >=3 shot, shot
    # pertama bila 2 shot, 60% awal bila hanya 1 shot.
    if n >= 3:
        headline_end = eff_starts[2]
    elif n == 2:
        headline_end = eff_starts[1]
    else:
        headline_end = total_eff * 0.6
    headline_end = min(headline_end, total_eff)
    add(2, 0.0, headline_end, "Headline", cfg.get("headline"), 250)
    add(2, 0.0, headline_end, "Subheadline", cfg.get("subheadline"), 250)
    # Teks per shot mengikuti jendela efektif shot-nya.
    for i, shot in enumerate(shots):
        start = eff_starts[i]
        end = eff_starts[i + 1] if i + 1 < n else total_eff
        add(1, start, end, "ShotText", shot.get("text"), 180)
    # CTA: shot terakhir (40% akhir bila hanya 1 shot).
    cta_start = eff_starts[-1] if n >= 2 else total_eff * 0.6
    add(3, cta_start, total_eff, "Cta", cfg.get("cta"), 200)
    add(4, 0.0, total_eff, "Disclosure", cfg.get("disclosure"), 0)
    add(4, 0.0, total_eff, "Concept", cfg.get("conceptLabel"), 0)
    return "\n".join(lines) + "\n"


# ------------------------------------------------------------------ SFX ----

def _sfx_event(preset, sample_rate):
    """Satu bunyi preset sebagai daftar sampel float -1..1 (sintesis murni,
    tanpa musik dan tanpa file eksternal)."""
    if preset == "whoosh":
        dur = 0.45
        count = int(dur * sample_rate)
        rng = random.Random(20261228)
        out = []
        low = 0.0
        slower = 0.0
        for i in range(count):
            p = i / max(1, count - 1)
            env = math.sin(math.pi * p) ** 2
            noise = rng.uniform(-1.0, 1.0)
            # Sapuan bandpass kasar: koefisien lowpass naik lalu turun.
            alpha = 0.02 + 0.35 * math.sin(math.pi * p)
            low += alpha * (noise - low)
            slower += 0.01 * (noise - slower)
            out.append((low - slower) * env * 1.6)
        return out
    if preset == "pop":
        dur = 0.18
        count = int(dur * sample_rate)
        out = []
        phase = 0.0
        for i in range(count):
            t = i / sample_rate
            freq = 180.0 + 340.0 * math.exp(-t * 28.0)
            phase += 2.0 * math.pi * freq / sample_rate
            out.append(math.sin(phase) * math.exp(-t * 22.0) * 0.85)
        return out
    if preset == "click":
        dur = 0.07
        count = int(dur * sample_rate)
        rng = random.Random(7)
        out = []
        for i in range(count):
            t = i / sample_rate
            tone = math.sin(2.0 * math.pi * 1800.0 * t)
            out.append((tone * 0.6 + rng.uniform(-0.4, 0.4))
                       * math.exp(-t * 90.0))
        return out
    if preset == "shimmer":
        dur = 0.7
        count = int(dur * sample_rate)
        notes = [(1567.98, 0.0), (2093.0, 0.07), (2637.02, 0.14)]
        out = [0.0] * count
        for freq, delay in notes:
            start = int(delay * sample_rate)
            for i in range(start, count):
                t = (i - start) / sample_rate
                out[i] += math.sin(2.0 * math.pi * freq * t) \
                    * math.exp(-t * 7.0) * 0.32
        return out
    return []


def write_sfx_wav(path, preset, event_times, total_eff):
    """Tulis trek SFX sepanjang video; sunyi penuh bila preset 'none'
    (trek audio tetap ada agar keluaran selalu punya stream audio)."""
    sample_rate = 48000
    count = max(1, int((total_eff + 0.1) * sample_rate))
    mix = [0.0] * count
    if preset != "none":
        event = _sfx_event(preset, sample_rate)
        for when, gain in event_times:
            start = int(max(0.0, when) * sample_rate)
            for i, sample in enumerate(event):
                pos = start + i
                if pos >= count:
                    break
                mix[pos] += sample * gain
    frames = b"".join(
        struct.pack("<h", int(max(-1.0, min(1.0, s)) * 32767))
        for s in mix)
    with wave.open(path, "wb") as fh:
        fh.setnchannels(1)
        fh.setsampwidth(2)
        fh.setframerate(sample_rate)
        fh.writeframes(frames)


# ---------------------------------------------------------------- render ---

def do_render(cfg, work):
    warnings = []
    width = int(cfg["width"])
    height = int(cfg["height"])
    shots = cfg.get("shots") or []
    if not shots or len(shots) > 12:
        raise RuntimeError("Shot iklan harus 1–12 item.")
    durations = []
    for shot in shots:
        dur = float(shot.get("durationSec") or 0)
        if not math.isfinite(dur) or dur < 0.5 or dur > 60.0:
            raise RuntimeError(
                "Durasi tiap shot harus 0,5–60 detik.")
        durations.append(dur)
    total = sum(durations)
    if total > 120.0:
        raise RuntimeError("Total durasi iklan maksimal 120 detik.")
    transition = str(cfg.get("transition") or "fade").strip()
    if transition not in TRANSITIONS:
        raise RuntimeError("Transisi tidak dikenal.")
    sfx = str(cfg.get("sfxPreset") or "none").strip()
    if sfx not in SFX_PRESETS:
        raise RuntimeError("Preset SFX tidak dikenal.")
    trans_dur = float(cfg.get("transitionDurationSec") or 0.5)
    trans_dur = min(1.5, max(0.1, trans_dur))
    if len(shots) == 1 or transition == "none":
        trans_dur = 0.0
    else:
        # xfade butuh durasi transisi lebih pendek dari shot terpendek.
        trans_dur = min(trans_dur, min(durations) * 0.45)
    total_eff = total - trans_dur * (len(shots) - 1)

    visual = os.path.join(work, cfg["visualFile"])
    visual_dur, has_audio = probe(visual)
    if visual_dur <= 0:
        raise RuntimeError("Video visual bersih tidak terbaca.")
    log(f"Visual bersih {visual_dur:.1f} detik untuk iklan "
        f"{total:.1f} detik ({len(shots)} shot).")
    if visual_dur > total * 1.05:
        log("Visual lebih panjang dari total shot; tiap segmen dipotong "
            "sebanding durasi shot-nya.")
    elif visual_dur < total:
        ratio = total / visual_dur
        if ratio <= 2.0:
            warnings.append(
                f"Visual ({visual_dur:.1f} dtk) lebih pendek dari total "
                f"shot ({total:.1f} dtk); visual diperlambat "
                f"{ratio:.2f}x agar pas.")
        else:
            warnings.append(
                f"Visual ({visual_dur:.1f} dtk) jauh lebih pendek dari "
                f"total shot ({total:.1f} dtk); visual diperlambat 2x "
                "lalu frame akhir tiap shot ditahan. Sebaiknya generate "
                "visual yang lebih panjang.")

    # Jendela efektif tiap shot sesudah tumpang tindih transisi: shot i
    # tampil penuh mulai cum_start_i - (i-1)*trans_dur (shot pertama 0).
    cum_starts = []
    acc = 0.0
    for dur in durations:
        cum_starts.append(acc)
        acc += dur
    eff_starts = [
        0.0 if i == 0 else cum_starts[i] - (i - 1) * trans_dur
        for i in range(len(shots))
    ]

    ass_path = os.path.join(work, "tipografi.ass")
    with open(ass_path, "w", encoding="utf-8") as fh:
        fh.write(build_ass(cfg, shots, eff_starts, total_eff,
                           width, height))
    fonts_dir = ensure_fonts(cfg, warnings)
    ass_filter = f"ass={_filter_path(ass_path)}"
    if fonts_dir:
        ass_filter += f":fontsdir={_filter_path(fonts_dir)}"

    # Peristiwa SFX: pembuka, tiap batas shot, dan momen CTA (lebih keras).
    events = [(0.05, 0.8)]
    for i in range(1, len(shots)):
        boundary = eff_starts[i] - trans_dur / 2.0
        events.append((max(0.0, boundary), 0.8))
    cta_at = eff_starts[-1] if len(shots) >= 2 else total_eff * 0.6
    events = [(t, g) for (t, g) in events if abs(t - cta_at) > 0.15]
    events.append((cta_at, 1.0))
    sfx_path = os.path.join(work, "sfx.wav")
    write_sfx_wav(sfx_path, sfx, events, total_eff)
    if sfx != "none":
        log(f"SFX \"{sfx}\" disintesis di {len(events)} titik "
            "(tanpa musik).")

    def build_graph(xfade_name, sweep):
        parts = []
        n = len(shots)
        parts.append(
            "[0:v]split=" + str(n)
            + "".join(f"[vsrc{i}]" for i in range(n)))
        for i, dur in enumerate(durations):
            src_start = visual_dur * cum_starts[i] / total
            if visual_dur >= total:
                src_end = src_start + dur
                stretch = 1.0
            else:
                src_end = visual_dur * (cum_starts[i] + dur) / total
                stretch = total / visual_dur
            factor = min(stretch, 2.0)
            pad = dur - (src_end - src_start) * factor
            chain = (
                f"[vsrc{i}]trim=start={src_start:.3f}:end={src_end:.3f},"
                f"setpts=(PTS-STARTPTS)*{factor:.4f},fps=30")
            if pad > 0.03:
                chain += f",tpad=stop_mode=clone:stop_duration={pad:.3f}"
            chain += (f",trim=duration={dur:.3f},setpts=PTS-STARTPTS,"
                      f"split[va{i}][vb{i}]")
            parts.append(chain)
            parts.append(
                f"[va{i}]scale={width}:{height}:"
                "force_original_aspect_ratio=increase,"
                f"crop={width}:{height},gblur=sigma=40,"
                f"eq=brightness=-0.08[bg{i}]")
            parts.append(
                f"[vb{i}]scale={width}:{height}:"
                f"force_original_aspect_ratio=decrease[fg{i}]")
            parts.append(
                f"[bg{i}][fg{i}]overlay=(W-w)/2:(H-h)/2,setsar=1,"
                f"format=yuv420p[v{i}]")
        if n == 1:
            joined = "v0"
        elif xfade_name is None:
            parts.append(
                "".join(f"[v{i}]" for i in range(n))
                + f"concat=n={n}:v=1:a=0[vjoin]")
            joined = "vjoin"
        else:
            prev = "v0"
            for i in range(1, n):
                offset = cum_starts[i] - i * trans_dur
                dst = f"vx{i}"
                parts.append(
                    f"[{prev}][v{i}]xfade=transition={xfade_name}:"
                    f"duration={trans_dur:.3f}:offset={offset:.3f}[{dst}]")
                prev = dst
            joined = prev
        if sweep and n > 1:
            # Sapuan cahaya di tiap batas shot di atas transisi dasar.
            sweep_dur = max(0.25, trans_dur)
            prev = joined
            for i in range(1, n):
                center = eff_starts[i] - trans_dur / 2.0
                start = max(0.0, center - sweep_dur / 2.0)
                prog = f"min(1,max(0,(t-{start:.3f})/{sweep_dur:.3f}))"
                dst = f"vsweep{i}"
                parts.append(
                    f"[{prev}]drawbox=x='-{width * 0.35:.0f}+"
                    f"{width * 1.7:.0f}*({prog})':y=0:"
                    f"w={int(width * 0.28)}:h={height}:"
                    f"color=white@0.32:t=fill:"
                    f"enable='between(t,{start:.3f},"
                    f"{start + sweep_dur:.3f})'[{dst}]")
                prev = dst
            joined = prev
        parts.append(f"[{joined}]{ass_filter}[vout]")
        # Audio: suara asli visual (bila ada) disesuaikan ke durasi akhir,
        # dicampur SFX, lalu loudnorm. Tanpa musik tambahan. alimiter
        # sesudah loudnorm wajib: loudnorm atas trek sunyi murni (SFX
        # "none" + visual tanpa audio) menghasilkan NaN yang ditolak AAC.
        if has_audio:
            speed = visual_dur / total_eff if total_eff else 1.0
            if 0.5 <= speed <= 2.0:
                tempo = f"atempo={speed:.4f},"
            else:
                tempo = ""
            parts.append(
                f"[0:a]atrim=start=0:end={visual_dur:.3f},"
                f"asetpts=PTS-STARTPTS,{tempo}apad,"
                f"atrim=duration={total_eff:.3f},volume=0.9[aorig]")
            parts.append(
                "[aorig][1:a]amix=inputs=2:duration=first:"
                "dropout_transition=0,aresample=48000,"
                "loudnorm=I=-16:TP=-1.5:LRA=11,alimiter=limit=0.95,aresample=48000[aout]")
        else:
            parts.append(
                f"[1:a]atrim=duration={total_eff:.3f},aresample=48000,"
                "loudnorm=I=-16:TP=-1.5:LRA=11,alimiter=limit=0.95,aresample=48000[aout]")
        return ";".join(parts)

    out_path = os.path.join(work, "final.mp4")

    def attempt(xfade_name, sweep):
        return run([
            "ffmpeg", "-y", "-v", "error",
            "-i", visual,
            "-i", sfx_path,
            "-filter_complex", build_graph(xfade_name, sweep),
            "-map", "[vout]", "-map", "[aout]",
            "-t", f"{total_eff:.3f}",
            "-c:v", "libx264", "-preset", "medium", "-crf", "20",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "160k",
            "-movflags", "+faststart",
            out_path,
        ], timeout=1200, check=False)

    log("Render iklan sinematik berjalan di VPS…")
    if transition == "freeze" and len(shots) > 1:
        warnings.append(
            "Transisi \"freeze\" didekati dengan fade antar-shot "
            "(FFmpeg tidak punya transisi freeze antar-klip).")
    xfade_name = XFADE_MAP.get(transition)
    proc = attempt(xfade_name, transition == "light-sweep")
    if proc.returncode != 0 and xfade_name not in (None, "fade"):
        # FFmpeg VPS lama mungkin tidak mengenal transisi ini (mis. hblur/
        # zoomin); ulangi sekali dengan fade dan beri tahu user.
        warnings.append(
            f"Transisi \"{transition}\" tidak didukung FFmpeg di VPS; "
            "diganti fade antar-shot.")
        proc = attempt("fade", False)
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip()[-600:]
        raise RuntimeError(
            "Render iklan di VPS gagal. Visual bersih mungkin rusak atau "
            f"formatnya tidak didukung. {tail}")
    final_dur, _ = probe(out_path)
    if final_dur <= 0 or not os.path.exists(out_path):
        raise RuntimeError("Hasil render iklan kosong.")
    log(f"Render iklan selesai ({final_dur:.1f} detik).")
    return {
        "finalDurationSec": round(final_dur, 3),
        "warnings": warnings,
        "log": "\n".join(LOG_LINES),
    }


def main():
    if len(sys.argv) != 3 or sys.argv[1] != "render":
        print("CINEMATIC_ERROR Pemakaian: cinematic_script.py render job.json")
        return 2
    job_path = sys.argv[2]
    work = os.path.dirname(os.path.abspath(job_path))
    with open(job_path, "r", encoding="utf-8") as fh:
        cfg = json.load(fh)
    try:
        result = do_render(cfg, work)
    except Exception as exc:  # pesan jujur ke UI, tanpa traceback mentah
        print("CINEMATIC_ERROR " + str(exc), flush=True)
        return 1
    print("CINEMATIC_RESULT " + json.dumps(result), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
