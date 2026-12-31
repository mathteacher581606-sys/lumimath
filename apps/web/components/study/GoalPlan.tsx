'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { num } from '@/components/arena/shared';
import TheoryButton from './Theory';

const PACES = [
  { key: 1, label: 'Nhẹ', note: 'mỗi tuần 1 đề, 1 chủ đề' },
  { key: 2, label: 'Vừa', note: 'mỗi tuần 2 đề, 2 chủ đề' },
  { key: 3, label: 'Nhiều', note: 'mỗi tuần 3 đề, 3 chủ đề' },
];
const day = (s: string) => s.split('-').reverse().slice(0, 2).map(Number).join('/');

/** Mục tiêu điểm, khoảng cách tới mục tiêu và việc của tuần. */
export default function GoalPlan({ onOpenBook }: { onOpenBook: () => void }) {
  const router = useRouter();
  const [d, setD] = useState<any>(null);
  const [edit, setEdit] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    apiFetch('/study/goal').then(setD).catch((e) => setError(e.message || 'Chưa tải được kế hoạch'));
  }, []);

  async function start(key: string, path: string, body: any) {
    setBusy(key);
    setError('');
    try {
      const r = await apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
      router.push(`/student/exams/${r.examId}/take`);
    } catch (e: any) {
      setError(e.message || 'Chưa tạo được đề luyện');
      setBusy('');
    }
  }
  async function replan() {
    setBusy('replan');
    setError('');
    try {
      setD(await apiFetch('/study/replan', { method: 'POST' }));
    } catch (e: any) {
      setError(e.message || 'Chưa lập lại được');
    } finally {
      setBusy('');
    }
  }

  if (!d) return error ? <p className="sh-error" role="alert">{error}</p> : <p className="ar-note">Đang tải…</p>;
  if (!d.goal || edit) return <GoalForm d={d} onDone={(x) => { if (x) setD(x); setEdit(false); }} />;

  const g = d.goal;
  const gap = d.current === null ? null : Math.round((g.target - d.current) * 100) / 100;
  const done = d.plan.filter((p: any) => p.done >= p.target).length;
  return (
    <>
      <section className="card" aria-labelledby="gp-g">
        <div className="ar-map-head">
          <div>
            <h2 id="gp-g">Mục tiêu {num(g.target)} điểm</h2>
            <p>
              {gap === null
                ? `Cần làm ít nhất 3 đề để biết em đang ở mức nào (đã có ${g.papers}).`
                : gap > 0
                  ? `${Math.min(5, g.papers)} đề gần nhất em đạt trung bình ${num(d.current)}, còn cách mục tiêu ${num(gap)} điểm.`
                  : `${Math.min(5, g.papers)} đề gần nhất em đạt trung bình ${num(d.current)}, đã chạm mục tiêu. Em có thể nâng mục tiêu lên.`}
              {g.daysLeft > 0 ? ` Còn ${g.daysLeft} ngày tới ngày thi.` : g.daysLeft === 0 ? ' Hôm nay là ngày thi, chúc em làm bài tốt.' : ''}
            </p>
          </div>
          <button type="button" className="btn btn-outline" onClick={() => setEdit(true)}>Sửa mục tiêu</button>
        </div>
        {d.current !== null && (
          <div className="gp-bar" role="img" aria-label={`Hiện tại ${num(d.current)}, mục tiêu ${num(g.target)} trên thang 10`}>
            <i style={{ width: `${d.current * 10}%` }} />
            <b style={{ left: `${g.target * 10}%` }} />
          </div>
        )}
        {d.recent.length > 0 && (
          <details className="ar-rule">
            <summary>Điểm các đề gần nhất (thang 10)</summary>
            <ul className="in-people">{d.recent.map((r: any, i: number) => <li key={i}><span>{r.title}</span><span>{num(r.score)}</span></li>)}</ul>
            <p className="ar-note" style={{ marginTop: 8 }}>Chỉ tính lần đầu làm mỗi đề, không tính bài luyện tập và đề TSA. Đây là mức làm bài gần đây, không phải dự đoán điểm thi.</p>
          </details>
        )}
      </section>

      <section className="card" aria-labelledby="gp-w">
        <div className="ar-map-head">
          <div>
            <h2 id="gp-w">Việc tuần này</h2>
            <p className="ar-note">Từ {day(d.week.from)} đến {day(d.week.to)}. {d.plan.length ? (done === d.plan.length ? 'Em đã xong hết việc của tuần.' : `Đã xong ${done}/${d.plan.length} việc.`) : ''}</p>
          </div>
          <button type="button" className="ar-link" disabled={!!busy} onClick={replan}>{busy === 'replan' ? 'Đang lập lại…' : 'Lập lại theo bài làm mới nhất'}</button>
        </div>
        {d.plan.length ? (
          <ul className="gp-plan">
            {d.plan.map((p: any) => {
              const ok = p.done >= p.target;
              const key = p.topicId || p.kind;
              return (
                <li key={key} className={ok ? 'done' : ''}>
                  <div>
                    <strong>{p.kind === 'REVIEW' ? 'Ôn câu sai đến hạn' : p.kind === 'EXAM' ? 'Làm đề mới' : `Luyện ${p.name}`}</strong>
                    <span className="mk-meter gp-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, (p.done / p.target) * 100)}%` }} /></span>
                    <span className="ar-note">{ok ? 'Đã xong, ' : ''}{Math.min(p.done, p.target)}/{p.target} {p.kind === 'EXAM' ? 'đề' : 'câu'}</span>
                    {p.kind === 'TOPIC' && <TheoryButton theory={p.theory} />}
                  </div>
                  {!ok &&
                    (p.kind === 'EXAM' ? (
                      <div className="st-links">
                        <Link className="ar-link st-go" href="/student/arena">Đấu trường</Link>
                        <Link className="ar-link st-go" href="/student/exams">Thi thử online</Link>
                      </div>
                    ) : p.kind === 'REVIEW' ? (
                      <button type="button" className="btn" onClick={onOpenBook}>Mở sổ câu sai</button>
                    ) : (
                      <button type="button" className="btn" disabled={!!busy} onClick={() => start(key, '/exams/practice', { mode: 'topics', topicIds: [p.topicId], count: p.target })}>
                        {busy === key ? 'Đang tạo đề…' : 'Luyện'}
                      </button>
                    ))}
                </li>
              );
            })}
          </ul>
        ) : (
          <p>Chưa đủ bài làm để lập kế hoạch. Em làm một đề rồi bấm “Lập lại theo bài làm mới nhất”.</p>
        )}
        {error && <p className="sh-error" role="alert">{error}</p>}
      </section>
    </>
  );
}

