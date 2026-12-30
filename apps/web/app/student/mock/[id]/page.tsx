'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { clock, num, Rank } from '@/components/arena/shared';
import { binOf, countdown, Histogram, Stats, when } from '@/components/mock/shared';

/** Phòng chờ kỳ thi thử; nộp xong quay lại đây chờ điểm; tới giờ công bố thì hiện kết quả và xếp hạng. */
export default function MockRoomPage() {
  const { id } = useParams() as { id: string };
  const router = useRouter();
  const [m, setM] = useState<any>(null);
  const [res, setRes] = useState<any>(null);
  const [error, setError] = useState('');
  const [actError, setActError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const skew = useRef(0); // giờ máy chủ trừ giờ máy em

  const load = useCallback(() => {
    apiFetch(`/mock/${id}/lobby`)
      .then((d) => {
        skew.current = +new Date(d.now) - Date.now();
        setNow(Date.now() + skew.current);
        setM(d);
        setError('');
        if (d.state === 'published') apiFetch(`/mock/${id}/result`).then(setRes).catch((e) => setError(e.message));
      })
      .catch((e) => setError(e.message || 'Chưa tải được kỳ thi'));
  }, [id]);

  useEffect(load, [load]);

  // Đồng hồ chạy mỗi giây; báo có mặt mỗi 30 giây
  const live = m && m.state !== 'published';
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now() + skew.current), 1000);
    const p = setInterval(load, 30000);
    return () => {
      clearInterval(t);
      clearInterval(p);
    };
  }, [live, load]);

  // Tới mốc giờ kế tiếp thì hỏi lại máy chủ một lần (rải ngẫu nhiên để cả lớp không gọi cùng lúc)
  const next = !m ? 0 : +new Date(m.state === 'upcoming' ? m.openAt : m.state === 'open' ? m.closeAt : m.resultsAt);
  useEffect(() => {
    if (!m || m.state === 'published') return;
    const wait = next - (Date.now() + skew.current);
    if (wait > 20 * 86400000) return;
    const t = setTimeout(load, Math.max(1000, wait + 300 + Math.random() * 2500));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m?.state, next, load]);

  async function start() {
    setBusy(true);
    setActError('');
    try {
      await document.documentElement.requestFullscreen?.();
    } catch {
      /* điện thoại không hỗ trợ toàn màn hình */
    }
    try {
      const r = await apiFetch(`/mock/${id}/start`, { method: 'POST' });
      router.push(`/student/exams/${r.examId}/take`);
    } catch (e: any) {
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      setActError(e.message || 'Chưa vào thi được, em thử lại nhé');
      setBusy(false);
    }
  }

  if (error && !m)
    return (
      <div className="page-container ar">
        <p className="sh-error" role="alert">{error}</p>
        <Link href="/student/exams">Về Thi thử online</Link>
      </div>
    );
  if (!m) return <div className="page-container"><p className="ar-note">Đang tải…</p></div>;

  const submitted = m.entry?.submitted;
  const left = next - now;
  const late = m.state === 'open' && +new Date(m.closeAt) - now < m.minutes * 60000;
  return (
    <div className="page-container ar" style={{ maxWidth: 900 }}>
      <header>
        <h1 className="page-title">{m.title}</h1>
        <p className="page-subtitle">{m.count} câu, {num(m.totalScore)} điểm, {m.minutes} phút. {m.teacher}.</p>
      </header>

      {m.state !== 'published' && (
        <section className="card mk-room" aria-labelledby="mk-r-h">
          {m.state === 'upcoming' && (
            <>
              <h2 id="mk-r-h">Phòng chờ</h2>
              <p>Kỳ thi mở lúc {when(m.openAt)}. Nút “Vào thi” sẽ hiện đúng giờ, em không cần tải lại trang.</p>
              <div className="mk-clock" role="timer" aria-label={`Còn ${countdown(left)}`}>{countdown(left)}</div>
            </>
          )}
          {m.state === 'open' && !submitted && (
            <>
              <h2 id="mk-r-h">{m.entry ? 'Em đang làm dở bài này' : 'Kỳ thi đang mở'}</h2>
              <p>
                {m.entry
                  ? 'Đồng hồ vẫn đang chạy. Em vào làm tiếp ngay nhé.'
                  : late
                    ? `Kỳ thi đóng sau ${countdown(left)} nên em không còn đủ ${m.minutes} phút.`
                    : `Em có ${m.minutes} phút tính từ lúc vào thi. Kỳ thi đóng lúc ${when(m.closeAt)}.`}
              </p>
            </>
          )}
          {submitted && (
            <>
              <h2 id="mk-r-h">Đã nộp bài</h2>
              <p>Điểm, lời giải và xếp hạng công bố lúc {when(m.resultsAt)} để công bằng cho các bạn thi sau.</p>
              <p className="ar-note">Em không nhắn đề hay đáp án cho bạn khác nhé.</p>
            </>
          )}
          {m.state === 'closed' && !submitted && (
            <>
              <h2 id="mk-r-h">Kỳ thi đã đóng</h2>
              <p>{m.entry ? 'Bài của em đang được nộp tự động.' : 'Em không dự kỳ thi này.'} Kết quả công bố lúc {when(m.resultsAt)}.</p>
            </>
          )}

          {!submitted && m.state !== 'closed' && (
            <ul className="xl-rules">
              <li>Mỗi em một lượt làm bài. Đồng hồ không dừng khi em thoát ra.</li>
              <li>Rời trang hoặc thoát toàn màn hình quá {m.maxLeaves} lần, bài tự nộp. Tải lại trang cũng tính là rời trang.</li>
              <li>Bài chỉ mở trên một máy. Mất mạng thì vào lại để làm tiếp, bài tự lưu mỗi 15 giây.</li>
            </ul>
          )}
          {actError && <p className="sh-error" role="alert">{actError}</p>}
          {m.state === 'open' && !submitted && (
            <div className="ar-go">
              <button type="button" className="btn" disabled={busy} onClick={start}>{busy ? 'Đang mở đề…' : m.entry ? 'Làm tiếp' : 'Vào thi'}</button>
            </div>
          )}
        </section>
      )}

      {m.state === 'published' && !res && !error && <p className="ar-note">Đang tải kết quả…</p>}
      {m.state === 'published' && error && <p className="sh-error" role="alert">{error}</p>}
      {res && (
        <>
          <section className="card mk-room" aria-labelledby="mk-s-h">
            <h2 id="mk-s-h">Kết quả của em</h2>
            {res.mine ? (
              <>
                <p className="mk-score"><b>{num(res.mine.score)}</b>/{num(res.totalScore)} điểm</p>
                <p>Hạng {res.mine.rank} trên {res.players} bạn dự thi, làm trong {clock(res.mine.seconds)}.</p>
                <div className="ar-acts" style={{ marginTop: 0 }}>
                  <Link className="btn" href={`/student/attempts?attempt=${res.attemptId}`}>Xem bài làm và lời giải</Link>
                </div>
              </>
            ) : (
              <p>Em không dự kỳ thi này.</p>
            )}
          </section>
          {res.summary && (
            <section className="card" aria-labelledby="mk-p-h">
              <h2 id="mk-p-h">Phổ điểm cả lớp</h2>
              <Stats s={res.summary} max={res.totalScore} />
              <Histogram bins={res.bins} mine={res.mine ? binOf(res.mine.score, res.totalScore) : null} />
            </section>
          )}
          {res.rows.length > 0 && (
            <section className="card" aria-labelledby="mk-b-h">
              <h2 id="mk-b-h">Xếp hạng</h2>
              <p className="ar-note" style={{ marginBottom: 8 }}>Điểm cao xếp trước, bằng điểm thì ai nhanh hơn.{res.players > 30 ? ' Hiện 30 bạn đầu.' : ''}</p>
              <div className="ar-scroll">
                <table className="ar-table">
                  <thead><tr><th scope="col">Hạng</th><th scope="col">Học sinh</th><th scope="col" className="opt">Lớp</th><th scope="col" className="n">Điểm</th><th scope="col" className="n">Thời gian</th></tr></thead>
                  <tbody>
                    {res.rows.map((r: any, i: number) => (
                      <tr key={i} className={r.me ? 'me' : ''}>
                        <td><Rank n={r.rank} /></td>
                        <td>{r.name}{r.me ? ' (em)' : ''}{r.className && <small>{r.className}</small>}</td>
                        <td className="opt">{r.className || '—'}</td>
                        <td className="n">{num(r.score)}</td>
                        <td className="n">{clock(r.seconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
      <Link href="/student/exams">Về Thi thử online</Link>
    </div>
  );
}
