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

/* ---------- 从 TXT 正文识别章节标题 ----------
 * 只处理独占一行的标题，避免误伤正文里出现的「第一章」字样。
 * 自带「空章清理」：TXT 前置目录里每行都是「第X章 标题」，
 * 目录项与紧随其后的正文标题同名且中间无正文——这类行直接删除；
 * 其它零正文的标记还原成普通文字，不生成 0 字章节。
 * 返回 { text, chapters, volumes, changed, removed }。
 */
export function autoDetectChapters(text) {
  const src = String(text || '')
  if (!src) return { text: src, chapters: 0, volumes: 0, changed: 0, removed: 0 }
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  const lines = src.split(/\r?\n/)
  const NUM = '[0-9零〇一二三四五六七八九十百千万两]'
  const TAIL = '(?:[\\s　:：.、·\\-—]+[^\\r\\n]{0,40})?'
  const volRe = new RegExp(`^\\s*(第\\s*${NUM}+\\s*卷${TAIL})\\s*$`)
  const chRe = new RegExp(`^\\s*(第\\s*${NUM}+\\s*[章节回篇]${TAIL})\\s*$`)
  const namedRe = new RegExp(`^\\s*((?:序\\s*章|序\\s*言|楔\\s*子|引\\s*子|尾\\s*声|番\\s*外|后\\s*记|结\\s*语|终\\s*章)${TAIL})\\s*$`)

  // 候选包含：本次识别出的标题行 + 正文里已有的 CH/VOL 标记行（便于清理历史空章）
  const cands = []
  lines.forEach((line, i) => {
    const existing = line.match(/^⟦(CH|VOL):([^⟧\r\n]*)⟧$/)
    if (existing) {
      cands.push({ line: i, type: existing[1] === 'VOL' ? 'vol' : 'ch', title: existing[2], original: existing[2], existing: true })
      return
    }
    if (/⟦(?:VOL|CH|IMG):/.test(line)) return
    let m = line.match(volRe)
    if (m) { cands.push({ line: i, type: 'vol', title: m[1].trim(), original: line, existing: false }); return }
    m = line.match(chRe) || line.match(namedRe)
    if (m) cands.push({ line: i, type: 'ch', title: m[1].trim(), original: line, existing: false })
  })
  if (!cands.length) return { text: src, chapters: 0, volumes: 0, changed: 0, removed: 0 }

  // 先判定每个候选是否为「空标题」（卷后紧跟章是合法结构，不算空）
  cands.forEach((c, k) => {
    const next = cands[k + 1]
    const nextLine = next ? next.line : lines.length
    let bodyChars = 0
    for (let j = c.line + 1; j < nextLine; j++) {
      const l = lines[j].replace(/⟦(?:VOL|CH|IMG):[^⟧]*⟧/g, '').trim()
      if (l) bodyChars += l.length
    }
    c.empty = bodyChars === 0 && !(c.type === 'vol' && next && next.type === 'ch')
    c.next = next
    c.prev = k > 0 ? cands[k - 1] : null
  })

  const out = lines.slice()
  let chapters = 0, volumes = 0, changed = 0, removed = 0
  for (const c of cands) {
    if (c.empty) {
      // 连续空标题 → 整块都是目录；与下一章同名 → 重复目录项。两者都直接删行。
      // 孤立空标题（既非目录块也不与下章同名）→ 还原为普通文字，不丢内容。
      const inTocBlock = (c.prev && c.prev.empty) || (c.next && c.next.empty)
      const dupToc = c.next && c.next.title === c.title
      out[c.line] = (inTocBlock || dupToc) ? null : c.original
      removed++
      continue
    }
    if (!c.existing) {
      out[c.line] = c.type === 'vol' ? volumeMark(c.title) : chapterMark(c.title)
      changed++
    }
    if (c.type === 'vol') volumes++; else chapters++
  }
  return { text: out.filter((l) => l !== null).join(nl), chapters, volumes, changed, removed }
}

/* ---------- 正文清洗：TXT 网文常见杂质 ----------
 * 导出前静默清洗；导入前用 detectAds / cleanAds 只删广告整行并先征询用户。
 * 返回 { text, stats }：stats 为各类清理计数。
 */
