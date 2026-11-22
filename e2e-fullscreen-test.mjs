// 全屏编辑端到端测试
import { spawn } from 'node:child_process'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4190
const CDP_PORT = 9225
const URL = `http://localhost:${SITE_PORT}/`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const site = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
function get(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: CDP_PORT, path: p }, (res) => {
      let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve(JSON.parse(d)))
    }).on('error', reject)
  })
}
async function waitSite() {
  for (let i = 0; i < 40; i++) {
    try {
      const ok = await new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false)))
      if (ok) return
    } catch {}
    await sleep(250)
  }
  throw new Error('site fail')
}

async function main() {
  await waitSite()
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    `--remote-debugging-port=${CDP_PORT}`,
    '--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-fs',
    '--window-size=390,800', 'about:blank',
  ], { stdio: 'ignore' })
  let tabs
  for (let i = 0; i < 40; i++) { try { tabs = await get('/json'); if (tabs.length) break } catch {}; await sleep(250) }
  const page = tabs.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0, pending = new Map()
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result) }
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })) })
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.result?.description || ''))
    return r.result.value
  }

  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.navigate', { url: URL }); await sleep(2400)

  const results = []
  const check = (name, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)

  check('页面与编辑器正常', await evalJs('document.title === "文字工坊" && !!document.querySelector(".cm-editor")'))

  // 进入全屏
  const topbarH0 = await evalJs('document.querySelector(".topbar").getBoundingClientRect().height')
  check('初始有顶栏（外框存在）', topbarH0 > 0, String(topbarH0))
  await evalJs('document.querySelector("#btn-fullscreen").click()')
  await sleep(250)
  const isFs = await evalJs('document.body.classList.contains("fullscreen")')
  check('点全屏按钮进入全屏状态', isFs)
  const topbarDisp = await evalJs('getComputedStyle(document.querySelector(".topbar")).display')
  const docbarDisp = await evalJs('getComputedStyle(document.querySelector(".docbar")).display')
  const statusDisp = await evalJs('getComputedStyle(document.querySelector(".statusbar")).display')
  check('顶栏/标题栏/状态栏已隐藏', topbarDisp === 'none' && docbarDisp === 'none' && statusDisp === 'none', `${topbarDisp}/${docbarDisp}/${statusDisp}`)
  const fsToolbarDisp = await evalJs('getComputedStyle(document.querySelector("#fs-toolbar")).display')
  check('悬浮工具条可见', fsToolbarDisp === 'flex', fsToolbarDisp)
  const editorH = await evalJs('document.querySelector(".editor-wrap").getBoundingClientRect().height')
  const winH = await evalJs('window.innerHeight')
  check('编辑区占满屏幕', Math.abs(editorH - winH) < 3, `${editorH}/${winH}`)

  // 全屏下字号调节
  const fsFont0 = await evalJs('document.querySelector("#fs-font-size").textContent')
  await evalJs('document.querySelector("#fs-btn-plus").click()')
  await sleep(150)
  const fsFont1 = await evalJs('document.querySelector("#fs-font-size").textContent')
  check('全屏悬浮条字号可增大且与主控件同步', fsFont0 === '16' && fsFont1 === '18', `${fsFont0}->${fsFont1}`)
  const syncMain = await evalJs('document.querySelector("#font-size-value").textContent')
  check('主标题栏字号显示同步', syncMain === '18', syncMain)

  // 输入不中断
  await evalJs('(() => document.querySelector(".cm-content").focus())()')
  await send('Input.insertText', { text: '全屏模式下的正文输入测试' })
  await sleep(300)
  const chars = await evalJs('document.querySelector("#stat-chars").textContent')
  check('全屏下仍可输入（字数统计在后台更新）', /字/.test(chars), chars)

  // Esc 退出
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await sleep(250)
  check('Esc 退出全屏', await evalJs('!document.body.classList.contains("fullscreen")'))

  // 再进入，用悬浮退出按钮退出
  await evalJs('document.querySelector("#btn-fullscreen").click()')
  await sleep(200)
  await evalJs('document.querySelector("#fs-btn-exit").click()')
  await sleep(200)
  check('悬浮退出按钮可退出全屏', await evalJs('!document.body.classList.contains("fullscreen")'))

  // 再进入，用 Android 返回（history.back）退出
  await evalJs('document.querySelector("#btn-fullscreen").click()')
  await sleep(200)
  await evalJs('history.back()')
  await sleep(300)
  check('返回键(history.back) 退出全屏', await evalJs('!document.body.classList.contains("fullscreen")'))

  console.log('\n===== 全屏编辑测试结果 =====')
  console.log(results.join('\n'))
  const failed = results.filter((r) => r.startsWith('FAIL'))
  console.log(`\n总计 ${results.length} 项，失败 ${failed.length} 项`)
  ws.close(); chrome.kill(); site.kill()
  process.exit(failed.length ? 1 : 0)
}
main().catch((e) => { console.error('TEST ERROR:', e); try { chrome?.kill?.() } catch {}; try { site.kill() } catch {}; process.exit(2) })
