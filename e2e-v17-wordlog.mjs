// V1.7 浏览器回归：单篇码字落盘 + 码字面板按文档展示 + 大纲拖拽把手渲染
import { spawn } from 'node:child_process'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const SITE_PORT = 4212
const PORT = 9242
const URL = `http://localhost:${SITE_PORT}/`
const profile = path.join(os.tmpdir(), 'wzgf-v17-wordlog')
fs.rmSync(profile, { recursive: true, force: true })

const site = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=420,820', 'about:blank'], { stdio: 'ignore' })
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
async function evaluate(expression, awaitPromise = false) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
  return r.result.value
}
let pass = 0, fail = 0
const check = (name, cond, detail = '') => { if (cond) { pass++; console.log('PASS:', name) } else { fail++; console.log('FAIL:', name, detail) } }

async function main() {
  await waitFor(async () => new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false))))
  const tabs = await waitFor(async () => { const t = await get('/json'); return t.length ? t : null })
  const page = tabs.find((t) => t.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => { ws.onopen = r })
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result) }
  }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.navigate', { url: URL })
  await waitFor(async () => await evaluate("!!document.querySelector('#doc-title')"))

  // B4：新建文档 → 输入 → 自动保存 → 检查 wordLog 与面板
  await evaluate("document.querySelector('#btn-new').click()")
  await sleep(400)
  await evaluate("document.querySelector('.cm-content').focus()")
  await send('Input.insertText', { text: '测试码字ABC' })
  await sleep(1500)
  const docs = await evaluate(`new Promise((resolve) => {
    const req = indexedDB.open('wenzigongfang')
    req.onsuccess = () => {
      const g = req.result.transaction('docs','readonly').objectStore('docs').getAll()
      g.onsuccess = () => resolve(g.result.map(d => ({ title: d.title, wordLog: d.wordLog })))
      g.onerror = () => resolve([])
    }
    req.onerror = () => resolve([])
  })`, true)
  const withLog = docs.find((d) => d.title === '无标题文档' && Object.values(d.wordLog || {}).some((n) => n > 0))
  check('单篇码字写入文档记录', !!withLog, JSON.stringify(docs))

  await evaluate("document.querySelector('#stat-goal').click()")
  await sleep(500)
  const sheetText = await evaluate("document.querySelector('#goal-doc-list').innerText")
  check('码字面板显示该文档', /无标题文档/.test(sheetText), sheetText)
  check('码字面板显示今日字数 7', /今日 7/.test(sheetText), sheetText)
  const globalLog = await evaluate("localStorage.getItem('wzgf-goal-log') || ''")
  check('全局码字日志仍累计', /7/.test(globalLog), globalLog)

  // C3 UI：插入章节标记后打开大纲，确认拖拽把手渲染
  await evaluate("document.querySelector('#btn-close-goal').click()")
  await evaluate("document.querySelector('.cm-content').focus()")
  await send('Input.insertText', { text: '⟦CH:甲⟧\n甲\n\n⟦CH:乙⟧\n乙' })
  await sleep(1200)
  await evaluate("document.querySelector('#stat-toc').click()")
  await sleep(400)
  const handles = await evaluate("document.querySelectorAll('.outline-drag').length")
  check('大纲渲染拖拽把手', handles >= 2, String(handles))

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
}
main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(() => {
  try { ws && ws.close() } catch {}
  site.kill(); chrome.kill()
  if (fail) process.exitCode = 1
})
