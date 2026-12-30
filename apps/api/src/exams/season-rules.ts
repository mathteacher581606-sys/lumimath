// Thử thách mỗi ngày và vinh danh theo kỳ (hàm thuần).
export const DAILY_COUNT = 5;
const H7 = 7 * 3600000;
const DAY = 86400000;

/** Ngày theo giờ Việt Nam: yyyy-mm-dd. */
export const dayVN = (now = Date.now()) => new Date(now + H7).toISOString().slice(0, 10);

/** Chuỗi ngày liên tiếp. Hôm nay chưa làm thì chuỗi tính đến hôm qua vẫn còn. */
export function streakOf(days: string[], today: string): { now: number; best: number } {
  const n = [...new Set(days)].map((d) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY)).sort((a, b) => a - b);
  const t = Math.round(Date.parse(`${today}T00:00:00Z`) / DAY);
  let best = 0;
  let run = 0;
  for (let i = 0; i < n.length; i++) {
    run = i && n[i] === n[i - 1] + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  const last = n[n.length - 1];
  return { now: n.length && last >= t - 1 ? run : 0, best };
}

/** Khoảng thời gian của một kỳ: "2026-11" (tháng) hoặc "season-2026" (1/7/2026 đến hết 30/6/2027). */
export function honorRange(key: string): [number, number] {
  const s = /^season-(\d{4})$/.exec(key);
  if (s) return [Date.UTC(+s[1], 6, 1) - H7, Date.UTC(+s[1] + 1, 6, 1) - H7];
  const [y, m] = key.split('-').map(Number);
  return [Date.UTC(y, m - 1, 1) - H7, Date.UTC(y, m, 1) - H7];
}

/** Các kỳ có trận đấu: tối đa 6 tháng gần nhất, rồi đến các mùa. Mới nhất đứng trước. */
export function honorOptions(times: number[], now = Date.now()): { key: string; label: string; ended: boolean }[] {
  const months = new Set<string>();
  const seasons = new Set<number>();
  for (const t of times) {
    const d = new Date(t + H7);
    months.add(d.toISOString().slice(0, 7));
    seasons.add(d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);
  }
  const make = (key: string, label: string) => {
    const ended = honorRange(key)[1] <= now;
    return { key, label: ended ? label : `${label} (đang diễn ra)`, ended };
  };
  return [
    ...[...months].sort().reverse().slice(0, 6).map((k) => make(k, `Tháng ${Number(k.slice(5))}/${k.slice(0, 4)}`)),
    ...[...seasons].sort((a, b) => b - a).map((y) => make(`season-${y}`, `Mùa ${y}–${y + 1}`)),
  ];
}

export const IMPROVE_MIN = 4; // cần ít nhất 4 trận CÙNG loại đề trong kỳ mới đủ căn cứ

/**
 * Tiến bộ = điểm trung bình nửa sau trừ nửa đầu của kỳ, chỉ so các trận cùng một loại đề,
 * nên chuyển sang loại dễ hơn không được coi là tiến bộ. Lấy loại em đấu nhiều nhất.
 * list phải xếp theo thời gian.
 */
export function improved(list: { studentId: string; level: number; ratio: number }[]) {
  const mean = (a: number[]) => a.reduce((p, c) => p + c, 0) / a.length;
  const by = new Map<string, Map<number, number[]>>();
  for (const m of list) {
    const lv = by.get(m.studentId) || new Map<number, number[]>();
    lv.set(m.level, [...(lv.get(m.level) || []), m.ratio]);
    by.set(m.studentId, lv);
  }
  return [...by.entries()]
    .map(([studentId, lv]) => {
      const [level, a] = [...lv.entries()].sort((x, y) => y[1].length - x[1].length || y[0] - x[0])[0];
      if (a.length < IMPROVE_MIN) return null;
      const h = a.length >> 1;
      return { studentId, level, matches: a.length, gain: Math.round((mean(a.slice(a.length - h)) - mean(a.slice(0, h))) * 1000) / 10 };
    })
    .filter((x): x is NonNullable<typeof x> => !!x && x.gain >= 2) // dưới 2 điểm phần trăm coi như chưa đổi
    .sort((a, b) => b.gain - a.gain);
}
