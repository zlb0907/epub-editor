// V1.15 UI：公众号排版面板 / 主题切换 / 字号行距 / 预览 / 图片清单 / 复制桥接
import { spawn } from 'node:child_process'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const SITE_PORT = 4223, PORT = 9253
const URL = `http://localhost:${SITE_PORT}/`
const profile = path.join(os.tmpdir(), 'wzgf-v115-wechat')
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
  ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((r) => { ws.onopen = r })
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result) }
  }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.navigate', { url: URL })
  await sleep(1400)
  await evalJs("localStorage.clear()")
  await send('Page.reload', { ignoreCache: true })
  await sleep(1400)
  await waitFor(async () => await evalJs("document.querySelectorAll('.editor-tab').length") > 0)

  check('顶栏有公众号按钮', await evalJs("!!document.querySelector('.topbar #btn-wechat')"))
  check('排版面板存在且初始关闭', await evalJs("!!document.querySelector('#wechat-sheet') && !document.querySelector('#wechat-sheet').classList.contains('open')"))

  // 写入带标题与图片的正文
  await evalJs(`(()=>{const v=window.__cmView||null;return !!v})()`)
  await evalJs("document.querySelector('#btn-new').click()")
  await sleep(300)
  await evalJs("document.querySelector('#doc-title').value='测试文章';document.querySelector('.cm-content').focus()")
  await send('Input.insertText', { text: '# 标题一\n\n正文 **加粗**\n\n⟦IMG:测试图.png⟧\n\n> 引用内容\n\n⟦VOL:卷一⟧\n\n⟦CH:第二章⟧' })
  await sleep(300)

  await evalJs("window.EpubEditor = { copyHtml(h,p){ window.__copied=[h,p]; return 'ok' } }")
  await evalJs("document.querySelector('#btn-wechat').click()")
  await sleep(400)
  check('点按钮打开排版面板', await evalJs("document.querySelector('#wechat-sheet').classList.contains('open')"))
  check('三套主题渲染', await evalJs("document.querySelectorAll('.wechat-theme').length===3"))
  check('预览区有内联样式内容', await evalJs("document.querySelector('#wechat-preview').innerHTML.includes('style=')"))
  check('预览无 class 属性', await evalJs("!/\sclass=/.test(document.querySelector('#wechat-preview').innerHTML)"))
  check('图片清单显示1张', await evalJs("document.querySelector('#wechat-img-count').textContent==='1' && document.querySelector('#wechat-images').textContent.includes('测试图.png')"))
  check('标题开关存在且默认关闭', await evalJs("!!document.querySelector('#wechat-title-toggle') && !document.querySelector('#wechat-title-toggle').checked"))
  check('预览不含文档标题', await evalJs("!document.querySelector('#wechat-preview').textContent.includes('测试文章')"))
  check('卷章标记转成标题', await evalJs("(()=>{const t=document.querySelector('#wechat-preview').textContent;return t.includes('卷一')&&t.includes('第二章')&&!t.includes('⟦CH:')})()"))
  await evalJs("(()=>{const c=document.querySelector('#wechat-title-toggle');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))})()")
  await sleep(250)
  check('勾选后标题进入预览', await evalJs("document.querySelector('#wechat-preview').textContent.includes('测试文章')"))

  // 切主题
  await evalJs("document.querySelector('[data-theme=green]').click()")
  await sleep(250)
  check('切墨绿主题生效', await evalJs("document.querySelector('[data-theme=green]').classList.contains('active') && document.querySelector('#wechat-preview').innerHTML.includes('#1f6b4f')"))

  // 调字号
  await evalJs("(()=>{const e=document.querySelector('#wechat-font');e.value='18';e.dispatchEvent(new Event('input',{bubbles:true}))})()")
  await sleep(250)
  check('字号调整生效', await evalJs("document.querySelector('#wechat-font-val').textContent==='18' && document.querySelector('#wechat-preview').innerHTML.includes('font-size:18px')"))

  // 复制
  await evalJs("document.querySelector('#btn-wechat-copy').click()")
  await sleep(300)
  check('复制桥接被调用', await evalJs("window.__copied && window.__copied.length===2 && window.__copied[0].includes('style=')"))
  check('复制纯文本兜底参数存在', await evalJs("typeof window.__copied[1]==='string' && window.__copied[1].includes('加粗')"))
  check('复制成功提示', await evalJs("document.querySelector('#wechat-msg').textContent.includes('已复制')"))

  await evalJs("document.querySelector('#btn-close-wechat').click()")
  await sleep(250)
  check('关闭按钮收起面板', await evalJs("!document.querySelector('#wechat-sheet').classList.contains('open')"))

  // 偏好持久化：改动后刷新页面应恢复
  await evalJs("document.querySelector('#btn-wechat').click()")
  await sleep(300)
  await evalJs("(()=>{const e=document.querySelector('#wechat-lh');e.value='20';e.dispatchEvent(new Event('input',{bubbles:true}))})()")
  await sleep(200)
  check('配置写入 localStorage', await evalJs("(()=>{const c=JSON.parse(localStorage.getItem('wzgf_wechat_cfg')||'{}');return c.theme==='green'&&c.fontSize===18&&Math.abs(c.lineHeight-2)<0.001&&c.includeTitle===true})()"))
  await send('Page.reload', { ignoreCache: true })
  await sleep(1500)
  await waitFor(async () => await evalJs("document.querySelectorAll('.editor-tab').length") > 0)
  await evalJs("document.querySelector('#btn-wechat').click()")
  await sleep(400)
  check('刷新后主题恢复', await evalJs("document.querySelector('[data-theme=green]').classList.contains('active')"))
  check('刷新后字号行距恢复', await evalJs("document.querySelector('#wechat-font').value==='18' && document.querySelector('#wechat-lh').value==='20' && document.querySelector('#wechat-font-val').textContent==='18' && document.querySelector('#wechat-lh-val').textContent==='2.00'"))
  check('刷新后标题开关恢复', await evalJs("document.querySelector('#wechat-title-toggle').checked"))

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  await ws.close(); site.kill(); chrome.kill()
  process.exit(fail ? 1 : 0)
}
main().catch(async (e) => { console.error(e); site.kill(); chrome.kill(); process.exit(1) })
