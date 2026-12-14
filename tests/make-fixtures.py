"""Create test photos (with a known date and GPS) for tests/regress.js.
Usage: python3 tests/make-fixtures.py <output-dir>   (needs Pillow; pillow-heif optional for the HEIC case)"""
import sys, os
from PIL import Image, ImageDraw
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
im = Image.new("RGB", (3000, 2000), (120, 160, 80)); ImageDraw.Draw(im).ellipse([2000, 200, 2400, 600], fill=(250, 210, 110))
ex = Image.Exif(); ex[0x0110] = "TEST"
ex[0x8769] = {0x9003: "2026:11:15 08:42:10"}                                   # date taken
ex[0x8825] = {1: "N", 2: (25.0, 48.0, 36.0), 3: "E", 4: (85.0, 30.0, 18.0)}   # 25.81, 85.505
im.save(f"{out}/gps_photo.jpg", exif=ex.tobytes(), quality=85)
Image.new("RGB", (800, 600), (90, 140, 70)).save(f"{out}/plain.jpg")
try:
    import pillow_heif
    pillow_heif.register_heif_opener()
    im.save(f"{out}/gps_photo.heic", exif=ex.tobytes(), quality=70)
except ImportError:
    print("pillow-heif not installed: skipping the HEIC fixture")
print("fixtures in", out)
