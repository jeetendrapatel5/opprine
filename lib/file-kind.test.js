import assert from 'node:assert/strict'
import test from 'node:test'
import {
  downloadUrl, getFileKind, getFileLabel, getMediaItem, isCloudinaryUpload,
  optimizedImageUrl, safeHttpUrl, videoPreviewUrl,
} from './file-kind.js'

test('known MIME types win and missing or generic types fall back to extensions', () => {
  const cases = [
    ['IMAGE/PNG; charset=UTF-8', 'old.zip', 'image', 'PNG'],
    ['video/quicktime', null, 'video', 'MOV'],
    ['audio/webm', 'voice.webm', 'audio', 'WEBM'],
    ['application/pdf', 'misnamed.png', 'pdf', 'PDF'],
    ['application/octet-stream', 'Brief.v3.DOCX', 'document', 'DOCX'],
    [null, 'Sheets.xlsx', 'spreadsheet', 'XLSX'],
    [null, 'Presentation.pptx', 'presentation', 'PPTX'],
    [null, 'Fonts.tar.gz', 'archive', 'TAR.GZ'],
    ['image/vnd.adobe.photoshop', 'Layered.psd', 'design', 'PSD'],
    ['application/octet-stream', 'Attachment.eot', 'file', 'File'],
  ]
  for (const [fileType, fileName, kind, label] of cases) {
    assert.equal(getFileKind({ fileType, fileName }), kind)
    assert.equal(getFileLabel({ fileType, fileName }), label)
  }
  assert.equal(getFileKind(null), 'file')
  assert.equal(getFileLabel(null), 'File')
})

test('only absolute HTTP(S) URLs make attachment items or player sources', () => {
  for (const bad of ['', '/relative', '//example.com/file', 'javascript:alert(1)', 'data:image/png;base64,test', null, 14]) {
    assert.equal(safeHttpUrl(bad), null)
    assert.equal(getMediaItem({ fileUrl: bad }), null)
    assert.equal(videoPreviewUrl(bad), null)
    assert.equal(optimizedImageUrl(bad, 1000), bad)
    assert.equal(downloadUrl(bad), bad)
  }
  assert.equal(safeHttpUrl('http://example.com/path'), 'http://example.com/path')
  const file = getMediaItem({ fileUrl: 'https://example.com/item', fileType: 'image/webp', fileSize: 0 })
  assert.equal(file.name, 'Attachment')
  assert.equal(file.label, 'WEBP')
  assert.equal(file.size, 0)
  assert.equal(videoPreviewUrl('https://example.com/clip.mp4?x=1#t=3'), 'https://example.com/clip.mp4?x=1#t=0.001')
})

test('Cloudinary transforms keep versions, folders, query strings and existing image edits', () => {
  const host = 'https://res.cloudinary.com/demo/'
  const original = host + 'image/upload/v17/freeport/caf%C3%A9.png?x=1#tag'
  assert.equal(optimizedImageUrl(original, 1000), host + 'image/upload/f_auto,q_auto,c_limit,w_1000/v17/freeport/caf%C3%A9.png?x=1#tag')
  assert.equal(optimizedImageUrl(host + 'image/upload/freeport/image.png', 2000), host + 'image/upload/f_auto,q_auto,c_limit,w_2000/freeport/image.png')
  assert.equal(optimizedImageUrl(original, -10), original)
  for (const unchanged of [
    host + 'image/upload/c_fill,w_100/f_auto/v1/image.png',
    host + 'image/upload/t_thumbnail/v1/image.png',
    host + 'image/upload/s--signature--/v1/image.png',
    host + 'video/upload/v1/clip.mp4',
    host + 'image/fetch/https://example.com/image.png',
    'https://res.cloudinary.com.example.com/demo/image/upload/v1/image.png',
    'https://example.com/image/upload/v1/image.png',
  ]) assert.equal(optimizedImageUrl(unchanged, 1000), unchanged)

  const attachment = host + 'raw/upload/fl_attachment/v1/files/brief.docx'
  assert.equal(downloadUrl(host + 'raw/upload/v1/files/brief.docx'), attachment)
  assert.equal(downloadUrl(attachment), attachment)
  const transformed = host + 'image/upload/w_800/fl_attachment:sheet/v1/image.png'
  assert.equal(downloadUrl(transformed), transformed)
  assert.equal(isCloudinaryUpload(attachment), true)
  assert.equal(isCloudinaryUpload('https://example.com/raw/upload/v1/brief.pdf'), false)
})
