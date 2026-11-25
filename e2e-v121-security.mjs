// E2E：书库摘要 XSS、预览沙箱、图片 src 注入、整库「合并恢复含回收站」
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4217, PORT = 9252
const URL = `http://localhost:${SITE_PORT}/`
const XSS_FILE = path.join(ROOT, '_e2e_xss_sample.txt')
const BACKUP_FILE = path.join(ROOT, '_e2e_backup_injected.json')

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
  '--user-data-dir=C:/Users/zlb/AppData/Local/Temp/wzgf-cdp-v121', '--window-size=1100,820', 'about:blank'], { stdio: 'ignore' })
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
  const setInputFiles = async (selector, file) => {
    const doc = await send('DOM.getDocument', { depth: -1 })
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector })
    await send('DOM.setFileInputFiles', { files: [file], nodeId: node.nodeId })
    await evalJs(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event('change',{bubbles:true}))`)
  }
  const clearDB = async () => { await evalJs(`new Promise(res=>{const r=indexedDB.deleteDatabase('wenzigongfang');r.onsuccess=r.onerror=r.onblocked=()=>res(1)})`); await sleep(250) }
  await clearDB()
  await send('Page.navigate', { url: URL }); await sleep(1500)

  await evalJs(`(() => {
    window.confirm = () => true;
    window.__XSS1 = undefined; window.__XSS2 = undefined; window.__XSS3 = undefined;
    window.__exports = [];
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = function(b) { window.__pendingBlob = b; return origCreate.call(URL, b); };
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function() {
      if (this.download) { window.__exports.push({ name: this.download, blob: window.__pendingBlob }); return; }
      return origClick.call(this);
    };
  })()`)

  // ---- 1. 书库摘要 XSS ----
  const evil = '<img src=x onerror="window.__XSS1=1">' + '海边的小渔村在清晨醒来，渔船随着潮水缓缓靠岸，家家户户开始了一天的忙碌，孩子们在沙滩上追逐。'.repeat(3)
  fs.writeFileSync(XSS_FILE, evil, 'utf8')
  await setInputFiles('#file-input', XSS_FILE)
  await sleep(1200)
  await evalJs('document.querySelector("#btn-docs").click()'); await sleep(500)
  const listHtml = await evalJs(`document.querySelector('#doc-list').innerHTML`)
  const xss1 = await evalJs(`window.__XSS1`)
  check('书库摘要中的 HTML 被转义', listHtml.includes('&lt;img') && !/<img\s+src=x/.test(listHtml), listHtml.slice(0, 220))
  check('书库摘要未执行注入脚本', xss1 === undefined, String(xss1))

  // ---- 2. 预览 iframe：同源（章节跳转需要）但脚本必须全禁 ----
  const sandbox = await evalJs(`document.querySelector('#preview-frame').getAttribute('sandbox')`)
  check('预览 iframe 禁止脚本执行', sandbox !== null && !String(sandbox).includes('allow-scripts'), String(sandbox))
  const previewState = await evalJs(`(async () => {
    const f = document.querySelector('#preview-frame');
    f.srcdoc = '<!doctype html><html><body><script>parent.__XSS_PREVIEW=1</script>'
      + '<section class="chapter">甲</section><section class="chapter">乙</section></body></html>';
    await new Promise(r => setTimeout(r, 1200));
    const sel = document.querySelector('#preview-jump');
    sel.innerHTML = '<option value="0">甲</option><option value="1">乙</option>';
    sel.value = '1';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return { executed: window.__XSS_PREVIEW, hasDoc: !!f.contentDocument,
      sections: f.contentDocument ? f.contentDocument.querySelectorAll('.chapter').length : 0 };
  })()`)
  check('预览内容里的脚本未执行', previewState.executed === undefined, JSON.stringify(previewState))
  check('章节跳转仍可访问 iframe 目录', previewState.hasDoc && previewState.sections === 2, JSON.stringify(previewState))

  // ---- 3. 制造一篇文档并删进回收站 ----
  await evalJs('document.querySelector("#btn-close-drawer").click()'); await sleep(200)
  await evalJs('document.querySelector("#btn-new").click()'); await sleep(400)
  await evalJs(`(() => {
    const t = document.querySelector('#doc-title');
    t.value = '待删文档乙'; t.dispatchEvent(new Event('input', {bubbles:true}));
    const v = document.querySelector('.cm-content');
    v.focus(); document.execCommand('insertText', false, '这是准备删除的文档乙正文，内容足够长以避免被判为乱码，写满一整段中文。');
  })()`)
  await sleep(1000)
  await evalJs('document.querySelector("#btn-docs").click()'); await sleep(500)
  const deleted = await evalJs(`(() => {
    const rows = Array.from(document.querySelectorAll('#doc-list .doc-item'));
    const row = rows.find(r => (r.querySelector('.doc-item-title')?.textContent || '').includes('待删文档乙'));
    if (!row) return false;
    row.querySelector('.doc-item-del').click(); return true;
  })()`)
  check('成功删除文档到回收站', deleted)
  await sleep(600)

  // ---- 4. 导出整库备份并注入恶意图片数据 ----
  await evalJs('document.querySelector("#btn-close-drawer").click()'); await sleep(200)
  await evalJs('document.querySelector("#btn-backup-export").click()'); await sleep(900)
  const backupCount = await evalJs(`window.__exports.length`)
  check('整库备份已导出', backupCount >= 1, String(backupCount))
  const backupText = await evalJs(`new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(window.__exports[0].blob); })`)
  const backup = JSON.parse(backupText)
  check('备份含回收站记录（覆盖 merge 分支）', Array.isArray(backup.trash) && backup.trash.length >= 1, JSON.stringify({ docs: backup.docs.length, trash: (backup.trash || []).length }))
  const base = { ...(backup.docs[0] || {}) }
  delete base.id
  backup.docs.push({
    ...base,
    title: '恶意图片书',
    content: '⟦IMG:evil1⟧\n⟦IMG:evil2⟧\n这是含图片标记的中文正文，用来验证图片列表渲染时不会执行注入内容。',
    images: {
      evil1: 'x" onerror="window.__XSS2=1',
      evil2: 'data:image/png" onerror="window.__XSS3=1',
    },
    format: 'txt',
    updatedAt: Date.now() + 1000,
  })
  fs.writeFileSync(BACKUP_FILE, JSON.stringify(backup), 'utf8')

  // ---- 5. 合并恢复（confirm=false 走 merge 分支）----
  await evalJs('window.confirm = () => false')
  const beforeCount = await evalJs(`document.querySelectorAll('#doc-list .doc-item').length`)
  await setInputFiles('#restore-input', BACKUP_FILE)
  await sleep(1600)
  const afterCount = await evalJs(`document.querySelectorAll('#doc-list .doc-item').length`)
  check('合并恢复含回收站数据未失败（主键修复）', afterCount > beforeCount, JSON.stringify({ beforeCount, afterCount }))

  // ---- 6. 打开含恶意图片的文档，切到图片面板 ----
  const opened = await evalJs(`(async () => {
    const rows = Array.from(document.querySelectorAll('#doc-list .doc-item'));
    const row = rows.find(r => (r.querySelector('.doc-item-title')?.textContent || '').includes('恶意图片书'));
    if (!row) return false;
    row.click(); await new Promise(r => setTimeout(r, 600)); return true;
  })()`)
  check('打开注入的恶意图片文档', opened)
  await evalJs('document.querySelector("#btn-book").click()'); await sleep(300)
  await evalJs('document.querySelector("#tab-images").click()'); await sleep(600)
  const imgState = await evalJs(`(() => ({
    xss2: window.__XSS2, xss3: window.__XSS3,
    imgs: Array.from(document.querySelectorAll('#image-list img')).map(i => ({ src: i.getAttribute('src') || '', onerror: i.getAttribute('onerror') })),
    missing: document.querySelectorAll('#image-list .image-missing').length,
    html: document.querySelector('#image-list').innerHTML.slice(0, 600),
  }))()`)
  check('恶意图片值未执行注入脚本', imgState.xss2 === undefined && imgState.xss3 === undefined, JSON.stringify(imgState))
  check('非法图片值不生成 img 标签', imgState.missing >= 1, JSON.stringify(imgState))
  check('图片 src 属性未注入 onerror', imgState.imgs.every((i) => !i.onerror), JSON.stringify(imgState.imgs))

  console.log(`\n结果: ${pass} PASS, ${fail} FAIL`)
  ws.close(); site.kill(); chrome.kill()
  for (const f of [XSS_FILE, BACKUP_FILE]) { try { fs.unlinkSync(f) } catch {} }
  process.exit(fail ? 1 : 0)
}
main().catch((e) => {
  console.error(e)
  try { site.kill(); chrome.kill() } catch {}
  for (const f of [XSS_FILE, BACKUP_FILE]) { try { fs.unlinkSync(f) } catch {} }
  process.exit(1)
})
