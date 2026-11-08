"""从参考截图与本地截图的固定位置采样颜色,用于校准 CSS 配色。"""
from PIL import Image
import os

BASE = r"C:\Users\Administrator\Desktop\deepseek\dockerman\.tools"
# (名称, 参考图, 本地图, x, y) ——坐标基于 1600x950
POINTS = [
    ("页面背景(内容区空白)", "shots/00-仪表盘.png", "preview/00-概览.png", 1500, 900),
    ("侧边栏背景", "shots/00-仪表盘.png", "preview/00-概览.png", 120, 420),
    ("顶栏背景", "shots/00-仪表盘.png", "preview/00-概览.png", 800, 20),
    ("统计卡背景", "shots/00-仪表盘.png", "preview/00-概览.png", 330, 110),
    ("统计卡边框附近", "shots/00-仪表盘.png", "preview/00-概览.png", 288, 120),
    ("资源卡背景", "shots/06-容器管理.png", "preview/06-容器.png", 400, 300),
    ("表格表头背景", "shots/06-容器管理.png", "preview/06-容器.png", 400, 300),
    ("主按钮(绿)", "shots/06-容器管理.png", "preview/06-容器.png", 1516, 200),
    ("筛选标签背景", "shots/06-容器管理.png", "preview/06-容器.png", 860, 196),
    ("侧边栏选中项", "shots/00-仪表盘.png", "preview/00-概览.png", 120, 120),
    ("正文文字颜色(取样均值)", "shots/00-仪表盘.png", "preview/00-概览.png", 300, 140),
]

def px(path, x, y):
    im = Image.open(path).convert("RGB")
    return im.getpixel((x, y))

print(f"{'采样点':<26}{'参考 RGB':<18}{'本地 RGB':<18}{'ΔRGB'}")
print("-" * 76)
for name, ref, ours, x, y in POINTS:
    rp, op = f"{BASE}\\{ref}", f"{BASE}\\{ours}"
    if not (os.path.exists(rp) and os.path.exists(op)):
        print(f"{name:<26} 文件缺失")
        continue
    a, b = px(rp, x, y), px(op, x, y)
    d = tuple(bb - aa for aa, bb in zip(a, b))
    print(f"{name:<26}{str(a):<18}{str(b):<18}{d}")

# 参考图的整体色板:出现频率最高的 8 种颜色
from collections import Counter
im = Image.open(f"{BASE}\\shots\\06-容器管理.png").convert("RGB")
im = im.resize((400, 238), Image.NEAREST)
cnt = Counter(im.getdata()).most_common(8)
print("\n参考图最常见颜色(量化后):")
for c, n in cnt:
    print(f"  rgb{c}  占比 {n / (400 * 238) * 100:.1f}%")