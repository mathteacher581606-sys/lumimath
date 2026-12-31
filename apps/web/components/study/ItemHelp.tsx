'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/api';
import { uploadImage } from '@/lib/image-upload';
import LatexRenderer from '@/components/LatexRenderer';
import ImageUploader, { type UpImage } from '@/components/ImageUploader';
import TheoryButton from './Theory';

export function Images({ urls, label }: { urls: string[]; label: string }) {
  if (!urls?.length) return null;
  return (
    <div className="rv-images">
      {urls.map((u, i) => (
        <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt={`${label} ${i + 1}`} loading="lazy" /></a>
      ))}
    </div>
  );
}

/** Lý do sai: chọn một, bấm lại để bỏ. */
export function ReasonPicker({ attemptId, itemId, n, reasons, value, onChange }: {
  attemptId: string; itemId: string; n?: number; reasons: { key: string; label: string }[]; value: string | null; onChange?: (v: string | null) => void;
}) {
  const [cur, setCur] = useState(value);
  const [error, setError] = useState('');
  async function pick(key: string) {
    const next = cur === key ? null : key;
    const before = cur;
    setCur(next);
    setError('');
    try {
      await apiFetch('/study/reason', { method: 'POST', body: JSON.stringify({ attemptId, itemId, reason: next }) });
      onChange?.(next);
    } catch (e: any) {
      setCur(before);
      setError(e.message || 'Chưa lưu được, em thử lại nhé');
    }
  }
  return (
    <div role="group" aria-label={n ? `Vì sao em sai câu ${n}` : 'Vì sao em sai câu này'}>
      <p className="st-why">Vì sao em sai câu này?</p>
      <div className="pb-chips">
        {reasons.map((r) => (
          <button key={r.key} type="button" className={`pb-chip${cur === r.key ? ' on' : ''}`} aria-pressed={cur === r.key} onClick={() => pick(r.key)}>{r.label}</button>
        ))}
      </div>
      {error && <p className="sh-error" role="alert">{error}</p>}
    </div>
  );
}

/** Dưới mỗi câu khi xem lại bài: vì sao sai, xem lý thuyết, lời thầy cô giải thích, hỏi thầy cô. */
export default function ItemHelp({ attemptId, itemId, n, wrong, help, reasons, canAsk }: {
  attemptId: string; itemId: string; n: number; wrong: boolean; help: any; reasons: { key: string; label: string }[]; canAsk: boolean;
}) {
  const [ask, setAsk] = useState<{ id: string; text: string; images: string[] } | null>(help.ask);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [pics, setPics] = useState<UpImage[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send() {
    if (pics.some((p) => p.status === 'uploading')) return setError('Ảnh đang tải lên, em chờ một chút nhé');
    if (pics.some((p) => !p.url)) return setError('Có ảnh chưa tải được. Em xóa ảnh đó hoặc thử lại nhé');
    const images = pics.map((p) => p.url!);
    if (!text.trim() && !images.length) return setError('Em ghi chỗ chưa hiểu, hoặc gửi ảnh bài làm nhé');
    setBusy(true);
    setError('');
    try {
      setAsk(await apiFetch('/study/asks', { method: 'POST', body: JSON.stringify({ attemptId, itemId, text, images }) }));
      setOpen(false);
      setPics([]);
      setText('');
    } catch (e: any) {
      setError(e.message || 'Chưa gửi được, em thử lại nhé');
    } finally {
      setBusy(false);
    }
  }
  async function withdraw() {
    setError('');
    try {
      await apiFetch(`/study/asks/${ask!.id}`, { method: 'DELETE' });
      setAsk(null);
    } catch (e: any) {
      setError(e.message || 'Chưa thu hồi được');
    }
  }

  return (
    <div className="st-help">
      {help.explains.map((e: any) => (
        <div key={e.id} className="rv-solution">
          <strong>Thầy cô giải thích thêm</strong>
          {e.text && <LatexRenderer content={e.text} />}
          <Images urls={e.images} label="Ảnh thầy cô gửi" />
        </div>
      ))}
      {wrong && <ReasonPicker attemptId={attemptId} itemId={itemId} n={n} reasons={reasons} value={help.reason} />}
      <div className="st-links">
        <TheoryButton theory={help.theory} />
        {canAsk && !ask && !open && <button type="button" className="ar-link" aria-label={`Em chưa hiểu câu ${n}`} onClick={() => setOpen(true)}>Em chưa hiểu câu này</button>}
      </div>
      {ask && (
        <div className="rq" role="status">
          <strong>Em đã hỏi, đang chờ thầy cô trả lời</strong>
          {ask.text && <p className="st-pre">{ask.text}</p>}
          <Images urls={ask.images} label="Ảnh em gửi" />
          <button type="button" className="ar-link" style={{ alignSelf: 'flex-start' }} onClick={withdraw}>Thu hồi câu hỏi</button>
        </div>
      )}
      {open && (
        <div className="rq" role="group" aria-label={`Hỏi thầy cô về câu ${n}`}>
          <strong>Em chưa hiểu chỗ nào ở câu {n}?</strong>
          <textarea className="pb-input rq-note" rows={3} maxLength={1000} aria-label="Chỗ em chưa hiểu" placeholder="Ví dụ: vì sao từ dòng 2 lại suy ra được dòng 3?" value={text} onChange={(e) => setText(e.target.value)} />
          <ImageUploader images={pics} onChange={(x) => setPics(x.slice(0, 3))} upload={(img) => uploadImage(img.file!)} disabled={busy} />
          <p className="ar-note">Gửi được tối đa 3 ảnh. Các bạn khác không thấy tên và câu hỏi của em.</p>
          <div className="ar-go">
            <button type="button" className="btn" disabled={busy} onClick={send}>{busy ? 'Đang gửi…' : 'Gửi thầy cô'}</button>
            <button type="button" className="btn btn-outline" onClick={() => setOpen(false)}>Hủy</button>
          </div>
        </div>
      )}
      {error && <p className="sh-error" role="alert">{error}</p>}
    </div>
  );
}
