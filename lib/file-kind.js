// Classify attachments from their MIME type before trusting the filename.
const EXTENSIONS = {
  image: 'jpg jpeg png gif webp avif svg bmp ico heic heif tif tiff',
  video: 'mp4 m4v mov webm ogv avi mkv mpg mpeg 3gp',
  audio: 'mp3 m4a aac wav flac ogg oga opus aiff',
  pdf: 'pdf',
  document: 'doc docx odt txt rtf md pages',
  spreadsheet: 'xls xlsx xlsm ods csv tsv numbers',
  presentation: 'ppt pptx odp key',
  archive: 'zip rar 7z tar gz tgz bz2 xz tar.gz tar.bz2 tar.xz',
  design: 'fig sketch psd ai eps xd indesign indd',
}

const KIND_BY_EXTENSION = new Map(Object.entries(EXTENSIONS).flatMap(
  ([kind, extensions]) => extensions.split(' ').map((extension) => [extension, kind]),
))

const EXTENSION_BY_MIME = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.oasis.opendocument.text': 'odt',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel.sheet.macroenabled.12': 'xlsm',
  'application/vnd.oasis.opendocument.spreadsheet': 'ods',
  'text/csv': 'csv',
  'text/tab-separated-values': 'tsv',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.oasis.opendocument.presentation': 'odp',
  'application/vnd.apple.pages': 'pages',
  'application/vnd.apple.numbers': 'numbers',
  'application/vnd.apple.keynote': 'key',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/vnd.rar': 'rar',
  'application/x-rar-compressed': 'rar',
  'application/x-7z-compressed': '7z',
  'application/x-tar': 'tar',
  'application/gzip': 'gz',
  'application/x-gzip': 'gz',
  'application/x-bzip2': 'bz2',
  'application/x-xz': 'xz',
  'image/vnd.adobe.photoshop': 'psd',
  'image/x-photoshop': 'psd',
  'application/vnd.adobe.photoshop': 'psd',
  'application/illustrator': 'ai',
  'application/postscript': 'eps',
  'application/vnd.figma': 'fig',
  'application/ogg': 'ogg',
  'image/svg+xml': 'svg',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/wave': 'wav',
}

const KIND_LABEL = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  pdf: 'PDF',
  document: 'Document',
  spreadsheet: 'Spreadsheet',
  presentation: 'Slides',
  archive: 'Archive',
  design: 'Design',
  file: 'File',
}

function mimeType(value) {
  return typeof value === 'string' ? value.split(';')[0].trim().toLowerCase() : ''
}

function fileExtension(value) {
  if (typeof value !== 'string') return ''
  return value.trim().toLowerCase().match(/\.(tar\.(?:gz|bz2|xz)|[a-z0-9]{1,12})$/)?.[1] ?? ''
}

export function getFileKind(file) {
  const { fileType, fileName } = file ?? {}
  const mime = mimeType(fileType)
  const exactKind = KIND_BY_EXTENSION.get(EXTENSION_BY_MIME[mime])
  if (exactKind) return exactKind
  const category = mime.split('/')[0]
  if (mime.includes('/') && ['image', 'video', 'audio'].includes(category)) return category
  return KIND_BY_EXTENSION.get(fileExtension(fileName)) ?? 'file'
}

export function getFileLabel(file, kind = getFileKind(file)) {
  const { fileType, fileName } = file ?? {}
  const extension = fileExtension(fileName)
  if (KIND_BY_EXTENSION.get(extension) === kind) return extension.toUpperCase()
  const mime = mimeType(fileType)
  const fromMime = EXTENSION_BY_MIME[mime] ?? mime.split('/')[1]
  if (fromMime && (KIND_BY_EXTENSION.get(fromMime) === kind || kind === 'audio' && fromMime === 'webm')) {
    return fromMime.toUpperCase()
  }
  return KIND_LABEL[kind] ?? KIND_LABEL.file
}

// Only HTTP(S) URLs may reach a link, player, image or frame.
export function safeHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

function cloudinaryUpload(value) {
  const safe = safeHttpUrl(value)
  if (!safe) return null
  const url = new URL(safe)
  if (url.hostname !== 'res.cloudinary.com' || url.port) return null
  const upload = url.pathname.match(/^\/[^/]+\/(image|video|raw)\/upload\/(?=.)/)
  if (!upload) return null
  return { url, type: upload[1], prefix: upload[0], assetPath: url.pathname.slice(upload[0].length) }
}

export function isCloudinaryUpload(value) {
  return cloudinaryUpload(value)?.url.protocol === 'https:'
}

// A version or public ID follows the transformation chain. Leave signed paths
// and paths with an existing resize, effect or named transformation alone.
const isTransform = (segment) => /^(?:\$[\w]+_|[a-z]{1,3}[_-][^/.])/.test(segment)

export function optimizedImageUrl(value, width) {
  if (!Number.isSafeInteger(width) || width <= 0) return value
  const upload = cloudinaryUpload(value)
  if (!upload || upload.type !== 'image') return value
  const { url, prefix, assetPath } = upload
  const first = assetPath.split('/')[0]
  if (first.startsWith('s--') || isTransform(first)) return value
  url.pathname = prefix + 'f_auto,q_auto,c_limit,w_' + width + '/' + assetPath
  return url.href
}

export function downloadUrl(value) {
  const upload = cloudinaryUpload(value)
  if (!upload) return value
  const { url, prefix, assetPath } = upload
  if (assetPath.startsWith('s--')) return value
  for (const segment of assetPath.split('/')) {
    if (!isTransform(segment)) break
    if (/(^|,)fl_attachment(?=[:,.]|$)/.test(segment)) return value
  }
  url.pathname = prefix + 'fl_attachment/' + assetPath
  return url.href
}

export function getMediaItem(update) {
  const { id, fileUrl, fileName, fileType, fileSize, note, createdAt } = update ?? {}
  const url = safeHttpUrl(fileUrl)
  if (!url) return null
  const kind = getFileKind({ fileName, fileType })
  return {
    id, kind, url, size: fileSize, note, createdAt,
    name: typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'Attachment',
    label: getFileLabel({ fileName, fileType }, kind),
  }
}

export function videoPreviewUrl(value) {
  const url = safeHttpUrl(value)
  return url ? url.split('#')[0] + '#t=0.001' : null
}
