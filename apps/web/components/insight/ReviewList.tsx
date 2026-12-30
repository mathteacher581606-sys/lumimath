'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { formatAnswer } from '@/lib/answer';
import ExamItemEditor from '@/components/ExamItemEditor';
import LatexRenderer from '@/components/LatexRenderer';
import { TYPE_LABEL } from '@/components/arena/shared';

/** Câu học sinh báo lỗi và câu web nghi sai đáp án. */
export default function ReviewList({ onCount }: { onCount: (n: number) => void }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState('');
  const [reply, setReply] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');

  const load = useCallback(() => {
    apiFetch('/insight/questions')
      .then((d) => {
        setRows(d);
        onCount(d.length);
      })
      .catch((e) => setError(e.message || 'Chưa tải được danh sách câu'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(load, [load]);

  async function resolve(id: string, status: 'FIXED' | 'REJECTED', text: string) {
    setBusy(id);
    setError('');
    try {
      const r = await apiFetch(`/insight/questions/${id}/resolve`, { method: 'POST', body: JSON.stringify({ status, reply: reply[id] || '' }) });
      setNote(`${text}${r.notified ? ` Đã báo ${r.notified} học sinh.` : ''}`);
      setEdit('');
      load();
    } catch (e: any) {
      setError(e.message || 'Chưa lưu được, thầy cô thử lại');
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      {error && <p className="sh-error" role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      {!rows && !error && <p className="ar-note">Đang tải…</p>}
      {rows && !rows.length && (
        <section className="card">
          <h2>Không có câu nào cần xem lại</h2>
          <p>Khi học sinh báo lỗi, hoặc khi phần lớn em làm tốt cùng chọn một đáp án khác với đáp án trong ngân hàng, câu đó sẽ hiện ở đây.</p>
        </section>
      )}
      {rows?.map((r) => (
        <article key={r.question.id} className="card in-q" aria-labelledby={`in-${r.question.id}`}>
          <header>
            <h2 id={`in-${r.question.id}`}>{r.item ? `${r.item.title}, câu ${r.item.order}` : `Câu ${r.question.code}`}</h2>
            <p className="ar-note">{TYPE_LABEL[r.question.type] || r.question.type}{r.topic ? `, ${r.topic}` : ''}. Mã {r.question.code}.</p>
          </header>
          {r.suspect && (
            <p className="in-flag">
              <strong>Nghi sai đáp án.</strong> {r.suspect.same}/{r.suspect.strong} em làm tốt các câu khác đều chọn <strong><LatexRenderer content={r.suspect.answer} /></strong>.
            </p>
          )}
          {r.reports.length > 0 && (
            <div>
              <strong>{r.reports.length} em báo lỗi</strong>
              <ul className="in-reports">
                {r.reports.map((x: any, i: number) => (
                  <li key={i}>
                    {x.name}{x.className ? `, ${x.className}` : ''}: {x.reason}{x.note ? `. “${x.note}”` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {edit === r.question.id && r.item ? (
            <ExamItemEditor
              examId={r.item.examId}
              item={{ id: r.item.id, order: r.item.order, question: r.question }}
              onSaved={(msg) => resolve(r.question.id, 'FIXED', `${msg}.`)}
              onCancel={() => setEdit('')}
            />
          ) : (
            <>
              <div className="rv-content"><LatexRenderer content={r.question.content} /></div>
              {Array.isArray(r.question.options) && r.question.options.length > 0 && (
                <ul className="in-opts">
                  {r.question.options.map((o: any) => {
                    const key =
                      r.question.type === 'TRUE_FALSE'
                        ? r.question.answer?.[o.id]
                        : Array.isArray(r.question.answer)
                          ? r.question.answer.includes(o.id)
                          : String(r.question.answer) === String(o.id);
                    return (
                      <li key={o.id} className={key ? 'key' : ''}>
                        <b>{o.id}</b>
                        <LatexRenderer content={o.text} />
                        <span>{r.question.type === 'TRUE_FALSE' ? (key ? 'Đúng' : 'Sai') : key ? 'Đáp án' : ''}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {!(Array.isArray(r.question.options) && r.question.options.length) && (
                <p>Đáp án hiện tại: <strong>{formatAnswer(r.question.answer)}</strong></p>
              )}
              {r.question.solution && (
                <details className="ar-rule">
                  <summary>Xem lời giải</summary>
                  <div className="mk-q"><LatexRenderer content={r.question.solution} /></div>
                </details>
              )}
              {r.reports.length > 0 && (
                <input
                  className="pb-input"
                  style={{ width: '100%' }}
                  maxLength={500}
                  aria-label="Lời nhắn cho các em đã báo"
                  placeholder="Lời nhắn cho các em đã báo (không bắt buộc)"
                  value={reply[r.question.id] || ''}
                  onChange={(e) => setReply({ ...reply, [r.question.id]: e.target.value })}
                />
              )}
              <div className="ar-go">
                {r.item && <button type="button" className="btn" disabled={!!busy} onClick={() => { setNote(''); setEdit(r.question.id); }}>Sửa câu này</button>}
                <button type="button" className="btn btn-outline" disabled={!!busy} onClick={() => resolve(r.question.id, 'REJECTED', 'Đã ghi nhận câu này đúng.')}>Câu này đúng, bỏ qua</button>
              </div>
            </>
          )}
        </article>
      ))}
    </>
  );
}
