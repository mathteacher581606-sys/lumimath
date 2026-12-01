// Đọc tệp OLE2 / Compound File (oleObjectN.bin của MathType) — tự viết, không cần thư viện cfb.
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

/** Tìm 1 stream theo tên trong file OLE2 và trả nội dung; null nếu không có/hỏng. */
export function cfbFindStream(buf: Buffer, wanted: string): Buffer | null {
  try {
    if (buf.length < 512 || buf.readUInt32LE(0) !== 0xe011cfd0 || buf.readUInt32LE(4) !== 0xe11ab1a1) {
      return null;
    }
    const ssz = 1 << buf.readUInt16LE(30);
    const mssz = 1 << buf.readUInt16LE(32);
    const nFat = buf.readUInt32LE(44);
    const dirStart = buf.readUInt32LE(48);
    const cutoff = buf.readUInt32LE(56) || 4096;
    const miniStart = buf.readUInt32LE(60);
    const nMini = buf.readUInt32LE(64);
    let difatStart = buf.readUInt32LE(68);
    const nDifat = buf.readUInt32LE(72);
    const secOff = (s: number) => (s + 1) * ssz;

    // DIFAT → danh sách sector của FAT
    const fatSecs: number[] = [];
    for (let i = 0; i < 109 && fatSecs.length < nFat; i++) {
      const s = buf.readUInt32LE(76 + i * 4);
      if (s !== FREESECT) fatSecs.push(s);
    }
    for (let k = 0; k < nDifat && difatStart !== ENDOFCHAIN && difatStart !== FREESECT; k++) {
      const o = secOff(difatStart);
      const per = ssz / 4 - 1;
      for (let i = 0; i < per && fatSecs.length < nFat; i++) {
        const s = buf.readUInt32LE(o + i * 4);
        if (s !== FREESECT) fatSecs.push(s);
      }
      difatStart = buf.readUInt32LE(o + per * 4);
    }
    const fat: number[] = [];
    for (const fs of fatSecs) {
      const o = secOff(fs);
      for (let i = 0; i < ssz / 4; i++) fat.push(buf.readUInt32LE(o + i * 4));
    }

    const chain = (start: number): number[] => {
      const out: number[] = [];
      const seen = new Set<number>();
      let s = start;
      while (s !== ENDOFCHAIN && s !== FREESECT && s < fat.length && !seen.has(s)) {
        seen.add(s);
        out.push(s);
        s = fat[s];
      }
      return out;
    };
    const readChain = (start: number, size: number): Buffer => {
      const parts = chain(start).map((s) => buf.subarray(secOff(s), secOff(s) + ssz));
      return Buffer.concat(parts).subarray(0, size);
    };

    // Thư mục
    const dir = readChain(dirStart, chain(dirStart).length * ssz);
    type Ent = { name: string; type: number; start: number; size: number };
    const ents: Ent[] = [];
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const nl = dir.readUInt16LE(o + 64);
      const name = nl >= 2 ? dir.toString('utf16le', o, o + nl - 2) : '';
      ents.push({
        name,
        type: dir[o + 66],
        start: dir.readUInt32LE(o + 116),
        size: dir.readUInt32LE(o + 120),
      });
    }
    const target = ents.find((e) => e.type === 2 && e.name === wanted);
    if (!target) return null;
    if (target.size >= cutoff) return Buffer.from(readChain(target.start, target.size));

    // Stream nhỏ: nằm trong mini stream (do mục gốc giữ)
    const root = ents[0];
    if (!root) return null;
    const miniStream = readChain(root.start, root.size);
    const miniFatBuf = readChain(miniStart, nMini * ssz);
    const miniFat: number[] = [];
    for (let i = 0; i + 4 <= miniFatBuf.length; i += 4) miniFat.push(miniFatBuf.readUInt32LE(i));
    const parts: Buffer[] = [];
    const seen = new Set<number>();
    let s = target.start;
    while (s !== ENDOFCHAIN && s !== FREESECT && s < miniFat.length && !seen.has(s)) {
      seen.add(s);
      parts.push(miniStream.subarray(s * mssz, s * mssz + mssz));
      s = miniFat[s];
    }
    return Buffer.from(Buffer.concat(parts).subarray(0, target.size));
  } catch {
    return null;
  }
}
