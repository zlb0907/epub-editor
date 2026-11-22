// V1.8 回归：逐批追加断言
import JSZip from 'jszip'
import { parseFile, splitStructure, buildEpubExport } from './src/formats.js'

let pass = 0
let fail = 0
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('PASS:', name) }
  else { fail++; console.log('FAIL:', name, detail) }
}
const CONTAINER = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
const chapter = (title, body) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body><h1>${title}</h1><p>${body}</p></body></html>`

// ---------- N1：NCX 嵌套卷结构导入 ----------
async function makeNcxEpub() {
  const z = new JSZip()
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  z.folder('META-INF').file('container.xml', CONTAINER)
  const o = z.folder('OEBPS')
  const opf = '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="B"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>卷测试</dc:title><dc:language>zh-CN</dc:language><dc:identifier id="B">urn:uuid:3</dc:identifier></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/><item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>'
  o.file('content.opf', opf)
  const navPoint = (id, label, href) => `<navPoint id="${id}" playOrder="1"><navLabel><text>${label}</text></navLabel><content src="${href}"/></navPoint>`
  o.file('toc.ncx', `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="urn:uuid:3"/></head><docTitle><text>卷测试</text></docTitle><navMap><navPoint id="v1" playOrder="1"><navLabel><text>第一卷</text></navLabel><content src="c1.xhtml"/>${navPoint('c1', '章甲', 'c1.xhtml')}${navPoint('c2', '章乙', 'c2.xhtml')}</navPoint><navPoint id="v2" playOrder="4"><navLabel><text>第二卷</text></navLabel><content src="c3.xhtml"/>${navPoint('c3', '章丙', 'c3.xhtml')}</navPoint></navMap></ncx>`)
  o.file('c1.xhtml', chapter('章甲', '正文甲'))
  o.file('c2.xhtml', chapter('章乙', '正文乙'))
  o.file('c3.xhtml', chapter('章丙', '正文丙'))
  const buf = await z.generateAsync({ type: 'nodebuffer' })
  buf.name = '卷测试.epub'
  return buf
}
const ncxBook = await parseFile(await makeNcxEpub())
const vols = splitStructure(ncxBook.content)
check('N1 NCX 嵌套卷恢复', vols.length === 2 && vols[0].title === '第一卷' && vols[1].title === '第二卷', JSON.stringify(vols.map((v) => ({ title: v.title, chapters: (v.chapters || []).map((c) => c.title) }))))
check('N1 章标题来自 NCX', vols[0].chapters?.[0]?.title === '章甲' && vols[1].chapters?.[0]?.title === '章丙', ncxBook.content.slice(0, 300))

// ---------- N1：EPUB3 nav.xhtml（无 NCX）标题 ----------
async function makeNav3Epub() {
  const z = new JSZip()
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  z.folder('META-INF').file('container.xml', CONTAINER)
  const o = z.folder('OEBPS')
  o.file('content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="B"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Nav测试</dc:title><dc:language>zh-CN</dc:language><dc:identifier id="B">urn:uuid:4</dc:identifier></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>')
  o.file('nav.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">目录章一</a></li><li><a href="c2.xhtml">目录章二</a></li></ol></nav></body></html>')
  o.file('c1.xhtml', chapter('页面标题一', '内容一'))
  o.file('c2.xhtml', chapter('页面标题二', '内容二'))
  const buf = await z.generateAsync({ type: 'nodebuffer' })
  buf.name = 'Nav测试.epub'
  return buf
}
const nav3Book = await parseFile(await makeNav3Epub())
check('N1 EPUB3 nav 标题生效', /⟦CH:目录章一⟧/.test(nav3Book.content) && /⟦CH:目录章二⟧/.test(nav3Book.content), nav3Book.content.slice(0, 200))

// ---------- V1.7 导出回归 ----------
const { blob } = await buildEpubExport('往返书', ncxBook.content, {}, {})
const zip = await JSZip.loadAsync(await blob.arrayBuffer())
check('N1 往返导出仍是 EPUB3', /version="3\.0"/.test(await zip.file('OEBPS/content.opf').async('string')))
const back = await parseFile(Object.assign(await blob.arrayBuffer(), { name: '往返书.epub' }))
check('N1 往返卷结构保留', splitStructure(back.content).length === 2, back.content.slice(0, 300))

// ---------- N4：Markdown 语义导出 ----------
const mdBook = await buildEpubExport('语义书', '⟦CH:第一章⟧\n**粗体** 与 *斜体*，还有 [链接](https://example.com)。\n\n## 小标题\n\n- 甲\n- 乙', {}, {})
const mdZip = await JSZip.loadAsync(await mdBook.blob.arrayBuffer())
const mdXhtml = await mdZip.file('OEBPS/chapter1.xhtml').async('string')
check('N4 粗体转 strong', /<strong>粗体<\/strong>/.test(mdXhtml), mdXhtml)
check('N4 斜体转 em', /<em>斜体<\/em>/.test(mdXhtml), mdXhtml)
check('N4 链接转 a', /<a href="https:\/\/example\.com">链接<\/a>/.test(mdXhtml), mdXhtml)
check('N4 标题/列表转标签', /<h2>小标题<\/h2>/.test(mdXhtml) && /<ul>/.test(mdXhtml), mdXhtml)

// ---------- A4：原书 CSS + 未改动章沿用原 HTML ----------
async function makeStyledEpub() {
  const z = new JSZip()
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  z.folder('META-INF').file('container.xml', CONTAINER)
  const o = z.folder('OEBPS')
  o.file('content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="B"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>样式书</dc:title><dc:language>zh-CN</dc:language><dc:identifier id="B">urn:uuid:5</dc:identifier></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="css" href="style.css" media-type="text/css"/></manifest><spine><itemref idref="c1"/></spine></package>')
  o.file('style.css', 'body { color: red; } .special { font-weight: bold; }')
  o.file('c1.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" href="style.css"/></head><body><h1>原书章</h1><p class="special">原书排版</p></body></html>')
  const buf = await z.generateAsync({ type: 'nodebuffer' })
  buf.name = '样式书.epub'
  return buf
}
const styled = await parseFile(await makeStyledEpub())
check('A4 解析原书 CSS', Object.keys(styled.cssFiles || {}).includes('style.css'), JSON.stringify(Object.keys(styled.cssFiles || {})))
check('A4 解析原书章节 HTML', /class="special"/.test((styled.htmlParts || [])[0] || ''), String((styled.htmlParts || [])[0]))
const styledExport = await buildEpubExport(styled.suggestedTitle, styled.content, styled.images, {}, {
  cssFiles: styled.cssFiles, htmlParts: styled.htmlParts, originalTexts: styled.originalTexts,
})
const styledZip = await JSZip.loadAsync(await styledExport.blob.arrayBuffer())
check('A4 CSS 打包进 styles/', !!styledZip.file('OEBPS/styles/style.css'))
const styledXhtml = await styledZip.file('OEBPS/chapter1.xhtml').async('string')
check('A4 未改动章沿用原 HTML', /class="special"/.test(styledXhtml) && /<link rel="stylesheet"/.test(styledXhtml), styledXhtml)
const edited = styled.content.replace('原书排版', '我改过的正文 **加粗**')
const editedExport = await buildEpubExport('改过书', edited, styled.images, {}, {
  cssFiles: styled.cssFiles, htmlParts: styled.htmlParts, originalTexts: styled.originalTexts,
})
const editedZip = await JSZip.loadAsync(await editedExport.blob.arrayBuffer())
const editedXhtml = await editedZip.file('OEBPS/chapter1.xhtml').async('string')
check('A4 改动章改用生成正文', !/class="special"/.test(editedXhtml) && /<strong>加粗<\/strong>/.test(editedXhtml), editedXhtml)

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
