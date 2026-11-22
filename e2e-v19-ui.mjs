// V1.9 UI 回归：自动换行 / 书籍常驻入口 / 双击全屏 / 无工具条 / 隐藏行号
import { spawn } from 'node:child_process'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const SITE_PORT = 4219, PORT = 9249
const URL = `http://localhost:${SITE_PORT}/`
const profile = path.join(os.tmpdir(), 'wzgf-v19-ui')
const site = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=430,860', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const get = (p) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
  let d = ''; res.on('data', (c) => d += c); res.on('end', () => { try { resolve(JSON.parse(d)) } catch (e) { reject(e) } })
}).on('error', reject))
async function waitFor(fn, times = 60, gap = 250) {
  for (let i = 0; i < times; i++) { try { const v = await fn(); if (v) return v } catch {} await sleep(gap) }
  throw new Error('等待超时')
}
let ws, id = 0, pending = new Map()
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params }))
  })
}
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
let pass = 0, fail = 0
const check = (name, cond, detail = '') => { if (cond) { pass++; console.log('PASS:', name) } else { fail++; console.log('FAIL:', name, detail) } }

async function main() {
  await waitFor(async () => new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false))))
  const tabs = await waitFor(async () => { const t = await get('/json'); return t.length ? t : null })
  ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((r) => { ws.onopen = r })
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result) }
  }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.navigate', { url: URL })
  await sleep(1400)
  await evalJs(`new Promise(res=>{const r=indexedDB.deleteDatabase('wenzigongfang');r.onsuccess=r.onerror=r.onblocked=()=>res(1)})`)
  await send('Page.navigate', { url: URL })
  await waitFor(async () => await evalJs("document.querySelectorAll('.editor-tab').length") > 0)

  check('自动换行：.cm-content 启用 lineWrapping 类', await evalJs("document.querySelector('.cm-content').classList.contains('cm-lineWrapping')"))
  check('自动换行：.cm-content 的 white-space 为 break-spaces/pre-wrap',
    /break-spaces|pre-wrap/.test(await evalJs("getComputedStyle(document.querySelector('.cm-content')).whiteSpace")))
  check('自动换行：.cm-content 的 overflow-wrap 为 anywhere',
    /anywhere/.test(await evalJs("getComputedStyle(document.querySelector('.cm-content')).overflowWrap")))

  check('书籍按钮常驻于顶栏', await evalJs("!!document.querySelector('.topbar #btn-book')"))
  await evalJs("document.querySelector('#btn-book').click()")
  await sleep(400)
  check('点书籍按钮打开书籍管理面板', await evalJs("document.querySelector('#toc-sheet').classList.contains('open')"))
  await evalJs("document.querySelector('#btn-close-toc').click()")
  await sleep(300)

  check('全屏工具条已删除', await evalJs("!document.querySelector('#fs-toolbar') && !document.querySelector('.fs-btn')"))
  await evalJs("document.querySelector('#btn-fullscreen').click()")
  await sleep(300)
  check('点全屏按钮进入全屏', await evalJs("document.body.classList.contains('fullscreen')"))
  check('全屏时行号栏隐藏', await evalJs("getComputedStyle(document.querySelector('.cm-gutters')).display === 'none'"))
  check('全屏时顶栏隐藏', await evalJs("getComputedStyle(document.querySelector('.topbar')).display === 'none'"))

  // 双击正文切换：派发真实 dblclick 到 .cm-content
  await evalJs("document.querySelector('.cm-content').dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))")
  await sleep(300)
  check('双击正文退出全屏', await evalJs("!document.body.classList.contains('fullscreen')"))
  await evalJs("document.querySelector('.cm-content').dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))")
  await sleep(300)
  check('双击正文再次进入全屏', await evalJs("document.body.classList.contains('fullscreen')"))

  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await sleep(300)
  check('Esc 退出全屏', await evalJs("!document.body.classList.contains('fullscreen')"))

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  process.exitCode = fail ? 1 : 0
}

main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(() => { try { ws && ws.close() } catch {} ; site.kill(); chrome.kill() })
