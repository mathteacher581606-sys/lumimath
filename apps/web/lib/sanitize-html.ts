// Lọc HTML nhận xét của giáo viên trước khi hiện: chỉ giữ thẻ trình bày, bỏ mọi thuộc tính và mã chạy.
const KEEP = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'BR', 'DIV', 'P', 'SPAN', 'UL', 'OL', 'LI', 'SUB', 'SUP']);
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT', 'FORM']);

export function sanitizeHtml(html: string | null | undefined): string {
  if (!html || typeof window === 'undefined') return '';
  const doc = new DOMParser().parseFromString(String(html), 'text/html'); // không chạy mã, không tải ảnh
  const out = document.implementation.createHTMLDocument('');
  const copy = (from: Node, to: Node) => {
    from.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) to.appendChild(out.createTextNode(n.textContent || ''));
      else if (n.nodeType === Node.ELEMENT_NODE) {
        const tag = (n as Element).tagName.toUpperCase();
        if (DROP.has(tag)) return;
        if (KEEP.has(tag)) copy(n, to.appendChild(out.createElement(tag)));
        else copy(n, to); // thẻ lạ: giữ chữ, bỏ thẻ
      }
    });
  };
  copy(doc.body, out.body);
  return out.body.innerHTML;
}
