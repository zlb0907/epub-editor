// E2E：书目管理四 Tab（大纲含卷 / 图片 / 信息统计 / 元数据）+ 截图
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

// 自包含生成带图片的测试 EPUB
async function makeTestEpub(file) {
  const z = new JSZip()
  const M = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  z.folder('META-INF').file('container.xml', M)
  const o = z.folder('OEBPS')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64')
  o.file('cover.png', png)
  o.file('content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="B"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>测试书</dc:title><dc:language>zh-CN</dc:language><dc:identifier id="B">urn:uuid:1</dc:identifier></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/><item id="cov" href="cover.png" media-type="image/png"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>')
  o.file('c1.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章 开端</title></head><body><h1>第一章 开端</h1><p>' + '这是一个测试故事的开端，'.repeat(30) + '</p><p><img src="cover.png"/></p></body></html>')
  o.file('c2.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章 发展</title></head><body><h1>第二章 发展</h1><p>' + '故事在这里继续发展，'.repeat(40) + '</p></body></html>')
  fs.writeFileSync(file, await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
}

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const NODE = process.execPath
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SITE_PORT = 4201, PORT = 9237
const URL = `http://localhost:${SITE_PORT}/`
const BOOK = path.join(ROOT, '_e2e_bookimg.epub')

const site = spawn(NODE, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(SITE_PORT), '--host'], { cwd: ROOT, stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitSite() {
  for (let i = 0; i < 40; i++) {
    try { const ok = await new Promise((res) => http.get({ host: '127.0.0.1', port: SITE_PORT, path: '/' }, (r) => res(r.statusCode === 200)).on('error', () => res(false))); if (ok) return } catch {}
    await sleep(250)
  }
}
function get(p) { return new Promise((res, rej) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>res(JSON.parse(d))) }).on('error', rej)) }
const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-sandbox',`--remote-debugging-port=${PORT}`,'--user-data-dir=C:/Users/Administrator.DESKTOP-UIPBVTU/AppData/Local/Temp/wzgf-cdp-epubfeat','--window-size=420,820','about:blank'], { stdio: 'ignore' })
let ws, id=0, pending=new Map()
function send(method, params={}) { return new Promise((res, rej) => { const i=++id; pending.set(i,{res,rej}); ws.send(JSON.stringify({id:i,method,params})) }) }
async function setFiles(selector, files) {
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
  await send('DOM.setFileInputFiles', { files, nodeId })
}
let pass=0, fail=0
const check=(name,cond,detail='')=>{ if(cond){pass++;console.log('PASS:',name)}else{fail++;console.log('FAIL:',name,detail)} }

