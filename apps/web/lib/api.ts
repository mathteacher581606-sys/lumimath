// Đường dẫn tương đối → đi qua proxy của Next.js (next.config.js rewrites)
// nên hoạt động với mọi người dùng dù truy cập từ đâu (LAN, internet, tunnel).
// Có thể override bằng NEXT_PUBLIC_API_URL nếu API ở domain riêng.
const API_URL =
  process.env.NEXT_PUBLIC_API_URL && process.env.NEXT_PUBLIC_API_URL !== 'http://localhost:4000'
    ? process.env.NEXT_PUBLIC_API_URL
    : '/api';

export async function apiFetch(path: string, options: RequestInit = {}) {
  const token =
    typeof window !== 'undefined' ? localStorage.getItem('token') : null;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_URL}${path}`, { ...options, headers });

  // Token hết hạn → tự động đăng xuất và về trang đăng nhập.
  // LƯU Ý: KHÔNG áp dụng cho endpoint đăng nhập / đăng ký / quên mật khẩu —
  // ở đó 401 nghĩa là "sai email hoặc mật khẩu", phải hiện đúng lỗi cho người dùng.
  const isAuthEndpoint =
    /\/auth\/(login|register|otp|forgot|reset)/.test(path);
  if (res.status === 401 && typeof window !== 'undefined' && !isAuthEndpoint) {
    logout();
    if (!window.location.pathname.startsWith('/login')) {
      window.location.href = '/login';
    }
    throw new Error('Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: 'Lỗi không xác định' }));
    // Kèm mã lỗi để nơi gọi phân biệt (409: bài đang mở ở máy khác, 403: hết giờ...)
    throw Object.assign(new Error(err.message || 'Lỗi'), { status: res.status });
  }

  return res.json();
}

/** Tải tệp có đăng nhập (Excel...) về máy. */
export async function downloadFile(path: string, filename: string) {
  const res = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${getToken() || ''}` } });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Chưa tải được tệp');
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Mã nhận ra trình duyệt này (chỉ để biết bài thi có bị đổi máy hay không). */
export function deviceId(): string {
  try {
    let id = localStorage.getItem('lumimath-device');
    if (!id) {
      id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem('lumimath-device', id);
    }
    return id;
  } catch {
    return '';
  }
}

export function saveAuth(token: string, user: any) {
  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify(user));
  // Bảng màu lưu theo tài khoản: đăng nhập máy nào cũng giữ đúng màu đã chọn
  if (user?.theme) {
    try {
      localStorage.setItem('lumimath-theme', user.theme);
      document.documentElement.setAttribute('data-theme', user.theme);
    } catch {}
  }
}

export function getToken() {
  return typeof window !== 'undefined' ? localStorage.getItem('token') : null;
}

export function getUser() {
  if (typeof window === 'undefined') return null;
  const u = localStorage.getItem('user');
  try {
    return u ? JSON.parse(u) : null;
  } catch {
    return null;
  }
}

// Cập nhật thông tin người dùng đang lưu ở trình duyệt (sau khi sửa hồ sơ)
export function updateStoredUser(patch: Record<string, any>) {
  if (typeof window === 'undefined') return;
  const cur = getUser() || {};
  localStorage.setItem('user', JSON.stringify({ ...cur, ...patch }));
}

// Tải 1 ảnh lên máy chủ → trả URL tương đối dạng /api/uploads/<tên-file>
export async function uploadImageFile(file: File): Promise<string> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  const res = await fetch(`${API_URL}/uploads/image`, {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'image/png',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: file,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: 'Không tải được ảnh' }));
    throw new Error(err.message || 'Không tải được ảnh');
  }
  const data = await res.json();
  return data.url as string;
}

export function logout() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
}
