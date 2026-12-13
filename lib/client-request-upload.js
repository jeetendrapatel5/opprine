import { formatSize } from '../components/dashboard/requests/request-format.js'

// Inclusive of multipart headers. Each HTTP request must fit under Vercel's cap.
export const UPLOAD_PART_BYTES = 4 * 1024 * 1024

export const totalFileBytes = (files) => files.reduce((total, file) => total + file.size, 0)

export function uploadSizeError(total, limit) {
  const selected = formatSize(total)
  const allowed = formatSize(limit)
  if (selected === allowed) {
    return `The selected files total ${total.toLocaleString('en-US')} bytes. The maximum is ${limit.toLocaleString('en-US')} bytes.`
  }
  return `The selected files total ${selected}. The maximum is ${allowed}.`
}

export function getExtension(fileName) {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : ''
}

export async function sendRequestFiles(post, url, files) {
  const form = new FormData()
  for (const file of files) form.append('file', file)

  const serialized = new Response(form)
  const body = await serialized.blob()
  const headers = { 'Content-Type': serialized.headers.get('content-type') }
  if (body.size <= UPLOAD_PART_BYTES) return post(url, body, { headers })

  const uploadId = crypto.randomUUID()
  for (let offset = 0; offset < body.size; offset += UPLOAD_PART_BYTES) {
    const end = Math.min(offset + UPLOAD_PART_BYTES, body.size)
    await post(url, body.slice(offset, end), {
      headers,
      params: { uploadId, offset, final: end === body.size ? '1' : '0' },
    })
  }
}
