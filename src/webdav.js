/* 通用 WebDAV 客户端：兼容飞牛 / 群晖 / 威联通 / 坚果云等标准 WebDAV。
   Android 走 CapacitorHttp 原生层绕开 WebView 的 CORS；桌面回退 fetch。 */
import { Capacitor, CapacitorHttp } from '@capacitor/core'

const CONF_KEY = 'wzgf-webdav-config'

export function loadWebDavConfig() {
  try {
    const raw = localStorage.getItem(CONF_KEY)
    const c = raw ? JSON.parse(raw) : null
    return c && c.url ? c : { url: '', user: '', pass: '' }
  } catch { return { url: '', user: '', pass: '' } }
}

export function saveWebDavConfig(c) {
  try {
    localStorage.setItem(CONF_KEY, JSON.stringify({
      url: String(c.url || '').trim(), user: String(c.user || ''), pass: String(c.pass || ''),
    }))
  } catch { /* 隐私模式忽略 */ }
}

export function clearWebDavConfig() {
  try { localStorage.removeItem(CONF_KEY) } catch { /* ignore */ }
}

async function davRequest(cfg, url, method, extra = {}) {
  const headers = { ...(extra.headers || {}) }
  if (cfg.user) {
    const token = btoa(unescape(encodeURIComponent(cfg.user + ':' + (cfg.pass || ''))))
    headers.Authorization = 'Basic ' + token
  }
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      url, method, headers,
      responseType: extra.responseType || 'text',
      connectTimeout: 15000, readTimeout: 60000,
    })
    if (res.status === 401 || res.status === 403) throw new Error('账号或密码错误，或无访问权限')
    if (res.status >= 400) throw new Error('HTTP ' + res.status)
    return res
  }
  const res = await fetch(url, { method, headers })
  if (res.status === 401 || res.status === 403) throw new Error('账号或密码错误，或无访问权限')
  if (!res.ok && res.status !== 207) throw new Error('HTTP ' + res.status)
  return res
}

// href 保持原始编码用于请求；只对显示名解码一次
function hrefToUrl(href, base) {
  return /^https?:\/\//i.test(href) ? href : new URL(href, base).href
}

function displayName(url) {
  try { return decodeURIComponent(url.split('/').filter(Boolean).pop() || url) }
  catch { return url.split('/').filter(Boolean).pop() || url }
}

function localName(el) { return el.localName || el.nodeName.replace(/^.*:/, '') }

export function parsePropfind(xml, base) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('目录列表解析失败')
  const entries = []
  for (const r of Array.from(doc.getElementsByTagName('*')).filter(e => localName(e) === 'response')) {
    const kids = Array.from(r.children)
    const hrefEl = kids.find(e => localName(e) === 'href')
    if (!hrefEl) continue
    const url = hrefToUrl(hrefEl.textContent.trim(), base)
    if (url.replace(/\/$/, '') === base.replace(/\/$/, '')) continue
    // WebDAV 允许一个 response 带多个 propstat（200 与 404 分开）；合并所有 200 的属性
    const props = {}
    for (const ps of kids.filter(e => localName(e) === 'propstat')) {
      const st = Array.from(ps.children).find(e => localName(e) === 'status')
      if (st && !/\b200\b/.test(st.textContent)) continue
      const prop = Array.from(ps.children).find(e => localName(e) === 'prop')
      if (!prop) continue
      for (const c of prop.children) props[localName(c)] = c
    }
    const isDir = !!props.resourcetype &&
      Array.from(props.resourcetype.children).some(c => localName(c) === 'collection')
    const sizeEl = props.getcontentlength
    entries.push({
      name: displayName(url),
      type: isDir ? 'dir' : 'file',
      path: url,
      size: sizeEl ? Number(sizeEl.textContent) || 0 : 0,
    })
  }
  return entries.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : (a.type === 'dir' ? -1 : 1))
}

export async function davList(cfg, dir) {
  const url = dir || cfg.url
  const res = await davRequest(cfg, url, 'PROPFIND', {
    headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
  })
  const xml = Capacitor.isNativePlatform() ? res.data : await res.text()
  return { dir: url, entries: parsePropfind(xml, url) }
}

function base64ToBytes(b64) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export async function davDownload(cfg, url) {
  const fileName = displayName(url)
  if (Capacitor.isNativePlatform()) {
    const res = await davRequest(cfg, url, 'GET', { responseType: 'arraybuffer' })
    const bytes = typeof res.data === 'string' ? base64ToBytes(res.data) : new Uint8Array(res.data)
    return new File([bytes], fileName)
  }
  const res = await davRequest(cfg, url, 'GET')
  return new File([await res.arrayBuffer()], fileName)
}
