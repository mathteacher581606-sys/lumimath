'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { num, Rank } from './shared';

/** Vinh danh theo tháng hoặc cả mùa: top 3 điểm tích lũy và 3 bạn tiến bộ nhất. */
export default function ArenaHonors() {
  const [key, setKey] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setError('');
    apiFetch(`/arena/honors${key ? `?key=${key}` : ''}`)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e.message || 'Chưa tải được bảng vinh danh'));
    return () => {
      live = false;
    };
  }, [key]);

  if (error) return <p className="sh-error" role="alert">{error}</p>;
  if (!data?.key) return null; // chưa có trận nào thì chưa có gì để vinh danh
  const row = (r: any, right: string, sub: string) => (
    <li key={r.rank} className={r.me ? 'me' : ''}>
      <Rank n={r.rank} />
      <span>
        <strong>{r.name}{r.me ? ' (em)' : ''}</strong>
        <span className="ar-note">{[r.className, sub].filter(Boolean).join(', ')}</span>
      </span>
      <b>{right}</b>
    </li>
  );
  return (
    <section className="card" aria-labelledby="hn-h">
      <div className="ar-filters">
        <h2 id="hn-h" style={{ margin: 0 }}>Vinh danh</h2>
        <select className="pb-input" aria-label="Chọn tháng hoặc mùa" value={data.key} onChange={(e) => setKey(e.target.value)}>
          {data.options.map((o: any) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
      </div>
      <div className="hn-cols">
        <div>
          <h3>Điểm tích lũy cao nhất</h3>
          {data.top.length ? (
            <ol className="hn-list">{data.top.map((r: any) => row(r, num(r.exp), `${r.matches} trận`))}</ol>
          ) : (
            <p className="ar-note">Chưa có bạn nào có điểm tích lũy trong kỳ này.</p>
          )}
        </div>
        <div>
          <h3>Tiến bộ nhất</h3>
          {data.improved.length ? (
            <ol className="hn-list">{data.improved.map((r: any) => row(r, `+${num(r.gain)}%`, `loại ${r.level}, ${r.matches} trận`))}</ol>
          ) : (
            <p className="ar-note">Chưa đủ căn cứ. Cần ít nhất 4 trận cùng một loại đề trong kỳ.</p>
          )}
        </div>
      </div>
      <p className="ar-note" style={{ marginTop: 12 }}>Tiến bộ là điểm nửa sau so với nửa đầu của kỳ, chỉ so các trận cùng loại đề.</p>
    </section>
  );
}
