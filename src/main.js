import { EditorView, basicSetup } from 'codemirror'
import { EditorState, Compartment, RangeSetBuilder, StateEffect } from '@codemirror/state'
import { Decoration, ViewPlugin, WidgetType } from '@codemirror/view'
import { markdown } from '@codemirror/lang-markdown'
import { keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'
import { search, searchKeymap, highlightSelectionMatches, openSearchPanel, closeSearchPanel } from '@codemirror/search'
import * as db from './db.js'
import {
  parseFile, buildTextExport, buildEpubExport, formatLabel, decodeWithEncoding,
  encodingLabel, ENCODINGS, findChapters, splitChapters, joinChapters, assessTextQuality,
  mergeEpubs, findStructure, splitStructure, joinStructure, readingStats, reorderOutline,
  autoDetectChapters, cleanText, cleanAds, detectAds, mergeTextsToVolumes, renumberChapters, buildPreviewHtml,
} from './formats.js'
import { exportFile } from './export.js'
import { Filesystem, Directory } from '@capacitor/filesystem'
import * as goal from './goal.js'
import { Capacitor } from '@capacitor/core'
import { loadWebDavConfig, saveWebDavConfig, clearWebDavConfig, davList, davDownload } from './webdav.js'
import { scanSensitive, collectWords } from './sensitive.js'
import './style.css'

const $ = (sel) => document.querySelector(sel)

/* L2 完整性失败后的只读模式：原生层在 WebView 注入 window.__EPUB_TAMPERED__=true。
   只挡写入/导入/导出入口；整库备份导出保留，方便用户把书库数据救出去。 */
function applyReadonly() {
  document.body.classList.add('integrity-readonly')
  for (const id of ['btn-save', 'btn-export', 'btn-open', 'btn-new', 'btn-merge-epub',
    'btn-backup-import', 'btn-image-add', 'btn-meta-save', 'btn-snippet-add',
    'btn-outline-add', 'btn-outline-add-vol', 'btn-goal-save', 'btn-trash-empty']) {
    const el = document.getElementById(id)
    if (el) el.disabled = true
  }
}
function isReadonly() { return window.__EPUB_TAMPERED__ === true }
function readOnlyBlock() {
  if (!isReadonly()) return false
  toast('应用校验未通过，当前为只读模式')
  return true
}
if (isReadonly()) applyReadonly()
window.addEventListener('integrity-tampered', applyReadonly)

// CodeMirror 搜索/替换面板内置文案汉化（EditorState.phrases）
const CM_ZH_PHRASES = {
  'Find': '查找',
  'Replace': '替换',
  'next': '下一个',
  'previous': '上一个',
  'all': '全部',
  'match case': '区分大小写',
  'regexp': '正则',
  'by word': '全字匹配',
  'replace': '替换',
  'replace all': '全部替换',
  'close': '关闭',
  'Go to line': '跳转到行',
  'go': '跳转',
  'current match': '当前匹配',
  'on line': '在第',
  'replaced $ matches': '已替换 $ 处',
  'replaced match on line $': '已替换第 $ 行的匹配',
}

const els = {
  editor: $('#editor'),
  tabbar: $('#tabbar'),
  title: $('#doc-title'),
  saveState: $('#save-state'),
  statChars: $('#stat-chars'),
  statLines: $('#stat-lines'),
  statFormat: $('#stat-format'),
  statSaved: $('#stat-saved'),
  btnNew: $('#btn-new'),
  btnOpen: $('#btn-open'),
  btnSave: $('#btn-save'),
  btnSaveAs: $('#btn-save-as'),
  btnExport: $('#btn-export'),
  btnTheme: $('#btn-theme'),
  btnDocs: $('#btn-docs'),
  drawer: $('#drawer'),
  drawerMask: $('#drawer-mask'),
  btnCloseDrawer: $('#btn-close-drawer'),
  docList: $('#doc-list'),
  docSearch: $('#doc-search'),
  docSort: $('#doc-sort'),
  fileInput: $('#file-input'),
  btnNasImport: $('#btn-nas-import'),
  btnWebdav: $('#btn-webdav'),
  btnRepo: $('#btn-repo'),
  menu: $('#app-menu'),
  menuMask: $('[data-role="menu-mask"]'),
  btnCloseMenu: $('#btn-close-menu'),
  sourceDialog: $('#source-dialog'),
  sourceMask: $('[data-role="source-mask"]'),
  btnCloseSource: $('#btn-close-source'),
  btnCloseWebdav: $('#btn-close-webdav'),
  wdSheet: $('#webdav-sheet'),
  wdMask: $('[data-role="webdav-mask"]'),
  wdConnect: $('#wd-connect'),
  wdForget: $('#wd-forget'),
  wdUrl: $('#wd-url'),
  wdUser: $('#wd-user'),
  wdPass: $('#wd-pass'),
  wdDir: $('#wd-dir'),
  wdList: $('#wd-list'),
  wdPage: $('#wd-page'),
  wdUp: $('#wd-up'),
  wdOk: $('#wd-ok'),
  repoDialog: $('#repo-dialog'),
  repoMask: $('[data-role="repo-mask"]'),
  btnCloseRepo: $('#btn-close-repo'),
  nasSheet: $('#nas-sheet'),
  nasMask: $('[data-role="nas-mask"]'),
  btnCloseNas: $('#btn-close-nas'),
  nasDir: $('#nas-dir'),
  nasList: $('#nas-list'),
  nasPrev: $('#nas-prev'),
  nasNext: $('#nas-next'),
  nasPage: $('#nas-page'),
  nasOk: $('#nas-ok'),
  btnEncoding: $('#btn-encoding'),
  encodingSheet: $('#encoding-sheet'),
  encodingMask: $('[data-role="encoding-mask"]'),
  btnCloseEncoding: $('#btn-close-encoding'),
  encodingList: $('#encoding-list'),
  btnFontMinus: $('#btn-font-minus'),
  btnFontPlus: $('#btn-font-plus'),
  fontSizeValue: $('#font-size-value'),
  btnFullscreen: $('#btn-fullscreen'),
  btnBook: $('#btn-book'),
  btnBackups: $('#btn-backups'),
  backupSheet: $('#backup-sheet'),
  backupMask: $('[data-role="backup-mask"]'),
  btnCloseBackup: $('#btn-close-backup'),
  backupList: $('#backup-list'),
  btnFind: $('#btn-find'),
  statToc: $('#stat-toc'),
  statProgress: $('#stat-progress'),
  statGoal: $('#stat-goal'),
  tocSheet: $('#toc-sheet'),
  tocMask: $('[data-role="toc-mask"]'),
  btnCloseToc: $('#btn-close-toc'),
  tocList: $('#toc-list'),
  goalSheet: $('#goal-sheet'),
  goalMask: $('[data-role="goal-mask"]'),
  btnCloseGoal: $('#btn-close-goal'),
  goalInput: $('#goal-input'),
  btnGoalSave: $('#btn-goal-save'),
  goalToday: $('#goal-today'),
  goalTargetText: $('#goal-target-text'),
  goalPercent: $('#goal-percent'),
  goalStreak: $('#goal-streak'),
  goalWritten: $('#goal-written'),
  goalWeek: $('#goal-week'),
  goalRing: $('#goal-ring'),
  goalDocList: $('#goal-doc-list'),
  // 备份 Tabs + 整库
  tabVersion: $('#tab-version'),
  tabLibrary: $('#tab-library'),
  backupVersionPane: $('#backup-version-pane'),
  backupLibraryPane: $('#backup-library-pane'),
  btnBackupExport: $('#btn-backup-export'),
  btnBackupImport: $('#btn-backup-import'),
  backupStat: $('#backup-stat'),
  diffSheet: $('#diff-sheet'),
  diffMask: $('[data-role="diff-mask"]'),
  diffView: $('#diff-view'),
  diffSummary: $('#diff-summary'),
  btnCloseDiff: $('#btn-close-diff'),
  restoreInput: $('#restore-input'),
  // 回收站
  btnTrash: $('#btn-trash'),
  // 意见反馈
  btnSuggest: $('#btn-suggest'),
  suggestSheet: $('#suggest-sheet'),
  suggestMask: $('[data-role="suggest-mask"]'),
  btnCloseSuggest: $('#btn-close-suggest'),
  suggestText: $('#suggest-text'),
  suggestContact: $('#suggest-contact'),
  btnSuggestSubmit: $('#btn-suggest-submit'),
  suggestMsg: $('#suggest-msg'),
  // 使用帮助
  btnHelpDrawer: $('#btn-help-drawer'),
  helpSheet: $('#help-sheet'),
  helpMask: $('[data-role="help-mask"]'),
  btnCloseHelp: $('#btn-close-help'),
  // 导出预览
  previewMask: $('[data-role="preview-mask"]'),
  previewSheet: $('#preview-sheet'),
  previewTitle: $('#preview-title'),
  previewFrame: $('#preview-frame'),
  previewJump: $('#preview-jump'),
  previewSkip: $('#preview-skip'),
  btnClosePreview: $('#btn-close-preview'),
  btnPreviewBack: $('#btn-preview-back'),
  btnPreviewConfirm: $('#btn-preview-confirm'),
  // 敏感词检测
  btnTools: $('#btn-tools'),
  toolsSheet: $('#tools-sheet'),
  toolsMask: $('[data-role="tools-mask"]'),
  btnCloseTools: $('#btn-close-tools'),
  sensitiveBuiltin: $('#sensitive-builtin'),
  sensitiveInput: $('#sensitive-input'),
  btnSensitiveAdd: $('#btn-sensitive-add'),
  btnSensitiveScan: $('#btn-sensitive-scan'),
  sensitiveCustom: $('#sensitive-custom'),
  sensitiveSummary: $('#sensitive-summary'),
  sensitiveResults: $('#sensitive-results'),
  trashSheet: $('#trash-sheet'),
  trashMask: $('[data-role="trash-mask"]'),
  btnCloseTrash: $('#btn-close-trash'),
  btnTrashEmpty: $('#btn-trash-empty'),
  trashList: $('#trash-list'),
  // 大纲 / 书籍管理
  btnOutlineAdd: $('#btn-outline-add'),
  btnOutlineAddVol: $('#btn-outline-add-vol'),
  btnOutlineDetect: $('#btn-outline-detect'),
  btnOutlineRenumber: $('#btn-outline-renumber'),
  tabOutline: $('#tab-outline'),
  tabImages: $('#tab-images'),
  tabInfo: $('#tab-info'),
  tabMeta: $('#tab-meta'),
  bookOutlinePane: $('#book-outline-pane'),
  bookImagesPane: $('#book-images-pane'),
  bookInfoPane: $('#book-info-pane'),
  bookMetaPane: $('#book-meta-pane'),
  imageList: $('#image-list'),
  btnImageAdd: $('#btn-image-add'),
  imageInput: $('#image-input'),
  btnCoverAdd: $('#btn-cover-add'),
  viewerMask: $('#image-viewer'),
  viewerImg: $('#viewer-img'),
  viewerMissing: $('#viewer-missing'),
  viewerName: $('#viewer-name'),
  viewerReplace: $('#viewer-replace'),
  viewerDelete: $('#viewer-delete'),
  viewerClose: $('#viewer-close'),
  readingStats: $('#reading-stats'),
  metaTitle: $('#meta-title'),
  metaAuthor: $('#meta-author'),
  metaPublisher: $('#meta-publisher'),
  metaIdentifier: $('#meta-identifier'),
  metaDate: $('#meta-date'),
  metaDescription: $('#meta-description'),
  metaCssPreset: $('#meta-css-preset'),
  metaCover: $('#meta-cover'),
  btnMetaSave: $('#btn-meta-save'),
  tabSnippets: $('#tab-snippets'),
  bookSnippetsPane: $('#book-snippets-pane'),
  snippetInput: $('#snippet-input'),
  btnSnippetAdd: $('#btn-snippet-add'),
  snippetList: $('#snippet-list'),
  // EPUB 合并
  btnMergeEpub: $('#btn-merge-epub'),
  mergeInput: $('#merge-input'),
}

const state = {
  tabs: [],          // 多标签：每项保存一篇文档的独立状态
  currentId: null,
  currentFormat: 'txt',
  currentEncoding: 'auto', // 当前文档检测/使用的编码
  currentRaw: null,        // 导入文件的原始字节（ArrayBuffer），用于切换编码
  dirty: false,
  saveTimer: null,
  isLoading: false,
  lastBackupAt: 0,   // 上次备份时间（节流，避免频繁输入产生大量备份）
  lastBackupText: '', // 上次备份时的正文，用于判断是否有实质变化
  currentImages: null, // EPUB 内嵌图片（文件名 → dataURL）
  currentMeta: { author: '', description: '', cover: '' }, // EPUB 元数据
  wordLog: {},        // 当前文档的单篇码字统计
  pendingWords: 0,    // 尚未落盘的单篇码字增量
  cssFiles: null,     // 原书 CSS
  htmlParts: null,    // 原书章节 HTML
  originalTexts: null, // 导入时各章纯文本
  pendingImport: null, // 乱码文件的待导入数据：{ file, raw, suggestedTitle }，等待手动选编码
}

const FONT_MIN = 12
const FONT_MAX = 32
const FONT_STEP = 2
const FONT_DEFAULT = 16

const theme = createTheme()
const themeCompartment = new Compartment()
const fontSizeCompartment = new Compartment()

let view
let fontSize = loadFontSize()

function loadFontSize() {
  const v = parseInt(localStorage.getItem('wzgf-fontsize'), 10)
  return Number.isFinite(v) && v >= FONT_MIN && v <= FONT_MAX ? v : FONT_DEFAULT
}

function fontTheme(size) {
  return EditorView.theme({
    '&': { fontSize: size + 'px' },
    '.cm-scroller': { fontSize: size + 'px' },
  })
}

function updateFontSizeUI() {
  els.fontSizeValue.textContent = String(fontSize)
  els.btnFontMinus.disabled = fontSize <= FONT_MIN
  els.btnFontPlus.disabled = fontSize >= FONT_MAX
}

function changeFontSize(delta) {
  const next = Math.min(FONT_MAX, Math.max(FONT_MIN, fontSize + delta))
  if (next === fontSize) return
  fontSize = next
  localStorage.setItem('wzgf-fontsize', String(fontSize))
  view.dispatch({ effects: fontSizeCompartment.reconfigure(fontTheme(fontSize)) })
  updateFontSizeUI()
  toast(`字号 ${fontSize}`)
}

/* ---------- 正文内图片预览（V1.12）----------
   ⟦IMG:名字⟧ 在文档里仍是普通文本，只用组件画成图片；搜索/复制/导出/备份格式不变。
   只扫描可视区域，长书不卡；图片增删改时通过 imageRefresh 强制重画。 */
const imageRefresh = StateEffect.define()
let imageRev = 0

function bumpImageRev() {
  imageRev++
  if (view) view.dispatch({ effects: imageRefresh.of(null) })
}

class ImageWidget extends WidgetType {
  constructor(name, dataUrl) {
    super()
    this.name = name
    this.dataUrl = dataUrl
  }
  eq(other) { return other.name === this.name && other.dataUrl === this.dataUrl }
  toDOM() {
    const wrap = document.createElement('span')
    wrap.className = 'cm-inline-image' + (this.dataUrl ? '' : ' is-missing')
    wrap.dataset.imgName = this.name
    if (this.dataUrl) {
      const img = document.createElement('img')
      img.src = this.dataUrl
      img.alt = this.name
      img.loading = 'lazy'
      wrap.appendChild(img)
    } else {
      wrap.textContent = `缺图 ${this.name}（点击补图）`
    }
    wrap.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openImageViewer(this.name)
    })
    return wrap
  }
}

