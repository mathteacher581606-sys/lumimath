// Các hàm bảo mật dùng chung.
import { randomBytes, randomInt, timingSafeEqual, createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

const SAMPLE = /change-this|lumimath-access-secret/i;
let cached: string | null = null;

/**
 * Khóa ký phiên đăng nhập. KHÔNG có khóa mặc định trong mã nguồn:
 * thiếu JWT_ACCESS_SECRET (hoặc còn để khóa mẫu) → tự sinh khóa ngẫu nhiên, lưu trên máy chủ
 * (storage/.jwt-secret, không nằm trong git). Lần đầu đổi khóa mọi người phải đăng nhập lại một lần.
 */
export function jwtSecret(): string {
  if (cached) return cached;
  const env = (process.env.JWT_ACCESS_SECRET || '').trim();
  if (env && !SAMPLE.test(env)) {
    if (env.length < 32) console.warn('⚠️ JWT_ACCESS_SECRET ngắn hơn 32 ký tự, nên đổi khóa dài hơn');
    return (cached = env);
  }
  const file = path.join(process.cwd(), 'storage', '.jwt-secret');
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved.length >= 32) return (cached = saved);
  } catch {
    /* chưa có file */
  }
  const fresh = randomBytes(48).toString('base64url');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, fresh, { mode: 0o600 });
  console.warn('⚠️ .env chưa có JWT_ACCESS_SECRET an toàn → đã tự tạo khóa ở storage/.jwt-secret');
  return (cached = fresh);
}

/** So sánh chuỗi bí mật với thời gian không đổi (không lộ dần từng ký tự). */
export function safeEqual(a: string, b: string): boolean {
  const h = (s: string) => createHash('sha256').update(String(s)).digest();
  return timingSafeEqual(h(a), h(b));
}

/** Mật khẩu cấp sẵn: sinh bằng bộ ngẫu nhiên an toàn, bỏ ký tự dễ nhầm. */
export function randomPassword(length = 10): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length }, () => chars[randomInt(chars.length)]).join('');
}

/** Đếm số lần sai trong một khoảng thời gian (giữ trong bộ nhớ, tự dọn). */
export class FailCounter {
  private hits = new Map<string, number[]>();
  constructor(
    private max: number,
    private windowMs: number,
  ) {}
  private recent(key: string): number[] {
    return (this.hits.get(key) || []).filter((t) => Date.now() - t < this.windowMs);
  }
  blocked(key: string): boolean {
    return this.recent(key).length >= this.max;
  }
  fail(key: string) {
    if (this.hits.size > 5000) {
      for (const k of [...this.hits.keys()]) if (!this.recent(k).length) this.hits.delete(k);
    }
    this.hits.set(key, [...this.recent(key), Date.now()].slice(-this.max));
  }
  clear(key: string) {
    this.hits.delete(key);
  }
}

/** Đọc thân request, dừng NGAY khi vượt giới hạn (không gom hết vào RAM rồi mới kiểm tra). null = quá lớn. */
export async function readBody(req: any, max: number): Promise<Buffer | null> {
  if (Number(req.headers?.['content-length']) > max) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += b.length;
    if (size > max) return null;
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}
