'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { plainMath } from '@/lib/plain-math';
import LatexRenderer from '@/components/LatexRenderer';
import RubricEditor from '@/components/RubricEditor';

type Step = { id: string; text: string; points: number; got: number | null; reason: string };
type Unit = {
  key: string;
  label: string;
  maxScore: number;
  score: number;
  transcription: string;
  comment: string;
  steps: Step[];
  flags: string[];
};
export type StepScores = Record<string, number | string>;
type Applied = { total: number; perUnit: Record<string, number>; comment: string };

const r2 = (n: number) => Math.round(n * 100) / 100;
const vn = (n: number) => String(r2(n)).replace('.', ',');
export const stepKey = (unit: string, step: string) => `${unit}#${step}`;

/** Khung "AI chấm tự luận" ở cột phải trang chấm bài: barem → chấm → GV sửa từng bước → dùng điểm. */
export default function AiGradingPanel({
  base,
  submissionId,
  values,
  onValues,
  onApply,
  onToast,
}: {
  base: string; // /courses/:courseId/assignments/:id
  submissionId: string;
  values: StepScores;
  onValues: (v: StepScores) => void;
  onApply: (a: Applied) => void;
  onToast: (msg: string) => void;
}) {
  const [data, setData] = useState<any>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const [editor, setEditor] = useState(false);
  const [busy, setBusy] = useState(false);

  const url = `${base}/submissions/${submissionId}/ai-grade`;

  const loadRubric = useCallback(async () => {
    try {
      const r = await apiFetch(`${base}/rubric`);
      setReady(!!r.ready);
    } catch {
      setReady(false);
    }
  }, [base]);

  const take = useCallback(
    (d: any) => {
      setData(d);
      onValues(d?.status === 'DONE' && d.teacherSteps ? d.teacherSteps : {});
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    loadRubric();
  }, [loadRubric]);

  useEffect(() => {
    let live = true;
    setData(null);
    onValues({});
    apiFetch(url)
      .then((d) => live && take(d))
      .catch(() => live && setData({ status: 'NONE' }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  // Đang chấm → hỏi lại mỗi 3 giây
  useEffect(() => {
    if (data?.status !== 'RUNNING') return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const d = await apiFetch(url);
        if (!live) return;
        if (d.status === 'RUNNING') setData({ ...d });
        else {
          take(d);
          onToast(d.status === 'DONE' ? 'AI đã chấm xong, mời thầy cô duyệt' : 'AI chưa chấm được bài này');
        }
      } catch {
        if (live) setData((p: any) => ({ ...p })); // mất mạng tạm thời → thử lại
      }
    }, 3000);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, url]);

  async function run() {
    setBusy(true);
    try {
      take(await apiFetch(url, { method: 'POST' }));
    } catch (e: any) {
      onToast('❌ ' + e.message);
      loadRubric();
    } finally {
      setBusy(false);
    }
  }

  const units: Unit[] = data?.status === 'DONE' ? data.result?.units || [] : [];
  const notes: string[] = data?.result?.notes || [];
  const auto = Number(data?.result?.autoScore) || 0;

  const { perUnit, total } = useMemo(() => {
    const per: Record<string, number> = {};
    let t = auto;
    for (const u of units) {
      let s = 0;
      for (const st of u.steps) {
        const v = values[stepKey(u.key, st.id)];
        const n = v === undefined || v === '' ? (st.got ?? 0) : Number(v);
        s += Math.max(0, Math.min(st.points, Number.isFinite(n) ? n : 0));
      }
      per[u.key] = r2(s);
      t += s;
    }
    return { perUnit: per, total: r2(t) };
  }, [units, values, auto]);

  const running = data?.status === 'RUNNING';
  const needLook = units.some((u) => u.flags.length) || notes.length > 0;

  function comment(): string {
    return units
      .map((u) => {
        const lost = u.steps
          .filter((s) => {
            const v = values[stepKey(u.key, s.id)];
            const n = v === undefined || v === '' ? s.got : Number(v);
            return n !== null && n < s.points && s.reason;
          })
          .map((s) => `- ${s.reason}`);
        const head = units.length > 1 ? `${u.label} (${vn(perUnit[u.key])}/${vn(u.maxScore)}đ): ` : '';
        return [head + (u.comment || ''), ...lost].filter((x) => x.trim()).join('\n');
      })
      .filter(Boolean)
      .map(plainMath)
      .join('\n');
  }

  return (
    <section className="aig" aria-label="AI chấm tự luận">
      <div className="aig-head">
        <h3>AI chấm tự luận</h3>
        <button type="button" className="aig-link" onClick={() => setEditor(true)}>
          Barem chấm
        </button>
      </div>

      {ready === false && (
        <p className="aig-hint">
          Cần duyệt barem trước khi chấm. Chỉ duyệt một lần, dùng cho cả lớp.
        </p>
      )}

      <button
        type="button"
        className="btn"
        style={{ width: '100%' }}
        disabled={busy || running || ready === null}
        onClick={() => (ready ? run() : setEditor(true))}
      >
        {running
          ? 'AI đang chấm… (có thể mất vài phút)'
          : !ready
            ? 'Soạn barem'
            : units.length
              ? 'Chấm lại bằng AI'
              : 'Chấm bằng AI'}
      </button>
      {running && <p className="aig-hint">Thầy cô có thể chuyển sang bài khác, kết quả vẫn được lưu.</p>}

      {data?.status === 'ERROR' && <p className="aig-error">{data.error}</p>}
      {data?.outdated && !running && (
        <p className="aig-error">Học sinh đã nộp lại bài sau lần chấm này. Hãy chấm lại.</p>
      )}

      {units.length > 0 && (
        <>
          <div className="aig-total">
            <span>AI đề xuất</span>
            <b>{vn(total)} điểm</b>
          </div>
          {auto > 0 && <p className="aig-hint">Gồm {vn(auto)} điểm phần trắc nghiệm chấm tự động.</p>}
          {needLook && (
            <div className="aig-warn">
              <b>Cần thầy cô xem kỹ</b>
              <ul>
                {notes.map((n, i) => (
                  <li key={'n' + i}>{n}</li>
                ))}
                {units.flatMap((u) => u.flags.map((f) => <li key={u.key + f}>{u.label}: {f}</li>))}
              </ul>
            </div>
          )}

          {units.map((u) => (
            <details key={u.key} className="aig-unit" open={units.length <= 2 || u.flags.length > 0}>
              <summary>
                <span>{u.label}</span>
                <b>
                  {vn(perUnit[u.key])}/{vn(u.maxScore)}đ
                </b>
              </summary>
              {u.steps.map((s) => {
                const k = stepKey(u.key, s.id);
                const v = values[k] ?? s.got ?? '';
                const full = Number(v) >= s.points;
                return (
                  <div key={s.id} className={`aig-step${full ? ' full' : ''}`}>
                    <div className="aig-step-text">
                      <LatexRenderer content={s.text} />
                      {s.reason && (
                        <div className="aig-reason">
                          <LatexRenderer content={s.reason} />
                        </div>
                      )}
                    </div>
                    <label className="aig-pts">
                      <input
                        type="number"
                        min={0}
                        max={s.points}
                        step={0.25}
                        value={v}
                        aria-label={`${u.label}, bước ${s.id}: điểm`}
                        onChange={(e) => onValues({ ...values, [k]: e.target.value })}
                      />
                      <span>/{vn(s.points)}</span>
                    </label>
                  </div>
                );
              })}
              {u.transcription && (
                <details className="aig-trans">
                  <summary>AI đọc bài làm là gì?</summary>
                  <LatexRenderer content={u.transcription} />
                </details>
              )}
            </details>
          ))}

          <button
            type="button"
            className="btn btn-outline"
            style={{ width: '100%' }}
            onClick={() => onApply({ total, perUnit, comment: comment() })}
          >
            Dùng điểm và nhận xét này
          </button>
          <p className="aig-hint">
            Điểm chỉ được ghi khi thầy cô bấm Lưu dữ liệu.
            {data.model ? ` Model ${data.model}, ${(data.inputTokens + data.outputTokens).toLocaleString('vi-VN')} token.` : ''}
          </p>
        </>
      )}

      {editor && (
        <RubricEditor
          base={base}
          onClose={() => {
            setEditor(false);
            loadRubric();
          }}
          onToast={onToast}
        />
      )}
    </section>
  );
}
