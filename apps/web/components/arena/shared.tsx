export const TYPE_LABEL: Record<string, string> = {
  MCQ: 'Trắc nghiệm',
  TRUE_FALSE: 'Đúng/Sai',
  SHORT_ANSWER: 'Trả lời ngắn',
  MULTI_ANSWER: 'Nhiều đáp án',
  DRAG_DROP: 'Kéo thả',
};

export const num = (n: number | null | undefined) => (n ?? 0).toLocaleString('vi-VN');

/** Điểm cộng/trừ có dấu: +56, −12. */
export const signed = (n: number) => (n < 0 ? `−${num(-n)}` : `+${num(n)}`);

export function clock(seconds: number | null | undefined) {
  const s = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function Rank({ n }: { n: number }) {
  return <span className={`ar-rank${n <= 3 ? ' top' : ''}`}>{n}</span>;
}

/** Bảng xếp hạng của một đề: điểm trước, bằng điểm thì ai nhanh hơn. */
export function ExamBoard({ board }: { board: any }) {
  if (!board?.rows?.length) return <p className="ar-note">Chưa có bạn nào hoàn thành đề này.</p>;
  const rows = board.mine && !board.rows.some((r: any) => r.me) ? [...board.rows, { ...board.mine, gap: true }] : board.rows;
  return (
    <div className="ar-scroll">
      <table className="ar-table">
        <thead>
          <tr>
            <th scope="col">Hạng</th>
            <th scope="col">Học sinh</th>
            <th scope="col" className="opt">Lớp</th>
            <th scope="col" className="n">Điểm</th>
            <th scope="col" className="n">Thời gian</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r: any) => (
            <tr key={r.rank} className={`${r.me ? 'me' : ''}${r.gap ? ' gap' : ''}`}>
              <td><Rank n={r.rank} /></td>
              <td>{r.name}{r.me ? ' (em)' : ''}{r.className && <small>{r.className}</small>}</td>
              <td className="opt">{r.className || '—'}</td>
              <td className="n">{num(r.score)}</td>
              <td className="n">{clock(r.seconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
