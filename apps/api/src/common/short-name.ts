/** Tên hiển thị trên bảng xếp hạng: giữ họ và tên, rút gọn tên đệm ("Nguyễn V. An"). */
export function shortName(fullName: string): string {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 2) return parts.join(' ') || 'Học sinh';
  const mid = parts.slice(1, -1).map((w) => w[0].toUpperCase() + '.').join(' ');
  return `${parts[0]} ${mid} ${parts[parts.length - 1]}`;
}
