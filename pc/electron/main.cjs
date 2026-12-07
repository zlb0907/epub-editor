/* EPUB 编辑器 · Windows 桌面壳
   纯静态站壳：Electron 内置 http 服务 serve dist/，绕开 file:// 下 ES module 的 CORS 限制。
   与 Android / 飞牛 FPK 共用同一份 Vite 构建产物（dist/），业务逻辑零改动。 */
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const WEB_ROOT = path.join(__dirname, '..', 'web');
const ICON = path.join(__dirname, '..', 'app.ico');
const VERSION = '1.0.1';

// 绿色版数据落在 exe 同目录 data/，拷走整个文件夹即带走书库
app.setPath('userData', path.join(__dirname, '..', '..', '..', 'data'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

let server = null;
let port = 0;

function startServer() {
  return new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => {
      let urlPath;
      try {
        urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      } catch {
        res.writeHead(400).end('Bad Request');
        return;
      }
      if (urlPath === '/') urlPath = '/index.html';
      const file = path.join(WEB_ROOT, urlPath.replace(/^\/+/, ''));
      if (!file.startsWith(WEB_ROOT + path.sep) && file !== WEB_ROOT) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      fs.stat(file, (err, st) => {
        if (err || !st.isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-cache',
        });
        fs.createReadStream(file).pipe(res);
      });
    });
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      port = s.address().port;
      server = s;
      resolve(port);
    });
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'EPUB 编辑器',
    icon: ICON,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
    },
  });
  // 外链一律交系统浏览器，不在应用内跳
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadURL(`http://127.0.0.1:${port}/`);
  return win;
}

app.whenReady().then(async () => {
  try {
    await startServer();
  } catch (e) {
    dialog.showErrorBox('EPUB 编辑器', '本地服务启动失败：' + e.message);
    app.quit();
    return;
  }
  const win = createWindow();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '文件', submenu: [
      { label: '新建窗口', accelerator: 'Ctrl+N', click: () => createWindow() },
      { type: 'separator' },
      { label: '退出', accelerator: 'Alt+F4', role: 'quit' },
    ]},
    { label: '视图', submenu: [
      { label: '重新加载', accelerator: 'Ctrl+R', role: 'reload' },
      { label: '全屏', accelerator: 'F11', role: 'togglefullscreen' },
      { type: 'separator' },
      { label: '开发者工具', accelerator: 'F12', role: 'toggleDevTools' },
    ]},
    { label: '帮助', submenu: [
      { label: 'GitHub', click: () => shell.openExternal('https://github.com/zlb0907/epub-editor') },
      { label: 'Gitee', click: () => shell.openExternal('https://gitee.com/zlbku/epub-editor') },
      { label: '关于', click: () => dialog.showMessageBox(win, {
        type: 'info', title: '关于',
        message: 'EPUB 编辑器 v' + VERSION + '\n本地优先的 EPUB / TXT / Markdown 编辑工具。',
      }) },
    ]},
  ]));
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (server) server.close();
  if (process.platform !== 'darwin') app.quit();
});
