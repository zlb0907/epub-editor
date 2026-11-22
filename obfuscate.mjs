// L3：对 Vite 产物做 JS 混淆。只混淆应用主包；web-*.js 是 Capacitor 插件块，
// 它们 import 主包的导出名，必须保持原样，否则跨块引用会断。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JavaScriptObfuscator from 'javascript-obfuscator'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ASSETS = path.join(HERE, 'dist', 'assets')
if (!fs.existsSync(ASSETS)) {
  console.error('找不到 dist/assets，请先 npm run build')
  process.exit(1)
}

const files = fs.readdirSync(ASSETS).filter((f) => f.endsWith('.js'))
// 从所有文件的 export{...} 里收集导出名，加入 reservedNames，防止跨块 import 失效
const reserved = new Set(['window', 'document', 'navigator', 'Capacitor', 'console'])
for (const f of files) {
  const src = fs.readFileSync(path.join(ASSETS, f), 'utf8')
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim()
      if (/^[\w$]+$/.test(name)) reserved.add(name)
    }
  }
}

let changed = 0
for (const f of files) {
  if (f.startsWith('web-')) continue
  const p = path.join(ASSETS, f)
  const src = fs.readFileSync(p, 'utf8')
  const out = JavaScriptObfuscator.obfuscate(src, {
    compact: true,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 0.25,
    deadCodeInjection: false,
    identifierNamesGenerator: 'hexadecimal',
    renameGlobals: false,
    reservedNames: [...reserved],
    selfDefending: false,
    stringArray: true,
    stringArrayEncoding: ['base64'],
    stringArrayThreshold: 0.5,
    transformObjectKeys: false,
    unicodeEscapeSequence: false,
  }).getObfuscatedCode()
  fs.writeFileSync(p, out, 'utf8')
  changed++
}
console.log(`L3：混淆完成 ${changed} 个文件，保留 ${reserved.size} 个跨块导出名`)
