import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4191, CDP_PORT = 9226
const URL = `http://localhost:${SITE_PORT}/`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const site = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
function get(p) { return new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: CDP_PORT, path: p }, (res) => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(JSON.parse(d))) }).on('error', reject)) }
async function waitSite() { for (let i = 0; i < 40; i++) { try { const ok = await new Promise(res => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, r => res(r.statusCode === 200)).on('error', () => res(false))); if (ok) return } catch {} await sleep(250) } throw new Error('site fail') }
async function main() {
  await waitSite()
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${CDP_PORT}`, '--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-shotfs', '--window-size=390,800', 'about:blank'], { stdio: 'ignore' })
  let tabs; for (let i = 0; i < 40; i++) { try { tabs = await get('/json'); if (tabs.length) break } catch {} await sleep(250) }
  const page = tabs.find(t => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r)
  let id = 0, pending = new Map()
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { resolve } = pending.get(m.id); pending.delete(m.id); resolve(m.result) } }
  const send = (method, params = {}) => new Promise(resolve => { const i = ++id; pending.set(i, { resolve }); ws.send(JSON.stringify({ id: i, method, params })) })
  const evalJs = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.navigate', { url: URL }); await sleep(2400)
  await evalJs(`(() => document.querySelector('.cm-content').focus())()`)
  await send('Input.insertText', { text: '第一章　初入江湖\n\n山风拂过竹林，发出沙沙的声响。少年背着行囊，踏上了未知的旅途。前路漫漫，唯有坚持。' })
  await sleep(300)
  await evalJs(`document.querySelector('#btn-fullscreen').click()`)
  await sleep(350)
  // 让悬浮条保持 show 状态便于截图
  await evalJs(`document.querySelector('#fs-toolbar').classList.add('show')`)
  await sleep(150)
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  fs.writeFileSync(path.join(ROOT, 'preview-fullscreen.png'), Buffer.from(shot.data, 'base64'))
  console.log('saved'); ws.close(); chrome.kill(); site.kill(); process.exit(0)
}
main().catch(e => { console.error(e); try { site.kill() } catch {}; process.exit(1) })
