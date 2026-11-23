// V1.14 UI：抽屉「建议」按钮 → 输入面板 → 原生桥接提交（用 mock 模拟 window.EpubEditor）
import { spawn } from 'node:child_process'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const SITE_PORT = 4221, PORT = 9251
const URL = `http://localhost:${SITE_PORT}/`
const profile = path.join(os.tmpdir(), 'wzgf-v114-suggest')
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
  await waitFor(async () => await evalJs("document.querySelectorAll('.editor-tab').length") > 0)

  check('抽屉有「建议」按钮', await evalJs("!!document.querySelector('.drawer-head #btn-suggest')"))
  check('建议面板存在且初始关闭', await evalJs("!!document.querySelector('#suggest-sheet') && !document.querySelector('#suggest-sheet').classList.contains('open')"))

  // 模拟原生桥接（真机由 MainActivity 注入）
  await evalJs("window.EpubEditor = { submitSuggestion(t,c){ window.__calls=(window.__calls||[]); window.__calls.push([t,c]); return 'ok' } }")

  await evalJs("document.querySelector('#btn-suggest').click()")
  await sleep(350)
  check('点建议打开抽屉面板', await evalJs("document.querySelector('#suggest-sheet').classList.contains('open')"))
  check('点建议显示遮罩', await evalJs("document.querySelector('[data-role=suggest-mask]').classList.contains('show')"))

  // 太短不提交
  await evalJs("document.querySelector('#suggest-text').value='短'; document.querySelector('#btn-suggest-submit').click()")
  await sleep(200)
  check('少于4字不提交', await evalJs("!window.__calls || window.__calls.length===0"))

  // 正常提交
  await evalJs("document.querySelector('#suggest-text').value='希望增加夜间自动切换'; document.querySelector('#suggest-contact').value='a@b.com'; document.querySelector('#btn-suggest-submit').click()")
  await sleep(350)
  check('桥接被调用一次且参数正确', await evalJs("window.__calls && window.__calls.length===1 && window.__calls[0][0]==='希望增加夜间自动切换' && window.__calls[0][1]==='a@b.com'"))
  check('提交成功提示', await evalJs("document.querySelector('#suggest-msg').textContent.includes('提交成功')"))
  check('提交后清空输入', await evalJs("document.querySelector('#suggest-text').value==='' && document.querySelector('#suggest-contact').value===''"))

  // 关闭
  await evalJs("document.querySelector('#btn-close-suggest').click()")
  await sleep(250)
  check('关闭按钮收起建议面板', await evalJs("!document.querySelector('#suggest-sheet').classList.contains('open')"))

  // 桥接失败提示
  await evalJs("window.EpubEditor.submitSuggestion=()=>'提交太频繁，请一小时后再试'")
  await evalJs("document.querySelector('#btn-suggest').click()")
  await sleep(200)
  await evalJs("document.querySelector('#suggest-text').value='这是一条会被拒绝的建议'; document.querySelector('#btn-suggest-submit').click()")
  await sleep(300)
  check('桥接失败时显示服务端原因', await evalJs("document.querySelector('#suggest-msg').textContent.includes('提交太频繁')"))
  check('失败后按钮恢复可点', await evalJs("!document.querySelector('#btn-suggest-submit').disabled"))

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  await ws.close(); site.kill(); chrome.kill()
  process.exit(fail ? 1 : 0)
}
main().catch(async (e) => { console.error(e); site.kill(); chrome.kill(); process.exit(1) })