function buildImageDecorations(editorView) {
  const builder = new RangeSetBuilder()
  const imgs = state.currentImages || {}
  const re = /⟦IMG:([^⟧]+)⟧/g
  for (const range of editorView.visibleRanges) {
    const text = editorView.state.sliceDoc(range.from, range.to)
    re.lastIndex = 0
    let m
    while ((m = re.exec(text))) {
      const from = range.from + m.index
      builder.add(from, from + m[0].length,
        Decoration.replace({ widget: new ImageWidget(m[1], imgs[m[1]]) }))
    }
  }
  return builder.finish()
}

const imagePreviewPlugin = ViewPlugin.fromClass(class {
  constructor(editorView) { this.decorations = buildImageDecorations(editorView) }
  update(u) {
    if (u.docChanged || u.viewportChanged ||
        u.transactions.some((t) => t.effects.some((e) => e.is(imageRefresh)))) {
      this.decorations = buildImageDecorations(u.view)
    }
  }
}, {
  decorations: (plugin) => plugin.decorations,
})

function createTheme() {
  return EditorView.theme(
    {
      '&': {
        backgroundColor: 'var(--bg)',
        color: 'var(--fg)',
        height: '100%',
      },
      '.cm-content': { caretColor: 'var(--accent)' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)' },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: 'color-mix(in srgb, var(--accent) 25%, transparent)',
      },
      '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--fg) 4%, transparent)' },
      '.cm-gutters': {
        backgroundColor: 'var(--bg)',
        color: 'var(--fg-muted)',
        border: 'none',
      },
      '.cm-activeLineGutter': { backgroundColor: 'transparent' },
      '.cm-scroller': { overflow: 'auto' },
    },
    { dark: false }
  )
}

function initEditor() {
  view = new EditorView({
    state: EditorState.create({
      doc: '',
      extensions: [
        EditorState.phrases.of(CM_ZH_PHRASES),
        basicSetup,
        EditorView.lineWrapping, // 长行自动折行，手机上无需左右滑动
        keymap.of([indentWithTab]),
        keymap.of(searchKeymap),
        search({ top: true }),
        highlightSelectionMatches(),
        imagePreviewPlugin,
        markdown(),
        themeCompartment.of(theme),
        fontSizeCompartment.of(fontTheme(fontSize)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged || update.selectionSet) {
            updateStats()
            if (update.docChanged) {
              countWriting(update)
              markDirty()
            }
          }
        }),
      ],
    }),
    parent: els.editor,
  })
}

function getContent() {
  return view.state.doc.toString()
}

function setContent(text) {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text || '' },
  })
}

function updateStats() {
  const text = getContent()
  const chars = text.replace(/\s/g, '').length
  const lines = text.length === 0 ? 1 : text.split('\n').length
  els.statChars.textContent = `${chars} 字`
  els.statLines.textContent = `${lines} 行`
  if (els.statProgress) {
    const chapters = findStructure(text).filter((n) => n.type === 'ch')
    const head = view.state.selection.main.head
    let ci = -1
    for (let i = 0; i < chapters.length; i++) if (chapters[i].pos <= head) ci = i
    els.statProgress.textContent = chapters.length
      ? `章 ${ci + 1}/${chapters.length} · ${Math.round(((ci + 1) / chapters.length) * 100)}%`
      : '无章节'
  }
}

function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// 统计真实码字：只累计用户输入的正向新增字符（非空白），打开/恢复文档时不计
function countWriting(update) {
  if (state.isLoading || !update.docChanged) return
  // 只认用户真实输入：查找替换、备份恢复、结构写回、片段插入都不计码字
  if (!update.transactions.some((tr) => tr.isUserEvent('input'))) return
  let added = 0
  update.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    const s = inserted.toString()
    for (const ch of s) if (!/\s/.test(ch)) added++
  })
  if (added > 0) {
    goal.addWords(added)
    state.pendingWords += added
    updateGoalUI()
  }
}

function markDirty() {
  if (state.isLoading) return
  state.dirty = true
  els.saveState.textContent = '编辑中…'
  els.saveState.classList.add('dirty')
  els.statSaved.textContent = '未保存'
  clearTimeout(state.saveTimer)
  state.saveTimer = setTimeout(() => saveCurrent(true), 800)
}

async function saveCurrent(silent = false) {
  if (readOnlyBlock()) return false
  if (!state.currentId || !state.dirty) {
    if (!silent && state.currentId) toast('没有改动')
    return
  }
  const title = els.title.value.trim() || '无标题文档'
  const content = getContent()
  // 覆盖保存前，按节流策略留一份旧版本（V1.0 自动备份）
  const now = Date.now()
  if (now - state.lastBackupAt > 30000 && content !== state.lastBackupText) {
    const old = await db.getDoc(state.currentId)
    if (old && old.content !== content) {
      await db.backupDoc(old)
      state.lastBackupAt = now
      state.lastBackupText = old.content
    }
  }
  let wordLog = state.wordLog
  if (state.pendingWords > 0) {
    const k = todayKey()
    wordLog = { ...wordLog, [k]: (wordLog[k] || 0) + state.pendingWords }
  }
  await db.updateDoc(state.currentId, {
    title,
    content,
    format: state.currentFormat,
    encoding: state.currentEncoding,
    raw: state.currentRaw,
    images: state.currentImages,
    meta: state.currentMeta,
    wordLog,
    cssFiles: state.cssFiles,
    htmlParts: state.htmlParts,
    originalTexts: state.originalTexts,
  })
  state.wordLog = wordLog
  state.pendingWords = 0
  state.dirty = false
  els.saveState.textContent = '已保存'
  els.saveState.classList.remove('dirty')
  els.statSaved.textContent = '已保存'
  const tab = state.tabs.find((t) => t.id === state.currentId)
  if (tab) { tab.title = title; tab.dirty = false }
  renderTabBar()
  if (!silent) toast('已保存')
  renderDocList()
}

function tabFields() {
  return {
    title: els.title.value,
    format: state.currentFormat,
    encoding: state.currentEncoding,
    raw: state.currentRaw,
    images: state.currentImages,
    meta: state.currentMeta,
    wordLog: state.wordLog,
    pendingWords: state.pendingWords,
    cssFiles: state.cssFiles,
    htmlParts: state.htmlParts,
    originalTexts: state.originalTexts,
    dirty: state.dirty,
    saveTimer: state.saveTimer,
    lastBackupAt: state.lastBackupAt,
    lastBackupText: state.lastBackupText,
    editorState: view.state,
  }
}

function captureActiveTab() {
  const tab = state.tabs.find((t) => t.id === state.currentId)
  if (tab) Object.assign(tab, tabFields())
}

function renderTabBar() {
  if (!els.tabbar) return
  els.tabbar.innerHTML = ''
  for (const tab of state.tabs) {
    const el = document.createElement('div')
    el.className = 'editor-tab' + (tab.id === state.currentId ? ' active' : '')
    const title = document.createElement('span')
    title.className = 'editor-tab-title'
    title.textContent = tab.title || '无标题'
    const close = document.createElement('button')
    close.className = 'editor-tab-close'
    close.textContent = '✕'
    close.title = '关闭标签'
    close.dataset.id = String(tab.id)
    el.append(title, close)
    el.addEventListener('click', () => activateTab(tab.id))
    els.tabbar.appendChild(el)
  }
  const add = document.createElement('button')
  add.className = 'editor-tab-add'
  add.textContent = '＋'
  add.title = '新建标签'
  add.addEventListener('click', newDoc)
  els.tabbar.appendChild(add)
  els.tabbar.querySelectorAll('.editor-tab-close').forEach((btn) => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); closeTab(Number(btn.dataset.id)) })
  })
}

// 把某个标签的状态装回编辑器（含 CodeMirror 撤销栈与光标位置）
async function activateTab(id) {
  id = Number(id)
  if (id === state.currentId) return
  await saveCurrent(true)
  captureActiveTab()
  const tab = state.tabs.find((t) => t.id === id)
  if (!tab) return
  state.currentId = tab.id
  state.currentFormat = tab.format || 'txt'
  state.currentEncoding = tab.encoding || 'auto'
  state.currentRaw = tab.raw || null
  state.currentImages = tab.images || null
  state.currentMeta = tab.meta || { author: '', description: '', cover: '' }
  state.wordLog = tab.wordLog || {}
  state.pendingWords = tab.pendingWords || 0
  state.cssFiles = tab.cssFiles || null
  state.htmlParts = tab.htmlParts || null
  state.originalTexts = tab.originalTexts || null
  state.lastBackupAt = tab.lastBackupAt || Date.now()
  state.lastBackupText = tab.lastBackupText || tab.editorState?.doc.toString() || ''
  state.isLoading = true
  view.setState(tab.editorState)
  state.isLoading = false
  state.dirty = !!tab.dirty
  els.title.value = tab.title || ''
  els.statFormat.textContent = formatLabel(state.currentFormat)
  updateEncodingButton()
  updateTocButton()
  els.saveState.textContent = state.dirty ? '编辑中…' : '已保存'
  els.saveState.classList.toggle('dirty', state.dirty)
  els.statSaved.textContent = state.dirty ? '未保存' : '已保存'
  updateStats()
  updateGoalUI()
  renderTabBar()
  renderDocList()
}

async function closeTab(id) {
  id = Number(id)
  const idx = state.tabs.findIndex((t) => t.id === id)
  if (idx < 0) return
  if (id === state.currentId) {
    await saveCurrent(true)
    captureActiveTab()
    state.tabs.splice(idx, 1)
    if (state.tabs.length) {
      await activateTab(state.tabs[Math.max(0, idx - 1)].id)
    } else {
      const docs = await db.listDocs()
      if (docs.length) await openDoc(docs[0].id, { newTab: true })
      else await newDoc()
    }
  } else {
    state.tabs.splice(idx, 1)
    renderTabBar()
  }
}

function loadTabState(doc) {
  state.currentId = doc.id
  state.currentFormat = doc.format || 'txt'
  state.currentEncoding = doc.encoding || 'auto'
  state.currentRaw = doc.raw || null
  state.currentImages = doc.images || null
  state.currentMeta = doc.meta || { author: '', description: '', cover: '' }
  state.wordLog = doc.wordLog || {}
  state.pendingWords = 0
  state.cssFiles = doc.cssFiles || null
  state.htmlParts = doc.htmlParts || null
  state.originalTexts = doc.originalTexts || null
  state.lastBackupText = doc.content || ''
  state.lastBackupAt = Date.now()
  els.title.value = doc.title || ''
  setContent(doc.content || '')
}

// opts.newTab=true 时另开标签；否则若已打开则激活原标签
async function openDoc(id, opts = {}) {
  id = Number(id)
  if (!opts.newTab) {
    const existing = state.tabs.find((t) => t.id === id)
    if (existing) { await activateTab(id); return }
  }
  await saveCurrent(true)
  captureActiveTab()
  if (state.tabs.length >= 8 && state.tabs[0].id !== state.currentId) state.tabs.shift()
  const doc = await db.getDoc(id)
  if (!doc) return
  state.isLoading = true
  loadTabState(doc)
  state.tabs.push({ id: doc.id, ...tabFields() })
  els.statFormat.textContent = formatLabel(state.currentFormat)
  updateEncodingButton()
  updateTocButton()
  state.isLoading = false
  state.dirty = false
  els.saveState.textContent = '已保存'
  els.saveState.classList.remove('dirty')
  els.statSaved.textContent = '已保存'
  updateStats()
  updateGoalUI()
  renderTabBar()
  renderDocList()
  closeDrawer()
}

async function newDoc() {
  await saveCurrent(true)
  const doc = await db.createDoc({ title: '无标题文档', content: '', format: 'txt' })
  await openDoc(doc.id, { newTab: true })
  renderDocList()
  toast('已新建文档')
}

function chapterCount(content) {
  return (String(content || '').match(/⟦CH:/g) || []).length
}

async function renderDocList() {
  let docs = await db.listDocs()
  // 搜索只匹配书名（不搜正文，避免大书库卡顿）；排序按最近修改/书名/章节数
  const query = (els.docSearch && els.docSearch.value || '').trim().toLowerCase()
  if (query) docs = docs.filter((d) => (d.title || '').toLowerCase().includes(query))
  const sort = els.docSort && els.docSort.value || 'updated'
  if (sort === 'title') docs.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'zh-CN'))
  else if (sort === 'chapters') docs.sort((a, b) => chapterCount(b.content) - chapterCount(a.content))
  else docs.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  if (docs.length === 0) {
    els.docList.innerHTML = query
      ? '<div class="empty-hint">没有匹配的书名</div>'
      : '<div class="empty-hint">还没有文档，点「＋」新建</div>'
    return
  }
  els.docList.innerHTML = ''
  for (const doc of docs) {
    const item = document.createElement('div')
    item.className = 'doc-item' + (doc.id === state.currentId ? ' active' : '')
    const preview = (doc.content || '').replace(/\s+/g, ' ').slice(0, 30) || '空白文档'
    const time = new Date(doc.updatedAt).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    item.innerHTML = `
      <div class="doc-item-main">
        <div class="doc-item-title">${escapeHtml(doc.title || '无标题文档')}</div>
        <div class="doc-item-meta">${formatLabel(doc.format)} · ${escapeHtml(preview)} · ${time}</div>
      </div>
      <button class="doc-item-del" data-id="${doc.id}" title="删除">🗑</button>
    `
    item.addEventListener('click', (e) => {
      if (e.target.closest('.doc-item-del')) return
      openDoc(doc.id)
    })
    els.docList.appendChild(item)
  }
  els.docList.querySelectorAll('.doc-item-del').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      const id = Number(btn.dataset.id)
      if (!confirm('删除这篇文档？可在「回收站」找回（保留 30 天）。')) return
      await db.moveToTrash(id)
      const ti = state.tabs.findIndex((t) => t.id === id)
      if (ti >= 0) state.tabs.splice(ti, 1)
      if (state.currentId === id) {
        if (state.tabs.length) await activateTab(state.tabs[Math.max(0, ti - 1)].id)
        else {
          const rest = await db.listDocs()
          if (rest.length) await openDoc(rest[0].id, { newTab: true })
          else await newDoc()
        }
      } else renderTabBar()
      renderDocList()
      toast('已移入回收站')
    })
  })
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

// 真正把解析结果写入文档库（乱码检测通过后调用）
async function commitImport(parsed) {
  if (readOnlyBlock()) return
  // 网文广告：导入时先问，只删广告整行；取消则原样入库
  const ads = detectAds(parsed.content)
  if (ads.count && confirm(`检测到 ${ads.count} 处网文广告：\n${ads.samples.join('\n')}\n\n是否立即清理？`)) {
    parsed = { ...parsed, content: cleanAds(parsed.content) }
  }
  await saveCurrent(true)
  const doc = await db.createDoc({
    title: parsed.suggestedTitle || '导入的文档',
    content: parsed.content,
    format: parsed.format,
    encoding: parsed.encoding || 'auto',
    raw: parsed.raw || null,
    images: parsed.images || null,
    meta: parsed.meta || null,
    cssFiles: parsed.cssFiles || null,
    htmlParts: parsed.htmlParts || null,
    originalTexts: parsed.originalTexts || null,
  })
  await openDoc(doc.id, { newTab: true })
  renderDocList()
  const encName = parsed.encoding ? encodingLabel(parsed.encoding) : ''
  const extra = parsed.format === 'epub'
    ? ` · ${parsed.chapters || 1} 章${parsed.images && Object.keys(parsed.images).length ? ' · 含图片' : ''}`
    : ''
  const missing = new Set(parsed.missingImages || [])
  if (parsed.format === 'epub') {
    const tokens = Array.from(String(parsed.content || '').matchAll(/⟦IMG:([^⟧]+)⟧/g)).map((m) => m[1])
    for (const name of tokens) if (!parsed.images || !parsed.images[name]) missing.add(name)
  }
  const missingText = missing.size
    ? ` · 图片缺失 ${missing.size} 张（${[...missing].slice(0, 2).join('、')}${missing.size > 2 ? '…' : ''}）`
    : ''
  toast(`已导入 ${formatLabel(parsed.format)}${encName ? ' · ' + encName : ''}${extra}${missingText}`)
}

