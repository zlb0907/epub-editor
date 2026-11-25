// 验证 qiushu_app.py 的 EPUB 更新入口已改为 R2 跳板（子进程跑 Python，隔离数据目录）
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PY = `
import os, sys, json
from flask import Flask
sys.path.insert(0, sys.argv[1])
from qiushu_app import bp
app = Flask(__name__)
app.register_blueprint(bp)
c = app.test_client()
out = {}
for url in ['/epub/update.json', '/epub/EpubEditor.apk', '/epub/']:
    r = c.get(url)
    out[url] = {'status': r.status_code, 'location': r.headers.get('Location', ''),
                'cache': r.headers.get('Cache-Control', ''),
                'body': r.get_data(as_text=True)[:400]}
print('__RESULT__' + json.dumps(out))
`
const tmp = mkdtempSync(path.join(os.tmpdir(), 'epub-r2test-'))
let raw
try {
  raw = execFileSync('python', ['-c', PY, path.join(HERE, 'publish')], {
    env: { ...process.env, QIUSHU_DATA_DIR: tmp }, encoding: 'utf8', timeout: 60000,
  })
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
const line = raw.split('\n').find((l) => l.startsWith('__RESULT__'))
if (!line) { console.error(raw); process.exit(1) }
const result = JSON.parse(line.slice('__RESULT__'.length))

let pass = 0, fail = 0
const check = (name, ok, extra = '') => {
  if (ok) { pass++; console.log('  PASS ' + name) }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' → ' + extra : '')) }
}

console.log('== R2 跳板路由 ==')
for (const [url, want] of [
  ['/epub/update.json', 'https://666032.xyz/epub/update.json'],
  ['/epub/EpubEditor.apk', 'https://666032.xyz/epub/EpubEditor.apk'],
]) {
  const r = result[url]
  check(`${url} 返回 302`, r.status === 302, String(r.status))
  check(`${url} Location 指向 R2`, r.location === want, r.location)
  check(`${url} 禁缓存`, r.cache.includes('no-store'), r.cache)
}
const page = result['/epub/']
check('/epub/ 下载页指向 R2 APK', page.body.includes('https://666032.xyz/epub/EpubEditor.apk'), page.body)
check('/epub/ 下载页禁缓存', page.cache.includes('no-store'), page.cache)

console.log(`\n结果：${pass} PASS / ${fail} FAIL`)
process.exit(fail ? 1 : 0)
