# 从 FPK 的 ICON_256.PNG 生成多尺寸 Windows ICO + 窗口 PNG。
# 依赖 Pillow（本机已装 13.0.0）。
import os
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SRC = os.path.join(ROOT, 'fpk', 'wenzigongfang', 'ICON_256.PNG')
OUT = os.path.join(os.path.dirname(HERE), 'assets')
os.makedirs(OUT, exist_ok=True)

im = Image.open(SRC).convert('RGBA')
ico = os.path.join(OUT, 'app.ico')
png = os.path.join(OUT, 'app.png')
im.save(ico, format='ICO',
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
im.save(png, format='PNG')
print('ICO ->', ico)
print('PNG ->', png)
