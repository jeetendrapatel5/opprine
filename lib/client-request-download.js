import { NotFoundError } from './errors.js'

export function safeDownloadName(name, fallback = 'attachment') {
  const cleaned = (name ?? '').replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').trim().replace(/[. ]+$/, '')
  if (!cleaned) return fallback
  // These names cannot be extracted as regular files on Windows.
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned
}

export const requestZipName = (title) => `${safeDownloadName(title, 'Client request')}.zip`

export function attachmentDisposition(name) {
  const filename = safeDownloadName(name)
  const fallback = filename.replace(/[^ -~]/g, '_')
  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`
}

export function cloudinaryUploadUrl(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.origin !== 'https://res.cloudinary.com' || url.username || url.password || url.search || url.hash) return null
    if (!/^\/[\w-]+\/(?:image|raw)\/upload\/.+/.test(url.pathname)) return null
    return url.href
  } catch {
    return null
  }
}

export async function openRequestAttachment(file, signal, fetchAsset = fetch) {
  const url = cloudinaryUploadUrl(file?.fileUrl)
  if (!url) throw new NotFoundError('This attachment is unavailable.')
  const response = await fetchAsset(url, { redirect: 'error', cache: 'no-store', signal })
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel()
    throw new Error('Could not retrieve the attachment.')
  }
  return response.body
}
