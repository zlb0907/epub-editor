// E2E：PC 快捷键 + 拖拽导入 + 另存纯文本（CDP 驱动真实 UI）
import { spawn } from 'node:child_process'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4216, PORT = 9251
const URL = `http://localhost:${SITE_PORT}/`

const site = spawn(NODE, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitSite() {
  for (let i = 0; i < 40; i++) {
    try {
      const ok = await new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false)))
      if (ok) return
    } catch {}
    await sleep(250)
  }
}
function get(p) {
  return new Promise((res, rej) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res(JSON.parse(d)))
  }).on('error', rej))
}
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${PORT}`,
  '--user-data-dir=C:/Users/zlb/AppData/Local/Temp/wzgf-cdp-v120', '--window-size=1100,820', 'about:blank'], { stdio: 'ignore' })
let ws, id = 0, pending = new Map()
function send(method, params = {}) {
  return new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })) })
}
let pass = 0, fail = 0
const check = (name, cond, detail = '') => { if (cond) { pass++; console.log('PASS:', name) } else { fail++; console.log('FAIL:', name, detail) } }

async function main() {
  await waitSite()
  let tabs
  for (let i = 0; i < 40; i++) { try { tabs = await get('/json'); if (tabs.length) break } catch {}; await sleep(250) }
  const page = tabs.find((t) => t.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result) }
  }
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable')
  await send('Page.navigate', { url: URL }); await sleep(1500)
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  const clearDB = async () => { await evalJs(`new Promise(res=>{const r=indexedDB.deleteDatabase('wenzigongfang');r.onsuccess=r.onerror=r.onblocked=()=>res(1)})`); await sleep(250) }
  await clearDB()
  await send('Page.navigate', { url: URL }); await sleep(1500)

  // 拦截下载
  await evalJs(`(() => {
    window.__exports = [];
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = function(b) { window.__pendingBlob = b; return origCreate.call(URL, b); };
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function() {
      if (this.download) { window.__exports.push({ name: this.download, blob: window.__pendingBlob }); return; }
      return origClick.call(this);
    };
  })()`)

  // 真实键盘事件（CDP Input）
  const key = async (k, code, vk, modifiers = 2) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers })
  }
  // 备用：JS 分发（用于断言 defaultPrevented）
  const jsKey = (k, opts = {}) => evalJs(`(() => {
    const e = new KeyboardEvent('keydown', Object.assign({ key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }, ${JSON.stringify(opts)}));
    document.dispatchEvent(e); return e.defaultPrevented;
  })()`)

  // ---- 1. Ctrl+S 保存 ----
  await evalJs('document.querySelector("#btn-new").click()'); await sleep(400)
  await evalJs(`(() => { const v=document.querySelector('.cm-content'); v.focus(); document.execCommand('insertText',false,'快捷键保存测试正文内容，这是一段足够长的中文文本用于避免被判为乱码。'); })()`)
  await sleep(300)
  const dirty = await evalJs(`document.querySelector('#save-state').textContent`)
  check('输入后进入编辑中状态', dirty.includes('编辑中'), dirty)
  await key('s', 'KeyS', 83)
  await sleep(600)
  const saved = await evalJs(`document.querySelector('#save-state').textContent`)
  check('Ctrl+S 触发保存（真实键盘）', saved.includes('已保存'), saved)
  check('Ctrl+S 被 preventDefault', await jsKey('s', { ctrlKey: true }))

  // ---- 2. Ctrl+E 打开导出预览 ----
  await key('e', 'KeyE', 69)
  await sleep(600)
  const previewOpen = await evalJs(`document.querySelector('#preview-sheet').classList.contains('open')`)
  check('Ctrl+E 打开导出预览', previewOpen)
  if (previewOpen) { await evalJs('document.querySelector("#btn-close-preview").click()'); await sleep(300) }

  // ---- 3. Ctrl+N 新建 ----
  await key('n', 'KeyN', 78)
  await sleep(500)
  const emptyEditor = await evalJs(`document.querySelector('.cm-content').textContent.trim().length`)
  check('Ctrl+N 新建空白文档', emptyEditor === 0, String(emptyEditor))

  // ---- 4. 拖拽导入 ----
  const dragText = '拖拽导入测试内容。海边的小渔村在清晨醒来，渔船随着潮水缓缓靠岸，家家户户开始了一天的忙碌。'.repeat(3)
  await evalJs(`(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(dragText)}], '拖拽测试.txt', { type: 'text/plain' }));
    const e = new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true });
    document.dispatchEvent(e);
    window.__dragEnterPrevented = e.defaultPrevented;
  })()`)
  const dragActive = await evalJs(`document.body.classList.contains('file-drag')`)
  check('拖入文件显示提示层', dragActive)
  const dropResult = await evalJs(`(async () => {
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(dragText)}], '拖拽测试.txt', { type: 'text/plain' }));
    const e = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
    document.dispatchEvent(e);
    await new Promise(r => setTimeout(r, 900));
    return { prevented: e.defaultPrevented, hint: document.body.classList.contains('file-drag'), title: document.querySelector('#doc-title').value, body: document.querySelector('.cm-content').textContent };
  })()`)
  check('drop 被 preventDefault（不会 file:// 导航白屏）', dropResult.prevented, JSON.stringify(dropResult))
  check('drop 后提示层消失', !dropResult.hint)
  check('拖拽文件成功导入', dropResult.title.includes('拖拽测试') && dropResult.body.includes('海边的小渔村'), JSON.stringify({ title: dropResult.title, body: dropResult.body.slice(0, 60) }))

  // ---- 5. Ctrl+Shift+S 另存为 TXT，验证不含内部标记 ----
  // 先给正文加章节标记，模拟「识别章节后另存」
  await evalJs(`(() => { const v=document.querySelector('.cm-content'); v.focus(); document.execCommand('insertText',false,'\\n⟦CH:第1章 潮起⟧\\n章节正文。'); })()`)
  await sleep(300)
  await key('S', 'KeyS', 83, 10) // Ctrl+Shift+S
  await sleep(900)
  const exportInfo = await evalJs(`(() => ({ count: window.__exports.length, name: window.__exports[0] && window.__exports[0].name }))()`)
  check('Ctrl+Shift+S 触发另存下载', exportInfo.count >= 1, JSON.stringify(exportInfo))
  if (exportInfo.count >= 1) {
    check('另存为 TXT 扩展名', /\.txt$/.test(exportInfo.name || ''), String(exportInfo.name))
    const savedText = await evalJs(`new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(window.__exports[0].blob); })`)
    check('另存 TXT 不含内部标记', !/⟦(?:CH|VOL|IMG):/.test(savedText), savedText.slice(0, 150))
    check('另存 TXT 保留章节标题文字', savedText.includes('第1章 潮起'), savedText.slice(0, 150))
  }

  console.log(`\n结果: ${pass} PASS, ${fail} FAIL`)
  ws.close(); site.kill(); chrome.kill()
  process.exit(fail ? 1 : 0)
}
main().catch((e) => { console.error(e); try { site.kill(); chrome.kill() } catch {}; process.exit(1) })
