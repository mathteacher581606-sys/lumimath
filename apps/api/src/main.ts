import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';

// Nạp file .env ở thư mục GỐC dự án (đảm bảo đọc đúng key, không đọc nhầm packages/db/.env)
function loadRootEnv() {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '..', '..', '.env'),
    path.resolve(process.cwd(), '..', '..', '..', '.env'),
  ];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq === -1) continue;
      const key = t.slice(0, eq).trim();
      let value = t.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}
loadRootEnv();

import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { NestExpressApplication } from '@nestjs/platform-express';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.setGlobalPrefix('api');

  // CORS: chỉ cho các trang web của mình gọi API từ trình duyệt.
  // Trình duyệt thường gọi qua proxy cùng origin (/api của Next.js) nên không bị ảnh hưởng;
  // request không có Origin (curl, server-với-server, ứng dụng di động) vẫn được xử lý như cũ.
  // Đổi danh sách bằng biến môi trường CORS_ORIGINS (cách nhau dấu phẩy; "*" = mở hoàn toàn như trước).
  const allowedOrigins = (
    process.env.CORS_ORIGINS ||
    'https://app.toanthayminhtri.io.vn,http://localhost:3000,http://127.0.0.1:3000'
  )
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  app.enableCors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        cb(null, true);
      } else {
        cb(null, false); // không gắn header CORS → trình duyệt tự chặn trang lạ đọc kết quả
      }
    },
    exposedHeaders: ['Content-Disposition', 'X-Tex-Report'],
  });

  // API chạy sau Cloudflare Tunnel (cloudflared → localhost) nên IP thật của học sinh
  // nằm ở X-Forwarded-For. Rate-limit cần IP thật của TỪNG học sinh, nếu không cả lớp dùng chung 127.0.0.1.
  // Chỉ tin các proxy NỘI BỘ: Express lấy địa chỉ ngoài gần nhất (do Cloudflare ghi). Trước đây đặt
  // "true" thì lấy địa chỉ đầu tiên, là thứ người gửi tự bịa được để né giới hạn đăng nhập.
  app.set('trust proxy', ['loopback', 'linklocal', 'uniquelocal']);
  app.disable('x-powered-by');

  // Chưa đăng nhập thì không được gửi dữ liệu lớn (chống làm đầy RAM của VPS 2GB)
  app.use((req: any, res: any, next: any) => {
    const auth = /^Bearer\s+\S+/.test(req.headers.authorization || '');
    const size = Number(req.headers['content-length'] || 0);
    const chunked = !!req.headers['transfer-encoding'];
    if (!auth && (size > 1024 * 1024 || chunked)) {
      res.status(413).json({ message: 'Dữ liệu gửi lên quá lớn' });
      return;
    }
    next();
  });

  // Nâng giới hạn body (mặc định chỉ 100kb → lỗi "request entity too large"
  // khi dán file .tex lớn). Upload file đọc raw stream riêng nên không bị ảnh hưởng.
  app.useBodyParser('json', { limit: '50mb' });
  app.useBodyParser('urlencoded', { limit: '50mb', extended: true });

  // Bảo mật header (chống XSS, clickjacking...)
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const helmet = require('helmet');
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // Nhật ký bộ nhớ: API từng hết RAM (OOM) nhiều lần nhưng không biết do thao tác nào.
  // Ghi 1 dòng [MEM] khi heap > 350MB hoặc 1 request làm heap tăng > 60MB → `pm2 logs lumimath-api | grep MEM`.
  const MB = 1024 * 1024;
  app.use((req: any, res: any, next: any) => {
    const before = process.memoryUsage().heapUsed;
    const started = Date.now();
    res.on('close', () => {
      const m = process.memoryUsage();
      if (m.heapUsed > 350 * MB || m.heapUsed - before > 60 * MB) {
        console.log(
          `[MEM] ${req.method} ${String(req.originalUrl || '').split('?')[0]} ` +
            `heap=${Math.round(m.heapUsed / MB)}MB (${m.heapUsed >= before ? '+' : ''}${Math.round((m.heapUsed - before) / MB)}) ` +
            `rss=${Math.round(m.rss / MB)}MB ${Date.now() - started}ms status=${res.statusCode}`,
        );
      }
    });
    next();
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  const port = process.env.API_PORT || 4000;
  await app.listen(port);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const heapLimit = Math.round(require('v8').getHeapStatistics().heap_size_limit / MB);
  console.log(`[MEM] giới hạn heap Node = ${heapLimit}MB`);
  console.log(`🚀 API LumiMath đang chạy tại: http://localhost:${port}/api`);
}

bootstrap();