/* ── 从 NAS 授权目录导入：服务端列目录 + 读文件，前端复用 handleFile ── */
const NAS_PREFIX = location.pathname.startsWith('/app/wenzigongfang') ? '/app/wenzigongfang' : ''

async function nasApi(path, body = {}) {
  const res = await fetch(NAS_PREFIX + '/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return res.json()
}

let nasReady = false

function openMenu() {
  if (!els.menu) return
  els.menu.classList.add('open')
  els.menu.setAttribute('aria-hidden', 'false')
  els.menuMask.classList.add('show')
}

function closeMenu() {
  if (!els.menu) return
  els.menu.classList.remove('open')
  els.menu.setAttribute('aria-hidden', 'true')
  els.menuMask.classList.remove('show')
}

function openSourceDialog() {
  if (!nasReady) { els.fileInput.click(); return }
  els.sourceDialog.classList.add('open')
  els.sourceDialog.setAttribute('aria-hidden', 'false')
  els.sourceMask.classList.add('show')
}

function closeSourceDialog() {
  els.sourceDialog.classList.remove('open')
  els.sourceDialog.setAttribute('aria-hidden', 'true')
  els.sourceMask.classList.remove('show')
}

const REPO_URLS = {
  github: 'https://github.com/zlb0907/epub-editor',
  gitee: 'https://gitee.com/zlbku/epub-editor',
}

function openRepoDialog() {
  if (!els.repoDialog) return
  els.repoDialog.classList.add('open')
  els.repoMask.classList.add('show')
}

function closeRepoDialog() {
  if (!els.repoDialog) return
  els.repoDialog.classList.remove('open')
  els.repoMask.classList.remove('show')
}

function openRepoLink(key) {
  const url = REPO_URLS[key]
  if (!url) return
  if (!window.open(url, '_blank', 'noopener')) toast('弹出窗口被拦截，请允许后重试')
}

/* ── 通用 WebDAV：任意标准 WebDAV 服务，列目录 + 多选导入 ── */
let wdCfg = loadWebDavConfig()
let wdDir = ''
let wdChosen = new Map()  // path -> entry，重绘后仍能按 path 命中勾选态

function wdFillForm() {
  if (!els.wdUrl) return
  els.wdUrl.value = wdCfg.url || ''
  els.wdUser.value = wdCfg.user || ''
  els.wdPass.value = wdCfg.pass || ''
}

function closeWebDavSheet() {
  if (!els.wdSheet) return
  els.wdSheet.classList.remove('open')
  els.wdSheet.setAttribute('aria-hidden', 'true')
  els.wdMask.classList.remove('show')
}

function wdPaintCount() {
  if (!els.wdOk) return
  els.wdOk.textContent = `导入所选 (${wdChosen.size})`
  els.wdOk.disabled = !wdChosen.size
}

function wdGoUp() {
  const root = wdCfg.url.replace(/\/$/, '')
  const u = wdDir.replace(/\/$/, '')
  wdDir = (u === root) ? '' : (u.slice(0, u.lastIndexOf('/')) || '')
  wdChosen.clear()
  wdPaint()
}

async function wdPaint() {
  if (!wdCfg.url) { toast('请先填写 WebDAV 地址'); return }
  els.wdDir.textContent = wdDir || wdCfg.url
  els.wdPage.textContent = '读取中…'
  els.wdList.innerHTML = ''
  let r
  try { r = await davList(wdCfg, wdDir) }
  catch (e) { els.wdPage.textContent = '连接失败：' + e.message; return }
  wdDir = r.dir
  els.wdDir.textContent = wdDir
  els.wdPage.textContent = `${r.entries.length} 项 · 已选 ${wdChosen.size}`
  if (wdDir.replace(/\/$/, '') !== wdCfg.url.replace(/\/$/, '')) {
    const up = document.createElement('div')
    up.className = 'nas-row nas-up'
    up.textContent = '↑ 上一级'
    up.onclick = wdGoUp
    els.wdList.appendChild(up)
  }
  for (const e of r.entries) {
    const row = document.createElement('div')
    row.className = 'nas-row'
    if (e.type === 'dir') {
      row.textContent = '📁 ' + e.name
      row.onclick = () => { wdDir = e.path; wdChosen.clear(); wdPaint() }
    } else {
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = wdChosen.has(e.path)
      cb.onchange = () => { cb.checked ? wdChosen.set(e.path, e) : wdChosen.delete(e.path); wdPaintCount() }
      const label = document.createElement('label')
      label.append(cb, document.createTextNode('📄 ' + e.name))
      row.appendChild(label)
    }
    els.wdList.appendChild(row)
  }
  wdPaintCount()
}

function openWebDavImport() {
  if (!els.wdSheet) return
  wdCfg = loadWebDavConfig()
  wdDir = ''
  wdChosen.clear()
  wdFillForm()
  els.wdSheet.classList.add('open')
  els.wdSheet.setAttribute('aria-hidden', 'false')
  els.wdMask.classList.add('show')
  if (wdCfg.url) wdPaint()
}

function closeNasSheet() {
  els.nasSheet.classList.remove('open')
  els.nasMask.classList.remove('show')
}

async function openNasImport() {
  let cfg
  try { cfg = await nasApi('nas-config') } catch { toast('NAS 接口不可用'); return }
  if (!cfg.enabled) { toast('未授权 NAS 目录，请在应用设置 → 访问权限里授权'); return }
  let dir = cfg.roots[0]
  let page = 1
  const chosen = new Set()

  function paintCount() {
    els.nasOk.textContent = `导入所选 (${chosen.size})`
    els.nasOk.disabled = !chosen.size
  }

  async function paint() {
    let r
    try { r = await nasApi('nas-list', { dir, page }) } catch (e) { toast('列目录失败：' + e.message); return }
    els.nasDir.textContent = r.dir
    els.nasPage.textContent = `第 ${r.page} 页 · 共 ${r.total} 项 · 已选 ${chosen.size}`
    els.nasPrev.disabled = page <= 1
    els.nasNext.disabled = !r.hasMore
    els.nasList.innerHTML = ''
    if (r.parent && r.parent !== r.dir) {
      const up = document.createElement('div')
      up.className = 'nas-row nas-up'
      up.textContent = '↑ 上一级'
      up.onclick = () => { dir = r.parent; page = 1; paint() }
      els.nasList.appendChild(up)
    }
    for (const e of r.entries) {
      const row = document.createElement('div')
      row.className = 'nas-row'
      if (e.type === 'dir') {
        row.textContent = '📁 ' + e.name
        row.onclick = () => { dir = e.path; page = 1; paint() }
      } else {
        const cb = document.createElement('input')
        cb.type = 'checkbox'
        cb.checked = chosen.has(e.path)
        cb.onchange = () => { cb.checked ? chosen.add(e.path) : chosen.delete(e.path); paintCount() }
        const label = document.createElement('label')
        label.append(cb, document.createTextNode('📄 ' + e.name))
        row.appendChild(label)
      }
      els.nasList.appendChild(row)
    }
    paintCount()
  }

  els.nasPrev.onclick = () => { if (page > 1) { page--; paint() } }
  els.nasNext.onclick = () => { page++; paint() }
  els.nasOk.onclick = async () => {
    if (!chosen.size) return
    els.nasOk.disabled = true
    els.nasOk.textContent = '导入中…'
    let ok = 0, fail = 0
    for (const path of chosen) {
      try {
        const res = await fetch(NAS_PREFIX + '/api/nas-file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path }),
        })
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const buf = await res.arrayBuffer()
        const name = decodeURIComponent(res.headers.get('X-File-Name') || path.split(/[\/]/).pop())
        await handleFile(new File([buf], name))
        ok++
      } catch (e) { console.error(e); fail++ }
    }
    closeNasSheet()
    toast(fail ? `已导入 ${ok} 个，${fail} 个失败` : `已导入 ${ok} 个文件`)
  }
  await paint()
  els.nasSheet.classList.add('open')
  els.nasMask.classList.add('show')
}

async function handleFiles(fileList) {
  const files = Array.from(fileList || []).filter(Boolean)
  if (!files.length) return
  // 多文件：全部为 TXT/MD 时合并成一本多卷；混合 EPUB 时逐个导入，避免结构错乱
  const allText = files.every((f) => /\.(txt|md|markdown)$/i.test(f.name))
  if (files.length > 1 && allText) {
    await importMergedTexts(files)
    els.fileInput.value = ''
    return
  }
  for (const file of files) await handleFile(file)
  els.fileInput.value = ''
}

async function handleFile(file) {
  if (!file) return
  toast('正在读取…')
  try {
    const parsed = await parseFile(file)
    // EPUB 走结构解析，可靠；纯文本类做解码质量评估，乱码一律不写入文档
    if (parsed.format !== 'epub' && parsed.raw) {
      const q = assessTextQuality(parsed.content)
      if (q.garbled) {
        // 暂存原始字节，打开编码面板让用户手动指定编码重试，绝不落库成乱码文档
        state.pendingImport = {
          raw: parsed.raw,
          format: parsed.format,
          suggestedTitle: parsed.suggestedTitle && typeof parsed.suggestedTitle === 'string'
            ? parsed.suggestedTitle : '导入的文档',
        }
        openEncodingSheet(true)
        toast(`未导入：${q.reason}，请手动选择编码`)
        return
      }
    }
    await commitImport(parsed)
  } catch (err) {
    console.error(err)
    toast('导入失败：文件格式无法识别')
  }
}

// 多本 TXT/MD 合并成一本多卷：每本一卷、卷名为文件名；逐本做乱码拦截
async function importMergedTexts(files) {
  toast(`正在合并 ${files.length} 本文本…`)
  const entries = []
  const rejected = []
  try {
    for (const file of files) {
      const parsed = await parseFile(file)
      if (parsed.format !== 'epub' && parsed.raw) {
        const q = assessTextQuality(parsed.content)
        if (q.garbled) { rejected.push(file.name); continue }
      }
      entries.push({ name: parsed.suggestedTitle || file.name, content: parsed.content })
    }
    if (!entries.length) {
      toast(rejected.length ? `全部 ${rejected.length} 本疑似乱码，请用单文件导入手动选编码` : '没有可导入的正文')
      return
    }
    const merged = mergeTextsToVolumes(entries)
    const ads = detectAds(merged.content)
    if (ads.count && confirm(`检测到 ${ads.count} 处网文广告：\n${ads.samples.join('\n')}\n\n是否立即清理？`)) {
      merged.content = cleanAds(merged.content)
    }
    await saveCurrent(true)
    const title = `合集（${entries.length} 册）`
    const doc = await db.createDoc({
      title,
      content: merged.content,
      format: 'txt',
      encoding: 'auto',
      raw: null,
      meta: { titleOverride: title },
    })
    await openDoc(doc.id)
    renderDocList()
    updateTocButton()
    updateStats()
    const skip = rejected.length ? ` · ${rejected.length} 本乱码已跳过` : ''
    toast(`已合并 ${entries.length} 本为一本 ${merged.volumes} 卷 ${merged.chapters} 章${skip}`)
  } catch (err) {
    console.error(err)
    toast('合并失败：' + (err.message || '文件读取错误'))
  }
}

// 导出统一出口：任何格式的文档，点「导出」都生成 EPUB
// 导出前预览：先用真实 CSS 渲染，确认后再生成 EPUB
let pendingExport = null // { title, content, cleanedCount }

function openPreview() {
  if (!els.previewSheet) { performExport(); return }
  const data = pendingExport
  if (!data) return
  if (document.body.classList.contains('fullscreen')) exitFullscreen()
  if (els.previewTitle) els.previewTitle.textContent = data.title
  const html = buildPreviewHtml(data.title, data.content, state.currentImages || {}, state.currentMeta || {}, {})
  if (els.previewFrame) els.previewFrame.srcdoc = html
  // 章节跳转下拉
  if (els.previewJump) {
    const chapters = findStructure(data.content).filter((n) => n.type === 'ch')
    els.previewJump.innerHTML = chapters.length
      ? chapters.map((c, i) => `<option value="${i}">${escapeHtml(c.title || '正文')}</option>`).join('')
      : '<option value="">（无章节标记）</option>'
  }
  els.previewSheet.classList.add('open')
  els.previewMask.classList.add('show')
  els.previewSheet.setAttribute('aria-hidden', 'false')
}

function closePreview() {
  if (!els.previewSheet) return
  els.previewSheet.classList.remove('open')
  els.previewMask.classList.remove('show')
  els.previewSheet.setAttribute('aria-hidden', 'true')
}

async function performExport() {
  const data = pendingExport
  if (!data) return
  closePreview()
  toast(data.cleanedCount ? `正在生成 EPUB…（已清理 ${data.cleanedCount} 处广告/空行/缩进）` : '正在生成 EPUB…')
  let built
  try {
    built = await buildEpubExport(data.title, data.content, state.currentImages || {}, state.currentMeta || {}, {
      cssFiles: state.cssFiles || {},
      htmlParts: state.htmlParts || [],
      originalTexts: state.originalTexts || [],
    })
  } catch (err) {
    console.error(err)
    toast('EPUB 生成失败，请重试')
    return
  }
  pendingExport = null
  await persistBookIdentifier(built.identifier)
  await outputFile(built, '导出')
}

// 首次导出生成的 identifier 写回书库并持久化：同一本书以后重复导出复用同一个 ID，
// 阅读器不会把改稿后的新文件当成另一本书。用户填的 ISBN 同样原样保留。
async function persistBookIdentifier(identifier) {
  if (!identifier || !state.currentId) return
  const meta = { ...(state.currentMeta || {}) }
  if (meta.identifier === identifier) return
  meta.identifier = identifier
  state.currentMeta = meta
  if (els.metaIdentifier) els.metaIdentifier.value = identifier
  state.dirty = true
  await saveCurrent(true)
}

async function doExport() {
  if (readOnlyBlock()) return
  const title = (state.currentMeta && state.currentMeta.titleOverride) || els.title.value.trim() || '无标题文档'
  // 清洗只作用于导出副本，不改动书库正文；统计供用户核对
  const cleaned = cleanText(getContent())
  const cleanedCount = Object.values(cleaned.stats || {}).reduce((a, b) => a + (b || 0), 0)
  await saveCurrent(true)
  pendingExport = { title, content: cleaned.text, cleanedCount }
  try {
    if (localStorage.getItem('wzgf-skip-preview') === '1') await performExport()
    else openPreview()
  } catch { /* localStorage 不可用时走预览 */ openPreview() }
}

// 另存为：按打开时的格式输出，TXT 只出 TXT、MD 只出 MD、EPUB 只出 EPUB
async function doSaveAs() {
  if (readOnlyBlock()) return
  const title = (state.currentMeta && state.currentMeta.titleOverride) || els.title.value.trim() || '无标题文档'
  const content = getContent()
  await saveCurrent(true)
  const fmt = state.currentFormat
  let built
  if (fmt === 'epub') {
    toast('正在生成 EPUB…')
    try {
      built = await buildEpubExport(title, content, state.currentImages || {}, state.currentMeta || {}, {
        cssFiles: state.cssFiles || {},
        htmlParts: state.htmlParts || [],
        originalTexts: state.originalTexts || [],
      })
    } catch (err) {
      console.error(err)
      toast('EPUB 生成失败，请重试')
      return
    }
  } else {
    built = buildTextExport(title, content, fmt === 'md' ? 'md' : 'txt')
  }
  if (built.identifier) await persistBookIdentifier(built.identifier)
  await outputFile(built, '另存为')
}

