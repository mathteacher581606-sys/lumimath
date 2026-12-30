import { num } from '@/components/arena/shared';

export const STATE_LABEL: Record<string, string> = {
  upcoming: 'Sắp mở',
  open: 'Đang mở',
  closed: 'Đã đóng, chờ công bố điểm',
  published: 'Đã công bố điểm',
};

/** 19:30, thứ Tư 30/12 */
export const when = (d: string | Date) => {
  const x = new Date(d);
  return `${x.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}, ${x.toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit' })}`;
};

/** Khoảng thời gian còn lại: 2 ngày 3 giờ / 1:05:09 / 04:59 */
export function countdown(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  if (s >= 86400) return `${Math.floor(s / 86400)} ngày ${Math.floor((s % 86400) / 3600)} giờ`;
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

/** Bốn con số chính của một kỳ thi. */
export function Stats({ s, max }: { s: any; max: number }) {
  const cells = [
    ['Số bài', num(s.count)],
    ['Trung bình', num(s.avg)],
    ['Trung vị', num(s.median)],
    ['Cao nhất', num(s.max)],
    ['Thấp nhất', num(s.min)],
    [`Từ ${num(max / 2)} điểm`, `${Math.round((s.half / s.count) * 100)}%`],
  ];
  return (
    <dl className="mk-stats">
      {cells.map(([k, v]) => (
        <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}

/** Phổ điểm quy về thang 10. mine: cột có điểm của em. */
export function Histogram({ bins, mine }: { bins: number[]; mine?: number | null }) {
  const top = Math.max(1, ...bins);
  return (
    <figure className="mk-hist">
      <div className="mk-bars">
        {bins.map((n, i) => (
          <div key={i} className={`mk-bar${mine === i ? ' mine' : ''}`}>
            <span>{n || ''}</span>
            <i style={{ height: `${Math.max(n ? 4 : 1, Math.round((n / top) * 120))}px` }} />
            <small>{i}–{i + 1}</small>
          </div>
        ))}
      </div>
      <figcaption className="ar-note">Số bài theo khoảng điểm, quy về thang 10{mine != null ? '. Cột đậm là khoảng điểm của em' : ''}.</figcaption>
    </figure>
  );
}
export const binOf = (score: number, max: number) => Math.min(9, Math.max(0, Math.floor((score / (max || 10)) * 10 + 1e-9)));
