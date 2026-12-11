"""art-src/raw 렌더를 앱용 이미지로 만든다: 바깥 윤곽에 잉크색 손그림 선을 두르고 축소해 WebP로 저장.
품목은 상태별 12각도를 가로 한 줄 스프라이트로, 수거함은 한 장으로 저장한다.
사용: python3 art-pipeline/post.py
"""
import glob
import json
import os
import re

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "art-src", "raw")
OUT = os.path.join(ROOT, "public", "art")
FRAME = 360
WORK = FRAME * 2
INK = (43, 43, 58)


def outlined(path):
    im = Image.open(path).convert("RGBA").resize((WORK, WORK), Image.LANCZOS)
    a = im.getchannel("A")
    solid = a.point(lambda v: 255 if v > 14 else 0)
    # 바깥 배경만 칠해 안쪽 구멍(투명 병 속)에는 선이 생기지 않게 한다.
    outside = ImageChops.invert(solid).convert("L")
    pad = Image.new("L", (WORK + 2, WORK + 2), 255)
    pad.paste(outside, (1, 1))
    ImageDraw.floodfill(pad, (0, 0), 128)
    exterior = pad.crop((1, 1, WORK + 1, WORK + 1)).point(lambda v: 255 if v == 128 else 0)
    body = ImageChops.invert(exterior)
    grown = body.filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.GaussianBlur(0.8))
    ring = ImageChops.subtract(grown, body.filter(ImageFilter.GaussianBlur(0.6)))
    line = Image.new("RGBA", (WORK, WORK), INK + (0,))
    line.putalpha(ring.point(lambda v: int(v * 0.92)))
    fill = Image.new("RGBA", (WORK, WORK), (255, 253, 247, 0))
    fill.putalpha(body.point(lambda v: int(v * 0.3)))
    out = Image.alpha_composite(line, fill)
    out = Image.alpha_composite(out, im)
    return out.resize((FRAME, FRAME), Image.LANCZOS)


def main():
    os.makedirs(os.path.join(OUT, "items"), exist_ok=True)
    os.makedirs(os.path.join(OUT, "bins"), exist_ok=True)
    groups = {}
    for f in sorted(glob.glob(os.path.join(RAW, "*-s*-*.png"))):
        m = re.match(r"(\w+)-s(\d+)-(\d+)\.png$", os.path.basename(f))
        if m:
            groups.setdefault((m.group(1), int(m.group(2))), []).append(f)
    manifest = {"frame": FRAME, "items": {}, "bins": []}
    for (key, state), files in sorted(groups.items()):
        strip = Image.new("RGBA", (FRAME * len(files), FRAME), (0, 0, 0, 0))
        for i, f in enumerate(files):
            strip.paste(outlined(f), (i * FRAME, 0))
        strip.save(os.path.join(OUT, "items", f"{key}-s{state}.webp"), "WEBP", quality=86, method=6)
        info = manifest["items"].setdefault(key, {"states": 0, "frames": len(files)})
        info["states"] = max(info["states"], state + 1)
    for f in sorted(glob.glob(os.path.join(RAW, "bin-*.png"))):
        cat = os.path.basename(f)[4:-4]
        outlined(f).save(os.path.join(OUT, "bins", f"{cat}.webp"), "WEBP", quality=88, method=6)
        manifest["bins"].append(cat)
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8") as fp:
        json.dump(manifest, fp, ensure_ascii=False, indent=1)
    print(json.dumps(manifest, ensure_ascii=False))


if __name__ == "__main__":
    main()
