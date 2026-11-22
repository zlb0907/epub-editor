import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4197, PORT = 9233
const URL = `http://localhost:${SITE_PORT}/`
const site = spawn(NODE, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitSite() {
  for (let i = 0; i < 40; i++) {
    try { const ok = await new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false))); if (ok) return } catch {}
    await sleep(250)
  }
}
function get(p) { return new Promise((res, rej) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>res(JSON.parse(d))) }).on('error', rej)) }
const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-sandbox',`--remote-debugging-port=${PORT}`,'--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-cdp-shotadv','--window-size=420,820','about:blank'], { stdio: 'ignore' })
let ws, id=0, pending=new Map()
function send(method, params={}) { return new Promise((res, rej) => { const i=++id; pending.set(i,{res,rej}); ws.send(JSON.stringify({id:i,method,params})) }) }
async function main() {
  await waitSite()
  let tabs; for(let i=0;i<40;i++){try{tabs=await get('/json');if(tabs.length)break}catch{}await sleep(250)}
  const page=tabs.find(t=>t.type==='page'); ws=new WebSocket(page.webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r)
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const{res,rej}=pending.get(m.id);pending.delete(m.id);m.error?rej(new Error(JSON.stringify(m.error))):res(m.result)}}
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable')
  await send('Page.navigate',{url:URL}); await sleep(1800)
  const evalJs=async(expr)=>{const r=await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text);return r.result.value}
  const shot=async(name)=>{const r=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(ROOT,name),Buffer.from(r.data,'base64'));console.log('saved',name)}
  // 码字目标面板（预置一些数据让进度环好看）
  await evalJs(`(() => { localStorage.setItem('wzgf-goal-target','2000');
     const log={'2026-11-20':1280,'2026-11-19':2100,'2026-11-18':800,'2026-11-17':1650,'2026-11-16':2300,'2026-11-15':950,'2026-11-14':1400};
     localStorage.setItem('wzgf-goal-log',JSON.stringify(log)); })()`)
  await evalJs('document.querySelector("#stat-goal").click()')
  await sleep(600)
  await shot('preview-goal.png')
  await evalJs('document.querySelector("#btn-close-goal").click()')
  await sleep(300)
  // 查找面板
  await evalJs(`(() => { const v=document.querySelector('.cm-content'); v.focus();
     document.execCommand('insertText', false, '\\n这是一段用于演示查找替换功能的正文内容。\\n查找可以高亮所有匹配的关键词。'); })()`)
  await sleep(400)
  await evalJs('document.querySelector("#btn-find").click()')
  await sleep(400)
  await evalJs('document.querySelector(".cm-search input").focus()')
  await send('Input.insertText',{text:'查找'})
  await sleep(200)
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await sleep(500)
  await shot('preview-find.png')
  try{ws.close()}catch{}; chrome.kill(); site.kill(); process.exit(0)
}
main().catch(e=>{console.error(e);chrome.kill();site.kill();process.exit(2)})
