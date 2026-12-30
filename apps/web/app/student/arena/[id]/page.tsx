'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import PasscodeGate from '@/components/PasscodeGate';
import { clock, ExamBoard, num, signed, TYPE_LABEL } from '@/components/arena/shared';

export default function ArenaResultPage() {
  return (
    <PasscodeGate title="Đấu trường ôn thi tốt nghiệp">
      <ArenaResultPageBody />
    </PasscodeGate>
  );
}

function ArenaResultPageBody() {
  const { id } = useParams() as { id: string };
  const router = useRouter();
  const [m, setM] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    apiFetch(`/arena/match/${id}`).then(setM).catch((e) => setError(e.message || 'Chưa tải được kết quả'));
  }, [id]);

  async function practice(topicIds: string[], count: number) {
    setBusy(true);
    setNote('');
    try {
      const d = await apiFetch('/exams/practice', {
        method: 'POST',
        body: JSON.stringify({ mode: 'topics', teacherId: m.teacherId, topicIds, count }),
      });
      router.push(`/student/exams/${d.examId}/take`);
    } catch (e: any) {
      setNote(e.message);
      setBusy(false);
    }
  }

  async function share() {
    const url = `${window.location.origin}/student/arena?thach=${m.examId}`;
    try {
      await navigator.clipboard.writeText(url);
      setNote('Đã chép đường dẫn. Em gửi cho bạn cùng khóa để đấu trên đúng đề này.');
    } catch {
      setNote(url);
    }
  }

  if (error)
    return (
      <div className="page-container ar">
        <p className="sh-error" role="alert">{error}</p>
        <Link href="/student/arena">Về Đấu trường</Link>
      </div>
    );
  if (!m) return <div className="page-container"><p className="ar-note">Đang tải kết quả…</p></div>;

  const pct = m.maxScore ? Math.floor((m.score / m.maxScore) * 100) : 0;
  const a = m.advice;
  return (
    <div className="page-container ar" style={{ maxWidth: 900 }}>
      <header>
        <h1 className="page-title">Kết quả trận đấu</h1>
        <p className="page-subtitle">{m.n ? `Thử thách số ${m.n}: ` : ''}{m.title}. Loại {m.level}: {m.levelName}.</p>
      </header>

      <section className="card ar-hero" aria-label="Điểm của trận">
        <div className="sh-ring ex-result-ring" role="img" aria-label={`${num(m.score)} trên ${num(m.maxScore)} điểm`} style={{ ['--p' as any]: `${pct}%` }}>
          <div className="sh-ring-inner">
            <span className="ex-result-score">{num(m.score)}</span>
            <span className="sh-ring-cap">/ {num(m.maxScore)}</span>
          </div>
        </div>
        <div className="ar-exp">
          <b className={m.exp < 0 ? 'minus' : ''}>{signed(m.exp)}</b>
          <span>điểm tích lũy</span>
          <span className="ar-note">
            {!m.counted
              ? 'Em đã làm đề này trước đó nên trận này không cộng, không trừ điểm tích lũy.'
              : m.expBase < 0
                ? `Bài đạt ${pct}% tổng điểm. Dưới 75% thì bị trừ điểm tích lũy${m.exp > m.expBase ? ', và chỉ trừ tới 0' : ''}.`
                : `${num(m.expBase)} từ điểm bài làm, ${num(m.expTime)} thưởng thời gian.`}
          </span>
          <span className="ar-note">Làm trong {clock(m.seconds)} trên {m.minutes} phút.</span>
        </div>
      </section>

      {a && (
        <section className="card" aria-labelledby="ar-ad-h">
          <h2 id="ar-ad-h">{a.suggest ? (a.suggest < m.level ? `Nên luyện loại ${a.suggest} trước` : `Sẵn sàng lên loại ${a.suggest}`) : 'Chủ đề nên ôn'}</h2>
          {a.message && <p>{a.message}</p>}
          {a.weak.length > 0 ? (
            <ul className="ar-weak">
              {a.weak.map((t: any) => (
                <li key={t.topicId}>
                  <span>{t.name}</span>
                  <span>mất {num(t.lost)} điểm, sai {t.wrong}/{t.total} câu</span>
                  <button type="button" className="ar-link" disabled={busy} aria-label={`Luyện 10 câu ${t.name}`} onClick={() => practice([t.topicId], 10)}>Luyện 10 câu</button>
                </li>
              ))}
            </ul>
          ) : (
            !a.message && <p>Em không mất điểm ở chủ đề nào. Rất tốt!</p>
          )}
          <div className="ar-acts">
            {a.weak.length > 1 && (
              <button type="button" className="btn" disabled={busy} onClick={() => practice(a.weak.map((t: any) => t.topicId), 15)}>{busy ? 'Đang tạo đề…' : 'Luyện 15 câu trộn các chủ đề'}</button>
            )}
            <Link className={`btn${a.weak.length > 1 ? ' btn-outline' : ''}`} href={`/student/arena?loai=${a.suggest || m.level}`}>
              Tiếp tục loại {a.suggest || m.level}
            </Link>
          </div>
        </section>
      )}

      {m.parts.length > 0 && (
        <section className="card" aria-labelledby="ar-part-h">
          <h2 id="ar-part-h">Theo dạng câu</h2>
          <div className="ar-scroll">
            <table className="ar-table">
              <thead>
                <tr><th scope="col">Dạng câu</th><th scope="col" className="n">Đúng trọn</th><th scope="col" className="n">Điểm</th></tr>
              </thead>
              <tbody>
                {m.parts.map((p: any) => (
                  <tr key={p.type}>
                    <td>{TYPE_LABEL[p.type]}</td>
                    <td className="n">{p.right}/{p.count}</td>
                    <td className="n">{num(p.score)}/{num(p.max)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {m.board && (
        <section className="card" aria-labelledby="ar-board-h">
          <h2 id="ar-board-h">Xếp hạng của đề này</h2>
          <p className="ar-note" style={{ marginBottom: 8 }}>{m.board.players} bạn đã đấu. Điểm cao xếp trước, bằng điểm thì ai nhanh hơn. Tính lần làm đầu tiên.</p>
          <ExamBoard board={m.board} />
          <div className="ar-acts">
            {m.n && <Link className="btn btn-outline" href={`/student/arena?thach=${m.examId}`}>Luyện lại đề này</Link>}
            <button type="button" className="btn btn-outline" onClick={share}>Thách đấu bạn bè</button>
          </div>
        </section>
      )}

      {note && <p id="ar-msg" role="status" style={{ overflowWrap: 'anywhere' }}>{note}</p>}
      <div className="ar-acts" style={{ marginTop: 0 }}>
        {m.attemptId && <Link href={`/student/attempts?attempt=${m.attemptId}`}>Xem lại bài và lời giải</Link>}
        <Link href="/student/arena">Về Đấu trường</Link>
      </div>
    </div>
  );
}
