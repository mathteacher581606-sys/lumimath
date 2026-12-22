'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';

type Topic = { id: string; name: string; parentId: string | null; grade: number | null; counts: Record<string, number> };
type Options = {
  teachers: { id: string; fullName: string }[];
  teacher: { id: string; fullName: string } | null;
  topics: Topic[];
  wrong: number;
  grade?: number | null;
  maxCount?: number;
  message: string;
};

const TYPES = [
  { key: 'MCQ', label: 'Trắc nghiệm' },
  { key: 'TRUE_FALSE', label: 'Đúng/Sai' },
  { key: 'SHORT_ANSWER', label: 'Trả lời ngắn' },
  { key: 'MULTI_ANSWER', label: 'Nhiều đáp án' },
  { key: 'DRAG_DROP', label: 'Kéo thả' },
];
const DIFFS = [
  { key: 'NHAN_BIET', label: 'Nhận biết' },
  { key: 'THONG_HIEU', label: 'Thông hiểu' },
  { key: 'VAN_DUNG', label: 'Vận dụng' },
  { key: 'VAN_DUNG_CAO', label: 'Vận dụng cao' },
];

const flip = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);

/** Học sinh tự tạo đề luyện: chọn chủ đề, dạng câu, mức độ; luyện lại câu sai; làm tiếp đề dở. */
export default function PracticeBuilder() {
  const router = useRouter();
  const [opt, setOpt] = useState<Options | null>(null);
  const [loadError, setLoadError] = useState('');
  const [mine, setMine] = useState<any[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [diffs, setDiffs] = useState<string[]>([]);
  const [count, setCount] = useState('10');
  const [grade, setGrade] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [busy, setBusy] = useState<'' | 'topics' | 'wrong'>('');
  const [error, setError] = useState('');

  function load(teacherId?: string) {
    setLoadError('');
    apiFetch(`/exams/practice/topics${teacherId ? `?teacherId=${teacherId}` : ''}`)
      .then((d) => {
        setOpt(d);
        setPicked([]);
        setGrade(d.grade ? `Lớp ${d.grade}` : null);
        setOpenIds([]);
      })
      .catch((e) => setLoadError(e.message || 'Chưa tải được chủ đề'));
  }
  const loadMine = () => apiFetch('/exams/practice/mine').then(setMine).catch(() => {});

  useEffect(() => {
    load();
    loadMine();
  }, []);

  const topics = opt?.topics || [];
  const { kids, byId, roots } = useMemo(() => {
    const byId = new Map(topics.map((t) => [t.id, t]));
    const kids = new Map<string, Topic[]>();
    const roots: Topic[] = [];
    for (const t of topics) {
      if (t.parentId && byId.has(t.parentId)) kids.set(t.parentId, [...(kids.get(t.parentId) || []), t]);
      else roots.push(t);
    }
    return { kids, byId, roots };
  }, [topics]);

  const fits = (k: string) => {
    const [ty, df] = k.split(':');
    return (!types.length || types.includes(ty)) && (!diffs.length || diffs.includes(df));
  };
  const own = (t: Topic) => Object.entries(t.counts).reduce((s, [k, n]) => s + (fits(k) ? n : 0), 0);

  // Số câu của mỗi chủ đề (gồm mọi mục con) theo bộ lọc đang chọn
  const totals = useMemo(() => {
    const m = new Map<string, number>();
    const walk = (t: Topic): number => {
      const n = own(t) + (kids.get(t.id) || []).reduce((s, c) => s + walk(c), 0);
      m.set(t.id, n);
      return n;
    };
    roots.forEach(walk);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roots, kids, types, diffs]);

  // Chủ đề nằm trong mục cha đã chọn
  const covered = (t: Topic): boolean => {
    for (let p = t.parentId; p; p = byId.get(p)?.parentId ?? null) if (picked.includes(p)) return true;
    return false;
  };
  const available = picked.reduce((s, id) => {
    const t = byId.get(id);
    return t && !covered(t) ? s + (totals.get(id) || 0) : s;
  }, 0);

  const max = opt?.maxCount || 30;
  const want = Math.max(1, Math.min(max, Math.floor(Number(count)) || 10));

  const gradeOf = (t: Topic) => (t.grade ? `Lớp ${t.grade}` : 'Khác');
  const grades = Array.from(new Set(roots.map(gradeOf))).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  const curGrade = grade && grades.includes(grade) ? grade : grades[0];
  const kw = q.trim().toLowerCase();
  const found = kw ? topics.filter((t) => t.name.toLowerCase().includes(kw)).slice(0, 40) : [];
  const hasType = (k: string) => topics.some((t) => Object.keys(t.counts).some((c) => c.startsWith(k + ':')));

  function toggle(t: Topic) {
    setError('');
    setPicked((p) => {
      if (p.includes(t.id)) return p.filter((x) => x !== t.id);
      // Chọn mục cha → bỏ các mục con đã chọn lẻ
      const inside = (id: string): boolean => {
        for (let c = byId.get(id)?.parentId; c; c = byId.get(c)?.parentId ?? null) if (c === t.id) return true;
        return false;
      };
      return [...p.filter((x) => !inside(x)), t.id];
    });
  }

  async function create(mode: 'topics' | 'wrong') {
    if (mode === 'topics' && !picked.length) {
      setError('Em chọn ít nhất một chủ đề nhé');
      return;
    }
    setBusy(mode);
    setError('');
    try {
      const d = await apiFetch('/exams/practice', {
        method: 'POST',
        body: JSON.stringify(
          mode === 'topics'
            ? { mode, teacherId: opt?.teacher?.id, topicIds: picked, types, difficulties: diffs, count: want }
            : { mode, teacherId: opt?.teacher?.id, count: want },
        ),
      });
      router.push(`/student/exams/${d.examId}/take`);
    } catch (e: any) {
      setError(e.message || 'Không tạo được đề luyện');
      setBusy('');
    }
  }

  async function discard(e: any) {
    if (!confirm(`Bỏ đề "${e.title}"? Các câu đã làm trong đề này sẽ mất.`)) return;
    try {
      await apiFetch(`/exams/practice/${e.examId}`, { method: 'DELETE' });
      setError('');
      loadMine();
    } catch (er: any) {
      setError(er.message);
    }
  }

  function row(t: Topic, depth: number, flat = false) {
    const children = flat ? [] : kids.get(t.id) || [];
    const n = totals.get(t.id) || 0;
    const inside = covered(t);
    const on = picked.includes(t.id) || inside;
    const open = openIds.includes(t.id);
    const path = flat && t.parentId ? byId.get(t.parentId)?.name : '';
    return (
      <li key={t.id}>
        <div className={`pb-row${on ? ' on' : ''}`} style={{ paddingLeft: 6 + depth * 20 }}>
          {children.length ? (
            <button
              type="button"
              className="pb-caret"
              aria-expanded={open}
              aria-label={`${open ? 'Thu gọn' : 'Mở'} ${t.name}`}
              onClick={() => setOpenIds((o) => flip(o, t.id))}
            >
              {open ? '▾' : '▸'}
            </button>
          ) : (
            <span className="pb-caret" aria-hidden="true" />
          )}
          <label className={n || on ? '' : 'none'}>
            <input type="checkbox" checked={on} disabled={inside || (!n && !on)} onChange={() => toggle(t)} />
            <span>
              {t.name}
              {path && <small>{path}</small>}
            </span>
            <em>{n} câu</em>
          </label>
        </div>
        {children.length > 0 && open && <ul>{children.map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  }

  return (
    <>
      <section className="sh-box" aria-labelledby="pb-h">
        <div>
          <h2 id="pb-h">Tự tạo đề luyện</h2>
          <p className="sh-muted">
            Chọn phần muốn luyện, LumiMath ưu tiên câu em chưa làm. Thoát ra lúc nào cũng được, bài tự lưu.
          </p>
        </div>

        {loadError ? (
          <div>
            <p className="sh-error" role="alert">{loadError}</p>
            <button type="button" className="btn btn-outline" style={{ width: 'auto' }} onClick={() => load()}>
              Thử lại
            </button>
          </div>
        ) : !opt ? (
          <div className="skeleton" style={{ height: 160 }} aria-hidden="true" />
        ) : !topics.length ? (
          <p className="sh-muted">{opt.message}</p>
        ) : (
          <>
            {opt.teachers.length > 1 && (
              <div className="st-field">
                <label htmlFor="pb-teacher">Ngân hàng câu hỏi của</label>
                <select id="pb-teacher" value={opt.teacher?.id} onChange={(e) => load(e.target.value)}>
                  {opt.teachers.map((t) => (
                    <option key={t.id} value={t.id}>{t.fullName}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="pb-top">
              <div className="pb-chips" role="group" aria-label="Khối lớp">
                {grades.length > 1 &&
                  grades.map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={`pb-chip${!kw && g === curGrade ? ' on' : ''}`}
                      aria-pressed={!kw && g === curGrade}
                      onClick={() => {
                        setGrade(g);
                        setQ('');
                      }}
                    >
                      {g}
                    </button>
                  ))}
              </div>
              <input
                className="pb-input"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Tìm chủ đề"
                aria-label="Tìm chủ đề"
              />
            </div>

            <ul className="pb-tree" aria-label="Chủ đề">
              {kw
                ? found.map((t) => row(t, 0, true))
                : roots.filter((t) => gradeOf(t) === curGrade).map((t) => row(t, 0))}
              {kw && !found.length && <li className="sh-muted pb-none">Không có chủ đề nào khớp.</li>}
            </ul>

            {picked.length > 0 && (
              <div className="pb-chips" aria-label="Đã chọn">
                {picked.map((id) => (
                  <button key={id} type="button" className="pb-chip on" onClick={() => toggle(byId.get(id)!)} title="Bỏ chọn">
                    {byId.get(id)?.name} <span aria-hidden="true">✕</span>
                    <span className="sr-only">, bỏ chọn</span>
                  </button>
                ))}
              </div>
            )}

            <div className="pb-filters">
              <fieldset>
                <legend>Dạng câu</legend>
                <div className="pb-chips">
                  {TYPES.filter((t) => hasType(t.key)).map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      className={`pb-chip${types.includes(t.key) ? ' on' : ''}`}
                      aria-pressed={types.includes(t.key)}
                      onClick={() => setTypes((l) => flip(l, t.key))}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend>Mức độ</legend>
                <div className="pb-chips">
                  {DIFFS.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      className={`pb-chip${diffs.includes(t.key) ? ' on' : ''}`}
                      aria-pressed={diffs.includes(t.key)}
                      onClick={() => setDiffs((l) => flip(l, t.key))}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>
            <p className="sh-muted sh-small">Không chọn dạng câu hay mức độ thì lấy tất cả.</p>

            <div className="pb-go">
              <label>
                Số câu{' '}
                <input
                  className="pb-input"
                  type="number"
                  min={1}
                  max={max}
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                  onBlur={() => setCount(String(want))}
                />
              </label>
              <button
                type="button"
                className="btn sh-btn-accent"
                disabled={!!busy || (picked.length > 0 && !available)}
                onClick={() => create('topics')}
              >
                {busy === 'topics' ? 'Đang tạo đề…' : 'Tạo đề và luyện'}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={!!busy || !opt.wrong}
                onClick={() => create('wrong')}
              >
                {busy === 'wrong' ? 'Đang tạo đề…' : `Luyện lại câu sai (${opt.wrong})`}
              </button>
            </div>
            {picked.length > 0 && (
              <p className={available < want ? 'pb-warn' : 'sh-muted sh-small'} role="status">
                {available === 0
                  ? 'Chưa có câu nào khớp. Em thử bỏ bớt dạng câu hoặc mức độ.'
                  : available < want
                    ? `Chỉ có ${available} câu phù hợp nên đề sẽ có ${available} câu.`
                    : `Có ${available} câu phù hợp.`}
              </p>
            )}
          </>
        )}
        {error && <p className="sh-error" role="alert">{error}</p>}
      </section>

      {mine.length > 0 && (
        <section className="sh-box" aria-labelledby="pb-m">
          <h2 id="pb-m">Đề luyện của em</h2>
          <ul className="pb-mine">
            {mine.map((e) => (
              <li key={e.examId}>
                <div>
                  <strong>{e.title}</strong>
                  <span className="sh-muted sh-small">
                    {new Date(e.createdAt).toLocaleDateString('vi-VN')} · {e.count} câu
                    {e.attempts > 0 && ` · lần gần nhất ${String(e.lastScore ?? 0).replace('.', ',')}/${e.totalScore}`}
                    {e.inProgress && ' · đang làm dở'}
                  </span>
                </div>
                <div className="pb-acts">
                  {e.attempts > 0 && (
                    <Link href={`/student/attempts?exam=${e.examId}&attempt=${e.lastAttemptId}`}>Xem lại</Link>
                  )}
                  {e.inProgress && !e.attempts && (
                    <button type="button" onClick={() => discard(e)}>Bỏ đề</button>
                  )}
                  <Link className={`btn ${e.inProgress ? 'sh-btn-accent' : 'btn-outline'}`} href={`/student/exams/${e.examId}/take`}>
                    {e.inProgress ? 'Làm tiếp' : 'Làm lại'}
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
