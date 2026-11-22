import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4195, PORT = 9231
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
const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-sandbox',`--remote-debugging-port=${PORT}`,'--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-cdp-diag','--window-size=420,820','about:blank'], { stdio: 'ignore' })
let ws, id=0, pending=new Map()
function send(method, params={}) { return new Promise((res, rej) => { const i=++id; pending.set(i,{res,rej}); ws.send(JSON.stringify({id:i,method,params})) }) }
async function main() {
  await waitSite()
  let tabs; for(let i=0;i<40;i++){try{tabs=await get('/json');if(tabs.length)break}catch{}await sleep(250)}
  const page=tabs.find(t=>t.type==='page'); ws=new WebSocket(page.webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r)
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const{res,rej}=pending.get(m.id);pending.delete(m.id);m.error?rej(new Error(JSON.stringify(m.error))):res(m.result)}}
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable')
  await send('Page.navigate',{url:URL}); await sleep(1500)
  const evalJs=async(expr)=>{const r=await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text+' '+(r.result?.description||''));return r.result.value}
  // 在当前默认文档里输入关键词
  await evalJs(`(() => { const v=document.querySelector('.cm-content'); v.focus();
     document.execCommand('insertText', false, '测试关键词孙悟空的手工输入内容'); })()`)
  await sleep(500)
  console.log('正文:', await evalJs('document.querySelector(".cm-content").textContent'))
  // 打开搜索
  await evalJs('document.querySelector("#btn-find").click()')
  await sleep(400)
  console.log('搜索面板HTML:', await evalJs('document.querySelector(".cm-search")?.outerHTML?.slice(0,800)'))
  await evalJs('document.querySelector(".cm-search input").focus()')
  await send('Input.insertText',{text:'孙悟空'})
  await sleep(800)
  console.log('输入框值:', await evalJs('document.querySelector(".cm-search input")?.value'))
  console.log('匹配数:', await evalJs('document.querySelectorAll(".cm-searchMatch").length'))
  console.log('selected匹配:', await evalJs('document.querySelectorAll(".cm-searchMatch-selected").length'))
  // 按回车看看
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await sleep(500)
  console.log('回车后匹配数:', await evalJs('document.querySelectorAll(".cm-searchMatch").length'))
  console.log('所有 .cm-searchMatch class 元素:', await evalJs('[...document.querySelectorAll("[class*=searchMatch]")].slice(0,5).map(e=>e.className)'))
  try{ws.close()}catch{}; chrome.kill(); site.kill(); process.exit(0)
}
main().catch(e=>{console.error(e);chrome.kill();site.kill();process.exit(2)})
