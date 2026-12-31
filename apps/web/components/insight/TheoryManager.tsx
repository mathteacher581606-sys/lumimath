'use client';

import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '@/lib/api';
import LatexRenderer from '@/components/LatexRenderer';

type Topic = { id: string; name: string; parentId: string | null; grade: number | null; questions: number; theory: { content: boolean; lesson: boolean } | null };

/** Gắn lý thuyết cho chủ đề. Chủ đề lớp đang yếu đứng đầu để thầy cô làm trước. */
export default function TheoryManager() {
  const [d, setD] = useState<{ topics: Topic[]; courses: any[] } | null>(null);
  const [weak, setWeak] = useState<{ topicId: string; lost: number }[]>([]);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [grade, setGrade] = useState('');
  const [missing, setMissing] = useState(false);
  const [open, setOpen] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    apiFetch('/study-admin/theory').then(setD).catch((e) => setError(e.message || 'Chưa tải được chủ đề'));
    apiFetch('/insight/class?days=90').then((x) => setWeak(x.topics.slice(0, 10))).catch(() => {});
  }, []);

  const { byId, order } = useMemo(() => {
    const byId = new Map((d?.topics || []).map((t) => [t.id, t]));
    const kids = new Map<string, Topic[]>();
    for (const t of d?.topics || []) {
      const k = t.parentId && byId.has(t.parentId) ? t.parentId : '';
      kids.set(k, [...(kids.get(k) || []), t]);
    }
    const order: { t: Topic; depth: number }[] = [];
    const walk = (id: string, depth: number) => (kids.get(id) || []).forEach((t) => { order.push({ t, depth }); walk(t.id, depth + 1); });
    walk('', 0);
    return { byId, order };
  }, [d]);

  if (!d) return error ? <p className="sh-error" role="alert">{error}</p> : <p className="ar-note">Đang tải…</p>;
  const above = (t: Topic): Topic | null => {
    for (let p = t.parentId ? byId.get(t.parentId) : undefined; p; p = p.parentId ? byId.get(p.parentId) : undefined) if (p.theory) return p;
    return null;
  };
  const kw = q.trim().toLowerCase();
  const grades = Array.from(new Set(d.topics.map((t) => t.grade).filter(Boolean))).sort() as number[];
  const list = order.filter(({ t }) => (!kw || t.name.toLowerCase().includes(kw)) && (!grade || t.grade === Number(grade)) && (!missing || (!t.theory && !above(t))));
  const flat = !!kw || missing || !!grade;
  const saved = (id: string, theory: Topic['theory']) => {
    setD({ ...d, topics: d.topics.map((t) => (t.id === id ? { ...t, theory } : t)) });
    setOpen('');
    setNote(theory ? `Đã lưu lý thuyết cho ${byId.get(id)?.name}.` : `Đã gỡ lý thuyết của ${byId.get(id)?.name}.`);
  };
  const row = (t: Topic, depth: number, extra = '', key = '') => {
    const up = !t.theory && above(t);
    const id = key + t.id;
    return (
      <li key={id}>
        <div className="th-row" style={{ paddingLeft: Math.min(depth, 3) * 18 }}>
          <div>
            <strong>{t.name}</strong>
            <span className="ar-note">
              {[t.grade ? `Lớp ${t.grade}` : '', `${t.questions} câu`, extra, t.theory ? [t.theory.content && 'có tóm tắt', t.theory.lesson && 'có bài giảng'].filter(Boolean).join(', ') : up ? `dùng chung của ${up.name}` : 'chưa có lý thuyết'].filter(Boolean).join(', ')}
            </span>
          </div>
          <button type="button" className="ar-link" aria-expanded={open === id} onClick={() => { setNote(''); setOpen(open === id ? '' : id); }}>{open === id ? 'Đóng' : t.theory ? 'Sửa' : 'Gắn lý thuyết'}</button>
        </div>
        {open === id && <TheoryEditor topicId={t.id} courses={d.courses} onSaved={(x) => saved(t.id, x)} />}
      </li>
    );
  };
  const first = weak.flatMap((w) => (byId.has(w.topicId) ? [{ t: byId.get(w.topicId)!, lost: w.lost }] : []));
  return (
    <>
      <p className="ar-note">Học sinh làm sai câu thuộc chủ đề nào sẽ thấy nút “Xem lại lý thuyết” của chủ đề đó. Gắn ở chủ đề lớn thì các chủ đề con dùng chung.</p>
      {note && <p role="status">{note}</p>}
      {first.length > 0 && (
        <section className="card" aria-labelledby="th-w">
          <h2 id="th-w">Nên làm trước: lớp đang yếu</h2>
          <ul className="th-list">{first.map((x) => row(x.t, 0, `mất ${x.lost}% điểm`, 'w'))}</ul>
        </section>
      )}
      <section className="card" aria-labelledby="th-a">
        <h2 id="th-a">Tất cả chủ đề</h2>
        <div className="ar-filters">
          <input className="pb-input" aria-label="Tìm chủ đề" placeholder="Tìm chủ đề" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="pb-input" aria-label="Lọc theo lớp" value={grade} onChange={(e) => setGrade(e.target.value)}>
            <option value="">Mọi lớp</option>
            {grades.map((g) => <option key={g} value={g}>Lớp {g}</option>)}
          </select>
          <label className="st-check"><input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} /> Chỉ chủ đề chưa có</label>
        </div>
        {list.length ? <ul className="th-list">{list.map(({ t, depth }) => row(t, flat ? 0 : depth))}</ul> : <p className="ar-note">{d.topics.length ? 'Không có chủ đề nào khớp.' : 'Ngân hàng đề chưa có chủ đề.'}</p>}
      </section>
    </>
  );
}