// 网文推广行：QQ 群 / 搜书神器 / 更新合集 / 短链说明行，兼容 ①②③ 序号前缀
const AD_RE = [
  /^\s*[①-⑳]?\s*(?:最新网址|请收藏|收藏本站|请记住|记住网址|手机阅读|手机版阅读|更多精彩|全文阅读|请支持正版|本站提供|txt下载|免费下载|最新章节请|未完待续|本章未完|想要书|加群|qq\s*群|微信公众号|扫一扫|侵权必删|如有侵权|请告知|幽默笑话|好看的小说|独家首发|首发)\S{0,60}$/i,
  /^\s*[①-⑳]?\s*(?:每日更新|每天更新|网文清理广告|搜书神器|找书神器|历史更新合集|更新合集)/i,
  /^\s*[①-⑳]?\s*每[天日]\s*\d+\s*本[^\n]{0,30}(?:合集|链接|更新)/i,
]
// 网址行必须「整行就是网址」。旧规则的 m\. 分支会把「m.2 他走进屋里」误判成广告，
// 而导出端是静默删除，宁可漏删也不能误删正文；含空白/中文/全角标点的说明行一律保留。
const URL_RE = /^(?:https?:\/\/|www\.)\S+$/i
const DOMAIN_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|cn|net|org|cc|xyz|top|info|me|io|vip|site|club|app|dev|la|pw|ru|us|uk|jp|de|tv|co)(?:\/\S*)?$/i
function isUrlLine(line) {
  const s = String(line).trim()
  if (!s || /[\s\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(s)) return false
  return URL_RE.test(s) || DOMAIN_RE.test(s)
}
function isAdLine(line) {
  if (/⟦(?:CH|VOL|IMG):/.test(line)) return false
  return AD_RE.some((re) => re.test(line)) || isUrlLine(line)
}
/** 导入时提示用：广告行数 + 最多 3 条样例。 */
export function detectAds(text) {
  const samples = []
  let count = 0
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!isAdLine(line)) continue
    count++
    if (samples.length < 3) samples.push(line.trim().slice(0, 40))
  }
  return { count, samples }
}
/** 只删广告整行，不动空行 / 缩进 / 章节标记。 */
export function cleanAds(text) {
  return String(text || '').split(/\r?\n/).filter((line) => !isAdLine(line)).join('\n')
}
export function cleanText(text) {
  const src = String(text || '')
  if (!src) return { text: src, stats: {} }
  const lines = src.split(/\r?\n/)
  const stats = { ad: 0, url: 0, blank: 0, indent: 0 }
  const out = []
  let blankRun = 0
  for (const line of lines) {
    // 标记行（⟦CH:/VOL:/IMG:）绝不清洗
    if (/⟦(?:CH|VOL|IMG):/.test(line)) { out.push(line); blankRun = 0; continue }
    if (isAdLine(line)) { isUrlLine(line) ? stats.url++ : stats.ad++; continue }
    // 段首空格：全角/半角缩进统一去掉，但保留标题行前的排版空格语义
    const trimmedLead = line.replace(/^[\s　]+/, '')
    if (trimmedLead !== line && trimmedLead) { stats.indent++; out.push(trimmedLead); blankRun = 0; continue }
    // 多余空行：连续空行压成一个
    if (!trimmedLead) {
      blankRun++
      if (blankRun === 1) out.push('')
      else stats.blank++
      continue
    }
    blankRun = 0
    out.push(line)
  }
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n'), stats }
}

/* ---------- 批量 TXT 合并为一本多卷 ----------
 * entries: [{ name, content }]，每本成为一卷（卷名 = 去扩展名文件名），
 * 卷内正文若已有章节标记则保留，否则整本作为一卷一章，避免正文被 splitStructure 丢弃。
 */
export function mergeTextsToVolumes(entries) {
  const parts = []
  let chapters = 0
  for (const e of entries || []) {
    const name = String(e.name || '未命名').replace(/\.(txt|md|markdown)$/i, '').trim() || '未命名'
    const raw = String(e.content || '')
    if (!raw.trim()) continue
    parts.push(volumeMark(name))
    // 已有标记：保留原有章结构并清掉目录造成的空章/重复章
    const detected = autoDetectChapters(raw)
    if (detected.chapters > 0) {
      parts.push(detected.text.trim())
      chapters += detected.chapters
    } else {
      // 无章标记：补一章承载整本正文，否则该卷正文会被导出丢弃
      parts.push(chapterMark(name))
      parts.push(raw.trim())
      chapters++
    }
  }
  return { content: parts.join('\n\n'), chapters, volumes: parts.filter((p) => p.startsWith('⟦VOL:')).length }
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

/* ---------- 章节批量重编号 ----------
 * 把「第X章/回/篇/节」的序号重排为连续，保留原后缀标题与数字风格（中文/阿拉伯）。
 * mode: 'global' 全书连续 | 'perVolume' 每卷从 1 重起。
 * 无法解析序号的章（如「序章」「番外」）保持原样且不占号。
 */
const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const CN_UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 }
const CN_NAMES = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']

function cnToNumber(s) {
  s = String(s || '').trim()
  if (/^\d+$/.test(s)) return parseInt(s, 10)
  let total = 0, section = 0, num = 0
  for (const c of s) {
    if (CN_DIGITS[c] !== undefined) num = CN_DIGITS[c]
    else if (CN_UNITS[c]) {
      const v = CN_UNITS[c]
      if (c === '万') { total += (section + (num || 1)) * v; section = 0; num = 0 }
      else { section += (num || 1) * v; num = 0 }
    }
  }
  return total + section + num || 0
}

function numberToCn(n) {
  n = Number(n)
  if (!Number.isFinite(n) || n < 1) return '一'
  if (n < 10) return CN_NAMES[n]
  if (n < 100) {
    const t = Math.floor(n / 10), o = n % 10
    return (t === 1 ? '' : CN_NAMES[t]) + '十' + (o ? CN_NAMES[o] : '')
  }
  if (n < 1000) {
    const h = Math.floor(n / 100), rest = n % 100
    let s = CN_NAMES[h] + '百'
    if (rest === 0) return s
    if (rest < 10) return s + '零' + CN_NAMES[rest]
    const t = Math.floor(rest / 10), o = rest % 10
    return s + (t === 1 ? '' : CN_NAMES[t]) + '十' + (o ? CN_NAMES[o] : '')
  }
  return String(n) // ≥1000 用阿拉伯数字，避免中文读法歧义
}

