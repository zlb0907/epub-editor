// V1.8 C1 浏览器回归：多标签独立正文与切换
import { spawn } from 'node:child_process'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const SITE_PORT = 4218, PORT = 9248
const URL = `http://localhost:${SITE_PORT}/`
const profile = path.join(os.tmpdir(), 'wzgf-v18-tabs')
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
const content = () => evalJs("document.querySelector('.cm-content').textContent")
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

  check('C1 启动有 1 个标签', (await evalJs("document.querySelectorAll('.editor-tab').length")) === 1)
  await evalJs("document.querySelector('#btn-new').click()")
  await sleep(500)
  check('C1 新建文档开新标签', (await evalJs("document.querySelectorAll('.editor-tab').length")) === 2)

  await evalJs("document.querySelector('.cm-content').focus()")
  await send('Input.insertText', { text: '文档二内容' })
  await sleep(1200)
  check('C1 第二标签输入生效', (await content()).includes('文档二内容'), await content())

  await evalJs("document.querySelectorAll('.editor-tab')[0].click()")
  await sleep(600)
  check('C1 切回第一标签正文独立', !(await content()).includes('文档二内容'), await content())
  await evalJs("document.querySelector('.cm-content').focus()")
  await send('Input.insertText', { text: '文档一内容' })
  await sleep(1200)

  await evalJs("document.querySelectorAll('.editor-tab')[1].click()")
  await sleep(600)
  const second = await content()
  check('C1 切回第二标签内容保留', second.includes('文档二内容') && !second.includes('文档一内容'), second)

  await evalJs("document.querySelector('.editor-tab.active .editor-tab-close').click()")
  await sleep(700)
  check('C1 关闭标签后剩 1 个', (await evalJs("document.querySelectorAll('.editor-tab').length")) === 1)
  check('C1 关闭后第一标签内容仍在', (await content()).includes('文档一内容'), await content())

  // A5：章节进度条
  await evalJs("document.querySelector('.cm-content').focus()")
  await send('Input.insertText', { text: '\n⟦CH:章一⟧\n甲\n\n⟦CH:章二⟧\n乙' })
  await sleep(1000)
  const progress = await evalJs("document.querySelector('#stat-progress').textContent")
  check('A5 状态栏显示章节进度', /章 \d+\/\d+/.test(progress), progress)

  // C2 + N6：片段插入，且不计入码字
  await evalJs("document.querySelector('#stat-toc').click()")
  await sleep(300)
  await evalJs("document.querySelector('#tab-snippets').click()")
  await sleep(300)
  await evalJs("document.querySelector('#snippet-input').value = '常用开场白'; document.querySelector('#btn-snippet-add').click()")
  await sleep(300)
  check('C2 片段已添加', (await evalJs("document.querySelectorAll('#snippet-list .snippet-row').length")) === 1)
  const goalBefore = await evalJs("localStorage.getItem('wzgf-goal-log') || ''")
  await evalJs("document.querySelector('#snippet-list [data-act=\"insert\"]').click()")
  await sleep(600)
  check('C2 片段插入正文', (await content()).includes('常用开场白'), await content())
  const goalAfter = await evalJs("localStorage.getItem('wzgf-goal-log') || ''")
  check('N6 片段插入不计码字', goalBefore === goalAfter, `${goalBefore} -> ${goalAfter}`)

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
}
main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(() => {
  try { ws && ws.close() } catch {}
  site.kill(); chrome.kill()
  if (fail) process.exitCode = 1
})