async function outputFile(built, action) {
  try {
    const result = await exportFile(built.blob, built.filename)
    if (result.cancelled) {
      toast(`已取消${action}「${result.filename}」`)
      return
    }
    // 导出后自检：结构问题不让用户等到阅读器里才发现
    let checkBadge = ''
    if (built.check) {
      if (built.check.ok) checkBadge = ' · 结构自检通过'
      else {
        console.warn('EPUB 结构自检未通过：', built.check.issues)
        checkBadge = ` · ⚠ 自检发现 ${built.check.issues.length} 项：${built.check.issues[0]}`
      }
    }
    if (result.mode === 'share') {
      toast(`已${action}「${result.filename}」${checkBadge} · 选「保存到文件」存到手机`)
    } else {
      toast(`已${action}「${result.filename}」${checkBadge}`)
    }
  } catch (err) {
    console.error(err)
    toast(`${action}失败，请重试`)
  }
}

function updateEncodingButton() {
  if (!els.btnEncoding) return
  if (state.currentFormat === 'epub' || !state.currentRaw) {
    els.btnEncoding.disabled = true
    els.btnEncoding.textContent = state.currentFormat === 'epub' ? 'EPUB' : '自动'
    return
  }
  els.btnEncoding.disabled = false
  els.btnEncoding.textContent =
    state.currentEncoding === 'auto'
      ? '自动'
      : encodingLabel(state.currentEncoding).split('（')[0]
}

function renderEncodingList() {
  els.encodingList.innerHTML = ''
  // 待导入模式下，提示语改为“选编码重试打开”
  const hint = els.encodingSheet.querySelector('.encoding-hint')
  if (hint) {
    hint.textContent = state.pendingImport
      ? '自动识别为乱码，未导入文档。请选择正确的编码重试打开；若是二进制文件，直接关闭即可放弃。'
      : '打开后若是乱码，可手动切换编码重试。'
  }
  for (const opt of ENCODINGS) {
    const item = document.createElement('div')
    const active = state.pendingImport
      ? false
      : opt.value === state.currentEncoding
    item.className = 'encoding-item' + (active ? ' active' : '')
    item.innerHTML = `<span>${opt.label}</span>${active ? '<span class="enc-check">✓</span>' : ''}`
    item.addEventListener('click', () => applyEncoding(opt.value))
    els.encodingList.appendChild(item)
  }
}

function openEncodingSheet(forImport = false) {
  if (!forImport && (state.currentFormat === 'epub' || !state.currentRaw)) {
    toast('该文件不支持切换编码（新建文档或 EPUB）')
    return
  }
  renderEncodingList()
  els.encodingSheet.classList.add('open')
  els.encodingMask.classList.add('show')
  els.encodingSheet.setAttribute('aria-hidden', 'false')
}

function closeEncodingSheet() {
  els.encodingSheet.classList.remove('open')
  els.encodingMask.classList.remove('show')
  els.encodingSheet.setAttribute('aria-hidden', 'true')
  // 放弃待导入：关闭即丢弃，绝不落库
  state.pendingImport = null
}

async function applyEncoding(encoding) {
  // 待导入：用选中编码重新解码 → 重新评估质量 → 通过才导入
  if (state.pendingImport) {
    const pending = state.pendingImport
    try {
      const { content, encoding: used } = decodeWithEncoding(pending.raw, encoding)
      const q = assessTextQuality(content)
      if (q.garbled) {
        toast(`该编码仍是乱码（${q.reason}），请换一个`)
        return
      }
      const parsed = {
        format: pending.format,
        content,
        encoding: used,
        raw: pending.raw,
        suggestedTitle: pending.suggestedTitle,
      }
      state.pendingImport = null
      closeEncodingSheet()
      await commitImport(parsed)
      toast(`已按 ${encodingLabel(used)} 导入`)
    } catch (err) {
      console.error(err)
      toast('该编码解码失败，请换一个')
    }
    return
  }

  if (!state.currentRaw || !state.currentId) {
    toast('没有可重新解码的原始文件')
    closeEncodingSheet()
    return
  }
  if (encoding === state.currentEncoding) {
    closeEncodingSheet()
    return
  }
  try {
    const { content, encoding: used } = decodeWithEncoding(state.currentRaw, encoding)
    state.isLoading = true
    setContent(content)
    state.currentEncoding = encoding
    state.isLoading = false
    state.dirty = true
    await saveCurrent(true)
    updateEncodingButton()
    updateStats()
    closeEncodingSheet()
    toast(`已按 ${encodingLabel(used)} 重新解码`)
  } catch (err) {
    state.isLoading = false
    console.error(err)
    toast('切换到该编码失败')
  }
}

/* ---------- 备份与恢复 ---------- */

function fmtBackupTime(ts) {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}

function lineDiff(oldText, newText) {
  const A = String(oldText || '').split('\n')
  const B = String(newText || '').split('\n')
  let pre = 0
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++
  let suf = 0
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++
  const a = A.slice(pre, A.length - suf)
  const b = B.slice(pre, B.length - suf)
  if (!a.length && !b.length) return [{ type: 'ctx', text: '（无变化）' }]
  if (a.length * b.length > 640000) {
    return [
      { type: 'ctx', text: `前 ${pre} 行相同，后 ${suf} 行相同` },
      { type: 'del', text: `备份中段 ${a.length} 行` },
      { type: 'add', text: `当前中段 ${b.length} 行（内容过长，未逐行对比）` },
    ]
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out = []
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ type: 'ctx', text: a[i] }); i++; j++; continue
    }
    const down = i < a.length ? dp[i + 1][j] : -1
    const right = j < b.length ? dp[i][j + 1] : -1
    if (right >= down) { out.push({ type: 'add', text: b[j] }); j++ }
    else { out.push({ type: 'del', text: a[i] }); i++ }
  }
  return out
}

async function openDiffSheet(id) {
  const backup = await db.getBackup(Number(id))
  const cur = await db.getDoc(state.currentId)
  if (!backup || !cur) { toast('未找到该备份'); return }
  const rows = lineDiff(backup.content, cur.content)
  const adds = rows.filter((r) => r.type === 'add').length
  const dels = rows.filter((r) => r.type === 'del').length
  els.diffSummary.textContent = `备份 ${fmtBackupTime(backup.createdAt)} → 当前正文 · +${adds} 行 / −${dels} 行`
  els.diffView.innerHTML = rows.map((r) => `<div class="diff-line ${r.type}">${r.type === 'add' ? '+' : r.type === 'del' ? '−' : ' '} ${escapeHtml(r.text || '')}</div>`).join('')
  els.diffSheet.classList.add('open')
  els.diffMask.classList.add('show')
  els.diffSheet.setAttribute('aria-hidden', 'false')
}

function closeDiffSheet() {
  els.diffSheet.classList.remove('open')
  els.diffMask.classList.remove('show')
  els.diffSheet.setAttribute('aria-hidden', 'true')
}

async function renderBackupList() {
  els.backupList.innerHTML = ''
  if (!state.currentId) {
    els.backupList.innerHTML = '<div class="empty-hint">请先打开一篇文档</div>'
    return
  }
  const backups = await db.listBackups(state.currentId)
  if (backups.length === 0) {
    els.backupList.innerHTML = '<div class="empty-hint">暂无备份。编辑内容后会自动保存旧版本。</div>'
    return
  }
  for (const b of backups) {
    const item = document.createElement('div')
    item.className = 'backup-item'
    const preview = (b.content || '').replace(/\s+/g, ' ').slice(0, 40) || '空白内容'
    item.innerHTML = `
      <div class="backup-item-main">
        <div class="backup-item-time">${fmtBackupTime(b.createdAt)}</div>
        <div class="backup-item-preview">${escapeHtml(preview)}</div>
      </div>
      <div class="backup-item-ops">
        <button class="backup-item-diff" data-id="${b.id}">对比</button>
        <button class="backup-item-restore" data-id="${b.id}">恢复</button>
      </div>
    `
    els.backupList.appendChild(item)
  }
  els.backupList.querySelectorAll('.backup-item-diff').forEach((btn) => {
    btn.addEventListener('click', () => openDiffSheet(btn.dataset.id))
  })
  els.backupList.querySelectorAll('.backup-item-restore').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id)
      const backup = await db.getBackup(id)
      if (!backup) return
      if (!confirm('确定用这份备份覆盖当前内容？覆盖前会先保存当前版本。')) return
      // 覆盖前先把当前内容留一份备份
      const cur = await db.getDoc(state.currentId)
      if (cur && cur.content !== backup.content) await db.backupDoc(cur)
      state.isLoading = true
      els.title.value = backup.title || ''
      setContent(backup.content || '')
      state.currentFormat = backup.format || state.currentFormat
      state.currentEncoding = backup.encoding || 'auto'
      state.currentRaw = backup.raw || null
      state.currentImages = backup.images || null
      state.cssFiles = backup.cssFiles || null
      state.htmlParts = backup.htmlParts || null
      state.originalTexts = backup.originalTexts || null
      els.statFormat.textContent = formatLabel(state.currentFormat)
      updateEncodingButton()
      updateTocButton()
      state.isLoading = false
      state.dirty = true
      await saveCurrent(true)
      state.lastBackupText = backup.content || ''
      state.lastBackupAt = Date.now()
      updateStats()
      closeBackupSheet()
      toast('已恢复该备份')
    })
  })
}

function openBackupSheet() {
  closeDrawer()
  renderBackupList()
  els.backupSheet.classList.add('open')
  els.backupMask.classList.add('show')
  els.backupSheet.setAttribute('aria-hidden', 'false')
}

function closeBackupSheet() {
  els.backupSheet.classList.remove('open')
  els.backupMask.classList.remove('show')
  els.backupSheet.setAttribute('aria-hidden', 'true')
}

/* ---------- EPUB 合并 ---------- */

async function handleMergeEpub(files) {
  if (readOnlyBlock()) return
  const list = Array.from(files || []).filter((f) => /\.epub$/i.test(f.name))
  if (list.length < 2) {
    toast('请至少选择两本 EPUB 文件')
    els.mergeInput.value = ''
    return
  }
  toast(`正在合并 ${list.length} 本 EPUB…`)
  try {
    const entries = []
    for (const file of list) {
      const parsed = await parseFile(file)
      entries.push({ name: file.name, parsed })
    }
    const merged = await mergeEpubs(entries)
    if (!merged.content.trim()) {
      toast('这些 EPUB 没有可提取的正文')
      els.mergeInput.value = ''
      return
    }
    await saveCurrent(true)
    const doc = await db.createDoc({
      title: `合并本（${list.length} 册）`,
      content: merged.content,
      format: 'epub',
      encoding: 'auto',
      raw: null,
      images: merged.images,
    })
    await openDoc(doc.id)
    renderDocList()
    updateTocButton()
    toast(`已合并 ${list.length} 本 · ${merged.chapters} 章 · ${Object.keys(merged.images).length} 张图`)
  } catch (err) {
    console.error(err)
    toast('合并失败：' + (err.message || '文件格式错误'))
  }
  els.mergeInput.value = ''
}

/* ---------- 备份 Tabs ---------- */

function switchBackupTab(tab) {
  const library = tab === 'library'
  els.tabVersion.classList.toggle('active', !library)
  els.tabLibrary.classList.toggle('active', library)
  els.backupVersionPane.hidden = library
  els.backupLibraryPane.hidden = !library
  if (library) renderBackupStat()
}

function fmtBytes(n) {
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
  return (n / 1024 / 1024).toFixed(2) + ' MB'
}

async function renderBackupStat() {
  if (!els.backupStat) return
  const snap = await db.exportAll()
  const size = new Blob([JSON.stringify(snap)]).size
  const imgs = snap.docs.reduce((n, d) => n + (d.images ? Object.keys(d.images).length : 0), 0)
  els.backupStat.innerHTML = `
    <div class="backup-stat-row"><span>文档</span><b>${snap.docs.length} 篇</b></div>
    <div class="backup-stat-row"><span>版本快照</span><b>${snap.backups.length} 份</b></div>
    <div class="backup-stat-row"><span>内嵌图片</span><b>${imgs} 张</b></div>
    <div class="backup-stat-row"><span>回收站</span><b>${snap.trash.length} 篇</b></div>
    <div class="backup-stat-row"><span>备份大小</span><b>${fmtBytes(size)}</b></div>
  `
}

async function doBackupExport() {
  toast('正在打包…')
  try {
    const snap = await db.exportAll()
    const blob = new Blob([JSON.stringify(snap)], { type: 'application/json' })
    const d = new Date()
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
    const filename = `EPUB编辑器备份-${stamp}.json`
    const result = await exportFile(blob, filename)
    if (!result.cancelled) toast(`已备份 ${snap.docs.length} 篇文档 · ${fmtBytes(blob.size)}`)
  } catch (err) {
    console.error(err)
    toast('备份失败，请重试')
  }
}

async function doBackupImport(file) {
  if (readOnlyBlock()) return
  if (!file) return
  // 外部备份可能极大，先挡一道，避免 JSON.parse 卡死页面 / 撑爆 IndexedDB
  if (file.size > 200 * 1024 * 1024) {
    toast('备份文件超过 200 MB，已拒绝导入')
    els.restoreInput.value = ''
    return
  }
  let data
  try {
    const text = await file.text()
    data = JSON.parse(text)
  } catch {
    toast('备份文件损坏或不是 JSON')
    return
  }
  if (!data || !Array.isArray(data.docs)) {
    toast('不是有效的 EPUB 编辑器备份文件')
    return
  }
  const n = data.docs.length
  const replace = confirm(
    `备份含 ${n} 篇文档。\n\n【确定】覆盖恢复：清空当前全部数据后还原（适合换机/清数据后）\n【取消】合并导入：保留当前文档，追加备份里的文档`
  )
  await saveCurrent(true)
  try {
    const r = await db.importAll(data, replace ? 'replace' : 'merge')
    toast(`已恢复 ${r.docs} 篇 · 版本 ${r.backups} 份`)
    // 重新应用设置并重载编辑器
    applyStoredSettings()
    state.tabs = []
    const docs = await db.listDocs()
    if (docs.length) await openDoc(docs[0].id, { newTab: true })
    else await newDoc()
    renderDocList()
    renderBackupStat()
    updateGoalUI()
    updateTocButton()
  } catch (err) {
    console.error(err)
    toast('恢复失败：' + (err.message || '未知错误'))
  }
  els.restoreInput.value = ''
}

function applyStoredSettings() {
  try {
    const themeVal = localStorage.getItem('wzgf-theme')
    if (themeVal === 'dark' || themeVal === 'light') {
      document.documentElement.setAttribute('data-theme', themeVal)
      if (els.btnTheme) els.btnTheme.textContent = themeVal === 'dark' ? '☀️' : '🌙'
    }
    const fs = parseInt(localStorage.getItem('wzgf-fontsize'), 10)
    if (Number.isFinite(fs) && fs >= FONT_MIN && fs <= FONT_MAX) {
      fontSize = fs
      view.dispatch({ effects: fontSizeCompartment.reconfigure(fontTheme(fontSize)) })
      updateFontSizeUI()
    }
  } catch { /* ignore */ }
}

/* ---------- 回收站 ---------- */

function fmtTrashTime(ts) {
  const days = Math.floor((Date.now() - ts) / 86400000)
  let left
  if (days <= 0) left = '今天删除'
  else if (days >= 30) left = '即将清理'
  else left = `剩余 ${30 - days} 天`
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }) + ` · ${left}`
}

