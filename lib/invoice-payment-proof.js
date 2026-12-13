import { randomUUID } from 'node:crypto'
import { FILE_LIMITS, readAndValidateFile } from './client-request-files.js'
import { ValidationError } from './errors.js'

export const PAYMENT_PROOF_MAX_BYTES = FILE_LIMITS.MAX_BYTES
const PROOF_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'pdf'])

export async function validatePaymentProof(file) {
  if (file == null || (file.name === '' && file.size === 0)) return null
  const proof = await readAndValidateFile(file)
  if (!PROOF_EXTENSIONS.has(proof.ext)) throw new ValidationError('Upload a PNG, JPG, or PDF payment proof.')
  return proof
}

export async function uploadPaymentProof(proof) {
  const { default: cloudinary } = await import('./cloudinary.js')
  const proofPublicId = `invoice-payment-proofs/${randomUUID()}.${proof.ext}`
  const uploaded = await new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      type: 'authenticated', resource_type: 'raw', public_id: proofPublicId,
      overwrite: false, timeout: 12_000,
    }, (error, result) => error ? reject(error) : resolve(result))
    stream.end(proof.buffer)
  })
  if (uploaded?.type !== 'authenticated' || uploaded.resource_type !== 'raw' || uploaded.public_id !== proofPublicId) {
    throw new Error('Cloudinary did not confirm authenticated proof storage.')
  }
  return { proofPublicId, proofExtension: proof.ext }
}

export async function removeUnattachedPaymentProof(proofPublicId) {
  const { default: cloudinary } = await import('./cloudinary.js')
  await cloudinary.uploader.destroy(proofPublicId, { type: 'authenticated', resource_type: 'raw', timeout: 5000 })
}

export async function fetchPaymentProof({ proofPublicId, proofExtension }) {
  if (!PROOF_EXTENSIONS.has(proofExtension) ||
    !/^invoice-payment-proofs\/[a-f0-9-]{36}\.(?:jpg|jpeg|png|pdf)$/.test(proofPublicId)) return null
  const { default: cloudinary } = await import('./cloudinary.js')
  const url = cloudinary.url(proofPublicId, {
    type: 'authenticated', resource_type: 'raw', sign_url: true, secure: true,
  })
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000) })
  return response.ok && response.body ? response.body : null
}
