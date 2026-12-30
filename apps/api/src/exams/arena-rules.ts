// Đấu trường ôn thi tốt nghiệp THPT — luật chơi. Toàn hàm thuần, không đụng CSDL.
import { DIFFICULTIES, shuffle, startOfDayVN, type PoolQuestion, type Seen } from './practice-pick';

type Slot = { type: 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER'; part: number; score: number; mix: Record<string, number> };
export type ArenaLevel = {
  level: number;
  name: string;
  desc: string;
  minutes: number[]; // các mốc thời gian được chọn
  base: number; // điểm tích lũy khi đạt điểm tuyệt đối, chưa tính thưởng thời gian
  slots: Slot[];
};

// Số câu theo mức độ: [nhận biết, thông hiểu, vận dụng, vận dụng cao]
const mix = (...n: number[]) => Object.fromEntries(DIFFICULTIES.map((d, i) => [d, n[i] || 0]));
const MCQ = (...n: number[]): Slot => ({ type: 'MCQ', part: 1, score: 0.25, mix: mix(...n) });
const TF = (...n: number[]): Slot => ({ type: 'TRUE_FALSE', part: 2, score: 1, mix: mix(...n) });
const SA = (...n: number[]): Slot => ({ type: 'SHORT_ANSWER', part: 3, score: 0.5, mix: mix(...n) });

export const LEVELS: ArenaLevel[] = [
  {
    level: 1,
    name: 'Tốc chiến 7 điểm',
    desc: '12 câu trắc nghiệm và 4 câu đúng/sai. Rèn kỹ năng và tốc độ.',
    minutes: [25, 30, 35, 40, 45, 50],
    base: 100,
    slots: [MCQ(8, 4), TF(1, 3)],
  },
  {
    level: 2,
    name: 'Bứt phá 8 điểm',
    desc: 'Thêm 6 câu trả lời ngắn cơ bản.',
    minutes: [60, 70, 80, 90],
    base: 170,
    slots: [MCQ(7, 5), TF(1, 2, 1), SA(1, 4, 1)],
  },
  {
    level: 3,
    name: 'Chuẩn cấu trúc',
    desc: 'Đúng cấu trúc và thời gian của đề thi tốt nghiệp THPT.',
    minutes: [90],
    base: 300,
    slots: [MCQ(7, 4, 1), TF(0, 2, 2), SA(0, 1, 3, 2)],
  },
  {
    level: 4,
    name: 'Nâng cao',
    desc: 'Cùng cấu trúc, câu vận dụng và vận dụng cao nhiều hơn.',
    minutes: [90],
    base: 450,
    slots: [MCQ(2, 4, 5, 1), TF(0, 0, 2, 2), SA(0, 0, 2, 4)],
  },
];
export const levelOf = (n: any) => LEVELS.find((l) => l.level === Number(n)) || null;
/** Đề thầy cô gắn vào Đấu trường: examKind = ARENA_1 … ARENA_4. */
export const arenaKindLevel = (kind?: string | null) => Number(/^ARENA_([1-4])$/.exec(kind || '')?.[1]) || 0;

export const GRACE_SECONDS = 60; // bù mạng chậm khi nộp
export const PASS = 0.75; // dưới 75% tổng điểm của bài thì bị trừ điểm tích lũy
export const MAX_LOSS = 0.3; // trừ nhiều nhất 30% điểm gốc của loại đề (khi được 0 điểm)

const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** Tốc độ 0..1: 60% do mốc thời gian đã chọn, 40% do nộp sớm hơn mốc. Làm nhanh bất thường thì không thưởng. */
export function speedOf(lv: ArenaLevel, minutes: number, seconds: number): number {
  const fast = lv.minutes[0];
  const slow = lv.minutes[lv.minutes.length - 1];
  const used = seconds / 60;
  if (used < fast * 0.3) return 0;
  const early = clamp((minutes - used) / (minutes * 0.5));
  return slow > fast ? 0.6 * clamp((slow - minutes) / (slow - fast)) + 0.4 * early : early;
}

/**
 * Điểm tích lũy = gốc × q² × (1 + thưởng thời gian), q = điểm / điểm tối đa.
 * Dưới 75% tổng điểm: bị trừ, càng thấp trừ càng nhiều, không xét thời gian.
 * Từ 75%: thưởng thời gian tối đa 20% (đủ 20% từ 80% điểm).
 * Nhờ vậy ai hơn 1 điểm (thang 10) luôn được nhiều điểm tích lũy hơn, dù làm chậm nhất.
 */
export function arenaExp(lv: ArenaLevel, score: number, max: number, minutes: number, seconds: number) {
  const q = max > 0 ? clamp(score / max) : 0;
  if (q < PASS - 1e-9) {
    const loss = Math.max(1, Math.round((lv.base * MAX_LOSS * (PASS - q)) / PASS));
    return { exp: -loss, base: -loss, time: 0 };
  }
  const bonus = 0.2 * speedOf(lv, minutes, seconds) * clamp((q - 0.5) / 0.3);
  const base = Math.round(lv.base * q * q);
  const exp = Math.round(lv.base * q * q * (1 + bonus));
  return { exp, base, time: exp - base };
}

export type ArenaQuestion = PoolQuestion & { grade: number | null };

/** Số câu còn thiếu theo dạng để bốc được đề loại này (rỗng = đủ). */
export function missingFor(lv: ArenaLevel, pool: { type: string }[]): { type: string; need: number; have: number }[] {
  return lv.slots
    .map((s) => ({
      type: s.type,
      need: Object.values(s.mix).reduce((a, b) => a + b, 0),
      have: pool.filter((q) => q.type === s.type).length,
    }))
    .filter((x) => x.have < x.need);
}

/**
 * Bốc đề ngẫu nhiên đúng cấu trúc. Mỗi ô ưu tiên: đúng mức độ → câu chưa làm → đúng khối
 * (khoảng 3/4 lớp 12) → chủ đề chưa có trong đề. Hết câu đúng mức thì lấy mức gần nhất.
 */
export function pickArena(lv: ArenaLevel, pool: ArenaQuestion[], seen: Map<string, Seen>) {
  const used = new Set<string>();
  const topics = new Map<string, number>();
  const harder = lv.level >= 3;
  const diff = (q: ArenaQuestion) => {
    const i = DIFFICULTIES.indexOf(q.difficulty || '');
    return i < 0 ? 1 : i;
  };
  const out: { id: string; part: number; score: number }[] = [];
  for (const slot of lv.slots) {
    const cands = shuffle(pool.filter((q) => q.type === slot.type));
    const got: ArenaQuestion[] = [];
    DIFFICULTIES.forEach((d, want) => {
      for (let i = 0; i < slot.mix[d]; i++) {
        const want12 = Math.random() < 0.75;
        const cost = (q: ArenaQuestion) => {
          const gap = diff(q) - want;
          const s = seen.get(q.id);
          return (
            (Math.abs(gap) + (gap !== 0 && gap > 0 !== harder ? 0.5 : 0)) * 1000 +
            (!s ? 0 : s.correct ? 200 : 100) +
            ((q.grade ?? 12) === 12 === want12 ? 0 : 30) +
            Math.min(9, topics.get(q.topicId || '') || 0) * 10
          );
        };
        let best: ArenaQuestion | null = null;
        let low = Infinity;
        for (const q of cands) {
          if (used.has(q.id)) continue;
          const c = cost(q);
          if (c < low) {
            low = c;
            best = q;
          }
        }
        if (!best) return;
        used.add(best.id);
        topics.set(best.topicId || '', (topics.get(best.topicId || '') || 0) + 1);
        got.push(best);
      }
    });
    got.sort((a, b) => diff(a) - diff(b));
    out.push(...got.map((q) => ({ id: q.id, part: slot.part, score: slot.score })));
  }
  return out;
}

export type Outcome = { topicId: string | null; topic: string; difficulty: string | null; fraction: number; max: number };

/** Lời khuyên sau trận: chủ đề cần ôn, nên lên hay xuống loại đề. */
export function advise(level: number, list: Outcome[]) {
  const max = list.reduce((s, r) => s + r.max, 0);
  const q = max ? list.reduce((s, r) => s + r.max * r.fraction, 0) / max : 0;
  const easy = list.filter((r) => ['NHAN_BIET', 'THONG_HIEU'].includes(r.difficulty || ''));
  const easyLost = easy.filter((r) => r.fraction < 0.5).length;
  const by = new Map<string, { topicId: string; name: string; lost: number; wrong: number; total: number }>();
  for (const r of list) {
    if (!r.topicId) continue;
    const t = by.get(r.topicId) || { topicId: r.topicId, name: r.topic, lost: 0, wrong: 0, total: 0 };
    t.total++;
    t.lost += r.max * (1 - r.fraction);
    if (r.fraction < 1) t.wrong++;
    by.set(r.topicId, t);
  }
  const weak = [...by.values()]
    .filter((t) => t.lost > 0)
    .sort((a, b) => b.lost - a.lost)
    .slice(0, 4)
    .map((t) => ({ ...t, lost: Math.round(t.lost * 100) / 100 }));
  const manyEasy = easy.length >= 5 && easyLost / easy.length >= 0.4;
  let suggest: number | null = null;
  let message = '';
  if (level > 1 && (manyEasy || q < 0.4)) {
    suggest = level - 1;
    message = manyEasy
      ? `Em sai ${easyLost}/${easy.length} câu nhận biết và thông hiểu. Luyện chắc loại ${level - 1} trước rồi quay lại nhé.`
      : `Đề loại ${level} đang hơi sức. Em thử loại ${level - 1} để lấy lại nhịp nhé.`;
  } else if (manyEasy) {
    message = `Em sai ${easyLost}/${easy.length} câu nhận biết và thông hiểu. Ôn lại lý thuyết các chủ đề dưới đây trước nhé.`;
  } else if (q >= 0.85 && level < 4) {
    suggest = level + 1;
    message = `Em đã vững loại ${level}. Thử loại ${level + 1} để tích điểm nhanh hơn nhé.`;
  } else if (q < PASS) {
    message = 'Điểm còn thấp ở vài chủ đề. Ôn các chủ đề dưới đây rồi đấu lại nhé.';
  } else if (weak.length) {
    message = 'Bài làm khá tốt. Ôn thêm các chủ đề mất nhiều điểm nhất để tiến tiếp.';
  }
  return { message, suggest, weak, easyWrong: easyLost, easyTotal: easy.length };
}

/** Mốc bắt đầu kỳ xếp hạng, theo giờ Việt Nam. Mùa ôn thi: từ 1/7 đến hết tháng 6 năm sau. */
export function periodStart(period: string, now = Date.now()): Date {
  const h7 = 7 * 3600000;
  const vn = new Date(now + h7);
  const y = vn.getUTCFullYear();
  const m = vn.getUTCMonth();
  if (period === 'month') return new Date(Date.UTC(y, m, 1) - h7);
  if (period === 'season') return new Date(Date.UTC(m >= 6 ? y : y - 1, 6, 1) - h7);
  return new Date(+startOfDayVN(now) - ((vn.getUTCDay() + 6) % 7) * 86400000);
}
