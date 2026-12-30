'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';

/** Thử thách 5 câu mỗi ngày, chuỗi ngày và huy hiệu. */
export default function DailyCard({ daily, badges, blocked }: { daily: any; badges: any[]; blocked: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function go() {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch('/arena/daily', { method: 'POST' });
      router.push(`/student/exams/${r.examId}/take`);
    } catch (e: any) {
      setError(e.message || 'Chưa mở được, em thử lại nhé');
      setBusy(false);
    }
  }

  return (
    <section className="card dl" aria-labelledby="dl-h">
      <div className="ar-map-head">
        <div>
          <h2 id="dl-h">Thử thách hôm nay</h2>
          <p className="ar-note">
            {daily.done
              ? 'Em đã xong hôm nay. Mai quay lại để nối dài chuỗi nhé.'
              : `${daily.count} câu, ưu tiên chủ đề em hay sai. Trả lời đủ cả ${daily.count} câu là tính một ngày, đúng sai đều được.`}
          </p>
        </div>
        <p className="dl-streak" aria-label={`Chuỗi ${daily.streak} ngày, dài nhất ${daily.best} ngày`}>
          <b>{daily.streak}</b>
          <span>ngày liền{daily.best > daily.streak ? `, dài nhất ${daily.best}` : ''}</span>
        </p>
        {!daily.done && (
          <button type="button" className="btn" disabled={busy || blocked} onClick={go}>
            {busy ? 'Đang mở…' : daily.started ? 'Làm tiếp' : `Làm ${daily.count} câu`}
          </button>
        )}
      </div>
      {blocked && !daily.done && <p className="ar-note">Em làm xong trận đang dở rồi mới mở được thử thách này.</p>}
      {error && <p className="sh-error" role="alert">{error}</p>}
      <ul className="dl-badges" aria-label="Huy hiệu Đấu trường">
        {badges.map((b) => (
          <li key={b.code} className={b.earned ? 'on' : ''} title={b.desc}>
            <span aria-hidden="true">{b.icon}</span>
            {b.name}
            <span className="sr-only">{b.earned ? ' (đã đạt)' : ' (chưa đạt)'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
