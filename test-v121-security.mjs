/* v1.21 回归：目录页不被当作扉页误吞、预览属性转义、缺 ID/卷往返保持 */
import { parseFile, buildPreviewHtml, buildEpubExport, splitStructure } from './src/formats.js'
import JSZip from 'jszip'

let pass = 0, fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('PASS:', name) }
  else { fail++; console.log('FAIL:', name, detail) }
}
const CONTAINER = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
const xhtml = (title, body, type = '') => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body${type ? ` epub:type="${type}"` : ''}><h1>${title}</h1><p>${body}</p></body></html>`

async function makeBook({ includeFront = true, coverInNav = false } = {}) {
  const z = new JSZip()
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  z.folder('META-INF').file('container.xml', CONTAINER)
  const o = z.folder('OEBPS')
  const items = [
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="c1" href="cover.xhtml" media-type="application/xhtml+xml"/>',
    '<item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>',
  ]
  if (includeFront) items.push('<item id="titlepage" href="title_page.xhtml" media-type="application/xhtml+xml"/>')
  const spine = ['<itemref idref="c1"/>', '<itemref idref="c2"/>']
  if (includeFront) spine.unshift('<itemref idref="titlepage" linear="yes"/>')
  o.file('content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>边界书</dc:title></metadata><manifest>${items.join('')}</manifest><spine toc="ncx">${spine.join('')}</spine></package>`)
  const np = (id, label, href) => `<navPoint id="${id}" playOrder="1"><navLabel><text>${label}</text></navLabel><content src="${href}"/></navPoint>`
  const navPoints = coverInNav
    ? np('n1', '第一章 封面风波', 'cover.xhtml') + np('n2', '第二章 后续', 'c2.xhtml')
    : np('n2', '第二章 后续', 'c2.xhtml')
  o.file('toc.ncx', `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><head><meta name="dtb:uid" content="urn:uuid:9"/></head><docTitle><text>边界书</text></docTitle><navMap>${navPoints}</navMap></ncx>`)
  o.file('cover.xhtml', xhtml('封面风波', '这一章其实讲的是一个关于封面的故事，正文不能丢。'))
  o.file('c2.xhtml', xhtml('后续', '第二章正文。'))
  if (includeFront) o.file('title_page.xhtml', xhtml('边界书', '作者：测试', 'titlepage'))
  const buf = await z.generateAsync({ type: 'nodebuffer' })
  buf.name = '边界书.epub'
  return buf
}

// 1. 目录里显式列出的 cover.xhtml 属于正文，不能被文件名规则误吞
{
  const book = await parseFile(await makeBook({ includeFront: true, coverInNav: true }))
  check('目录中的 cover.xhtml 正文被保留', book.content.includes('这一章其实讲的是一个关于封面的故事'), book.content.slice(0, 200))
  check('目录中的 cover.xhtml 用 NCX 标题', book.content.includes('⟦CH:第一章 封面风波⟧'), book.content.slice(0, 160))
  check('扉页仍被跳过', !book.content.includes('⟦CH:边界书⟧'), book.content.slice(0, 160))
  check('章节数为 2', book.chapters === 2, String(book.chapters))
}

// 2. 不在目录里、带 epub:type 的扉页仍被跳过（原修复不回退）
{
  const book = await parseFile(await makeBook({ includeFront: true, coverInNav: false }))
  check('无 NCX 记录时 cover.xhtml 按功能页跳过', !book.content.includes('关于封面的故事'), book.content.slice(0, 200))
  check('无 NCX 记录时后续章仍在', book.content.includes('第二章正文'), book.content.slice(0, 200))
}

// 3. 预览 HTML 对图片名/链接做属性转义，不产生可执行属性
{
  const evilName = 'pic" onerror="window.__XSS=1'
  const html = buildPreviewHtml('安全书', `正文\n⟦IMG:${evilName}⟧`, { [evilName]: 'data:image/png;base64,AAAA' }, {})
  // 只匹配「= 后紧跟引号」的真实属性；&quot; 属于 alt 文本，不算属性
  check('预览不产生未转义 onerror 属性', !/<img\b[^>]*\sonerror\s*=\s*["']/i.test(html), html.slice(html.indexOf('<img') - 30, html.indexOf('<img') + 180))
  check('预览图片名被转义', html.includes('&quot;'), '')
}

// 4. 往返链路仍保持（本轮改动未破坏 isFrontMatterPage）
{
  const book = await parseFile(await makeBook({ includeFront: true, coverInNav: true }))
  const out = await buildEpubExport('往返安全书', book.content, {}, {})
  check('导出自检通过', out.check && out.check.ok, JSON.stringify(out.check))
  const back = await parseFile(Object.assign(await out.blob.arrayBuffer(), { name: '往返安全书.epub' }))
  check('往返后章节数不变', splitStructure(back.content).reduce((n, v) => n + v.chapters.length, 0) === 2, back.content.slice(0, 200))
  check('往返后没有多出书名章', !back.content.includes('⟦CH:往返安全书⟧'), back.content.slice(0, 160))
}

console.log(`\n===== 结果: ${pass} PASS / ${fail} FAIL =====`)
if (fail) process.exit(1)
