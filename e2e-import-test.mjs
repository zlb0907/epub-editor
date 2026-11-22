// 导入流程端到端测试：命名弹窗 + 自定义名称 + 导入后定位高亮 + 取消/回归
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4191
const PORT = 9227
const URL = `http://localhost:${SITE_PORT}/`
const TESTFILE = path.join(ROOT, '_e2e_import_sample.txt')
const TESTFILE2 = path.join(ROOT, '_e2e_import_sample2.txt')
const TESTFILE3 = path.join(ROOT, '_e2e_import_sample3.txt')
fs.writeFileSync(TESTFILE, '这是导入测试文件的正文内容AAA\n第二行BBB', 'utf8')
fs.writeFileSync(TESTFILE2, '第二个测试文件正文CCC', 'utf8')
fs.writeFileSync(TESTFILE3, '第三个测试文件正文DDD', 'utf8')

const site = spawn(NODE, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], {
  cwd: ROOT, stdio: 'ignore',
})
async function waitSite() {
  for (let i = 0; i < 40; i++) {
    try {
      const ok = await new Promise((res) => {
        http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => { res(r.statusCode === 200) }).on('error', () => res(false))
      })
      if (ok) return
    } catch {}
    await sleep(250)
  }
  throw new Error('vite preview 未能启动')
}
function get(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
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
  '--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-cdp-import',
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

async function setFileInput(file) {
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-input' })
  await send('DOM.setFileInputFiles', { files: [file], nodeId })
}

async function countDocs(evalJs) {
  return evalJs(`
    new Promise((resolve) => {
      const r = indexedDB.open('wenzigongfang');
      r.onsuccess = () => {
        const tx = r.result.transaction('docs', 'readonly');
        const a = tx.objectStore('docs').getAll();
        a.onsuccess = () => resolve(a.result.map(d => d.title));
        a.onerror = () => resolve([]);
      };
      r.onerror = () => resolve([]);
    })
  `)
}

async function main() {
  await waitSite()
  let tabs
  for (let i = 0; i < 40; i++) {
    try { tabs = await get('/json'); if (tabs.length) break } catch {}
    await sleep(250)
  }
  const page = tabs.find((t) => t.type === 'page')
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
  await send('DOM.enable')
  await send('Page.navigate', { url: URL })
  await sleep(2500)

  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.result?.description || ''))
    return r.result.value
  }

  const results = []
  const check = (name, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)

  // 清空数据库，从头开始
  await evalJs(`new Promise(res => { const r = indexedDB.deleteDatabase('wenzigongfang'); r.onsuccess = r.onerror = r.onblocked = () => res(1); })`)
  await sleep(300)
  await send('Page.navigate', { url: URL })
  await sleep(2200)

  // ---- 按钮文案 ----
  const openLabel = await evalJs('document.querySelector("#btn-open").textContent.trim()')
  check('顶栏按钮文案已改为「导入」', openLabel === '导入', openLabel)

  const baseCount = (await countDocs(evalJs)).length
  check('起始已有 1 篇默认文档', baseCount === 1, String(baseCount))

  // ---- 场景1：选文件 -> 弹命名框，预填原文件名 ----
  await setFileInput(TESTFILE)
  await sleep(900)
  const sheetOpen = await evalJs('document.querySelector("#import-sheet").classList.contains("open")')
  check('选文件后弹出命名框', sheetOpen)
  const prefilled = await evalJs('document.querySelector("#import-name").value')
  check('命名框预填原文件名（去扩展名）', prefilled === '_e2e_import_sample', prefilled)
  const hint = await evalJs('document.querySelector("#import-hint").textContent')
  check('提示含来源文件名与格式', hint.includes('_e2e_import_sample.txt') && hint.includes('TXT'), hint.slice(0, 60))
  const noDocYet = (await countDocs(evalJs)).length
  check('确认前不创建文档', noDocYet === baseCount, String(noDocYet))
  const focused = await evalJs('document.activeElement && document.activeElement.id')
  check('命名框输入框自动聚焦', focused === 'import-name', String(focused))

  // ---- 改名后确认 ----
  await evalJs(`(() => { const i=document.querySelector('#import-name'); i.value='我的自定义书名'; })()`)
  await evalJs('document.querySelector("#btn-import-confirm").click()')
  await sleep(1200)
  const afterTitles = await countDocs(evalJs)
  check('确认后用自定义名称创建文档', afterTitles.includes('我的自定义书名'), JSON.stringify(afterTitles))
  const docCount1 = afterTitles.length
  check('文档数量 +1', docCount1 === baseCount + 1, String(docCount1))
  const editorTitle = await evalJs('document.querySelector("#doc-title").value')
  check('编辑器标题栏显示自定义名称', editorTitle === '我的自定义书名', editorTitle)
  const drawerOpen = await evalJs('document.querySelector("#drawer").classList.contains("open")')
  check('导入后自动打开文档列表抽屉', drawerOpen)
  const imported = await evalJs('document.querySelectorAll(".doc-item.just-imported").length')
  check('新文档在列表中高亮', imported === 1, String(imported))
  const badge = await evalJs('document.querySelector(".imported-badge")?.textContent || ""')
  check('新文档带「刚导入」标记', badge === '刚导入', badge)
  const impToast = await evalJs('document.querySelector(".toast")?.textContent || ""')
  check('toast 含自定义名称与位置引导', impToast.includes('我的自定义书名') && impToast.includes('我的文档'), impToast)
  const bodyText = await evalJs('document.querySelector(".cm-content").textContent')
  check('导入正文正确载入编辑器', bodyText.includes('导入测试文件的正文内容AAA'), bodyText.slice(0, 30))

  // ---- 场景2：取消导入不创建文档 ----
  await evalJs('document.querySelector("#btn-close-drawer").click()')
  await sleep(200)
  await setFileInput(TESTFILE2)
  await sleep(800)
  const sheetOpen2 = await evalJs('document.querySelector("#import-sheet").classList.contains("open")')
  check('第二个文件也弹出命名框', sheetOpen2)
  await evalJs('document.querySelector("#btn-import-cancel").click()')
  await sleep(500)
  const titlesAfterCancel = await countDocs(evalJs)
  check('取消导入不创建文档', titlesAfterCancel.length === docCount1, String(titlesAfterCancel.length))
  const sheetClosed = await evalJs('!document.querySelector("#import-sheet").classList.contains("open")')
  check('取消后命名框关闭', sheetClosed)

  // ---- 场景3：回车确认 ----
  await setFileInput(TESTFILE3)
  await sleep(800)
  await evalJs(`(() => { const i=document.querySelector('#import-name'); i.value='回车导入书名'; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); })()`)
  await sleep(1200)
  const titlesAfterEnter = await countDocs(evalJs)
  check('回车键也能确认导入', titlesAfterEnter.includes('回车导入书名'), JSON.stringify(titlesAfterEnter))

  // ---- 回归：字号仍在 ----
  const fsCtrl = await evalJs('!!document.querySelector("#btn-font-plus")')
  check('字号控件仍在（回归）', fsCtrl)

  console.log('\n===== 导入流程端到端测试结果 =====')
  const out = results.join('\n')
  console.log(out)
  const failed = results.filter((r) => r.startsWith('FAIL'))
  console.log(`\n总计 ${results.length} 项，失败 ${failed.length} 项`)
  fs.writeFileSync(path.join(ROOT, 'e2e-import-result.json'), JSON.stringify({ results, failed: failed.length }, null, 2))
  try { ws.close() } catch {}
  chrome.kill(); site.kill()
  try { fs.unlinkSync(TESTFILE); fs.unlinkSync(TESTFILE2); fs.unlinkSync(TESTFILE3) } catch {}
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => {
  console.error('TEST ERROR:', e)
  try { chrome.kill() } catch {}
  try { site.kill() } catch {}
  process.exit(2)
})
