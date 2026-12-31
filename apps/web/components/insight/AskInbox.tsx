'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { formatAnswer } from '@/lib/answer';
import { uploadImage } from '@/lib/image-upload';
import LatexRenderer from '@/components/LatexRenderer';
import ImageUploader, { type UpImage } from '@/components/ImageUploader';
import { Images } from '@/components/study/ItemHelp';
import { TYPE_LABEL } from '@/components/arena/shared';

/** Câu học sinh hỏi "Em chưa hiểu câu này". Trả lời một lần cho mọi em đang hỏi. */
export default function AskInbox({ onCount }: { onCount: (n: number) => void }) {
  const [answered, setAnswered] = useState(false);
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(() => {
    setError('');
    apiFetch(`/study-admin/asks${answered ? '?answered=1' : ''}`)
      .then((x) => {
        setD({ ...x, answered });
        onCount(x.open);
      })
      .catch((e) => setError(e.message || 'Chưa tải được câu hỏi'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answered]);
  useEffect(load, [load]);
  const rows = d && d.answered === answered ? d.rows : null;
  return (
    <>
      <div className="pb-chips" role="group" aria-label="Trạng thái">
        <button type="button" className={`pb-chip${!answered ? ' on' : ''}`} aria-pressed={!answered} onClick={() => { setNote(''); setAnswered(false); }}>Chờ trả lời</button>
        <button type="button" className={`pb-chip${answered ? ' on' : ''}`} aria-pressed={answered} onClick={() => { setNote(''); setAnswered(true); }}>Đã trả lời</button>
      </div>
      {error && <p className="sh-error" role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      {!rows && !error && <p className="ar-note">Đang tải…</p>}
      {rows && !rows.length && (
        <section className="card">
          <h2>{answered ? 'Chưa trả lời câu nào' : 'Không có câu nào đang chờ'}</h2>
          <p>Khi xem lại bài mà chưa hiểu lời giải, học sinh bấm “Em chưa hiểu câu này” để gửi câu hỏi tới đây.</p>
        </section>
      )}
      {rows?.map((r: any) => (
        <article key={r.question.id} className="card in-q" aria-labelledby={`ask-${r.question.id}`}>
          <header>
            <h2 id={`ask-${r.question.id}`}>{r.asks.length} em {answered ? 'đã hỏi' : 'đang hỏi'}</h2>
            <p className="ar-note">{TYPE_LABEL[r.question.type] || 'Tự luận'}{r.topic ? `, ${r.topic}` : ''}. Mã {r.question.code}.</p>
          </header>
          {r.asks.map((a: any) => (
            <div key={a.id} className="rq" style={{ margin: 0 }}>
              <strong>{a.name}{a.className ? `, ${a.className}` : ''}</strong>
              {a.text && <p className="st-pre">{a.text}</p>}
              <Images urls={a.images} label={`Ảnh ${a.name} gửi`} />
            </div>
          ))}
          <details className="ar-rule" open={!answered}>
            <summary>Đề bài và lời giải</summary>
            <div className="mk-q">
              <LatexRenderer content={r.question.content} />
              {Array.isArray(r.question.options) && r.question.options.map((o: any) => <div key={o.id} className="in-line"><b>{o.id}.</b> <LatexRenderer content={o.text} /></div>)}
              {r.question.type !== 'ESSAY' && <p>Đáp án: <strong>{formatAnswer(r.question.answer)}</strong></p>}
              {r.question.solution ? <LatexRenderer content={r.question.solution} /> : <p className="ar-note">Câu này chưa có lời giải.</p>}
            </div>
          </details>
          {answered
            ? r.explains.map((e: any) => <Editor key={e.id} old={e} onSend={(b) => apiFetch(`/study-admin/explains/${e.id}`, { method: 'PATCH', body: JSON.stringify(b) }).then(() => { setNote('Đã lưu lời giải thích.'); load(); })} />)
            : (
              <>
                {r.explains.length > 0 && <p className="ar-note">Thầy cô đã giải thích câu này {r.explains.length} lần. Các em hỏi thêm sau khi đọc.</p>}
                <Editor onSend={(b) => apiFetch(`/study-admin/questions/${r.question.id}/explain`, { method: 'POST', body: JSON.stringify(b) }).then((x) => { setNote(`Đã gửi cho ${x.notified} em.`); load(); })} />
              </>
            )}
        </article>
      ))}
    </>
  );
}

function Editor({ old, onSend }: { old?: any; onSend: (b: any) => Promise<void> }) {
  const [text, setText] = useState(old?.text || '');
  const [pics, setPics] = useState<UpImage[]>((old?.images || []).map((url: string) => ({ id: url, preview: url, url, status: 'done' as const })));
  const [shared, setShared] = useState(old ? old.shared : true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send() {
    if (pics.some((p) => !p.url)) return setError('Có ảnh chưa tải xong. Thầy cô chờ một chút, hoặc xóa ảnh lỗi.');
    if (!text.trim() && !pics.length) return setError('Thầy cô viết lời giải thích hoặc gửi ảnh');
    setBusy(true);
    setError('');
    try {
      await onSend({ text, images: pics.map((p) => p.url), shared });
    } catch (e: any) {
      setError(e.message || 'Chưa gửi được, thầy cô thử lại');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="st-editor">
      <textarea className="pb-input rq-note" rows={4} maxLength={8000} aria-label="Lời giải thích" placeholder="Viết lời giải thích, công thức đặt trong dấu $...$" value={text} onChange={(e) => setText(e.target.value)} />
      {/[$\\]/.test(text) && <div className="st-preview"><span className="ar-note">Xem trước</span><LatexRenderer content={text} /></div>}
      <ImageUploader images={pics} onChange={(x) => setPics(x.slice(0, 3))} upload={(img) => uploadImage(img.file!)} disabled={busy} />
      <label className="st-check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Cho mọi em đã làm câu này cùng xem</label>
      {error && <p className="sh-error" role="alert">{error}</p>}
      <div className="ar-go"><button type="button" className="btn" disabled={busy} onClick={send}>{busy ? 'Đang gửi…' : old ? 'Lưu thay đổi' : 'Trả lời'}</button></div>
    </div>
  );
}
