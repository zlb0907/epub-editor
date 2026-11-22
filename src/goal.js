/* ============================================================
 * 码字目标与写作统计
 * - 数据存 localStorage，不上传
 * - 今日字数：编辑器每次输入的正向净增累计（simulate 场景可注入）
 * - 目标：默认 2000，可自定义
 * - 连续打卡：从今天往前数连续有码字的天数
 * ============================================================ */

const LOG_KEY = 'wzgf-goal-log'        // { '2026-11-20': 1234, ... }
const TARGET_KEY = 'wzgf-goal-target'  // '2000'
const DEFAULT_TARGET = 2000

function dayKey(d = new Date()) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function loadLog() {
  try {
    const raw = localStorage.getItem(LOG_KEY)
    const obj = raw ? JSON.parse(raw) : {}
    return obj && typeof obj === 'object' ? obj : {}
  } catch {
    return {}
  }
}

function saveLog(log) {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(log))
  } catch { /* ignore quota */ }
}

export function getTarget() {
  const v = parseInt(localStorage.getItem(TARGET_KEY), 10)
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_TARGET
}

export function setTarget(v) {
  const n = Math.max(100, Math.min(100000, Math.round(Number(v) || DEFAULT_TARGET)))
  localStorage.setItem(TARGET_KEY, String(n))
  return n
}

export function getToday() {
  return loadLog()[dayKey()] || 0
}

// 累计今日码字（delta 为本次输入的正向净增字数）
export function addWords(delta) {
  if (!(delta > 0)) return getToday()
  const log = loadLog()
  const k = dayKey()
  log[k] = (log[k] || 0) + delta
  saveLog(log)
  return log[k]
}

// 供测试/重置用
export function setToday(value) {
  const log = loadLog()
  log[dayKey()] = Math.max(0, Math.round(Number(value) || 0))
  saveLog(log)
  return log[dayKey()]
}

export function getStreak() {
  const log = loadLog()
  let streak = 0
  const d = new Date()
  // 今天若还没写字，从昨天开始数（避免白天还没写就显示断签）
  if (!(log[dayKey(d)] > 0)) d.setDate(d.getDate() - 1)
  for (;;) {
    if (log[dayKey(d)] > 0) {
      streak++
      d.setDate(d.getDate() - 1)
    } else break
  }
  return streak
}

// 最近 7 天 [{key, label, count}]
export function getWeek() {
  const log = loadLog()
  const out = []
  const d = new Date()
  d.setDate(d.getDate() - 6)
  for (let i = 0; i < 7; i++) {
    const k = dayKey(d)
    out.push({
      key: k,
      label: ['日', '一', '二', '三', '四', '五', '六'][d.getDay()],
      count: log[k] || 0,
    })
    d.setDate(d.getDate() + 1)
  }
  return out
}

export function getGoalSnapshot() {
  return {
    today: getToday(),
    target: getTarget(),
    percent: Math.min(100, Math.round((getToday() / getTarget()) * 100)),
    streak: getStreak(),
    week: getWeek(),
  }
}
