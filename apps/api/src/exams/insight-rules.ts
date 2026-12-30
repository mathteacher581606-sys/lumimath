// Phân tích bài làm của lớp (hàm thuần): câu nghi sai đáp án, chủ đề yếu, học sinh cần để ý.

/** Một câu trả lời trong lần làm đầu tiên của một đề. */
export type Resp = {
  studentId: string;
  examId: string;
  questionId: string;
  topicId: string | null;
  type: string;
  max: number;
  fraction: number; // 0..1
  answer: any;
  key: any; // đáp án hiện tại
  ability: number; // tỉ lệ điểm ở các câu KHÁC trong cùng bài
};

export const STRONG = 0.7; // em được coi là làm tốt khi đạt từ 70% ở các câu còn lại
export const MIN_STRONG = 4;
export const SHARE = 0.6;

export const isBlank = (v: any) => v === null || v === undefined || v === '' || (typeof v === 'object' && !Object.keys(v).length);

/** Đưa câu trả lời về dạng so sánh được: "0,50" và ".5" là một. */
export function answerText(v: any): string {
  if (Array.isArray(v)) return v.map(answerText).join('; ');
  const s = String(v ?? '').trim();
  const n = s.replace(',', '.').replace('−', '-');
  return /^-?\d*\.?\d+$/.test(n) ? String(Number(n)).replace('.', ',') : s;
}

export type Suspect = { questionId: string; strong: number; same: number; answer: string };

/** Câu mà phần lớn em làm tốt lại chọn CÙNG một phương án khác đáp án → nhiều khả năng đáp án sai. */
export function suspects(list: Resp[]): Suspect[] {
  const by = new Map<string, Resp[]>();
  for (const r of list) if (r.ability >= STRONG) by.set(r.questionId, [...(by.get(r.questionId) || []), r]);
  const out: Suspect[] = [];
  for (const [questionId, rows] of by) {
    if (rows.length < MIN_STRONG) continue;
    let best: Suspect | null = null;
    const note = (answer: string, same: number) => {
      if (same / rows.length >= SHARE && (!best || same > best.same)) best = { questionId, strong: rows.length, same, answer };
    };
    if (rows[0].type === 'TRUE_FALSE') {
      for (const k of Object.keys(rows[0].key || {})) {
        const n = rows.filter((r) => typeof r.answer?.[k] === 'boolean' && r.answer[k] !== r.key[k]).length;
        note(`ý ${k.toLowerCase()}) ${rows[0].key[k] ? 'Sai' : 'Đúng'}`, n);
      }
    } else {
      const c = new Map<string, number>();
      for (const r of rows) {
        if (r.fraction >= 1 || isBlank(r.answer)) continue;
        const t = answerText(r.answer);
        c.set(t, (c.get(t) || 0) + 1);
      }
      for (const [t, n] of c) note(t, n);
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.same / b.strong - a.same / a.strong || b.same - a.same);
}

const pct = (x: number) => Math.round(x * 100);

/** Chủ đề theo tỉ lệ điểm mất. weak: em làm từ 3 câu trở lên và đạt dưới một nửa. */
export function topicStats(list: Resp[], min = 5) {
  const by = new Map<string, Resp[]>();
  for (const r of list) if (r.topicId) by.set(r.topicId, [...(by.get(r.topicId) || []), r]);
  const rows = [...by.entries()].map(([topicId, a]) => {
    const st = new Map<string, number[]>();
    for (const r of a) st.set(r.studentId, [...(st.get(r.studentId) || []), r.fraction]);
    const weak = [...st.entries()]
      .map(([studentId, f]) => ({ studentId, count: f.length, right: pct(f.reduce((p, c) => p + c, 0) / f.length) }))
      .filter((s) => s.count >= 3 && s.right < 50)
      .sort((x, y) => x.right - y.right);
    return {
      topicId,
      answers: a.length,
      students: st.size,
      lost: pct(1 - a.reduce((p, r) => p + r.fraction, 0) / a.length),
      weak,
    };
  });
  return {
    rows: rows.filter((r) => r.answers >= min).sort((a, b) => b.lost - a.lost || b.answers - a.answers),
    few: rows.filter((r) => r.answers < min).length, // chủ đề còn ít bài làm, chưa đủ căn cứ
  };
}

/** Câu cả lớp mất điểm nhiều nhất. */
export function worstQuestions(list: Resp[], min = 3, take = 12) {
  const by = new Map<string, Resp[]>();
  for (const r of list) by.set(r.questionId, [...(by.get(r.questionId) || []), r]);
  return [...by.entries()]
    .filter(([, a]) => a.length >= min)
    .map(([questionId, a]) => {
      const c = new Map<string, number>();
      if (a[0].type !== 'TRUE_FALSE') {
        for (const r of a) {
          if (r.fraction >= 1 || isBlank(r.answer)) continue;
          const t = answerText(r.answer);
          c.set(t, (c.get(t) || 0) + 1);
        }
      }
      const top = [...c.entries()].sort((x, y) => y[1] - x[1])[0];
      return {
        questionId,
        answers: a.length,
        lost: pct(1 - a.reduce((p, r) => p + r.fraction, 0) / a.length),
        topWrong: top && top[1] > 1 ? { answer: top[0], count: top[1] } : null,
      };
    })
    .filter((q) => q.lost >= 40)
    .sort((a, b) => b.lost - a.lost || b.answers - a.answers)
    .slice(0, take);
}

/**
 * Em đang tụt: 3 bài gần nhất thấp hơn 3 bài trước đó từ 15 điểm phần trăm trở lên.
 * Mỗi bài so với trung bình của đề (đề có từ 3 em làm), để đề khó không bị coi là tụt.
 * papers phải xếp theo thời gian.
 */
export function falling(papers: { studentId: string; examId: string; ratio: number }[], drop = 0.15) {
  const mean = (a: number[]) => a.reduce((p, c) => p + c, 0) / a.length;
  const ex = new Map<string, number[]>();
  for (const p of papers) ex.set(p.examId, [...(ex.get(p.examId) || []), p.ratio]);
  const by = new Map<string, number[]>();
  for (const p of papers) {
    const e = ex.get(p.examId)!;
    if (e.length >= 3) by.set(p.studentId, [...(by.get(p.studentId) || []), p.ratio - mean(e)]);
  }
  return [...by.entries()]
    .filter(([, a]) => a.length >= 6)
    .map(([studentId, a]) => ({ studentId, drop: mean(a.slice(-6, -3)) - mean(a.slice(-3)) }))
    .filter((x) => x.drop >= drop - 1e-9)
    .map((x) => ({ ...x, drop: pct(x.drop) }))
    .sort((a, b) => b.drop - a.drop);
}
