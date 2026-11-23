/* V1.17 敏感词检测单测（纯函数，无需浏览器） */
import assert from 'node:assert/strict'
import {
  BUILTIN_WORDS, lineOf, collectWords, scanSensitive,
} from './src/sensitive.js'

let pass = 0
let fail = 0
function check(name, fn) {
  try { fn(); pass++; console.log(`✓ ${name}`) }
  catch (e) { fail++; console.log(`✗ ${name}\n  ${e.message}`) }
}

check('内置词表非空且带分类', () => {
  assert.ok(BUILTIN_WORDS.length >= 20)
  assert.ok(BUILTIN_WORDS.every((w) => w.word && w.category))
})

check('lineOf 正确计算行号', () => {
  assert.equal(lineOf('a\nb\nc', 0), 1)
  assert.equal(lineOf('a\nb\nc', 2), 2)
  assert.equal(lineOf('a\nb\nc', 4), 3)
})

check('collectWords 去空去重且大小写不敏感', () => {
  const words = collectWords({ builtin: false, custom: [' 广告 ', '广告', '', 'VIP', 'vip'] })
  assert.deepEqual(words.map((w) => w.word), ['广告', 'VIP'])
  assert.equal(words[0].category, '自定义')
})

check('collectWords 关内置时不返回内置词', () => {
  const words = collectWords({ builtin: false, custom: [] })
  assert.equal(words.length, 0)
  assert.ok(collectWords({ builtin: true, custom: [] }).length > 0)
})

check('scanSensitive 命中内置词并给出次数与行号', () => {
  const hits = scanSensitive('这段有赌博内容。\n还有赌博和博彩。', { builtin: true, custom: [] })
  const gambling = hits.find((h) => h.word === '赌博')
  assert.ok(gambling, '应命中"赌博"')
  assert.equal(gambling.count, 2)
  assert.equal(gambling.positions[0].line, 1)
  assert.equal(gambling.positions[1].line, 2)
})

check('scanSensitive 命中自定义词且大小写不敏感', () => {
  const hits = scanSensitive('联系 VIP vip 购买', { builtin: false, custom: ['VIP'] })
  assert.equal(hits.length, 1)
  assert.equal(hits[0].count, 2)
  assert.equal(hits[0].category, '自定义')
})

check('scanSensitive 无命中返回空数组', () => {
  assert.deepEqual(scanSensitive('纯正常文字内容', { builtin: true, custom: [] }), [])
})

check('scanSensitive 结果按次数降序', () => {
  const hits = scanSensitive('赌博 赌博 赌博 博彩', { builtin: true, custom: [] })
  assert.equal(hits[0].word, '赌博')
  assert.equal(hits[0].count, 3)
  assert.equal(hits[1].count, 1)
})

check('scanSensitive 空文本与 null 不抛错', () => {
  assert.deepEqual(scanSensitive('', { builtin: true }), [])
  assert.deepEqual(scanSensitive(null, {}), [])
})

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
