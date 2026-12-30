'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { num, Rank } from './shared';

const PERIODS = [
  { key: 'week', label: 'Tuần này' },
  { key: 'month', label: 'Tháng này' },
  { key: 'season', label: 'Cả mùa ôn thi' },
];

/** Bảng xếp hạng điểm tích lũy. Học sinh: lọc theo khóa hoặc lớp mình; giáo viên: mọi khóa, mọi lớp của mình. */
export default function ArenaRanking({ courses, classes }: { courses: { id: string; title: string }[]; classes: string[] }) {
  const [period, setPeriod] = useState('week');
  const [scope, setScope] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setError('');
    const [kind, ...rest] = scope.split(':');
    const qs = new URLSearchParams({ period });
    if (rest.length) qs.set(kind, rest.join(':'));
    apiFetch(`/arena/leaderboard?${qs}`)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e.message || 'Chưa tải được bảng xếp hạng'));
    return () => {
      live = false;
    };
  }, [period, scope]);

  return (
    <section className="card" aria-labelledby="ar-rank-h">
      <h2 id="ar-rank-h">Bảng xếp hạng điểm tích lũy</h2>
      <div className="ar-filters">
        <div className="pb-chips" role="group" aria-label="Thời gian xếp hạng">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" className={`pb-chip${period === p.key ? ' on' : ''}`} aria-pressed={period === p.key} onClick={() => setPeriod(p.key)}>
              {p.label}
            </button>
          ))}
        </div>
        {courses.length + classes.length > 0 && (
          <select className="pb-input" aria-label="Lọc theo khóa học hoặc lớp" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">Tất cả học sinh</option>
            {classes.map((c) => (
              <option key={c} value={`className:${c}`}>Lớp {c}</option>
            ))}
            {courses.map((c) => (
              <option key={c.id} value={`courseId:${c.id}`}>Khóa: {c.title}</option>
            ))}
          </select>
        )}
      </div>
      {error ? (
        <p className="sh-error" role="alert">{error}</p>
      ) : !data ? (
        <p className="ar-note">Đang tải…</p>
      ) : !data.rows.length ? (
        <p className="ar-note">Chưa có ai ghi điểm trong khoảng này. Trận đầu tiên sẽ mở bảng.</p>
      ) : (
        <div className="ar-scroll">
          <table className="ar-table">
            <thead>
              <tr>
                <th scope="col">Hạng</th>
                <th scope="col">Học sinh</th>
                <th scope="col" className="opt">Lớp</th>
                <th scope="col" className="n opt">Số trận</th>
                <th scope="col" className="n">Điểm tích lũy</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r: any, i: number) => (
                <tr key={r.rank} className={`${r.me ? 'me' : ''}${i > 0 && r.rank > data.rows[i - 1].rank + 1 ? ' gap' : ''}`}>
                  <td><Rank n={r.rank} /></td>
                  <td>{r.name}{r.me ? ' (em)' : ''}{r.className && <small>{r.className}</small>}</td>
                  <td className="opt">{r.className || '—'}</td>
                  <td className="n opt">{r.matches}</td>
                  <td className="n">{num(r.exp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