export function renumberChapters(text, mode = 'global') {
  const src = String(text || '')
  const nodes = findStructure(src)
  const edits = []
  let counter = 0
  for (const node of nodes) {
    if (node.type === 'vol') {
      if (mode === 'perVolume') counter = 0
      continue
    }
    const m = node.title.match(/^(第\s*)([零〇一二三四五六七八九十百千万两\d]+)(\s*[章节回篇])([\s\S]*)$/)
    if (!m) continue
    counter++
    const arabic = /\d/.test(m[2])
    const numText = arabic ? String(counter) : numberToCn(counter)
    const newTitle = `${m[1]}${numText}${m[3]}${m[4]}`
    if (newTitle !== node.title) edits.push({ from: node.pos, to: node.after, text: chapterMark(newTitle) })
  }
  // 从后往前替换，避免下标偏移
  let out = src
  for (let i = edits.length - 1; i >= 0; i--) {
    const e = edits[i]
    out = out.slice(0, e.from) + e.text + out.slice(e.to)
  }
  return { text: out, changed: edits.length, chapters: counter }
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

// 标准 UUID v4（RFC 4122）。crypto.randomUUID 在非安全上下文不可用，故带兜底。
export function makeUuid() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID()
    }
  } catch { /* 非安全上下文会抛错，走兜底 */ }
  const bytes = new Uint8Array(16)
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40  // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80  // variant: RFC 4122
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// EPUB 日期用 W3CDTF / ISO 8601 UTC（秒精度），如 2026-11-25T00:14:39Z
function w3cdtf(date = new Date()) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

// 用户填写的出版日期：只接受 W3CDTF 合法形式（YYYY / YYYY-MM / YYYY-MM-DD / ISO 8601），否则回退当前时间
function bookDate(value) {
  const s = String(value || '').trim()
  if (/^\d{4}$/.test(s) || /^\d{4}-\d{2}$/.test(s) || /^\d{4}-\d{2}-\d{2}$/.test(s) || /^\d{4}-\d{2}-\d{2}T/.test(s)) return s
  return w3cdtf()
}

// 用户填的 ISBN/编号 → 「isbn: 编号」；已是 urn:/isbn:/https: 等带前缀的直接沿用；留空用标准 UUID
export function bookIdentifier(value, uuid) {
  const s = String(value || '').trim().replace(/[\r\n<>]/g, '')
  if (!s) return `urn:uuid:${uuid}`
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s
  return `isbn: ${s}`
}

function makeOpf(title, chapters, imageNames = [], meta = {}, uid = makeUuid()) {
  const hasCover = !!meta.cover && imageNames.includes(meta.cover)
  const manifest = [
    '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    ...chapters.map((c) => `    <item id="${c.id}" href="${c.href}" media-type="application/xhtml+xml"/>`),
    ...imageNames.map((n, i) =>
      `    <item id="img${i}" href="images/${escapeXml(n)}" media-type="${guessImageMime(n)}"${hasCover && n === meta.cover ? ' properties="cover-image"' : ''}/>`
    ),
  ].join('\n')
  const spine = chapters.map((c) => `    <itemref idref="${c.id}"/>`).join('\n')
  const creator = meta.author ? `    <dc:creator id="creator">${escapeXml(meta.author)}</dc:creator>\n    <meta refines="#creator" property="role" scheme="marc:relators">aut</meta>\n` : ''
  const publisher = meta.publisher ? `    <dc:publisher>${escapeXml(meta.publisher)}</dc:publisher>\n` : ''
  const desc = meta.description ? `    <dc:description>${escapeXml(meta.description)}</dc:description>\n` : ''
  const coverMeta = hasCover ? '    <meta name="cover" content="img' + imageNames.indexOf(meta.cover) + '"/>\n' : ''
  const date = bookDate(meta.date)
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>${escapeXml(title)}</dc:title>
${creator}${publisher}${desc}    <dc:language>zh-CN</dc:language>
    <dc:identifier id="BookId">${escapeXml(uid)}</dc:identifier>
    <dc:date>${date}</dc:date>
${coverMeta}  </metadata>
  <manifest>
${manifest}
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>`
}

function makeNcx(title, navTree, identifier = bookIdentifier('', makeUuid())) {
  let order = 0
  const renderNodes = (nodes, indent = '    ') =>
    nodes
      .map((node) => {
        const npId = `np${++order}`
        const playOrder = order
        const children = node.children && node.children.length
          ? '\n' + renderNodes(node.children, indent + '  ')
          : ''
        return `${indent}<navPoint id="${npId}" playOrder="${playOrder}">
${indent}  <navLabel><text>${escapeXml(node.title)}</text></navLabel>
${indent}  <content src="${node.href || ''}"/>${children}
${indent}</navPoint>`
      })
      .join('\n')
  const nav = renderNodes(navTree)
  return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(identifier)}"/>
  </head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>
${nav}
  </navMap>
</ncx>`
}

// 封面页：把用户设为封面的图片真正嵌进 spine 首页，Apple Books 等靠它取书架缩略图
function buildCoverXhtml(meta = {}, cssNames = []) {
  const links = cssNames.map((n) => `<link rel="stylesheet" type="text/css" href="styles/${escapeXml(n)}"/>`).join('\n')
  const img = meta.cover ? `<img src="images/${escapeXml(meta.cover)}" alt="封面"/>` : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN">
<head><title>封面</title><meta charset="utf-8"/>${links ? '\n' + links : ''}</head>
<body epub:type="cover">
<div class="cover-image">${img}</div>
</body>
</html>`
}

// EPUB 3.0：nav.xhtml 作为主目录，同时保留 NCX 供老阅读器使用
// opts: { coverHref, firstChapterHref } —— 生成 landmarks，帮助阅读器识别封面/正文起点
function makeNav(title, navTree, opts = {}) {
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
${landmarksHtml(opts)}
</body>
</html>`
}

