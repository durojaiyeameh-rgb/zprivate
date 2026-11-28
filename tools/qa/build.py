#!/usr/bin/env python3
"""
Builds the synthetic QA dataset for ZEITGEIST PRIVATE from tools/qa/profiles.py.

  python3 tools/qa/build.py            # writes php/qa/dataset.json, php/qa/images/*.webp, docs/qa/qa-directory.csv

* Unique numbers are drawn once from the OS CSPRNG (1..1,000,000,000, never sequential, 1 is reserved for the real owner) and then
  FROZEN in dataset.json, so every re-run and every environment gets the same numbers (idempotent seeding).
* Images are generated abstract art with initials: unique palette + composition per profile. They are NOT photographs and depict
  nobody. Replace them with licensed synthetic portraits later through the same media pipeline (see docs/QA_ACCOUNTS.md).
"""
import csv, hashlib, json, math, os, random, re, secrets, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).parent))
from profiles import RAW  # noqa: E402

OUT = ROOT / "php" / "qa"
IMG = OUT / "images"
TOTAL, FEMALE, MALE, CREATORS = 105, 80, 25, 75
MIN_N, MAX_N = 2, 1_000_000_000   # 1 is reserved for the owner's real account
DOMAIN_FALLBACK = "https://private.zeitgeist.ng"

ZONES = {
    "South West": ["Lagos", "Ogun", "Oyo", "Osun", "Ondo", "Ekiti"],
    "North Central": ["FCT", "Kwara", "Kogi", "Niger", "Plateau", "Benue", "Nasarawa"],
    "South East": ["Enugu", "Anambra", "Imo", "Abia", "Ebonyi"],
    "South South": ["Rivers", "Delta", "Edo", "Akwa Ibom", "Cross River", "Bayelsa"],
    "North West": ["Kano", "Kaduna", "Katsina", "Sokoto", "Zamfara", "Kebbi", "Jigawa"],
    "North East": ["Borno", "Adamawa", "Bauchi", "Gombe", "Yobe", "Taraba"],
}
STATE_ZONE = {s: z for z, ss in ZONES.items() for s in ss}
RESERVED = {"admin","administrator","root","support","help","staff","moderator","mod","official","security","trust","safety","zeitgeist",
            "zeitgeistprivate","private","api","www","app","login","logout","register","signup","signin","settings","studio","studios",
            "creator","creators","explore","discover","search","about","terms","privacy","legal","policy","content","billing","payments",
            "payouts","finance","press","media","abuse","report","null","undefined","me","new"}
CONTACT = re.compile(r"[^\s@]+@[^\s@]+\.[a-z]{2,}|(?:\+?234|0)[789][01]\d[\s-]?\d{3}[\s-]?\d{4}", re.I)

PALETTES = [  # (dark, mid, light, accent) rich, warm and cool; contrast checked for the monogram
    ("#1b1f3b", "#424874", "#a6b1e1", "#f4b942"), ("#2b1d0e", "#8a4b08", "#e8b07a", "#fff1d6"), ("#0f3d3e", "#1c7c7d", "#9fd8cb", "#ffd166"),
    ("#3a0ca3", "#7209b7", "#f72585", "#ffe5ec"), ("#1d3557", "#457b9d", "#a8dadc", "#f1faee"), ("#2d1e2f", "#6d466b", "#e0b1cb", "#fff3b0"),
    ("#03071e", "#6a040f", "#dc2f02", "#ffba08"), ("#14213d", "#fca311", "#e5e5e5", "#ffffff"), ("#10451d", "#2d6a4f", "#b7e4c7", "#ffe8a3"),
    ("#2f1b41", "#c92c6d", "#f9a8c9", "#fff8e7"), ("#1a1a1a", "#4a4e69", "#c9ada7", "#f2e9e4"), ("#13293d", "#006494", "#6ec1e4", "#fdf0d5"),
    ("#3c1518", "#8c2f39", "#e5989b", "#fff1e6"), ("#22223b", "#9a8c98", "#f2e9e4", "#e9c46a"), ("#2a1a05", "#bc6c25", "#fefae0", "#283618"),
    ("#0b132b", "#3a506b", "#5bc0be", "#f7b538"),
]


def h(seed: str) -> random.Random:
    return random.Random(int(hashlib.sha256(seed.encode()).hexdigest()[:16], 16))


def rgb(c: str):
    c = c.lstrip("#")
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(w, hgt, c1, c2, angle):
    img = Image.new("RGB", (w, hgt))
    px = img.load()
    ca, sa = math.cos(angle), math.sin(angle)
    span = abs(w * ca) + abs(hgt * sa)
    for y in range(hgt):
        for x in range(w):
            t = ((x - w / 2) * ca + (y - hgt / 2) * sa) / span + 0.5
            px[x, y] = lerp(c1, c2, min(1, max(0, t)))
    return img


