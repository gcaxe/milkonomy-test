import ids from "./planIds.json"
import { PlanImportError } from "./planImportError"

// 5 字节装进 7 个 Base62 字符。每块独立，保留零字节，长码的转换耗时随长度线性增长。
const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const widths = [0, 2, 3, 5, 6, 7]
const byId = new Map(Object.entries(ids).map(([hrid, id]) => [id, hrid]))
const encoder = new TextEncoder()
const decoder = new TextDecoder("utf-8", { fatal: true })

function invalid(): never {
  throw new Error("配方码无效")
}

// CRC-16/CCITT-FALSE，检查聊天复制时丢字、错字。
function checksum(bytes: number[]) {
  let crc = 0xFFFF
  for (const byte of bytes) {
    crc ^= byte << 8
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xFFFF
    }
  }
  return crc
}

export function idOf(hrid: string) {
  return Object.hasOwn(ids, hrid) ? ids[hrid as keyof typeof ids] : 0
}

export function hridOf(id: number) {
  const hrid = byId.get(id)
  if (hrid == null) throw new PlanImportError("unknown")
  return hrid
}

export class PlanWriter {
  private bytes: number[] = []

  uint(value: number) {
    if (!Number.isSafeInteger(value) || value < 0) invalid()
    while (value >= 128) {
      this.bytes.push(value % 128 + 128)
      value = Math.floor(value / 128)
    }
    this.bytes.push(value)
  }

  text(value: string) {
    const bytes = encoder.encode(value)
    this.uint(bytes.length)
    for (const byte of bytes) this.bytes.push(byte)
  }

  id(hrid: string) {
    // 新数据先于编号表上线时，直接写入原始 HRID，不按本机数据顺序临时分配。
    const id = idOf(hrid)
    this.uint(id)
    if (!id) this.text(hrid)
  }

  finish() {
    const bytes = this.bytes
    const crc = checksum(bytes)
    bytes.push(crc >> 8, crc & 255)
    let body = ""
    for (let offset = 0; offset < bytes.length; offset += 5) {
      const size = Math.min(5, bytes.length - offset)
      let n = 0
      for (let i = 0; i < size; i++) n = n * 256 + bytes[offset + i]
      let block = ""
      for (let i = 0; i < widths[size]; i++) {
        block = digits[n % 62] + block
        n = Math.floor(n / 62)
      }
      body += block
    }
    return body
  }
}

export class PlanReader {
  private bytes: number[] = []
  private pos = 0

  constructor(body: string) {
    for (let offset = 0; offset < body.length; offset += 7) {
      const width = Math.min(7, body.length - offset)
      const size = widths.indexOf(width)
      if (size < 1) invalid()
      let n = 0
      for (let i = 0; i < width; i++) {
        const digit = digits.indexOf(body[offset + i])
        if (digit < 0) invalid()
        n = n * 62 + digit
      }
      const start = this.bytes.length
      for (let i = size - 1; i >= 0; i--) {
        this.bytes[start + i] = n % 256
        n = Math.floor(n / 256)
      }
      if (n) invalid()
    }
    const low = this.bytes.pop()
    const high = this.bytes.pop()
    if (high == null || low == null || checksum(this.bytes) !== high * 256 + low) invalid()
  }

  uint(max = Number.MAX_SAFE_INTEGER) {
    let value = 0
    let scale = 1
    while (this.pos < this.bytes.length && Number.isSafeInteger(scale)) {
      const byte = this.bytes[this.pos++]
      value += (byte & 127) * scale
      if (value > max) invalid()
      if (byte < 128) return value
      scale *= 128
    }
    return invalid()
  }

  text() {
    const length = this.uint(this.bytes.length - this.pos)
    const start = this.pos
    this.pos += length
    if (this.pos > this.bytes.length) invalid()
    return decoder.decode(new Uint8Array(this.bytes.slice(start, this.pos)))
  }

  id() {
    const id = this.uint()
    if (!id) return this.text()
    return hridOf(id)
  }

  list<T>(read: (i: number) => T) {
    // 每项至少占一个字节。不得按外部提供的长度直接分配大数组。
    const count = this.uint(this.bytes.length - this.pos)
    const result: T[] = []
    for (let i = 0; i < count; i++) result.push(read(i))
    return result
  }

  end() {
    if (this.pos !== this.bytes.length) invalid()
  }
}
