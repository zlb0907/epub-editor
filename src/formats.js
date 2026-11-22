import JSZip from 'jszip'

export function detectFormat(filename) {
  const lower = (filename || '').toLowerCase()
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'md'
  if (lower.endsWith('.epub')) return 'epub'
  return 'txt'
}

export function formatLabel(fmt) {
  return { txt: 'TXT', md: 'Markdown', epub: 'EPUB' }[fmt] || 'TXT'
}

/* ============================================================
 * 编码检测与解码
 * 支持：UTF-8(BOM/无BOM) / UTF-16 LE·BE(BOM/无BOM) /
 *       UTF-32 LE·BE(BOM) / GBK·GB18030 / Big5(繁体)
 * 思路：
 *   1) 先看 BOM（最可靠，UTF-32 要先于 UTF-16 判断）
 *   2) 无 BOM 时用字节中 0x00 的分布规律识别 UTF-16
 *   3) 严格 UTF-8 解码，能过且无替换字符即 UTF-8
 *   4) 剩余按简体/繁体高频字命中数，判定 GB18030 还是 Big5
 * ============================================================ */

// 高频汉字（简体 + 繁体），用于区分 GB18030 / Big5
const COMMON_HANZI = new Set((
  '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿际商' +
  '這個們來說國學著裡後為過還進種將開無圖書長門問間電對邊動業實體現產發會東車馬鳥魚龍鳳龜麟臺灣'
).split(''))

function commonScore(s) {
  let n = 0
  const lim = Math.min(s.length, 20000)
  for (let i = 0; i < lim; i++) if (COMMON_HANZI.has(s[i])) n++
  return n
}

function replacementCount(s) {
  let n = 0
  const lim = Math.min(s.length, 20000)
  for (let i = 0; i < lim; i++) if (s.charCodeAt(i) === 0xfffd) n++
  return n
}

// UTF-32 手动解码（TextDecoder 不原生支持 utf-32）
function decodeUtf32(bytes, littleEndian) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let out = ''
  for (let i = 4; i + 3 < bytes.length; i += 4) {
    const cp = littleEndian ? dv.getUint32(i, true) : dv.getUint32(i, false)
    if (cp === 0xfeff) continue
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      out += '\ufffd'
      continue
    }
    out += String.fromCodePoint(cp)
  }
  return out
}

// 无 BOM 的 UTF-16：靠 0x00 字节在奇/偶位的分布判断
function detectUtf16(bytes) {
  const len = bytes.length
  if (len < 4) return null
  const lim = Math.min(len, 8192)
  let evenZero = 0, oddZero = 0
  for (let i = 0; i < lim; i++) {
    if (bytes[i] === 0) {
      if ((i & 1) === 0) evenZero++
      else oddZero++
    }
  }
  const totalZero = evenZero + oddZero
  if (totalZero < 4 || totalZero / lim < 0.04) return null
  if (oddZero > evenZero * 3) return 'utf-16le'
  if (evenZero > oddZero * 3) return 'utf-16be'
  return null
}

// 在 GB18030 与 Big5 之间判定
function guessChinese(bytes) {
  let gb = '', big = ''
  try { gb = new TextDecoder('gb18030').decode(bytes) } catch { /* ignore */ }
  try { big = new TextDecoder('big5').decode(bytes) } catch { /* ignore */ }
  const gbRep = replacementCount(gb)
  const bigRep = replacementCount(big)
  const repThreshold = Math.max(2, Math.floor(big.length * 0.002))
  if (gbRep === 0 && bigRep > repThreshold) return 'gb18030'
  if (bigRep === 0 && gbRep > repThreshold) return 'big5'
  return commonScore(big) > commonScore(gb) ? 'big5' : 'gb18030'
}

export const ENCODINGS = [
  { value: 'auto', label: '自动识别' },
  { value: 'utf-8', label: 'UTF-8' },
  { value: 'gb18030', label: 'GBK / GB18030' },
  { value: 'big5', label: 'Big5（繁体）' },
  { value: 'utf-16le', label: 'UTF-16 LE' },
  { value: 'utf-16be', label: 'UTF-16 BE' },
]

