import { num } from '@/components/arena/shared';

/** Tóm tắt ngắn: "Rời trang 3 lần, đổi máy 1 lần". */
export function watchText(w: any): string {
  if (!w) return '';
  const parts = [w.leaves ? `rời trang ${w.leaves} lần` : '', w.devices ? `đổi máy ${w.devices} lần` : ''].filter(Boolean);
  const t = parts.join(', ');
  return (w.forced ? `Tự nộp vì rời trang quá số lần${w.devices ? `, đổi máy ${w.devices} lần` : ''}` : t && t[0].toUpperCase() + t.slice(1)) || '';
}

/** Nhật ký rời trang của một bài, cho thầy cô tự đánh giá. */
export default function WatchLog({ w }: { w: any }) {
  if (!w || !w.log.length) return <p className="ar-note">Không rời trang lần nào.</p>;
  return (
    <details className="ar-rule">
      <summary>{watchText(w)}</summary>
      <ul>
        {w.log.map((x: any, i: number) => (
          <li key={i}>
            {new Date(x.at).toLocaleTimeString('vi-VN')}: {x.type === 'device' ? 'mở bài ở máy khác' : `${(x.reason || 'rời trang').replace(/^Em đã /, '')}${x.seconds != null ? `, quay lại sau ${num(x.seconds)} giây` : ''}`}
          </li>
        ))}
      </ul>
      <p className="ar-note" style={{ marginTop: 8 }}>Rời trang có thể do cuộc gọi, thông báo hoặc mất mạng, nên đây chỉ là gợi ý để thầy cô hỏi lại.</p>
    </details>
  );
}
