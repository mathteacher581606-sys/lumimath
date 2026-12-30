'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { ArenaDialog, middle, MinutePicker } from './ChallengeDialog';
import { num } from './shared';

const digit = () => String(Math.floor(Math.random() * 10));

/** Quay bốc đề ngẫu nhiên: bốn ô số dừng lần lượt thành mã đề, rồi máy chủ bốc câu từ ngân hàng khi vào thi. */
export default function SpinDialog({ lv, pass, onClose }: { lv: any; pass: number; onClose: () => void }) {
  const router = useRouter();
  const [minutes, setMinutes] = useState(middle(lv.minutes));
  const [teacherId, setTeacherId] = useState(lv.random[0].id);
  const [reels, setReels] = useState(['?', '?', '?', '?']);
  const [fixed, setFixed] = useState(0); // số ô đã dừng; 4 = quay xong
  const [spinning, setSpinning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const timer = useRef<any>(null);
  useEffect(() => () => clearInterval(timer.current), []);

  function spin() {
    const code = [digit(), digit(), digit(), digit()];
    setError('');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setReels(code);
      setFixed(4);
      return;
    }
    setSpinning(true);
    setFixed(0);
    let tick = 0;
    timer.current = setInterval(() => {
      tick++;
      const stop = Math.max(0, Math.floor((tick - 8) / 5) + 1); // ô đầu dừng sau 0,6 giây, mỗi ô sau thêm 0,35 giây
      setReels(code.map((c, i) => (i < stop ? c : digit())));
      setFixed(Math.min(4, stop));
      if (stop >= 4) {
        clearInterval(timer.current);
        setSpinning(false);
      }
    }, 70);
  }

  async function start() {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch('/arena/start', {
        method: 'POST',
        body: JSON.stringify({ level: lv.level, minutes, teacherId, code: reels.join('') }),
      });
      router.push(`/student/exams/${r.examId}/take`);
    } catch (e: any) {
      setError(e.message || 'Chưa bốc được đề, em thử lại nhé');
      setBusy(false);
    }
  }

  const ready = fixed === 4 && !spinning;
  return (
    <ArenaDialog title="Quay bốc đề ngẫu nhiên" onClose={onClose}>
      <p className="ar-note">Đề loại {lv.level} mới, bốc từ ngân hàng câu hỏi và ưu tiên câu em chưa làm.</p>
      <div className="ar-reels" aria-hidden="true">
        {reels.map((r, i) => (
          <span key={i} className={i < fixed ? 'on' : ''}>{r}</span>
        ))}
      </div>
      <p className="ar-reel-cap" role="status">{spinning ? 'Đang quay…' : ready ? `Em bốc được mã đề ${reels.join('')}` : 'Bấm “Quay” để bốc mã đề'}</p>
      {lv.random.length > 1 && (
        <fieldset className="ar-step">
          <legend>Ngân hàng câu hỏi</legend>
          <div className="pb-chips">
            {lv.random.map((t: any) => (
              <button key={t.id} type="button" className={`pb-chip${teacherId === t.id ? ' on' : ''}`} aria-pressed={teacherId === t.id} onClick={() => setTeacherId(t.id)}>
                {t.fullName}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <MinutePicker options={lv.minutes} value={minutes} onChange={setMinutes} />
      <p className="ar-note">
        Đạt từ {pass * 100}% được cộng điểm tích lũy, thấp hơn sẽ bị trừ, nhiều nhất {num(lv.base * 0.3)} điểm. Đồng hồ chạy ngay khi vào thi. Rời trang quá 5 lần thì bài tự nộp.
      </p>
      {error && <p className="sh-error" role="alert">{error}</p>}
      <div className="ar-go">
        {ready && (
          <button type="button" className="btn" disabled={busy} onClick={start}>{busy ? 'Đang chuẩn bị đề…' : `Vào thi, ${minutes} phút`}</button>
        )}
        <button type="button" className={`btn${ready ? ' btn-outline' : ''}`} disabled={spinning || busy} onClick={spin}>{ready ? 'Quay lần nữa' : spinning ? 'Đang quay…' : 'Quay'}</button>
      </div>
    </ArenaDialog>
  );
}
