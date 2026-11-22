// L2：打包期生成 Integrity.java（官方签名指纹 + assets 文件 SHA-256）。
// 未配置 release 密钥时写入 DEV 常量，开发构建自动跳过校验，不会把自己锁死。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PROPS = path.join(HERE, 'android', 'local.properties')
const ASSETS = path.join(HERE, 'android', 'app', 'src', 'main', 'assets')
const OUT = path.join(HERE, 'android', 'app', 'src', 'main', 'java', 'com', 'epub', 'editor', 'Integrity.java')
const KEYTOOL = 'D:/Android/jdk-17/bin/keytool.exe'

const props = {}
if (fs.existsSync(PROPS)) {
  for (const line of fs.readFileSync(PROPS, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*(.*?)\s*$/)
    if (m && !line.trim().startsWith('#')) props[m[1]] = m[2].replace(/\\:/g, ':')
  }
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')

let sig = 'DEV'
try {
  if (!props['epub.keystore.file']) throw new Error('未配置密钥')
  const pem = execFileSync(KEYTOOL, [
    '-exportcert', '-rfc',
    '-alias', props['epub.key.alias'],
    '-keystore', props['epub.keystore.file'],
    '-storepass', props['epub.keystore.password'],
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  const der = Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64')
  sig = sha(der)
} catch (e) {
  console.log('L2：未配置 release 密钥 → DEV 常量（本次构建跳过完整性校验）')
}

const entries = []
function walk(dir, rel = '') {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(dir, e.name)
    const key = rel ? rel + '/' + e.name : e.name
    if (e.isDirectory()) walk(abs, key)
    else if (e.isFile()) entries.push('assets/' + key + ':' + sha(fs.readFileSync(abs)))
  }
}
if (!fs.existsSync(ASSETS)) {
  console.error('找不到 android/app/src/main/assets，请先 npx cap sync android')
  process.exit(1)
}
walk(ASSETS)

const src = `package com.epub.editor;

/** 打包期由 build-integrity.mjs 生成，请勿手改。DEV = 开发构建，跳过校验。 */
public final class Integrity {
    private Integrity() {}

    public static final String SIGNATURE_SHA256 = "${sig}";
    public static final String ASSET_HASHES = "${entries.join(';')}";

    public static boolean enabled() {
        return !"DEV".equals(SIGNATURE_SHA256);
    }
}
`
fs.writeFileSync(OUT, src, 'utf8')
console.log(`L2：Integrity.java 已写入（签名 ${sig.slice(0, 12)}…，${entries.length} 个资源）`)
