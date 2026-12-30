'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { num } from './shared';

/** Luyện tập với đề thầy cô đã đưa vào Đấu trường: không giờ, xem đáp án từng câu, không tính điểm tích lũy. */
export default function ArenaPractice({ levels }: { levels: any[] }) {
  const router = useRouter();
  const [level, setLevel] = useState(0);
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const all = levels.flatMap((l) => l.exams.map((e: any) => ({ ...e, level: l.level })));
  const list = all.filter((e) => !level || e.level === level);
  const cur = list.find((e) => e.id === picked);

  function status(e: any) {
    const p = e.practice;
    if (p.open) return 'Đang luyện dở, bài đã lưu';
    if (p.times) return `Đã luyện ${p.times} lần, cao nhất ${num(p.best)}/${num(e.totalScore)}`;
    return e.done ? 'Đã đấu đề này' : 'Chưa làm';
  }

  async function start() {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch('/arena/practice', { method: 'POST', body: JSON.stringify({ examId: picked }) });
      router.push(`/student/exams/${r.examId}/take`);
    } catch (e: any) {
      setError(e.message || 'Chưa mở được đề, em thử lại nhé');
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="ar-prac-h">
      <h2 id="ar-prac-h">Luyện tập với đề của thầy cô</h2>
      <p className="ar-note" style={{ marginBottom: 16 }}>
        Không giới hạn thời gian và số lần. Câu trắc nghiệm chọn xong biết đúng sai và xem lời giải ngay, các câu khác xem sau khi nộp. Không cộng, không trừ điểm tích lũy.
      </p>
      {!all.length ? (
        <p className="ar-note">Thầy cô chưa đưa đề nào vào Đấu trường. Em quay lại sau nhé.</p>
      ) : (
        <>
          <div className="pb-chips" role="group" aria-label="Lọc theo loại đề" style={{ marginBottom: 12 }}>
            {[0, ...levels.map((l) => l.level)].map((n) => (
              <button key={n} type="button" className={`pb-chip${level === n ? ' on' : ''}`} aria-pressed={level === n} onClick={() => setLevel(n)}>
                {n ? `Loại ${n}` : 'Tất cả'}
              </button>
            ))}
          </div>
          {list.length ? (
            <div className="ar-picks" style={{ marginBottom: 16 }}>
              {list.map((e) => (
                <button key={e.id} type="button" className={`ar-pick${picked === e.id ? ' on' : ''}`} aria-pressed={picked === e.id} onClick={() => setPicked(e.id)}>
                  <span className="ar-dot" />
                  <span>
                    {e.title}
                    <small>Loại {e.level}, {e.count} câu. {status(e)}</small>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="ar-note" style={{ marginBottom: 16 }}>Loại này chưa có đề.</p>
          )}
          {cur && !cur.done && (
            <p className="pb-warn" role="status" style={{ marginBottom: 12 }}>
              Em chưa đấu đề này. Mở ra luyện tập rồi thì khi thi đấu đề này sẽ không được tính điểm tích lũy nữa.
            </p>
          )}
          {error && <p className="sh-error" role="alert" style={{ marginBottom: 12 }}>{error}</p>}
          <div className="ar-go">
            <button type="button" className="btn" disabled={!cur || busy} onClick={start}>
              {busy ? 'Đang mở đề…' : cur?.practice.open ? 'Luyện tiếp' : 'Bắt đầu luyện tập'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
