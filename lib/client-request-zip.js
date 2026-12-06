import { Readable } from 'node:stream'
import { safeDownloadName } from './client-request-download.js'

const ZIP32_MAX = 0xffffffff
const UTF8_WITH_DESCRIPTOR = 0x0808
const DOS_MIN_DATE = 0x21
const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  }
  return value
})

function uniqueName(fileName, used) {
  const baseName = safeDownloadName(fileName)
  const dot = baseName.lastIndexOf('.')
  const stem = dot > 0 ? baseName.slice(0, dot) : baseName
  const extension = dot > 0 ? baseName.slice(dot) : ''
  const key = (name) => name.normalize('NFC').toLowerCase()
  let name = baseName
  for (let suffix = 2; used.has(key(name)); suffix++) {
    name = `${stem} (${suffix})${extension}`
  }
  used.add(key(name))
  return Buffer.from(name, 'utf8')
}

function localHeader(name) {
  const header = Buffer.alloc(30 + name.length)
  header.writeUInt32LE(0x04034b50, 0)
  header.writeUInt16LE(20, 4)
  header.writeUInt16LE(UTF8_WITH_DESCRIPTOR, 6)
  header.writeUInt16LE(DOS_MIN_DATE, 12)
  header.writeUInt16LE(name.length, 26)
  name.copy(header, 30)
  return header
}

function dataDescriptor(crc, size) {
  const descriptor = Buffer.alloc(16)
  descriptor.writeUInt32LE(0x08074b50, 0)
  descriptor.writeUInt32LE(crc, 4)
  descriptor.writeUInt32LE(size, 8)
  descriptor.writeUInt32LE(size, 12)
  return descriptor
}

function centralHeader(name, crc, size, start) {
  const header = Buffer.alloc(46 + name.length)
  header.writeUInt32LE(0x02014b50, 0)
  header.writeUInt16LE(20, 4)
  header.writeUInt16LE(20, 6)
  header.writeUInt16LE(UTF8_WITH_DESCRIPTOR, 8)
  header.writeUInt16LE(DOS_MIN_DATE, 14)
  header.writeUInt32LE(crc, 16)
  header.writeUInt32LE(size, 20)
  header.writeUInt32LE(size, 24)
  header.writeUInt16LE(name.length, 28)
  header.writeUInt32LE(start, 42)
  name.copy(header, 46)
  return header
}

function endRecord(count, directorySize, directoryStart) {
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(directorySize, 12)
  end.writeUInt32LE(directoryStart, 16)
  return end
}

// Store entries as received. The data descriptor carries the CRC and lengths
// after each file, so the whole archive can stream with one open file at a time.
async function* zipEntries(files, openFile) {
  const used = new Set()
  const directory = []
  let offset = 0
  for (const file of files) {
    const name = uniqueName(file.fileName, used)
    const start = offset
    const header = localHeader(name)
    let crc = 0xffffffff
    let size = 0
    yield header
    const body = await openFile(file)
    for await (const chunk of body) {
      size += chunk.length
      if (start + header.length + size + 16 >= ZIP32_MAX) throw new RangeError('Archive is too large.')
      for (const byte of chunk) crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
      yield chunk
    }
    crc = (crc ^ 0xffffffff) >>> 0
    const descriptor = dataDescriptor(crc, size)
    yield descriptor
    directory.push(centralHeader(name, crc, size, start))
    offset += header.length + size + descriptor.length
  }

  const directorySize = directory.reduce((total, header) => total + header.length, 0)
  if (offset + directorySize + 22 >= ZIP32_MAX) throw new RangeError('Archive is too large.')
  yield* directory
  yield endRecord(directory.length, directorySize, offset)
}

export function streamClientRequestZip(files, openFile) {
  if (files.length >= 0xffff) throw new RangeError('Too many files for one archive.')
  return Readable.toWeb(Readable.from(zipEntries(files, openFile), { objectMode: false }))
}