async function renderTrashList() {
  const items = await db.listTrash()
  els.trashList.innerHTML = ''
  if (items.length === 0) {
    els.trashList.innerHTML = '<div class="empty-hint">回收站是空的</div>'
    els.btnTrashEmpty.disabled = true
    return
  }
  els.btnTrashEmpty.disabled = false
  for (const item of items) {
    const row = document.createElement('div')
    row.className = 'backup-item trash-item'
    const preview = (item.content || '').replace(/\s+/g, ' ').slice(0, 40) || '空白文档'
    row.innerHTML = `
      <div class="backup-item-main">
        <div class="backup-item-time">${fmtTrashTime(item.deletedAt || item.updatedAt)}</div>
        <div class="backup-item-preview">${escapeHtml(item.title || '无标题文档')} · ${escapeHtml(preview)}</div>
      </div>
      <div class="trash-item-actions">
        <button class="backup-item-restore" data-restore="${item.id}">恢复</button>
        <button class="trash-item-del" data-del="${item.id}" title="彻底删除">✕</button>
      </div>
    `
    els.trashList.appendChild(row)
  }
  els.trashList.querySelectorAll('[data-restore]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const restored = await db.restoreFromTrash(Number(btn.dataset.restore))
      if (!restored) { toast('恢复失败'); return }
      await openDoc(restored.id)
      renderDocList()
      renderTrashList()
      toast('已恢复到文档列表')
    })
  })
  els.trashList.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('彻底删除？此操作不可恢复。')) return
      await db.permanentDeleteTrash(Number(btn.dataset.del))
      renderTrashList()
      toast('已彻底删除')
    })
  })
}

function openTrashSheet() {
  closeDrawer()
  renderTrashList()
  els.trashSheet.classList.add('open')
  els.trashMask.classList.add('show')
  els.trashSheet.setAttribute('aria-hidden', 'false')
}

function closeTrashSheet() {
  els.trashSheet.classList.remove('open')
  els.trashMask.classList.remove('show')
  els.trashSheet.setAttribute('aria-hidden', 'true')
}

/* ---------- 全屏编辑 ---------- */

function enterFullscreen() {
  if (document.body.classList.contains('fullscreen')) return
  document.body.classList.add('fullscreen')
  els.btnFullscreen.title = '退出全屏编辑（也可双击正文）'
  // 让 Android 返回键先退出全屏，而不是直接退出 App
  history.pushState({ wzgfFullscreen: true }, '')
  view.focus()
}

function exitFullscreen() {
  if (!document.body.classList.contains('fullscreen')) return
  document.body.classList.remove('fullscreen')
  els.btnFullscreen.title = '全屏编辑（也可双击正文）'
  // 若当前历史栈顶是我们压入的全屏标记，退一格（避免多余历史）
  if (history.state && history.state.wzgfFullscreen) history.back()
}

function toggleFullscreen() {
  if (document.body.classList.contains('fullscreen')) exitFullscreen()
  else enterFullscreen()
}

/* ---------- 查找替换（CodeMirror search panel） ---------- */

function toggleSearch() {
  const panel = document.querySelector('.cm-search')
  if (panel) closeSearchPanel(view)
  else openSearchPanel(view)
  view.focus()
}

/* ---------- 书籍管理：大纲 / 图片 / 信息 / 元数据 ---------- */

function updateTocButton() {
  if (!els.statToc) return
  const nodes = findStructure(getContent())
  const chCount = nodes.filter((n) => n.type === 'ch').length
  els.statToc.disabled = false
  els.statToc.textContent = chCount ? `大纲 ${chCount}` : '大纲'
}

// 把卷/章结构写回全文
function writeStructure(volumes, msg) {
  const text = joinStructure(volumes)
  state.isLoading = true
  setContent(text)
  state.isLoading = false
  state.dirty = true
  saveCurrent(true)
  refreshBookPane()
  updateTocButton()
  updateStats()
  if (msg) toast(msg)
}

function jumpToNode(node) {
  const full = getContent()
  let at = node.after
  while (at < full.length && /[\r\n]/.test(full[at])) at++
  state.isLoading = true
  view.dispatch({ selection: { anchor: at }, scrollIntoView: true })
  state.isLoading = false
  view.focus()
  closeTocSheet()
}

// 由卷+章下标定位到结构节点，用于跳转
function nodeAt(vi, ci) {
  const nodes = findStructure(getContent())
  const hasVol = nodes.some((n) => n.type === 'vol')
  const chapters = nodes.filter((n) => n.type === 'ch')
  // 无卷文档：所有章节都属于 implicit 卷 0，直接用章下标
  if (!hasVol) return chapters[ci] || null
  // 有卷文档：按卷下标 + 卷内章下标定位
  let viSeen = -1, ciSeen = -1
  for (const n of nodes) {
    if (n.type === 'vol') {
      viSeen++
      ciSeen = -1
    } else {
      ciSeen++
      if (viSeen === vi && ciSeen === ci) return n
    }
  }
  return null
}

function renderToc() {
  if (!els.tocList) return
  const volumes = splitStructure(getContent())
  els.tocList.innerHTML = ''
  if (!volumes.length || volumes.every((v) => !(v.chapters || []).length)) {
    els.tocList.innerHTML = '<div class="empty-hint">还没有章节，点「＋章节」开始</div>'
    return
  }
  const stats = readingStats(getContent())
  volumes.forEach((vol, vi) => {
    if (!vol.implicit && vol.title) {
      const vrow = document.createElement('div')
      vrow.className = 'outline-vol'
      vrow.dataset.vi = String(vi)
      vrow.innerHTML = `
        <span class="outline-drag" data-drag="vol" data-vi="${vi}" title="拖动排序">⠿</span>
        <span class="vol-badge">卷</span>
        <input class="outline-title vol-title" data-vi="${vi}" value="${escapeHtml(vol.title)}" aria-label="卷名" />
        <div class="outline-ops">
          <button class="outline-op" data-act="vol-up" data-vi="${vi}" title="卷上移" ${vi === 0 ? 'disabled' : ''}>↑</button>
          <button class="outline-op" data-act="vol-down" data-vi="${vi}" title="卷下移" ${vi === volumes.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="outline-op outline-del" data-act="vol-del" data-vi="${vi}" title="删除卷（章节保留）">✕</button>
        </div>
      `
      els.tocList.appendChild(vrow)
    }
    ;(vol.chapters || []).forEach((ch, ci) => {
      const row = document.createElement('div')
      row.className = 'outline-item' + (vol.implicit ? '' : ' outline-child')
      row.dataset.vi = String(vi)
      row.dataset.ci = String(ci)
      const wordInfo = stats.volumeList[vi]?.chapters?.[ci]?.chars || 0
      row.innerHTML = `
        <span class="outline-drag" data-drag="ch" data-vi="${vi}" data-ci="${ci}" title="拖动排序">⠿</span>
        <span class="outline-index">${ci + 1}</span>
        <input class="outline-title" data-vi="${vi}" data-ci="${ci}" value="${escapeHtml(ch.title || '正文')}" aria-label="章节标题" />
        <span class="outline-words">${wordInfo}字</span>
        <div class="outline-ops">
          <button class="outline-op" data-act="jump" data-vi="${vi}" data-ci="${ci}" title="跳转">↗</button>
          <button class="outline-op" data-act="up" data-vi="${vi}" data-ci="${ci}" title="上移" ${ci === 0 ? 'disabled' : ''}>↑</button>
          <button class="outline-op" data-act="down" data-vi="${vi}" data-ci="${ci}" title="下移" ${ci === (vol.chapters.length - 1) ? 'disabled' : ''}>↓</button>
          <button class="outline-op outline-del" data-act="del" data-vi="${vi}" data-ci="${ci}" title="删除章节">✕</button>
        </div>
      `
      els.tocList.appendChild(row)
    })
  })
  bindOutlineEvents()
  bindOutlineDrag()
}

// 手机端可用的拖拽排序：pointer events + 专用把手，不依赖 HTML5 拖放
function bindOutlineDrag() {
  let drag = null
  let ghost = null
  const rows = () => Array.from(els.tocList.querySelectorAll('.outline-vol, .outline-item'))
  const clearMarks = () => rows().forEach((r) => r.classList.remove('drop-before', 'drop-after'))

  els.tocList.querySelectorAll('.outline-drag').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      const type = handle.dataset.drag
      drag = {
        type,
        vi: Number(handle.dataset.vi),
        ci: type === 'ch' ? Number(handle.dataset.ci) : -1,
        startX: e.clientX,
        startY: e.clientY,
        pointerId: e.pointerId,
        active: false,
        target: null,
      }
      try { handle.setPointerCapture(e.pointerId) } catch { /* 某些浏览器不支持 */ }
    })

    handle.addEventListener('pointermove', (e) => {
      if (!drag || drag.pointerId !== e.pointerId) return
      if (!drag.active) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) return
        drag.active = true
        const source = handle.closest('.outline-vol, .outline-item')
        if (!source) return
        ghost = source.cloneNode(true)
        ghost.classList.add('drag-ghost')
        ghost.querySelectorAll('input,button').forEach((n) => n.remove())
        document.body.appendChild(ghost)
        source.classList.add('dragging')
      }
      e.preventDefault()
      ghost.style.left = `${e.clientX + 12}px`
      ghost.style.top = `${e.clientY + 12}px`
      clearMarks()
      const over = document.elementFromPoint(e.clientX, e.clientY)
      const target = over && over.closest ? over.closest('.outline-vol, .outline-item') : null
      if (!target || !els.tocList.contains(target) || target.classList.contains('dragging')) {
        drag.target = null
        return
      }
      const rect = target.getBoundingClientRect()
      drag.target = {
        vi: Number(target.dataset.vi),
        ci: target.dataset.ci !== undefined ? Number(target.dataset.ci) : -1,
        type: target.classList.contains('outline-vol') ? 'vol' : 'ch',
        after: e.clientY > rect.top + rect.height / 2,
      }
      target.classList.add(drag.target.after ? 'drop-after' : 'drop-before')
    })

    const finish = (e) => {
      if (!drag || drag.pointerId !== e.pointerId) return
      const d = drag
      drag = null
      clearMarks()
      if (ghost) { ghost.remove(); ghost = null }
      rows().forEach((r) => r.classList.remove('dragging'))
      if (!d.active || !d.target) return
      const volumes = reorderOutline(
        splitStructure(getContent()),
        { type: d.type, vi: d.vi, ci: d.ci },
        d.target
      )
      writeStructure(volumes, d.type === 'vol' ? '卷已重排' : '章节已重排')
    }
    handle.addEventListener('pointerup', finish)
    handle.addEventListener('pointercancel', finish)
  })
}

function bindOutlineEvents() {
  els.tocList.querySelectorAll('.outline-title').forEach((input) => {
    input.addEventListener('change', () => {
      const volumes = splitStructure(getContent())
      const vi = Number(input.dataset.vi)
      if (!volumes[vi]) return
      if (input.classList.contains('vol-title')) {
        volumes[vi].title = input.value.trim() || `第 ${vi + 1} 卷`
      } else {
        const ci = Number(input.dataset.ci)
        if (!volumes[vi].chapters[ci]) return
        volumes[vi].chapters[ci].title = input.value.trim() || '正文'
      }
      writeStructure(volumes, '已重命名')
    })
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur() } })
  })
  els.tocList.querySelectorAll('.outline-op').forEach((btn) => {
    btn.addEventListener('click', () => {
      const vi = Number(btn.dataset.vi)
      const ci = btn.dataset.ci !== undefined ? Number(btn.dataset.ci) : -1
      const act = btn.dataset.act
      const volumes = splitStructure(getContent())
      if (act.startsWith('vol-')) {
        if (!volumes[vi]) return
        if (act === 'vol-up' && vi > 0) {
          ;[volumes[vi - 1], volumes[vi]] = [volumes[vi], volumes[vi - 1]]
          writeStructure(volumes, '卷已上移')
        } else if (act === 'vol-down' && vi < volumes.length - 1) {
          ;[volumes[vi + 1], volumes[vi]] = [volumes[vi], volumes[vi + 1]]
          writeStructure(volumes, '卷已下移')
        } else if (act === 'vol-del') {
          if (!confirm(`删除卷「${volumes[vi].title}」？卷内章节会保留并移到前面。`)) return
          const removed = volumes.splice(vi, 1)[0]
          if (volumes.length) volumes[0].chapters = (removed.chapters || []).concat(volumes[0].chapters || [])
          else volumes.push({ title: '', implicit: true, chapters: removed.chapters || [] })
          writeStructure(volumes, '卷已删除，章节已保留')
        }
        return
      }
      if (!volumes[vi] || !volumes[vi].chapters[ci]) return
      const chs = volumes[vi].chapters
      if (act === 'jump') {
        const node = nodeAt(vi, ci)
        if (node) jumpToNode(node)
        return
      }
      if (act === 'up' && ci > 0) {
        ;[chs[ci - 1], chs[ci]] = [chs[ci], chs[ci - 1]]
        writeStructure(volumes, '已上移')
      } else if (act === 'down' && ci < chs.length - 1) {
        ;[chs[ci + 1], chs[ci]] = [chs[ci], chs[ci + 1]]
        writeStructure(volumes, '已下移')
      } else if (act === 'del') {
        if (!confirm(`删除章节「${chs[ci].title}」？正文会并入相邻章节。`)) return
        const removed = chs.splice(ci, 1)[0]
        if (chs.length) {
          const target = ci > 0 ? chs[ci - 1] : chs[0]
          target.text = ((target.text || '') + '\n\n' + (removed.text || '')).trim()
        } else {
          // 卷内章节删空：把正文暂存为卷的隐式正文
          chs.push({ title: '正文', text: removed.text || '' })
        }
        writeStructure(volumes, '章节已删除，正文已保留')
      }
    })
  })
}

// 从正文独占一行的「第X章/第X卷」标题生成目录标记，随后可在大纲里核对修改
function detectChapters() {
  if (readOnlyBlock()) return
  const before = getContent()
  const result = autoDetectChapters(before)
  if (!result.changed && !result.removed) {
    toast('没找到可识别的章节标题（需独占一行，如「第一章 初入江湖」）')
    return
  }
  state.isLoading = true
  setContent(result.text)
  state.isLoading = false
  state.dirty = true
  saveCurrent(true)
  refreshBookPane()
  updateTocButton()
  updateStats()
  const cleaned = result.removed ? `，清理 ${result.removed} 个空章/重复目录` : ''
  toast(`已识别 ${result.chapters} 章${result.volumes ? `、${result.volumes} 卷` : ''}${cleaned}，请在大纲核对`)
}

// 批量重编号：有卷标记时每卷从 1 重起，无卷时全书连续；原数字风格（中文/阿拉伯）与后缀标题保留
function renumberOutline() {
  if (readOnlyBlock()) return
  const before = getContent()
  const hasVol = findStructure(before).some((n) => n.type === 'vol')
  const mode = hasVol ? 'perVolume' : 'global'
  const result = renumberChapters(before, mode)
  if (!result.changed) {
    toast('没有需要重排的「第X章」标题（序章/番外等无编号标题保持不变）')
    return
  }
  state.isLoading = true
  setContent(result.text)
  state.isLoading = false
  state.dirty = true
  saveCurrent(true)
  refreshBookPane()
  updateTocButton()
  updateStats()
  toast(`已重排 ${result.changed} 章序号（${hasVol ? '每卷独立' : '全书连续'}）`)
}

function addChapter() {
  const volumes = splitStructure(getContent())
  const target = volumes[volumes.length - 1] || { title: '', implicit: true, chapters: [] }
  if (!volumes.length) volumes.push(target)
  target.chapters.push({ title: `第 ${target.chapters.length + 1} 章`, text: '' })
  writeStructure(volumes, '已新增章节')
  const nodes = findStructure(getContent())
  const last = nodes.filter((n) => n.type === 'ch').pop()
  if (last) jumpToNode(last)
}

