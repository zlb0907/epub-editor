/* v1.20 回归：另存纯文本、缺 identifier 导入、卷结构往返、NCX playOrder */
import { buildTextExport, buildEpubExport, parseFile, splitStructure } from './src/formats.js'
import JSZip from 'jszip'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('PASS:', name) }
  else { fail++; console.log('FAIL:', name, detail) }
}
const CONTAINER = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
const xhtml = (title, body) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body><h1>${title}</h1><p>${body}</p></body></html>`

// ---------- 1. 另存为 TXT / MD 不含内部标记 ----------
const marked = '⟦VOL:第一卷⟧\n\n⟦CH:第1章 出海⟧\n正文一段。\n⟦IMG:封面.png⟧\n再一段。\n\n⟦CH:第2章 归航⟧\n结尾。'
for (const fmt of ['txt', 'md']) {
  const built = buildTextExport('测试书', marked, fmt)
  const text = await built.blob.text()
  check(`另存 ${fmt} 无内部标记`, !/⟦(?:CH|VOL|IMG):/.test(text), text.slice(0, 120))
  check(`另存 ${fmt} 保留卷/章标题`, text.includes('第一卷') && text.includes('第1章 出海') && text.includes('第2章 归航'))
  check(`另存 ${fmt} 保留正文`, text.includes('正文一段。') && text.includes('结尾。'))
  check(`另存 ${fmt} 扩展名正确`, built.filename.endsWith('.' + fmt))
}
const mdText = await buildTextExport('x', marked, 'md').blob.text()
check('另存 MD 用 Markdown 标题语法', mdText.includes('## 第一卷') && mdText.includes('# 第1章 出海'))
const plain = '  原样内容  \n\n\n第二行 '
const plainBuilt = buildTextExport('x', plain, 'txt')
// Blob.text() 会按 UTF-8 解码并去掉 BOM，所以正文比对不含 BOM
check('无标记文档原样保真', await plainBuilt.blob.text() === plain)
const plainBytes = new Uint8Array(await plainBuilt.blob.arrayBuffer())
check('另存文本带 UTF-8 BOM', plainBytes[0] === 0xEF && plainBytes[1] === 0xBB && plainBytes[2] === 0xBF)

// ---------- 2. 缺 dc:identifier 的 EPUB 不崩 ----------
{
  const z = new JSZip()
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  z.folder('META-INF').file('container.xml', CONTAINER)
  const o = z.folder('OEBPS')
  o.file('content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>无ID书</dc:title><dc:language>zh-CN</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>')
  o.file('c1.xhtml', xhtml('唯一章', '正文内容'))
  const buf = await z.generateAsync({ type: 'nodebuffer' })
  buf.name = '无ID书.epub'
  let parsed = null
  let err = null
  try { parsed = await parseFile(buf) } catch (e) { err = e }
  check('缺 identifier 的 EPUB 正常解析', !err && !!parsed, String(err))
  check('缺 identifier 章节与标题正确', !!parsed && parsed.chapters === 1 && parsed.suggestedTitle === '无ID书', parsed && parsed.content)
}

// ---------- 3. EPUB 卷结构往返 ----------
{
  const z = new JSZip()
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  z.folder('META-INF').file('container.xml', CONTAINER)
  const o = z.folder('OEBPS')
  o.file('content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>卷测试</dc:title><dc:identifier>urn:uuid:3</dc:identifier></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/><item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>')
  const np = (id, label, href) => `<navPoint id="${id}" playOrder="1"><navLabel><text>${label}</text></navLabel><content src="${href}"/></navPoint>`
  o.file('toc.ncx', `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><head><meta name="dtb:uid" content="urn:uuid:3"/></head><docTitle><text>卷测试</text></docTitle><navMap><navPoint id="v1" playOrder="1"><navLabel><text>第一卷</text></navLabel><content src="c1.xhtml"/>${np('c1', '章甲', 'c1.xhtml')}${np('c2', '章乙', 'c2.xhtml')}</navPoint><navPoint id="v2" playOrder="4"><navLabel><text>第二卷</text></navLabel><content src="c3.xhtml"/>${np('c3', '章丙', 'c3.xhtml')}</navPoint></navMap></ncx>`)
  o.file('c1.xhtml', xhtml('章甲', '正文甲'))
  o.file('c2.xhtml', xhtml('章乙', '正文乙'))
  o.file('c3.xhtml', xhtml('章丙', '正文丙'))
  const buf = await z.generateAsync({ type: 'nodebuffer' })
  buf.name = '卷测试.epub'
  const book = await parseFile(buf)
  const out = await buildEpubExport('往返书', book.content, {}, {})
  const oz = await JSZip.loadAsync(await out.blob.arrayBuffer())
  const ncxText = await oz.file('OEBPS/toc.ncx').async('string')
  const orders = [...ncxText.matchAll(/playOrder="(\d+)"/g)].map((m) => +m[1])
  check('NCX playOrder 递增且唯一', orders.length === 5 && orders.every((v, i) => v === i + 1), JSON.stringify(orders))
  check('导出结构自检通过', out.check && out.check.ok, JSON.stringify(out.check))
  const back = await parseFile(Object.assign(await out.blob.arrayBuffer(), { name: '往返书.epub' }))
  const vols = splitStructure(back.content)
  check('往返后卷数量不变（扉页不算章节）', vols.length === 2, JSON.stringify(vols.map((v) => v.title)))
  check('往返后卷名与章数正确', vols[0].title === '第一卷' && vols[0].chapters.length === 2
    && vols[1].title === '第二卷' && vols[1].chapters.length === 1,
    JSON.stringify(vols.map((v) => ({ title: v.title, ch: v.chapters.map((c) => c.title) }))))
  check('往返后没有多出书名章', !back.content.includes('⟦CH:往返书⟧'), back.content.slice(0, 120))
}

console.log(`\n===== 结果: ${pass} PASS / ${fail} FAIL =====`)
if (fail) process.exit(1)
