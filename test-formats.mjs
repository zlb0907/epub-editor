import { findChapters, splitChapters, chapterMark, parseFile, buildEpubExport, assessTextQuality, decodeWithEncoding, detectAds, cleanAds, cleanText } from './src/formats.js'
import JSZip from 'jszip'
import { readFileSync } from 'node:fs'

let pass = 0, fail = 0
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS:', name) }
  else { fail++; console.log('FAIL:', name, extra) }
}

// --- 章节标记纯函数 ---
const text = `${chapterMark('第一章 开端')}\n这是第一章正文。\n\n${chapterMark('第二章 发展')}\n这是第二章正文。\n\n${chapterMark('第三章 结局')}\n完。`
const chapters = findChapters(text)
check('findChapters 识别 3 章', chapters.length === 3, JSON.stringify(chapters.map(c=>c.title)))
check('findChapters 标题正确', chapters[0].title === '第一章 开端' && chapters[2].title === '第三章 结局')
const split = splitChapters(text)
check('splitChapters 拆出 3 章', split.length === 3)
check('splitChapters 正文正确', split[0].text.includes('第一章正文') && !split[0].text.includes('第二章正文'), split[0].text)
check('splitChapters 末章正确', split[2].text.includes('完。'))
const single = splitChapters('普通 txt 全文，没有章节标记。')
check('无标记视为单章', single.length === 1 && single[0].title === '正文')
check('chapterMark 清洗换行', !chapterMark('a\nb').includes('\n'))

