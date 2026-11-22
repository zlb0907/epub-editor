// 端到端冒烟测试：用 CDP 驱动 Chrome 验证 MVP 核心链路
import { spawn } from 'node:child_process'
import http from 'node:http'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9223
const URL = 'http://localhost:4173/'

function get(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path }, (res) => {
      let d = ''
      res.on('data', (c) => (d += c))
      res.on('end', () => resolve(JSON.parse(d)))
    }).on('error', reject)
  })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${PORT}`,
  '--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-cdp-profile',
  '--window-size=420,820', 'about:blank',
], { stdio: 'ignore' })

let ws, id = 0, pending = new Map()
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const msgId = ++id
    pending.set(msgId, { resolve, reject })
    ws.send(JSON.stringify({ id: msgId, method, params }))
  })
}

async function main() {
  let tabs
  for (let i = 0; i < 40; i++) {
    try { tabs = await get('/json'); if (tabs.length) break } catch {}
    await sleep(250)
  }
  const page = tabs.find((t) => t.type === 'page')
  ws = new (await import('node:worker_threads')).MessageChannel === undefined ? null : null
  // 用原生 WebSocket (Node 22 内置)
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id)
      pending.delete(m.id)
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)
    }
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.navigate', { url: URL })
  await sleep(2500)

  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.result?.description || ''))
    return r.result.value
  }

  const results = []
  const check = (name, cond, detail = '') => {
    results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
  }

  // 1. 页面标题
  const title = await evalJs('document.title')
  check('页面标题为文字工坊', title === '文字工坊', title)

  // 2. 编辑器初始化
  const hasEditor = await evalJs('!!document.querySelector(".cm-editor") && !!document.querySelector(".cm-content")')
  check('CodeMirror 编辑器已渲染', hasEditor)

  // 3. 输入文字 → 字数统计
  await evalJs(`
    (() => {
      const el = document.querySelector('.cm-content');
      el.focus();
    })()
  `)
  await send('Input.insertText', { text: '测试文档第一行\n\n这是第二段文字，用于验证字数统计。' })
  await sleep(400)
  const chars = await evalJs('document.querySelector("#stat-chars").textContent')
  const lines = await evalJs('document.querySelector("#stat-lines").textContent')
  check('字数统计更新', /\d+ 字/.test(chars) && parseInt(chars) > 0, chars)
  check('行数统计更新', /3 行/.test(lines), lines)

  // 4. 标题输入
  await evalJs(`
    (() => {
      const t = document.querySelector('#doc-title');
      t.value = '我的测试小说';
      t.dispatchEvent(new Event('input', { bubbles: true }));
    })()
  `)
  await sleep(1200) // 等自动保存

  // 5. 自动保存 → IndexedDB
  const saved = await evalJs(`
    new Promise((resolve) => {
      const req = indexedDB.open('wenzigongfang');
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('docs', 'readonly');
        const all = tx.objectStore('docs').getAll();
        all.onsuccess = () => resolve(all.result.map(d => ({title:d.title, len:(d.content||'').length})));
        all.onerror = () => resolve('ERR');
      };
      req.onerror = () => resolve('OPEN_ERR');
    })
  `)
  check('自动保存到 IndexedDB', Array.isArray(saved) && saved.some((d) => d.title === '我的测试小说' && d.len > 0), JSON.stringify(saved))

  // 6. 夜间模式
  await evalJs('document.querySelector("#btn-theme").click()')
  await sleep(200)
  const theme = await evalJs('document.documentElement.getAttribute("data-theme")')
  check('夜间模式切换', theme === 'dark', String(theme))

  // 7. 文档列表抽屉
  await evalJs('document.querySelector("#btn-docs").click()')
  await sleep(300)
  const drawerOpen = await evalJs('document.querySelector("#drawer").classList.contains("open")')
  const itemCount = await evalJs('document.querySelectorAll(".doc-item").length')
  check('文档抽屉打开', drawerOpen)
  check('文档列表有条目', itemCount >= 1, String(itemCount))

  console.log('\n===== MVP 端到端测试结果 =====')
  console.log(results.join('\n'))
  const failed = results.filter((r) => r.startsWith('FAIL'))
  console.log(`\n总计 ${results.length} 项，失败 ${failed.length} 项`)
  ws.close()
  chrome.kill()
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => {
  console.error('TEST ERROR:', e)
  try { chrome.kill() } catch {}
  process.exit(2)
})
