// 三大功能端到端测试：EPUB 多章+图片 / 码字目标 / 查找替换
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4193
const PORT = 9229
const URL = `http://localhost:${SITE_PORT}/`
const DL = path.join(ROOT, '_e2e_adv_downloads')
const EPUB = path.join(ROOT, '_e2e_adv_book.epub')
fs.rmSync(DL, { recursive: true, force: true })
fs.mkdirSync(DL, { recursive: true })

// 构造多章 + 图片 EPUB
async function makeEpub() {
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.folder('META-INF').file('container.xml', `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`)
  const o = zip.folder('OEBPS')
  o.file('content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><manifest>
  <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  <item id="c1" href="Text/c1.xhtml" media-type="application/xhtml+xml"/>
  <item id="c2" href="Text/c2.xhtml" media-type="application/xhtml+xml"/>
  </manifest><spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/></spine></package>`)
  o.file('toc.ncx', `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>
  <navPoint id="a"><navLabel><text>序章</text></navLabel><content src="Text/c1.xhtml"/></navPoint>
  <navPoint id="b"><navLabel><text>第一章</text></navLabel><content src="Text/c2.xhtml"/></navPoint>
  </navMap></ncx>`)
  o.folder('Text').file('c1.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><p>序章正文，关键词孙悟空出现在这里。</p></body></html>`)
  o.folder('Text').file('c2.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><p>第一章正文，继续讲故事。<img src="../Images/pic.png"/></p></body></html>`)
  o.folder('Images').file('pic.png', new Uint8Array([137,80,78,71,13,10,26,10,1,2,3]), { compression: 'STORE' })
  const buf = await zip.generateAsync({ type: 'nodebuffer' })
  fs.writeFileSync(EPUB, buf)
}
await makeEpub()

const site = spawn(NODE, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitSite() {
  for (let i = 0; i < 40; i++) {
    try {
      const ok = await new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false)))
      if (ok) return
    } catch {}
    await sleep(250)
  }
  throw new Error('vite preview 未启动')
}
function get(p) {
  return new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
    let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve(JSON.parse(d)))
  }).on('error', reject))
}
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${PORT}`,
  '--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-cdp-adv',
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

async function main() {
  await waitSite()
  let tabs
  for (let i = 0; i < 40; i++) { try { tabs = await get('/json'); if (tabs.length) break } catch {} await sleep(250) }
  const page = tabs.find((t) => t.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id)
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)
    }
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('DOM.enable')
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL })
  await send('Page.navigate', { url: URL })
  await sleep(2500)
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.result?.description || ''))
    return r.result.value
  }
  const results = []
  const check = (name, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)

  // 清库重来
  await evalJs(`new Promise(res => { const r = indexedDB.deleteDatabase('wenzigongfang'); r.onsuccess = r.onerror = r.onblocked = () => res(1); })`)
  await sleep(300)
  await send('Page.navigate', { url: URL })
  await sleep(2200)

  // ===== 功能1：EPUB 多章 + 图片导入 =====
  await setFileInput(EPUB)
  await sleep(1400)
  const bodyText = await evalJs('document.querySelector(".cm-content").textContent')
  check('EPUB 导入含章节标记', bodyText.includes('⟦CH:序章⟧') && bodyText.includes('⟦CH:第一章⟧'), bodyText.slice(0, 80))
  check('EPUB 导入含图片占位', bodyText.includes('⟦IMG:pic.png⟧'))
  check('EPUB 正文载入', bodyText.includes('关键词孙悟空'))
  const tocLabel = await evalJs('document.querySelector("#stat-toc")?.textContent || ""')
  check('目录按钮显示章数', tocLabel.includes('2'), tocLabel)
  const tocEnabled = await evalJs('!document.querySelector("#stat-toc").disabled')
  check('目录按钮可用', tocEnabled)
  const imagesStored = await evalJs(`
    new Promise(res => { const r = indexedDB.open('wenzigongfang'); r.onsuccess = () => {
      const tx = r.result.transaction('docs','readonly'); const a = tx.objectStore('docs').getAll();
      a.onsuccess = () => { const ep = a.result.find(d => d.format==='epub'); res(ep && ep.images && !!ep.images['pic.png']); }; a.onerror=()=>res(false);
    }; r.onerror=()=>res(false); })
  `)
  check('图片 base64 存入数据库', imagesStored === true)

  // 目录跳转
  await evalJs('document.querySelector("#stat-toc").click()')
  await sleep(400)
  const tocOpen = await evalJs('document.querySelector("#toc-sheet").classList.contains("open")')
  const tocItems = await evalJs('document.querySelectorAll(".outline-item").length')
  check('点击目录打开面板', tocOpen)
  check('目录列出 2 章', tocItems === 2, String(tocItems))
  await evalJs('document.querySelectorAll(".outline-op[data-act=jump]")[1].click()')
  await sleep(400)
  const tocClosed = await evalJs('!document.querySelector("#toc-sheet").classList.contains("open")')
  check('点章节跳转后面板关闭', tocClosed)
  const cursorLine = await evalJs('document.querySelector(".cm-activeLine")?.textContent || ""')
  check('跳转到第二章位置', cursorLine.includes('正文') || cursorLine.includes('⟦CH:'), cursorLine.slice(0,40))

  // ===== 功能2：查找替换 =====
  await evalJs('document.querySelector("#btn-find").click()')
  await sleep(400)
  const searchOpen = await evalJs('!!document.querySelector(".cm-search")')
  check('点查找打开搜索面板', searchOpen)
  // 用真实焦点 + CDP 键入，模拟用户输入（CodeMirror 搜索框是受控的，改 value 不触发更新）
  await evalJs('document.querySelector(".cm-search input").focus()')
  await send('Input.insertText', { text: '孙悟空' })
  await sleep(300)
  const searchVal = await evalJs('document.querySelector(".cm-search input")?.value || ""')
  check('搜索框接收输入', searchVal === '孙悟空', searchVal)
  // CM6 搜索面板需按回车/next 才提交查询生成高亮
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await sleep(500)
  const matchCount = await evalJs('document.querySelectorAll(".cm-searchMatch").length')
  check('回车后关键词高亮匹配', matchCount >= 1, 'matches=' + matchCount)
  // 关闭查找
  await evalJs('document.querySelector(".cm-search button[name=close]")?.click()')
  await sleep(300)
  const searchClosed = await evalJs('!document.querySelector(".cm-search")')
  check('关闭查找面板', searchClosed)

  // ===== 功能3：码字目标 =====
  await evalJs('document.querySelector("#stat-goal").click()')
  await sleep(400)
  const goalOpen = await evalJs('document.querySelector("#goal-sheet").classList.contains("open")')
  check('点击码字打开面板', goalOpen)
  // 设置目标
  await evalJs(`
    (() => { const i=document.querySelector('#goal-input'); i.value='5000';
      document.querySelector('#btn-goal-save').click(); })()
  `)
  await sleep(400)
  const targetText = await evalJs('document.querySelector("#goal-target-text").textContent')
  check('目标保存为 5000', targetText === '5000', targetText)
  const statGoalText = await evalJs('document.querySelector("#stat-goal").textContent')
  check('状态栏显示新目标', statGoalText.includes('5000'), statGoalText)
  // 模拟码字：直接输入内容触发统计
  await evalJs(`
    (() => { const v=document.querySelector('.cm-content'); v.focus();
      document.execCommand('insertText', false, '码字测试新增一百字ABCDEFG'); })()
  `)
  await sleep(500)
  const todayCount = await evalJs('document.querySelector("#goal-today").textContent')
  check('码字统计今日字数增加', parseInt(todayCount) >= 15, todayCount)
  const weekBars = await evalJs('document.querySelectorAll(".goal-week-col").length')
  check('周统计显示 7 天', weekBars === 7, String(weekBars))
  const streakText = await evalJs('document.querySelector("#goal-streak").textContent')
  check('连续打卡天数显示', parseInt(streakText) >= 1, streakText)
  await evalJs('document.querySelector("#btn-close-goal").click()')
  await sleep(300)

  // ===== 导出 EPUB：验证多章 + 图片还原 =====
  await evalJs('document.querySelector("#btn-export").click()')
  await sleep(2000)
  const files = fs.readdirSync(DL).filter((f) => f.endsWith('.epub'))
  check('导出产生 EPUB 文件', files.length >= 1, files.join(','))
  if (files.length) {
    const out = await JSZip.loadAsync(fs.readFileSync(path.join(DL, files[0])))
    const names = Object.keys(out.files)
    check('导出含 2 章节文件', names.filter((n) => /chapter\d+\.xhtml$/.test(n)).length === 2, names.join(','))
    check('导出含图片文件', names.some((n) => /images\/pic\.png$/.test(n)), names.join(','))
    const ch1 = await out.file('OEBPS/chapter1.xhtml').async('string')
    const ch2 = await out.file('OEBPS/chapter2.xhtml').async('string')
    check('导出章节正文正确', ch1.includes('关键词孙悟空') && ch2.includes('第一章正文'))
    check('导出正文还原 img 标签', ch2.includes('<img src="images/pic.png"'), ch2.slice(0, 400))
  }

  // 回归：字号、全屏仍在
  check('字号控件仍在（回归）', await evalJs('!!document.querySelector("#btn-font-plus")'))
  check('全屏按钮仍在（回归）', await evalJs('!!document.querySelector("#btn-fullscreen")'))

  console.log('\n===== 三大功能端到端测试结果 =====')
  const out = results.join('\n')
  console.log(out)
  const failed = results.filter((r) => r.startsWith('FAIL'))
  console.log(`\n总计 ${results.length} 项，失败 ${failed.length} 项`)
  fs.writeFileSync(path.join(ROOT, 'e2e-advanced-result.json'), JSON.stringify({ results, failed: failed.length }, null, 2))
  try { ws.close() } catch {}
  chrome.kill(); site.kill()
  fs.rmSync(DL, { recursive: true, force: true })
  try { fs.unlinkSync(EPUB) } catch {}
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => {
  console.error('TEST ERROR:', e)
  try { chrome.kill() } catch {}
  try { site.kill() } catch {}
  process.exit(2)
})
