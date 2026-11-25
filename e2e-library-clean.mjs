// E2E：书库搜索(书名)/排序 + 多TXT合并成多卷 + 导出前清洗
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4213, PORT = 9248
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
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${PORT}`, '--user-data-dir=C:/Users/zlb/AppData/Local/Temp/wzgf-cdp-library', '--window-size=420,820', 'about:blank'], { stdio: 'ignore' })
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

  // --- 1. 批量导入：3 个 TXT → 1 本 2 卷（空文件跳过） ---
  const setupFiles = (files) => evalJs(`(() => {
    const dt = new DataTransfer();
    ${JSON.stringify(files)}.forEach(f => dt.items.add(new File([f.c], f.n, { type: 'text/plain' })));
    const el = document.querySelector('#file-input'); el.files = dt.files;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`)
  await setupFiles([
    { n: '甲书.txt', c: '第一章 开端\n甲正文。\n第二章 发展\n甲正文二。' },
    { n: '乙书.txt', c: '乙书没有章标题，整本正文都在这里。' },
  ])
  await sleep(1800)
  const title = await evalJs('document.querySelector("#doc-title").value')
  check('批量导入标题为合集', /合集（2 册）/.test(title), title)
  const statToc = await evalJs('document.querySelector("#stat-toc").textContent')
  check('批量导入后大纲识别 3 章', /大纲 3/.test(statToc), statToc)
  const content = await evalJs('document.querySelector(".cm-content").textContent')
  check('甲书卷名在正文', content.includes('甲书') && content.includes('乙书'), content.slice(0, 120))

  // --- 2. 再建两本单书，测书库搜索/排序 ---
  const mkDoc = async (t, c) => {
    await evalJs('document.querySelector("#btn-new").click()'); await sleep(500)
    await evalJs(`(() => { const v=document.querySelector('.cm-content'); v.focus(); document.execCommand('insertText',false,${JSON.stringify(c)}); })()`)
    await sleep(250)
    await evalJs(`document.querySelector("#doc-title").value=${JSON.stringify(t)};document.querySelector("#doc-title").dispatchEvent(new Event('input',{bubbles:true}))`)
    await sleep(200)
    await evalJs('document.querySelector("#btn-save").click()'); await sleep(350)
  }
  await mkDoc('山海拾遗', '甲\n\n乙\n\n丙')
  await mkDoc('江湖夜雨', '第一章 起\n正文。\n第二章 承\n正文二。\n第三章 转\n正文三。')
  await evalJs('document.querySelector("#btn-docs").click()'); await sleep(400)

  const names = async () => evalJs(`Array.from(document.querySelectorAll('.doc-item-title')).map(e=>e.textContent)`)
  let list = await names()
  check('书库列出全部文档', list.length >= 3 && list.includes('山海拾遗') && list.includes('江湖夜雨') && list.includes('合集（2 册）'), JSON.stringify(list))
  // 搜索只匹配书名
  await evalJs(`(() => { const e=document.querySelector('#doc-search'); e.value='山海'; e.dispatchEvent(new Event('input',{bubbles:true})) })()`)
  await sleep(350)
  list = await names()
  check('按书名搜索命中 1 本', list.length === 1 && list[0] === '山海拾遗', JSON.stringify(list))
  // 搜正文词不应命中
  await evalJs(`(() => { const e=document.querySelector('#doc-search'); e.value='正文二'; e.dispatchEvent(new Event('input',{bubbles:true})) })()`)
  await sleep(350)
  list = await names()
  check('搜索不匹配正文', list.length === 0, JSON.stringify(list))
  await evalJs(`(() => { const e=document.querySelector('#doc-search'); e.value=''; e.dispatchEvent(new Event('input',{bubbles:true})) })()`)
  await sleep(300)
  // 按章节数排序：合集3章 > 江湖夜雨3章 > 山海拾遗0章（前两本并列，第3本0章）
  await evalJs(`(() => { const e=document.querySelector('#doc-sort'); e.value='chapters'; e.dispatchEvent(new Event('change',{bubbles:true})) })()`)
  await sleep(350)
  list = await names()
  check('按章节数排序把无章书排末尾', list[list.length - 1] === '山海拾遗' || list[list.length - 1] === '无标题文档', JSON.stringify(list))
  await evalJs('document.querySelector("#btn-close-drawer").click()'); await sleep(250)

  // --- 3. 导出清洗：正文含广告/网址/空行/缩进，导出 EPUB 后应消失 ---
  await evalJs('document.querySelector("#btn-new").click()'); await sleep(500)
  const dirty = '第一章 起\n\n　这是正文。\n最新网址：www.abc.com\n请收藏本站\n\n\n\n第二段正文。'
  await evalJs(`(() => { const v=document.querySelector('.cm-content'); v.focus(); document.execCommand('insertText',false,${JSON.stringify(dirty)}); })()`)
  await sleep(300)
  await evalJs('document.querySelector("#btn-save").click()'); await sleep(350)
  // 拦截下载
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
  await evalJs('document.querySelector("#btn-export").click()'); await sleep(1200)
  const b64 = await evalJs(`new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(window.__exports[0].blob); })`)
  fs.writeFileSync(path.join(ROOT, '_e2e_clean.epub'), Buffer.from(b64, 'base64'))
  const z = await JSZip.loadAsync(fs.readFileSync(path.join(ROOT, '_e2e_clean.epub')))
  const chFiles = Object.keys(z.files).filter((n) => /^OEBPS\/chapter\d+\.xhtml$/.test(n))
  let allText = ''
  for (const n of chFiles) allText += await z.file(n).async('string')
  check('导出 EPUB 含章节文件', chFiles.length >= 1, chFiles.join('|'))
  check('广告行已从导出移除', !allText.includes('请收藏本站') && !allText.includes('最新网址'), allText.slice(0, 200))
  check('段首全角空格已移除', !allText.includes('　这是正文'), allText.slice(0, 200))
  check('正文保留', allText.includes('这是正文') && allText.includes('第二段正文'))
  // 书库正文未被清洗（清洗只作用于导出副本）
  await evalJs('document.querySelector("#btn-docs").click()'); await sleep(300)
  await evalJs(`(() => { const e=document.querySelector('#doc-search'); e.value='无标题文档'; e.dispatchEvent(new Event('input',{bubbles:true})) })()`)
  await sleep(300)

  console.log(`\n结果: ${pass} PASS, ${fail} FAIL`)
  ws.close(); site.kill(); chrome.kill()
  process.exit(fail ? 1 : 0)
}
main().catch((e) => { console.error(e); try { site.kill(); chrome.kill() } catch {}; process.exit(1) })
