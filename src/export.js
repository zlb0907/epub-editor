// 导出统一入口：
// - 原生（Android）：把文件写到 App 缓存目录，调系统分享面板，用户自己选择「保存到文件/网盘/微信」
// - Web（预览）：回退到浏览器下载
import { Capacitor } from '@capacitor/core'
import { Filesystem, Directory } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { downloadBlob, safeName } from './formats.js'

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result || ''
      // 去掉 data:<mime>;base64, 前缀
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(blob)
  })
}

/**
 * 导出文件。
 * @param {Blob} blob 文件内容
 * @param {string} filename 文件名（含扩展名）
 * @returns {Promise<{mode:'share'|'download', filename:string, cancelled?:boolean}>}
 */
export async function exportFile(blob, filename) {
  filename = safeName(filename)
  if (Capacitor.isNativePlatform()) {
    return shareNative(blob, filename)
  }
  downloadBlob(blob, filename)
  return { mode: 'download', filename }
}

async function shareNative(blob, filename) {
  // 写到一个固定子目录，文件名即用户看到的名字
  const dirPath = 'exports'
  const path = `${dirPath}/${filename}`
  try {
    await Filesystem.mkdir({ path: dirPath, directory: Directory.Cache, recursive: true })
  } catch (e) {
    // 目录可能已存在，忽略
  }
  const base64 = await blobToBase64(blob)
  const { uri } = await Filesystem.writeFile({
    path,
    data: base64,
    directory: Directory.Cache,
    // 不传 encoding → 按 base64 写入（二进制安全，EPUB/TXT 都适用）
  })
  // 优先用 Filesystem 返回的 uri；再尝试 getUri 兜底
  let shareUri = uri
  if (!shareUri) {
    const got = await Filesystem.getUri({ path, directory: Directory.Cache })
    shareUri = got.uri
  }
  try {
    await Share.share({
      title: filename,
      text: filename,
      files: [shareUri],
      dialogTitle: `保存或分享「${filename}」`,
    })
    return { mode: 'share', filename }
  } catch (e) {
    // 用户主动取消系统分享面板，不算失败
    const msg = String(e && e.message || e || '')
    if (/cancel|取消|abort/i.test(msg)) {
      return { mode: 'share', filename, cancelled: true }
    }
    throw e
  }
}
