/**
 * 公众号排版引擎：把编辑器正文（Markdown 语义 + ⟦IMG:name⟧ +
 * ⟦VOL:卷名⟧ / ⟦CH:章节名⟧）转成微信公众平台兼容的「纯内联样式」HTML。
 *
 * 微信编辑器会剥掉 class / id / <style> / 外链 CSS / JS / position / 动画，
 * 只保留有限标签与行内 style。所以这里所有样式都写进 style 属性，
 * 只用白名单标签：section / p / span / strong / em / h1-h3 / blockquote /
 * ul / ol / li / code / pre / br / hr（用 section 模拟）。
 *
 * 图片不能外链（微信会替换 src 且外链图常不显示），因此正文里的图片标记
 * 渲染成带编号的醒目占位块，并输出图片清单供逐张手动上传。
 * EPUB 的卷/章标记不会原样漏进文章：卷转成上下细线的居中标题，章转成左边框小标题。
 */

export const WECHAT_THEMES = {
  mono: {
    name: '简约黑',
    fg: '#333333',
    accent: '#222222',
    muted: '#888888',
    line: '#e8e8e8',
    quoteBg: '#f7f7f7',
    codeBg: '#f5f5f5',
    codeFg: '#c0392b',
  },
  green: {
    name: '墨绿',
    fg: '#2f3b36',
    accent: '#1f6b4f',
    muted: '#7a8b83',
    line: '#cfe0d8',
    quoteBg: '#eef6f1',
    codeBg: '#edf4ef',
    codeFg: '#1f6b4f',
  },
  orange: {
    name: '暖橙',
    fg: '#3d332b',
    accent: '#b5651d',
    muted: '#9a8a7a',
    line: '#ecdcc9',
    quoteBg: '#fdf4ea',
    codeBg: '#fbf1e4',
    codeFg: '#b5651d',
  },
}

const IMG_TOKEN = /⟦IMG:([^\]\r\n]+)⟧/g
const STRUCT_TOKEN = /⟦(VOL|CH):([^⟧\r\n]*)⟧/g
const STRUCT_SLOT = /^⟦__STRUCT_(\d+)__⟧$/

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

