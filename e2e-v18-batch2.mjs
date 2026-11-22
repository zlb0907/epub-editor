// V1.8 批次2 浏览器回归：添加图片、图片拖拽把手、备份对比
import { spawn } from 'node:child_process'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const SITE_PORT = 4216, PORT = 9246
const URL = `http://localhost:${SITE_PORT}/`
const profile = path.join(os.tmpdir(), 'wzgf-v18-batch2')
fs.rmSync(profile, { recursive: true, force: true })
const PNG = path.join(ROOT, '_e2e_add.png')
fs.writeFileSync(PNG, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'))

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
  const page = tabs.find((t) => t.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => { ws.onopen = r })
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.method === 'Runtime.exceptionThrown') console.log('PAGE ERROR:', m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result) }
  }
  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable')
  await send('Page.navigate', { url: URL })
  await sleep(1500)
  await evalJs(`new Promise(res=>{const r=indexedDB.deleteDatabase('wenzigongfang');r.onsuccess=r.onerror=r.onblocked=()=>res(1)})`)
  await send('Page.navigate', { url: URL })
  await waitFor(async () => await evalJs("!!document.querySelector('#doc-title')"))
  await evalJs("document.querySelector('#btn-new').click()")
  await sleep(400)
  await evalJs("document.querySelector('.cm-content').focus()")
  await send('Input.insertText', { text: '开头一段文字\n⟦IMG:cover.png⟧\n结尾一段文字' })
  await sleep(1200)

  // N2：选图添加
  await evalJs("document.querySelector('#stat-toc').click()")
  await sleep(300)
  await evalJs("document.querySelector('#tab-images').click()")
  await sleep(300)
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#image-input' })
  await send('DOM.setFileInputFiles', { files: [PNG], nodeId })
  await sleep(1800)
  // V1.12 起标记在编辑区被图片组件替代，改验组件与落盘正文
  const imgNames = await evalJs("[...document.querySelectorAll('.cm-inline-image')].map(e=>e.dataset.imgName)")
  check('N2 添加图片在正文渲染', imgNames.includes('_e2e_add.png'), imgNames.join(','))
  const savedText = await evalJs(`new Promise(res=>{const r=indexedDB.open('wenzigongfang');r.onsuccess=()=>{const g=r.result.transaction('docs').objectStore('docs').getAll();g.onsuccess=()=>res(g.result[0]?.content||'')}})`)
  check('N2 落盘正文仍是 IMG 标记', savedText.includes('⟦IMG:_e2e_add.png⟧'), savedText.slice(0, 200))
  const imgRows = await evalJs("document.querySelectorAll('#image-list .image-item').length")
  check('N2 图片面板出现新图', imgRows >= 2, String(imgRows))
  const imgHandles = await evalJs("document.querySelectorAll('#image-list .image-drag').length")
  check('A2 图片行渲染拖拽把手', imgHandles >= 2, String(imgHandles))

  // N5：注入一份旧备份，打开对比
  await evalJs(`new Promise((resolve) => {
    const req = indexedDB.open('wenzigongfang')
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(['docs','backups'],'readwrite')
      const g = tx.objectStore('docs').getAll()
      g.onsuccess = () => {
        const doc = g.result[0]
        tx.objectStore('backups').add({ docId: doc.id, title: doc.title, content: '旧版本第一行\\n旧版本第二行', format: doc.format, encoding: doc.encoding, raw: null, images: doc.images, createdAt: Date.now() })
        tx.oncomplete = () => resolve(doc.id)
      }
    }
  })`)
  await sleep(400)
  await evalJs("document.querySelector('#btn-close-toc').click()")
  await evalJs("document.querySelector('#btn-docs').click()")
  await sleep(300)
  await evalJs("document.querySelector('#btn-backups').click()")
  await waitFor(async () => (await evalJs("document.querySelectorAll('.backup-item').length")) > 0, 20, 250)
  const diffBtn = await evalJs("document.querySelectorAll('.backup-item-diff').length")
  check('N5 备份行出现对比按钮', diffBtn >= 1, String(diffBtn))
  await evalJs("document.querySelector('.backup-item-diff').click()")
  await sleep(500)
  const diffInfo = await evalJs("({ lines: document.querySelectorAll('#diff-view .diff-line').length, adds: document.querySelectorAll('#diff-view .diff-line.add').length, dels: document.querySelectorAll('#diff-view .diff-line.del').length, summary: document.querySelector('#diff-summary').textContent })")
  check('N5 对比视图渲染增删行', diffInfo.lines > 0 && diffInfo.adds > 0 && diffInfo.dels > 0, JSON.stringify(diffInfo))

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
}
main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(() => {
  try { ws && ws.close() } catch {}
  site.kill(); chrome.kill()
  try { fs.unlinkSync(PNG) } catch {}
  if (fail) process.exitCode = 1
})
