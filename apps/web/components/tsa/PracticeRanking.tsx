'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

type Row = { rank: number; name: string; isMe: boolean; pct: number; score: number; examsDone: number; timeSpent: number };

export default function PracticeRanking({ kind, exams }: { kind: string; exams: any[] }) {
  const [examId, setExamId] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    const qs = `kind=${kind}${examId ? `&examId=${examId}` : ''}`;
    apiFetch(`/exams/practice-room/leaderboard?${qs}`)
      .then((d) => live && setData(d))
      .catch(() => live && setError('Chưa tải được bảng xếp hạng.'));
    return () => {
      live = false;
    };
  }, [kind, examId]);

  const rows: Row[] = data ? [...data.top, ...(data.me ? [data.me] : [])] : [];
  const fmtTime = (s: number) => (s ? `${Math.floor(s / 60)} phút` : '—');

  return (
    <div>
      <div className="tsa-lobby-tools">
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5 }}>
          Xếp hạng theo
          <select value={examId} onChange={(e) => setExamId(e.target.value)} style={{ maxWidth: 260 }}>
            <option value="">Tổng hợp tất cả các đề</option>
            {exams.map((e) => (
              <option key={e.id} value={e.id}>{e.title}</option>
            ))}
          </select>
        </label>
        {data && (
          <span className="tsa-note" style={{ margin: 0 }}>
            {data.participants} bạn đã thi · {data.classmates} bạn cùng khóa học
          </span>
        )}
      </div>

      {error ? (
        <div className="card" style={{ padding: 24, color: 'var(--color-danger)' }}>{error}</div>
      ) : !data ? (
        <p>Đang tải…</p>
      ) : rows.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 36, color: 'var(--color-muted)' }}>
          Chưa có bạn nào nộp bài{examId ? ' ở đề này' : ''}. Hãy là người đầu tiên!
        </div>
      ) : (
        <div className="tsa-rank">
          {rows.map((r, i) => (
            <div key={r.rank + r.name} className={`tsa-rank-row${r.isMe ? ' me' : ''}${data.me && i === rows.length - 1 ? ' gap' : ''}`}>
              <div className={`tsa-rank-no${r.rank <= 3 ? ' top' : ''}`}>{r.rank}</div>
              <div className="tsa-rank-name">
                {r.name}
                {r.isMe && <span className="badge" style={{ marginLeft: 8 }}>Bạn</span>}
              </div>
              <div className="tsa-rank-meta">
                {examId ? fmtTime(r.timeSpent) : `${r.examsDone} đề`}
              </div>
              <div className="tsa-rank-pct">
                {examId ? `${r.score}/${data.totalScore}` : `${r.pct}%`}
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="tsa-note">
        Chỉ so với các bạn học cùng khóa học. Mỗi bạn tính điểm cao nhất của mình; tên các bạn khác được rút gọn.
        {!examId && ' Xếp hạng tổng hợp theo điểm cao nhất trung bình trên các đề đã làm.'}
      </p>
    </div>
  );
}