def art(seed: str, w: int, hgt: int, style_override=None):
    r = h(seed)
    pal = [rgb(c) for c in PALETTES[r.randrange(len(PALETTES))]]
    dark, mid, light, accent = pal
    img = gradient(w, hgt, dark, mid, r.uniform(0, math.pi))
    d = ImageDraw.Draw(img, "RGBA")
    style = style_override if style_override is not None else r.randrange(8)
    m = max(w, hgt)
    if style == 0:    # concentric rings
        cx, cy = r.randint(w // 4, 3 * w // 4), r.randint(hgt // 4, 3 * hgt // 4)
        for i in range(r.randint(6, 11), 0, -1):
            rad = i * m // 9
            d.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], outline=light + (90,), width=max(2, m // 90))
    elif style == 1:  # diagonal bands
        step = r.randint(m // 12, m // 6)
        for k in range(-m, 2 * m, step):
            d.polygon([(k, 0), (k + step // 2, 0), (k + step // 2 - hgt, hgt), (k - hgt, hgt)], fill=light + (r.randint(25, 70),))
    elif style == 2:  # overlapping circles
        for _ in range(r.randint(5, 9)):
            rad = r.randint(m // 8, m // 3)
            x, y = r.randint(0, w), r.randint(0, hgt)
            d.ellipse([x - rad, y - rad, x + rad, y + rad], fill=(r.choice([light, accent, mid]) + (r.randint(40, 95),)))
    elif style == 3:  # waves
        for j in range(r.randint(5, 9)):
            amp, per, ph = r.randint(m // 30, m // 10), r.randint(m // 5, m // 2), r.uniform(0, 6.28)
            y0 = hgt * (j + 1) / 10 + r.randint(-10, 10)
            pts = [(x, y0 + amp * math.sin(x / per * 6.28 + ph)) for x in range(0, w + 8, 8)]
            d.line(pts, fill=light + (110,), width=max(2, m // 70))
    elif style == 4:  # grid of tiles
        n = r.randint(4, 7)
        cw, ch = w / n, hgt / n
        for i in range(n):
            for j in range(n):
                if r.random() < 0.55:
                    d.rectangle([i * cw + 4, j * ch + 4, (i + 1) * cw - 4, (j + 1) * ch - 4], fill=r.choice([light, accent, mid]) + (r.randint(30, 85),))
    elif style == 5:  # sunburst
        cx, cy = r.randint(w // 3, 2 * w // 3), r.randint(hgt // 2, hgt)
        n = r.randint(12, 24)
        for k in range(n):
            a0, a1 = 2 * math.pi * k / n, 2 * math.pi * (k + 0.5) / n
            d.polygon([(cx, cy), (cx + 2 * m * math.cos(a0), cy + 2 * m * math.sin(a0)), (cx + 2 * m * math.cos(a1), cy + 2 * m * math.sin(a1))], fill=light + (38,))
    elif style == 6:  # arches
        for k in range(r.randint(3, 6)):
            rad = r.randint(m // 8, m // 3)
            x = int((k + 0.5) * w / 5 + r.randint(-20, 20))
            d.pieslice([x - rad, hgt - rad, x + rad, hgt + rad], 180, 360, fill=r.choice([light, accent]) + (r.randint(50, 100),))
    else:             # scattered dots
        for _ in range(r.randint(60, 140)):
            rad = r.randint(m // 70, m // 22)
            x, y = r.randint(0, w), r.randint(0, hgt)
            d.ellipse([x - rad, y - rad, x + rad, y + rad], fill=r.choice([light, accent]) + (r.randint(60, 170),))
    img = img.filter(ImageFilter.GaussianBlur(radius=max(0.6, m / 800)))
    return img, accent, light


def initials(first: str, last: str) -> str:
    return (first[0] + last[0]).upper()


def avatar(qa_id: str, first: str, last: str) -> Image.Image:
    size = 480
    img, accent, light = art(qa_id + ":avatar", size, size)
    d = ImageDraw.Draw(img, "RGBA")
    # frame circle + monogram
    pad = 96
    d.ellipse([pad, pad, size - pad, size - pad], fill=(0, 0, 0, 120), outline=accent + (255,), width=6)
    font = ImageFont.load_default(size=128)
    txt = initials(first, last)
    bbox = d.textbbox((0, 0), txt, font=font)
    d.text(((size - (bbox[2] - bbox[0])) / 2 - bbox[0], (size - (bbox[3] - bbox[1])) / 2 - bbox[1]), txt, font=font, fill=(255, 255, 255, 235))
    return img


def banner(qa_id: str) -> Image.Image:
    img, _, _ = art(qa_id + ":banner", 1200, 400)
    return img


def main():
    assert len(RAW) == TOTAL, len(RAW)
    f = sum(1 for r in RAW if r[0] == "F"); m = sum(1 for r in RAW if r[0] == "M")
    assert (f, m) == (FEMALE, MALE), (f, m)
    assert sum(1 for r in RAW if r[7] == "C") == CREATORS

    existing = {}
    ds_path = OUT / "dataset.json"
    if ds_path.exists():
        existing = {p["username"]: p for p in json.loads(ds_path.read_text("utf8"))["profiles"]}

    sysr = secrets.SystemRandom()
    # (re)assign: frozen numbers are kept, new profiles take unused random ones
    pool = [n for n in sysr.sample(range(10_000, MAX_N + 1), 400) if n not in {p["number"] for p in existing.values()}]
    pi = 0

    profiles, seen_user, seen_num = [], set(), set()
    for i, (g, first, last, user, display, state, city, typ, age, tags, bio) in enumerate(RAW, start=1):
        qa = f"ZP-QA-{i:04d}"
        assert re.fullmatch(r"[a-z0-9_]{3,30}", user) and not user.startswith("_") and not user.endswith("_"), user
        assert user.replace("_", "") not in RESERVED and user not in RESERVED, user
        assert user not in seen_user, user
        assert state in STATE_ZONE, state
        assert not CONTACT.search(bio) and not CONTACT.search(display), user
        assert 2 <= len(display) <= 60 and len(bio) <= 2000 and 1 <= len(tags) <= 8
        assert age in ("18-24", "25-34", "35-44", "45-54")
        seen_user.add(user)
        num = existing.get(user, {}).get("number")
        if num is None:
            num = pool[pi]; pi += 1
        assert MIN_N <= num <= MAX_N and num not in seen_num
        seen_num.add(num)
        creator = typ == "C"
        profiles.append({
            "qaId": qa, "number": num, "email": f"qa-user-{i:04d}@example.com", "gender": "FEMALE" if g == "F" else "MALE",
            "firstName": first, "lastName": last, "displayName": display, "username": user, "slug": user.replace("_", "-"),
            "permalink": f"/u/{user}", "numericPermalink": f"/u/{num}", "state": state, "city": city, "zone": STATE_ZONE[state], "country": "NG",
            "accountType": "CREATOR" if creator else "SUBSCRIBER", "ageBand": age, "tags": tags, "bio": bio,
            "avatar": f"images/{qa}-avatar.webp", "banner": f"images/{qa}-banner.webp" if creator else None,
        })
    # no sequential or near-sequential numbers
    s = sorted(seen_num)
    assert all(b - a > 1 for a, b in zip(s, s[1:])), "sequential numbers"
    assert len(seen_num) == TOTAL

    IMG.mkdir(parents=True, exist_ok=True)
    for p in profiles:
        avatar(p["qaId"], p["firstName"], p["lastName"]).save(OUT / p["avatar"], "WEBP", quality=78, method=6)
        if p["banner"]:
            banner(p["qaId"]).save(OUT / p["banner"], "WEBP", quality=72, method=6)
        p["avatarSha256"] = hashlib.sha256((OUT / p["avatar"]).read_bytes()).hexdigest()
        if p["banner"]:
            p["bannerSha256"] = hashlib.sha256((OUT / p["banner"]).read_bytes()).hexdigest()

    ds = {
        "version": 1, "environment": "SYNTHETIC_QA",
        "note": "Entirely fictional people. Images are generated abstract art, not photographs. Numbers frozen at build time.",
        "counts": {"total": TOTAL, "female": FEMALE, "male": MALE, "creators": CREATORS, "subscribers": TOTAL - CREATORS},
        "profiles": profiles,
    }
    ds_path.write_text(json.dumps(ds, ensure_ascii=False, indent=1), "utf8")

    docs = ROOT / "docs" / "qa"
    docs.mkdir(parents=True, exist_ok=True)
    with open(docs / "qa-directory.csv", "w", newline="", encoding="utf8") as fh:
        w = csv.writer(fh)
        w.writerow(["QA ID", "Gender", "Fictional Name", "Username", "Nigerian Location", "Zone", "Unique Number", "Profile Path", "Numeric Path", "Type", "Test Email", "Avatar", "Banner"])
        for p in profiles:
            w.writerow([p["qaId"], p["gender"], f'{p["firstName"]} {p["lastName"]}', p["username"], f'{p["city"]}, {p["state"]}', p["zone"], p["number"],
                        p["permalink"], p["numericPermalink"], p["accountType"], p["email"], p["avatar"], p["banner"] or ""])
    print(f"built {len(profiles)} profiles, {len(list(IMG.glob('*.webp')))} images, {sum(f.stat().st_size for f in IMG.glob('*.webp'))/1e6:.1f} MB")


if __name__ == "__main__":
    main()
