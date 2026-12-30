'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import PasscodeGate from '@/components/PasscodeGate';
import ArenaHonors from '@/components/arena/ArenaHonors';
import ArenaRanking from '@/components/arena/ArenaRanking';
import DailyCard from '@/components/arena/DailyCard';
import ChallengeDialog from '@/components/arena/ChallengeDialog';
import SpinDialog from '@/components/arena/SpinDialog';
import { clock, num, signed, TYPE_LABEL } from '@/components/arena/shared';

export default function ArenaPage() {
  return (
    <PasscodeGate title="Đấu trường ôn thi tốt nghiệp">
      <ArenaPageBody />
    </PasscodeGate>
  );
}

function ArenaPageBody() {
  const [data, setData] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [level, setLevel] = useState(1);
  const [item, setItem] = useState<any>(null); // thử thách đang mở
  const [spin, setSpin] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    apiFetch('/arena/home')
      .then(async (d) => {
        setData(d);
        const want = Number(qs.get('loai'));
        if (d.levels.some((l: any) => l.level === want)) setLevel(want);
        const id = qs.get('thach');
        if (!id || d.open) return;
        try {
          // Bạn gửi link: đề thầy cô gắn thì mở đúng thử thách, đề ngẫu nhiên thì mở lời thách đấu
          const own = d.levels.find((l: any) => l.exams.some((e: any) => e.id === id));
          const c = own ? null : await apiFetch(`/arena/challenge/${encodeURIComponent(id)}`);
          setLevel(own ? own.level : c.level);
          setItem(own ? own.exams.find((e: any) => e.id === id) : { id: c.examId, title: c.title, done: c.done, shared: true });
        } catch (e: any) {
          setError(e.message);
        }
      })
      .catch((e) => setLoadError(e.message || 'Chưa tải được Đấu trường'));
  }, []);

  const head = (
    <header>
      <h1 className="page-title">Đấu trường ôn thi tốt nghiệp</h1>
      <p className="page-subtitle">Chọn loại đề rồi vượt từng thử thách. Kết quả tính ở lần làm đầu tiên, sau đó em luyện lại bao nhiêu lần cũng được.</p>
    </header>
  );
  if (loadError) return <div className="page-container">{head}<p className="sh-error" role="alert">{loadError}</p></div>;
  if (!data) return <div className="page-container">{head}<p className="ar-note">Đang tải…</p></div>;

  const lv = data.levels.find((l: any) => l.level === level);
  const passed = (e: any) => !!e.first && e.first.score / e.first.maxScore >= data.pass - 1e-9;
  const groups = data.teachers
    .map((t: any) => ({ ...t, exams: lv.exams.filter((e: any) => e.teacherId === t.id) }))
    .filter((g: any) => g.exams.length);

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

      {data.daily && <DailyCard daily={data.daily} badges={data.badges} blocked={!!data.open} />}

      {!data.hasTeacher ? (
        <section className="card">
          <p>Em vào khóa học của thầy cô trước để mở Đấu trường nhé.</p>
          <div className="ar-acts"><Link className="btn" href="/student/courses">Tìm khóa học</Link></div>
        </section>
      ) : (
        !data.open && (
          <>
            <div className="ar-levels" role="group" aria-label="Loại đề">
              {data.levels.map((l: any) => (
                <button key={l.level} type="button" className={`ar-level${l.level === level ? ' on' : ''}`} aria-pressed={l.level === level} onClick={() => setLevel(l.level)}>
                  <strong>Loại {l.level}: {l.name}</strong>
                  <span>{l.desc}</span>
                  <em>{l.exams.length ? `Vượt ${l.exams.filter(passed).length}/${l.exams.length} thử thách` : 'Chưa có thử thách'}</em>
                </button>
              ))}
            </div>

            <section className="card" aria-labelledby="ar-set-h">
              <div className="ar-map-head">
                <div>
                  <h2 id="ar-set-h">Loại {lv.level}: {lv.name}</h2>
                  <p className="ar-note">
                    {lv.questions.map((q: any) => `${q.count} câu ${TYPE_LABEL[q.type].toLowerCase()}`).join(', ')}. Tối đa {num(Math.round(lv.base * 1.2))} điểm tích lũy mỗi đề.
                  </p>
                </div>
                <button type="button" className="btn btn-outline" disabled={!lv.random.length} onClick={() => setSpin(true)}>Quay bốc đề ngẫu nhiên</button>
              </div>
              {!lv.random.length && <p className="ar-note" style={{ marginTop: 8 }}>Ngân hàng chưa đủ câu để bốc đề ngẫu nhiên loại này.</p>}
              {error && <p className="sh-error" role="alert" style={{ marginTop: 12 }}>{error}</p>}
              {!groups.length && <p style={{ marginTop: 16 }}>Thầy cô chưa đưa đề nào vào loại này. Em chọn loại khác hoặc quay bốc đề nhé.</p>}
              {groups.map((g: any) => (
                <div key={g.id}>
                  {groups.length > 1 && <h3 className="ar-map-by">{g.fullName}</h3>}
                  <ul className="ar-map">
                    {g.exams.map((e: any) => (
                      <li key={e.id}>
                        <button type="button" className={`ar-gate${passed(e) ? ' pass' : e.done ? ' done' : ''}`} onClick={() => setItem(e)}>
                          <span>Thử thách số</span>
                          <b>{e.n}</b>
                          <strong>{e.first ? `${num(e.first.score)}/${num(e.first.maxScore)} điểm` : e.done ? 'Đã luyện' : 'Chưa làm'}</strong>
                          <small>
                            {e.practice.open ? 'Đang luyện dở' : passed(e) ? 'Đã vượt ải' : e.first ? 'Chưa vượt ải' : e.done ? 'Luyện lại' : `${e.count} câu`}
                          </small>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          </>
        )
      )}

      {data.hasTeacher && (
        <details className="ar-rule">
          <summary>Cách tính điểm tích lũy</summary>
          <ul>
            <li>Điểm bài làm quyết định gần hết. Hơn nhau 1 điểm (thang 10) ở cùng loại đề thì bạn điểm cao luôn được cộng nhiều hơn, dù làm chậm hơn.</li>
            <li>Thời gian chỉ là phần thưởng, nhiều nhất 20%: chọn mốc ngắn hơn, nộp sớm hơn. Nộp quá nhanh so với đề thì không thưởng.</li>
            <li>Bài dưới {data.pass * 100}% tổng điểm bị trừ điểm tích lũy, càng thấp trừ càng nhiều. Bỏ trận giữa chừng vẫn chấm phần đã làm. Điểm tích lũy không xuống dưới 0.</li>
            <li>Loại đề càng khó, điểm cộng càng cao và điểm trừ cũng càng nhiều. Em chọn loại vừa sức nhé.</li>
            <li>Mỗi thử thách chỉ tính lần làm đầu tiên. Làm lại là luyện tập: không cộng, không trừ, không đổi điểm thầy cô xem.</li>
            <li>Quay bốc đề không giới hạn số lần, mỗi lần là một đề mới và được tính điểm.</li>
          </ul>
        </details>
      )}

      {data.hasTeacher && <ArenaRanking courses={data.courses} classes={data.className ? [data.className] : []} />}

      {data.hasTeacher && <ArenaHonors />}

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
                  <strong>{m.n ? `Thử thách số ${m.n}` : m.title}</strong>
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

      {item && <ChallengeDialog lv={lv} item={item} pass={data.pass} onClose={() => setItem(null)} />}
      {spin && <SpinDialog lv={lv} pass={data.pass} onClose={() => setSpin(false)} />}
    </div>
  );
}
