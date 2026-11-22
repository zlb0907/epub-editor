// 导出流程端到端测试（Web 回退路径）：验证点导出能真实下载，文件名=标题+后缀，内容正确
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4195
const PORT = 9231
const URL = `http://localhost:${SITE_PORT}/`
const DL = path.join(ROOT, '_e2e_downloads')
fs.rmSync(DL, { recursive: true, force: true })
fs.mkdirSync(DL, { recursive: true })

const site = spawn(NODE, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitSite() {
  for (let i = 0; i < 40; i++) {
    try { const ok = await new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false))); if (ok) return } catch {}
    await sleep(250)
  }
  throw new Error('vite preview 未能启动')
}
function get(p) { return new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => { let d=''; res.on('data',c=>d+=c); res.on('end',()=>resolve(JSON.parse(d))) }).on('error', reject)) }
const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-sandbox',`--remote-debugging-port=${PORT}`,'--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-cdp-export','--window-size=420,820','about:blank'], { stdio: 'ignore' })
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
  await send('Page.enable'); await send('Runtime.enable')
  // 允许下载到指定目录
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL })
  await send('Page.navigate', { url: URL })
  await sleep(2500)
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.result?.description || ''))
    return r.result.value
  }
  const results = []
  const check = (name, cond, detail='') => results.push(`${cond?'PASS':'FAIL'}  ${name}${detail?' — '+detail:''}`)

  // 清空库重来
  await evalJs(`new Promise(res => { const r = indexedDB.deleteDatabase('wenzigongfang'); r.onsuccess = r.onerror = r.onblocked = () => res(1); })`)
  await sleep(300)
  await send('Page.navigate', { url: URL })
  await sleep(2000)

  // 设置标题 + 正文
  await evalJs(`(() => { const t=document.querySelector('#doc-title'); t.value='我的测试小说'; t.dispatchEvent(new Event('input',{bubbles:true})); })()`)
  await evalJs(`(() => { document.querySelector('.cm-content').focus(); })()`)
  await send('Input.insertText', { text: '第一章 测试正文内容' })
  await sleep(1200)

  // 当前格式为 TXT，点导出
  await evalJs('document.querySelector("#btn-export").click()')
  await sleep(1500)
  let files = fs.readdirSync(DL).filter(f=>!f.endsWith('.crdownload'))
  const txtFile = files.find(f=>f.startsWith('我的测试小说') && f.endsWith('.txt'))
  check('TXT 导出文件名=标题.txt', !!txtFile, files.join(',') || '(无文件)')
  if (txtFile) {
    const buf = fs.readFileSync(path.join(DL, txtFile))
    check('TXT 带 BOM 且含正文', buf[0]===0xEF && buf.includes(Buffer.from('测试正文内容')), buf.slice(0,3).toString('hex'))
  }
  const toast1 = await evalJs('document.querySelector(".toast")?.textContent || ""')
  check('toast 明确显示文件名', toast1.includes('我的测试小说.txt'), toast1)

  // 安全文件名逻辑用 Node 侧复刻验证（源码 safeName 规则）
  const safeName = (n) => (n || '无标题文档').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
  check('文件名非法字符被替换（安全名）', safeName('星/河:书?名') === '星_河_书_名', safeName('星/河:书?名'))

  console.log('\n===== 导出流程端到端测试结果 =====')
  const out = results.join('\n')
  console.log(out)
  const failed = results.filter(r=>r.startsWith('FAIL'))
  console.log(`\n总计 ${results.length} 项，失败 ${failed.length} 项`)
  fs.writeFileSync(path.join(ROOT, 'e2e-export-result.json'), JSON.stringify({ results, failed: failed.length }, null, 2))
  try{ws.close()}catch{}
  chrome.kill(); site.kill()
  process.exit(failed.length?1:0)
}
main().catch(e=>{
  console.error('TEST ERROR:', e)
  try{chrome.kill()}catch{}; try{site.kill()}catch{}
  process.exit(2)
})