// EPUB3 landmarks：cover / toc / bodymatter 的标准语义导航
function landmarksHtml(opts = {}) {
  const items = []
  if (opts.coverHref) items.push(`      <li><a epub:type="cover" href="${escapeXml(opts.coverHref)}">封面</a></li>`)
  items.push('      <li><a epub:type="toc" href="nav.xhtml">目录</a></li>')
  if (opts.firstChapterHref) items.push(`      <li><a epub:type="bodymatter" href="${escapeXml(opts.firstChapterHref)}">正文开始</a></li>`)
  return `<nav epub:type="landmarks" id="landmarks" hidden="hidden"><h2>导览</h2><ol>\n${items.join('\n')}\n</ol></nav>`
}

// 扉页（title page）：官方 EPUB 常见的前置页，展示书名/作者/出版社/日期
function buildTitlePage(title, meta = {}, cssNames = []) {
  const line = (label, value) => value ? `<p>${escapeHtml(label)}：${escapeHtml(value)}</p>\n` : ''
  const links = cssNames.map((n) => `<link rel="stylesheet" type="text/css" href="styles/${escapeXml(n)}"/>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN">
<head><title>${escapeXml(title)}</title><meta charset="utf-8"/>${links ? '\n' + links : ''}</head>
<body epub:type="titlepage">
<h1>${escapeHtml(title)}</h1>
${line('作者', meta.author)}${line('出版社', meta.publisher)}${line('出版日期', meta.date)}
</body>
</html>`
}

/* ---------- 默认样式表（紧凑/标准/宽松） ---------- */
export const CSS_PRESETS = {
  compact: { label: '紧凑', lineHeight: 1.5, indent: '1.8em', paraGap: '0.25em', pageMargin: '1.2cm', fontSize: '1em' },
  standard: { label: '标准', lineHeight: 1.8, indent: '2em', paraGap: '0.55em', pageMargin: '1.8cm', fontSize: '1em' },
  loose: { label: '宽松', lineHeight: 2.15, indent: '2em', paraGap: '1em', pageMargin: '2.4cm', fontSize: '1.05em' },
}

export function defaultCss(preset = 'standard') {
  const p = CSS_PRESETS[preset] || CSS_PRESETS.standard
  return `@page { margin: ${p.pageMargin}; }
body { font-family: "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", serif; font-size: ${p.fontSize}; line-height: ${p.lineHeight}; color: #222; margin: 0; }
h1 { font-size: 1.45em; line-height: 1.4; text-align: center; margin: 2em 0 1.4em; font-weight: 600; }
h2, h3 { line-height: 1.5; margin: 1.6em 0 0.8em; }
p { text-indent: ${p.indent}; margin: 0 0 ${p.paraGap}; text-align: justify; }
p:empty { display: none; }
img { max-width: 100%; height: auto; display: block; margin: 1em auto; }
code { font-family: monospace; background: #f4f4f4; padding: 0 0.2em; }
pre { white-space: pre-wrap; text-indent: 0; background: #f4f4f4; padding: 0.8em; }
blockquote { margin: 1em 2em; color: #555; text-indent: 0; }
hr { border: 0; border-top: 1px solid #ddd; margin: 2em 0; }
body[epub\\:type="titlepage"] h1 { margin-top: 25%; }
body[epub\\:type="titlepage"] p { text-indent: 0; text-align: center; margin: 0.6em 0; color: #555; }
body[epub\\:type="cover"] { margin: 0; padding: 0; page-break-after: always; }
body[epub\\:type="cover"] .cover-image { text-align: center; text-indent: 0; margin: 0; padding: 0; }
body[epub\\:type="cover"] .cover-image img { max-width: 100%; height: auto; margin: 0 auto; }
`
}

function makeOpf3(title, chapters, imageNames = [], meta = {}, navTree = [], uid = makeUuid(), cssNames = []) {
  const hasCover = !!meta.cover && imageNames.includes(meta.cover)
  const date = bookDate(meta.date)
  const modified = w3cdtf()
  const manifest = [
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    ...(hasCover ? ['    <item id="coverpage" href="cover.xhtml" media-type="application/xhtml+xml"/>'] : []),
    '    <item id="titlepage" href="title_page.xhtml" media-type="application/xhtml+xml"/>',
    ...cssNames.map((n, i) => `    <item id="css${i}" href="styles/${escapeXml(n)}" media-type="text/css"/>`),
    ...chapters.map((c) => `    <item id="${c.id}" href="${c.href}" media-type="application/xhtml+xml"/>`),
    ...imageNames.map((n, i) =>
      `    <item id="img${i}" href="images/${escapeXml(n)}" media-type="${guessImageMime(n)}"${hasCover && n === meta.cover ? ' properties="cover-image"' : ''}/>`
    ),
  ].join('\n')
  const spine = (hasCover ? '    <itemref idref="coverpage" linear="yes"/>\n' : '') +
    '    <itemref idref="titlepage" linear="yes"/>\n' + chapters.map((c) => `    <itemref idref="${c.id}"/>`).join('\n')
  const creator = meta.author ? `    <dc:creator id="creator">${escapeXml(meta.author)}</dc:creator>\n    <meta refines="#creator" property="role" scheme="marc:relators">aut</meta>\n` : ''
  const publisher = meta.publisher ? `    <dc:publisher>${escapeXml(meta.publisher)}</dc:publisher>\n` : ''
  const desc = meta.description ? `    <dc:description>${escapeXml(meta.description)}</dc:description>\n` : ''
  const coverMeta = hasCover ? '    <meta name="cover" content="img' + imageNames.indexOf(meta.cover) + '"/>\n' : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" xmlns:dcterms="http://purl.org/dc/terms/" version="3.0" unique-identifier="BookId" xml:lang="zh-CN" prefix="schema: http://schema.org/">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier id="BookId">${escapeXml(uid)}</dc:identifier>
    <dc:title id="book-title">${escapeXml(title)}</dc:title>
    <dc:language>zh-CN</dc:language>
${creator}${publisher}${desc}    <dc:date id="book-date">${date}</dc:date>
    <meta property="dcterms:modified">${modified}</meta>
    <meta property="schema:accessMode">textual</meta>
    <meta property="schema:accessModeSufficient">textual</meta>
    <meta property="schema:accessibilityFeature">readingOrder</meta>
    <meta property="schema:accessibilityFeature">structuralNavigation</meta>
    <meta property="schema:accessibilityFeature">tableOfContents</meta>
${coverMeta}  </metadata>
  <manifest>
${manifest}
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>`
}

function inlineMarkdown(s) {
  let out = escapeHtml(s)
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  out = out.replace(/_([^_\n]+)_/g, '<em>$1</em>')
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, label, href) => {
    const safeHref = String(href).replace(/^\s*javascript:/i, '')
    return `<a href="${escapeXml(safeHref)}">${label}</a>`
  })
  return out
}

// Markdown 子集 → XHTML；保护已替换好的 <img> 标签不被转义
function markdownToHtml(text) {
  const imgs = []
  const safe = String(text || '').replace(/<img\b[^>]*>/gi, (m) => {
    imgs.push(m)
    return `\u0001${imgs.length - 1}\u0001`
  })
  const body = safe.split(/\n{2,}/).map((block) => {
    const trimmed = block.trim()
    if (!trimmed) return ''
    if (/^---+$/.test(trimmed)) return '<hr/>'
    const h = trimmed.match(/^(#{1,6})\s+(.*)$/)
    if (h) return `<h${h[1].length}>${inlineMarkdown(h[2])}</h${h[1].length}>`
    const lines = trimmed.split('\n')
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      return `<ul>\n${lines.map((l) => `<li>${inlineMarkdown(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('\n')}\n</ul>`
    }
    if (lines.every((l) => /^\s*\d+\.\s+/.test(l))) {
      return `<ol>\n${lines.map((l) => `<li>${inlineMarkdown(l.replace(/^\s*\d+\.\s+/, ''))}</li>`).join('\n')}\n</ol>`
    }
    return `<p>${lines.map(inlineMarkdown).join('<br/>')}</p>`
  }).join('\n')
  return body.replace(/\u0001(\d+)\u0001/g, (_, i) => imgs[Number(i)])
}

