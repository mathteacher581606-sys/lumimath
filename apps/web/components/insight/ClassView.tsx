'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { formatAnswer } from '@/lib/answer';
import LatexRenderer from '@/components/LatexRenderer';
import { num, TYPE_LABEL } from '@/components/arena/shared';

const DAYS = [
  { key: 30, label: '30 ngày' },
  { key: 90, label: '3 tháng' },
  { key: 365, label: '1 năm' },
];
const FEW = 10;

/** Lớp đang yếu gì: chủ đề mất điểm, câu nên chữa trên lớp, học sinh cần để ý. */
export default function ClassView() {
  const [days, setDays] = useState(90);
  const [scope, setScope] = useState('');
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  const [allIdle, setAllIdle] = useState(false);

  useEffect(() => {
    let live = true;
    setError('');
    const [kind, ...rest] = scope.split(':');
    const qs = new URLSearchParams({ days: String(days) });
    if (rest.length) qs.set(kind, rest.join(':'));
    apiFetch(`/insight/class?${qs}`)
      .then((x) => live && setD(x))
      .catch((e) => live && setError(e.message || 'Chưa tải được phân tích'));
    return () => {
      live = false;
    };
  }, [days, scope]);

  if (error) return <p className="sh-error" role="alert">{error}</p>;
  if (!d) return <p className="ar-note">Đang tải…</p>;
  const topics = all ? d.topics : d.topics.slice(0, FEW);
  const idle = allIdle ? d.idle : d.idle.slice(0, FEW);
  const person = (s: any) => `${s.name}${s.className ? `, ${s.className}` : ''}`;
  return (
    <>
      <div className="ar-filters" style={{ margin: 0 }}>
        <div className="pb-chips" role="group" aria-label="Khoảng thời gian">
          {DAYS.map((x) => (
            <button key={x.key} type="button" className={`pb-chip${days === x.key ? ' on' : ''}`} aria-pressed={days === x.key} onClick={() => setDays(x.key)}>{x.label}</button>
          ))}
        </div>
        <select className="pb-input" aria-label="Lọc theo lớp hoặc khóa học" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="">Tất cả học sinh</option>
          {d.classes.map((c: string) => <option key={c} value={`className:${c}`}>Lớp {c}</option>)}
          {d.courses.map((c: any) => <option key={c.id} value={`courseId:${c.id}`}>Khóa: {c.title}</option>)}
        </select>
      </div>
      <p className="ar-note">
        {num(d.students)} học sinh, {num(d.papers)} bài làm. Mỗi đề chỉ tính lần làm đầu tiên, gồm Đấu trường, thi thử, bài giao và TSA. Không tính bài luyện tập.
      </p>

      <section className="card" aria-labelledby="in-t">
        <h2 id="in-t">Chủ đề mất điểm nhiều nhất</h2>
        {d.topics.length ? (
          <>
            <ul className="mk-qs">
              {topics.map((t: any) => (
                <li key={t.topicId}>
                  <details>
                    <summary>
                      <span><strong>{t.name}</strong> <span className="ar-note">{t.grade ? `Lớp ${t.grade}, ` : ''}{num(t.answers)} câu trả lời của {t.students} em</span></span>
                      <span className="mk-meter in-lost" aria-hidden="true"><i style={{ width: `${t.lost}%` }} /></span>
                      <span className="mk-pct">mất {t.lost}%</span>
                    </summary>
                    <div className="mk-q">
                      {t.weak.length ? (
                        <p>Cần kèm thêm: {t.weak.slice(0, 15).map((w: any) => `${person(w)} (đúng ${w.right}%)`).join('; ')}{t.weak.length > 15 ? ` và ${t.weak.length - 15} em nữa` : ''}.</p>
                      ) : (
                        <p>Chưa có em nào đủ căn cứ là yếu riêng chủ đề này (từ 3 câu, đúng dưới 50%).</p>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
            {d.topics.length > FEW && !all && <button type="button" className="ar-link" onClick={() => setAll(true)}>Xem tất cả {d.topics.length} chủ đề</button>}
          </>
        ) : (
          <p>Chưa đủ bài làm để phân tích trong khoảng này.</p>
        )}
        {d.fewTopics > 0 && <p className="ar-note" style={{ marginTop: 8 }}>{d.fewTopics} chủ đề khác mới có dưới 5 câu trả lời nên chưa xếp.</p>}
      </section>

      {d.reasons.length > 0 && (
        <section className="card" aria-labelledby="in-r">
          <h2 id="in-r">Vì sao các em sai</h2>
          <ul className="in-people">{d.reasons.map((r: any) => <li key={r.label}><span>{r.label}</span><span>{num(r.count)} câu</span></li>)}</ul>
          <p className="ar-note" style={{ marginTop: 8 }}>Do các em tự chọn khi xem lại bài.</p>
        </section>
      )}

      <section className="card" aria-labelledby="in-w">
        <h2 id="in-w">Câu nên chữa trên lớp</h2>
        {d.questions.length ? (
          <ul className="mk-qs">
            {d.questions.map((x: any) => (
              <li key={x.questionId}>
                <details>
                  <summary>
                    <span><strong>{x.from || x.question.code}</strong> <span className="ar-note">{TYPE_LABEL[x.question.type]}{x.topic ? `, ${x.topic}` : ''}, {x.answers} em làm</span></span>
                    <span className="mk-meter in-lost" aria-hidden="true"><i style={{ width: `${x.lost}%` }} /></span>
                    <span className="mk-pct">mất {x.lost}%</span>
                  </summary>
                  <div className="mk-q">
                    <LatexRenderer content={x.question.content} />
                    {Array.isArray(x.question.options) && x.question.options.map((o: any) => (
                      <div key={o.id} className="in-line"><b>{o.id}.</b> <LatexRenderer content={o.text} /></div>
                    ))}
                    <p>
                      Đáp án: <strong>{formatAnswer(x.question.answer)}</strong>.
                      {x.topWrong && <> Sai nhiều nhất: <strong>{x.topWrong.answer}</strong> ({x.topWrong.count} em).</>}
                    </p>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        ) : (
          <p>Chưa có câu nào từ 3 em làm trở lên mà lớp mất quá 40% điểm.</p>
        )}
      </section>

      <section className="card" aria-labelledby="in-s">
        <h2 id="in-s">Học sinh cần để ý</h2>
        <div className="hn-cols">
          <div>
            <h3>Đang tụt điểm</h3>
            {d.falling.length ? (
              <ul className="in-people">{d.falling.map((s: any) => <li key={s.id}><span>{person(s)}</span><span>giảm {s.drop}%</span></li>)}</ul>
            ) : (
              <p className="ar-note">Không có em nào tụt rõ rệt.</p>
            )}
            <p className="ar-note" style={{ marginTop: 8 }}>So 3 bài gần nhất với 3 bài trước đó, đã trừ độ khó của đề.</p>
          </div>
          <div>
            <h3>Hơn 7 ngày chưa làm bài</h3>
            {d.idle.length ? (
              <>
                <ul className="in-people">
                  {idle.map((s: any) => <li key={s.id}><span>{person(s)}</span><span>{s.last ? `từ ${new Date(s.last).toLocaleDateString('vi-VN')}` : 'chưa làm bài nào'}</span></li>)}
                </ul>
                {d.idle.length > FEW && !allIdle && <button type="button" className="ar-link" onClick={() => setAllIdle(true)}>Xem tất cả {d.idle.length} em</button>}
              </>
            ) : (
              <p className="ar-note">Em nào cũng làm bài trong tuần qua.</p>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
