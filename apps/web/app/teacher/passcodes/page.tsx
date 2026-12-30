'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, downloadFile } from '@/lib/api';
import { num } from '@/components/arena/shared';

const STATES = [
  { key: '', label: 'Tất cả' },
  { key: 'free', label: 'Chưa dùng' },
  { key: 'used', label: 'Đã dùng' },
  { key: 'revoked', label: 'Đã thu hồi' },
];

export default function PasscodesPage() {
  const [data, setData] = useState<any>(null);
  const [state, setState] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [count, setCount] = useState('1000');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(() => {
    const qs = new URLSearchParams({ page: String(page), ...(state ? { state } : {}), ...(q.trim() ? { q: q.trim() } : {}) });
    return apiFetch(`/access/codes?${qs}`).then(setData).catch((e) => setError(e.message || 'Chưa tải được danh sách mã'));
  }, [page, state, q]);

  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  async function run(key: string, f: () => Promise<any>, done?: (r: any) => string) {
    setBusy(key);
    setError('');
    setNote('');
    try {
      const r = await f();
      if (done) setNote(done(r));
      await load();
    } catch (e: any) {
      setError(e.message || 'Chưa làm được, thầy cô thử lại');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="page-container ar">
      <header>
        <h1 className="page-title">Passcode</h1>
        <p className="page-subtitle">Mỗi mã 6 chữ số mở Đấu trường và Phòng luyện đề cho một học sinh. Học sinh nhập một lần, bạn khác nhập lại mã đó sẽ bị từ chối.</p>
      </header>
      {error && <p className="sh-error" role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      {!data ? (
        !error && <p className="ar-note">Đang tải…</p>
      ) : (
        <>
          <section className="card" aria-labelledby="pc-g-h">
            <div className="ar-map-head">
              <div>
                <h2 id="pc-g-h">{data.gate ? 'Đang bắt nhập passcode' : 'Chưa bắt nhập passcode'}</h2>
                <p className="ar-note">
                  {data.gate
                    ? 'Học sinh chưa nhập mã không vào được Đấu trường và Phòng luyện đề.'
                    : 'Mọi học sinh vẫn vào tự do. Thầy cô tạo mã, phát cho học sinh rồi mới bật.'}
                </p>
              </div>
              <button
                type="button"
                className={`btn${data.gate ? ' btn-outline' : ''}`}
                disabled={!!busy || (!data.gate && !data.total)}
                onClick={() => run('gate', () => apiFetch('/access/gate', { method: 'PATCH', body: JSON.stringify({ on: !data.gate }) }))}
              >
                {data.gate ? 'Tắt, cho vào tự do' : 'Bật khóa'}
              </button>
            </div>
          </section>

          <section className="card" aria-labelledby="pc-n-h">
            <h2 id="pc-n-h">Tạo mã mới</h2>
            <form
              className="ar-go"
              onSubmit={(e) => {
                e.preventDefault();
                run('new', () => apiFetch('/access/codes', { method: 'POST', body: JSON.stringify({ count: Number(count) }) }), (r) => `Đã tạo ${num(r.created)} mã. Bấm “Tải mã chưa dùng” để lấy file Excel.`);
              }}
            >
              <label htmlFor="pc-c">Số lượng</label>
              <input id="pc-c" className="pb-input" type="number" min={1} max={2000} style={{ width: 110 }} value={count} onChange={(e) => setCount(e.target.value)} />
              <button type="submit" className="btn" disabled={!!busy}>{busy === 'new' ? 'Đang tạo…' : 'Tạo mã'}</button>
            </form>
          </section>

          <section className="card" aria-labelledby="pc-l-h">
            <div className="ar-map-head">
              <div>
                <h2 id="pc-l-h">Danh sách mã</h2>
                <p className="ar-note">{num(data.total)} mã: {num(data.free)} chưa dùng, {num(data.used)} đã dùng, {num(data.revoked)} đã thu hồi.</p>
              </div>
              <button type="button" className="btn btn-outline" disabled={!!busy || !data.free} onClick={() => run('xls', () => downloadFile('/access/codes/export?state=free', 'passcode-chua-dung.xlsx'))}>Tải mã chưa dùng</button>
              <button type="button" className="btn btn-outline" disabled={!!busy || !data.total} onClick={() => run('xls', () => downloadFile('/access/codes/export', 'passcode-tat-ca.xlsx'))}>Tải tất cả</button>
            </div>
            {data.total > 0 && (
              <>
                <div className="ar-filters" style={{ marginTop: 16 }}>
                  <div className="pb-chips" role="group" aria-label="Lọc theo trạng thái">
                    {STATES.map((s) => (
                      <button key={s.key} type="button" className={`pb-chip${state === s.key ? ' on' : ''}`} aria-pressed={state === s.key} onClick={() => { setState(s.key); setPage(1); }}>{s.label}</button>
                    ))}
                  </div>
                  <input className="pb-input" type="search" placeholder="Tìm mã hoặc tên học sinh" aria-label="Tìm mã hoặc tên học sinh" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
                </div>
                {data.rows.length ? (
                  <div className="ar-scroll">
                    <table className="ar-table">
                      <thead><tr><th scope="col">Mã</th><th scope="col">Trạng thái</th><th scope="col">Học sinh</th><th scope="col"><span className="sr-only">Thao tác</span></th></tr></thead>
                      <tbody>
                        {data.rows.map((r: any) => (
                          <tr key={r.id}>
                            <td className="pc-code">{r.code}</td>
                            <td>{r.revokedAt ? 'Đã thu hồi' : r.usedAt ? `Đã dùng ${new Date(r.usedAt).toLocaleDateString('vi-VN')}` : 'Chưa dùng'}</td>
                            <td>{r.usedBy ? `${r.usedBy.fullName}${r.usedBy.className ? `, ${r.usedBy.className}` : ''}` : r.usedAt ? 'Tài khoản đã xóa' : '—'}</td>
                            <td className="n">
                              <button type="button" className="ar-link" disabled={!!busy} aria-label={`${r.revokedAt ? 'Khôi phục' : 'Thu hồi'} mã ${r.code}`} onClick={() => run(r.id, () => apiFetch(`/access/codes/${r.id}`, { method: 'PATCH', body: JSON.stringify({ revoked: !r.revokedAt }) }))}>
                                {r.revokedAt ? 'Khôi phục' : 'Thu hồi'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="ar-note">Không có mã nào khớp bộ lọc.</p>
                )}
                {data.pages > 1 && (
                  <div className="ar-go" style={{ marginTop: 14 }}>
                    <button type="button" className="btn btn-outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trang trước</button>
                    <span>Trang {data.page}/{data.pages}</span>
                    <button type="button" className="btn btn-outline" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Trang sau</button>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
