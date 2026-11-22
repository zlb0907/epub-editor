// 单元测试：章节重建 joinChapters + EPUB 合并 mergeEpubs
import { joinChapters, mergeEpubs, splitChapters, findChapters, chapterMark } from './src/formats.js'

let pass = 0, fail = 0
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('PASS:', name) }
  else { fail++; console.log('FAIL:', name, detail) }
}

console.log('\n===== joinChapters / splitChapters 往返 =====')
{
  const chapters = [
    { title: '第一章 起始', text: '这是第一节的正文。' },
    { title: '第二章 转折', text: '这是第二节的正文。' },
    { title: '第三章 尾声', text: '这是第三节的正文。' },
  ]
  const joined = joinChapters(chapters)
  check('重建后含 3 个章节标记', findChapters(joined).length === 3, JSON.stringify(joined))
  const back = splitChapters(joined)
  check('往返后章节数一致', back.length === 3)
  check('往返后标题保留', back.map((c) => c.title).join('|') === chapters.map((c) => c.title).join('|'), back.map((c) => c.title).join('|'))
  check('往返后正文保留', back.map((c) => c.text).join('') === chapters.map((c) => c.text).join(''), back.map((c) => c.text).join(''))
}

console.log('\n===== 排序 / 删除 / 重命名（通过 joinChapters 应用层逻辑） =====')
{
  const chapters = splitChapters(joinChapters([
    { title: 'A', text: '甲' }, { title: 'B', text: '乙' }, { title: 'C', text: '丙' },
  ]))
  ;[chapters[0], chapters[2]] = [chapters[2], chapters[0]]
  const reordered = splitChapters(joinChapters(chapters))
  check('排序后首章为 C', reordered[0].title === 'C' && reordered[0].text === '丙', JSON.stringify(reordered))
  chapters[1].title = 'B改名'
  const renamed = splitChapters(joinChapters(chapters))
  check('重命名生效', renamed[1].title === 'B改名')
  const removed = chapters.filter((_, i) => i !== 0)
  const afterDel = splitChapters(joinChapters(removed))
  check('删除后剩 2 章', afterDel.length === 2)
}

console.log('\n===== 单章删除标记保留正文 =====')
{
  const one = splitChapters(chapterMark('唯一章') + '\n保留的正文')
  check('单章拆分正文正确', one.length === 1 && one[0].text.includes('保留的正文'))
}

console.log('\n===== mergeEpubs：多书合并、图片去重前缀 =====')
{
  const entries = [
    {
      name: '书名甲.epub',
      parsed: {
        format: 'epub',
        content: `${chapterMark('甲-第一章')}\n甲的内容一\n\n${chapterMark('甲-第二章')}\n甲的内容二\n\n⟦IMG:cover.jpg⟧`,
        images: { 'cover.jpg': 'data:image/jpeg;base64,AAAA', 'pic.png': 'data:image/png;base64,BBBB' },
        chapters: 2,
      },
    },
    {
      name: '书名乙.epub',
      parsed: {
        format: 'epub',
        content: `${chapterMark('乙-第一章')}\n乙的内容一\n\n⟦IMG:cover.jpg⟧\n⟦IMG:插画.png⟧`,
        images: { 'cover.jpg': 'data:image/jpeg;base64,CCCC', '插画.png': 'data:image/png;base64,DDDD' },
        chapters: 1,
      },
    },
  ]
  const merged = await mergeEpubs(entries)
  check('合并章节数 = 3', merged.chapters === 3, String(merged.chapters))
  const marks = findChapters(merged.content)
  check('合并后 3 个章节标记', marks.length === 3, JSON.stringify(merged.content))
  check('章节顺序 甲1-甲2-乙1', marks.map((m) => m.title).join('|') === '甲-第一章|甲-第二章|乙-第一章', marks.map((m) => m.title).join('|'))
  const imgNames = Object.keys(merged.images)
  check('图片全部保留且无覆盖（4 张）', imgNames.length === 4, imgNames.join('|'))
  check('图片带书名前缀去重', imgNames.some((n) => n.startsWith('书名甲_')) && imgNames.some((n) => n.startsWith('书名乙_')), imgNames.join('|'))
  check('甲书封面指向甲前缀', merged.content.includes('⟦IMG:书名甲_cover.jpg⟧'), merged.content)
  check('乙书封面指向乙前缀', merged.content.includes('⟦IMG:书名乙_cover.jpg⟧'), merged.content)
  check('图片二进制未串（甲封面仍AAAA）', merged.images['书名甲_cover.jpg'] === 'data:image/jpeg;base64,AAAA')
  check('图片二进制未串（乙封面仍CCCC）', merged.images['书名乙_cover.jpg'] === 'data:image/jpeg;base64,CCCC')
}

console.log('\n===== mergeEpubs：跳过非 EPUB / 空书 =====')
{
  const merged = await mergeEpubs([
    { name: 'x.txt', parsed: { format: 'txt', content: '不该出现', images: {} } },
    { name: '空.epub', parsed: { format: 'epub', content: '', images: {}, chapters: 0 } },
  ])
  check('跳过非 EPUB 与空书', merged.content === '' && Object.keys(merged.images).length === 0, JSON.stringify(merged))
}

console.log(`\n===== 结果: ${pass} PASS / ${fail} FAIL =====`)
process.exit(fail ? 1 : 0)