function GoalForm({ d, onDone }: { d: any; onDone: (x?: any) => void }) {
  const [target, setTarget] = useState(String(d.goal?.target ?? 8).replace('.', ','));
  const [examDate, setExamDate] = useState(d.goal?.examDate || '');
  const [pace, setPace] = useState(d.goal?.pace ?? 2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onDone(await apiFetch('/study/goal', { method: 'PUT', body: JSON.stringify({ target: Number(target.trim().replace(',', '.')), examDate: examDate || null, pace }) }));
    } catch (er: any) {
      setError(er.message || 'Chưa lưu được, em thử lại nhé');
      setBusy(false);
    }
  }
  return (
    <form className="card gp-form" onSubmit={save} aria-labelledby="gp-f">
      <div>
        <h2 id="gp-f">{d.goal ? 'Sửa mục tiêu' : 'Đặt mục tiêu của em'}</h2>
        <p>Web dựa vào bài em làm để chia việc cho từng tuần.{d.current !== null ? ` Mức gần đây của em: ${num(d.current)} điểm.` : ''}</p>
      </div>
      <div className="gp-fields">
        <label>Điểm em muốn đạt (thang 10)
          <input className="pb-input" inputMode="decimal" required value={target} onChange={(e) => setTarget(e.target.value)} />
        </label>
        <label>Ngày thi (không bắt buộc)
          <input className="pb-input" type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
        </label>
      </div>
      <fieldset className="ar-step" style={{ margin: 0 }}>
        <legend>Mỗi tuần em học được bao nhiêu?</legend>
        <div className="pb-chips">
          {PACES.map((p) => <button key={p.key} type="button" className={`pb-chip${pace === p.key ? ' on' : ''}`} aria-pressed={pace === p.key} onClick={() => setPace(p.key)}>{p.label}</button>)}
        </div>
        <p className="ar-note" style={{ marginTop: 8 }}>{PACES.find((p) => p.key === pace)!.label}: {PACES.find((p) => p.key === pace)!.note}, tối đa {pace * 10} câu sai cần ôn.</p>
      </fieldset>
      {error && <p className="sh-error" role="alert">{error}</p>}
      <div className="ar-go">
        <button className="btn" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu mục tiêu'}</button>
        {d.goal && <button type="button" className="btn btn-outline" onClick={() => onDone()}>Hủy</button>}
      </div>
    </form>
  );
}
