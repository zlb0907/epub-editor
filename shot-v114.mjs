import { spawn } from 'node:child_process'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const SITE_PORT = 4222, PORT = 9252
const URL = `http://localhost:${SITE_PORT}/`
const profile = path.join(os.tmpdir(), 'wzgf-v114-shot')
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
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' })
  const out = path.join(ROOT, 'screenshots', name)
  fs.writeFileSync(out, Buffer.from(r.data, 'base64'))
  console.log('saved', out)
}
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
  await waitFor(async () => await evalJs("document.querySelectorAll('.editor-tab').length") > 0)

  // 打开抽屉露出「建议」按钮
  await evalJs("document.querySelector('#btn-docs').click()")
  await sleep(400)
  await shot('v114-抽屉建议入口.png')

  // 打开建议面板并填内容
  await evalJs("document.querySelector('#btn-suggest').click()")
  await sleep(350)
  await evalJs("document.querySelector('#suggest-text').value='希望相册选图能记住上次目录'; document.querySelector('#suggest-contact').value=''")
  await sleep(200)
  await shot('v114-意见反馈面板.png')

  await ws.close(); site.kill(); chrome.kill()
}
main().catch(async (e) => { console.error(e); site.kill(); chrome.kill(); process.exit(1) })
