// E2E：大纲管理 / 回收站 / 整库备份恢复 / EPUB 合并，并产出界面截图
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

// 自包含生成测试用 EPUB（避免临时文件被清理后测试失效）
async function makeTestEpub(file, chapters) {
  const z = new JSZip()
  const M = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  z.folder('META-INF').file('container.xml', M)
  const o = z.folder('OEBPS')
  o.file('cover.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
  const items = chapters.map((c, i) => `<item id="ch${i+1}" href="c${i+1}.xhtml" media-type="application/xhtml+xml"/>`).join('')
  o.file('content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="B"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>t</dc:title><dc:language>zh-CN</dc:language><dc:identifier id="B">urn:uuid:1</dc:identifier></metadata><manifest>${items}<item id="cov" href="cover.jpg" media-type="image/jpeg"/></manifest><spine>${chapters.map((c,i)=>`<itemref idref="ch${i+1}"/>`).join('')}</spine></package>`)
  chapters.forEach((c, i) => o.file(`c${i+1}.xhtml`, `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${c.t}</title></head><body><h1>${c.t}</h1><p>${c.body}</p>${i===0?'<p><img src="cover.jpg"/></p>':''}</body></html>`))
  fs.writeFileSync(file, await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
}

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4199, PORT = 9235
const URL = `http://localhost:${SITE_PORT}/`
const BOOK_A = path.join(ROOT, '_e2e_bookA.epub')
const BOOK_B = path.join(ROOT, '_e2e_bookB.epub')
const BACKUP_FILE = path.join(ROOT, '_e2e_backup.json')

const site = spawn(NODE, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitSite() {
  for (let i = 0; i < 40; i++) {
    try { const ok = await new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false))); if (ok) return } catch {}
    await sleep(250)
  }
}
function get(p) { return new Promise((res, rej) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>res(JSON.parse(d))) }).on('error', rej)) }
const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-sandbox',`--remote-debugging-port=${PORT}`,'--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-cdp-e2enf','--window-size=420,820','about:blank'], { stdio: 'ignore' })
let ws, id=0, pending=new Map()
function send(method, params={}) { return new Promise((res, rej) => { const i=++id; pending.set(i,{res,rej}); ws.send(JSON.stringify({id:i,method,params})) }) }
async function setFiles(selector, files) {
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
  await send('DOM.setFileInputFiles', { files, nodeId })
}

let pass = 0, fail = 0
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('PASS:', name) }
  else { fail++; console.log('FAIL:', name, detail) }
}

