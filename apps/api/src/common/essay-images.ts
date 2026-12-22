// Đọc ảnh / PDF bài làm từ kho lưu trữ để gửi cho AI (dạng data URL).
// Đọc thẳng từ đĩa: không phụ thuộc PUBLIC_WEB_URL và không để AI tải ảnh qua tên miền.
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const UPLOAD_DIR = path.join(process.cwd(), 'storage', 'uploads');
export const MAX_PDF_PAGES = 12;
export const MAX_IMAGES = 20;

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const localPath = (url: string) =>
  path.join(UPLOAD_DIR, path.basename(String(url || '').split(/[?#]/)[0]));

async function imageDataUrl(url: string): Promise<string | null> {
  try {
    const file = localPath(url);
    let buf: Buffer = await fs.promises.readFile(file);
    let mime = MIME[path.extname(file).slice(1).toLowerCase()];
    if (!mime) {
      // avif, gif… nhiều AI không nhận → đổi sang JPEG
      const img = await loadImage(buf);
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = createCanvas(
        Math.max(1, Math.round(img.width * k)),
        Math.max(1, Math.round(img.height * k)),
      );
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      buf = c.toBuffer('image/jpeg', 85); // thang 0–100
      mime = 'image/jpeg';
    }
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

// null = chạy xong; chuỗi = mã lỗi
function run(cmd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) =>
    execFile(cmd, args, { timeout: 90000 }, (e: any) => resolve(e ? String(e.code ?? 'LỖI') : null)),
  );
}

async function pdfDataUrls(url: string, maxPages: number): Promise<{ urls: string[]; more: boolean }> {
  const src = localPath(url);
  if (!fs.existsSync(src)) throw new Error('Không tìm thấy file PDF trên máy chủ');
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lm-essay-'));
  try {
    const last = String(maxPages + 1);
    const err = await run('gs', [
      '-dSAFER', '-dBATCH', '-dNOPAUSE', '-q',
      '-sDEVICE=jpeg', '-dJPEGQ=85', '-r130',
      `-dLastPage=${last}`,
      `-sOutputFile=${path.join(dir, 'p-%03d.jpg')}`,
      src,
    ]);
    // Máy chưa cài Ghostscript → dùng poppler
    const err2 =
      err === 'ENOENT'
        ? await run('pdftoppm', ['-jpeg', '-r', '130', '-l', last, src, path.join(dir, 'p')])
        : err;
    if (err2 === 'ENOENT') throw new Error('Máy chủ chưa cài Ghostscript nên không đọc được PDF');
    if (err2) throw new Error('Không đọc được file PDF');
    const files = (await fs.promises.readdir(dir)).sort();
    const urls: string[] = [];
    for (const f of files.slice(0, maxPages)) {
      const b = await fs.promises.readFile(path.join(dir, f));
      urls.push('data:image/jpeg;base64,' + b.toString('base64'));
    }
    return { urls, more: files.length > maxPages };
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Gom ảnh + trang PDF. notes = những gì AI KHÔNG được xem, để báo cho thầy cô. */
export async function loadEssayImages(
  imageUrls: string[],
  pdfUrl?: string | null,
  maxPages = MAX_PDF_PAGES,
): Promise<{ images: string[]; notes: string[] }> {
  const images: string[] = [];
  const notes: string[] = [];
  let missing = 0;
  for (const u of (imageUrls || []).slice(0, MAX_IMAGES)) {
    const d = await imageDataUrl(u);
    if (d) images.push(d);
    else missing++;
  }
  if (missing) notes.push(`${missing} ảnh không mở được`);
  if ((imageUrls || []).length > MAX_IMAGES) notes.push(`Chỉ chấm ${MAX_IMAGES} ảnh đầu`);
  if (pdfUrl) {
    const pdf = await pdfDataUrls(pdfUrl, maxPages);
    images.push(...pdf.urls);
    if (pdf.more) notes.push(`PDF dài, chỉ chấm ${maxPages} trang đầu`);
  }
  return { images, notes };
}
