'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import AttemptReview from '@/components/AttemptReview';
import WatchLog, { watchText } from '@/components/mock/WatchLog';
import { ArenaDialog } from './ChallengeDialog';
import { clock, ExamBoard, num } from './shared';

/** Bảng điểm của giáo viên: mỗi hàng một học sinh, mỗi cột một thử thách, điểm là lần làm đầu tiên. */
export default function ArenaScores({ courses, classes }: { courses: { id: string; title: string }[]; classes: string[] }) {
  const [level, setLevel] = useState(1);
  const [scope, setScope] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<any>(null); // { title, board } hoặc { title, cell, review }
  const [openError, setOpenError] = useState('');

  useEffect(() => {
    let live = true;
    setError('');
    const [kind, ...rest] = scope.split(':');
    const qs = new URLSearchParams({ level: String(level) });
    if (rest.length) qs.set(kind, rest.join(':'));
    apiFetch(`/arena/teacher/scores?${qs}`)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e.message || 'Chưa tải được bảng điểm'));
    return () => {
      live = false;
    };
  }, [level, scope]);

  async function show(base: any, path: string, key: string) {
    setOpenError('');
    setOpen(base);
    try {
      const d = await apiFetch(path);
      // Chỉ điền vào đúng hộp đang mở (thầy cô có thể đã đóng hoặc bấm ô khác)
      setOpen((cur: any) => (cur === base ? { ...base, [key]: d } : cur));
    } catch (e: any) {
      setOpenError(e.message || 'Chưa tải được');
    }
  }

  const list = data?.challenges || [];
  return (
    <section className="card" aria-labelledby="as-h">
      <h2 id="as-h">Điểm từng thử thách</h2>
      <div className="ar-filters">
        <div className="pb-chips" role="group" aria-label="Loại đề">
          {[1, 2, 3, 4].map((n) => (
            <button key={n} type="button" className={`pb-chip${level === n ? ' on' : ''}`} aria-pressed={level === n} onClick={() => setLevel(n)}>Loại {n}</button>
          ))}
        </div>
        {courses.length + classes.length > 0 && (
          <select className="pb-input" aria-label="Lọc học sinh theo lớp hoặc khóa học" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">Tất cả học sinh</option>
            {classes.map((c) => <option key={c} value={`className:${c}`}>Lớp {c}</option>)}
            {courses.map((c) => <option key={c.id} value={`courseId:${c.id}`}>Khóa: {c.title}</option>)}
          </select>
        )}
      </div>
      {error ? (
        <p className="sh-error" role="alert">{error}</p>
      ) : !data ? (
        <p className="ar-note">Đang tải…</p>
      ) : !list.length ? (
        <p className="ar-note">Loại {data.level} chưa có thử thách nào.</p>
      ) : !data.rows.length ? (
        <p className="ar-note">Chưa có học sinh nào trong bộ lọc này.</p>
      ) : (
        <>
          <p className="ar-note" style={{ marginBottom: 8 }}>
            Điểm lần làm đầu tiên. Màu xanh là đạt từ 75%, dòng nhỏ “+2” là đã luyện lại 2 lần, “rời 3” là rời trang 3 lần khi thi. Bấm điểm để xem bài làm, bấm số thử thách để xem xếp hạng.
          </p>
          <div className="ar-scroll">
            <table className="ar-table ar-scores">
              <thead>
                <tr>
                  <th scope="col">Học sinh</th>
                  <th scope="col" className="n">Đã làm</th>
                  <th scope="col" className="n">Vượt</th>
                  <th scope="col" className="n">Trung bình</th>
                  {list.map((c: any) => (
                    <th key={c.id} scope="col" className="n">
                      <button type="button" className="ar-link" title={c.title} aria-label={`Thử thách số ${c.n}: ${c.title}`} onClick={() => show({ title: `Thử thách số ${c.n}`, sub: c.title }, `/arena/teacher/exam/${c.id}`, 'board')}>
                        Số {c.n}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r: any) => (
                  <tr key={r.id}>
                    <td>{r.name}{r.className && <><br /><span className="ar-note">{r.className}</span></>}</td>
                    <td className="n">{r.done}/{list.length}</td>
                    <td className="n">{r.passed}</td>
                    <td className="n">{r.avg === null ? '—' : `${num(r.avg)}%`}</td>
                    {list.map((c: any) => {
                      const x = r.cells[c.id];
                      return (
                        <td key={c.id} className="n">
                          {x ? (
                            <button
                              type="button"
                              className={`ar-cell${x.pass ? ' pass' : ''}`}
                              aria-label={`${r.name}, thử thách số ${c.n}: ${num(x.score)}/${num(c.totalScore)} điểm, ${x.pass ? 'vượt ải' : 'chưa vượt'}${x.again ? `, luyện lại ${x.again} lần` : ''}${watchText(x.watch) ? `. ${watchText(x.watch)}` : ''}`}
                              onClick={() => show({ title: `${r.name}, thử thách số ${c.n}`, sub: c.title, cell: x, total: c.totalScore }, `/exams/${c.id}/attempts/${x.attemptId}/review`, 'review')}
                            >
                              {num(x.score)}
                              {x.again > 0 && <small>+{x.again}</small>}
                              {x.watch?.leaves > 0 && <small className="mk-away">rời {x.watch.leaves}</small>}
                            </button>
                          ) : (
                            <span className="ar-note">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Điểm trung bình</td>
                  <td /><td /><td />
                  {list.map((c: any) => <td key={c.id} className="n">{c.avg === null ? '—' : num(c.avg)}</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}

      {open && (
        <ArenaDialog title={open.title} wide onClose={() => setOpen(null)}>
          <p className="ar-note">{open.sub}</p>
          {open.cell && (
            <p>
              <strong>{num(open.cell.score)}/{num(open.total)} điểm</strong> ở lần làm đầu tiên, trong {clock(open.cell.seconds)}.
              {open.cell.again > 0 && ` Đã luyện lại ${open.cell.again} lần, cao nhất ${num(open.cell.best)}/${num(open.total)}.`}
            </p>
          )}
          {open.cell?.watch && <WatchLog w={open.cell.watch} />}
          {openError ? (
            <p className="sh-error" role="alert">{openError}</p>
          ) : open.board ? (
            <ExamBoard board={open.board} />
          ) : open.review ? (
            <AttemptReview results={open.review.results} answersVisible />
          ) : (
            <p className="ar-note">Đang tải…</p>
          )}
        </ArenaDialog>
      )}
    </section>
  );
}
