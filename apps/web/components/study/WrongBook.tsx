'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import LatexRenderer from '@/components/LatexRenderer';
import { ReasonPicker } from './ItemHelp';
import TheoryButton from './Theory';

const SHOW = [
  { key: 'due', label: 'Đến hạn ôn' },
  { key: 'learning', label: 'Đang ôn' },
  { key: 'done', label: 'Đã nhớ' },
];
const when = (d: number) => (d === 0 ? 'Đến hạn hôm nay' : d === 1 ? 'Ôn lại ngày mai' : `Ôn lại sau ${d} ngày`);

/** Sổ câu sai: câu tự vào sổ khi làm sai, nhắc ôn sau 1, 3, 7, 21 ngày. */
export default function WrongBook() {
  const router = useRouter();
  const [show, setShow] = useState('learning');
  const [topicId, setTopicId] = useState('');
  const [reason, setReason] = useState('');
  const [page, setPage] = useState(1);
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setError('');
    apiFetch(`/study/wrong?${new URLSearchParams({ show, topicId, reason, page: String(page) })}`)
      .then((x) => live && setD(x))
      .catch((e) => live && setError(e.message || 'Chưa tải được sổ câu sai'));
    return () => {
      live = false;
    };
  }, [show, topicId, reason, page]);

  async function review() {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch('/study/review', { method: 'POST', body: '{}' });
      router.push(`/student/exams/${r.examId}/take`);
    } catch (e: any) {
      setError(e.message || 'Chưa tạo được đề ôn');
      setBusy(false);
    }
  }
  const go = (f: () => void) => {
    f();
    setPage(1);
  };

  if (!d) return error ? <p className="sh-error" role="alert">{error}</p> : <p className="ar-note">Đang tải…</p>;
  const n: Record<string, number> = { due: d.due, learning: d.learning, done: d.done };
  return (
    <>
      <section className="card" aria-labelledby="wb-h">
        <div className="ar-map-head">
          <div>
            <h2 id="wb-h">{d.due ? `${d.due} câu cần ôn hôm nay` : d.learning ? 'Hôm nay không có câu nào đến hạn' : 'Sổ câu sai đang trống'}</h2>
            <p className="ar-note">
              {d.learning || d.done
                ? 'Câu làm sai tự vào sổ. Làm đúng thì hẹn ôn lại sau 3, 7 rồi 21 ngày; đúng đủ 4 lần là đã nhớ. Làm sai thì mai ôn lại.'
                : 'Khi em làm sai một câu, câu đó tự vào đây và được nhắc ôn đúng lúc.'}
            </p>
          </div>
          {d.due > 0 && <button type="button" className="btn" disabled={busy} onClick={review}>{busy ? 'Đang tạo đề…' : `Ôn ${Math.min(d.due, d.reviewSize)} câu`}</button>}
        </div>
      </section>
      {error && <p className="sh-error" role="alert">{error}</p>}

      {d.learning + d.done > 0 && (
        <>
          <div className="ar-filters" style={{ margin: 0 }}>
            <div className="pb-chips" role="group" aria-label="Chọn nhóm câu">
              {SHOW.map((s) => (
                <button key={s.key} type="button" className={`pb-chip${show === s.key ? ' on' : ''}`} aria-pressed={show === s.key} onClick={() => go(() => setShow(s.key))}>{s.label} ({n[s.key]})</button>
              ))}
            </div>
            <div className="st-selects">
              <select className="pb-input" aria-label="Lọc theo chủ đề" value={topicId} onChange={(e) => go(() => setTopicId(e.target.value))}>
                <option value="">Mọi chủ đề</option>
                {d.topics.map((t: any) => <option key={t.id} value={t.id}>{t.name} ({t.count})</option>)}
              </select>
              <select className="pb-input" aria-label="Lọc theo lý do sai" value={reason} onChange={(e) => go(() => setReason(e.target.value))}>
                <option value="">Mọi lý do</option>
                {d.reasons.map((r: any) => <option key={r.key} value={r.key}>{r.label} ({r.count})</option>)}
              </select>
            </div>
          </div>
          {!d.rows.length && <p className="ar-note">Không có câu nào trong nhóm này.</p>}
          {d.rows.map((r: any) => (
            <article key={r.questionId} className="card st-note">
              <header>
                <strong>{r.done ? 'Đã nhớ' : when(r.inDays)}</strong>
                <span className="st-steps" role="img" aria-label={`Đã ôn đúng ${r.stage} trên ${d.steps} lần`}>
                  {Array.from({ length: d.steps }, (_, i) => <i key={i} className={i < r.stage ? 'on' : ''} />)}
                </span>
                <span className="ar-note">{r.topic ? `${r.topic}, ` : ''}sai {r.wrong} lần</span>
              </header>
              <div className="rv-content"><LatexRenderer content={r.content} /></div>
              {!r.done && <ReasonPicker key={r.questionId} attemptId={r.attemptId} itemId={r.itemId} reasons={d.reasons} value={r.reason} />}
              <div className="st-links">
                <Link className="ar-link st-go" href={`/student/attempts?exam=${r.examId}&attempt=${r.attemptId}&cau=${r.itemId}`}>Xem bài em đã làm</Link>
                <TheoryButton theory={r.theory} />
              </div>
            </article>
          ))}
          {d.pages > 1 && (
            <nav className="ar-go" aria-label="Chuyển trang">
              <button type="button" className="btn btn-outline" disabled={d.page <= 1} onClick={() => setPage(d.page - 1)}>Trang trước</button>
              <span className="ar-note">Trang {d.page}/{d.pages}</span>
              <button type="button" className="btn btn-outline" disabled={d.page >= d.pages} onClick={() => setPage(d.page + 1)}>Trang sau</button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
