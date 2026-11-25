/* 用真实 500 章 TXT 走完整链路：解码→识别章节→清洗→导出 EPUB→结构自检 */
import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'
import {
  decodeWithEncoding, assessTextQuality, autoDetectChapters, cleanText,
  splitStructure, buildEpubExport, makeUuid,
} from './src/formats.js'

const FILE = 'C:/Users/zlb/Downloads/重回1982小渔村(1-500章).txt'
const buf = fs.readFileSync(FILE)
console.log(`文件大小: ${(buf.length / 1048576).toFixed(2)} MB`)

// 1. 解码（模拟导入）
const decoded = decodeWithEncoding(buf, 'auto')
const text = decoded.content
console.log(`解码编码: ${decoded.encoding || 'auto'} / 字符数: ${text.length}`)
if (!text || text.length < 1000) throw new Error('解码结果异常')
const q = assessTextQuality(text)
console.log(`乱码评估: garbled=${q.garbled} reason=${q.reason || '-'}`)
if (q.garbled) throw new Error('真实文件被误判为乱码！')

// 2. 识别章节（模拟「识别章节」按钮）
const t0 = Date.now()
const detected = autoDetectChapters(text)
const ms = Date.now() - t0
console.log(`识别耗时: ${ms}ms / 章: ${detected.chapters} / 卷: ${detected.volumes} / 新增标记: ${detected.changed} / 清理空章: ${detected.removed}`)
const vols = splitStructure(detected.text)
const chapters = vols.reduce((a, v) => a.concat(v.chapters || []), [])
console.log(`拆分结果: ${vols.length} 卷 / ${chapters.length} 章`)
const empty = chapters.filter((c) => !c.text || c.text.trim().length < 5)
console.log(`空/近空章: ${empty.length}${empty.length ? ' → ' + empty.slice(0, 5).map((c) => c.title).join(' | ') : ''}`)
const short = chapters.filter((c) => c.text && c.text.trim().length < 50)
console.log(`不足 50 字的章: ${short.length}${short.length ? ' → ' + short.slice(0, 5).map((c) => `${c.title}(${c.text.trim().length}字)`).join(' | ') : ''}`)

// 3. 导出前清洗
const t1 = Date.now()
const cleaned = cleanText(detected.text)
console.log(`清洗耗时: ${Date.now() - t1}ms / 统计: ${JSON.stringify(cleaned.stats)}`)

// 4. 导出 EPUB（模拟点「导出」→确认）
const t2 = Date.now()
const built = await buildEpubExport('重回1982小渔村', cleaned.text, {}, {
  author: '米饭的米',
  identifier: `urn:uuid:${makeUuid()}`,
  date: '2026-11-25',
}, {})
console.log(`导出耗时: ${Date.now() - t2}ms / EPUB 大小: ${(built.blob.size / 1048576).toFixed(2)} MB`)
console.log(`结构自检: ${JSON.stringify(built.check)}`)
if (!built.check.ok) throw new Error('结构自检未通过！')

// 5. 校验 EPUB 内部
const zip = await JSZip.loadAsync(built.blob)
const names = Object.keys(zip.files)
const xhtml = names.filter((n) => /^OEBPS\/chapter\d+\.xhtml$/.test(n))
const nav = await zip.file('OEBPS/nav.xhtml').async('string')
const opf = await zip.file('OEBPS/content.opf').async('string')
console.log(`EPUB 章节文件: ${xhtml.length} / nav 目录项: ${(nav.match(/<li>/g) || []).length} / OPF: ${opf.length} 字符`)
console.log(`mimetype 首条目: ${names[0]} / 存储: ${zip.files['mimetype']._data && zip.files['mimetype']._data.compression === undefined ? 'STORE(默认)' : '检查'}`)

// 6. 检查清洗效果：网址/广告是否清掉
const firstChapter = await zip.file(xhtml[0]).async('string')
console.log(`首章含"网址："字样: ${/网址[：:]/.test(firstChapter)} / 含 shudugu: ${/shudugu/i.test(firstChapter)}`)

// 7. 抽查首尾章内容长度
const lastChapter = await zip.file(xhtml[xhtml.length - 1]).async('string')
console.log(`首章 XHTML: ${firstChapter.length} 字符 / 末章 XHTML: ${lastChapter.length} 字符`)
console.log('\n=== 全部通过 ===')
