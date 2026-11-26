// 在线更新构建辅助：version.json 是版本号唯一真源。
//   node build-update.mjs sync     —— 打包前把 code/name 写进 build.gradle
//   node build-update.mjs publish  —— 打包后算 APK SHA-256，生成 publish/update.json + 复制 APK
// 用法：一键打包APK.bat 会在 gradle 前后各调用一次。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const V = JSON.parse(fs.readFileSync(path.join(HERE, 'version.json'), 'utf8'))
const mode = process.argv[2]

if (!V.code || !V.name) {
  console.error('version.json 缺少 code / name')
  process.exit(1)
}

function syncGradle() {
  const gradle = path.join(HERE, 'android', 'app', 'build.gradle')
  let text = fs.readFileSync(gradle, 'utf8')
  const before = text
  text = text.replace(/versionCode\s+\d+/, `versionCode ${V.code}`)
  text = text.replace(/versionName\s+"[^"]*"/, `versionName "${V.name}"`)
  if (text !== before) fs.writeFileSync(gradle, text, 'utf8')
  const ok = text.includes(`versionCode ${V.code}`) && text.includes(`versionName "${V.name}"`)
  if (!ok) {
    console.error('同步 build.gradle 版本号失败')
    process.exit(1)
  }
  console.log(`版本号已同步：code ${V.code} / ${V.name}`)
}

function publish() {
  const apk = path.join(HERE, 'EPUB编辑器.apk')
  if (!fs.existsSync(apk)) {
    console.error('找不到 EPUB编辑器-debug.apk，请先完成打包')
    process.exit(1)
  }
  const pubDir = path.join(HERE, 'publish')
  fs.mkdirSync(pubDir, { recursive: true })
  const pubApk = path.join(pubDir, 'EpubEditor.apk')
  fs.copyFileSync(apk, pubApk)

  const buf = fs.readFileSync(pubApk)
  const sha = crypto.createHash('sha256').update(buf).digest('hex')

  const manifest = {
    code: Number(V.code),
    name: String(V.name),
    notes: String(V.notes || ''),
    url: String(V.download_url),
    sha256: sha,
    fallback_url: String(V.fallback_url || ''),
    min_android: Number(V.min_android || 22),
    force: V.force === undefined ? true : Boolean(V.force),
  }
  // 无 BOM：org.json.JSONObject 不接受开头 U+FEFF
  fs.writeFileSync(path.join(pubDir, 'update.json'), JSON.stringify(manifest), 'utf8')

  console.log(`已生成 publish/update.json 与 publish/EpubEditor.apk (${buf.length} 字节)`)
  console.log(`sha256: ${sha}`)
  console.log(`code ${manifest.code} / ${manifest.name} / force=${manifest.force}`)
  console.log('发版：先跑 node publish-gitee.mjs 上传 APK 到 Gitee，再把 publish/update.json 传到 PythonAnywhere 的 ~/epub_update/。')
}

if (mode === 'sync') syncGradle()
else if (mode === 'publish') publish()
else {
  console.error('用法：node build-update.mjs sync | publish')
  process.exit(1)
}
