// Luật kỳ thi thử (hàm thuần, không đụng cơ sở dữ liệu).
export type MockTimes = { openAt: Date; closeAt: Date; resultsAt: Date };
export type MockState = 'upcoming' | 'open' | 'closed' | 'published';

export function mockState(m: MockTimes, now = Date.now()): MockState {
  if (now < +m.openAt) return 'upcoming';
  if (now < +m.closeAt) return 'open';
  return now < +m.resultsAt ? 'closed' : 'published';
}

/** Hạn nộp của một em: đủ số phút làm bài, nhưng không quá giờ đóng kỳ thi. */
export function entryDeadline(startedAt: number, minutes: number, closeAt: Date): Date {
  return new Date(Math.min(startedAt + minutes * 60000, +closeAt));
}

/** Kiểm tra giờ thầy cô nhập. Trả câu báo lỗi, hoặc null nếu hợp lệ. */
export function checkTimes(t: MockTimes, minutes: number): string | null {
  if ([t.openAt, t.closeAt, t.resultsAt].some((d) => !d || isNaN(+d))) return 'Thầy cô nhập đủ giờ mở, giờ đóng và giờ công bố điểm';
  if (!(minutes >= 5 && minutes <= 300)) return 'Thời gian làm bài từ 5 đến 300 phút';
  if (+t.closeAt - +t.openAt < minutes * 60000) return `Giờ đóng phải sau giờ mở ít nhất ${minutes} phút để em vào đúng giờ làm đủ bài`;
  if (+t.closeAt - +t.openAt > 31 * 86400000) return 'Kỳ thi mở tối đa 31 ngày';
  if (+t.resultsAt < +t.closeAt) return 'Giờ công bố điểm không được trước giờ đóng, nếu không em thi sau sẽ biết đáp án';
  return null;
}

/** Phổ điểm quy về thang 10: 10 cột, cột cuối gồm cả điểm 10. */
export function histogram(scores: number[], max: number): number[] {
  const bins = Array(10).fill(0);
  for (const s of scores) bins[Math.min(9, Math.max(0, Math.floor(((s / (max || 10)) * 10) + 1e-9)))]++;
  return bins;
}

export function summary(scores: number[], max: number) {
  if (!scores.length) return null;
  const a = [...scores].sort((x, y) => x - y);
  const mid = a.length >> 1;
  const round = (x: number) => Math.round(x * 100) / 100;
  return {
    count: a.length,
    avg: round(a.reduce((p, c) => p + c, 0) / a.length),
    median: round(a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2),
    max: a[a.length - 1],
    min: a[0],
    half: a.filter((s) => s >= max / 2 - 1e-9).length,
  };
}

/** Xếp hạng: điểm cao trước, bằng điểm thì ai nhanh hơn; cùng điểm cùng giờ thì đồng hạng. */
export function rankRows<T extends { score: number; seconds: number }>(rows: T[]): (T & { rank: number })[] {
  const a = [...rows].sort((x, y) => y.score - x.score || x.seconds - y.seconds);
  let rank = 0;
  return a.map((r, i) => {
    if (!i || a[i - 1].score !== r.score || a[i - 1].seconds !== r.seconds) rank = i + 1;
    return { ...r, rank };
  });
}