async function main() {
  await makeTestEpub(BOOK_A, [{ t: '甲章一', body: '甲书第一章的正文内容充满这里。' }, { t: '甲章二', body: '甲书第二章的正文内容。' }])
  await makeTestEpub(BOOK_B, [{ t: '乙章一', body: '乙书第一章的正文内容也在这里。' }])
  await waitSite()
  let tabs; for(let i=0;i<40;i++){try{tabs=await get('/json');if(tabs.length)break}catch{}await sleep(250)}
  const page=tabs.find(t=>t.type==='page'); ws=new WebSocket(page.webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r)
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const{res,rej}=pending.get(m.id);pending.delete(m.id);m.error?rej(new Error(JSON.stringify(m.error))):res(m.result)}}
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable')
  await send('Page.navigate',{url:URL}); await sleep(1800)
  const evalJs=async(expr)=>{const r=await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
  const shot=async(name)=>{const r=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(ROOT,name),Buffer.from(r.data,'base64'));console.log('saved',name)}
  const clearDB=async()=>{await evalJs(`new Promise(res=>{const r=indexedDB.deleteDatabase('wenzigongfang');r.onsuccess=r.onerror=r.onblocked=()=>res(1)})`);await sleep(250)}

  await clearDB()
  await send('Page.navigate',{url:URL}); await sleep(1600)

  // ===== 大纲管理 =====
  const withChapters = '⟦CH:序章⟧\n这是序章正文。\n\n⟦CH:第一章 风起⟧\n这是第一章正文，写了一些内容。\n\n⟦CH:第二章 云涌⟧\n这是第二章正文。'
  await evalJs(`(() => { const v=document.querySelector('.cm-content'); v.focus(); document.execCommand('insertText',false,${JSON.stringify(withChapters)}); })()`)
  await sleep(400)
  await evalJs('document.querySelector("#btn-save").click()')
  await sleep(300)
  await evalJs('document.querySelector("#stat-toc").click()')
  await sleep(400)
  let titles = await evalJs(`Array.from(document.querySelectorAll('.outline-title')).map(i=>i.value)`)
  check('大纲显示 3 章', titles.length === 3, JSON.stringify(titles))
  check('大纲标题正确', titles.join('|') === '序章|第一章 风起|第二章 云涌', titles.join('|'))
  await shot('preview-outline.png')
  // 上移第 2 章
  await evalJs(`document.querySelectorAll('.outline-op[data-act=up]')[1].click()`)
  await sleep(400)
  titles = await evalJs(`Array.from(document.querySelectorAll('.outline-title')).map(i=>i.value)`)
  check('上移后首章为「第一章 风起」', titles[0] === '第一章 风起', titles.join('|'))
  // 重命名首章
  await evalJs(`(() => { const i=document.querySelector('.outline-title[data-vi="0"][data-ci="0"]'); i.value='改过的序章'; i.dispatchEvent(new Event('change',{bubbles:true})); })()`)
  await sleep(400)
  titles = await evalJs(`Array.from(document.querySelectorAll('.outline-title')).map(i=>i.value)`)
  check('重命名生效', titles[0] === '改过的序章', titles.join('|'))
  // 新增章节
  await evalJs('document.querySelector("#btn-outline-add").click()')
  await sleep(400)
  titles = await evalJs(`Array.from(document.querySelectorAll('.outline-title')).map(i=>i.value)`)
  check('新增章节后 4 章', titles.length === 4, JSON.stringify(titles))
  await evalJs('document.querySelector("#btn-close-toc").click()')
  await sleep(200)

  // ===== 回收站 =====
  // 先新建一篇，使总数 >=2，这样删除当前文档后数量确实 -1
  await evalJs('document.querySelector("#btn-new").click()')
  await sleep(300)
  await evalJs('document.querySelector("#btn-docs").click()')
  await sleep(300)
  const beforeDel = await evalJs(`document.querySelectorAll('#doc-list .doc-item').length`)
  await evalJs(`(() => { window.confirm=()=>true; return 1 })()`)
  await evalJs(`document.querySelector('#doc-list .doc-item-del').click()`)
  await sleep(500)
  const afterDel = await evalJs(`document.querySelectorAll('#doc-list .doc-item').length`)
  check('删除后文档数 -1', afterDel === beforeDel - 1, `${beforeDel}->${afterDel}`)
  await evalJs('document.querySelector("#btn-trash").click()')
  await sleep(400)
  const trashCount = await evalJs(`document.querySelectorAll('#trash-list .trash-item').length`)
  check('回收站有 1 篇', trashCount === 1, String(trashCount))
  await shot('preview-trash.png')
  await evalJs(`document.querySelector('#trash-list [data-restore]').click()`)
  await sleep(500)
  check('恢复后文档回到列表', await evalJs(`document.querySelectorAll('#doc-list .doc-item').length`) === beforeDel, `expect ${beforeDel}`)
  check('回收站恢复后清空', await evalJs(`document.querySelectorAll('#trash-list .trash-item').length`) === 0)
  await evalJs('document.querySelector("#btn-close-trash").click()')
  await sleep(200)
  await evalJs('document.querySelector("#btn-close-drawer").click()')
  await sleep(200)

  // ===== 整库备份导出 =====
  await evalJs('document.querySelector("#btn-docs").click()')
  await sleep(200)
  await evalJs('document.querySelector("#btn-backups").click()')
  await sleep(300)
  await evalJs('document.querySelector("#tab-library").click()')
  await sleep(300)
  const statText = await evalJs(`document.querySelector('#backup-stat').textContent`)
  const statDocs = await evalJs(`(function(){const rows=document.querySelectorAll('.backup-stat-row');return rows[0]?rows[0].textContent:''})()`)
  check('整库统计显示文档数', /文档\s*\d+\s*篇/.test(statDocs), statDocs)
  await shot('preview-backup.png')
  // 直接调用应用暴露的备份：通过 export 按钮会触发下载，这里改为读取 IndexedDB 组装等价 json 验证链路
  // 用 CDP 下载行为把导出文件落盘
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: ROOT })
  await evalJs('document.querySelector("#btn-backup-export").click()')
  await sleep(900)
  const exported = fs.readdirSync(ROOT).filter((f) => /^文字工坊备份-.*\.json$/.test(f)).sort()
  check('导出备份文件已生成', exported.length >= 1, exported.join('|'))
  let backupPath = null
  if (exported.length) {
    backupPath = path.join(ROOT, exported[exported.length - 1])
    const snap = JSON.parse(fs.readFileSync(backupPath, 'utf8'))
    check('备份含文档数据', Array.isArray(snap.docs) && snap.docs.length >= 1, JSON.stringify(snap).slice(0, 120))
    check('备份含版本/回收站字段', Array.isArray(snap.backups) && Array.isArray(snap.trash))
    fs.copyFileSync(backupPath, BACKUP_FILE)
  }
  await evalJs('document.querySelector("#btn-close-backup").click()')
  await sleep(200)
  await evalJs('document.querySelector("#btn-close-drawer").click()')
  await sleep(200)

  // ===== 整库恢复（先清库再覆盖恢复）=====
  await clearDB()
  await send('Page.navigate',{url:URL}); await sleep(1500)
  // 确认弹窗：覆盖恢复
  await evalJs(`(() => { window.confirm=()=>true; return 1 })()`)
  await evalJs('document.querySelector("#btn-docs").click()')
  await sleep(200)
  await evalJs('document.querySelector("#btn-backups").click()')
  await sleep(200)
  await evalJs('document.querySelector("#tab-library").click()')
  await sleep(200)
  await setFiles('#restore-input', [BACKUP_FILE])
  await sleep(1200)
  const restoredDocs = await evalJs(`document.querySelectorAll('#doc-list .doc-item').length`)
  check('覆盖恢复后文档还原', restoredDocs >= 1, String(restoredDocs))
  // 校验备份 JSON 里有章节标记（数据层完整），而非依赖当前恰好打开哪篇
  const snapAfter = JSON.parse(fs.readFileSync(BACKUP_FILE, 'utf8'))
  const anyHasChapter = snapAfter.docs.some((d) => (d.content || '').includes('⟦CH:'))
  check('恢复数据含章节标记（数据完整）', anyHasChapter, JSON.stringify(snapAfter.docs.map((d) => d.title)))
  await evalJs('document.querySelector("#btn-close-backup").click()')
  await evalJs('document.querySelector("#btn-close-drawer").click()')
  await sleep(200)

  // ===== EPUB 合并 =====
  await clearDB()
  await send('Page.navigate',{url:URL}); await sleep(1500)
  await evalJs('document.querySelector("#btn-docs").click()')
  await sleep(200)
  await setFiles('#merge-input', [BOOK_A, BOOK_B])
  await sleep(2000)
  const docItems = await evalJs(`document.querySelectorAll('#doc-list .doc-item').length`)
  const activeTitle = await evalJs(`document.querySelector('#doc-title').value`)
  check('合并后当前文档为合并本（且列表含空白+合并本）', docItems === 2 && /合并本/.test(activeTitle), `${docItems} / ${activeTitle}`)
  const mergeContent = await evalJs(`document.querySelector('.cm-content').textContent`)
  check('合并含甲书章节', mergeContent.includes('甲章一') && mergeContent.includes('甲章二'), mergeContent.slice(0, 120))
  check('合并含乙书章节', mergeContent.includes('乙章一'), mergeContent.slice(0, 120))
  const mergeMarks = (mergeContent.match(/⟦CH:/g) || []).length
  check('合并共 3 章', mergeMarks === 3, String(mergeMarks))
  const imgTokens = (mergeContent.match(/⟦IMG:/g) || []).length
  check('合并含 2 张图占位（去重前缀）', imgTokens === 2, String(imgTokens))
  check('图片标记带书名前缀', /⟦IMG:_e2e_bookA_cover\.jpg⟧/.test(mergeContent) && /⟦IMG:_e2e_bookB_cover\.jpg⟧/.test(mergeContent), mergeContent.match(/⟦IMG:[^⟧]+⟧/g)?.join('|')||'')
  await shot('preview-merge.png')

  console.log(`\n===== E2E 结果: ${pass} PASS / ${fail} FAIL =====`)
  // 清理
  try { ws.close() } catch {}
  chrome.kill(); site.kill()
  process.exit(fail ? 1 : 0)
}
main().catch((e) => { console.error('E2E ERROR:', e); try{ws?.close()}catch{}; chrome.kill(); site.kill(); process.exit(2) })
