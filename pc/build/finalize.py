# 最终改名：ASCII 临时目录 -> 中文名，并恢复用户数据。
# Python 处理中文路径稳定，绕开 Node fs.cpSync 的 Windows 段错误。
import os
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
PC = os.path.dirname(HERE)
DIST = os.path.join(PC, 'dist')
SRC = os.path.join(DIST, 'EpubEditor')
DST = os.path.join(DIST, 'EPUB编辑器')
HOLD = os.path.join(DIST, '_data_hold')

if not os.path.isdir(SRC):
    raise SystemExit('找不到构建产物：' + SRC)

if os.path.exists(DST):
    shutil.rmtree(DST)
os.rename(SRC, DST)

if os.path.isdir(HOLD):
    os.rename(HOLD, os.path.join(DST, 'data'))
    print('已恢复用户数据 ->', os.path.join(DST, 'data'))

for old, new in [('electron.exe', 'EPUB编辑器.exe'), ('README.txt', '使用说明.txt')]:
    a, b = os.path.join(DST, old), os.path.join(DST, new)
    if os.path.exists(a):
        os.rename(a, b)

required = [
    'EPUB编辑器.exe',
    os.path.join('resources', 'app', 'package.json'),
    os.path.join('resources', 'app', 'electron', 'main.cjs'),
    os.path.join('resources', 'app', 'web', 'index.html'),
    os.path.join('resources', 'app', 'web', 'assets'),
    os.path.join('resources', 'app', 'app.ico'),
]
missing = [r for r in required if not os.path.exists(os.path.join(DST, r))]
if missing:
    raise SystemExit('产物缺文件：' + ', '.join(missing))

total = 0
for base, dirs, fs_ in os.walk(DST):
    for f in fs_:
        total += os.path.getsize(os.path.join(base, f))
print('构建完成：' + DST)
print('总大小：%.1f MB' % (total / 1048576))
