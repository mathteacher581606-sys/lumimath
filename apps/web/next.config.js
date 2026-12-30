/** @type {import('next').NextConfig} */
const API_UPSTREAM = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Web không dùng next/image. Tắt hẳn cửa xử lý ảnh /_next/image cho gọn và an toàn.
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: '/((?!api/).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=15552000' },
          { key: 'Permissions-Policy', value: 'microphone=(), geolocation=(), payment=()' },
          { key: 'Content-Security-Policy', value: "object-src 'none'; base-uri 'self'; frame-ancestors 'self'" },
        ],
      },
    ];
  },
  // Nâng thời gian chờ proxy /api (mặc định 30s) — nhập đề Word cần quét AI lâu hơn
  experimental: {
    proxyTimeout: 120000,
  },
  // Proxy toàn bộ /api/* → API server. Nhờ vậy người dùng ở BẤT CỨ ĐÂU
  // (LAN, internet qua tunnel) đều xem được ảnh/nội dung vì mọi request
  // đi qua chính origin của trang web, không còn hardcode localhost.
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${API_UPSTREAM}/api/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
