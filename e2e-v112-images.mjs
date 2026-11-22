// V1.12 浏览器回归：正文内看图 / 点开放大 / 相册替换 / 相册选封面 / 缺图占位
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
const profile = path.join(os.tmpdir(), 'wzgf-v112-images')
fs.rmSync(profile, { recursive: true, force: true })

// 三张不同颜色的 1x1 PNG，用来确认替换后 src 真的变了
const A = path.join(ROOT, '_e2e_v112_a.png')
const B = path.join(ROOT, '_e2e_v112_b.png')
const C = path.join(ROOT, '_e2e_v112_c.png')
fs.writeFileSync(A, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64'))
fs.writeFileSync(B, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNg2MIAAAFsALURRL1oAAAAAElFTkSuQmCC', 'base64'))
fs.writeFileSync(C, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC', 'base64'))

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
async function setFile(selector, file) {
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
  await send('DOM.setFileInputFiles', { files: [file], nodeId })
}
const widgetInfo = () => evalJs(`(() => {
  const els = [...document.querySelectorAll('.cm-inline-image')]
  return { n: els.length, names: els.map(e => e.dataset.imgName),
    srcs: els.map(e => e.querySelector('img')?.src || ''), missing: els.filter(e => e.classList.contains('is-missing')).length }
})()`)
let pass = 0, fail = 0
const check = (name, cond, detail = '') => { if (cond) { pass++; console.log('PASS:', name) } else { fail++; console.log('FAIL:', name, detail) } }

async function main() {
  await waitFor(async () => new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false))))
  const tabs = await waitFor(async () => { const t = await get('/json'); return t.length ? t : null })
  ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((r) => { ws.onopen = r })
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.method === 'Runtime.exceptionThrown') console.log('PAGE ERROR:', m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result) }
  }
  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable')
  await send('Page.navigate', { url: URL })
  await sleep(1400)
  await evalJs(`new Promise(res=>{const r=indexedDB.deleteDatabase('wenzigongfang');r.onsuccess=r.onerror=r.onblocked=()=>res(1)})`)
  await send('Page.navigate', { url: URL })
  await waitFor(async () => await evalJs("!!document.querySelector('#doc-title')"))
  await evalJs("document.querySelector('#btn-new').click()")
  await sleep(400)
  await evalJs("document.querySelector('.cm-content').focus()")
  await send('Input.insertText', { text: '开头一段\n结尾一段' })
  await sleep(300)

  // 1. 添加图片 → 正文里直接看到图
  await evalJs("document.querySelector('#stat-toc').click()")
  await sleep(250)
  await evalJs("document.querySelector('#tab-images').click()")
  await sleep(250)
  await setFile('#image-input', A)
  await waitFor(async () => (await widgetInfo()).n >= 1)
  let w = await widgetInfo()
  check('V1.12 正文内渲染图片', w.n === 1 && w.srcs[0].startsWith('data:image/'), JSON.stringify(w))
  check('图片仍用原文件名标记', w.names[0] === '_e2e_v112_a.png', JSON.stringify(w.names))

  // 2. 点图放大 / 关闭
  await evalJs("document.querySelector('.cm-inline-image').click()")
  await sleep(200)
  const viewer = await evalJs("({open: !document.querySelector('#image-viewer').hidden, src: document.querySelector('#viewer-img').src.slice(0,30)})")
  check('点正文图片打开大图预览', viewer.open && viewer.src.startsWith('data:image/'), JSON.stringify(viewer))
  await evalJs("document.querySelector('#viewer-close').click()")
  await sleep(150)
  check('关闭预览', await evalJs("document.querySelector('#image-viewer').hidden"))

  // 3. 从相册替换：文件名不变、src 改变、正文标记数不变
  const before = (await widgetInfo()).srcs[0]
  await evalJs("document.querySelector('[data-act=\"img-replace\"]').click()")
  await sleep(150)
  await setFile('#image-input', B)
  await sleep(1600)
  w = await widgetInfo()
  check('替换后仍是同一张（同文件名）', w.n === 1 && w.names[0] === '_e2e_v112_a.png', JSON.stringify(w))
  check('替换后图片数据已改变', w.srcs[0] !== before, 'src unchanged')

  // 4. 从相册选封面：不往正文插标记
  await evalJs("document.querySelector('#tab-meta').click()")
  await sleep(200)
  await evalJs("document.querySelector('#btn-cover-add').click()")
  await sleep(150)
  await setFile('#image-input', C)
  await sleep(1600)
  const cover = await evalJs("document.querySelector('#meta-cover').value")
  check('相册选图设为封面', cover === '_e2e_v112_c.png', cover)
  w = await widgetInfo()
  check('选封面不插入正文标记', w.n === 1, JSON.stringify(w))

  // 5. 缺图占位 + 点击补图入口
  await evalJs("document.querySelector('#btn-close-toc').click()")
  await sleep(200)
  await evalJs("document.querySelector('.cm-content').focus()")
  await send('Input.insertText', { text: '\n⟦IMG:ghost.png⟧' })
  await waitFor(async () => (await widgetInfo()).missing >= 1)
  w = await widgetInfo()
  check('缺图显示占位', w.missing === 1 && w.names.includes('ghost.png'), JSON.stringify(w))
  await evalJs(`[...document.querySelectorAll('.cm-inline-image')].find(e=>e.dataset.imgName==='ghost.png').click()`)
  await sleep(200)
  const missingViewer = await evalJs("({open: !document.querySelector('#image-viewer').hidden, hint: !document.querySelector('#viewer-missing').hidden})")
  check('点缺图可打开补图入口', missingViewer.open && missingViewer.hint, JSON.stringify(missingViewer))

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
}
main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(() => {
  try { ws && ws.close() } catch {}
  site.kill(); chrome.kill()
  for (const f of [A, B, C]) try { fs.unlinkSync(f) } catch {}
})
