// E2E：样式三档 + 章节重编号 + 导出前预览
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4215, PORT = 9250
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
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${PORT}`, '--user-data-dir=C:/Users/zlb/AppData/Local/Temp/wzgf-cdp-srp', '--window-size=420,820', 'about:blank'], { stdio: 'ignore' })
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
  const exportB64 = async (idx = 0) => evalJs(`new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(window.__exports[${idx}].blob); })`)

  // --- 1. 重编号：乱序中文/阿拉伯/卷/序章 ---
  await evalJs('document.querySelector("#btn-new").click()'); await sleep(500)
  const messy = '⟦CH:第三章 相逢⟧\n甲\n⟦CH:第五章 告别⟧\n乙\n⟦VOL:第二卷⟧\n⟦CH:第八章 再会⟧\n丙\n⟦CH:序章⟧\n丁'
  await evalJs(`(() => { const v=document.querySelector('.cm-content'); v.focus(); document.execCommand('insertText',false,${JSON.stringify(messy)}); })()`)
  await sleep(300)
  await evalJs('document.querySelector("#btn-outline-renumber").click()'); await sleep(600)
  const after = await evalJs(`Array.from(document.querySelectorAll('.cm-content')).map(e=>e.textContent).join('')`)
  check('全书章号连续（3→1,5→2）', after.includes('第一章 相逢') && after.includes('第二章 告别'), after.slice(0, 160))
  check('有卷时每卷重起（8→1）', after.includes('第一章 再会'), after.slice(0, 200))
  check('序章不占号', after.includes('⟦CH:序章⟧'))

  // --- 2. 样式三档：选紧凑 → 保存元数据 → 导出检查 CSS ---
  await evalJs(`(() => {
    const s = document.querySelector('#meta-css-preset'); s.value = 'compact';
    document.querySelector('#btn-meta-save').click();
  })()`)
  await sleep(400)
  await evalJs('localStorage.setItem("wzgf-skip-preview","1")')
  await evalJs('document.querySelector("#btn-export").click()'); await sleep(1200)
  let b64 = await exportB64(0)
  fs.writeFileSync(path.join(ROOT, '_e2e_compact.epub'), Buffer.from(b64, 'base64'))
  let z = await JSZip.loadAsync(fs.readFileSync(path.join(ROOT, '_e2e_compact.epub')))
  let css = await z.file('OEBPS/styles/default.css').async('string')
  check('导出含默认样式表', !!css, css.slice(0, 60))
  check('紧凑档行距 1.5', /line-height: 1\.5/.test(css))
  check('OPF 引用样式表', (await z.file('OEBPS/content.opf').async('string')).includes('styles/default.css'))
  check('章节引用样式表', (await z.file('OEBPS/chapter1.xhtml').async('string')).includes('styles/default.css'))

  // 换宽松档再导出
  await evalJs(`(() => {
    const s = document.querySelector('#meta-css-preset'); s.value = 'loose';
    document.querySelector('#btn-meta-save').click();
  })()`)
  await sleep(400)
  await evalJs('document.querySelector("#btn-export").click()'); await sleep(1200)
  b64 = await exportB64(1)
  fs.writeFileSync(path.join(ROOT, '_e2e_loose.epub'), Buffer.from(b64, 'base64'))
  z = await JSZip.loadAsync(fs.readFileSync(path.join(ROOT, '_e2e_loose.epub')))
  css = await z.file('OEBPS/styles/default.css').async('string')
  check('宽松档行距 2.15', /line-height: 2\.15/.test(css))

  // --- 3. 导出前预览：取消跳过 → 点导出应弹预览层，确认后才下载 ---
  await evalJs('localStorage.removeItem("wzgf-skip-preview")')
  evalJs('document.querySelector("#preview-skip").checked=false')
  await evalJs('document.querySelector("#btn-export").click()'); await sleep(1000)
  const previewOpen = await evalJs(`document.querySelector('#preview-sheet').classList.contains('open')`)
  check('点导出先打开预览层', previewOpen)
  const srcdoc = await evalJs(`document.querySelector('#preview-frame').srcdoc`)
  check('预览渲染封面', /class="cover"/.test(srcdoc || ''))
  check('预览渲染章节', /class="chapter"/.test(srcdoc || '') && /第一章 相逢/.test(srcdoc || ''))
  const jumpCount = await evalJs(`document.querySelector('#preview-jump').options.length`)
  check('预览章节跳转下拉已填充', jumpCount >= 3, String(jumpCount))
  const beforeConfirm = await evalJs('window.__exports.length')
  check('预览时未提前下载', beforeConfirm === 2, String(beforeConfirm))
  await evalJs('document.querySelector("#btn-preview-confirm").click()'); await sleep(1200)
  const afterConfirm = await evalJs('window.__exports.length')
  check('确认后触发下载', afterConfirm === 3, String(afterConfirm))
  const previewClosed = await evalJs(`!document.querySelector('#preview-sheet').classList.contains('open')`)
  check('确认后关闭预览层', previewClosed)
  b64 = await exportB64(2)
  fs.writeFileSync(path.join(ROOT, '_e2e_preview.epub'), Buffer.from(b64, 'base64'))
  z = await JSZip.loadAsync(fs.readFileSync(path.join(ROOT, '_e2e_preview.epub')))
  check('预览后导出的 EPUB 有效', !!(await z.file('OEBPS/content.opf')))

  console.log(`\n结果: ${pass} PASS, ${fail} FAIL`)
  ws.close(); site.kill(); chrome.kill()
  process.exit(fail ? 1 : 0)
}
main().catch((e) => { console.error(e); try { site.kill(); chrome.kill() } catch {}; process.exit(1) })
