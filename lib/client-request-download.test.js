import test from 'node:test'
import assert from 'node:assert/strict'
import { attachmentDisposition, cloudinaryUploadUrl, openRequestAttachment, requestZipName, safeDownloadName } from './client-request-download.js'
import { streamClientRequestZip } from './client-request-zip.js'

process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test'
process.env.RESEND_API_KEY ??= 're_dummy_key_for_tests'
const { getProjectRequestDownload } = await import('./client-requests.js')

const originalUrl = 'https://res.cloudinary.com/opprine/image/upload/v1/client-portal/project/requests/logo.png'

test('downloads only follow stored Cloudinary upload URLs directly', async () => {
  for (const url of [
    null,
    'https://res.cloudinary.com.example.org/opprine/raw/upload/test.zip',
    'https://user@res.cloudinary.com/opprine/raw/upload/test.zip',
    'http://res.cloudinary.com/opprine/raw/upload/test.zip',
    'https://res.cloudinary.com/opprine/image/fetch/https://example.org/thing',
  ]) assert.equal(cloudinaryUploadUrl(url), null)

  const fakeFetch = async (url, options) => {
    assert.equal(url, originalUrl)
    assert.equal(options.redirect, 'error')
    assert.equal(options.cache, 'no-store')
    return new Response('original file')
  }
  const stream = await openRequestAttachment({ fileUrl: originalUrl }, undefined, fakeFetch)
  assert.equal(await new Response(stream).text(), 'original file')
  await assert.rejects(openRequestAttachment({ fileUrl: 'https://example.org' }, undefined, fakeFetch), { name: 'NotFoundError' })
  await assert.rejects(
    openRequestAttachment({ fileUrl: originalUrl }, undefined, () => new Response('partial', { status: 206 })),
    /Could not retrieve/,
  )
})

test('attachment headers preserve Unicode names and archive names are flat and safe', () => {
  assert.equal(
    attachmentDisposition("L'été (1).png"),
    `attachment; filename="L'_t_ (1).png"; filename*=UTF-8''L%27%C3%A9t%C3%A9%20%281%29.png`,
  )
  assert.equal(safeDownloadName('docs/../CON.pdf'), 'docs_.._CON.pdf')
  assert.equal(safeDownloadName('CON.pdf'), '_CON.pdf')
  assert.equal(requestZipName('Logos / brand'), 'Logos _ brand.zip')
})

test('ZIP stores the original bytes, Unicode names, and distinct names for duplicates', async () => {
  const files = [
    { fileName: 'Café.pdf', data: '123456789' },
    { fileName: 'CAFE\u0301.pdf', data: 'second file' },
    { fileName: '../assets.zip', data: 'archive bytes' },
  ]
  const zip = streamClientRequestZip(files, (file) => new Response(file.data).body)
  const archive = Buffer.from(await new Response(zip).arrayBuffer())
  const end = archive.length - 22
  assert.equal(archive.readUInt32LE(end), 0x06054b50)
  assert.equal(archive.readUInt16LE(end + 10), files.length)

  let cursor = archive.readUInt32LE(end + 16)
  const names = []
  for (const [index, file] of files.entries()) {
    assert.equal(archive.readUInt32LE(cursor), 0x02014b50)
    assert.equal(archive.readUInt16LE(cursor + 10), 0)
    assert.equal(archive.readUInt16LE(cursor + 8), 0x0808)
    const nameLength = archive.readUInt16LE(cursor + 28)
    names.push(archive.toString('utf8', cursor + 46, cursor + 46 + nameLength))
    const offset = archive.readUInt32LE(cursor + 42)
    const size = archive.readUInt32LE(cursor + 24)
    assert.equal(archive.readUInt32LE(offset), 0x04034b50)
    const dataStart = offset + 30 + nameLength
    assert.equal(archive.toString('utf8', dataStart, dataStart + size), file.data)
    assert.equal(archive.readUInt32LE(dataStart + size), 0x08074b50)
    if (index === 0) assert.equal(archive.readUInt32LE(cursor + 16), 0xcbf43926)
    cursor += 46 + nameLength
  }
  assert.deepEqual(names, ['Café.pdf', 'CAFE\u0301 (2).pdf', '.._assets.zip'])
  assert.equal(cursor, end)
})

test('an unavailable archive entry fails the download instead of saving an incomplete ZIP', async () => {
  const files = [{ fileName: 'first.pdf' }, { fileName: 'missing.pdf' }]
  const zip = streamClientRequestZip(files, (file) => {
    if (file === files[1]) throw new Error('Storage request failed')
    return new Response('first file').body
  })
  await assert.rejects(new Response(zip).arrayBuffer(), /Storage request failed/)
})

test('downloads check workspace and project scope and return file answers in order', async () => {
  const input = { userId: 'staff', workspaceId: 'workspace', projectId: 'project', requestId: 'request' }
  const first = { fileName: 'logo.png', fileUrl: originalUrl }
  const second = { fileName: 'brief.pdf', fileUrl: originalUrl + '.pdf' }
  const db = {
    project: {
      async findUnique({ where }) {
        assert.equal(where.id, input.projectId)
        if (where.workspaceId !== input.workspaceId) return null
        return { members: [{ role: 'CONTRIBUTOR' }], workspace: { members: [{ role: 'MEMBER' }] } }
      },
    },
    clientRequest: {
      async findFirst({ where, select }) {
        assert.deepEqual(where.OR, [
          { status: { in: ['SUBMITTED', 'ACCEPTED'] } },
          { status: 'CANCELLED', submittedAt: { not: null } },
        ])
        assert.equal(where.type, 'FILE')
        assert.equal(where.project.workspaceId, input.workspaceId)
        assert.equal(where.projectId, input.projectId)
        assert.deepEqual(select.additionalFiles.orderBy, { position: 'asc' })
        return where.id === input.requestId ? { title: 'Brand files', ...first, additionalFiles: [second] } : null
      },
    },
  }
  assert.deepEqual(await getProjectRequestDownload(input, db), { title: 'Brand files', files: [first, second] })
  await assert.rejects(getProjectRequestDownload({ ...input, workspaceId: 'other' }, db), { name: 'NotFoundError' })
  await assert.rejects(getProjectRequestDownload({ ...input, requestId: 'other' }, db), { name: 'NotFoundError' })
  const unassigned = { ...db, project: { findUnique: async () => ({ members: [], workspace: { members: [{ role: 'MEMBER' }] } }) } }
  await assert.rejects(getProjectRequestDownload(input, unassigned), { name: 'ForbiddenError' })
})
