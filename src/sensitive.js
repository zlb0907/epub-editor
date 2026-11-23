/* 敏感词检测：纯逻辑，不碰 DOM/网络，词库与自定义词都留在本机。
   内置词表只放平台审核常见词，按类别分组；不联网、不上传正文。 */

export const BUILTIN_WORDS = [
  // 违法违禁
  { word: '博彩', category: '违法违禁' },
  { word: '赌博', category: '违法违禁' },
  { word: '六合彩', category: '违法违禁' },
  { word: '私彩', category: '违法违禁' },
  { word: '毒品', category: '违法违禁' },
  { word: '海洛因', category: '违法违禁' },
  { word: '冰毒', category: '违法违禁' },
  { word: '摇头丸', category: '违法违禁' },
  { word: '迷药', category: '违法违禁' },
  { word: '枪支', category: '违法违禁' },
  { word: '弹药', category: '违法违禁' },
  { word: '代开发票', category: '违法违禁' },
  { word: '办证', category: '违法违禁' },
  // 低俗色情
  { word: '裸照', category: '低俗色情' },
  { word: '偷拍', category: '低俗色情' },
  { word: '成人片', category: '低俗色情' },
  { word: '色情', category: '低俗色情' },
  { word: '春药', category: '低俗色情' },
  // 广告导流
  { word: '加微信', category: '广告导流' },
  { word: '微信号', category: '广告导流' },
  { word: '扫码', category: '广告导流' },
  { word: '二维码', category: '广告导流' },
  { word: '刷单', category: '广告导流' },
  { word: '返利', category: '广告导流' },
  // 金融风险
  { word: '高利贷', category: '金融风险' },
  { word: '无抵押', category: '金融风险' },
  { word: '稳赚不赔', category: '金融风险' },
  { word: '包赢', category: '金融风险' },
]

export function lineOf(text, pos) {
  let line = 1
  for (let i = 0; i < pos; i++) if (text.charAt(i) === '\n') line++
  return line
}

// 合并内置词与自定义词，去空去重（保留首次出现的分类）
export function collectWords({ builtin = true, custom = [] } = {}) {
  const out = []
  const seen = new Set()
  const add = (word, category) => {
    const w = String(word == null ? '' : word).trim()
    if (!w) return
    const key = w.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push({ word: w, category: category || '自定义' })
  }
  if (builtin) for (const item of BUILTIN_WORDS) add(item.word, item.category)
  for (const w of custom) add(w, '自定义')
  return out
}

/* 扫描正文，返回 [{ word, category, count, positions:[{from,to,line}] }]，
   按命中次数降序、首次位置升序排列。大小写不敏感（仅影响英文词）。 */
export function scanSensitive(text, options = {}) {
  const src = String(text == null ? '' : text)
  const lower = src.toLowerCase()
  const hits = []
  for (const { word, category } of collectWords(options)) {
    const needle = word.toLowerCase()
    const positions = []
    let from = 0
    while (from <= lower.length - needle.length) {
      const idx = lower.indexOf(needle, from)
      if (idx < 0) break
      positions.push({ from: idx, to: idx + word.length, line: lineOf(src, idx) })
      from = idx + Math.max(needle.length, 1)
    }
    if (positions.length) hits.push({ word, category, count: positions.length, positions })
  }
  hits.sort((a, b) => b.count - a.count || a.positions[0].from - b.positions[0].from)
  return hits
}
