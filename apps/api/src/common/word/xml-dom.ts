// Bộ đọc XML tối giản (đủ cho document.xml, rels, OMML) — không cần @xmldom/xmldom.
// Giữ nguyên tiền tố tên (w:p, m:f…) như nodeName; chỉ hỗ trợ phần Word thực sự dùng.

const NO_ATTRS: Record<string, string> = Object.freeze({}) as Record<string, string>;

export class XNode {
  nodeType: 1 | 3 = 1;
  nodeName: string;
  nodeValue = '';
  attrs: Record<string, string> = NO_ATTRS;
  childNodes: XNode[] = [];
  parent: XNode | null = null;

  constructor(name: string) {
    this.nodeName = name;
  }

  getAttribute(n: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, n) ? this.attrs[n] : null;
  }

  get textContent(): string {
    if (this.nodeType === 3) return this.nodeValue;
    let s = '';
    for (const c of this.childNodes) s += c.textContent;
    return s;
  }

  /** Mọi phần tử con cháu theo thứ tự tài liệu. */
  getElementsByTagName(name: string): XNode[] {
    const out: XNode[] = [];
    const walk = (n: XNode) => {
      for (const c of n.childNodes) {
        if (c.nodeType !== 1) continue;
        if (name === '*' || c.nodeName === name) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  /** Phần tử con trực tiếp theo tên. */
  kids(name: string): XNode[] {
    return this.childNodes.filter((c) => c.nodeType === 1 && c.nodeName === name);
  }

  kid(name: string): XNode | null {
    for (const c of this.childNodes) if (c.nodeType === 1 && c.nodeName === name) return c;
    return null;
  }

  get elements(): XNode[] {
    return this.childNodes.filter((c) => c.nodeType === 1);
  }
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return String.fromCodePoint(cp);
      } catch {
        return '';
      }
    }
    return ENT[e] !== undefined ? ENT[e] : m;
  });
}

/** Phân tích XML → cây XNode (nút gốc ảo, documentElement = phần tử đầu tiên). */
export function parseXml(xml: string): XNode & { documentElement: XNode } {
  const root = new XNode('#document') as XNode & { documentElement: XNode };
  let cur: XNode = root;
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) {
      pushText(cur, xml.slice(i));
      break;
    }
    if (lt > i) pushText(cur, xml.slice(i, lt));
    if (xml.startsWith('<!--', lt)) {
      const e = xml.indexOf('-->', lt + 4);
      i = e < 0 ? n : e + 3;
    } else if (xml.startsWith('<![CDATA[', lt)) {
      const e = xml.indexOf(']]>', lt + 9);
      const t = xml.slice(lt + 9, e < 0 ? n : e);
      const tn = new XNode('#text');
      tn.nodeType = 3;
      tn.nodeValue = t;
      tn.parent = cur;
      cur.childNodes.push(tn);
      i = e < 0 ? n : e + 3;
    } else if (xml.startsWith('<?', lt)) {
      const e = xml.indexOf('?>', lt + 2);
      i = e < 0 ? n : e + 2;
    } else if (xml.startsWith('<!', lt)) {
      // DOCTYPE (có thể chứa [...])
      let depth = 0;
      let j = lt + 2;
      for (; j < n; j++) {
        const ch = xml[j];
        if (ch === '[') depth++;
        else if (ch === ']') depth--;
        else if (ch === '>' && depth <= 0) break;
      }
      i = j + 1;
    } else if (xml[lt + 1] === '/') {
      const e = xml.indexOf('>', lt + 2);
      if (cur.parent) cur = cur.parent;
      i = e < 0 ? n : e + 1;
    } else {
      // thẻ mở
      let j = lt + 1;
      let quote = '';
      for (; j < n; j++) {
        const ch = xml[j];
        if (quote) {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') break;
      }
      let inner = xml.slice(lt + 1, j);
      const selfClose = inner.endsWith('/');
      if (selfClose) inner = inner.slice(0, -1);
      const nm = /^[^\s/>]+/.exec(inner);
      const node = new XNode(nm ? nm[0] : '');
      const attrRe = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let m: RegExpExecArray | null;
      const rest = nm ? inner.slice(nm[0].length) : '';
      while ((m = attrRe.exec(rest))) {
        if (node.attrs === NO_ATTRS) node.attrs = {};
        node.attrs[m[1]] = decode(m[3] !== undefined ? m[3] : m[4]);
      }
      node.parent = cur;
      cur.childNodes.push(node);
      if (!root.documentElement && cur === root) root.documentElement = node;
      if (!selfClose) cur = node;
      i = j + 1;
    }
  }
  return root;
}

function pushText(parent: XNode, raw: string) {
  if (!raw) return;
  // Bỏ khoảng trắng thuần giữa các thẻ cấu trúc (không nằm trong w:t / m:t)
  const inText = parent.nodeName === 'w:t' || parent.nodeName === 'm:t' || parent.nodeName === 'w:instrText';
  if (!inText && !raw.trim()) return;
  const t = new XNode('#text');
  t.nodeType = 3;
  t.nodeValue = decode(raw);
  t.parent = parent;
  parent.childNodes.push(t);
}