function buildChapterXhtml(title, bodyHtml, cssNames = [], addHeading = true) {
  const links = cssNames.map((n) => `<link rel="stylesheet" type="text/css" href="styles/${escapeXml(n)}"/>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN">
<head><title>${escapeXml(title)}</title><meta charset="utf-8"/>${links ? '\n' + links : ''}</head>
<body>
${addHeading ? `<h1>${escapeHtml(title)}</h1>\n` : ''}${bodyHtml}
</body>
</html>`
}

/**
 * 解析文件。返回 { format, content, encoding, raw, suggestedTitle }
 * raw 为原始字节（ArrayBuffer），供后续手动切换编码使用。
 */
// 解析 NCX 嵌套目录：返回 [{ title, href, children }]
function parseNcxTree(ncx) {
  const roots = []
  const stack = []
  const re = /<navPoint\b[^>]*>|<\/navPoint>|<navLabel>([\s\S]*?)<\/navLabel>|<content\b[^>]*src=["']([^"']+)["'][^>]*\/?>/gi
  let m
  while ((m = re.exec(ncx))) {
    if (/^<navPoint\b/i.test(m[0])) {
      const node = { title: '', href: '', children: [] }
      if (stack.length) stack[stack.length - 1].children.push(node)
      else roots.push(node)
      stack.push(node)
    } else if (/^<\/navPoint>/i.test(m[0])) {
      stack.pop()
    } else if (m[1] !== undefined && stack.length) {
      stack[stack.length - 1].title = stripHtml(m[1]).trim()
    } else if (m[2] !== undefined && stack.length) {
      stack[stack.length - 1].href = m[2].split('#')[0]
    }
  }
  return roots
}

// 无 NCX 时从 EPUB3 nav.xhtml 取 href → 标题（平表，卷层级不在 nav 里恢复）
function parseNavXhtml(html) {
  const nav = html.match(/<nav\b[^>]*epub:type=["']toc["'][^>]*>([\s\S]*?)<\/nav>/i)
  const out = {}
  if (!nav) return out
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  let m
  while ((m = re.exec(nav[1]))) out[m[1].split('#')[0]] = stripHtml(m[2]).trim()
  return out
}

/* 封面 / 扉页 / 导航页是阅读器功能页，不是正文章节。
 * spine 里通常包含它们，若不跳过，回读自己导出的 EPUB 会多出一个「书名」章节，
 * 并在 splitStructure 里变成一个额外隐含卷，导致卷结构错乱。
 */
function isFrontMatterPage(path, html) {
  if (/^(?:cover|title_page|titlepage|frontmatter|nav|toc)\.x?html$/i.test(baseName(path || ''))) return true
  return /<body\b[^>]*\bepub:type=["'](?:cover|titlepage|frontmatter|copyright-page|toc)["']/i.test(html)
    || /<body\b[^>]*\bclass=["'][^"']*\b(?:titlepage|coverpage|front-matter)\b/i.test(html)
}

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
  const bookMeta = {}
  if (files[opfPath]) {
    const opf = await files[opfPath].async('string')
    // 提取标准 dc 元数据，供重新导出时保留（官方书的作者/出版社/ISBN/日期不丢）
    const dc = (tag) => {
      const m = opf.match(new RegExp(`<dc:${tag}\\b[^>]*>([\\s\\S]*?)<\\/dc:${tag}>`, 'i'))
      return m ? m[1].replace(/<[^>]*>/g, '').trim() : ''
    }
    const metaDc = { title: dc('title'), author: dc('creator'), publisher: dc('publisher'), identifier: dc('identifier'), date: dc('date'), description: dc('description') }
    for (const [k, v] of Object.entries(metaDc)) if (v) bookMeta[k] = v
    // ISBN 形如「isbn: 9787…」只保留编号本身；老书可能完全没有 dc:identifier
    if (bookMeta.identifier) {
      bookMeta.identifier = /^urn:uuid:/i.test(bookMeta.identifier)
        ? ''
        : bookMeta.identifier.replace(/^isbn:\s*/i, '').trim()
    }
    const itemRe = /<item\b([^>]*)>/gi
    let im
    while ((im = itemRe.exec(opf))) {
      const attrs = im[1]
      const id = (attrs.match(/\bid=["']([^"']+)["']/i) || [])[1]
      const href = (attrs.match(/\bhref=["']([^"']+)["']/i) || [])[1]
      const mime = (attrs.match(/media-type=["']([^"']+)["']/i) || [])[1]
      if (id && href) {
        const props = (attrs.match(/properties=["']([^"']+)["']/i) || [])[1] || ''
        manifest[id] = { href, mime, properties: props }
      }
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

  // 3. 解析目录：优先 NCX（可恢复卷层级），否则 EPUB3 nav.xhtml
  const navTitles = {}
  let navTree = []
  if (ncxHref) {
    const ncxPath = resolveZipPath(opfDir, ncxHref)
    if (files[ncxPath]) navTree = parseNcxTree(await files[ncxPath].async('string'))
  }
  if (!navTree.length) {
    const navItem = Object.values(manifest).find((v) => /\bnav\b/i.test(v.properties || '') || /nav\.x?html$/i.test(v.href))
    if (navItem) {
      const navPath = resolveZipPath(opfDir, navItem.href)
      if (files[navPath]) {
        Object.assign(navTitles, parseNavXhtml(decodeEpubHtml(await files[navPath].async('uint8array'))))
      }
    }
  }
  // href → 所属卷名路径（多级目录只取第一层作为卷，与导出的 NCX 嵌套一致）
  const volByHref = new Map()
  const navHrefs = new Set()
  const collectNav = (nodes, path) => {
    for (const n of nodes) {
      if (n.href) { navTitles[n.href] = n.title; navHrefs.add(n.href) }
      if (n.children && n.children.length) {
        const nextPath = path.concat(n.title || '卷')
        for (const c of n.children) if (c.href) volByHref.set(c.href, nextPath)
        collectNav(n.children, nextPath)
      }
    }
  }
  collectNav(navTree, [])
  // 无 NCX 时 nav.xhtml 解析成的是平表，也并入目录 href 集合
  for (const href of Object.keys(navTitles)) navHrefs.add(href)

  // 4. 确定要提取的章节文件列表（spine 优先；否则按文件名排序）
  let entries = []
  if (spine.length) {
    for (const id of spine) {
      const item = manifest[id]
      if (item && /\.x?html$/i.test(item.href)) {
        entries.push({ path: resolveZipPath(opfDir, item.href), href: item.href, title: navTitles[item.href] })
      }
    }
  }
  if (!entries.length) {
    entries = Object.keys(files)
      .filter((n) => /\.x?html$/i.test(n) && !files[n].dir)
      .sort()
      .map((n) => ({ path: n, href: n, title: navTitles[n] }))
  }

  // 5. 逐章提取：图片转 base64 存入 images，正文用标记拼装
  const images = {}
  const missingImages = []
  const cssFiles = {}
  const htmlParts = []
  const originalTexts = []
  const parts = []
  let currentVol = ''
  for (const entry of entries) {
    const f = files[entry.path]
    if (!f || f.dir) continue
    const html = decodeEpubHtml(await f.async('uint8array'))
    // 出现在正式目录里的页面一律算正文，避免文件名恰好叫 cover.xhtml 的章节被误吞
    if (!navHrefs.has(entry.href) && isFrontMatterPage(entry.path, html)) continue
    const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)
    const originalHtml = bodyMatch ? bodyMatch[1].trim() : ''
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
    const volName = ((entry.href && volByHref.get(entry.href)) || [])[0] || ''
    if (volName && volName !== currentVol) {
      parts.push(volumeMark(volName))
      currentVol = volName
    }
    parts.push(chapterMark(title) + '\n' + text)
    originalTexts.push(text)
    htmlParts.push(originalHtml)
  }

  // 原书 CSS：总量上限 1MB，避免大样式表撑爆 IndexedDB/备份
  let cssBudget = 1000000
  for (const path of Object.keys(files)) {
    if (!/\.css$/i.test(path) || files[path].dir) continue
    const css = await files[path].async('string')
    if (css.length > cssBudget) continue
    cssFiles[baseName(path)] = css
    cssBudget -= css.length
  }

  return {
    format: 'epub',
    content: parts.join('\n\n').trim(),
    encoding: null,
    raw: null,
    images,
    missingImages: [...new Set(missingImages)],
    cssFiles,
    htmlParts,
    originalTexts,
    chapters: parts.length,
    suggestedTitle: bookMeta.title || file.name.replace(/\.epub$/i, ''),
    meta: bookMeta,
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

/* 另存为 TXT/MD 时把编辑器内部标记还原成纯文本标题。
 * 无标记的普通文档原样输出，不做任何重排，保证另存保真。
 */
function plainTextFromMarks(content, isMd) {
  const out = []
  for (const line of String(content).split(/\r?\n/)) {
    const vol = line.match(/^\s*⟦VOL:([^⟧]*)⟧\s*$/)
    const ch = line.match(/^\s*⟦CH:([^⟧]*)⟧\s*$/)
    if (vol) {
      if (out.length && out[out.length - 1] !== '') out.push('')
      out.push(isMd ? `## ${vol[1].trim()}` : vol[1].trim(), '')
      continue
    }
    if (ch) {
      if (out.length && out[out.length - 1] !== '') out.push('')
      out.push(isMd ? `# ${ch[1].trim()}` : ch[1].trim(), '')
      continue
    }
    // 图片标记纯文本无法承载，去掉；行内残留的卷/章标记还原为标题文字
    out.push(line.replace(IMG_TOKEN_RE, '').replace(VOL_TOKEN_RE, '$1').replace(CH_TOKEN_RE, '$1'))
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\s+$/, '') + '\n'
}

export function buildTextExport(title, content, format) {
  const isMd = format === 'md'
  const ext = isMd ? 'md' : 'txt'
  const mime = isMd ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8'
  const src = String(content ?? '')
  const text = /⟦(?:CH|VOL|IMG):/.test(src) ? plainTextFromMarks(src, isMd) : src
  return {
    blob: new Blob(['\ufeff' + text], { type: mime }),
    filename: `${safeName(title)}.${ext}`,
  }
}

/* ---------- 导出前预览 ----------
 * 用与 EPUB 相同的 CSS 与章节渲染逻辑，生成可直接在 iframe 预览的独立 HTML。
 * 图片用 dataURL 内联，章节间插入分页分隔，避免长文档滚动疲劳。
 */
export function buildPreviewHtml(title, content, images = {}, meta = {}, extra = {}) {
  const volumes = splitStructure(content)
  const flat = volumes.reduce((a, v) => a.concat(v.chapters || []), [])
  const preset = meta.cssPreset || 'standard'
  const css = extra.previewCss || defaultCss(preset)
  const imgRe = /⟦IMG:([^⟧]+)⟧/g
  const restoreImages = (text) => text.replace(imgRe, (full, name) => {
    const data = images[name]
    return data ? `<img src="${escapeXml(data)}" alt="${escapeXml(name)}"/>` : full
  })
  const sections = flat.map((ch, i) => {
    const body = markdownToHtml(restoreImages(ch.text))
    return `<section class="chapter"><h1>${escapeHtml(ch.title || '正文')}</h1>${body}</section>`
  }).join('\n')
  const author = meta.author ? `<p class="byline">${escapeHtml(meta.author)}</p>` : ''
  const info = [meta.publisher, meta.date].filter(Boolean).map((v) => `<p class="meta">${escapeHtml(v)}</p>`).join('')
  const style = css + '\n@page{size:auto}\nbody{background:#fff;max-width:42em;margin:0 auto;padding:2em 1.2em}\n' +
    '.cover{text-align:center;padding:18vh 0 8vh;border-bottom:1px solid #eee;margin-bottom:2em}\n' +
    '.cover h1{font-size:2em;margin:0 0 0.6em}\n.cover .byline{text-indent:0;font-size:1.15em;color:#555}\n' +
    '.cover .meta{text-indent:0;color:#888;font-size:0.9em;margin:0.2em 0}\n' +
    '.chapter{page-break-before:always;break-before:page}\n' +
    '.chapter + .chapter{margin-top:3em;border-top:1px dashed #ddd;padding-top:2em}\n'
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><title>${escapeHtml(title)} · 预览</title><style>${style}</style></head><body>
<div class="cover"><h1>${escapeHtml(title)}</h1>${author}${info}</div>
${sections}
</body></html>`
}

// 导出后结构自检：返回 { ok, issues[] }，issues 是给用户看的可读提示
function validateEpubArtifact(zip, info = {}) {
  const issues = []
  const files = zip.files || {}
  const required = [
    ['mimetype', 'mimetype 条目'],
    ['META-INF/container.xml', 'container.xml'],
    ['OEBPS/content.opf', 'content.opf'],
    ['OEBPS/nav.xhtml', 'nav.xhtml'],
    ['OEBPS/toc.ncx', 'toc.ncx'],
    ['OEBPS/title_page.xhtml', '扉页'],
  ]
  for (const [path, label] of required) if (!files[path]) issues.push(`缺少${label}`)
  const first = Object.keys(files)[0]
  if (first && first !== 'mimetype') issues.push('mimetype 不是包内第一个文件')
  if (files['mimetype']) {
    // 生成前 JSZip 的 STORE 是默认（compression 字段为 undefined）；
    // 只有显式设了 DEFLATE 才算问题，避免误报
    const c = files['mimetype']._data && files['mimetype']._data.compression
    if (c === 'DEFLATE' || c === 8 || c === '8') issues.push('mimetype 未以 STORE 方式存储')
  }
  const chapters = info.chapterFiles || []
  if (!chapters.length) issues.push('没有可导出的章节')
  for (const ch of chapters) {
    if (!files['OEBPS/' + ch.href]) issues.push(`章节文件缺失：${ch.href}`)
  }
  for (const name of (info.imageRefs || [])) {
    if (!files['OEBPS/images/' + name]) issues.push(`图片缺失：${name}`)
  }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(String(info.identifier || ''))) issues.push('标识符格式不合法')
  return { ok: issues.length === 0, issues }
}

export async function buildEpubExport(title, content, images = {}, meta = {}, extra = {}) {
  const volumes = splitStructure(content)
  const flatChapters = volumes.reduce((a, v) => a.concat(v.chapters || []), [])
  const cssFiles = extra.cssFiles || {}
  const htmlParts = extra.htmlParts || []
  const originalTexts = extra.originalTexts || []
  const uid = makeUuid()
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.folder('META-INF').file('container.xml', MIMETYPE)
  const oebps = zip.folder('OEBPS')

  // 图片：按正文标记一次性打包（原书 HTML 与生成正文共用同一批文件）
  const used = new Set()
  const usedList = []
  const addImage = (name) => {
    const dataUrl = images[name]
    if (!dataUrl || used.has(name)) return
    used.add(name)
    usedList.push(name)
    const base64 = dataUrl.split(',')[1] || ''
    oebps.file(`images/${name}`, base64, { base64: true })
  }
  for (const m of content.matchAll(IMG_TOKEN_RE)) addImage(m[1])
  const restoreImages = (text) => text.replace(IMG_TOKEN_RE, (full, name) => (
    images[name] ? `<img src="images/${escapeXml(name)}" alt="${escapeXml(name)}"/>` : full
  ))
  const restoreOriginalHtml = (html) => String(html).replace(/<img\b([^>]*)>/gi, (m, attrs) => {
    const src = (attrs.match(/\bsrc=["']([^"']+)["']/i) || [])[1]
    if (!src) return m
    const name = baseName(src)
    return images[name] ? m.replace(/\bsrc=["'][^"']*["']/i, `src="images/${escapeXml(name)}"`) : m
  })

  // CSS：默认样式表（按档位）先写，原书 CSS 后写（同名时原书优先，保留原版排版）
  const cssNames = []
  const preset = meta.cssPreset || 'standard'
  if (CSS_PRESETS[preset]) {
    oebps.file('styles/default.css', defaultCss(preset))
    cssNames.push('default.css')
  }
  for (const [name, css] of Object.entries(cssFiles)) {
    if (cssNames.includes(name)) continue
    oebps.file(`styles/${name}`, css)
    cssNames.push(name)
  }

  // 每章生成一个 xhtml；未改动的章节沿用原书 HTML，改动过的用 Markdown 语义生成
  const chapterFiles = []
  const navTree = []
  let idx = 0
  for (const vol of volumes) {
    const childNodes = []
    for (const ch of (vol.chapters || [])) {
      idx++
      const origin = idx - 1
      const origText = originalTexts[origin]
      const origHtml = htmlParts[origin]
      const useOriginal = !!origHtml && !!origText && String(ch.text).trim() === String(origText).trim()
      const body = useOriginal
        ? restoreOriginalHtml(origHtml)
        : markdownToHtml(restoreImages(ch.text))
      const href = `chapter${idx}.xhtml`
      const xhTitle = flatChapters.length === 1 ? title : ch.title
      oebps.file(href, buildChapterXhtml(xhTitle, body, cssNames, !useOriginal))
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
  if (meta.cover && images[meta.cover] && !used.has(meta.cover)) addImage(meta.cover)
  const hasCover = !!meta.cover && images[meta.cover] && used.has(meta.cover)

  const identifier = bookIdentifier(meta.identifier, uid)
  if (hasCover) oebps.file('cover.xhtml', buildCoverXhtml(meta, cssNames))
  oebps.file('title_page.xhtml', buildTitlePage(title, meta, cssNames))
  oebps.file('content.opf', makeOpf3(title, chapterFiles, usedList, meta, navTree, identifier, cssNames))
  oebps.file('nav.xhtml', makeNav(title, navTree, {
    coverHref: hasCover ? 'cover.xhtml' : '',
    firstChapterHref: chapterFiles.length ? chapterFiles[0].href : '',
  }))
  oebps.file('toc.ncx', makeNcx(title, navTree, identifier))

  const check = validateEpubArtifact(zip, {
    chapterFiles,
    imageRefs: Array.from(content.matchAll(IMG_TOKEN_RE)).map((m) => m[1]),
    identifier,
  })
  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
  })
  return { blob, filename: `${safeName(title)}.epub`, check, identifier }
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