function addVolume() {
  const volumes = splitStructure(getContent())
  volumes.push({ title: `第 ${volumes.filter((v) => !v.implicit).length + 1} 卷`, chapters: [{ title: '第 1 章', text: '' }] })
  writeStructure(volumes, '已新增卷')
}

/* ---------- Tab: 图片管理 ---------- */

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

let imagePickMode = null // null | { type: 'add' } | { type: 'replace', name } | { type: 'cover' }
let viewerName = null

function pickImage(mode) {
  if (!state.currentId) { toast('请先打开一本书'); return }
  imagePickMode = mode
  if (els.imageInput) { els.imageInput.value = ''; els.imageInput.click() }
}

function openImageViewer(name) {
  if (!name || !els.viewerMask) return
  viewerName = name
  const url = (state.currentImages || {})[name]
  els.viewerImg.src = url || ''
  els.viewerImg.hidden = !url
  els.viewerMissing.hidden = !!url
  els.viewerName.textContent = name
  els.viewerMask.hidden = false
}

function closeImageViewer() {
  if (!els.viewerMask) return
  els.viewerMask.hidden = true
  if (els.viewerImg) els.viewerImg.src = ''
  viewerName = null
}

async function addImageFromFile(file) {
  if (!file || !/^image\//i.test(file.type)) { toast('请选择图片文件'); imagePickMode = null; return }
  if (!state.currentId) { toast('请先打开一本书'); imagePickMode = null; return }
  const mode = imagePickMode || { type: 'add' }
  imagePickMode = null
  toast('正在处理图片…')
  try {
    const dataUrl = await fileToDataUrl(file)
    const optimized = await new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        const max = 1280
        let w = img.naturalWidth || img.width
        let h = img.naturalHeight || img.height
        if (!w || !h) return resolve(dataUrl)
        if (Math.max(w, h) > max) {
          const s = max / Math.max(w, h)
          w = Math.round(w * s)
          h = Math.round(h * s)
        }
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        canvas.getContext('2d').drawImage(img, 0, 0, w, h)
        resolve(file.type === 'image/png' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.82))
      }
      img.onerror = () => resolve(dataUrl)
      img.src = dataUrl
    })
    const images = { ...(state.currentImages || {}) }
    let name
    if (mode.type === 'replace' && images[mode.name]) {
      name = mode.name // 写回原文件名 → 正文所有引用一起替换
      images[name] = optimized
    } else {
      const base = safeImageName(file.name || '图片')
      name = base
      let n = 2
      while (images[name]) name = `${base}_${n++}`
      images[name] = optimized
    }
    state.currentImages = images

    if (mode.type === 'add') {
      const pos = view.state.selection.main.head
      const mark = `⟦IMG:${name}⟧`
      state.isLoading = true
      view.dispatch({
        changes: { from: pos, insert: `\n${mark}\n` },
        selection: { anchor: pos + mark.length + 2 },
        scrollIntoView: true,
      })
      state.isLoading = false
    } else if (mode.type === 'cover') {
      state.currentMeta = { ...(state.currentMeta || {}), cover: name }
      renderMetaForm()
    }

    state.dirty = true
    bumpImageRev()
    saveCurrent(true)
    renderImageList()
    updateStats()
    if (mode.type === 'replace') {
      toast(`已替换图片 ${name}`)
      closeImageViewer()
    } else if (mode.type === 'cover') {
      toast(`封面已设为 ${name}`)
    } else {
      toast(`已添加图片 ${name}（最长边 1280 压缩）`)
    }
  } catch (err) {
    console.error(err)
    toast('添加图片失败')
  }
  if (els.imageInput) els.imageInput.value = ''
}

function renderImageList() {
  if (!els.imageList) return
  const content = getContent()
  const imgs = state.currentImages || {}
  const tokens = Array.from(content.matchAll(/⟦IMG:([^⟧]+)⟧/g)).map((m) => m[1])
  const used = new Set(tokens)
  const allNames = Array.from(new Set([...Object.keys(imgs), ...tokens]))
  els.imageList.innerHTML = ''
  if (!allNames.length) {
    els.imageList.innerHTML = '<div class="empty-hint">这本书还没有图片。导入带图的 EPUB 会出现在这里。</div>'
    return
  }
  const missingNames = [...new Set(tokens.filter((n) => !imgs[n]))]
  if (missingNames.length) {
    const banner = document.createElement('div')
    banner.className = 'image-missing-banner'
    banner.textContent = `⚠ 正文引用了 ${missingNames.length} 张缺失图片：${missingNames.slice(0, 6).join('、')}${missingNames.length > 6 ? '…' : ''}。导出时这些位置会留空。`
    els.imageList.appendChild(banner)
  }
  for (const name of allNames) {
    const dataUrl = imgs[name]
    const usedCount = tokens.filter((t) => t === name).length
    const row = document.createElement('div')
    row.className = 'image-item'
    row.dataset.name = name
    // dataUrl 可能来自外部备份文件，必须转义属性并限定为图片 dataURL，防止属性注入
    const safeSrc = typeof dataUrl === 'string' && /^data:image\//i.test(dataUrl) ? escapeHtml(dataUrl) : ''
    const thumb = safeSrc
      ? `<img class="image-thumb" data-img-thumb="${escapeHtml(name)}" src="${safeSrc}" alt="${escapeHtml(name)}" />`
      : `<div class="image-thumb image-missing" data-img-thumb="${escapeHtml(name)}">缺</div>`
    row.innerHTML = `
      <span class="outline-drag image-drag" data-name="${escapeHtml(name)}" title="拖动排序">⠿</span>
      ${thumb}
      <div class="image-meta">
        <input class="image-name" data-name="${escapeHtml(name)}" value="${escapeHtml(name)}" aria-label="图片名" />
        <div class="image-sub">${usedCount ? `正文引用 ${usedCount} 处` : '<span class="image-unused">未被引用</span>'}${safeSrc ? '' : ' · 数据缺失'}</div>
      </div>
      <div class="outline-ops">
        <button class="outline-op" data-act="img-replace" data-name="${escapeHtml(name)}" title="从相册替换图片">↻</button>
        <button class="outline-op outline-del" data-act="img-del" data-name="${escapeHtml(name)}" title="删除图片">✕</button>
      </div>
    `
    els.imageList.appendChild(row)
  }
  els.imageList.querySelectorAll('[data-img-thumb]').forEach((el) => {
    el.addEventListener('click', () => openImageViewer(el.dataset.imgThumb))
  })
  els.imageList.querySelectorAll('.image-name').forEach((input) => {
    input.addEventListener('change', () => {
      renameImage(input.dataset.name, input.value.trim())
    })
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur() } })
  })
  els.imageList.querySelectorAll('[data-act="img-replace"]').forEach((btn) => {
    btn.addEventListener('click', () => pickImage({ type: 'replace', name: btn.dataset.name }))
  })
  els.imageList.querySelectorAll('[data-act="img-del"]').forEach((btn) => {
    btn.addEventListener('click', () => deleteImage(btn.dataset.name))
  })
  bindImageDrag()
}

function moveImageMark(sourceName, targetName, after) {
  const text = getContent()
  const re = /⟦IMG:([^⟧]+)⟧/g
  const count = Array.from(text.matchAll(re)).filter((m) => m[1] === sourceName).length
  if (!count || sourceName === targetName) return
  let out = text.replace(re, (m, name) => (name === sourceName ? '' : m))
  const marks = Array(count).fill(`⟦IMG:${sourceName}⟧`).join('')
  const targetRe = /⟦IMG:([^⟧]+)⟧/g
  let found = null, m
  while ((m = targetRe.exec(out))) {
    if (m[1] === targetName) {
      found = m
      if (!after) break
    }
  }
  if (found) {
    const at = after ? found.index + found[0].length : found.index
    out = out.slice(0, at) + marks + out.slice(at)
  } else {
    out = out.trimEnd() + '\n\n' + marks
  }
  state.isLoading = true
  setContent(out.replace(/\n{3,}/g, '\n\n'))
  state.isLoading = false
  state.dirty = true
  saveCurrent(true)
  renderImageList()
  updateStats()
  toast('图片顺序已更新')
}

// 图片行拖拽：与大纲共用 pointer 思路，改动只落在 ⟦IMG⟧ 标记上
function bindImageDrag() {
  let drag = null
  let ghost = null
  const rows = () => Array.from(els.imageList.querySelectorAll('.image-item'))
  const clear = () => rows().forEach((r) => r.classList.remove('drop-before', 'drop-after'))
  els.imageList.querySelectorAll('.image-drag').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return
      e.preventDefault(); e.stopPropagation()
      drag = { name: handle.dataset.name, startX: e.clientX, startY: e.clientY, pointerId: e.pointerId, active: false, target: null }
      try { handle.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    })
    handle.addEventListener('pointermove', (e) => {
      if (!drag || drag.pointerId !== e.pointerId) return
      if (!drag.active) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) return
        drag.active = true
        const source = handle.closest('.image-item')
        if (!source) return
        ghost = source.cloneNode(true)
        ghost.classList.add('drag-ghost')
        ghost.querySelectorAll('input,button').forEach((n) => n.remove())
        document.body.appendChild(ghost)
        source.classList.add('dragging')
      }
      e.preventDefault()
      ghost.style.left = `${e.clientX + 12}px`
      ghost.style.top = `${e.clientY + 12}px`
      clear()
      const over = document.elementFromPoint(e.clientX, e.clientY)
      const target = over && over.closest ? over.closest('.image-item') : null
      if (!target || !els.imageList.contains(target) || target.classList.contains('dragging')) {
        drag.target = null
        return
      }
      const rect = target.getBoundingClientRect()
      drag.target = { name: target.dataset.name, after: e.clientY > rect.top + rect.height / 2 }
      target.classList.add(drag.target.after ? 'drop-after' : 'drop-before')
    })
    const finish = (e) => {
      if (!drag || drag.pointerId !== e.pointerId) return
      const d = drag
      drag = null
      clear()
      if (ghost) { ghost.remove(); ghost = null }
      rows().forEach((r) => r.classList.remove('dragging'))
      if (d.active && d.target) moveImageMark(d.name, d.target.name, d.target.after)
    }
    handle.addEventListener('pointerup', finish)
    handle.addEventListener('pointercancel', finish)
  })
}

function safeImageName(name) {
  return (name || 'image').replace(/[⟦⟧\/\\]/g, '_').slice(0, 80) || 'image'
}

function renameImage(oldName, newNameRaw) {
  const newName = safeImageName(newNameRaw)
  if (!newName || newName === oldName) { renderImageList(); return }
  const imgs = state.currentImages || {}
  if (imgs[newName] && newName !== oldName) { toast('已有同名图片'); renderImageList(); return }
  state.isLoading = true
  let text = getContent()
  text = text.split(`⟦IMG:${oldName}⟧`).join(`⟦IMG:${newName}⟧`)
  setContent(text)
  state.isLoading = false
  if (imgs[oldName]) {
    const next = {}
    for (const [k, v] of Object.entries(imgs)) next[k === oldName ? newName : k] = v
    state.currentImages = next
  }
  state.dirty = true
  bumpImageRev()
  saveCurrent(true)
  renderImageList()
  toast('图片已重命名')
}

function deleteImage(name) {
  if (!confirm(`删除图片「${name}」？正文中对应的占位也会移除。`)) return
  state.isLoading = true
  let text = getContent()
  text = text.split(`⟦IMG:${name}⟧`).join('')
  setContent(text)
  state.isLoading = false
  if (state.currentImages) {
    const next = { ...state.currentImages }
    delete next[name]
    state.currentImages = next
  }
  state.dirty = true
  bumpImageRev()
  saveCurrent(true)
  renderImageList()
  updateStats()
  toast('图片已删除')
}

/* ---------- Tab: 阅读信息 ---------- */

function renderReadingStats() {
  if (!els.readingStats) return
  const s = readingStats(getContent())
  const hour = Math.floor(s.minutes / 60)
  const min = s.minutes % 60
  const timeText = hour ? `${hour} 小时 ${min} 分钟` : `${min} 分钟`
  els.readingStats.innerHTML = `
    <div class="stat-cards">
      <div class="stat-card"><div class="stat-card-num">${s.chars}</div><div class="stat-card-label">总字数</div></div>
      <div class="stat-card"><div class="stat-card-num">${s.chapters}</div><div class="stat-card-label">章节数</div></div>
      <div class="stat-card"><div class="stat-card-num">${s.volumes}</div><div class="stat-card-label">卷数</div></div>
      <div class="stat-card"><div class="stat-card-num">${timeText}</div><div class="stat-card-label">预计阅读</div></div>
    </div>
    <div class="stat-hint">按中文约 400 字/分钟估算，仅供参考。</div>
    <div class="stat-chapter-title">各章字数</div>
    <div class="stat-chapters">
      ${s.volumeList.map((v) => {
        const vhead = !v.implicit && v.title ? `<div class="stat-vol">${escapeHtml(v.title)} · ${v.chars} 字</div>` : ''
        const chs = v.chapters.map((c, i) => `<div class="stat-chapter-row"><span>${escapeHtml(c.title || '正文')}</span><b>${c.chars} 字</b></div>`).join('')
        return vhead + chs
      }).join('')}
    </div>
  `
}

/* ---------- Tab: 元数据 ---------- */

