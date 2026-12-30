'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { apiFetch } from '@/lib/api';

/** Bắt nhập passcode một lần trước khi vào Đấu trường / Phòng luyện đề. Máy chủ cũng chặn, đây chỉ là màn hình nhập. */
export default function PasscodeGate({ title, children }: { title: string; children: ReactNode }) {
  const [locked, setLocked] = useState<boolean | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch('/access/me')
      .then((d) => setLocked(!!d.locked))
      .catch(() => setLocked(false)); // không hỏi được thì để trang tự báo lỗi, máy chủ vẫn chặn
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (code.length !== 6) return setError('Passcode gồm 6 chữ số');
    setBusy(true);
    setError('');
    try {
      await apiFetch('/access/redeem', { method: 'POST', body: JSON.stringify({ code }) });
      setLocked(false);
    } catch (err: any) {
      setError(err.message || 'Chưa kiểm tra được passcode, em thử lại nhé');
    } finally {
      setBusy(false);
    }
  }

  if (locked === null) return <div className="page-container"><p className="ar-note">Đang tải…</p></div>;
  if (!locked) return <>{children}</>;
  return (
    <div className="page-container ar">
      <header>
        <h1 className="page-title">{title}</h1>
        <p className="page-subtitle">Phần này cần passcode do thầy cô phát.</p>
      </header>
      <form className="card pc-gate" onSubmit={submit}>
        <label htmlFor="pc-code"><strong>Nhập passcode 6 chữ số</strong></label>
        <input
          id="pc-code"
          className="pc-input"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          placeholder="000000"
          value={code}
          aria-describedby="pc-note"
          aria-invalid={!!error}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        />
        {error && <p className="sh-error" role="alert">{error}</p>}
        <button type="submit" className="btn" disabled={busy}>{busy ? 'Đang kiểm tra…' : 'Mở khóa'}</button>
        <p id="pc-note" className="ar-note">
          Em chỉ cần nhập một lần, mở được cả Đấu trường và Phòng luyện đề. Mỗi mã chỉ dùng cho một bạn, em đừng gửi mã cho người khác.
        </p>
      </form>
    </div>
  );
}
