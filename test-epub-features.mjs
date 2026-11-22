// 单元测试：卷结构 split/join、阅读统计、EPUB 元数据与嵌套目录
import {
  volumeMark, chapterMark, findStructure, splitStructure, joinStructure,
  readingStats, buildEpubExport, splitChapters,
} from './src/formats.js'
import JSZip from 'jszip'

let pass = 0, fail = 0
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('PASS:', name) }
  else { fail++; console.log('FAIL:', name, detail) }
}

console.log('\n===== 卷/章结构 splitStructure / joinStructure =====')
{
  const text = [
    volumeMark('第一卷 初入江湖'),
    chapterMark('第一章 下山'),
    '山下初雪，少年启程。',
    chapterMark('第二章 相逢'),
    '江湖路远，故人相逢。',
    volumeMark('第二卷 风波起'),
    chapterMark('第三章 夜雨'),
    '雨夜孤灯，剑影横斜。',
  ].join('\n')
  const nodes = findStructure(text)
  check('结构节点 = 2卷+3章', nodes.length === 5 && nodes.filter(n => n.type === 'vol').length === 2, JSON.stringify(nodes.map(n=>n.type)))
  const vols = splitStructure(text)
  check('拆成 2 卷', vols.length === 2, String(vols.length))
  check('第一卷 2 章', vols[0].chapters.length === 2, JSON.stringify(vols[0]))
  check('第二卷 1 章', vols[1].chapters.length === 1)
  check('卷名正确', vols[0].title === '第一卷 初入江湖' && vols[1].title === '第二卷 风波起')
  const rejoined = joinStructure(vols)
  const vols2 = splitStructure(rejoined)
  check('往返后结构一致', JSON.stringify(vols2) === JSON.stringify(vols), JSON.stringify(vols2))
}

console.log('\n===== 无卷文档兼容（旧文档） =====')
{
  const old = chapterMark('第一章') + '\n正文一\n\n' + chapterMark('第二章') + '\n正文二'
  const vols = splitStructure(old)
  check('旧文档归入单一隐含卷', vols.length === 1 && vols[0].implicit === true)
  check('旧文档章节数 2', vols[0].chapters.length === 2)
  const rejoined = joinStructure(vols)
  check('旧文档往返章节保留', splitChapters(rejoined).length === 2)
}

console.log('\n===== 阅读统计 readingStats =====')
{
  const text = [
    volumeMark('卷一'), chapterMark('章一'), '甲'.repeat(400),
    chapterMark('章二'), '乙'.repeat(200),
    volumeMark('卷二'), chapterMark('章三'), '丙'.repeat(800),
  ].join('\n')
  const s = readingStats(text)
  check('总字数 = 1400', s.chars === 1400, String(s.chars))
  check('章节数 = 3', s.chapters === 3, String(s.chapters))
  check('卷数 = 2', s.volumes === 2, String(s.volumes))
  check('预计阅读 = 4 分钟(1400/400)', s.minutes === 4, String(s.minutes))
  check('各章字数正确', s.volumeList[0].chapters[0].chars === 400 && s.volumeList[1].chapters[0].chars === 800, JSON.stringify(s.volumeList.map(v=>v.chapters.map(c=>c.chars))))
}

console.log('\n===== EPUB 导出：元数据 + 嵌套 NCX =====')
{
  const coverPng = 'data:image/png;base64,iVBORw0KGgo='
  const text = [
    volumeMark('第一卷'), chapterMark('章一'), '正文内容一' + '字'.repeat(20),
    chapterMark('章二'), '正文内容二' + '字'.repeat(20),
    volumeMark('第二卷'), chapterMark('章三'), '⟦IMG:cover.png⟧正文三',
  ].join('\n')
  const meta = { author: '张三', description: '一部测试小说', cover: 'cover.png' }
  const built = await buildEpubExport('测试书名', text, { 'cover.png': coverPng }, meta)
  const zip = await JSZip.loadAsync(await built.blob.arrayBuffer())
  const opf = await zip.file('OEBPS/content.opf').async('string')
  const ncx = await zip.file('OEBPS/toc.ncx').async('string')
  check('opf 含书名', opf.includes('<dc:title>测试书名</dc:title>'))
  check('opf 含作者', opf.includes('<dc:creator>张三</dc:creator>'))
  check('opf 含简介', opf.includes('<dc:description>一部测试小说</dc:description>'))
  check('opf 含封面 meta', /name="cover"/.test(opf), opf)
  check('opf 封面 item properties', /properties="cover-image"/.test(opf))
  check('opf 有 3 个章节 item', (opf.match(/media-type="application\/xhtml\+xml"/g) || []).length === 3)
  check('ncx 有 2 个卷 navPoint（嵌套）', (ncx.match(/<navPoint/g) || []).length === 5, ncx) // 2卷+3章
  check('ncx 卷标签正确', ncx.includes('<text>第一卷</text>') && ncx.includes('<text>第二卷</text>'))
  check('ncx 嵌套结构（卷含子章）', /<navPoint[^>]*>\s*<navLabel><text>第一卷<\/text><\/navLabel>\s*<content[^>]*\/>\s*<navPoint/.test(ncx), ncx.slice(0, 800))
  check('封面图被打包', !!zip.file('OEBPS/images/cover.png'))
  check('正文图片还原为 img 标签', (await zip.file('OEBPS/chapter3.xhtml').async('string')).includes('<img src="images/cover.png"'))
}

console.log('\n===== 元数据缺省（旧文档不含 meta） =====')
{
  const built = await buildEpubExport('无元数据', chapterMark('章') + '\n正文', {}, {})
  const zip = await JSZip.loadAsync(await built.blob.arrayBuffer())
  const opf = await zip.file('OEBPS/content.opf').async('string')
  check('无作者时不写 dc:creator', !opf.includes('dc:creator'))
  check('无封面时不写 cover meta', !opf.includes('name="cover"'))
}

console.log(`\n===== 结果: ${pass} PASS / ${fail} FAIL =====`)
process.exit(fail ? 1 : 0)
