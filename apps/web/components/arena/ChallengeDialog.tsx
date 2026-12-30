'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { clock, num, signed } from './shared';

/** Khung hộp thoại của Đấu trường: đóng bằng Esc, bấm ra ngoài hoặc nút Đóng; trả tiêu điểm về nút đã bấm. */
export function ArenaDialog({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('keydown', esc);
      before?.focus?.();
    };
  }, []);
  return (
    <div className="ex-modal-backdrop" onClick={onClose}>
      <div ref={box} tabIndex={-1} className={`ex-modal ar-dialog${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="ar-dialog-head">
          <h2>{title}</h2>
          <button type="button" className="ar-link" onClick={onClose}>Đóng</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function MinutePicker({ options, value, onChange }: { options: number[]; value: number; onChange: (m: number) => void }) {
  return (
    <fieldset className="ar-step">
      <legend>Thời gian làm bài</legend>
      <div className="pb-chips">
        {options.map((m) => (
          <button key={m} type="button" className={`pb-chip${m === value ? ' on' : ''}`} aria-pressed={m === value} onClick={() => onChange(m)}>
            {m} phút
          </button>
        ))}
      </div>
      {options.length > 1 && <p className="ar-note" style={{ marginTop: 8 }}>Mốc càng ngắn, thưởng thời gian càng cao.</p>}
    </fieldset>
  );
}

export const middle = (list: number[]) => list[Math.floor(list.length / 2)];

/** Mở một thử thách. Lần đầu: vào thi, tính kết quả. Đã làm rồi: xem kết quả lần đầu và luyện lại. */
export default function ChallengeDialog({ lv, item, pass, onClose }: { lv: any; item: any; pass: number; onClose: () => void }) {
  const router = useRouter();
  const [minutes, setMinutes] = useState(middle(lv.minutes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function go(path: string, body: any) {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
      router.push(`/student/exams/${r.examId}/take`);
    } catch (e: any) {
      setError(e.message || 'Chưa mở được đề, em thử lại nhé');
      setBusy(false);
    }
  }

  const f = item.first;
  const p = item.practice;
  // Lời thách đấu trên đề ngẫu nhiên không thuộc bản đồ thử thách nên không có chế độ luyện lại
  const replay = item.done && !item.shared;
  return (
    <ArenaDialog title={item.n ? `Thử thách số ${item.n}` : 'Lời thách đấu của bạn em'} onClose={onClose}>
      <p className="ar-note">
        {item.title}. Loại {lv.level}{item.count ? `, ${item.count} câu, ${num(item.totalScore)} điểm` : ''}.
      </p>
      {replay ? (
        <>
          {f ? (
            <div className="ar-first">
              <span>Kết quả chính thức (lần đầu)</span>
              <b>{num(f.score)}/{num(f.maxScore)}</b>
              <span className="ar-note">
                {f.score / f.maxScore >= pass - 1e-9 ? 'Đã vượt ải' : 'Chưa vượt ải'}, làm trong {clock(f.seconds)}, {signed(f.exp)} điểm tích lũy.
              </span>
              <Link href={`/student/arena/${f.id}`}>Xem kết quả và chủ đề nên ôn</Link>
            </div>
          ) : (
            <p>Em đã luyện đề này trước đó nên không có kết quả chính thức.</p>
          )}
          <p className="ar-note">
            Luyện lại không giới hạn thời gian và số lần, không thay đổi kết quả lần đầu.
            {p.times > 0 && ` Em đã luyện ${p.times} lần, cao nhất ${num(p.best)}/${num(item.totalScore)}.`}
          </p>
        </>
      ) : (
        <>
          <MinutePicker options={lv.minutes} value={minutes} onChange={setMinutes} />
          <p className="ar-note">
            {item.done
              ? 'Em đã làm đề này nên lần này không tính điểm tích lũy.'
              : `Chỉ tính kết quả lần đầu, thầy cô xem được điểm này. Đạt từ ${pass * 100}% là vượt ải và được cộng điểm tích lũy, thấp hơn sẽ bị trừ.`}{' '}
            Đồng hồ chạy ngay khi vào thi và không dừng khi em thoát ra. Rời trang quá 5 lần thì bài tự nộp.
          </p>
        </>
      )}
      {error && <p className="sh-error" role="alert">{error}</p>}
      <div className="ar-go">
        {replay ? (
          <button type="button" className="btn" disabled={busy} onClick={() => go('/arena/practice', { examId: item.id })}>
            {busy ? 'Đang mở đề…' : p.open ? 'Luyện tiếp bài đang dở' : 'Luyện lại'}
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => go('/arena/start', { level: lv.level, minutes, examId: item.id })}>
            {busy ? 'Đang chuẩn bị đề…' : `Vào thi, ${minutes} phút`}
          </button>
        )}
      </div>
    </ArenaDialog>
  );
}