export function encodingLabel(enc) {
  const item = ENCODINGS.find((e) => e.value === enc)
  return item ? item.label : (enc || '自动识别').toUpperCase()
}

/**
 * 解码字节。encoding='auto' 时自动检测，否则按指定编码解码。
 * 返回 { content, encoding }
 */
export function decodeWithEncoding(buf, encoding = 'auto') {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  const len = bytes.length
  if (!len) return { content: '', encoding }

  // ---- 手动指定编码 ----
  if (encoding !== 'auto') {
    let b = bytes
    // 手动指定时跳过 BOM，避免 BOM 字符混进正文
    if (encoding === 'utf-8' && len >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      b = bytes.subarray(3)
    }
    if (encoding === 'utf-16le' && len >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      b = bytes.subarray(2)
    }
    if (encoding === 'utf-16be' && len >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      b = bytes.subarray(2)
    }
    try {
      return { content: new TextDecoder(encoding).decode(b), encoding }
    } catch {
      // 该编码不被 WebView 支持时，回退到自动检测
    }
  }

  // ---- 1. BOM 检测（UTF-32 必须先于 UTF-16）----
  if (len >= 4 && bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0x00 && bytes[3] === 0x00) {
    return { content: decodeUtf32(bytes, true), encoding: 'utf-32le' }
  }
  if (len >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0xfe && bytes[3] === 0xff) {
    return { content: decodeUtf32(bytes, false), encoding: 'utf-32be' }
  }
  if (len >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { content: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8' }
  }
  if (len >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { content: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' }
  }
  if (len >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { content: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' }
  }

  // ---- 2. 无 BOM 的 UTF-16 ----
  const u16 = detectUtf16(bytes)
  if (u16) {
    return { content: new TextDecoder(u16).decode(bytes), encoding: u16 }
  }

  // ---- 3. 严格 UTF-8 ----
  try {
    const s = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (replacementCount(s) === 0) return { content: s, encoding: 'utf-8' }
  } catch { /* not UTF-8 */ }

  // ---- 4. 中文编码：GB18030 / Big5 ----
  const enc = guessChinese(bytes)
  try {
    return { content: new TextDecoder(enc).decode(bytes), encoding: enc }
  } catch {
    return { content: new TextDecoder('gb18030').decode(bytes), encoding: 'gb18030' }
  }
}

/* ============================================================
 * 解码质量评估：识别乱码 / 二进制
 * 思路（不依赖扩展名，纯看解码后的文本本身）：
 *   1) U+FFFD 替换字符过多 → 解码失败
 *   2) C0/C1 控制字符（除 \t\n\r）过多 → 二进制文件
 *   3) 汉字样本足够但常用字覆盖率极低 → GB18030 把随机字节
 *      映射成了一堆生僻字，属于典型的“假中文”乱码
 * 只对 TXT/MD 这类按字节解码的文本使用；EPUB 结构明确，不评估。
 * ============================================================ */
export function assessTextQuality(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return { garbled: false, score: 1, reason: '' }
  }
  const lim = Math.min(text.length, 50000)
  let total = 0
  let replacement = 0
  let control = 0
  let cjk = 0
  let commonCjk = 0
  for (let i = 0; i < lim; i++) {
    const ch = text[i]
    const cp = text.charCodeAt(i)
    total++
    if (cp === 0xfffd) { replacement++; continue }
    // C0（排除制表/换行/回车）与 C1 控制区
    if ((cp < 0x20 && cp !== 9 && cp !== 10 && cp !== 13) || (cp >= 0x7f && cp < 0xa0)) {
      control++
      continue
    }
    if (cp >= 0x4e00 && cp <= 0x9fff) {
      cjk++
      if (COMMON_HANZI.has(ch)) commonCjk++
    }
  }
  if (total === 0) return { garbled: false, score: 1, reason: '' }
  const repRatio = replacement / total
  const ctrlRatio = control / total
  if (repRatio > 0.02) {
    return { garbled: true, score: 0, reason: '解码失败字符过多' }
  }
  if (ctrlRatio > 0.01) {
    return { garbled: true, score: 0, reason: '包含大量控制字符，疑似二进制文件' }
  }
  if (cjk >= 20) {
    const ratio = commonCjk / cjk
    if (ratio < 0.12) {
      return { garbled: true, score: ratio, reason: '汉字多为生僻字，疑似编码识别错误' }
    }
  }
  return { garbled: false, score: 1, reason: '' }
}

// 兼容旧调用
function decodeBuffer(buf) {
  return decodeWithEncoding(buf, 'auto').content
}

/* ============================================================
 * EPUB / HTML 处理
 * ============================================================ */

function stripHtml(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// EPUB 内的 XHTML 可能不是 UTF-8：先读 XML 声明的 encoding，再看 BOM
function decodeEpubHtml(bytes) {
  const len = bytes.length
  if (!len) return ''
  if (len >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  if (len >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (len >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(512, len)))
  const m = head.match(/<\?xml[^>]*encoding\s*=\s*["']([\w.-]+)["']/i)
  if (m) {
    try {
      return new TextDecoder(m[1].toLowerCase()).decode(bytes)
    } catch { /* fall through */ }
  }
  return decodeWithEncoding(bytes, 'auto').content
}

function escapeXml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function escapeHtml(s) {
  return escapeXml(s)
}

const MIMETYPE = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

/* ---------- 卷 / 章节 / 图片 内联标记 ----------
 * 编辑器始终编辑一整篇纯文本，结构以特殊标记行内联：
 *   ⟦VOL:卷名⟧      卷（可选，用于多级目录）
 *   ⟦CH:章节标题⟧   章节分隔与标题
 *   ⟦IMG:文件名⟧    图片占位（真实二进制存在 doc.images）
 * 这样自动保存/备份/编码切换/查找替换都沿用既有纯文本逻辑，无需特殊分支。
 */
const CH_TOKEN_RE = /⟦CH:([^⟧\r\n]*)⟧/g
const VOL_TOKEN_RE = /⟦VOL:([^⟧\r\n]*)⟧/g
const IMG_TOKEN_RE = /⟦IMG:([^⟧]+)⟧/g

export function chapterMark(title) {
  const t = (title || '正文').replace(/[\r\n⟦⟧]/g, ' ').trim().slice(0, 80) || '正文'
  return `⟦CH:${t}⟧`
}

export function volumeMark(title) {
  const t = (title || '卷').replace(/[\r\n⟦⟧]/g, ' ').trim().slice(0, 80) || '卷'
  return `⟦VOL:${t}⟧`
}

// 按出现顺序解析卷与章节标记（供多级大纲与嵌套目录使用）
export function findStructure(text) {
  const out = []
  const re = /⟦(VOL|CH):([^⟧\r\n]*)⟧/g
  let m
  while ((m = re.exec(text || ''))) {
    out.push({ type: m[1] === 'VOL' ? 'vol' : 'ch', title: m[2], pos: m.index, after: m.index + m[0].length })
  }
  return out
}

// 拆成 [{ title, chapters:[{title,text}] }]；无卷标记时全部归入一个隐含卷
export function splitStructure(text) {
  const nodes = findStructure(text)
  const hasVol = nodes.some((n) => n.type === 'vol')
  if (!hasVol) {
    return [{ title: '', implicit: true, chapters: splitChapters(text) }]
  }
  const volumes = []
  let curVol = null
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    const end = i + 1 < nodes.length ? nodes[i + 1].pos : (text || '').length
    const body = (text || '').slice(node.after, end).trim()
    if (node.type === 'vol') {
      curVol = { title: node.title, chapters: [] }
      volumes.push(curVol)
    } else {
      if (!curVol) { curVol = { title: '', implicit: true, chapters: [] }; volumes.push(curVol) }
      curVol.chapters.push({ title: node.title, text: body })
    }
  }
  return volumes.length ? volumes : [{ title: '', implicit: true, chapters: splitChapters(text) }]
}

// 把 [{ title, chapters }] 重建为带卷/章标记的全文
export function joinStructure(volumes) {
  const parts = []
  for (const vol of volumes) {
    if (!vol.implicit && vol.title) parts.push(volumeMark(vol.title))
    for (const ch of vol.chapters || []) {
      parts.push(`${chapterMark(ch.title)}\n${(ch.text || '').trim()}`)
    }
  }
  return parts.join('\n\n').trim()
}

// 阅读统计：总字数（非空白字符）、按章/卷字数、预计分钟数（中文约 400 字/分钟）
// 大纲拖拽后的重排：src/target 均为 { type:'vol'|'ch', vi, ci?, after? }
// 返回新的卷数组，调用方用 joinStructure 写回正文
export function reorderOutline(volumes, src, target) {
  const next = volumes.map((v) => ({ ...v, chapters: [...(v.chapters || [])] }))
  if (!target || (src.type === 'vol' && (target.type !== 'vol' || src.vi === target.vi))) return next
  if (src.type === 'vol') {
    if (!next[src.vi] || !next[target.vi]) return next
    const [moved] = next.splice(src.vi, 1)
    let insert = target.vi + (target.after ? 1 : 0)
    if (insert > src.vi) insert--
    next.splice(insert, 0, moved)
    return next
  }
  const from = next[src.vi]
  if (!from || !from.chapters[src.ci] || !next[target.vi]) return next
  const [moved] = from.chapters.splice(src.ci, 1)
  const to = next[target.vi]
  let insert = target.type === 'vol' ? to.chapters.length : target.ci + (target.after ? 1 : 0)
  if (target.type === 'ch' && target.vi === src.vi && target.ci > src.ci) insert--
  to.chapters.splice(Math.max(0, Math.min(insert, to.chapters.length)), 0, moved)
  return next
}

export function readingStats(text) {
  const volumes = splitStructure(text)
  const count = (s) => (s || '').replace(/\s/g, '').length
  let total = 0
  const vols = volumes.map((v) => {
    const chapters = (v.chapters || []).map((c) => {
      const n = count(c.text)
      total += n
      return { title: c.title, chars: n }
    })
    return { title: v.title, implicit: !!v.implicit, chars: chapters.reduce((a, c) => a + c.chars, 0), chapters }
  })
  return {
    chars: total,
    chapters: vols.reduce((a, v) => a + v.chapters.length, 0),
    volumes: vols.filter((v) => !v.implicit).length,
    minutes: Math.max(1, Math.round(total / 400)),
    volumeList: vols,
  }
}

// 从全文中解析章节位置，供目录跳转使用。
// 用宽松匹配：即便用户在标记行后面直接打字（标记不再独占一行）也能识别，不会丢章节。
export function findChapters(text) {
  const out = []
  const re = new RegExp(CH_TOKEN_RE.source, 'g')
  let m
  while ((m = re.exec(text))) {
    out.push({ title: m[1], pos: m.index, after: m.index + m[0].length })
  }
  return out
}

// 按章节标记把全文拆成 [{title, text}]（无标记时视为单章）
export function splitChapters(text) {
  const marks = findChapters(text)
  if (marks.length === 0) return [{ title: '正文', text: (text || '').trim() }]
  const chapters = []
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].after
    const end = i + 1 < marks.length ? marks[i + 1].pos : text.length
    chapters.push({ title: marks[i].title, text: text.slice(start, end).trim() })
  }
  return chapters
}

// 把 [{title, text}] 重新拼回带章节标记的全文（大纲增删改排序后调用）
export function joinChapters(chapters) {
  return chapters
    .map((c) => `${chapterMark(c.title)}\n${(c.text || '').trim()}`)
    .join('\n\n')
    .trim()
}

function guessImageMime(name) {
  const ext = (name.split('.').pop() || '').toLowerCase()
  return (
    { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
      svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp', tif: 'image/tiff',
      tiff: 'image/tiff' }[ext] || 'image/png'
  )
}

function imageMimeFromDataUrl(url) {
  const m = /^data:([^;]+);/.exec(url || '')
  return m ? m[1] : 'image/png'
}

// ZIP 内相对路径解析（处理 ./ 与 ../）
function resolveZipPath(base, rel) {
  const joined = (base + decodeURIComponent(rel)).replace(/\\/g, '/')
  const segs = []
  for (const s of joined.split('/')) {
    if (!s || s === '.') continue
    if (s === '..') segs.pop()
    else segs.push(s)
  }
  return segs.join('/')
}

function baseName(path) {
  let n = path.split('/').pop() || 'image'
  // 文件名里避免标记冲突与路径字符
  n = n.replace(/[⟦⟧/\\]/g, '_')
  return n
}

function makeOpf(title, chapters, imageNames = [], meta = {}, uid = Date.now()) {
  const hasCover = !!meta.cover && imageNames.includes(meta.cover)
  const manifest = [
    '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    ...chapters.map((c) => `    <item id="${c.id}" href="${c.href}" media-type="application/xhtml+xml"/>`),
    ...imageNames.map((n, i) =>
      `    <item id="img${i}" href="images/${escapeXml(n)}" media-type="${guessImageMime(n)}"${hasCover && n === meta.cover ? ' properties="cover-image"' : ''}/>`
    ),
  ].join('\n')
  const spine = chapters.map((c) => `    <itemref idref="${c.id}"/>`).join('\n')
  const creator = meta.author ? `    <dc:creator>${escapeXml(meta.author)}</dc:creator>\n` : ''
  const desc = meta.description ? `    <dc:description>${escapeXml(meta.description)}</dc:description>\n` : ''
  const coverMeta = hasCover ? '    <meta name="cover" content="img' + imageNames.indexOf(meta.cover) + '"/>\n' : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>${escapeXml(title)}</dc:title>
${creator}${desc}    <dc:language>zh-CN</dc:language>
    <dc:identifier id="BookId">urn:uuid:${uid}</dc:identifier>
${coverMeta}  </metadata>
  <manifest>
${manifest}
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>`
}

function makeNcx(title, navTree, uid = Date.now()) {
  let order = 0
  const renderNodes = (nodes, indent = '    ') =>
    nodes
      .map((node) => {
        const npId = `np${++order}`
        const children = node.children && node.children.length
          ? '\n' + renderNodes(node.children, indent + '  ')
          : ''
        return `${indent}<navPoint id="${npId}" playOrder="${order}">
${indent}  <navLabel><text>${escapeXml(node.title)}</text></navLabel>
${indent}  <content src="${node.href || ''}"/>${children}
${indent}</navPoint>`
      })
      .join('\n')
  const nav = renderNodes(navTree)
  return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:${uid}"/>
  </head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>
${nav}
  </navMap>
</ncx>`
}

// EPUB 3.0：nav.xhtml 作为主目录，同时保留 NCX 供老阅读器使用
function makeNav(title, navTree) {
  const render = (nodes) =>
    nodes
      .map((node) => {
        const label = escapeXml(node.title || '正文')
        const link = node.href
          ? `<a href="${escapeXml(node.href)}">${label}</a>`
          : `<span>${label}</span>`
        const children = node.children && node.children.length
          ? `<ol>${render(node.children)}</ol>`
          : ''
        return `<li>${link}${children}</li>`
      })
      .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN">
<head><title>${escapeXml(title)}</title><meta charset="utf-8"/></head>
<body>
<nav epub:type="toc" id="toc"><h1>${escapeXml(title)}</h1><ol>
${render(navTree)}
</ol></nav>
</body>
</html>`
}

function makeOpf3(title, chapters, imageNames = [], meta = {}, navTree = [], uid = Date.now()) {
  const hasCover = !!meta.cover && imageNames.includes(meta.cover)
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const manifest = [
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    ...chapters.map((c) => `    <item id="${c.id}" href="${c.href}" media-type="application/xhtml+xml"/>`),
    ...imageNames.map((n, i) =>
      `    <item id="img${i}" href="images/${escapeXml(n)}" media-type="${guessImageMime(n)}"${hasCover && n === meta.cover ? ' properties="cover-image"' : ''}/>`
    ),
  ].join('\n')
  const spine = chapters.map((c) => `    <itemref idref="${c.id}"/>`).join('\n')
  const creator = meta.author ? `    <dc:creator>${escapeXml(meta.author)}</dc:creator>\n` : ''
  const desc = meta.description ? `    <dc:description>${escapeXml(meta.description)}</dc:description>\n` : ''
  const coverMeta = hasCover ? '    <meta name="cover" content="img' + imageNames.indexOf(meta.cover) + '"/>\n' : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" xmlns:dcterms="http://purl.org/dc/terms/" version="3.0" unique-identifier="BookId" xml:lang="zh-CN">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escapeXml(title)}</dc:title>
${creator}${desc}    <dc:language>zh-CN</dc:language>
    <dc:identifier id="BookId">urn:uuid:${uid}</dc:identifier>
    <meta property="dcterms:modified">${modified}</meta>
${coverMeta}  </metadata>
  <manifest>
${manifest}
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>`
}

// 正文（已把图片占位换成 <img> 标签）转 xhtml 段落；保护 img 标签不被转义
function textToParagraphs(text) {
  const imgs = []
  let safe = (text || '').replace(/<img\b[^>]*>/gi, (m) => {
    imgs.push(m)
    return `\u0001${imgs.length - 1}\u0001`
  })
  safe = escapeHtml(safe).replace(/\u0001(\d+)\u0001/g, (_, i) => imgs[Number(i)])
  return safe
    .split(/\n{2,}/)
    .map((block) => `<p>${block.replace(/\n/g, '<br/>')}</p>`)
    .join('\n')
}

function textToXhtml(title, text) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN">
<head><title>${escapeXml(title)}</title><meta charset="utf-8"/></head>
<body>
<h1>${escapeHtml(title)}</h1>
${textToParagraphs(text)}
</body>
</html>`
}

/**
 * 解析文件。返回 { format, content, encoding, raw, suggestedTitle }
 * raw 为原始字节（ArrayBuffer），供后续手动切换编码使用。
 */
// 从 EPUB 里按阅读顺序提取章节与图片
async function parseEpub(file) {
  const zip = await JSZip.loadAsync(file)
  const files = zip.files

  // 1. 找 OPF 文件（container.xml → rootfile，否则猜 OEBPS/content.opf）
  let opfPath = null
  const container = files['META-INF/container.xml']
  if (container) {
    const cx = await container.async('string')
    const m = cx.match(/full-path=["']([^"']+\.opf)["']/i)
    if (m) opfPath = m[1]
  }
  if (!opfPath || !files[opfPath]) {
    opfPath = Object.keys(files).find((n) => /\.opf$/i.test(n)) || 'OEBPS/content.opf'
  }
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''

  // 2. 解析 manifest（id → href）与 spine 阅读顺序
  const manifest = {}
  let spine = []
  let ncxHref = null
  if (files[opfPath]) {
    const opf = await files[opfPath].async('string')
    const itemRe = /<item\b([^>]*)>/gi
    let im
    while ((im = itemRe.exec(opf))) {
      const attrs = im[1]
      const id = (attrs.match(/\bid=["']([^"']+)["']/i) || [])[1]
      const href = (attrs.match(/\bhref=["']([^"']+)["']/i) || [])[1]
      const mime = (attrs.match(/media-type=["']([^"']+)["']/i) || [])[1]
      if (id && href) manifest[id] = { href, mime }
      if (mime && /dtbncx\+xml/.test(mime)) ncxHref = href
    }
    const spineBlock = opf.match(/<spine\b[^>]*>([\s\S]*?)<\/spine>/i)
    if (spineBlock) {
      const refRe = /<itemref\b([^>]*)\/?>/gi
      let rm
      while ((rm = refRe.exec(spineBlock[1]))) {
        const idref = (rm[1].match(/idref=["']([^"']+)["']/i) || [])[1]
        if (idref) spine.push(idref)
      }
    }
  }

  // 3. 解析目录（NCX）拿章节标题：href → 标题
  const navTitles = {}
  if (ncxHref) {
    const ncxPath = resolveZipPath(opfDir, ncxHref)
    if (files[ncxPath]) {
      const ncx = await files[ncxPath].async('string')
      const npRe = /<navPoint\b[^>]*>([\s\S]*?)<\/navPoint>/gi
      let nm
      while ((nm = npRe.exec(ncx))) {
        const block = nm[1]
        const label = (block.match(/<text>([\s\S]*?)<\/text>/i) || [])[1]
        const src = (block.match(/<content\b[^>]*src=["']([^"']+)["']/i) || [])[1]
        if (src && label) navTitles[src.split('#')[0]] = stripHtml(label).trim()
      }
    }
  }

  // 4. 确定要提取的章节文件列表（spine 优先；否则按文件名排序）
  let entries = []
  if (spine.length) {
    for (const id of spine) {
      const item = manifest[id]
      if (item && /\.x?html$/i.test(item.href)) {
        entries.push({ path: resolveZipPath(opfDir, item.href), title: navTitles[item.href] })
      }
    }
  }
  if (!entries.length) {
    entries = Object.keys(files)
      .filter((n) => /\.x?html$/i.test(n) && !files[n].dir)
      .sort()
      .map((n) => ({ path: n, title: navTitles[n] }))
  }

  // 5. 逐章提取：图片转 base64 存入 images，正文用标记拼装
  const images = {}
  const missingImages = []
  const parts = []
  for (const entry of entries) {
    const f = files[entry.path]
    if (!f || f.dir) continue
    const html = decodeEpubHtml(await f.async('uint8array'))
    const fileDir = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/') + 1) : ''
    let body = html
    // 图片：<img src="..."> → ⟦IMG:文件名⟧，并把二进制读成 dataURL
    const imgRe = /<img\b([^>]*)>/gi
    const replacements = []
    let im2
    while ((im2 = imgRe.exec(html))) {
      const src = (im2[1].match(/\bsrc=["']([^"']+)["']/i) || [])[1]
      if (!src || /^(data:|http:|https:)/i.test(src)) continue
      const imgPath = resolveZipPath(fileDir, src)
      const imgFile = files[imgPath]
      if (!imgFile || imgFile.dir) {
        missingImages.push(baseName(src))
        continue
      }
      const name = baseName(imgPath)
      let dataUrl
      if (images[name]) {
        dataUrl = images[name]
      } else {
        const b64 = await imgFile.async('base64')
        dataUrl = `data:${guessImageMime(name)};base64,${b64}`
        images[name] = dataUrl
      }
      replacements.push({ from: im2[0], token: `⟦IMG:${name}⟧` })
    }
    for (const r of replacements) body = body.split(r.from).join(r.token)

    const text = stripHtml(body)
    if (!text && replacements.length === 0) continue
    const title = entry.title || findFirstHeading(html) || `第 ${parts.length + 1} 章`
    parts.push(chapterMark(title) + '\n' + text)
  }

  return {
    format: 'epub',
    content: parts.join('\n\n').trim(),
    encoding: null,
    raw: null,
    images,
    missingImages: [...new Set(missingImages)],
    chapters: parts.length,
    suggestedTitle: file.name.replace(/\.epub$/i, ''),
  }
}

function findFirstHeading(html) {
  const m = html.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i)
  return m ? stripHtml(m[1]).trim().slice(0, 80) : null
}

/**
 * 合并多本 EPUB：按顺序拼接正文与章节，图片按书名前缀重命名避免冲突。
 * 输入为 [{ name, parsed }]，parsed 来自 parseEpub。
 * 返回可直接入库的 { content, images, chapters }。
 */
export async function mergeEpubs(entries) {
  const images = {}
  const parts = []
  let totalChapters = 0
  for (const entry of entries) {
    const parsed = entry.parsed
    if (!parsed || parsed.format !== 'epub') continue
    // 书名做前缀，避免不同书里的 cover.jpg / image1.png 冲掉
    let prefix = (entry.name || parsed.suggestedTitle || '书').replace(/\.epub$/i, '')
    prefix = prefix.replace(/[^\w\u4e00-\u9fff-]/g, '_').slice(0, 12) || '书'
    const renameMap = {}
    for (const [name, dataUrl] of Object.entries(parsed.images || {})) {
      const newName = `${prefix}_${name}`
      images[newName] = dataUrl
      renameMap[name] = newName
    }
    let content = parsed.content || ''
    // 重写图片标记，指向带前缀的新文件名
    content = content.replace(IMG_TOKEN_RE, (full, name) =>
      renameMap[name] ? `⟦IMG:${renameMap[name]}⟧` : full
    )
    if (content.trim()) parts.push(content.trim())
    totalChapters += parsed.chapters || findChapters(content).length || (content.trim() ? 1 : 0)
  }
  return {
    content: parts.join('\n\n').trim(),
    images,
    chapters: totalChapters,
  }
}

export async function parseFile(file, encoding = 'auto') {
  const fmt = detectFormat(file.name)
  if (fmt === 'epub') return parseEpub(file)
  const buf = await file.arrayBuffer()
  const { content, encoding: detected } = decodeWithEncoding(buf, encoding)
  return {
    format: fmt,
    content,
    encoding: detected,
    raw: buf,
    suggestedTitle: file.name.replace(/\.(txt|md|markdown)$/i, ''),
  }
}

export function buildTextExport(title, content, format) {
  const ext = format === 'md' ? 'md' : 'txt'
  const mime = format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8'
  return {
    blob: new Blob(['\ufeff' + content], { type: mime }),
    filename: `${safeName(title)}.${ext}`,
  }
}

export async function buildEpubExport(title, content, images = {}, meta = {}) {
  const volumes = splitStructure(content)
  const flatChapters = volumes.reduce((a, v) => a.concat(v.chapters || []), [])
  const uid = Date.now()
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.folder('META-INF').file('container.xml', MIMETYPE)
  const oebps = zip.folder('OEBPS')

  // 收集正文里实际用到的图片，写进 OEBPS/images/
  const used = new Set()
  const usedList = []
  const restoreImages = (text) =>
    text.replace(IMG_TOKEN_RE, (full, name) => {
      const dataUrl = images[name]
      if (!dataUrl) return full
      if (!used.has(name)) {
        used.add(name)
        usedList.push(name)
      }
      const base64 = dataUrl.split(',')[1] || ''
      oebps.file(`images/${name}`, base64, { base64: true })
      return `<img src="images/${escapeXml(name)}" alt="${escapeXml(name)}"/>`
    })

  // 每章生成一个 xhtml；章节列表按卷组织成嵌套目录
  const chapterFiles = []
  const navTree = []
  let idx = 0
  for (const vol of volumes) {
    const childNodes = []
    for (const ch of (vol.chapters || [])) {
      idx++
      const body = restoreImages(ch.text)
      const href = `chapter${idx}.xhtml`
      const xhTitle = flatChapters.length === 1 ? title : ch.title
      oebps.file(href, textToXhtml(xhTitle, body))
      const item = { id: `ch${idx}`, href, title: ch.title || '正文' }
      chapterFiles.push(item)
      childNodes.push({ title: item.title, href })
    }
    if (vol.implicit || !vol.title) {
      navTree.push(...childNodes)
    } else {
      navTree.push({ title: vol.title, href: childNodes[0] ? childNodes[0].href : '', children: childNodes })
    }
  }

  // 封面图：若 meta.cover 指定且图片存在，确保被打包（即使正文未引用）
  if (meta.cover && images[meta.cover] && !used.has(meta.cover)) {
    usedList.push(meta.cover)
    const base64 = images[meta.cover].split(',')[1] || ''
    oebps.file(`images/${meta.cover}`, base64, { base64: true })
  }

  oebps.file('content.opf', makeOpf3(title, chapterFiles, usedList, meta, navTree, uid))
  oebps.file('nav.xhtml', makeNav(title, navTree))
  oebps.file('toc.ncx', makeNcx(title, navTree, uid))
  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
  })
  return { blob, filename: `${safeName(title)}.epub` }
}

export function safeName(name) {
  return (name || '无标题文档').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
