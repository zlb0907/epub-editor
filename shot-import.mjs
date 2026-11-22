// 生成导入命名框截图
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4192
const PORT = 9228
const URL = `http://localhost:${SITE_PORT}/`
const SAMPLE = path.join(ROOT, '_shot_sample.txt')
fs.writeFileSync(SAMPLE, '这是导入样例文件的正文内容\n用来展示命名弹窗', 'utf8')

const site = spawn(NODE, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitSite() {
  for (let i = 0; i < 40; i++) {
    try { const ok = await new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false))); if (ok) return } catch {}
    await sleep(250)
  }
}
function get(p) { return new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => { let d=''; res.on('data',c=>d+=c); res.on('end',()=>resolve(JSON.parse(d))) }).on('error', reject)) }
const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-sandbox',`--remote-debugging-port=${PORT}`,'--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-cdp-shot-import','--window-size=420,820','about:blank'], { stdio: 'ignore' })
let ws, id=0, pending=new Map()
function send(method, params={}) { return new Promise((resolve,reject)=>{ const mi=++id; pending.set(mi,{resolve,reject}); ws.send(JSON.stringify({id:mi,method,params})) }) }

async function main() {
  await waitSite()
  let tabs
  for (let i=0;i<40;i++){ try{ tabs=await get('/json'); if(tabs.length)break }catch{} await sleep(250) }
  const page = tabs.find(t=>t.type==='page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise(r=>ws.onopen=r)
  ws.onmessage = (e)=>{ const m=JSON.parse(e.data); if(m.id&&pending.has(m.id)){ const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result) } }
  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 820, deviceScaleFactor: 1, mobile: true })
  await send('Page.navigate', { url: URL })
  await sleep(2200)
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-input' })
  await send('DOM.setFileInputFiles', { files: [SAMPLE], nodeId })
  await sleep(900)
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(ROOT, 'preview-import.png'), Buffer.from(shot.data, 'base64'))
  console.log('screenshot saved')
  try{ws.close()}catch{}
  chrome.kill(); site.kill()
  try{fs.unlinkSync(SAMPLE)}catch{}
  process.exit(0)
}
main().catch(e=>{ console.error(e); try{chrome.kill()}catch{}; try{site.kill()}catch{}; process.exit(1) })
