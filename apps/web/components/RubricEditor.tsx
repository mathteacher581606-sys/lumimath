'use client';

import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';
import LatexRenderer from '@/components/LatexRenderer';

type Step = { id: string; text: string; points: number | string };
type Item = {
  key: string;
  label: string;
  content: string;
  hasSolution: boolean;
  fixedMax: boolean;
  maxScore: number | string;
  steps: Step[];
  note: string;
  warning: string;
  approved: boolean;
  stale: boolean;
  reused: boolean;
  drafting: boolean;
  error: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const vn = (n: number) => String(r2(n)).replace('.', ',');
const sumOf = (it: Item) => r2(it.steps.reduce((s, x) => s + (Number(x.points) || 0), 0));

/** Soạn và duyệt barem của cả bài giao. */
export default function RubricEditor({
  base,
  onClose,
  onToast,
}: {
  base: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<string | null>(null); // "<mã câu>#<số thứ tự bước>" đang mở ô sửa
  const dirty = useRef<Set<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);

  // Giữ các câu thầy cô đang sửa dở, chỉ thay các câu khác bằng dữ liệu mới
  function merge(next: Item[]) {
    setItems((prev) =>
      next.map((n) => {
        const old = prev?.find((p) => p.key === n.key);
        return old && dirty.current.has(n.key) ? { ...old, drafting: n.drafting, error: n.error } : n;
      }),
    );
  }

  useEffect(() => {
    box.current?.focus();
    apiFetch(`${base}/rubric`)
      .then((r) => merge(r.items))
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  const drafting = !!items?.some((i) => i.drafting);
  useEffect(() => {
    if (!drafting) return;
    const t = setInterval(() => {
      apiFetch(`${base}/rubric`)
        .then((r) => merge(r.items))
        .catch(() => {});
    }, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafting, base]);

  function close() {
    if (dirty.current.size && !confirm('Barem có thay đổi chưa lưu. Đóng và bỏ thay đổi?')) return;
    onClose();
  }

  function patch(key: string, p: Partial<Item>) {
    dirty.current.add(key);
    setItems((l) => l!.map((i) => (i.key === key ? { ...i, ...p, approved: false } : i)));
  }
  const setStep = (it: Item, i: number, p: Partial<Step>) =>
    patch(it.key, { steps: it.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) });

  function move(it: Item, i: number, by: -1 | 1) {
    const steps = [...it.steps];
    [steps[i], steps[i + by]] = [steps[i + by], steps[i]];
    setEditing(null);
    patch(it.key, { steps });
  }

  async function draft(keys?: string[]) {
    if (keys && !confirm('AI sẽ soạn lại và thay barem hiện có của câu này. Tiếp tục?')) return;
    try {
      const maxScores = Object.fromEntries((items || []).map((i) => [i.key, Number(i.maxScore)]));
      keys?.forEach((k) => dirty.current.delete(k));
      const r = await apiFetch(`${base}/rubric/draft`, {
        method: 'POST',
        body: JSON.stringify({ keys, maxScores }),
      });
      merge(r.items);
    } catch (e: any) {
      onToast('❌ ' + e.message);
    }
  }

  async function save(approve: boolean) {
    if (!items) return;
    const noPoint = items.find((i) => i.steps.some((s) => s.text.trim() && !(Number(s.points) > 0)));
    if (noPoint) {
      setError(`${noPoint.label}: có bước chưa ghi điểm`);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const r = await apiFetch(`${base}/rubric`, {
        method: 'PATCH',
        body: JSON.stringify({
          approve,
          items: items
            .filter((i) => approve || dirty.current.has(i.key))
            .map((i) => ({ key: i.key, maxScore: Number(i.maxScore), note: i.note, steps: i.steps })),
        }),
      });
      dirty.current.clear();
      setItems(r.items);
      onToast(approve ? '✅ Đã duyệt barem' : '✅ Đã lưu nháp barem');
      if (approve) onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  const wrong = (items || []).filter(
    (i) =>
      !i.steps.length ||
      i.steps.some((s) => !s.text.trim() || !(Number(s.points) > 0)) || Math.abs(sumOf(i) - Number(i.maxScore)) > 0.001);
  const total = r2((items || []).reduce((s, i) => s + (Number(i.maxScore) || 0), 0));
  const empty = (items || []).some((i) => !i.steps.length || i.stale);

  return (
    <div className="aig-overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={box}
        className="aig-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="aig-title"
        tabIndex={-1}
        onKeyDown={(e) => e.key === 'Escape' && close()}
      >
        <header>
          <div>
            <h2 id="aig-title">Barem chấm tự luận</h2>
            <p className="aig-hint">
              AI soạn nháp, thầy cô bấm vào từng bước để sửa rồi duyệt. Tổng {vn(total)} điểm.
            </p>
          </div>
          <button type="button" className="aig-close" aria-label="Đóng" onClick={close}>
            ✕
          </button>
        </header>

        <div className="aig-body">
          {!items && !error && <p>Đang tải…</p>}
          {items && empty && !drafting && (
            <button type="button" className="btn" style={{ width: 'auto' }} onClick={() => draft()}>
              Nhờ AI soạn nháp các câu chưa có barem
            </button>
          )}

          {items?.map((it) => {
            const sum = sumOf(it);
            const ok = it.steps.length > 0 && Math.abs(sum - Number(it.maxScore)) <= 0.001;
            return (
              <article key={it.key} className="aig-item">
                <div className="aig-item-head">
                  <h3>{it.label}</h3>
                  <span className={`badge ${it.approved ? 'badge-success' : 'badge-warning'}`}>
                    {it.approved ? (it.reused ? 'Đã duyệt ở bài trước' : 'Đã duyệt') : it.stale ? 'Đề đã đổi, duyệt lại' : 'Chưa duyệt'}
                  </span>
                  <span style={{ flex: 1 }} />
                  <label>
                    Tối đa{' '}
                    <input
                      type="number"
                      min={0}
                      step={0.25}
                      value={it.maxScore}
                      disabled={it.fixedMax || it.drafting}
                      onChange={(e) => patch(it.key, { maxScore: e.target.value })}
                    />{' '}
                    điểm
                  </label>
                </div>

                <details>
                  <summary>Xem đề bài</summary>
                  <LatexRenderer content={it.content} />
                </details>
                {!it.hasSolution && !it.approved && (
                  <p className="aig-warn">Câu này không có lời giải mẫu nên AI tự giải. Thầy cô kiểm tra kỹ kết quả từng bước.</p>
                )}
                {it.warning && (
                  <div className="aig-warn">
                    <b>AI lưu ý về lời giải mẫu:</b> <LatexRenderer content={it.warning} />
                  </div>
                )}
                {it.error && <p className="aig-error">{it.error}</p>}

                {it.drafting ? (
                  <p className="aig-hint">AI đang soạn barem… (thường mất dưới vài phút)</p>
                ) : (
                  <>
                    {it.steps.map((s, i) => (
                      <div key={i} className="aig-row">
                        <span className="aig-no">{i + 1}</span>
                        {editing === `${it.key}#${i}` || !s.text.trim() ? (
                          <div className="aig-edit">
                            <textarea
                              rows={2}
                              value={s.text}
                              autoFocus={editing === `${it.key}#${i}`}
                              placeholder="Nội dung bước, công thức đặt trong $...$"
                              aria-label={`${it.label}, bước ${i + 1}`}
                              onFocus={() => setEditing(`${it.key}#${i}`)}
                              onBlur={() => setEditing(null)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.stopPropagation(); // chỉ đóng ô sửa, không đóng cả hộp barem
                                  setEditing(null);
                                }
                              }}
                              onChange={(e) => setStep(it, i, { text: e.target.value })}
                            />
                            {s.text.includes('$') && (
                              <div className="aig-live">
                                <LatexRenderer content={s.text} />
                              </div>
                            )}
                          </div>
                        ) : (
                          <div
                            className="aig-view"
                            role="button"
                            tabIndex={0}
                            title="Bấm để sửa"
                            onClick={() => setEditing(`${it.key}#${i}`)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setEditing(`${it.key}#${i}`);
                              }
                            }}
                          >
                            <LatexRenderer content={s.text} />
                          </div>
                        )}
                        <input
                          type="number"
                          min={0}
                          step={0.25}
                          value={s.points}
                          aria-label={`Điểm bước ${i + 1}`}
                          onChange={(e) => setStep(it, i, { points: e.target.value })}
                        />
                        {it.steps.length > 1 && (
                          <span className="aig-move">
                            <button
                              type="button"
                              className="aig-close"
                              title="Chuyển lên"
                              aria-label={`Chuyển bước ${i + 1} lên`}
                              disabled={i === 0}
                              onClick={() => move(it, i, -1)}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="aig-close"
                              title="Chuyển xuống"
                              aria-label={`Chuyển bước ${i + 1} xuống`}
                              disabled={i === it.steps.length - 1}
                              onClick={() => move(it, i, 1)}
                            >
                              ↓
                            </button>
                          </span>
                        )}
                        <button
                          type="button"
                          className="aig-close"
                          title="Xóa bước"
                          aria-label={`Xóa bước ${i + 1}`}
                          onClick={() => {
                            setEditing(null);
                            patch(it.key, { steps: it.steps.filter((_, j) => j !== i) });
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                    <div className="aig-item-foot">
                      <button
                        type="button"
                        className="aig-link"
                        onClick={() => {
                          // Điểm mặc định = phần còn thiếu; đã đủ thì để trống cho thầy cô tự chia lại
                          const left = r2(Number(it.maxScore) - sum);
                          patch(it.key, { steps: [...it.steps, { id: '', text: '', points: left > 0 ? left : '' }] });
                          setEditing(`${it.key}#${it.steps.length}`);
                        }}
                      >
                        Thêm bước
                      </button>
                      {it.steps.length > 0 && (
                        <>
                          <button type="button" className="aig-link" onClick={() => draft([it.key])}>
                            AI soạn lại
                          </button>
                        </>
                      )}
                      <span style={{ flex: 1 }} />
                      <b className={ok ? '' : 'aig-bad'}>
                        Tổng các bước: {vn(sum)}/{vn(Number(it.maxScore) || 0)}
                      </b>
                    </div>
                    <label className="aig-note">
                      Lưu ý cho AI khi chấm câu này (không bắt buộc)
                      <input
                        value={it.note}
                        placeholder="Ví dụ: quên điều kiện chỉ trừ 0,25"
                        onChange={(e) => patch(it.key, { note: e.target.value })}
                      />
                    </label>
                  </>
                )}
              </article>
            );
          })}
        </div>

        <footer>
          {error && <p className="aig-error">{error}</p>}
          {!error && items && wrong.length > 0 && !drafting && (
            <p className="aig-hint">Chưa duyệt được: {wrong.map((w) => w.label).join(', ')} còn bước trống, bước chưa có điểm hoặc tổng chưa khớp.</p>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-outline" disabled={saving || drafting || !items} onClick={() => save(false)}>
            Lưu nháp
          </button>
          <button type="button" className="btn" disabled={saving || drafting || !items || wrong.length > 0} onClick={() => save(true)}>
            {saving ? 'Đang lưu…' : 'Duyệt barem'}
          </button>
        </footer>
      </div>
    </div>
  );
}