async function main() {
  await makeTestEpub(BOOK)
  await waitSite()
  let tabs; for(let i=0;i<40;i++){try{tabs=await get('/json');if(tabs.length)break}catch{}await sleep(250)}
  const page=tabs.find(t=>t.type==='page'); ws=new WebSocket(page.webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r)
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const{res,rej}=pending.get(m.id);pending.delete(m.id);m.error?rej(new Error(JSON.stringify(m.error))):res(m.result)}}
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable')
  await send('Page.navigate',{url:URL}); await sleep(1600)
  const evalJs=async(expr)=>{const r=await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
  const shot=async(name)=>{const r=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(ROOT,name),Buffer.from(r.data,'base64'));console.log('saved',name)}
  await evalJs(`new Promise(res=>{const r=indexedDB.deleteDatabase('wenzigongfang');r.onsuccess=r.onerror=r.onblocked=()=>res(1)})`)
  await sleep(300)
  await send('Page.navigate',{url:URL}); await sleep(1500)

  // 导入带图 EPUB
  await setFiles('#file-input',[BOOK])
  await sleep(1800)
  const fmt = await evalJs(`document.querySelector('#stat-format').textContent`)
  check('导入为 EPUB', fmt === 'EPUB', fmt)
  const imgCount = await evalJs(`document.querySelector('.cm-content').textContent.includes('⟦IMG:cover.png⟧')`)
  check('图片标记保留', imgCount)

  // 打开书目面板（大纲）
  await evalJs('document.querySelector("#stat-toc").click()')
  await sleep(500)
  let chTitles = await evalJs(`Array.from(document.querySelectorAll('#toc-list .outline-item .outline-title')).map(i=>i.value)`)
  check('大纲显示 2 章', chTitles.length === 2, JSON.stringify(chTitles))
  check('章节标题正确', chTitles.join('|') === '第一章 开端|第二章 发展', chTitles.join('|'))
  // 新增卷
  await evalJs('document.querySelector("#btn-outline-add-vol").click()')
  await sleep(500)
  const volCount = await evalJs(`document.querySelectorAll('#toc-list .outline-vol .vol-title').length`)
  check('新增卷后出现 1 个卷', volCount === 1, String(volCount))
  await shot('preview-book-outline.png')

  // 图片 Tab
  await evalJs('document.querySelector("#tab-images").click()')
  await sleep(400)
  const imgItems = await evalJs(`document.querySelectorAll('#image-list .image-item').length`)
  check('图片面板列出 1 张图', imgItems === 1, String(imgItems))
  const hasThumb = await evalJs(`!!document.querySelector('#image-list .image-thumb:not(.image-missing)')`)
  check('图片缩略图显示', hasThumb)
  await shot('preview-book-images.png')
  // 重命名图片
  await evalJs(`(() => { const i=document.querySelector('.image-name'); i.value='封面.png'; i.dispatchEvent(new Event('change',{bubbles:true})); return 1 })()`)
  await sleep(400)
  const renamed = await evalJs(`document.querySelector('.cm-content').textContent.includes('⟦IMG:封面.png⟧')`)
  check('图片重命名同步正文标记', renamed)

  // 信息 Tab
  await evalJs('document.querySelector("#tab-info").click()')
  await sleep(400)
  const statsText = await evalJs(`document.querySelector('#reading-stats').textContent`)
  check('信息面板显示总字数/章节/时长', /总字数/.test(statsText) && /章节数/.test(statsText) && /预计阅读/.test(statsText), statsText.slice(0,120))
  const cardNums = await evalJs(`Array.from(document.querySelectorAll('.stat-card-num')).map(e=>e.textContent)`)
  check('总字数卡片非零', parseInt(cardNums[0]) > 0, cardNums.join('|'))
  await shot('preview-book-info.png')

  // 元数据 Tab
  await evalJs('document.querySelector("#tab-meta").click()')
  await sleep(400)
  await evalJs(`(() => {
    document.querySelector('#meta-title').value='我的大作';
    document.querySelector('#meta-author').value='李四';
    document.querySelector('#meta-description').value='一段简介文字';
    document.querySelector('#btn-meta-save').click();
    return 1;
  })()`)
  await sleep(400)
  // 重新打开元数据确认已保存
  await evalJs('document.querySelector("#btn-close-toc").click()'); await sleep(200)
  await evalJs('document.querySelector("#stat-toc").click()'); await sleep(300)
  await evalJs('document.querySelector("#tab-meta").click()'); await sleep(300)
  const metaAuthor = await evalJs(`document.querySelector('#meta-author').value`)
  check('元数据作者已保存', metaAuthor === '李四', metaAuthor)
  const coverOptions = await evalJs(`document.querySelectorAll('#meta-cover option').length`)
  check('封面下拉含图片选项', coverOptions >= 2, String(coverOptions))
  await shot('preview-book-meta.png')

  console.log(`\n===== E2E 结果: ${pass} PASS / ${fail} FAIL =====`)
  try{ws.close()}catch{}; chrome.kill(); site.kill(); process.exit(fail?1:0)
}
main().catch(e=>{console.error('E2E ERROR:',e);try{ws?.close()}catch{};chrome.kill();site.kill();process.exit(2)})
