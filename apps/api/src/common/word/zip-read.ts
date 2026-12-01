// Đọc file ZIP tối giản (đủ cho .docx) — chỉ dùng zlib có sẵn của Node, không cần adm-zip.
import * as zlib from 'zlib';

export class ZipReader {
  private entries = new Map<string, { method: number; csize: number; usize: number; offset: number }>();

  constructor(private buf: Buffer) {
    // Tìm "End of central directory" (0x06054b50) từ cuối file
    let eocd = -1;
    const minPos = Math.max(0, buf.length - 22 - 65535);
    for (let i = buf.length - 22; i >= minPos; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('Không phải file ZIP/DOCX hợp lệ');
    const total = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    for (let n = 0; n < total; n++) {
      if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
      const flags = buf.readUInt16LE(p + 8);
      const method = buf.readUInt16LE(p + 10);
      const csize = buf.readUInt32LE(p + 20);
      const usize = buf.readUInt32LE(p + 24);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const offset = buf.readUInt32LE(p + 42);
      const name = buf.toString(flags & 0x0800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLen);
      this.entries.set(name.replace(/\\/g, '/'), { method, csize, usize, offset });
      p += 46 + nameLen + extraLen + commentLen;
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  /** Đọc nội dung 1 mục; trả null nếu không có hoặc hỏng. */
  read(name: string): Buffer | null {
    const e = this.entries.get(name);
    if (!e) return null;
    const b = this.buf;
    const o = e.offset;
    if (o + 30 > b.length || b.readUInt32LE(o) !== 0x04034b50) return null;
    const start = o + 30 + b.readUInt16LE(o + 26) + b.readUInt16LE(o + 28);
    const raw = b.subarray(start, start + e.csize);
    try {
      if (e.method === 0) return Buffer.from(raw);
      // Chặn "zip bomb": mỗi mục giải nén tối đa 80MB (file Word thật nhỏ hơn rất nhiều)
      if (e.method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: 80 * 1024 * 1024 });
    } catch {
      return null;
    }
    return null;
  }

  readText(name: string): string {
    const d = this.read(name);
    return d ? d.toString('utf8').replace(/^﻿/, '') : '';
  }
}
