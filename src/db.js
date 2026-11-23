import { openDB } from 'idb'

const DB_NAME = 'wenzigongfang'
const DB_VERSION = 3
const STORE = 'docs'
const BACKUP_STORE = 'backups'
const TRASH_STORE = 'trash'
const MAX_BACKUPS_PER_DOC = 20
export const TRASH_TTL_DAYS = 30

let dbPromise = null

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
          store.createIndex('updatedAt', 'updatedAt')
        }
        if (!db.objectStoreNames.contains(BACKUP_STORE)) {
          const backups = db.createObjectStore(BACKUP_STORE, { keyPath: 'id', autoIncrement: true })
          backups.createIndex('docId', 'docId')
          backups.createIndex('createdAt', 'createdAt')
        }
        if (!db.objectStoreNames.contains(TRASH_STORE)) {
          const trash = db.createObjectStore(TRASH_STORE, { keyPath: 'id' })
          trash.createIndex('deletedAt', 'deletedAt')
        }
      },
    })
  }
  return dbPromise
}

export async function listDocs() {
  const db = await getDB()
  const all = await db.getAll(STORE)
  return all.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getDoc(id) {
  const db = await getDB()
  return db.get(STORE, Number(id))
}

export async function createDoc(data) {
  const db = await getDB()
  const now = Date.now()
  const id = await db.add(STORE, {
    title: data.title || '无标题文档',
    content: data.content || '',
    format: data.format || 'txt',
    encoding: data.encoding || 'auto',
    raw: data.raw || null,
    images: data.images || null, // EPUB 内嵌图片（文件名 → dataURL）
    meta: data.meta || { author: '', description: '', cover: '' }, // EPUB 元数据
    wordLog: data.wordLog || {}, // 单篇码字统计（'YYYY-MM-DD' → 字数），随整库备份走
    cssFiles: data.cssFiles || null,   // 原书 CSS（文件名 → 文本）
    htmlParts: data.htmlParts || null, // 原书章节 HTML 片段（按章节顺序）
    originalTexts: data.originalTexts || null, // 导入时的纯文本，用于判断是否改动
    createdAt: now,
    updatedAt: now,
  })
  return getDoc(id)
}

export async function updateDoc(id, patch) {
  const db = await getDB()
  const key = Number(id)
  const doc = await db.get(STORE, key)
  if (!doc) return null
  const next = { ...doc, ...patch, updatedAt: Date.now() }
  await db.put(STORE, next)
  return next
}

// 底层彻底删除（含备份清理）。回收站走 moveToTrash，彻底删除走这里。
export async function deleteDoc(id) {
  const db = await getDB()
  const key = Number(id)
  await db.delete(STORE, key)
  const all = await db.getAllFromIndex(BACKUP_STORE, 'docId', key)
  for (const b of all) await db.delete(BACKUP_STORE, b.id)
}

/* ---------- 回收站（软删除，30 天保留） ---------- */

export async function moveToTrash(id) {
  const db = await getDB()
  const key = Number(id)
  const doc = await db.get(STORE, key)
  if (!doc) return false
  await db.put(TRASH_STORE, { ...doc, deletedAt: Date.now() })
  await db.delete(STORE, key)
  return true
}

export async function listTrash() {
  const db = await getDB()
  const all = await db.getAll(TRASH_STORE)
  return all.sort((a, b) => b.deletedAt - a.deletedAt)
}

export async function restoreFromTrash(id) {
  const db = await getDB()
  const key = Number(id)
  const item = await db.get(TRASH_STORE, key)
  if (!item) return null
  const { deletedAt, ...doc } = item
  const restored = { ...doc, updatedAt: Date.now() }
  const clash = await db.get(STORE, key)
  let newId = key
  if (clash) {
    delete restored.id
    newId = await db.add(STORE, restored)
  } else {
    await db.put(STORE, restored)
  }
  await db.delete(TRASH_STORE, key)
  return getDoc(newId)
}

export async function permanentDeleteTrash(id) {
  const db = await getDB()
  const key = Number(id)
  await db.delete(TRASH_STORE, key)
  const all = await db.getAllFromIndex(BACKUP_STORE, 'docId', key)
  for (const b of all) await db.delete(BACKUP_STORE, b.id)
}

export async function emptyTrash() {
  const db = await getDB()
  const all = await db.getAll(TRASH_STORE)
  for (const item of all) await permanentDeleteTrash(item.id)
  return all.length
}

// 启动时清理过期项
export async function clearExpiredTrash(days = TRASH_TTL_DAYS) {
  const db = await getDB()
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
  const all = await db.getAll(TRASH_STORE)
  let n = 0
  for (const item of all) {
    if ((item.deletedAt || 0) < cutoff) {
      await permanentDeleteTrash(item.id)
      n++
    }
  }
  return n
}

/* ---------- 自动备份 ---------- */

// 在覆盖保存前调用，把当前（旧）内容存为一份快照
export async function backupDoc(doc) {
  if (!doc || !doc.id) return
  const db = await getDB()
  await db.add(BACKUP_STORE, {
    docId: Number(doc.id),
    title: doc.title || '',
    content: doc.content || '',
    format: doc.format || 'txt',
    encoding: doc.encoding || 'auto',
    raw: doc.raw || null,
    images: doc.images || null,
    wordLog: doc.wordLog || {},
    cssFiles: doc.cssFiles || null,
    htmlParts: doc.htmlParts || null,
    originalTexts: doc.originalTexts || null,
    createdAt: Date.now(),
  })
  // 超出上限则删除最旧的
  const all = await db.getAllFromIndex(BACKUP_STORE, 'docId', Number(doc.id))
  if (all.length > MAX_BACKUPS_PER_DOC) {
    const sorted = all.sort((a, b) => a.createdAt - b.createdAt)
    for (const old of sorted.slice(0, all.length - MAX_BACKUPS_PER_DOC)) {
      await db.delete(BACKUP_STORE, old.id)
    }
  }
}

export async function listBackups(docId) {
  const db = await getDB()
  const all = await db.getAllFromIndex(BACKUP_STORE, 'docId', Number(docId))
  return all.sort((a, b) => b.createdAt - a.createdAt)
}

export async function getBackup(id) {
  const db = await getDB()
  return db.get(BACKUP_STORE, Number(id))
}

export async function clearBackups(docId) {
  const db = await getDB()
  const all = await db.getAllFromIndex(BACKUP_STORE, 'docId', Number(docId))
  for (const b of all) await db.delete(BACKUP_STORE, b.id)
}

/* ---------- 整库备份 / 恢复 ---------- */

const LS_KEYS = ['wzgf-theme', 'wzgf-fontsize', 'wzgf-goal-log', 'wzgf-goal-target']

export async function exportAll() {
  const db = await getDB()
  const docs = await db.getAll(STORE)
  const backups = await db.getAll(BACKUP_STORE)
  const trash = await db.getAll(TRASH_STORE)
  const settings = {}
  for (const k of LS_KEYS) {
    try { settings[k] = localStorage.getItem(k) } catch { /* ignore */ }
  }
  return {
    app: 'EPUB 编辑器',
    version: 1,
    exportedAt: Date.now(),
    docs,
    backups,
    trash,
    settings,
  }
}

/**
 * 从备份数据恢复。
 * mode='replace'：清空现有再导入（换机/清缓存后恢复）
 * mode='merge'：重新分配 id 后追加，不覆盖现有文档
 */
export async function importAll(data, mode = 'replace') {
  if (!data || !Array.isArray(data.docs)) throw new Error('备份文件格式不正确')
  const db = await getDB()
  const tx = db.transaction([STORE, BACKUP_STORE, TRASH_STORE], 'readwrite')
  const docsStore = tx.objectStore(STORE)
  const backupsStore = tx.objectStore(BACKUP_STORE)
  const trashStore = tx.objectStore(TRASH_STORE)

  if (mode === 'replace') {
    await docsStore.clear()
    await backupsStore.clear()
    await trashStore.clear()
    for (const d of data.docs) await docsStore.put(d)
    for (const b of (data.backups || [])) await backupsStore.put(b)
    for (const t of (data.trash || [])) await trashStore.put(t)
  } else {
    const idMap = {}
    for (const d of data.docs) {
      const copy = { ...d }
      const oldId = Number(copy.id)
      delete copy.id
      const newId = await docsStore.add(copy)
      if (Number.isFinite(oldId)) idMap[oldId] = newId
    }
    for (const b of (data.backups || [])) {
      const copy = { ...b }
      delete copy.id
      if (idMap[Number(b.docId)] != null) copy.docId = idMap[Number(b.docId)]
      await backupsStore.add(copy)
    }
    for (const t of (data.trash || [])) {
      const copy = { ...t }
      delete copy.id
      await trashStore.put(copy)
    }
  }
  await tx.done

  const s = data.settings || {}
  for (const k of LS_KEYS) {
    if (s[k] != null) {
      try { localStorage.setItem(k, s[k]) } catch { /* ignore */ }
    }
  }
  return {
    docs: data.docs.length,
    backups: (data.backups || []).length,
    trash: (data.trash || []).length,
  }
}
