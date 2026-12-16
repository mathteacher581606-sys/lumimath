'use client';

// Một câu hỏi trong phòng thi TSA — 5 dạng: chọn 1, chọn nhiều, Đúng/Sai, kéo thả, điền đáp án.
// Component "điều khiển": nhận value + onChange, không tự lưu. Dùng cho cả màn hướng dẫn.
import { useState } from 'react';
import LatexRenderer from '@/components/LatexRenderer';

export type TsaQ = {
  itemId: string;
  type: string;
  content: string;
  options?: { id: string; text: string }[] | null;
};

export const TYPE_NAME: Record<string, string> = {
  MCQ: 'Chọn một đáp án',
  MULTI_ANSWER: 'Chọn nhiều đáp án',
  TRUE_FALSE: 'Đúng / Sai',
  DRAG_DROP: 'Kéo thả',
  SHORT_ANSWER: 'Điền đáp án',
  ESSAY: 'Trả lời',
};

/** Số ô trống trong nội dung (\otraloi / \oktha); tối thiểu 1 cho câu điền đáp án. */
export function blankCount(q: TsaQ): number {
  const n = (String(q.content || '').match(/\\(otraloi|oktha)(?![a-zA-Z@])/g) || []).length;
  return q.type === 'SHORT_ANSWER' || q.type === 'DRAG_DROP' ? Math.max(1, n) : n;
}

/** Trạng thái trả lời: 'empty' | 'partial' | 'full' */
export function answerState(q: TsaQ, v: any): 'empty' | 'partial' | 'full' {
  const opts = Array.isArray(q.options) ? q.options : [];
  switch (q.type) {
    case 'MCQ':
      return v ? 'full' : 'empty';
    case 'MULTI_ANSWER':
      return Array.isArray(v) && v.length ? 'full' : 'empty';
    case 'TRUE_FALSE': {
      const k = opts.filter((o) => v && typeof v[o.id] === 'boolean').length;
      return k === 0 ? 'empty' : k === opts.length ? 'full' : 'partial';
    }
    case 'SHORT_ANSWER':
    case 'DRAG_DROP': {
      const arr = Array.isArray(v) ? v : v ? [v] : [];
      const n = blankCount(q);
      const k = arr.filter((x) => x !== null && x !== undefined && String(x).trim() !== '').length;
      return k === 0 ? 'empty' : k >= n ? 'full' : 'partial';
    }
    default: {
      const t = v && typeof v === 'object' ? v.text : v;
      return String(t || '').trim() ? 'full' : 'empty';
    }
  }
}

/** Giá trị gửi lên máy chủ: trả lời ngắn 1 ô → chuỗi, nhiều ô → mảng. */
export function normalizeForSubmit(q: TsaQ, v: any): any {
  if (q.type === 'SHORT_ANSWER') {
    const arr = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
    return blankCount(q) <= 1 ? String(arr[0] ?? '') : arr.map((x) => String(x ?? ''));
  }
  return v;
}

const KEYS = ['7', '8', '9', '-', '/', ',', '⌫', '4', '5', '6', '1', '2', '3', '0'];

