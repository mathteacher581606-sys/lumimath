'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { num } from '@/components/arena/shared';
import { STATE_LABEL, when } from './shared';

/** Các kỳ thi thử của học sinh, đặt đầu trang Thi thử online. */
export default function MockCards() {
  const [list, setList] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);

  useEffect(() => {
    apiFetch('/mock/mine').then(setList).catch((e) => setError(e.message || 'Chưa tải được kỳ thi thử'));
  }, []);

  if (error) return <p className="sh-error" role="alert">{error}</p>;
  if (!list) return null;
  const rank: Record<string, number> = { open: 0, upcoming: 1, closed: 2, published: 3 };
  const sorted = [...list].sort((a, b) => rank[a.state] - rank[b.state] || (a.state === 'upcoming' ? +new Date(a.openAt) - +new Date(b.openAt) : +new Date(b.openAt) - +new Date(a.openAt)));
  const shown = all ? sorted : sorted.slice(0, 6);
  return (
    <section aria-labelledby="mk-h" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h2 id="mk-h" style={{ fontSize: 22 }}>Kỳ thi thử</h2>
      {!list.length ? (
        <div className="sh-box"><p className="sh-muted">Chưa có kỳ thi nào. Khi thầy cô lên lịch, em sẽ nhận thông báo.</p></div>
      ) : (
        <div className="sh-cards">
          {shown.map((m) => {
            const done = m.entry?.submitted;
            const go =
              m.state === 'open' ? (done ? 'Đã nộp bài' : m.entry ? 'Làm tiếp' : 'Vào thi') : m.state === 'upcoming' ? 'Vào phòng chờ' : m.state === 'published' ? 'Xem kết quả' : 'Xem thông tin';
            return (
              <article key={m.id} className="sh-task">
                <span className="sh-task-meta">{STATE_LABEL[m.state]}</span>
                <h3 className="sh-task-title">{m.title}</h3>
                <span className="sh-task-course">Mở {when(m.openAt)}</span>
                <span className="sh-task-course">{m.count} câu, {m.minutes} phút, {m.teacher}</span>
                {m.state === 'published' && (
                  <span className="sh-task-course">{m.entry?.score != null ? <strong>{num(m.entry.score)}/{num(m.totalScore)} điểm</strong> : 'Em không dự thi'}</span>
                )}
                <Link href={`/student/mock/${m.id}`} className={`btn ${m.state === 'open' && !done ? 'sh-btn-accent' : 'btn-outline'} mk-go`}>{go}</Link>
              </article>
            );
          })}
        </div>
      )}
      {sorted.length > shown.length && (
        <button type="button" className="ar-link" onClick={() => setAll(true)}>Xem tất cả {sorted.length} kỳ thi</button>
      )}
    </section>
  );
}
