'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import LatexRenderer from '@/components/LatexRenderer';
import { Images } from './ItemHelp';

/** Các câu em đã hỏi thầy cô. */
export default function MyAsks() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    apiFetch('/study/asks').then(setRows).catch((e) => setError(e.message || 'Chưa tải được câu hỏi'));
  }, []);
  if (!rows) return error ? <p className="sh-error" role="alert">{error}</p> : <p className="ar-note">Đang tải…</p>;
  if (!rows.length)
    return (
      <section className="card">
        <h2>Em chưa hỏi câu nào</h2>
        <p>Khi xem lại bài mà chưa hiểu lời giải, bấm “Em chưa hiểu câu này” dưới câu đó để hỏi thầy cô.</p>
        <p style={{ marginTop: 12 }}><Link className="ar-link st-go" href="/student/attempts">Mở lịch sử làm bài</Link></p>
      </section>
    );
  return (
    <>
      {rows.map((r) => (
        <article key={r.id} className="card st-note">
          <header>
            <strong>{r.status === 'ANSWERED' ? 'Thầy cô đã trả lời' : 'Đang chờ trả lời'}</strong>
            <span className="ar-note">{r.topic ? `${r.topic}, ` : ''}hỏi ngày {new Date(r.at).toLocaleDateString('vi-VN')}</span>
          </header>
          <div className="rv-content"><LatexRenderer content={r.content} /></div>
          <div className="rq">
            <strong>Em hỏi</strong>
            {r.text && <p className="st-pre">{r.text}</p>}
            <Images urls={r.images} label="Ảnh em gửi" />
          </div>
          {r.explain && (
            <div className="rv-solution">
              <strong>Thầy cô giải thích</strong>
              {r.explain.text && <LatexRenderer content={r.explain.text} />}
              <Images urls={r.explain.images} label="Ảnh thầy cô gửi" />
            </div>
          )}
          {r.link && <Link className="ar-link st-go" href={r.link}>Xem trong bài làm</Link>}
        </article>
      ))}
    </>
  );
}
