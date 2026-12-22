// Đề luyện do học sinh tự tạo — hàm thuần: lọc câu dùng được, tìm chủ đề yếu, chọn và xếp câu.

export type PoolQuestion = {
  id: string;
  type: string;
  topicId: string | null;
  difficulty: string | null;
  answer: any;
};

/** Lần làm GẦN NHẤT của học sinh với một câu. */
export type Seen = {
  at: number;
  correct: boolean;
  topicId: string | null;
  topicName: string;
  teacherId: string;
};

export const PRACTICE_TYPES = ['MCQ', 'MULTI_ANSWER', 'TRUE_FALSE', 'SHORT_ANSWER', 'DRAG_DROP'];
export const DIFFICULTIES = ['NHAN_BIET', 'THONG_HIEU', 'VAN_DUNG', 'VAN_DUNG_CAO'];
export const DIFF_LABEL: Record<string, string> = {
  NHAN_BIET: 'Nhận biết',
  THONG_HIEU: 'Thông hiểu',
  VAN_DUNG: 'Vận dụng',
  VAN_DUNG_CAO: 'Vận dụng cao',
};
const MINUTES: Record<string, number> = {
  MCQ: 1.5,
  MULTI_ANSWER: 2,
  TRUE_FALSE: 3,
  SHORT_ANSWER: 3,
  DRAG_DROP: 2,
};

const filled = (v: any) => v !== null && v !== undefined && String(v).trim() !== '';

/** Câu đã có đáp án chưa (câu nhập thiếu đáp án thì học sinh trả lời kiểu gì cũng bị chấm sai). */
export function hasAnswer(q: { type: string; answer: any }): boolean {
  const a = q.answer;
  switch (q.type) {
    case 'MCQ':
      return filled(a) && typeof a !== 'object';
    case 'TRUE_FALSE':
      // Nhập thiếu \True thì mọi ý đều là "Sai" → không phân biệt được với câu thật sự sai cả, nên bỏ qua
      return !!a && typeof a === 'object' && Object.values(a).some((v) => v === true);
    case 'MULTI_ANSWER':
    case 'SHORT_ANSWER':
      return Array.isArray(a) ? a.length > 0 && a.every(filled) : filled(a) && typeof a !== 'object';
    case 'DRAG_DROP':
      return Array.isArray(a) && a.length > 0 && a.every(filled);
    default:
      return false; // tự luận: không tự chấm được
  }
}

export function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Chủ đề và mọi chủ đề con cháu. */
export function withDescendants(
  topics: { id: string; parentId: string | null }[],
  ids: string[],
): Set<string> {
  const kids = new Map<string, string[]>();
  for (const t of topics) {
    if (t.parentId) kids.set(t.parentId, [...(kids.get(t.parentId) || []), t.id]);
  }
  const out = new Set<string>();
  const stack = [...ids];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(kids.get(id) || []));
  }
  return out;
}

export type WeakTopic = { topicId: string; name: string; wrong: number; total: number; rate: number };

/** Tối đa 3 chủ đề yếu, xét theo lần làm gần nhất của từng câu; chỉ lấy trong ngân hàng của một thầy cô. */
export function weakTopics(
  seen: Map<string, Seen>,
  teacherIds: string[],
): { teacherId: string; topics: WeakTopic[] } | null {
  const by = new Map<string, WeakTopic & { teacherId: string }>();
  for (const s of seen.values()) {
    if (!s.topicId || !teacherIds.includes(s.teacherId)) continue;
    const t = by.get(s.topicId) || {
      topicId: s.topicId,
      name: s.topicName,
      wrong: 0,
      total: 0,
      rate: 0,
      teacherId: s.teacherId,
    };
    t.total++;
    if (!s.correct) t.wrong++;
    by.set(s.topicId, t);
  }
  const list = [...by.values()]
    .map((t) => ({ ...t, rate: t.wrong / t.total }))
    .filter((t) => t.wrong > 0 && t.rate >= 0.3)
    .sort((a, b) => b.wrong * b.rate - a.wrong * a.rate);
  if (!list.length) return null;
  const teacherId = list[0].teacherId;
  return {
    teacherId,
    topics: list
      .filter((t) => t.teacherId === teacherId)
      .slice(0, 3)
      .map(({ teacherId: _t, ...t }) => t),
  };
}

/**
 * Chọn n câu: ưu tiên câu chưa làm → câu từng sai → câu làm đúng đã lâu nhất;
 * chia đều giữa các chủ đề; rồi xếp theo dạng câu và từ dễ đến khó.
 */
export function pickQuestions(pool: PoolQuestion[], n: number, seen: Map<string, Seen>): PoolQuestion[] {
  const rank = (q: PoolQuestion) => {
    const s = seen.get(q.id);
    return !s ? 0 : s.correct ? 2 : 1;
  };
  const queues = new Map<string, PoolQuestion[]>();
  for (const q of shuffle(pool)) {
    const k = q.topicId || '';
    queues.set(k, [...(queues.get(k) || []), q]);
  }
  const lists = shuffle([...queues.values()]).map((l) =>
    l.sort((a, b) => rank(a) - rank(b) || (seen.get(a.id)?.at ?? 0) - (seen.get(b.id)?.at ?? 0)),
  );
  const out: PoolQuestion[] = [];
  // Mỗi vòng lấy một câu ở mỗi chủ đề, nhưng chủ đề còn câu "mới" hơn được lấy trước
  while (out.length < n) {
    const best = Math.min(...lists.filter((l) => l.length).map((l) => rank(l[0])));
    if (!Number.isFinite(best)) break;
    for (const l of lists) {
      if (out.length >= n) break;
      if (l.length && rank(l[0]) === best) out.push(l.shift()!);
    }
  }
  const d = (q: PoolQuestion) => {
    const i = DIFFICULTIES.indexOf(q.difficulty || '');
    return i < 0 ? 1 : i;
  };
  return out.sort(
    (a, b) => PRACTICE_TYPES.indexOf(a.type) - PRACTICE_TYPES.indexOf(b.type) || d(a) - d(b),
  );
}

export function practiceMinutes(list: PoolQuestion[]): number {
  return Math.max(10, Math.ceil(list.reduce((s, q) => s + (MINUTES[q.type] || 2), 0)));
}

/** XP của đề tự luyện: 10 XP mỗi điểm, tối đa `cap` XP mỗi ngày. */
export const PRACTICE_XP_PER_DAY = 50;
export function practiceXp(score: number, earlierToday: number[], cap = PRACTICE_XP_PER_DAY): number {
  const xp = (s: number) => Math.max(0, Math.round((s || 0) * 10));
  const used = earlierToday.reduce((a, s) => a + xp(s), 0);
  return Math.min(xp(score), Math.max(0, cap - used));
}

/** 0 giờ hôm nay theo giờ Việt Nam. */
export function startOfDayVN(now = Date.now()): Date {
  const h7 = 7 * 3600000;
  return new Date(Math.floor((now + h7) / 86400000) * 86400000 - h7);
}
