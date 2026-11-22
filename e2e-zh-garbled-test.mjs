// 验证：① 查找面板全中文 ② 乱码文件拒绝入库 + 手动编码兜底
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4197
const PORT = 9232
const URL = `http://localhost:${SITE_PORT}/`

const GARBLED = path.join(ROOT, '_e2e_zh_garbled.bin')
const NORMAL = path.join(ROOT, '_e2e_zh_normal.txt')
// 随机高位字节：过去会被 GB18030 强解成“假中文”乱码
const bytes = Buffer.alloc(3000)
for (let i = 0; i < bytes.length; i++) bytes[i] = 0x81 + (i * 37) % 126
fs.writeFileSync(GARBLED, bytes)
fs.writeFileSync(NORMAL, '\ufeff' + '这是一个正常的小说文件，包含大量常用汉字，读起来通顺。\n第二节开始了，主人公继续他的旅程。')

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
  throw new Error('vite preview 未启动')
}
function get(p) {
  return new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
    let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve(JSON.parse(d)))
  }).on('error', reject))
}
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${PORT}`,
  '--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-cdp-zhgarbled',
  '--window-size=420,820', 'about:blank',
], { stdio: 'ignore' })

let ws, id = 0, pending = new Map()
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const msgId = ++id
    pending.set(msgId, { resolve, reject })
    ws.send(JSON.stringify({ id: msgId, method, params }))
  })
}
async function setFileInput(file) {
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-input' })
  await send('DOM.setFileInputFiles', { files: [file], nodeId })
}

async function main() {
  await waitSite()
  let tabs
  for (let i = 0; i < 40; i++) { try { tabs = await get('/json'); if (tabs.length) break } catch {} await sleep(250) }
  const page = tabs.find((t) => t.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id)
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)
    }
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('DOM.enable')
  await send('Page.navigate', { url: URL })
  await sleep(2500)
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.result?.description || ''))
    return r.result.value
  }
  const results = []
  const check = (name, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)

  // 清库
  await evalJs(`new Promise(res => { const r = indexedDB.deleteDatabase('wenzigongfang'); r.onsuccess = r.onerror = r.onblocked = () => res(1); })`)
  await sleep(300)
  await send('Page.navigate', { url: URL })
  await sleep(2200)

  // ===== ① 查找面板汉化 =====
  await evalJs('document.querySelector("#btn-find").click()')
  await sleep(400)
  const panelText = await evalJs('document.querySelector(".cm-search")?.textContent || ""')
  const findPlaceholder = await evalJs('document.querySelector(".cm-search input[name=search]")?.placeholder || ""')
  const replacePlaceholder = await evalJs('document.querySelector(".cm-search input[name=replace]")?.placeholder || ""')
  check('查找输入框占位符为“查找”', findPlaceholder === '查找', findPlaceholder)
  check('替换输入框占位符为“替换”', replacePlaceholder === '替换', replacePlaceholder)
  check('替换按钮为“替换”', panelText.includes('替换'))
  check('有“区分大小写”', panelText.includes('区分大小写'))
  check('有“全字匹配”', panelText.includes('全字匹配'))
  check('无英文 Find', !/\bFind\b/.test(panelText))
  check('无英文 Replace', !/\bReplace\b/.test(panelText))
  check('无英文 match case', !/match case/.test(panelText))
  await evalJs('document.querySelector(".cm-search button[name=close]").click()')
  await sleep(200)

  // ===== ② 乱码拒绝入库 =====
  const beforeCount = await evalJs(`new Promise(res => { const r = indexedDB.open('wenzigongfang'); r.onsuccess = () => { const a = r.result.transaction('docs','readonly').objectStore('docs').getAll(); a.onsuccess = () => res(a.result.length); a.onerror = () => res(-1); }; r.onerror = () => res(-1); })`)
  await setFileInput(GARBLED)
  await sleep(1200)
  const afterCount = await evalJs(`new Promise(res => { const r = indexedDB.open('wenzigongfang'); r.onsuccess = () => { const a = r.result.transaction('docs','readonly').objectStore('docs').getAll(); a.onsuccess = () => res(a.result.length); a.onerror = () => res(-1); }; r.onerror = () => res(-1); })`)
  check('乱码文件未新增文档', afterCount === beforeCount, `before=${beforeCount} after=${afterCount}`)
  const encOpen = await evalJs('document.querySelector("#encoding-sheet").classList.contains("open")')
  check('乱码时弹出编码选择面板', encOpen)
  const encHint = await evalJs('document.querySelector("#encoding-sheet .encoding-hint").textContent')
  check('提示含“未导入”', encHint.includes('未导入'), encHint)
  const toastText = await evalJs('document.querySelector(".toast")?.textContent || ""')
  check('提示含乱码原因', /乱码|未导入/.test(toastText), toastText)

  // 放弃导入：点遮罩关闭，仍不入库
  await evalJs('document.querySelector("[data-role=encoding-mask]").click()')
  await sleep(300)
  const afterCancel = await evalJs(`new Promise(res => { const r = indexedDB.open('wenzigongfang'); r.onsuccess = () => { const a = r.result.transaction('docs','readonly').objectStore('docs').getAll(); a.onsuccess = () => res(a.result.length); a.onerror = () => res(-1); }; r.onerror = () => res(-1); })`)
  check('放弃后仍不入库', afterCancel === beforeCount, `count=${afterCancel}`)

  // ===== ③ 正常中文文件仍可导入 =====
  await setFileInput(NORMAL)
  await sleep(1200)
  const bodyText = await evalJs('document.querySelector(".cm-content")?.textContent || ""')
  check('正常中文文件可导入', bodyText.includes('这是一个正常的小说文件'), bodyText.slice(0, 60))
  const afterNormal = await evalJs(`new Promise(res => { const r = indexedDB.open('wenzigongfang'); r.onsuccess = () => { const a = r.result.transaction('docs','readonly').objectStore('docs').getAll(); a.onsuccess = () => res(a.result.length); a.onerror = () => res(-1); }; r.onerror = () => res(-1); })`)
  check('正常文件新增 1 篇文档', afterNormal === beforeCount + 1, `before=${beforeCount} after=${afterNormal}`)

  const failed = results.filter((r) => r.startsWith('FAIL'))
  console.log(results.join('\n'))
  console.log(`\n===== ${results.length - failed.length}/${results.length} PASS =====`)
  process.exitCode = failed.length ? 1 : 0
}

main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(() => {
  try { site.kill() } catch {}
  try { chrome.kill() } catch {}
})
