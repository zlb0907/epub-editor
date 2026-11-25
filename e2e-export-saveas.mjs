// E2E：识别章节 → 大纲核对 → 导出固定 EPUB → 另存为原格式
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4211, PORT = 9246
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
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${PORT}`, '--user-data-dir=C:/Users/zlb/AppData/Local/Temp/wzgf-cdp-export', '--window-size=420,820', 'about:blank'], { stdio: 'ignore' })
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
  await send('Page.navigate', { url: URL }); await sleep(1800)
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(ROOT, name), Buffer.from(r.data, 'base64')); console.log('saved', name) }
  const clearDB = async () => { await evalJs(`new Promise(res=>{const r=indexedDB.deleteDatabase('wenzigongfang');r.onsuccess=r.onerror=r.onblocked=()=>res(1)})`); await sleep(250) }

  await clearDB()
  await send('Page.navigate', { url: URL }); await sleep(1600)

  // 打开一个 TXT 文档（新建默认即 txt）
  const raw = '第一章 初入江湖\n\n山风拂过竹林。\n\n第二章 下山\n\n少年踏上了旅途。\n\n第二卷 风波起\n\n第三章 相逢\n\n故人重逢。'
  await evalJs(`(() => { const v=document.querySelector('.cm-content'); v.focus(); document.execCommand('insertText',false,${JSON.stringify(raw)}); })()`)
  await sleep(400)
  await evalJs('document.querySelector("#btn-save").click()')
  await sleep(350)
  const fmt = await evalJs('document.querySelector("#stat-format").textContent')
  console.log('LAYOUT', await evalJs('JSON.stringify({w:innerWidth, brand:getComputedStyle(document.querySelector(".brand-name")).display, mark:getComputedStyle(document.querySelector(".brand-mark")).display})'))
  check('当前格式为 TXT', fmt === 'TXT', fmt)

  // 打开书籍管理 → 大纲 → 识别章节
  await evalJs('document.querySelector("#btn-book").click()')
  await sleep(350)
  await evalJs('document.querySelector("#btn-outline-detect").click()')
  await sleep(500)
  const titles = await evalJs(`Array.from(document.querySelectorAll('.outline-item .outline-title')).map(i=>i.value)`)
  check('识别后大纲 3 章', titles.length === 3, JSON.stringify(titles))
  check('章标题正确', titles.join('|') === '第一章 初入江湖|第二章 下山|第三章 相逢', titles.join('|'))
  const vols = await evalJs(`Array.from(document.querySelectorAll('.vol-title')).map(i=>i.value)`)
  check('卷标题正确', vols.join('|') === '第二卷 风波起', JSON.stringify(vols))
  await shot('preview-detect-chapters-v5.png')

  // 拦截下载：把 blob 和文件名存到全局
  await evalJs(`(() => {
    localStorage.setItem('wzgf-skip-preview','1'); // 新版导出有预览层，测试直接导出
    window.__exports = [];
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = function(b) { window.__pendingBlob = b; return origCreate.call(URL, b); };
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function() {
      if (this.download) { window.__exports.push({ name: this.download, blob: window.__pendingBlob }); return; }
      return origClick.call(this);
    };
  })()`)
  await evalJs('document.querySelector("#btn-close-toc").click()')
  await sleep(250)

  // 点「导出」→ 固定 EPUB
  await evalJs('document.querySelector("#btn-export").click()')
  await sleep(1200)
  const exports1 = await evalJs(`Promise.all(window.__exports.map(async e => ({ name: e.name, type: e.blob.type, size: e.blob.size, head: Array.from(new Uint8Array(await e.blob.arrayBuffer()).slice(0,4)) })))`)
  check('导出产生 1 个文件', exports1.length === 1, JSON.stringify(exports1))
  const epub = exports1[0] || {}
  check('导出文件名是 .epub', /\.epub$/i.test(epub.name || ''), epub.name)
  check('导出 MIME 是 epub+zip', /epub\+zip/.test(epub.type || ''), epub.type)
  check('导出是 ZIP 魔数 PK', epub.head && epub.head[0] === 0x50 && epub.head[1] === 0x4b, JSON.stringify(epub.head))
  // 把导出的 EPUB blob 传回 Node，解包校验章节与 UUID/date
  const b64 = await evalJs(`new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(window.__exports[0].blob); })`)
  fs.writeFileSync(path.join(ROOT, '_e2e_export.epub'), Buffer.from(b64, 'base64'))
  const z = await JSZip.loadAsync(fs.readFileSync(path.join(ROOT, '_e2e_export.epub')))
  const opf = await z.file('OEBPS/content.opf').async('string')
  const chFiles = Object.keys(z.files).filter((n) => /^OEBPS\/chapter\d+\.xhtml$/.test(n))
  check('导出 EPUB 含 3 个章节文件', chFiles.length === 3, chFiles.join('|'))
  check('identifier 是标准 UUID', /urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i.test(opf), opf.slice(0, 500))
  check('含标准 dc:date', /<dc:date[^>]*>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z<\/dc:date>/.test(opf), '')
  check('含扉页条目', /id="titlepage"/.test(opf) && !!z.file('OEBPS/title_page.xhtml'), '')
  check('含无障碍元数据', /schema:accessibilityFeature/.test(opf) && /schema:accessMode/.test(opf), '')

  // 点「另存」→ 原格式 TXT
  await evalJs('document.querySelector("#btn-save-as").click()')
  await sleep(900)
  const exports2 = await evalJs(`Promise.all(window.__exports.map(async e => ({ name: e.name, type: e.blob.type, head: Array.from(new Uint8Array(await e.blob.arrayBuffer()).slice(0,3)) })))`)
  check('另存后共 2 个文件', exports2.length === 2, JSON.stringify(exports2.map((x) => x.name)))
  const txt = exports2[1] || {}
  check('另存文件名是 .txt', /\.txt$/i.test(txt.name || ''), txt.name)
  check('另存 MIME 是 text/plain', /text\/plain/.test(txt.type || ''), txt.type)
  check('另存带 UTF-8 BOM', txt.head && txt.head[0] === 0xef && txt.head[1] === 0xbb && txt.head[2] === 0xbf, JSON.stringify(txt.head))
  check('导出与另存文件名不同', (epub.name || '') !== (txt.name || ''), `${epub.name} / ${txt.name}`)

  console.log(`\n结果: ${pass} PASS, ${fail} FAIL`)
  ws.close(); site.kill(); chrome.kill()
  process.exit(fail ? 1 : 0)
}
main().catch((e) => { console.error(e); try { site.kill(); chrome.kill() } catch {}; process.exit(1) })
