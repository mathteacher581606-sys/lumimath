// Góc ôn tập (hàm thuần): lịch ôn câu sai, tuần học, việc trong tuần.
const H7 = 7 * 3600000;
const DAY = 86400000;

/** Sai thì ôn lại sau 1 ngày; mỗi lần đúng đúng lịch thì giãn ra 3, 7, 21 ngày; đúng lần thứ tư là đã nhớ. */
export const STEPS = [1, 3, 7, 21];

export const WRONG_REASONS: Record<string, string> = {
  CARELESS: 'Tính nhầm',
  METHOD: 'Chưa hiểu cách làm',
  READING: 'Đọc sót đề',
  FORMULA: 'Quên công thức',
  TIME: 'Hết giờ, đoán',
};

/** Số thứ tự ngày theo giờ Việt Nam. */
export const dayNo = (ms: number) => Math.floor((ms + H7) / DAY);
export const dayKey = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
/** Thứ Hai của tuần chứa ngày n (1/1/1970 là thứ Năm). */
export const mondayOf = (n: number) => n - ((n + 3) % 7);

export type Event = { at: number; correct: boolean; blank: boolean };
export type Track = {
  stage: number; // số lần đã ôn đúng theo lịch, 0..4
  due: number; // ngày (dayNo) cần ôn lại
  done: boolean;
  wrong: number;
};

/**
 * Đọc lại các lần làm một câu theo thời gian. null = chưa từng sai.
 * reviews: thời điểm các lần làm lại khi câu đang nằm trong sổ.
 * Đúng trước hạn không được tính (vừa xem đáp án xong thì chưa chắc đã nhớ).
 */
export function replay(events: Event[]): { track: Track | null; reviews: number[] } {
  let t: Track | null = null;
  const reviews: number[] = [];
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    const d = dayNo(e.at);
    if (t && e.blank) continue; // bỏ trống khi ôn: chưa biết nhớ hay quên
    if (t && !t.done) reviews.push(e.at);
    if (!e.correct) {
      t = { stage: 0, due: d + STEPS[0], done: false, wrong: (t?.wrong || 0) + 1 };
    } else if (t && !t.done && d >= t.due) {
      const stage: number = t.stage + 1;
      t = { ...t, stage, done: stage >= STEPS.length, due: stage < STEPS.length ? d + STEPS[stage] : t.due };
    }
  }
  return { track: t, reviews };
}

export type PlanItem =
  | { kind: 'REVIEW'; target: number }
  | { kind: 'TOPIC'; topicId: string; name: string; ids: string[]; target: number }
  | { kind: 'EXAM'; target: number };

/** Việc của tuần theo sức học đã chọn. review: số câu sai đến hạn trong tuần; topics: chủ đề yếu, available: số câu luyện được. */
export function buildPlan(
  pace: number,
  review: number,
  topics: { topicId: string; name: string; ids: string[]; available: number }[],
  hasExams: boolean,
): PlanItem[] {
  const out: PlanItem[] = [];
  if (review > 0) out.push({ kind: 'REVIEW', target: Math.min(review, pace * 10) });
  for (const t of topics.filter((x) => x.available >= 3).slice(0, pace)) {
    out.push({ kind: 'TOPIC', topicId: t.topicId, name: t.name, ids: t.ids, target: Math.min(10, t.available) });
  }
  if (hasExams) out.push({ kind: 'EXAM', target: pace });
  return out;
}

export const ESTIMATE_PAPERS = 5;
/** Mức hiện tại trên thang 10: trung bình 5 đề gần nhất, cần từ 3 đề. ratios xếp theo thời gian. */
export function estimate(ratios: number[]): number | null {
  const a = ratios.slice(-ESTIMATE_PAPERS);
  if (a.length < 3) return null;
  return Math.round((a.reduce((p, c) => p + c, 0) / a.length) * 100) / 10;
}
