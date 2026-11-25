/* 用真实 500 章 TXT 测 PC 发布产物：
 * 1) 验证 exe 内嵌的 dist 与目录结构完整
 * 2) CDP 驱动 Chrome 加载「发布目录里的同一份 dist」走真实 UI：导入→识别→导出
 *    （Electron 只是本地加载 index.html 的壳；本沙箱无 GUI，无法 CDP 直接连 exe）
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'

const PC_DIST = 'D:/woby/编辑/PC/dist/EPUB编辑器'
const APP_DIR = path.join(PC_DIST, 'resources', 'app')
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const FILE = 'C:/Users/zlb/Downloads/重回1982小渔村(1-500章).txt'
const PORT = 9333
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// --- 静态验证 exe 产物 ---
const exe = path.join(PC_DIST, 'EPUB编辑器.exe')
const baseline = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'pc-baseline.json'), 'utf8'))
const indexHtml = fs.readFileSync(path.join(APP_DIR, 'dist', 'index.html'), 'utf8')
console.log(`exe: ${(fs.statSync(exe).size/1048576).toFixed(0)} MB / baseline: code${baseline.code} ${baseline.name}`)
if (baseline.code !== 12) throw new Error('发布目录 baseline 不是 code12')
const jsFiles = fs.readdirSync(path.join(APP_DIR, 'dist', 'assets')).filter((f) => f.endsWith('.js'))
const bundle = jsFiles.map((f) => fs.readFileSync(path.join(APP_DIR, 'dist', 'assets', f), 'utf8')).join('')
if (!bundle.includes('coverpage') || !bundle.includes('landmarks')) throw new Error('发布 dist 不含本次新逻辑')
console.log('静态验证通过：exe / baseline / 前端含 coverpage+landmarks')

// --- 启动静态服务器提供发布目录的 dist ---
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html'
  const p = path.join(APP_DIR, 'dist', rel)
  if (!p.startsWith(path.join(APP_DIR, 'dist'))) { res.writeHead(403); return res.end() }
  fs.readFile(p, (err, b) => {
    if (err) { res.writeHead(404); return res.end() }
    const ext = path.extname(p)
    res.writeHead(200, { 'Content-Type': ext === '.html' ? 'text/html; charset=utf-8' : ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css' : 'application/octet-stream' })
    res.end(b)
  })
})
await new Promise((r) => server.listen(9334, '127.0.0.1', r))

const proc = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${PORT}`, '--user-data-dir=C:/Users/zlb/AppData/Local/Temp/wzgf-pc-real', '--window-size=1280,840', 'about:blank'], { stdio: 'ignore' })
let ws, seq = 0
const pending = new Map()
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params }))
})
const get = (p) => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let b = ''; r.on('data', (c) => b += c); r.on('end', () => { try { res(JSON.parse(b)) } catch (e) { rej(e) } })
  }).on('error', rej)
})

async function main() {
  let tabs
  for (let i = 0; i < 60; i++) {
    try { tabs = await get('/json'); if (tabs.some((t) => t.type === 'page')) break } catch {}
    await sleep(400)
  }
  const page = tabs.find((t) => t.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result) }
  }
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable')
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  await send('Page.navigate', { url: 'http://127.0.0.1:9334/' }); await sleep(1500)
  console.log('页面标题:', await evalJs('document.title'))

  // 清库
  await evalJs(`new Promise(res=>{const r=indexedDB.deleteDatabase('wenzigongfang');r.onsuccess=r.onerror=r.onblocked=()=>res(1)})`)
  await send('Page.reload'); await sleep(1500)

  // 塞入真实文件
  const doc = await send('DOM.getDocument', { depth: -1 })
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#file-input' })
  await send('DOM.setFileInputFiles', { files: [FILE], nodeId: node.nodeId })
  await evalJs("document.querySelector('#file-input').dispatchEvent(new Event('change',{bubbles:true}))")
  await sleep(400)
  for (let i = 0; i < 60; i++) {
    const t = await evalJs('document.querySelector("#doc-title")?.value')
    if (t && t.includes('重回1982')) break
    await sleep(500)
  }
  const title = await evalJs('document.querySelector("#doc-title")?.value')
  console.log('导入标题:', title)
  if (!title || !title.includes('重回1982')) throw new Error('导入失败')
  const chars = await evalJs(`document.querySelector('#stat-chars')?.textContent || ''`)
  console.log('字数:', chars)

  // 识别章节
  await evalJs('document.querySelector("#btn-book").click()'); await sleep(300)
  await evalJs('document.querySelector("#btn-outline-detect").click()'); await sleep(1500)
  const n = await evalJs('document.querySelectorAll(".outline-item .outline-title").length')
  console.log('识别章节数:', n)
  if (n !== 492) throw new Error(`预期 492 章，实际 ${n}`)

  // 导出 EPUB（拦截 blob）
  await evalJs(`(() => {
    localStorage.setItem('wzgf-skip-preview','1');
    const orig=URL.createObjectURL;
    URL.createObjectURL=function(b){ if(b.type==='application/epub+zip'||b.type==='application/octet-stream') window.__pendingBlob=b; return orig.call(URL,b); };
  })()`)
  await evalJs('document.querySelector("#btn-export").click()')
  for (let i = 0; i < 60; i++) { if (await evalJs('!!window.__pendingBlob')) break; await sleep(500) }
  const b64 = await evalJs(`window.__pendingBlob ? new Promise(res=>{const r=new FileReader();r.onload=()=>res(r.result.split(',')[1]);r.readAsDataURL(window.__pendingBlob)}) : null`)
  if (!b64) throw new Error('未捕获 EPUB blob')
  const zip = await JSZip.loadAsync(Buffer.from(b64, 'base64'))
  const chapters = Object.keys(zip.files).filter((x) => /^OEBPS\/chapter\d+\.xhtml$/.test(x))
  const opf = await zip.file('OEBPS/content.opf').async('string')
  console.log(`EPUB: ${chapters.length} 章 / OPF ${opf.length} 字符`)
  if (chapters.length !== 492) throw new Error(`EPUB 章节数 ${chapters.length} ≠ 492`)
  console.log('\n=== PC 发布产物 + 真实文件 UI 流程通过 ===')
}
try { await main() } catch (e) { console.error('FAIL:', e.message); process.exitCode = 1 }
finally { try { ws && ws.close() } catch {}; try { proc.kill() } catch {}; server.close() }