function renderMetaForm() {
  if (!els.metaTitle) return
  const m = state.currentMeta || {}
  els.metaTitle.value = m.titleOverride || els.title.value || ''
  els.metaAuthor.value = m.author || ''
  if (els.metaPublisher) els.metaPublisher.value = m.publisher || ''
  if (els.metaIdentifier) els.metaIdentifier.value = m.identifier || ''
  if (els.metaDate) els.metaDate.value = m.date || ''
  els.metaDescription.value = m.description || ''
  if (els.metaCssPreset) els.metaCssPreset.value = m.cssPreset || 'standard'
  const imgs = state.currentImages || {}
  els.metaCover.innerHTML = '<option value="">不设置封面</option>' +
    Object.keys(imgs).map((n) => `<option value="${escapeHtml(n)}"${m.cover === n ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')
}

function saveMeta() {
  state.currentMeta = {
    ...(state.currentMeta || {}),
    titleOverride: els.metaTitle.value.trim(),
    author: els.metaAuthor.value.trim(),
    publisher: (els.metaPublisher && els.metaPublisher.value.trim()) || '',
    identifier: (els.metaIdentifier && els.metaIdentifier.value.trim()) || '',
    date: (els.metaDate && els.metaDate.value.trim()) || '',
    description: els.metaDescription.value.trim(),
    cssPreset: (els.metaCssPreset && els.metaCssPreset.value) || 'standard',
    cover: els.metaCover.value,
  }
  state.dirty = true
  saveCurrent(true)
  toast('元数据已保存')
}

/* ---------- 文本片段（本机 localStorage） ---------- */
const SNIPPET_KEY = 'wzgf-snippets'

function loadSnippets() {
  try {
    const v = JSON.parse(localStorage.getItem(SNIPPET_KEY) || '[]')
    return Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()) : []
  } catch {
    return []
  }
}

function renderSnippets() {
  if (!els.snippetList) return
  const list = loadSnippets()
  els.snippetList.innerHTML = list.length
    ? list.map((s, i) => `<div class="snippet-row"><span class="snippet-text">${escapeHtml(s)}</span><div class="outline-ops"><button class="outline-op" data-act="insert" data-i="${i}" title="插入光标处">↳</button><button class="outline-op outline-del" data-act="del" data-i="${i}" title="删除">✕</button></div></div>`).join('')
    : '<div class="empty-hint">还没有片段，在上方输入后点「＋添加」。</div>'
  els.snippetList.querySelectorAll('.outline-op').forEach((btn) => {
    btn.addEventListener('click', () => {
      const i = Number(btn.dataset.i)
      const current = loadSnippets()
      if (btn.dataset.act === 'insert' && current[i]) {
        const pos = view.state.selection.main.head
        view.dispatch({
          changes: { from: pos, insert: current[i] },
          selection: { anchor: pos + current[i].length },
          scrollIntoView: true,
        })
        view.focus()
        closeTocSheet()
      } else if (btn.dataset.act === 'del') {
        current.splice(i, 1)
        localStorage.setItem(SNIPPET_KEY, JSON.stringify(current))
        renderSnippets()
        toast('片段已删除')
      }
    })
  })
}

function addSnippet() {
  const text = (els.snippetInput.value || '').trim()
  if (!text) return
  const list = loadSnippets()
  if (list.includes(text)) { toast('已有相同片段'); return }
  list.push(text)
  localStorage.setItem(SNIPPET_KEY, JSON.stringify(list))
  els.snippetInput.value = ''
  renderSnippets()
  toast('片段已添加')
}

/* ---------- Tab 切换与面板 ---------- */

function switchBookTab(tab) {
  const map = { outline: els.tabOutline, images: els.tabImages, info: els.tabInfo, meta: els.tabMeta, snippets: els.tabSnippets }
  for (const [k, btn] of Object.entries(map)) {
    if (btn) btn.classList.toggle('active', k === tab)
  }
  if (els.bookOutlinePane) els.bookOutlinePane.hidden = tab !== 'outline'
  if (els.bookImagesPane) els.bookImagesPane.hidden = tab !== 'images'
  if (els.bookInfoPane) els.bookInfoPane.hidden = tab !== 'info'
  if (els.bookMetaPane) els.bookMetaPane.hidden = tab !== 'meta'
  if (els.bookSnippetsPane) els.bookSnippetsPane.hidden = tab !== 'snippets'
  refreshBookPane()
}

function refreshBookPane() {
  // 按当前激活的 Tab 刷新，避免数据不同步
  const active = els.tabImages?.classList.contains('active') ? 'images'
    : els.tabInfo?.classList.contains('active') ? 'info'
    : els.tabMeta?.classList.contains('active') ? 'meta'
    : els.tabSnippets?.classList.contains('active') ? 'snippets' : 'outline'
  if (active === 'images') renderImageList()
  else if (active === 'info') renderReadingStats()
  else if (active === 'meta') renderMetaForm()
  else if (active === 'snippets') renderSnippets()
  else renderToc()
}

function openTocSheet() {
  if (document.body.classList.contains('fullscreen')) exitFullscreen()
  switchBookTab('outline')
  els.tocSheet.classList.add('open')
  els.tocMask.classList.add('show')
  els.tocSheet.setAttribute('aria-hidden', 'false')
}

function closeTocSheet() {
  els.tocSheet.classList.remove('open')
  els.tocMask.classList.remove('show')
  els.tocSheet.setAttribute('aria-hidden', 'true')
}

/* ---------- 码字目标与统计 ---------- */

function updateGoalUI() {
  if (!els.goalToday) return
  const snap = goal.getGoalSnapshot()
  els.goalToday.textContent = String(snap.today)
  els.goalTargetText.textContent = String(snap.target)
  els.goalPercent.textContent = snap.percent + '%'
  els.goalStreak.textContent = String(snap.streak)
  els.goalWritten.textContent = String(snap.today)
  if (els.statGoal) {
    els.statGoal.textContent = `码字 ${snap.today}/${snap.target}`
    els.statGoal.classList.toggle('goal-done', snap.today >= snap.target)
  }
  // 进度环：conic-gradient
  if (els.goalRing) {
    els.goalRing.style.background = `conic-gradient(var(--accent) ${snap.percent * 3.6}deg, var(--border) 0deg)`
  }
  if (els.goalWeek) renderGoalWeek(snap.week)
}

function renderGoalWeek(week) {
  const max = Math.max(1, ...week.map((d) => d.count))
  els.goalWeek.innerHTML = week
    .map(
      (d) => `<div class="goal-week-col" title="${d.key} · ${d.count} 字">
        <div class="goal-week-bar" style="height:${Math.max(3, Math.round((d.count / max) * 100))}%"></div>
        <div class="goal-week-label">${d.label}</div>
      </div>`
    )
    .join('')
}

async function renderGoalDocs() {
  if (!els.goalDocList) return
  const docs = await db.listDocs()
  const day = todayKey()
  const rows = docs.map((d) => {
    const log = d.wordLog || {}
    return {
      title: d.title || '无标题文档',
      today: log[day] || 0,
      total: Object.values(log).reduce((a, b) => a + (Number(b) || 0), 0),
    }
  }).filter((r) => r.today > 0 || r.total > 0)
    .sort((a, b) => b.today - a.today || b.total - a.total)
  els.goalDocList.innerHTML = rows.length
    ? rows.slice(0, 20).map((r) => `<div class="goal-doc-row"><span class="goal-doc-name">${escapeHtml(r.title)}</span><span class="goal-doc-num">今日 ${r.today}</span><span class="goal-doc-num">累计 ${r.total}</span></div>`).join('')
    : '<div class="empty-hint">还没有单篇码字记录，开始写作后会自动统计。</div>'
}

function openGoalSheet() {
  if (document.body.classList.contains('fullscreen')) exitFullscreen()
  const snap = goal.getGoalSnapshot()
  els.goalInput.value = String(snap.target)
  updateGoalUI()
  renderGoalDocs()
  els.goalSheet.classList.add('open')
  els.goalMask.classList.add('show')
  els.goalSheet.setAttribute('aria-hidden', 'false')
}

function closeGoalSheet() {
  els.goalSheet.classList.remove('open')
  els.goalMask.classList.remove('show')
  els.goalSheet.setAttribute('aria-hidden', 'true')
}

function saveGoalTarget() {
  const n = goal.setTarget(els.goalInput.value)
  els.goalInput.value = String(n)
  updateGoalUI()
  toast(`每日目标已设为 ${n} 字`)
}

/* ---------- 敏感词检测 ---------- */
function loadCustomWords() {
  try {
    const v = JSON.parse(localStorage.getItem('wzgf-sensitive-custom') || '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []
  } catch { return [] }
}

function saveCustomWords(words) {
  try { localStorage.setItem('wzgf-sensitive-custom', JSON.stringify(words)) } catch { /* 存储不可用静默忽略 */ }
}

function renderCustomWords() {
  if (!els.sensitiveCustom) return
  const words = loadCustomWords()
  els.sensitiveCustom.innerHTML = ''
  if (!words.length) {
    els.sensitiveCustom.innerHTML = '<span class="sensitive-empty">暂无自定义词</span>'
    return
  }
  for (const w of words) {
    const chip = document.createElement('span')
    chip.className = 'sensitive-chip'
    chip.textContent = w
    const del = document.createElement('button')
    del.className = 'sensitive-chip-del'
    del.textContent = '✕'
    del.title = '删除该词'
    del.addEventListener('click', () => {
      saveCustomWords(loadCustomWords().filter((x) => x !== w))
      renderCustomWords()
      runSensitiveScan()
    })
    chip.appendChild(del)
    els.sensitiveCustom.appendChild(chip)
  }
}

function addCustomWord() {
  if (!els.sensitiveInput) return
  const w = els.sensitiveInput.value.trim()
  if (!w) return
  const words = loadCustomWords()
  if (!words.some((x) => x.toLowerCase() === w.toLowerCase())) words.push(w)
  saveCustomWords(words)
  els.sensitiveInput.value = ''
  renderCustomWords()
  runSensitiveScan()
}

function runSensitiveScan() {
  if (!els.sensitiveResults || !els.sensitiveSummary) return
  const useBuiltin = !els.sensitiveBuiltin || els.sensitiveBuiltin.checked
  const custom = loadCustomWords()
  const hits = scanSensitive(getContent(), { builtin: useBuiltin, custom })
  const total = hits.reduce((s, h) => s + h.count, 0)
  els.sensitiveSummary.textContent = hits.length
    ? `命中 ${hits.length} 个词 / ${total} 处`
    : (collectWords({ builtin: useBuiltin, custom }).length ? '未发现敏感词' : '请先添加词或启用内置词表')
  els.sensitiveResults.innerHTML = ''
  for (const hit of hits) {
    const item = document.createElement('div')
    item.className = 'sensitive-item'
    const head = document.createElement('div')
    head.className = 'sensitive-item-head'
    head.innerHTML = `<span class="sensitive-word">${escapeHtml(hit.word)}</span><span class="sensitive-cat">${escapeHtml(hit.category)}</span><span class="sensitive-count">${hit.count} 处</span>`
    const loc = document.createElement('div')
    loc.className = 'sensitive-item-loc'
    const lines = [...new Set(hit.positions.map((p) => p.line))]
    loc.textContent = `行 ${lines.slice(0, 8).join('、')}${lines.length > 8 ? ' …' : ''} · 点此跳转`
    item.addEventListener('click', () => jumpToPosition(hit.positions[0].from, hit.word.length))
    item.appendChild(head)
    item.appendChild(loc)
    els.sensitiveResults.appendChild(item)
  }
}

function jumpToPosition(from, len) {
  closeToolsSheet()
  view.dispatch({ selection: { anchor: from, head: from + (len || 0) }, scrollIntoView: true })
  view.focus()
}

function openToolsSheet() {
  if (document.body.classList.contains('fullscreen')) exitFullscreen()
  renderCustomWords()
  runSensitiveScan()
  els.toolsSheet.classList.add('open')
  els.toolsMask.classList.add('show')
  els.toolsSheet.setAttribute('aria-hidden', 'false')
}

function closeToolsSheet() {
  els.toolsSheet.classList.remove('open')
  els.toolsMask.classList.remove('show')
  els.toolsSheet.setAttribute('aria-hidden', 'true')
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme')
  const next = current === 'dark' ? 'light' : 'dark'
  document.documentElement.setAttribute('data-theme', next)
  localStorage.setItem('wzgf-theme', next)
  els.btnTheme.textContent = next === 'dark' ? '☀️' : '🌙'
}

function openDrawer() {
  renderDocList()
  els.drawer.classList.add('open')
  els.drawerMask.classList.add('show')
  els.drawer.setAttribute('aria-hidden', 'false')
}

function closeDrawer() {
  els.drawer.classList.remove('open')
  els.drawerMask.classList.remove('show')
  els.drawer.setAttribute('aria-hidden', 'true')
}

let toastTimer
function toast(msg) {
  let el = $('.toast')
  if (!el) {
    el = document.createElement('div')
    el.className = 'toast'
    document.body.appendChild(el)
  }
  el.textContent = msg
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800)
}

async function openExternalFile(payload) {
  if (!payload) return
  const path = payload.path || payload.uri
  if (!path) return
  const name = payload.name || String(path).split('/').pop() || 'incoming.epub'
  try {
    const { data } = await Filesystem.readFile({ path, directory: Directory.Cache })
    let bytes
    if (typeof data === 'string') {
      const bin = atob(data)
      bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    } else {
      bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
    }
    await handleFile(new File([bytes], name))
  } catch (err) {
    console.error(err)
    toast('打开外部文件失败')
  }
}

function bindEvents() {
  els.title.addEventListener('input', () => markDirty())
  els.btnNew.addEventListener('click', newDoc)
  els.btnSave.addEventListener('click', () => saveCurrent(false))
  els.btnSaveAs.addEventListener('click', doSaveAs)
  els.btnExport.addEventListener('click', doExport)
  els.btnTheme.addEventListener('click', toggleTheme)
  els.btnDocs.addEventListener('click', openMenu)
  els.btnCloseMenu.addEventListener('click', closeMenu)
  els.menuMask.addEventListener('click', closeMenu)
  document.querySelectorAll('.menu-item').forEach(b => {
    b.addEventListener('click', () => {
      const target = b.dataset.target
      const action = b.dataset.action
      closeMenu()
      if (target) {
        const el = document.getElementById(target)
        if (el) el.click()
        return
      }
      if (action === 'open-local') els.fileInput.click()
      else if (action === 'docs') openDrawer()
      else if (action === 'github' || action === 'gitee') openRepoLink(action)
    })
  })
  els.btnCloseDrawer.addEventListener('click', closeDrawer)
  if (els.docSearch) els.docSearch.addEventListener('input', renderDocList)
  if (els.docSort) els.docSort.addEventListener('change', renderDocList)
  els.drawerMask.addEventListener('click', closeDrawer)
  els.btnOpen.addEventListener('click', openSourceDialog)
  els.btnCloseSource.addEventListener('click', closeSourceDialog)
  els.sourceMask.addEventListener('click', closeSourceDialog)
  document.querySelectorAll('.repo-row[data-source]').forEach(b => {
    b.addEventListener('click', () => {
      closeSourceDialog()
      if (b.dataset.source === 'nas') openNasImport()
      else if (b.dataset.source === 'webdav') openWebDavImport()
      else els.fileInput.click()
    })
  })
  if (els.btnNasImport) els.btnNasImport.addEventListener('click', openNasImport)
  if (els.btnWebdav) els.btnWebdav.addEventListener('click', openWebDavImport)
  if (els.btnCloseWebdav) els.btnCloseWebdav.addEventListener('click', closeWebDavSheet)
  if (els.wdMask) els.wdMask.addEventListener('click', closeWebDavSheet)
  if (els.wdConnect) els.wdConnect.addEventListener('click', async () => {
    wdCfg = { url: els.wdUrl.value.trim(), user: els.wdUser.value, pass: els.wdPass.value }
    if (!wdCfg.url) { toast('请填写 WebDAV 地址'); return }
    saveWebDavConfig(wdCfg)
    wdDir = ''
    wdChosen.clear()
    await wdPaint()
  })
  if (els.wdForget) els.wdForget.addEventListener('click', () => {
    clearWebDavConfig()
    wdCfg = { url: '', user: '', pass: '' }
    wdChosen.clear()
    wdFillForm()
    els.wdList.innerHTML = ''
    els.wdDir.textContent = '—'
    els.wdPage.textContent = ''
    toast('凭据已清除')
  })
  if (els.wdUp) els.wdUp.addEventListener('click', wdGoUp)
  if (els.wdOk) els.wdOk.addEventListener('click', async () => {
    if (!wdChosen.size) return
    els.wdOk.disabled = true
    els.wdOk.textContent = '导入中…'
    let ok = 0, fail = 0
    for (const { path, type } of wdChosen.values()) {
      if (type !== 'file') continue
      try { await handleFile(await davDownload(wdCfg, path)); ok++ }
      catch (e) { console.error(e); fail++ }
    }
    wdChosen.clear()
    closeWebDavSheet()
    toast(fail ? `已导入 ${ok} 个，${fail} 个失败` : `已导入 ${ok} 个文件`)
  })
  if (els.btnRepo) els.btnRepo.addEventListener('click', openRepoDialog)
  if (els.btnCloseRepo) els.btnCloseRepo.addEventListener('click', closeRepoDialog)
  if (els.repoMask) els.repoMask.addEventListener('click', closeRepoDialog)
  document.querySelectorAll('.repo-row').forEach(b => b.addEventListener('click', () => openRepoLink(b.dataset.repo)))
  if (els.btnCloseNas) els.btnCloseNas.addEventListener('click', closeNasSheet)
  if (els.nasMask) els.nasMask.addEventListener('click', closeNasSheet)
  els.fileInput.addEventListener('change', (e) => handleFiles(e.target.files))
  els.btnEncoding.addEventListener('click', openEncodingSheet)
  els.btnCloseEncoding.addEventListener('click', closeEncodingSheet)
  els.encodingMask.addEventListener('click', closeEncodingSheet)
  els.btnFontMinus.addEventListener('click', () => changeFontSize(-FONT_STEP))
  els.btnFontPlus.addEventListener('click', () => changeFontSize(FONT_STEP))
  els.btnFullscreen.addEventListener('click', toggleFullscreen)
  if (els.btnBook) els.btnBook.addEventListener('click', openTocSheet)
  // 双击正文切换全屏（Android WebView 的 dblclick 在 viewport 禁缩放下可用）
  els.editor.addEventListener('dblclick', (e) => {
    // 双击选中文本时 CodeMirror 会处理选区；这里仍切换全屏，但忽略来自滚动条/搜索框的双击
    if (e.target.closest('.cm-search, .cm-panels')) return
    toggleFullscreen()
  })
  document.addEventListener('keydown', (e) => {
    // Ctrl/Cmd+F：统一交给我们的按钮逻辑（CodeMirror searchKeymap 也会响应，双保险）
    if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault()
      toggleSearch()
      return
    }
    // PC 常用快捷键：Ctrl/Cmd+S 保存、+Shift+S 另存、E 导出、N 新建、O 打开
    if (e.ctrlKey || e.metaKey) {
      const k = String(e.key).toLowerCase()
      const actions = {
        s: () => (e.shiftKey ? doSaveAs() : saveCurrent(false)),
        e: () => doExport(),
        n: () => newDoc(),
        o: () => els.fileInput.click(),
      }
      if (actions[k]) {
        e.preventDefault()
        if (!readOnlyBlock()) actions[k]()
      }
      return
    }
    if (e.key !== 'Escape') return
    // 查找面板打开时，Esc 交给 CodeMirror 关闭它，不联动退出全屏
    const searchPanel = document.querySelector('.cm-search')
    if (searchPanel) return
    // 依次关闭打开的底部面板
    if (els.menu && els.menu.classList.contains('open')) { closeMenu(); return }
    if (els.sourceDialog && els.sourceDialog.classList.contains('open')) { closeSourceDialog(); return }
    if (els.repoDialog && els.repoDialog.classList.contains('open')) { closeRepoDialog(); return }
    if (els.helpSheet.classList.contains('open')) { closeHelpSheet(); return }
    if (els.goalSheet.classList.contains('open')) { closeGoalSheet(); return }
    if (els.tocSheet.classList.contains('open')) { closeTocSheet(); return }
    if (els.trashSheet.classList.contains('open')) { closeTrashSheet(); return }
    if (els.backupSheet.classList.contains('open')) { closeBackupSheet(); return }
    if (els.suggestSheet && els.suggestSheet.classList.contains('open')) { closeSuggestSheet(); return }
    if (els.encodingSheet.classList.contains('open')) { closeEncodingSheet(); return }
    if (document.body.classList.contains('fullscreen')) {
      e.preventDefault()
      exitFullscreen()
    }
  })
  // Android 物理返回键：优先关闭面板，其次退出全屏
  window.addEventListener('popstate', () => {
    if (els.helpSheet.classList.contains('open')) { closeHelpSheet(); return }
    if (els.goalSheet.classList.contains('open')) { closeGoalSheet(); return }
    if (els.tocSheet.classList.contains('open')) { closeTocSheet(); return }
    if (els.trashSheet.classList.contains('open')) { closeTrashSheet(); return }
    if (els.backupSheet.classList.contains('open')) { closeBackupSheet(); return }
    if (document.body.classList.contains('fullscreen')) exitFullscreen()
  })
  // 使用帮助：纯离线静态内容；小红点只提示一次，入口常驻书库
  const HELP_SEEN_KEY = 'wzgf-help-seen'
  function markHelpSeen() {
    try { localStorage.setItem(HELP_SEEN_KEY, '1') } catch { /* ignore */ }
    els.btnDocs.classList.remove('unread')
    els.btnHelpDrawer.classList.remove('unread')
  }
  function openHelpSheet() {
    if (!els.helpSheet) return
    els.helpSheet.classList.add('open')
    els.helpMask.classList.add('show')
    markHelpSeen()
  }
  function closeHelpSheet() {
    if (!els.helpSheet) return
    els.helpSheet.classList.remove('open')
    els.helpMask.classList.remove('show')
  }
  try {
    if (localStorage.getItem(HELP_SEEN_KEY) !== '1') {
      els.btnDocs.classList.add('unread')
      els.btnHelpDrawer.classList.add('unread')
    }
  } catch { /* ignore */ }
  els.btnHelpDrawer.addEventListener('click', openHelpSheet)
  els.btnCloseHelp.addEventListener('click', closeHelpSheet)
  els.helpMask.addEventListener('click', closeHelpSheet)

  // 意见反馈（走原生桥接，跨域由 Java 层处理）
  function openSuggestSheet() {
    if (!els.suggestSheet) return
    els.suggestSheet.classList.add('open')
    els.suggestMask.classList.add('show')
    els.suggestMsg.textContent = ''
  }
  function closeSuggestSheet() {
    if (!els.suggestSheet) return
    els.suggestSheet.classList.remove('open')
    els.suggestMask.classList.remove('show')
  }
  function submitSuggestion() {
    if (!els.suggestText) return
    const text = (els.suggestText.value || '').trim()
    if (text.length < 4) { toast('建议至少 4 个字'); return }
    // Android addJavascriptInterface 注入的方法必须以「对象.方法()」调用：
    // 先把方法赋给变量再独立调用会丢 this，Chromium 会抛
    // "Java bridge method can't be invoked on a non-injected object"，反馈永远提交不出去。
    const host = window.EpubEditor
    if (!host || typeof host.submitSuggestion !== 'function') { toast('请在 App 内提交建议'); return }
    els.btnSuggestSubmit.disabled = true
    els.suggestMsg.textContent = '提交中…'
    // Android 桥同步返回字符串，PC 桥（ipcRenderer.invoke）返回 Promise：统一 await 兼容
    setTimeout(async () => {
      try {
        const r = await Promise.resolve(host.submitSuggestion(text, els.suggestContact.value || ''))
        if (r === 'ok') {
          els.suggestText.value = ''
          els.suggestContact.value = ''
          els.suggestMsg.textContent = '提交成功，感谢反馈！'
        } else {
          els.suggestMsg.textContent = r || '提交失败，请稍后再试'
        }
      } catch (e) {
        els.suggestMsg.textContent = '提交失败：' + (e.message || e)
      } finally {
        els.btnSuggestSubmit.disabled = false
      }
    }, 50)
  }

  els.btnBackups.addEventListener('click', () => { switchBackupTab('version'); openBackupSheet() })
  els.btnCloseBackup.addEventListener('click', closeBackupSheet)
  els.backupMask.addEventListener('click', closeBackupSheet)
  if (els.btnCloseDiff) els.btnCloseDiff.addEventListener('click', closeDiffSheet)
  if (els.diffMask) els.diffMask.addEventListener('click', closeDiffSheet)
  els.tabVersion.addEventListener('click', () => switchBackupTab('version'))
  els.tabLibrary.addEventListener('click', () => switchBackupTab('library'))
  els.btnBackupExport.addEventListener('click', doBackupExport)
  els.btnBackupImport.addEventListener('click', () => els.restoreInput.click())
  els.restoreInput.addEventListener('change', (e) => doBackupImport(e.target.files[0]))
  // 意见反馈
  if (els.btnSuggest) {
    els.btnSuggest.addEventListener('click', openSuggestSheet)
    els.btnCloseSuggest.addEventListener('click', closeSuggestSheet)
    els.suggestMask.addEventListener('click', closeSuggestSheet)
    els.btnSuggestSubmit.addEventListener('click', submitSuggestion)
  }
  // 导出预览
  if (els.previewSheet) {
    els.btnClosePreview.addEventListener('click', closePreview)
    els.previewMask.addEventListener('click', closePreview)
    els.btnPreviewBack.addEventListener('click', closePreview)
    els.btnPreviewConfirm.addEventListener('click', performExport)
    if (els.previewJump) {
      els.previewJump.addEventListener('change', () => {
        const i = Number(els.previewJump.value)
        if (!Number.isFinite(i) || !els.previewFrame || !els.previewFrame.contentDocument) return
        const sections = els.previewFrame.contentDocument.querySelectorAll('.chapter')
        if (sections[i]) sections[i].scrollIntoView({ behavior: 'smooth' })
      })
    }
    if (els.previewSkip) {
      try { els.previewSkip.checked = localStorage.getItem('wzgf-skip-preview') === '1' } catch { /* ignore */ }
      els.previewSkip.addEventListener('change', () => {
        try { localStorage.setItem('wzgf-skip-preview', els.previewSkip.checked ? '1' : '0') } catch { /* ignore */ }
      })
    }
  }
  // 敏感词检测
  if (els.btnTools) {
    els.btnTools.addEventListener('click', openToolsSheet)
    els.btnCloseTools.addEventListener('click', closeToolsSheet)
    els.toolsMask.addEventListener('click', closeToolsSheet)
    els.btnSensitiveAdd.addEventListener('click', addCustomWord)
    els.sensitiveInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addCustomWord() }
    })
    if (els.sensitiveBuiltin) els.sensitiveBuiltin.addEventListener('change', runSensitiveScan)
    els.btnSensitiveScan.addEventListener('click', runSensitiveScan)
  }
  // 回收站
  els.btnTrash.addEventListener('click', openTrashSheet)
  els.btnCloseTrash.addEventListener('click', closeTrashSheet)
  els.trashMask.addEventListener('click', closeTrashSheet)
  els.btnTrashEmpty.addEventListener('click', async () => {
    if (!confirm('清空回收站？里面的文档将永久删除，不可恢复。')) return
    const n = await db.emptyTrash()
    renderTrashList()
    toast(`已清空 ${n} 篇`)
  })
  // EPUB 合并
  els.btnMergeEpub.addEventListener('click', () => els.mergeInput.click())
  els.mergeInput.addEventListener('change', (e) => handleMergeEpub(e.target.files))
  // 查找替换
  els.btnFind.addEventListener('click', toggleSearch)
  // 书籍管理（大纲/图片/信息/元数据）
  if (els.statToc) {
    els.statToc.addEventListener('click', openTocSheet)
    els.btnCloseToc.addEventListener('click', closeTocSheet)
    els.tocMask.addEventListener('click', closeTocSheet)
    if (els.btnOutlineAdd) els.btnOutlineAdd.addEventListener('click', addChapter)
    if (els.btnOutlineAddVol) els.btnOutlineAddVol.addEventListener('click', addVolume)
    if (els.btnOutlineDetect) els.btnOutlineDetect.addEventListener('click', detectChapters)
    if (els.btnOutlineRenumber) els.btnOutlineRenumber.addEventListener('click', renumberOutline)
    if (els.tabOutline) els.tabOutline.addEventListener('click', () => switchBookTab('outline'))
    if (els.tabImages) els.tabImages.addEventListener('click', () => switchBookTab('images'))
    if (els.btnImageAdd) els.btnImageAdd.addEventListener('click', () => pickImage({ type: 'add' }))
    if (els.btnCoverAdd) els.btnCoverAdd.addEventListener('click', () => pickImage({ type: 'cover' }))
    if (els.imageInput) els.imageInput.addEventListener('change', () => addImageFromFile(els.imageInput.files && els.imageInput.files[0]))
    if (els.viewerReplace) els.viewerReplace.addEventListener('click', () => {
      if (viewerName) pickImage({ type: 'replace', name: viewerName })
    })
    if (els.viewerDelete) els.viewerDelete.addEventListener('click', () => {
      const name = viewerName
      closeImageViewer()
      if (name) deleteImage(name)
    })
    if (els.viewerClose) els.viewerClose.addEventListener('click', closeImageViewer)
    if (els.viewerMask) els.viewerMask.addEventListener('click', (e) => {
      if (e.target === els.viewerMask) closeImageViewer()
    })
    if (els.metaCover) els.metaCover.addEventListener('change', () => {
      state.currentMeta = { ...(state.currentMeta || {}), cover: els.metaCover.value }
      state.dirty = true
      saveCurrent(true)
    })
    if (els.tabInfo) els.tabInfo.addEventListener('click', () => switchBookTab('info'))
    if (els.tabMeta) els.tabMeta.addEventListener('click', () => switchBookTab('meta'))
    if (els.tabSnippets) els.tabSnippets.addEventListener('click', () => switchBookTab('snippets'))
    if (els.btnSnippetAdd) els.btnSnippetAdd.addEventListener('click', addSnippet)
    if (els.snippetInput) els.snippetInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addSnippet() }
    })
    if (els.btnMetaSave) els.btnMetaSave.addEventListener('click', saveMeta)
  }
  // 码字目标
  if (els.statGoal) {
    els.statGoal.addEventListener('click', openGoalSheet)
    els.btnCloseGoal.addEventListener('click', closeGoalSheet)
    els.goalMask.addEventListener('click', closeGoalSheet)
    els.btnGoalSave.addEventListener('click', saveGoalTarget)
    els.goalInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveGoalTarget() }
    })
  }
  // Android「用其他应用打开」：原生把文件复制进缓存后发 fileOpened 事件。
  // 事件只当通知——冷启动时它早于本监听器，带数据的事件会永久丢失。
  // 数据统一由 JS 用 takePendingFile() 拉取并消费，取走即清空，天然去重。
  const pullPending = async () => {
    const bridge = window.EpubEditor
    if (!bridge || typeof bridge.takePendingFile !== 'function') return
    try {
      const raw = bridge.takePendingFile()
      if (!raw) return
      await openExternalFile(JSON.parse(raw))
    } catch { /* 无待打开文件或桥接未就绪 */ }
  }
  window.addEventListener('fileOpened', () => { pullPending() })
  pullPending() // 冷启动兜底：事件先于 JS 注册时靠这一句补上
  // PC 拖拽导入：必须全局 preventDefault，否则 Chromium 会用 file:// 导航替换页面（白屏）
  let dragDepth = 0
  const resetDrag = () => { dragDepth = 0; document.body.classList.remove('file-drag') }
  const draggingFiles = (e) => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'))
  document.addEventListener('dragenter', (e) => {
    e.preventDefault()
    if (!draggingFiles(e)) return
    dragDepth++
    document.body.classList.add('file-drag')
  })
  document.addEventListener('dragover', (e) => {
    e.preventDefault()
    // 只在拖文件时指定 copy；拖编辑器内选中的文本时不要覆盖 CodeMirror 的 move
    if (e.dataTransfer && draggingFiles(e)) e.dataTransfer.dropEffect = 'copy'
  })
  document.addEventListener('dragleave', (e) => {
    e.preventDefault()
    if (dragDepth > 0 && --dragDepth === 0) resetDrag()
  })
  document.addEventListener('drop', (e) => {
    e.preventDefault()
    resetDrag()
    const files = e.dataTransfer && e.dataTransfer.files
    if (!files || !files.length || readOnlyBlock()) return
    handleFiles(files)
  })
  window.addEventListener('dragend', resetDrag)
  window.addEventListener('blur', resetDrag)

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) {
      e.preventDefault()
      e.returnValue = ''
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.dirty) saveCurrent(true)
  })
}

async function boot() {
  if (localStorage.getItem('wzgf-theme') === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark')
    els.btnTheme.textContent = '☀️'
  }
  initEditor()
  bindEvents()
  updateFontSizeUI()
  try { await db.clearExpiredTrash() } catch { /* ignore */ }
  updateGoalUI()
  const docs = await db.listDocs()
  if (docs.length) await openDoc(docs[0].id)
  else await newDoc()
  updateStats()
  updateTocButton()
  try {
    const cfg = await nasApi('nas-config')
    nasReady = !!cfg.enabled
    if (nasReady) document.querySelectorAll('.menu-nas').forEach(el => el.classList.remove('hidden'))
  } catch { /* 非飞牛端无此接口，按钮保持隐藏 */ }
  // Android 原生层可绕开 CORS，显示 WebDAV 入口
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    document.querySelectorAll('.menu-webdav').forEach(el => el.classList.remove('hidden'))
  }
}

boot()
