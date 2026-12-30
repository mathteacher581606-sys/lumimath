'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import ArenaPractice from '@/components/arena/ArenaPractice';
import ArenaRanking from '@/components/arena/ArenaRanking';
import { clock, num, signed, TYPE_LABEL } from '@/components/arena/shared';

export default function ArenaPage() {
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState<'fight' | 'practice'>('fight');
  const [level, setLevel] = useState(1);
  const [minutes, setMinutes] = useState(0);
  const [source, setSource] = useState(''); // 'random:<mã thầy cô>' hoặc 'exam:<mã đề>'
  const [challenge, setChallenge] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function choose(d: any, n: number) {
    const l = d.levels.find((x: any) => x.level === n) || d.levels[0];
    setLevel(l.level);
    setMinutes(l.minutes[Math.floor(l.minutes.length / 2)]);
    const fresh = l.exams.find((e: any) => !e.done);
    setSource(l.random[0] ? `random:${l.random[0].id}` : fresh ? `exam:${fresh.id}` : '');
    setChallenge(null);
    setError('');
  }

  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    apiFetch('/arena/home')
      .then(async (d) => {
        setData(d);
        if (qs.get('che-do') === 'luyen') setMode('practice');
        choose(d, Number(qs.get('loai')) || 1);
        const id = qs.get('thach');
        if (!id) return;
        try {
          const c = await apiFetch(`/arena/challenge/${encodeURIComponent(id)}`);
          choose(d, c.level);
          setChallenge(c);
          setSource(`exam:${c.examId}`);
        } catch (e: any) {
          setError(e.message);
        }
      })
      .catch((e) => setLoadError(e.message || 'Chưa tải được Đấu trường'));
  }, []);

  async function start() {
    const [kind, id] = source.split(':');
    if (!id) {
      setError('Em chọn đề để vào trận nhé');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch('/arena/start', {
        method: 'POST',
        body: JSON.stringify({ level, minutes, ...(kind === 'exam' ? { examId: id } : { teacherId: id }) }),
      });
      router.push(`/student/exams/${r.examId}/take`);
    } catch (e: any) {
      setError(e.message || 'Chưa vào trận được, em thử lại nhé');
      setBusy(false);
    }
  }

  const head = (
    <header>
      <h1 className="page-title">Đấu trường ôn thi tốt nghiệp</h1>
      <p className="page-subtitle">Chọn loại đề, chọn thời gian rồi vào trận. Điểm cao quyết định thứ hạng, làm nhanh được cộng thêm.</p>
    </header>
  );
  if (loadError) return <div className="page-container">{head}<p className="sh-error" role="alert">{loadError}</p></div>;
  if (!data) return <div className="page-container">{head}<p className="ar-note">Đang tải…</p></div>;

  const lv = data.levels.find((l: any) => l.level === level);
  const nothing = !challenge && !lv.random.length && !lv.exams.length;
  const max = lv.level === 1 ? 7 : 10;

  return (
    <div className="page-container ar">
      {head}

      {data.open && (
        <div className="ar-banner" role="status">
          <span>
            <strong>Em đang có một trận loại {data.open.level} chưa xong.</strong> Còn {Math.ceil(data.open.remaining / 60)} phút, đồng hồ vẫn đang chạy.
          </span>
          <Link className="btn" href={`/student/exams/${data.open.examId}/take`}>Vào làm tiếp</Link>
        </div>
      )}

      {!data.hasTeacher ? (
        <section className="card">
          <p>Em vào khóa học của thầy cô trước để mở Đấu trường nhé.</p>
          <div className="ar-acts"><Link className="btn" href="/student/courses">Tìm khóa học</Link></div>
        </section>
      ) : (
        !data.open && (
          <>
            <div className="pb-chips" role="group" aria-label="Chế độ">
              <button type="button" className={`pb-chip${mode === 'fight' ? ' on' : ''}`} aria-pressed={mode === 'fight'} onClick={() => setMode('fight')}>Thi đấu</button>
              <button type="button" className={`pb-chip${mode === 'practice' ? ' on' : ''}`} aria-pressed={mode === 'practice'} onClick={() => setMode('practice')}>Luyện tập</button>
            </div>
            {mode === 'practice' ? (
              <ArenaPractice levels={data.levels} />
            ) : (
              <>
            <div className="ar-levels" role="group" aria-label="Loại đề">
              {data.levels.map((l: any) => (
                <button key={l.level} type="button" className={`ar-level${l.level === level ? ' on' : ''}`} aria-pressed={l.level === level} onClick={() => choose(data, l.level)}>
                  <strong>Loại {l.level}: {l.name}</strong>
                  <span>{l.desc}</span>
                  <em>Tối đa {num(Math.round(l.base * 1.2))} điểm tích lũy</em>
                </button>
              ))}
            </div>

            <section className="card" aria-labelledby="ar-set-h">
              <h2 id="ar-set-h">Loại {lv.level}: {lv.name}</h2>
              <p className="ar-note" style={{ marginBottom: 16 }}>
                {lv.questions.map((q: any) => `${q.count} câu ${TYPE_LABEL[q.type].toLowerCase()}`).join(', ')}.
              </p>

              <fieldset className="ar-step">
                <legend>Thời gian làm bài</legend>
                <div className="pb-chips">
                  {lv.minutes.map((m: number) => (
                    <button key={m} type="button" className={`pb-chip${m === minutes ? ' on' : ''}`} aria-pressed={m === minutes} onClick={() => setMinutes(m)}>
                      {m} phút
                    </button>
                  ))}
                </div>
                {lv.minutes.length > 1 && <p className="ar-note" style={{ marginTop: 8 }}>Mốc càng ngắn, thưởng thời gian càng cao.</p>}
              </fieldset>

              <fieldset className="ar-step">
                <legend>Chọn đề</legend>
                {nothing ? (
                  <p className="ar-note">Loại này chưa có đề, và ngân hàng chưa đủ câu để bốc ngẫu nhiên. Em chọn loại khác nhé.</p>
                ) : (
                  <div className="ar-picks">
                    {challenge && (
                      <button type="button" className={`ar-pick${source === `exam:${challenge.examId}` ? ' on' : ''}`} aria-pressed={source === `exam:${challenge.examId}`} onClick={() => setSource(`exam:${challenge.examId}`)}>
                        <span className="ar-dot" />
                        <span>
                          Lời thách đấu của bạn em
                          <small>{challenge.done ? 'Em đã làm hoặc đã luyện đề này, đấu lại không tính điểm tích lũy' : challenge.title}</small>
                        </span>
                      </button>
                    )}
                    {lv.random.map((t: any) => (
                      <button key={t.id} type="button" className={`ar-pick${source === `random:${t.id}` ? ' on' : ''}`} aria-pressed={source === `random:${t.id}`} onClick={() => setSource(`random:${t.id}`)}>
                        <span className="ar-dot" />
                        <span>
                          Đề ngẫu nhiên
                          <small>Bốc từ ngân hàng của {t.fullName}, ưu tiên câu em chưa làm</small>
                        </span>
                      </button>
                    ))}
                    {lv.exams.map((e: any) => (
                      <button key={e.id} type="button" className={`ar-pick${source === `exam:${e.id}` ? ' on' : ''}`} aria-pressed={source === `exam:${e.id}`} onClick={() => setSource(`exam:${e.id}`)}>
                        <span className="ar-dot" />
                        <span>
                          {e.title}
                          <small>{e.done ? 'Đã làm hoặc đã luyện, không tính điểm tích lũy' : `${e.count} câu, thầy cô chọn`}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </fieldset>

              <p className="ar-note" style={{ marginBottom: 12 }}>
                Em cần đạt từ {data.pass * 100}% tổng điểm{source.startsWith('random') ? ` (${num(data.pass * max)}/${max})` : ''} để được cộng điểm tích lũy. Thấp hơn sẽ bị trừ, nhiều nhất {num(lv.base * 0.3)} điểm.
              </p>
              {error && <p className="sh-error" role="alert" style={{ marginBottom: 12 }}>{error}</p>}
              <div className="ar-go">
                <button type="button" className="btn" disabled={busy || nothing || !source} onClick={start}>
                  {busy ? 'Đang chuẩn bị đề…' : `Vào trận, ${minutes} phút`}
                </button>
                <span className="ar-note">Đồng hồ chạy ngay khi vào trận và không dừng khi em thoát ra.</span>
              </div>
            </section>
              </>
            )}
          </>
        )
      )}

      {data.hasTeacher && mode === 'fight' && (
        <details className="ar-rule">
          <summary>Cách tính điểm tích lũy</summary>
          <ul>
            <li>Điểm bài làm quyết định gần hết. Hơn nhau 1 điểm (thang 10) ở cùng loại đề thì bạn điểm cao luôn được cộng nhiều hơn, dù làm chậm hơn.</li>
            <li>Thời gian chỉ là phần thưởng, nhiều nhất 20%: chọn mốc ngắn hơn, nộp sớm hơn. Nộp quá nhanh so với đề thì không thưởng.</li>
            <li>Bài dưới {data.pass * 100}% tổng điểm bị trừ điểm tích lũy, càng thấp trừ càng nhiều. Bỏ trận giữa chừng vẫn chấm phần đã làm. Điểm tích lũy không xuống dưới 0.</li>
            <li>Loại đề càng khó, điểm cộng càng cao và điểm trừ cũng càng nhiều. Em chọn loại vừa sức nhé.</li>
            <li>Không giới hạn số trận. Riêng đề đã làm hoặc đã mở ra luyện tập thì không cộng, không trừ, vì em đã xem đáp án.</li>
          </ul>
        </details>
      )}

      {data.hasTeacher && <ArenaRanking courses={data.courses} classes={data.className ? [data.className] : []} />}

      {data.recent.length > 0 && (
        <section className="card" aria-labelledby="ar-mine-h">
          <h2 id="ar-mine-h">Trận của em</h2>
          <p className="ar-note" style={{ marginBottom: 8 }}>
            Mùa này: {num(data.season.exp)} điểm tích lũy sau {data.season.matches} trận.
          </p>
          <ul className="pb-mine">
            {data.recent.map((m: any) => (
              <li key={m.id}>
                <div>
                  <strong>{m.title}</strong>
                  <span className="ar-note">
                    Loại {m.level}, {num(m.score)}/{num(m.maxScore)} điểm trong {clock(m.seconds)}, {new Date(m.finishedAt).toLocaleDateString('vi-VN')}
                  </span>
                </div>
                <div className="pb-acts">
                  <strong>{signed(m.exp)}</strong>
                  <Link href={`/student/arena/${m.id}`}>Xem kết quả</Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
