/* 用真实 500 章 TXT 测 APK 内嵌前端：
 * 1) 静态验证 APK 签名/版本/dex 新增方法/内嵌前端新逻辑
 * 2) 从 APK 解出 assets/public（WebView 实际加载的那份），Chrome 加载后走真实 UI 流程
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'

const APK = 'D:/woby/编辑/文字工坊/EPUB编辑器.apk'
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const FILE = 'C:/Users/zlb/Downloads/重回1982小渔村(1-500章).txt'
const PORT = 9335
const WEB = path.resolve('.tmp-apk-web')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const get = (p) => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let b = ''; r.on('data', (c) => b += c); r.on('end', () => { try { res(JSON.parse(b)) } catch (e) { rej(e) } })
  }).on('error', rej)
})

// --- 1. 静态验证 APK ---
const apk = await JSZip.loadAsync(fs.readFileSync(APK))
const dex = await apk.file('classes.dex').async('nodebuffer')
const hasSend = dex.includes(Buffer.from('android.intent.action.SEND'))
const hasMethods = ['copyUriToCache', 'notifyFileOpened', 'sanitizeName'].every((m) => dex.includes(Buffer.from(m)))
const dexOk = hasSend && hasMethods
console.log(`APK 静态: classes.dex ACTION_SEND=${hasSend} 新方法=${hasMethods}`)
if (!dexOk) throw new Error('APK dex 不含本次新增逻辑')

// --- 2. 解出 WebView 前端 ---
fs.rmSync(WEB, { recursive: true, force: true })
fs.mkdirSync(WEB, { recursive: true })
for (const name of Object.keys(apk.files)) {
  if (!name.startsWith('assets/public/') || apk.files[name].dir) continue
  const rel = name.slice('assets/public/'.length)
  const dest = path.join(WEB, rel)
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.writeFileSync(dest, await apk.files[name].async('nodebuffer'))
}
const bundle = fs.readdirSync(path.join(WEB, 'assets')).filter((f) => f.endsWith('.js'))
  .map((f) => fs.readFileSync(path.join(WEB, 'assets', f), 'utf8')).join('')
console.log(`WebView 资源: ${bundle.length} 字符 / coverpage=${bundle.includes('coverpage')} / landmarks=${bundle.includes('landmarks')}`)
if (!bundle.includes('coverpage')) throw new Error('APK 内嵌前端不含新逻辑')

// --- 3. 静态服务器 + CDP ---
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html'
  const p = path.join(WEB, rel)
  if (!p.startsWith(WEB)) { res.writeHead(403); return res.end() }
  fs.readFile(p, (err, b) => {
    if (err) { res.writeHead(404); return res.end() }
    const ext = path.extname(p)
    res.writeHead(200, { 'Content-Type': ext === '.html' ? 'text/html; charset=utf-8' : ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css' : 'application/octet-stream' })
    res.end(b)
  })
})
await new Promise((r) => server.listen(9336, '127.0.0.1', r))
const proc = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${PORT}`, '--user-data-dir=C:/Users/zlb/AppData/Local/Temp/wzgf-apk-real', '--window-size=420,820', 'about:blank'], { stdio: 'ignore' })
let ws, seq = 0
const pending = new Map()
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params }))
})
async function main() {
  let tabs
  for (let i = 0; i < 60; i++) { try { tabs = await get('/json'); if (tabs.some((t) => t.type === 'page')) break } catch {}; await sleep(400) }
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
  await send('Page.navigate', { url: 'http://127.0.0.1:9336/' }); await sleep(1500)
  // 清库
  await evalJs(`new Promise(res=>{const r=indexedDB.deleteDatabase('wenzigongfang');r.onsuccess=r.onerror=r.onblocked=()=>res(1)})`)
  await send('Page.reload'); await sleep(1500)
  // 导入
  const doc = await send('DOM.getDocument', { depth: -1 })
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#file-input' })
  await send('DOM.setFileInputFiles', { files: [FILE], nodeId: node.nodeId })
  await evalJs("document.querySelector('#file-input').dispatchEvent(new Event('change',{bubbles:true}))")
  for (let i = 0; i < 60; i++) { const t = await evalJs('document.querySelector("#doc-title")?.value'); if (t && t.includes('重回1982')) break; await sleep(500) }
  console.log('导入标题:', await evalJs('document.querySelector("#doc-title")?.value'))
  console.log('字数:', await evalJs(`document.querySelector('#stat-chars')?.textContent || ''`))
  // 识别
  await evalJs('document.querySelector("#btn-book").click()'); await sleep(300)
  await evalJs('document.querySelector("#btn-outline-detect").click()'); await sleep(1500)
  const n = await evalJs('document.querySelectorAll(".outline-item .outline-title").length')
  console.log('识别章节:', n)
  if (n !== 492) throw new Error(`章节数异常: ${n}`)
  // 导出
  await evalJs(`(() => { localStorage.setItem('wzgf-skip-preview','1'); const orig=URL.createObjectURL; URL.createObjectURL=function(b){if(b.type==='application/epub+zip'||b.type==='application/octet-stream') window.__pendingBlob=b; return orig.call(URL,b);}; })()`)
  await evalJs('document.querySelector("#btn-export").click()')
  for (let i = 0; i < 60; i++) { if (await evalJs('!!window.__pendingBlob')) break; await sleep(500) }
  const b64 = await evalJs(`window.__pendingBlob ? new Promise(res=>{const r=new FileReader();r.onload=()=>res(r.result.split(',')[1]);r.readAsDataURL(window.__pendingBlob)}) : null`)
  if (!b64) throw new Error('未捕获 EPUB blob')
  const zip = await JSZip.loadAsync(Buffer.from(b64, 'base64'))
  const chapters = Object.keys(zip.files).filter((x) => /^OEBPS\/chapter\d+\.xhtml$/.test(x))
  const opf = await zip.file('OEBPS/content.opf').async('string')
  console.log(`EPUB: ${chapters.length} 章 / ${(Buffer.from(b64,'base64').length/1048576).toFixed(2)} MB`)
  if (chapters.length !== 492) throw new Error(`EPUB 章节数 ${chapters.length} ≠ 492`)
  console.log('\n=== APK 内嵌前端 + 真实文件 UI 流程通过 ===')
}
try { await main() } catch (e) { console.error('FAIL:', e.message); process.exitCode = 1 }
finally { try { ws && ws.close() } catch {}; try { proc.kill() } catch {}; server.close() }