// --- 构造一个多章 + 图片 EPUB 测试 parseFile ---
async function makeEpub() {
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.folder('META-INF').file('container.xml', `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`)
  const oebps = zip.folder('OEBPS')
  oebps.file('content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="Text/c1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="Text/c2.xhtml" media-type="application/xhtml+xml"/>
    <item id="img1" href="Images/cover.png" media-type="image/png"/>
  </manifest><spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/></spine></package>`)
  oebps.file('toc.ncx', `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>
    <navPoint id="a"><navLabel><text>序章</text></navLabel><content src="Text/c1.xhtml"/></navPoint>
    <navPoint id="b"><navLabel><text>正文</text></navLabel><content src="Text/c2.xhtml"/></navPoint>
  </navMap></ncx>`)
  oebps.folder('Text').file('c1.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>序章标题</h1><p><img src="../Images/cover.png"/>这里有图。</p></body></html>`)
  oebps.folder('Text').file('c2.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第二章</h1><p>第二章的正文内容。</p></body></html>`)
  oebps.folder('Images').file('cover.png', new Uint8Array([137,80,78,71,13,10,26,10]), { compression: 'STORE' })
  const blob = await zip.generateAsync({ type: 'nodebuffer' })
  return new Blob([blob])
}

const epubBlob = await makeEpub()
const epubBuf = new Uint8Array(await epubBlob.arrayBuffer())
// JSZip 在 Node 下认 Uint8Array/Buffer，不认 Blob；浏览器里真实 File 对象两者都支持
const fakeFile = epubBuf
fakeFile.name = '测试书.epub'
const parsed = await parseFile(fakeFile)
check('EPUB 解析为 epub 格式', parsed.format === 'epub')
check('EPUB 提取 2 章', parsed.chapters === 2, 'chapters=' + parsed.chapters)
check('EPUB 含章节标记', parsed.content.includes('⟦CH:序章⟧') && parsed.content.includes('⟦CH:正文⟧'), parsed.content.slice(0,120))
check('EPUB 章节按 NCX 标题', parsed.content.includes('⟦CH:序章⟧') && !parsed.content.includes('⟦CH:序章标题⟧'))
check('EPUB 图片转占位符', parsed.content.includes('⟦IMG:cover.png⟧'), parsed.content.slice(0,200))
check('EPUB 图片存 images', parsed.images && parsed.images['cover.png'] && parsed.images['cover.png'].startsWith('data:image/png;base64,'))
check('EPUB 正文去标签', parsed.content.includes('这里有图') && parsed.content.includes('第二章的正文内容'))

// --- 导出还原：把解析结果重新打包，验证结构 ---
const built = await buildEpubExport('测试书', parsed.content, parsed.images)
const outZip = await JSZip.loadAsync(await built.blob.arrayBuffer())
const outFiles = Object.keys(outZip.files)
check('导出含 2 个章节文件', outFiles.filter(n=>/chapter\d+\.xhtml$/.test(n)).length === 2, outFiles.join(','))
check('导出含图片文件', outFiles.includes('OEBPS/images/cover.png'), outFiles.join(','))
const chap1 = await outZip.file('OEBPS/chapter1.xhtml').async('string')
check('导出章节1还原 img 标签', chap1.includes('<img src="images/cover.png"'), chap1.slice(0,300))
check('导出章节1不含占位符', !chap1.includes('⟦IMG:') && !chap1.includes('⟦CH:'))
const opf = await outZip.file('OEBPS/content.opf').async('string')
check('导出 OPF 含扉页+2章 itemref', (opf.match(/<itemref/g)||[]).length === 3
  && opf.includes('idref="titlepage"') && opf.includes('idref="ch1"') && opf.includes('idref="ch2"'))
check('导出 OPF 含图片 item', opf.includes('images/cover.png'))
const ncx = await outZip.file('OEBPS/toc.ncx').async('string')
check('导出 NCX 含 2 navPoint', (ncx.match(/<navPoint/g)||[]).length === 2)

// --- 单章文档（无标记）导出兼容 ---
const builtSingle = await buildEpubExport('单章书', '这是一整篇没有章节标记的正文。', null)
const singleZip = await JSZip.loadAsync(await builtSingle.blob.arrayBuffer())
check('单章导出 1 个章节文件', Object.keys(singleZip.files).filter(n=>/chapter\d+\.xhtml$/.test(n)).length === 1)

// --- 解码质量评估：乱码/二进制识别 ---
check('正常简体中文不判乱码', assessTextQuality('这是一个正常的中文小说段落，里面有很多常用的汉字与标点，读起来通顺。').garbled === false)
check('正常英文不判乱码', assessTextQuality('This is a normal English paragraph with common letters and words.').garbled === false)
check('空文本不判乱码', assessTextQuality('').garbled === false)
check('大量替换字符判乱码', assessTextQuality('\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd').garbled === true)
check('大量控制字符判乱码', assessTextQuality('标题\0\x01\x02\x03\x04\x05\x06\x07\x08\x0b\x0c\x0e\x0f\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f内容').garbled === true)
// 用 GB18030 强解随机二进制字节，模拟过去的“假中文”乱码
const randBytes = new Uint8Array(4000)
for (let i = 0; i < randBytes.length; i++) randBytes[i] = 0x81 + (i * 37) % 126
const fakeChinese = decodeWithEncoding(randBytes.buffer, 'gb18030').content
check('随机字节GBK解出的生僻字判乱码', assessTextQuality(fakeChinese).garbled === true, 'len=' + fakeChinese.length)

// --- 网文广告识别回归：导出端是静默清洗，宁可漏删也绝不能误删正文 ---
const adSample = `第一章 开端
正文第一行。
m.2 他走进屋里，看见桌上放着一封信。
m.生物老师说要早睡
每日更新qq群1036635493
每日更新qq群
①搜书神器
②每天500本历史更新合集链接:
https://www.kdocs.cn/l/ckGvo3Kkf4QP
正文第二行。`
check('广告识别恰好 5 行', detectAds(adSample).count === 5, JSON.stringify(detectAds(adSample)))
const cleaned = cleanAds(adSample)
check('cleanAds 保留 m. 开头的正文与章节', cleaned.includes('m.2 他走进屋里') && cleaned.includes('m.生物老师说要早睡') && cleaned.includes('第一章 开端') && cleaned.includes('正文第二行。'))
check('cleanAds 删净推广行与短链', !cleaned.includes('每日更新') && !cleaned.includes('搜书神器') && !cleaned.includes('kdocs.cn'))
check('cleanText 同样不误删正文', cleanText(adSample).text.includes('m.2 他走进屋里'))
check('章节标记行永不被当广告', detectAds(`${chapterMark('第一章 开端')}\n每日更新qq群123`).count === 1)

// --- 原生桥调用形态静态检查 ---
// Android WebView 的 addJavascriptInterface 方法一旦被赋给变量再独立调用就会丢 this，
// Chromium 抛 "Java bridge method can't be invoked on a non-injected object"，反馈提交必失败。
const mainSrc = readFileSync(new URL('./src/main.js', import.meta.url), 'utf8')
const sStart = mainSrc.indexOf('function submitSuggestion()')
const sEnd = mainSrc.indexOf('els.btnBackups.addEventListener', sStart)
const suggestFn = sStart >= 0 && sEnd > sStart ? mainSrc.slice(sStart, sEnd) : ''
check('意见反馈以 host.submitSuggestion() 成员调用', /host\.submitSuggestion\(text,/.test(suggestFn))
check('意见反馈不再 detached 调用桥方法', !/Promise\.resolve\(bridge\(/.test(suggestFn) && !/const bridge\s*=\s*window\.EpubEditor/.test(suggestFn))
check('微信外部打开仍是成员调用 takePendingFile()', /bridge\.takePendingFile\(\)/.test(mainSrc))

console.log(`\n===== 结果: ${pass} PASS / ${fail} FAIL =====`)
process.exit(fail ? 1 : 0)