/** 行内 Markdown → 内联 span；图片标记交给调用方替换为占位块 */
function inlineMd(s, theme) {
  let out = esc(s)
  out = out.replace(/`([^`]+)`/g,
    `<code style="background:${theme.codeBg};color:${theme.codeFg};padding:2px 5px;border-radius:3px;font-size:0.9em">$1</code>`)
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong style="font-weight:700">$1</strong>')
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em style="font-style:italic">$2</em>')
  out = out.replace(/_([^_\n]+)_/g, '<em style="font-style:italic">$1</em>')
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, label, href) => {
    const safe = String(href).replace(/^\s*javascript:/i, '')
    return `<a href="${esc(safe)}" style="color:${theme.accent};text-decoration:underline">${label}</a>`
  })
  return out
}

/** 正文中图片标记 → 编号占位块；返回 { html, names } */
function replaceImages(text, theme, names) {
  return String(text || '').replace(IMG_TOKEN, (full, rawName) => {
    const name = String(rawName || '').trim() || '未命名图片'
    let idx = names.indexOf(name)
    if (idx < 0) { names.push(name); idx = names.length - 1 }
    const label = `【图${idx + 1}｜${esc(name)}】`
    return `<section style="margin:20px 0;padding:22px 12px;text-align:center;background:${theme.quoteBg};border:1px dashed ${theme.line};border-radius:6px;color:${theme.muted};font-size:14px;line-height:1.6">${label}</section>`
  })
}

/**
 * 生成公众号排版 HTML。
 * @param {object} opts
 * @param {string} opts.title 文章标题（仅在 includeTitle 为真时放入正文顶部）
 * @param {string} opts.content 正文（Markdown 语义 + EPUB 卷章标记）
 * @param {string} [opts.theme='mono'] 主题 key
 * @param {number} [opts.fontSize=16] 正文字号 px
 * @param {number} [opts.lineHeight=1.75] 行高倍数
 * @param {boolean} [opts.includeTitle=false] 正文顶部是否放标题；公众号后台已有标题栏，默认关闭
 * @returns {{html:string, imageList:string[], plainText:string, themeName:string}}
 */
export function buildWechatHtml({
  title = '',
  content = '',
  theme = 'mono',
  fontSize = 16,
  lineHeight = 1.75,
  includeTitle = false,
} = {}) {
  const t = WECHAT_THEMES[theme] || WECHAT_THEMES.mono
  const fs = Math.min(20, Math.max(13, Number(fontSize) || 16))
  const lhRaw = Number(lineHeight)
  const lh = Math.min(2.2, Math.max(1.4, isFinite(lhRaw) && lhRaw > 0 ? lhRaw : 1.75))
  const names = []
  const structHtml = []
  const structText = []

  const P = (inner) => `<p style="margin:0 0 18px;font-size:${fs}px;line-height:${lh};color:${t.fg};letter-spacing:0.4px;text-align:justify">${inner}</p>`
  const H = (level, inner) => {
    const sizes = { 1: fs + 6, 2: fs + 3, 3: fs + 1 }
    const size = sizes[level] || fs + 1
    if (level === 1) {
      return `<section style="margin:30px 0 18px;padding:0 0 10px;border-bottom:2px solid ${t.accent}"><span style="font-size:${size}px;font-weight:700;color:${t.accent};line-height:1.4">${inner}</span></section>`
    }
    return `<section style="margin:26px 0 14px"><span style="display:inline-block;font-size:${size}px;font-weight:700;color:${t.accent};line-height:1.5;border-left:4px solid ${t.accent};padding-left:10px">${inner}</span></section>`
  }
  const VOL = (inner) => `<section style="margin:36px 0 24px;padding:16px 0;text-align:center;border-top:1px solid ${t.line};border-bottom:1px solid ${t.line}"><span style="font-size:${fs + 4}px;font-weight:700;color:${t.accent};letter-spacing:2px;line-height:1.5">${inner}</span></section>`
  const QUOTE = (inner) => `<blockquote style="margin:20px 0;padding:14px 16px;background:${t.quoteBg};border-left:4px solid ${t.accent};border-radius:0 6px 6px 0"><span style="font-size:${fs}px;line-height:${lh};color:${t.fg}">${inner}</span></blockquote>`
  const CODE = (inner) => `<pre style="margin:18px 0;padding:14px 16px;background:${t.codeBg};border-radius:6px;overflow:auto;white-space:pre-wrap;word-break:break-all"><code style="font-size:${fs - 1}px;line-height:1.6;color:${t.fg};font-family:Menlo,Consolas,monospace">${inner}</code></pre>`

  // EPUB 的卷/章标记换成独立块，前后补空行保证单独成段；纯文本兜底保留标题文字
  const replaceStructure = (text) => String(text || '').replace(STRUCT_TOKEN, (full, kind, raw) => {
    const plain = String(raw || '').trim() || (kind === 'VOL' ? '未命名卷' : '未命名章节')
    const idx = structHtml.length
    structHtml.push(kind === 'VOL' ? VOL(inlineMd(plain, t)) : H(2, inlineMd(plain, t)))
    structText.push(plain)
    return `\n\n⟦__STRUCT_${idx}__⟧\n\n`
  })
  const body = replaceStructure(replaceImages(content, t, names))

  const blocks = String(body || '').split(/\n{2,}/).map((raw) => {
    const trimmed = raw.trim()
    if (!trimmed) return ''
    const slot = trimmed.match(STRUCT_SLOT)
    if (slot) return structHtml[Number(slot[1])] || ''
    if (/^---+$/.test(trimmed)) {
      return `<section style="margin:26px auto;border-top:1px solid ${t.line}"></section>`
    }
    const h = trimmed.match(/^(#{1,3})\s+(.*)$/)
    if (h) return H(h[1].length, inlineMd(h[2], t))

    const lines = trimmed.split('\n')
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      const items = lines.map((l) => {
        const inner = inlineMd(l.replace(/^\s*[-*]\s+/, ''), t)
        return `<li style="margin:6px 0;font-size:${fs}px;line-height:${lh};color:${t.fg}">${inner}</li>`
      }).join('')
      return `<ul style="margin:14px 0;padding-left:22px;color:${t.fg}">${items}</ul>`
    }
    if (lines.every((l) => /^\s*\d+\.\s+/.test(l))) {
      const items = lines.map((l) => {
        const inner = inlineMd(l.replace(/^\s*\d+\.\s+/, ''), t)
        return `<li style="margin:6px 0;font-size:${fs}px;line-height:${lh};color:${t.fg}">${inner}</li>`
      }).join('')
      return `<ol style="margin:14px 0;padding-left:22px;color:${t.fg}">${items}</ol>`
    }
    if (lines.every((l) => /^\s*>\s?/.test(l))) {
      const inner = lines.map((l) => inlineMd(l.replace(/^\s*>\s?/, ''), t)).join('<br/>')
      return QUOTE(inner)
    }
    if (/^```/.test(trimmed)) {
      const inner = lines.slice(1, lines[lines.length - 1].startsWith('```') ? -1 : undefined)
        .map(esc).join('\n')
      return CODE(inner)
    }
    // 独立成段的图片占位块，不再包 <p>
    if (/^<section style="margin:20px 0;padding:22px/.test(trimmed)) return trimmed
    return P(lines.map((l) => inlineMd(l, t)).join('<br/>'))
  }).filter(Boolean).join('\n')

  const head = includeTitle && title.trim()
    ? `<section style="margin:0 0 24px;text-align:center"><span style="font-size:${fs + 8}px;font-weight:700;color:${t.accent};line-height:1.4">${inlineMd(title, t)}</span></section>`
    : ''
  const html = `<section style="max-width:100%;margin:0 auto;padding:0 2px;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Helvetica Neue',Arial,sans-serif;color:${t.fg};word-break:break-word">${head}${blocks}</section>`

  // 纯文本兜底：占位块降级成【图N】，卷章块还原为标题文字，去标签与 Markdown 记号
  const plainText = String(body || '')
    .replace(/⟦__STRUCT_(\d+)__⟧/g, (m, i) => structText[Number(i)] || '')
    .replace(/【图(\d+)｜[^】]+】/g, '【图$1】')
    .replace(/<[^>]+>/g, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .trim()

  return {
    html,
    imageList: names.slice(),
    plainText,
    themeName: t.name,
  }
}
