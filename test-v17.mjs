// V1.7 纯 Node 回归：EPUB3 导出结构、导入缺图收集、大纲重排算法
import JSZip from 'jszip'
import { buildEpubExport, parseFile, splitStructure, joinStructure, reorderOutline } from './src/formats.js'

let pass = 0
let fail = 0
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('PASS:', name) }
  else { fail++; console.log('FAIL:', name, detail) }
}

// ---------- A1：EPUB3 导出 ----------
const img = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='
const content = '⟦VOL:第一卷⟧\n⟦CH:第一章⟧\n正文一\n\n⟦IMG:cover.png⟧\n\n⟦CH:第二章⟧\n正文二'
const { blob } = await buildEpubExport('测试书', content, { 'cover.png': img }, { author: '作者', cover: 'cover.png' })
const zip = await JSZip.loadAsync(await blob.arrayBuffer())
const opf = await zip.file('OEBPS/content.opf').async('string')
const nav = await zip.file('OEBPS/nav.xhtml').async('string')
const ncx = await zip.file('OEBPS/toc.ncx').async('string')

check('OPF 版本为 3.0', /version="3\.0"/.test(opf), opf.slice(0, 160))
check('OPF 声明 nav 属性', /properties="nav"/.test(opf))
check('OPF 声明 cover-image 属性', /properties="cover-image"/.test(opf))
check('OPF 有 dcterms:modified', /dcterms:modified/.test(opf))
check('nav.xhtml 是语义目录', /epub:type="toc"/.test(nav))
check('nav 链接覆盖两章', /href="chapter1\.xhtml"/.test(nav) && /href="chapter2\.xhtml"/.test(nav), nav)
check('NCX 仍打包（老阅读器兼容）', !!ncx)
check('OPF/NCX uid 一致', opf.match(/urn:uuid:(\d+)/)?.[1] === ncx.match(/urn:uuid:(\d+)/)?.[1])
check('图片已打包', !!zip.file('OEBPS/images/cover.png'))

// ---------- A3：导入缺图收集 ----------
const z = new JSZip()
z.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
z.folder('META-INF').file('container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>')
const o = z.folder('OEBPS')
o.file('content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="B"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>缺图书</dc:title><dc:language>zh-CN</dc:language><dc:identifier id="B">urn:uuid:2</dc:identifier></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>')
o.file('c1.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章</title></head><body><h1>第一章</h1><p><img src="missing.png"/></p><p>正文</p></body></html>')
const buf = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
buf.name = '缺图书.epub'
const parsed = await parseFile(buf)
check('parseEpub 收集缺失图片', parsed.missingImages.includes('missing.png'), JSON.stringify(parsed.missingImages))
check('缺图不污染 images 表', Object.keys(parsed.images).length === 0, JSON.stringify(parsed.images))

// ---------- C3：大纲重排 ----------
const tree = '⟦VOL:卷一⟧\n⟦CH:章一⟧\n甲\n\n⟦CH:章二⟧\n乙\n\n⟦VOL:卷二⟧\n⟦CH:章三⟧\n丙'
const before = splitStructure(tree)
let after = reorderOutline(before, { type: 'ch', vi: 0, ci: 0 }, { type: 'ch', vi: 0, ci: 1, after: true })
check('章同卷下移：章二在前', joinStructure(after).indexOf('章二') < joinStructure(after).indexOf('章一'), joinStructure(after))
after = reorderOutline(before, { type: 'ch', vi: 0, ci: 0 }, { type: 'vol', vi: 1 })
check('章跨卷移到卷二末尾', splitStructure(joinStructure(after))[1].chapters.map((c) => c.title).join(',') === '章三,章一', joinStructure(after))
after = reorderOutline(before, { type: 'vol', vi: 0 }, { type: 'vol', vi: 1, after: true })
check('卷互换位置', joinStructure(after).indexOf('卷二') < joinStructure(after).indexOf('卷一'), joinStructure(after))
check('原结构未被就地修改', joinStructure(before).indexOf('章一') < joinStructure(before).indexOf('章二'))

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
