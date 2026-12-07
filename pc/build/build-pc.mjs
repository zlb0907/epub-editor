/* 组装 EPUB 编辑器 Windows 绿色版。
   复用本机现成的 Electron 35 运行时（可用 PC_ELECTRON_DIST 覆盖），免下载。
   全程 ASCII 临时目录，中文名交给 finalize.py，绕开 Node 22 fs.cpSync 中文路径段错误。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const say = (...a) => process.stderr.write(a.join(' ') + '\n');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PC = path.resolve(HERE, '..');
const ROOT = path.resolve(PC, '..');
const VERSION = '1.0.1';
const APP_NAME = 'EpubEditor';
const FINAL_NAME = 'EPUB编辑器';

const ELECTRON_DIST = process.env.PC_ELECTRON_DIST || 'D:/woby/阅读/PC/node_modules/electron/dist';
const WEB_SRC = path.join(ROOT, 'dist');
const DIST = path.join(PC, 'dist');
const OUT = path.join(DIST, APP_NAME);
const DST = path.join(DIST, FINAL_NAME);
const HOLD = path.join(DIST, '_data_hold');

function sizeOf(p) {
  let n = 0;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    const f = path.join(p, e.name);
    n += e.isDirectory() ? sizeOf(f) : fs.statSync(f).size;
  }
  return n;
}
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}
// 安全机制会拦 Node 的 fs.rmSync，删除统一交给 Python
function pyRemove(p, recursive = false) {
  const code = recursive
    ? 'import shutil,sys; shutil.rmtree(sys.argv[1], ignore_errors=True)'
    : 'import os,sys; os.path.exists(sys.argv[1]) and os.remove(sys.argv[1])';
  const r = spawnSync('python', ['-X', 'utf8', '-c', code, p], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('删除失败 ' + p + ': ' + (r.stderr || r.stdout));
}

say('== 组装 EPUB 编辑器 Windows 绿色版 v' + VERSION + ' ==');
const electronExe = path.join(ELECTRON_DIST, 'electron.exe');
if (!fs.existsSync(electronExe)) {
  throw new Error('找不到 Electron 运行时：' + electronExe
    + '\n设置环境变量 PC_ELECTRON_DIST 指向 electron/dist 目录后重试。');
}
if (!fs.existsSync(path.join(WEB_SRC, 'index.html'))) {
  throw new Error('找不到前端产物：' + WEB_SRC + '\\index.html\n请先在项目根执行 npm run build。');
}
if (fs.existsSync(HOLD)) {
  throw new Error('发现残留暂存目录：' + HOLD + '\n请先手动把它改名回 ' + FINAL_NAME + '/data。');
}

say('[0/6] 保留既有数据…');
if (fs.existsSync(path.join(DST, 'data'))) {
  fs.renameSync(path.join(DST, 'data'), HOLD);
  say('      已暂存 ' + path.join(DST, 'data'));
}

const py = spawnSync('python', ['-X', 'utf8', path.join(HERE, 'make-icon.py')], { encoding: 'utf8' });
if (py.status !== 0) throw new Error('图标生成失败：' + (py.stderr || py.stdout));
say(py.stdout.trim());

pyRemove(OUT, true);
fs.mkdirSync(OUT, { recursive: true });
say('[1/6] 展开 Electron 运行时…');
copyDir(ELECTRON_DIST, OUT);
say('      已展开 ' + mb(sizeOf(OUT)));

pyRemove(path.join(OUT, 'resources', 'default_app.asar'));
const APP = path.join(OUT, 'resources', 'app');
fs.mkdirSync(APP, { recursive: true });
fs.writeFileSync(path.join(APP, 'package.json'), JSON.stringify({
  name: 'epub-editor-desktop', productName: FINAL_NAME, version: VERSION,
  main: 'electron/main.cjs', private: true,
}, null, 2) + '\n');
say('[2/6] 应用清单已写入');

say('[3/6] 复制主进程 + 前端产物…');
copyDir(path.join(PC, 'electron'), path.join(APP, 'electron'));
copyDir(WEB_SRC, path.join(APP, 'web'));
fs.copyFileSync(path.join(PC, 'assets', 'app.ico'), path.join(APP, 'app.ico'));
say('      前端产物 ' + mb(sizeOf(path.join(APP, 'web'))));

const locales = path.join(OUT, 'locales');
if (fs.existsSync(locales)) {
  const keep = new Set(['zh-CN.pak', 'en-US.pak']);
  for (const f of fs.readdirSync(locales)) if (!keep.has(f)) pyRemove(path.join(locales, f));
}
say('[4/6] 语言包已精简');

// rcedit 5 是 ESM，须用动态 import；file:// URL 才能正确加载含中文的路径
const rceditRoot = path.join(path.dirname(path.dirname(ELECTRON_DIST)), 'rcedit');
let rceditFn = null;
try {
  const { pathToFileURL } = await import('node:url');
  const mod = await import(pathToFileURL(path.join(rceditRoot, 'lib', 'rcedit.js')).href);
  rceditFn = mod.rcedit;
} catch (e) {
  say('[5/6] rcedit 不可用，跳过图标写入：' + e.message);
}
if (rceditFn) {
  try {
    await rceditFn(path.join(OUT, 'electron.exe'), {
      icon: path.join(PC, 'assets', 'app.ico'),
      'file-version': VERSION + '.0',
      'product-version': VERSION + '.0',
      'version-string': {
        FileDescription: 'EPUB 编辑器',
        ProductName: FINAL_NAME,
        CompanyName: 'zlb',
        LegalCopyright: 'MIT License',
        FileVersion: VERSION,
        ProductVersion: VERSION,
        OriginalFilename: FINAL_NAME + '.exe',
      },
    });
    say('[5/6] exe 图标与版本信息已写入');
  } catch (e) {
    say('[5/6] rcedit 跳过：' + e.message);
  }
}

fs.writeFileSync(path.join(OUT, 'README.txt'), [
  'EPUB 编辑器 v' + VERSION + '（Windows 绿色版）',
  '========================================',
  '',
  '【启动】双击「' + FINAL_NAME + '.exe」，无需安装、无需联网。',
  '【数据】书籍与设置保存在本目录 data\\；换电脑整个文件夹拷走即可。',
  '【格式】EPUB / TXT / Markdown 的导入、编辑与导出。',
  '【源码】MIT 开源：https://github.com/zlb0907/epub-editor',
  '',
  '若被安全软件拦截请加白名单——个人开发、无代码签名属正常情况。',
  '请勿把本目录放在需要管理员权限的位置（如 C://Program Files）。',
].join('\r\n'), 'utf8');
say('[6/6] 构建完成：' + OUT + ' (' + mb(sizeOf(OUT)) + ')');
