/* v1.19 EPUB 质量单测：封面页/landmarks/稳定 ID/结构自检（纯 Node，无需浏览器） */
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { buildEpubExport, makeUuid, bookIdentifier } from './src/formats.js'

let pass = 0
let fail = 0
function check(name, fn) {
  try { fn(); pass++; console.log(`✓ ${name}`) }
  catch (e) { fail++; console.log(`✗ ${name}\n  ${e.message}`) }
}

const COVER_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='
const content = '⟦VOL:第一卷⟧\n⟦CH:第一章 开始⟧\n\n这是正文第一段。\n\n这是第二段。'

async function build(meta = {}, extra = {}) {
  const built = await buildEpubExport('测试书', content, { 'cover.png': COVER_PNG }, meta, extra)
  const zip = await JSZip.loadAsync(built.blob)
  const text = async (p) => zip.file(p) ? zip.file(p).async('string') : null
  return { built, zip, text }
}

check('makeUuid 生成标准 v4', () => {
  const id = makeUuid()
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
})

check('bookIdentifier 稳定：urn 前缀直接沿用', () => {
  const u = makeUuid()
  assert.equal(bookIdentifier(`urn:uuid:${u}`, 'other-id'), `urn:uuid:${u}`)
})

const t1 = await build({ cover: 'cover.png', author: '作者' })
check('封面图设为封面时生成 cover.xhtml', async () => {
  const cover = await t1.text('OEBPS/cover.xhtml')
  assert.ok(cover, '应有 cover.xhtml')
  assert.match(cover, /epub:type="cover"/)
  assert.match(cover, /images\/cover\.png/)
})

check('OPF manifest 含 coverpage，spine 首位为 coverpage', async () => {
  const opf = await t1.text('OEBPS/content.opf')
  assert.match(opf, /<item id="coverpage" href="cover\.xhtml"/)
  const spine = opf.match(/<spine[\s\S]*?<\/spine>/)[0]
  assert.match(spine, /itemref idref="coverpage"/)
  assert.ok(spine.indexOf('coverpage') < spine.indexOf('titlepage'))
  assert.match(opf, /properties="cover-image"/)
  assert.match(opf, /<meta name="cover" content="img\d+"\/>/)
})

check('nav.xhtml 含 landmarks（cover/toc/bodymatter）', async () => {
  const nav = await t1.text('OEBPS/nav.xhtml')
  assert.match(nav, /epub:type="landmarks"/)
  assert.match(nav, /epub:type="cover" href="cover\.xhtml"/)
  assert.match(nav, /epub:type="toc" href="nav\.xhtml"/)
  assert.match(nav, /epub:type="bodymatter" href="chapter1\.xhtml"/)
})

check('无封面时不生成 cover.xhtml，spine 从扉页开始', async () => {
  const t = await build({ author: '作者' })
  assert.equal(await t.text('OEBPS/cover.xhtml'), null)
  const opf = await t.text('OEBPS/content.opf')
  assert.ok(!/coverpage/.test(opf))
  assert.ok(t.built.check.ok, '自检应通过')
})

check('导出自检结构通过（mimetype/OPF/章节/图片齐全）', () => {
  assert.equal(t1.built.check.ok, true, JSON.stringify(t1.built.check.issues))
})

check('返回 identifier 与 OPF 一致', async () => {
  const opf = await t1.text('OEBPS/content.opf')
  assert.ok(opf.includes(`<dc:identifier id="BookId">${t1.built.identifier}</dc:identifier>`))
})

check('identifier 写入 meta 后重复导出保持不变', async () => {
  const first = await build({ cover: 'cover.png', identifier: t1.built.identifier })
  const second = await build({ cover: 'cover.png', identifier: first.built.identifier })
  assert.equal(first.built.identifier, second.built.identifier)
  assert.equal(first.built.identifier, t1.built.identifier)
})

check('mimetype 首条目且 STORE', async () => {
  const entries = Object.keys(t1.zip.files)
  assert.equal(entries[0], 'mimetype')
  assert.equal(t1.zip.files['mimetype']._data.compression, 'STORE')
})

console.log(`\n${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
