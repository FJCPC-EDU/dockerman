"""生成左右对比图(左=参照截图,右=本地预览),用于逐页核对视觉差异。"""
import sys
from PIL import Image, ImageDraw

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

def load(path):
    im = Image.open(path).convert("RGB")
    # 缩到统一宽度,便于并排
    w = 1000
    h = int(im.height * w / im.width)
    return im.resize((w, h), Image.LANCZOS)

for left_rel, right_rel, name in PAIRS:
    try:
        left = load(f"{BASE}\\{left_rel}")
        right = load(f"{BASE}\\{right_rel}")
    except Exception as e:
        print("skip", name, e)
        continue
    gap, top = 16, 34
    canvas = Image.new("RGB", (left.width * 2 + gap, max(left.height, right.height) + top), "white")
    canvas.paste(left, (0, top))
    canvas.paste(right, (left.width + gap, top))
    d = ImageDraw.Draw(canvas)
    d.text((8, 10), "REFERENCE (target)", fill=(200, 40, 40))
    d.text((left.width + gap + 8, 10), "DOCKERMAN (ours)", fill=(20, 140, 90))
    out = f"{BASE}\\preview\\compare-{name}.png"
    canvas.save(out, optimize=True)
    print("saved", out, canvas.size)