function TheoryEditor({ topicId, courses, onSaved }: { topicId: string; courses: any[]; onSaved: (t: any) => void }) {
  const [d, setD] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    apiFetch(`/study-admin/theory/${topicId}`).then(setD).catch((e) => setError(e.message || 'Chưa tải được'));
  }, [topicId]);
  if (!d) return error ? <p className="sh-error" role="alert">{error}</p> : <p className="ar-note">Đang tải…</p>;
  async function save() {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch(`/study-admin/theory/${topicId}`, { method: 'PUT', body: JSON.stringify({ content: d.content, lessonId: d.lessonId }) });
      onSaved(r.theory);
    } catch (e: any) {
      setError(e.message || 'Chưa lưu được, thầy cô thử lại');
      setBusy(false);
    }
  }
  return (
    <div className="rq st-editor">
      <label>Tóm tắt lý thuyết, công thức
        <textarea className="pb-input rq-note" rows={8} maxLength={40000} placeholder={'Viết chữ thường, công thức đặt trong dấu $...$\nVí dụ: $\\int x^n\\,dx = \\frac{x^{n+1}}{n+1} + C$'} value={d.content} onChange={(e) => setD({ ...d, content: e.target.value })} />
      </label>
      {d.content.trim() && <div className="st-preview"><span className="ar-note">Xem trước</span><LatexRenderer content={d.content} /></div>}
      <label>Bài giảng có sẵn
        <select className="pb-input" value={d.lessonId || ''} onChange={(e) => setD({ ...d, lessonId: e.target.value || null })}>
          <option value="">Không gắn bài giảng</option>
          {courses.map((c) => (
            <optgroup key={c.id} label={c.title}>
              {c.lessons.map((l: any) => <option key={l.id} value={l.id}>{l.chapter ? `${l.chapter}: ` : ''}{l.title}{l.hidden ? ' (đang ẩn)' : ''}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <p className="ar-note">Bài giảng chỉ hiện với học sinh trong khóa học đó. Để trống cả hai phần rồi lưu là gỡ lý thuyết.</p>
      {error && <p className="sh-error" role="alert">{error}</p>}
      <div className="ar-go"><button type="button" className="btn" disabled={busy} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu lý thuyết'}</button></div>
    </div>
  );
}
