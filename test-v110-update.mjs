// V1.10 在线更新：纯 Node 校验（构建产物 + 门禁决策规则 + 源码一致性）
// 门禁决策用与 MainActivity.java 相同的判定，逐条断言，防止改版本时漏改。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
let pass = 0, fail = 0
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('  OK  ' + name) }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  → ' + detail : '')) }
}

// 与 Java startupUpdateCheck 等价的门禁决策
function shouldForce(j, localCode) {
  try {
    const remote = Number(j.code) || 0
    const force = j.force !== undefined ? Boolean(j.force) : true
    const url = String(j.url || '')
    const sha = String(j.sha256 || '')
    if (!force || remote <= localCode) return false
    if (!url.startsWith('https://') || sha.length < 64) return false
    return true
  } catch { return false }
}

console.log('\n== 1. 版本真源与产物一致性 ==')
const V = JSON.parse(fs.readFileSync(path.join(HERE, 'version.json'), 'utf8'))
const gradle = fs.readFileSync(path.join(HERE, 'android/app/build.gradle'), 'utf8')
check('build.gradle versionCode = version.json.code', gradle.includes(`versionCode ${V.code}`))
check('build.gradle versionName = version.json.name', gradle.includes(`versionName "${V.name}"`))
check('code 已升到 2 以上', V.code >= 2, String(V.code))
check('force 为 true', V.force === true, String(V.force))

const manifestPath = path.join(HERE, 'publish', 'update.json')
check('publish/update.json 已生成', fs.existsSync(manifestPath))
if (fs.existsSync(manifestPath)) {
  const raw = fs.readFileSync(manifestPath)
  check('清单无 UTF-8 BOM', !(raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF))
  const m = JSON.parse(raw.toString('utf8'))
  check('清单 code 与真源一致', m.code === V.code)
  check('清单 force 与真源一致', m.force === V.force)
  check('清单 url 为 https', /^https:\/\//.test(m.url))
  check('清单 sha256 为 64 位', /^[0-9a-f]{64}$/.test(m.sha256))
  const apk = path.join(HERE, 'publish', 'EpubEditor.apk')
  if (fs.existsSync(apk)) {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(apk)).digest('hex')
    check('清单 sha256 与 APK 实际一致', sha === m.sha256, sha)
  } else check('publish/EpubEditor.apk 存在', false)
}

console.log('\n== 2. 源码接线 ==')
const mainSrc = fs.readFileSync(path.join(HERE, 'android/app/src/main/java/com/epub/editor/MainActivity.java'), 'utf8')
const manifestXml = fs.readFileSync(path.join(HERE, 'android/app/src/main/AndroidManifest.xml'), 'utf8')
const filePaths = fs.readFileSync(path.join(HERE, 'android/app/src/main/res/xml/file_paths.xml'), 'utf8')
check('Java UPDATE_URL 指向 /epub/update.json',
  mainSrc.includes('https://soshu.pythonanywhere.com/epub/update.json'))
check('Java 用 androidx FileProvider 的 apk_update 路径',
  mainSrc.includes('content://com.epub.editor.fileprovider/apk_update/update.apk'))
check('Java 有不可取消弹窗', mainSrc.includes('setCancelable(false)') && mainSrc.includes('setCanceledOnTouchOutside(false)'))
check('Java 拦截返回键', mainSrc.includes('KEYCODE_BACK') && mainSrc.includes('finishAffinity'))
check('Java 校验 SHA-256', mainSrc.includes('SHA-256') && mainSrc.includes('equalsIgnoreCase(got)'))
check('Java 处理未知来源权限', mainSrc.includes('ACTION_MANAGE_UNKNOWN_APP_SOURCES') && mainSrc.includes('canRequestPackageInstalls'))
check('Java onResume 续装 + 门恢复', /onResume[\s\S]*pendingInstall[\s\S]*forceUpdate/.test(mainSrc))
check('Manifest 声明 REQUEST_INSTALL_PACKAGES', manifestXml.includes('REQUEST_INSTALL_PACKAGES'))
check('file_paths.xml 声明 apk_update → apk/', /files-path[^>]*apk_update[^>]*path="apk\/"/.test(filePaths))

console.log('\n== 3. 门禁决策规则 ==')
const good = { code: 2, force: true, url: 'https://soshu.pythonanywhere.com/epub/EpubEditor.apk', sha256: 'a'.repeat(64) }
check('远程更新 + 本机旧 → 强制', shouldForce(good, 1) === true)
check('版本相等 → 不强制', shouldForce(good, 2) === false)
check('远程更旧 → 不强制', shouldForce({ ...good, code: 1 }, 2) === false)
check('force=false → 不强制', shouldForce({ ...good, force: false }, 1) === false)
check('force 缺省默认 true', shouldForce({ code: 2, url: good.url, sha256: good.sha256 }, 1) === true)
check('http 地址 → 放行（防降级劫持）', shouldForce({ ...good, url: 'http://evil/x.apk' }, 1) === false)
check('sha256 太短 → 放行（占位清单）', shouldForce({ ...good, sha256: 'abc' }, 1) === false)
check('损坏清单 {} → 放行', shouldForce({}, 1) === false)
check('null → 放行', shouldForce(null, 1) === false)
check('code 非数字 → 放行', shouldForce({ ...good, code: 'x' }, 1) === false)

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
