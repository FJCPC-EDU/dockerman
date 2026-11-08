"""不依赖视觉模型的截图差异分析:按区块比较参考图与实现图的平均颜色/亮度差异。

输出每个页面的整体差异、差异最大的区块,以及疑似"空白/布局异常"的检测结果。
"""
from PIL import Image, ImageChops, ImageStat
import os

BASE = r"C:\Users\Administrator\Desktop\deepseek\dockerman\.tools"
PAIRS = [
    ("shots/00-仪表盘.png", "preview/00-概览.png", "dashboard"),
    ("shots/06-容器管理.png", "preview/06-容器.png", "containers"),
    ("shots/07-镜像管理.png", "preview/07-镜像.png", "images"),
    ("shots/05-Compose 项目.png", "preview/05-Compose.png", "compose"),
    ("shots/09-网络管理.png", "preview/09-网络.png", "networks"),
    ("shots/10-端口管理.png", "preview/10-端口.png", "ports"),
    ("shots/11-空间清理.png", "preview/11-空间清理.png", "cleanup"),
    ("shots/02-应用商店.png", "preview/02-应用商店.png", "appstore"),
    ("shots/01-应用导航.png", "preview/01-应用导航.png", "navigation"),
    ("shots/03-教程中心.png", "preview/03-教程.png", "tutorials"),
    ("shots/04-定时任务.png", "preview/04-定时任务.png", "scheduled"),
    ("shots/08-数据卷管理.png", "preview/08-存储卷.png", "volumes"),
]

W, H = 800, 475          # 统一尺寸便于比较
ROWS, COLS = 6, 8        # 区块网格


def load(path):
    return Image.open(path).convert("RGB").resize((W, H), Image.LANCZOS)


def block_mean(im, r, c):
    bw, bh = W // COLS, H // ROWS
    box = (c * bw, r * bh, min((c + 1) * bw, W), min((r + 1) * bh, H))
    st = ImageStat.Stat(im.crop(box))
    return st.mean


def brightness(im):
    return sum(ImageStat.Stat(im.convert("L")).mean) / 1.0


print(f"{'页面':<12}{'整体差':>8}{'亮度差':>8}  差异最大区块(行,列)  ΔRGB")
print("-" * 78)
for left_rel, right_rel, name in PAIRS:
    lp, rp = f"{BASE}\\{left_rel}", f"{BASE}\\{right_rel}"
    if not (os.path.exists(lp) and os.path.exists(rp)):
        print(f"{name:<12}  缺失文件")
        continue
    a, b = load(lp), load(rp)
    diff = ImageChops.difference(a, b)
    overall = sum(ImageStat.Stat(diff).mean) / 3

    worst, worst_d = None, -1
    for r in range(ROWS):
        for c in range(COLS):
            ma, mb = block_mean(a, r, c), block_mean(b, r, c)
            d = sum(abs(x - y) for x, y in zip(ma, mb)) / 3
            if d > worst_d:
                worst_d, worst = d, (r, c)

    print(f"{name:<12}{overall:8.1f}{brightness(b) - brightness(a):8.1f}  {str(worst):>16}  {worst_d:5.1f}")

print("\n说明:整体差是两图逐像素平均差(0-255)。>18 通常意味着布局量级不同;")
print("      亮度差为负表示我们的页面更暗。差异最大区块提示优先复核的屏幕区域。")

# 额外检查:我们页面是否存在大片纯色空白(常见于分栏高度/居中错位)
print("\n排版异常检查(大片近纯色区域):")
for _, right_rel, name in PAIRS:
    rp = f"{BASE}\\{right_rel}"
    if not os.path.exists(rp):
        continue
    im = load(rp)
    flat = 0
    total = 0
    for r in range(ROWS):
        for c in range(COLS):
            bw, bh = W // COLS, H // ROWS
            box = (c * bw, r * bh, (c + 1) * bw, (r + 1) * bh)
            crop = im.crop(box)
            st = ImageStat.Stat(crop)
            if max(st.stddev) < 3.0:      # 三通道几乎无变化 = 纯色
                flat += 1
            total += 1
    print(f"  {name:<12} 纯色区块 {flat}/{total}" + ("  ← 可能有空白区域" if flat > total * 0.5 else ""))