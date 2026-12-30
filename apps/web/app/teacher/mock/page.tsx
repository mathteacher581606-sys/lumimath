'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { num } from '@/components/arena/shared';
import { STATE_LABEL, when } from '@/components/mock/shared';

const pad = (n: number) => String(n).padStart(2, '0');
/** Giá trị cho ô chọn ngày giờ, theo giờ máy. */
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const plus = (v: string, minutes: number) => (v ? local(new Date(+new Date(v) + minutes * 60000)) : '');

export default function TeacherMockPage() {
  const router = useRouter();
  const [list, setList] = useState<any[] | null>(null);
  const [opt, setOpt] = useState<any>(null);
  const [form, setForm] = useState<any>(null);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch('/mock').then(setList).catch((e) => setError(e.message || 'Chưa tải được danh sách kỳ thi'));
  }, []);

  async function openForm() {
    const t = new Date();
    t.setDate(t.getDate() + 1);
    t.setHours(19, 30, 0, 0);
    const openAt = local(t);
    setForm({ title: '', examId: '', courseId: '', minutes: 90, openAt, closeAt: plus(openAt, 105), resultsAt: plus(openAt, 105), shuffle: false });
    if (!opt) apiFetch('/mock/options').then(setOpt).catch((e) => setFormError(e.message));
  }

  // Đổi giờ mở hoặc số phút thì tự đẩy giờ đóng, giờ công bố theo
  function setTimes(p: any) {
    const f = { ...form, ...p };
    const closeAt = plus(f.openAt, (Number(f.minutes) || 90) + 15);
    setForm({ ...f, closeAt, resultsAt: closeAt });
  }

  async function save(e: any) {
    e.preventDefault();
    setBusy(true);
    setFormError('');
    try {
      const iso = (v: string) => (v ? new Date(v).toISOString() : '');
      const r = await apiFetch('/mock', {
        method: 'POST',
        body: JSON.stringify({ ...form, courseId: form.courseId || null, minutes: Number(form.minutes), openAt: iso(form.openAt), closeAt: iso(form.closeAt), resultsAt: iso(form.resultsAt) }),
      });
      router.push(`/teacher/mock/${r.id}`);
    } catch (err: any) {
      setFormError(err.message || 'Chưa tạo được kỳ thi');
      setBusy(false);
    }
  }

  const exam = opt?.exams.find((x: any) => x.id === form?.examId);
  return (
    <div className="page-container ar">
      <header className="ar-map-head">
        <div>
          <h1 className="page-title">Kỳ thi thử</h1>
          <p className="page-subtitle">Cả lớp thi cùng đề trong khung giờ thầy cô đặt. Điểm và lời giải chỉ hiện sau giờ công bố.</p>
        </div>
        {!form && <button type="button" className="btn" onClick={openForm}>Tạo kỳ thi</button>}
      </header>

      {form && (
        <form className="card mk-form" onSubmit={save} aria-labelledby="mk-f-h">
          <h2 id="mk-f-h">Kỳ thi mới</h2>
          <label>
            Tên kỳ thi
            <input required maxLength={150} placeholder="Thi thử tốt nghiệp lần 1" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label>
            Đề thi
            <select
              required
              value={form.examId}
              onChange={(e) => {
                const x = opt?.exams.find((y: any) => y.id === e.target.value);
                setTimes({ examId: e.target.value, minutes: x?.minutes || form.minutes });
              }}
            >
              <option value="">{opt ? (opt.exams.length ? 'Chọn đề trong Kho đề' : 'Kho đề chưa có đề nào') : 'Đang tải…'}</option>
              {opt?.exams.map((x: any) => <option key={x.id} value={x.id}>{x.title} ({x.count} câu)</option>)}
            </select>
            {exam?.warn && <span className="pb-warn">{exam.warn}</span>}
          </label>
          <div className="mk-row">
            <label>
              Học sinh dự thi
              <select value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })}>
                <option value="">Tất cả khóa của tôi</option>
                {opt?.courses.map((c: any) => <option key={c.id} value={c.id}>{c.title} ({c.students} học sinh)</option>)}
              </select>
            </label>
            <label>
              Thời gian làm bài (phút)
              <input type="number" required min={5} max={300} value={form.minutes} onChange={(e) => setTimes({ minutes: e.target.value })} />
            </label>
          </div>
          <div className="mk-row">
            <label>Giờ mở<input type="datetime-local" required value={form.openAt} onChange={(e) => setTimes({ openAt: e.target.value })} /></label>
            <label>Giờ đóng<input type="datetime-local" required value={form.closeAt} onChange={(e) => setForm({ ...form, closeAt: e.target.value, resultsAt: form.resultsAt < e.target.value ? e.target.value : form.resultsAt })} /></label>
            <label>Giờ công bố điểm<input type="datetime-local" required value={form.resultsAt} onChange={(e) => setForm({ ...form, resultsAt: e.target.value })} /></label>
          </div>
          <label className="mk-check">
            <input type="checkbox" checked={form.shuffle} onChange={(e) => setForm({ ...form, shuffle: e.target.checked })} />
            Xáo thứ tự câu và phương án cho từng học sinh
          </label>
          <p className="ar-note">Học sinh vào trễ vẫn phải nộp trước giờ đóng. Đề được chép riêng cho kỳ thi, sửa đề gốc sau đó không ảnh hưởng. Học sinh nhận thông báo ngay khi thầy cô tạo.</p>
          {formError && <p className="sh-error" role="alert">{formError}</p>}
          <div className="ar-go">
            <button type="submit" className="btn" disabled={busy}>{busy ? 'Đang tạo…' : 'Tạo và báo học sinh'}</button>
            <button type="button" className="btn btn-outline" onClick={() => { setForm(null); setFormError(''); }}>Hủy</button>
          </div>
        </form>
      )}

      {error && <p className="sh-error" role="alert">{error}</p>}
      {list && !list.length && !form && <section className="card"><p>Thầy cô chưa tạo kỳ thi nào.</p></section>}
      {list && list.length > 0 && (
        <section className="card" aria-label="Danh sách kỳ thi">
          <ul className="pb-mine">
            {list.map((m) => (
              <li key={m.id}>
                <div>
                  <strong>{m.title}</strong>
                  <span className="ar-note">{STATE_LABEL[m.state]}. Mở {when(m.openAt)}, {m.minutes} phút, {m.count} câu. {m.course || 'Tất cả khóa'}.</span>
                </div>
                <div className="pb-acts">
                  <span>{num(m.entries)} bài</span>
                  <Link href={`/teacher/mock/${m.id}`}>{m.state === 'open' ? 'Theo dõi' : m.state === 'upcoming' ? 'Xem phòng chờ' : 'Xem kết quả'}</Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
