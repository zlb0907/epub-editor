// V1.17 敏感词检测 UI：顶栏 🛠 → 面板 → 内置词扫描 / 自定义词 / 点结果跳转定位
import { spawn } from 'node:child_process'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const SITE_PORT = 4231, PORT = 9261
const URL = `http://localhost:${SITE_PORT}/`
const profile = path.join(os.tmpdir(), 'wzgf-v117-sensitive')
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

  // 清空本机词表，保证可重复运行
  await evalJs("localStorage.removeItem('wzgf-sensitive-custom'); location.reload()")
  await sleep(1400)
  await waitFor(async () => await evalJs("document.querySelectorAll('.editor-tab').length") > 0)

  check('顶栏有敏感词按钮', await evalJs("!!document.querySelector('.topbar #btn-tools')"))
  check('面板存在且初始关闭', await evalJs("!!document.querySelector('#tools-sheet') && !document.querySelector('#tools-sheet').classList.contains('open')"))
  check('面板无朗读 Tab（已删除）', await evalJs("!document.querySelector('#tab-tts') && !document.querySelector('#tools-tts-pane')"))

  await evalJs("document.querySelector('#btn-tools').click()")
  await sleep(350)
  check('点按钮打开面板', await evalJs("document.querySelector('#tools-sheet').classList.contains('open')"))
  check('显示遮罩', await evalJs("document.querySelector('[data-role=tools-mask]').classList.contains('show')"))
  check('默认启用内置词表', await evalJs("document.querySelector('#sensitive-builtin').checked === true"))
  check('无自定义词时显示空提示', await evalJs("document.querySelector('#sensitive-custom').textContent.includes('暂无自定义词')"))

  // 写入含内置词的正文并扫描（用 CodeMirror 的真实 dispatch）
  await evalJs("document.querySelector('#btn-close-tools').click()")
  await sleep(250)
  await evalJs("(function(){const v=document.querySelector('.cm-content');v.focus();document.execCommand('insertText',false,'这是赌博内容');})()")
  await sleep(900)
  await evalJs("document.querySelector('#btn-tools').click()")
  await sleep(350)
  check('扫描结果命中赌博', await evalJs("document.querySelector('#sensitive-results').textContent.includes('赌博')"))
  check('统计显示命中数', await evalJs("/命中\\s*\\d+\\s*个词/.test(document.querySelector('#sensitive-summary').textContent)"))
  check('结果显示分类标签', await evalJs("!!document.querySelector('.sensitive-cat')"))

  // 添加自定义词
  await evalJs("document.querySelector('#sensitive-input').value='暗号XYZ'; document.querySelector('#btn-sensitive-add').click()")
  await sleep(250)
  check('自定义词出现在芯片列表', await evalJs("document.querySelector('#sensitive-custom').textContent.includes('暗号XYZ')"))
  check('自定义词已存 localStorage', await evalJs("(JSON.parse(localStorage.getItem('wzgf-sensitive-custom'))||[]).includes('暗号XYZ')"))

  // 关闭内置词表后应无命中（正文只有赌博，自定义词不在正文）
  await evalJs("document.querySelector('#sensitive-builtin').click()")
  await sleep(250)
  check('关内置词表后无命中', await evalJs("document.querySelector('#sensitive-results').textContent.trim()==='' || document.querySelector('#sensitive-summary').textContent.includes('未发现敏感词')"))

  // 点结果跳转定位：重新开内置词表，点第一条
  await evalJs("document.querySelector('#sensitive-builtin').click()")
  await sleep(250)
  check('跳转前面板打开', await evalJs("document.querySelector('#tools-sheet').classList.contains('open')"))
  await evalJs("document.querySelector('.sensitive-item').click()")
  await sleep(350)
  check('点结果后面板关闭', await evalJs("!document.querySelector('#tools-sheet').classList.contains('open')"))
  check('正文选中了命中词', await evalJs("window.getSelection && document.querySelector('.cm-content').textContent.includes('赌博')"))

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  await ws.close(); site.kill(); chrome.kill()
  process.exit(fail ? 1 : 0)
}
main().catch(async (e) => { console.error(e); site.kill(); chrome.kill(); process.exit(1) })
