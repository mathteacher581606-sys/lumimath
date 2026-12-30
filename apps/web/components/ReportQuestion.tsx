'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/api';

const REASONS = [
  { key: 'ANSWER', label: 'Đáp án sai' },
  { key: 'CONTENT', label: 'Đề bài sai hoặc thiếu' },
  { key: 'IMAGE', label: 'Hình vẽ, công thức hiện sai' },
  { key: 'SOLUTION', label: 'Lời giải sai hoặc khó hiểu' },
];

/** Nút "Báo lỗi câu này" dưới mỗi câu khi học sinh xem lại bài. */
export default function ReportQuestion({ attemptId, itemId, n }: { attemptId: string; itemId: string; n: number }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function send() {
    if (!reason) return setError('Em chọn câu bị lỗi gì nhé');
    setBusy(true);
    setError('');
    try {
      await apiFetch('/insight/report', { method: 'POST', body: JSON.stringify({ attemptId, itemId, reason, note }) });
      setSent(true);
      setOpen(false);
    } catch (e: any) {
      setError(e.message || 'Chưa gửi được, em thử lại nhé');
    } finally {
      setBusy(false);
    }
  }

  if (sent) return <p className="ar-note" role="status">Đã gửi thầy cô. Em sẽ nhận thông báo khi câu này được xem lại.</p>;
  if (!open)
    return (
      <button type="button" className="ar-link rq-open" aria-label={`Báo lỗi câu ${n}`} onClick={() => setOpen(true)}>
        Báo lỗi câu này
      </button>
    );
  return (
    <div className="rq" role="group" aria-label={`Báo lỗi câu ${n}`}>
      <strong>Câu {n} bị lỗi gì?</strong>
      <div className="pb-chips">
        {REASONS.map((r) => (
          <button key={r.key} type="button" className={`pb-chip${reason === r.key ? ' on' : ''}`} aria-pressed={reason === r.key} onClick={() => {
              setReason(r.key);
              setError('');
            }}>
            {r.label}
          </button>
        ))}
      </div>
      <textarea
        className="pb-input rq-note"
        rows={2}
        maxLength={500}
        aria-label="Ghi thêm cho thầy cô"
        placeholder="Ghi thêm nếu có, ví dụ: em tính ra 3"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      {error && <p className="sh-error" role="alert">{error}</p>}
      <div className="ar-go">
        <button type="button" className="btn" disabled={busy} onClick={send}>{busy ? 'Đang gửi…' : 'Gửi thầy cô'}</button>
        <button type="button" className="btn btn-outline" onClick={() => setOpen(false)}>Hủy</button>
      </div>
    </div>
  );
}