export default function TsaQuestion({
  q,
  value,
  onChange,
  hideContent = false,
}: {
  q: TsaQ;
  value: any;
  onChange: (v: any) => void;
  hideContent?: boolean; // trang làm bài thường đã tự hiện nội dung câu
}) {
  const opts = Array.isArray(q.options) ? q.options : [];
  const [picked, setPicked] = useState<string | null>(null); // thẻ đang chọn (kéo thả bằng bấm)
  const [overSlot, setOverSlot] = useState<number | null>(null);
  const [focusBlank, setFocusBlank] = useState(0);
  const [showPad, setShowPad] = useState(false);

  const n = blankCount(q);
  const arr: any[] = Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value];
  const fills =
    q.type === 'DRAG_DROP'
      ? Array.from({ length: n }, (_, i) => opts.find((o) => String(o.id) === String(arr[i]))?.text || '')
      : q.type === 'SHORT_ANSWER'
        ? Array.from({ length: n }, (_, i) => (arr[i] ? String(arr[i]) : ''))
        : undefined;

  function setBlank(i: number, v: string | null) {
    const next = Array.from({ length: n }, (_, k) => (arr[k] === undefined ? '' : arr[k]));
    next[i] = v ?? '';
    onChange(next);
  }

  // ----- Chọn một đáp án -----
  if (q.type === 'MCQ') {
    return (
      <>
        {!hideContent && (
          <div className="tsa-qtext">
            <LatexRenderer content={q.content} />
          </div>
        )}
        <div className="tsa-opts" role="radiogroup" aria-label="Các phương án">
          {opts.map((o) => (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={value === o.id}
              className="tsa-opt"
              onClick={() => onChange(value === o.id ? null : o.id)}
            >
              <span className="tsa-opt-key is-radio">{o.id}</span>
              <span className="tsa-opt-text">
                <LatexRenderer content={o.text} />
              </span>
            </button>
          ))}
        </div>
      </>
    );
  }

  // ----- Chọn nhiều đáp án -----
  if (q.type === 'MULTI_ANSWER') {
    const chosen: string[] = Array.isArray(value) ? value : [];
    return (
      <>
        {!hideContent && (
          <div className="tsa-qtext">
            <LatexRenderer content={q.content} />
          </div>
        )}
        <p className="tsa-hint">Chọn tất cả các phương án đúng.</p>
        <div className="tsa-opts" role="group" aria-label="Các phương án (chọn nhiều)">
          {opts.map((o) => {
            const on = chosen.includes(o.id);
            return (
              <button
                key={o.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                className="tsa-opt"
                onClick={() => {
                  const next = on ? chosen.filter((x) => x !== o.id) : [...chosen, o.id];
                  onChange(next.sort());
                }}
              >
                <span className="tsa-opt-key is-check">{on ? '✓' : o.id}</span>
                <span className="tsa-opt-text">
                  <LatexRenderer content={o.text} />
                </span>
              </button>
            );
          })}
        </div>
      </>
    );
  }

  // ----- Đúng / Sai -----
  if (q.type === 'TRUE_FALSE') {
    const v = value && typeof value === 'object' ? value : {};
    const set = (id: string, b: boolean) => {
      const next = { ...v };
      if (next[id] === b) delete next[id];
      else next[id] = b;
      onChange(next);
    };
    return (
      <>
        {!hideContent && (
          <div className="tsa-qtext">
            <LatexRenderer content={q.content} />
          </div>
        )}
        <table className="tsa-tf">
          <thead>
            <tr>
              <th scope="col">Ý</th>
              <th scope="col">Phát biểu</th>
              <th scope="col">Đúng</th>
              <th scope="col">Sai</th>
            </tr>
          </thead>
          <tbody>
            {opts.map((o) => (
              <tr key={o.id}>
                <td className="tsa-tf-id">{o.id})</td>
                <td>
                  <LatexRenderer content={o.text} />
                </td>
                {[true, false].map((b) => (
                  <td key={String(b)} className="tsa-tf-cell">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={v[o.id] === b}
                      aria-label={`Ý ${o.id}: ${b ? 'Đúng' : 'Sai'}`}
                      className="tsa-tf-pick"
                      onClick={() => set(o.id, b)}
                    >
                      {b ? 'Đ' : 'S'}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </>
    );
  }

  // ----- Kéo thả -----
  if (q.type === 'DRAG_DROP') {
    const used = new Set(arr.map(String));
    const place = (i: number, tokenId: string | null) => {
      setBlank(i, tokenId);
      setPicked(null);
    };
    return (
      <>
        <div className="tsa-bank">
          <div className="tsa-bank-title">Phương án kéo thả</div>
          <div className="tsa-chips">
            {opts.map((o) => (
              <button
                key={o.id}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', o.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => setPicked(picked === o.id ? null : o.id)}
                aria-pressed={picked === o.id}
                className={`tsa-chip${used.has(String(o.id)) ? ' is-used' : ''}`}
                title="Kéo vào ô trống, hoặc bấm chọn rồi bấm vào ô"
              >
                <LatexRenderer content={o.text} />
              </button>
            ))}
          </div>
        </div>
        {!hideContent && (
          <div className="tsa-qtext">
            <LatexRenderer content={q.content} fills={fills} />
          </div>
        )}
        <div className="tsa-fills">
          {Array.from({ length: n }, (_, i) => {
            const tok = opts.find((o) => String(o.id) === String(arr[i]));
            return (
              <div key={i} className="tsa-fill">
                <span>({i + 1})</span>
                <button
                  type="button"
                  className={`tsa-slot${tok ? ' is-filled' : ''}${overSlot === i ? ' is-over' : ''}`}
                  aria-label={tok ? `Ô ${i + 1}: đã điền, bấm để xoá` : `Ô ${i + 1}: trống`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOverSlot(i);
                  }}
                  onDragLeave={() => setOverSlot(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setOverSlot(null);
                    const id = e.dataTransfer.getData('text/plain');
                    if (id) place(i, id);
                  }}
                  onClick={() => {
                    if (picked) place(i, picked);
                    else if (tok) place(i, null);
                  }}
                >
                  {tok ? (
                    <>
                      <LatexRenderer content={tok.text} />
                      <span className="tsa-slot-x" aria-hidden="true">
                        ✕
                      </span>
                    </>
                  ) : (
                    <span className="tsa-slot-x">{picked ? 'Đặt vào đây' : 'Kéo thẻ vào'}</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
        <p className="tsa-hint">
          Kéo thẻ vào ô, hoặc bấm vào thẻ rồi bấm vào ô (dùng được bàn phím: Tab + Enter). Bấm vào ô đã điền để xoá.
        </p>
      </>
    );
  }

  // ----- Điền đáp án -----
  if (q.type === 'SHORT_ANSWER') {
    const press = (k: string) => {
      const cur = String(arr[focusBlank] ?? '');
      setBlank(focusBlank, k === '⌫' ? cur.slice(0, -1) : cur + k);
    };
    return (
      <>
        {!hideContent && (
          <div className="tsa-qtext">
            <LatexRenderer content={q.content} fills={fills} />
          </div>
        )}
        <div className="tsa-fills">
          {Array.from({ length: n }, (_, i) => (
            <label key={i} className="tsa-fill">
              <span>{n > 1 || /\\(otraloi|oktha)/.test(q.content) ? `(${i + 1})` : 'Đáp án'}</span>
              <input
                value={String(arr[i] ?? '')}
                onFocus={() => setFocusBlank(i)}
                onChange={(e) => setBlank(i, e.target.value)}
                inputMode="text"
                autoComplete="off"
                spellCheck={false}
                aria-label={`Đáp án ô ${i + 1}`}
                maxLength={60}
              />
            </label>
          ))}
          <button type="button" className="tsa-btn" onClick={() => setShowPad((s) => !s)} aria-expanded={showPad}>
            {showPad ? 'Ẩn bàn phím số' : 'Bàn phím số'}
          </button>
        </div>
        {showPad && (
          <div className="tsa-keypad" aria-label={`Bàn phím số — đang nhập ô ${focusBlank + 1}`}>
            {KEYS.map((k) => (
              <button key={k} type="button" onClick={() => press(k)} aria-label={k === '⌫' ? 'Xoá 1 ký tự' : k}>
                {k}
              </button>
            ))}
          </div>
        )}
        <p className="tsa-hint">Số thập phân dùng dấu phẩy (ví dụ 0,5); phân số viết dạng a/b.</p>
      </>
    );
  }

  // ----- Dạng khác (tự luận ngắn) -----
  const text = value && typeof value === 'object' ? value.text || '' : String(value || '');
  return (
    <>
      <div className="tsa-qtext">
        <LatexRenderer content={q.content} />
      </div>
      <textarea
        className="tsa-textarea"
        value={text}
        onChange={(e) => onChange({ text: e.target.value, images: [] })}
        aria-label="Câu trả lời"
      />
    </>
  );
}
