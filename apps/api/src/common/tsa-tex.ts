/**
 * Đọc các dạng câu hỏi của template đề TSA (Đánh giá tư duy – ĐHBK Hà Nội), viết trên nền ex_test:
 *
 *   \choiceDS{\True ý a}{ý b}...        Đúng/Sai, số ý tuỳ ý (\True = Đúng)          → TRUE_FALSE
 *   \choiceM[cột]{\True A}{B}{\True C}  Chọn nhiều đáp án, số phương án tuỳ ý         → MULTI_ANSWER
 *   ... \otraloi{13} ... \otraloi{}     Trả lời ngắn, một hoặc nhiều ô (1), (2), ...  → SHORT_ANSWER
 *   \phuongankeotha{t1}{t2}... \oktha{t1}  Kéo thả: dải thẻ + các ô điền              → DRAG_DROP
 *   \yeucau{...}                        Dòng yêu cầu in nghiêng (giữ trong nội dung)
 *
 * Trong nội dung câu hỏi lưu vào ngân hàng, các ô trống được chuẩn hoá về \otraloi{} / \oktha{}
 * (bỏ đáp án ra khỏi nội dung để học sinh không thấy); đáp án lưu ở trường answer.
 */

export type Group = { content: string; start: number; end: number };

/** Nhóm {...} cân bằng bắt đầu tại vị trí '{' (bỏ qua ký tự sau dấu \). */
export function balancedGroup(text: string, open: number): Group | null {
  if (text[open] !== '{') return null;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return { content: text.slice(open + 1, i), start: open, end: i };
    }
  }
  return null;
}

function skipSpaces(text: string, pos: number): number {
  let i = pos;
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

/** Bỏ qua tham số tuỳ chọn [..] (cho phép ngoặc vuông lồng 1 cấp). Trả vị trí sau ']' hoặc pos. */
function skipOptional(text: string, pos: number): { pos: number; opt: string } {
  const i = skipSpaces(text, pos);
  if (text[i] !== '[') return { pos, opt: '' };
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text[j] === '[') depth++;
    else if (text[j] === ']') {
      depth--;
      if (depth === 0) return { pos: j + 1, opt: text.slice(i + 1, j) };
    }
  }
  return { pos, opt: '' };
}

/** Vị trí lệnh \name (không dính chữ cái phía sau). */
function findCmd(text: string, name: string, from = 0): number {
  const re = new RegExp('\\\\' + name + '(?![a-zA-Z@])', 'g');
  re.lastIndex = from;
  const m = re.exec(text);
  return m ? m.index : -1;
}

/**
 * Đọc lệnh \name[opt]{a}{b}{c}... với SỐ NHÓM TUỲ Ý (các nhóm liền nhau, chỉ cách khoảng trắng).
 * Trả về các nhóm, vị trí bắt đầu/kết thúc của cả lệnh.
 */
export function readVariadic(
  text: string,
  name: string,
  from = 0,
): { start: number; end: number; opt: string; groups: string[] } | null {
  const start = findCmd(text, name, from);
  if (start < 0) return null;
  const o = skipOptional(text, start + name.length + 1);
  let p = o.pos;
  const groups: string[] = [];
  for (;;) {
    const i = skipSpaces(text, p);
    if (text[i] !== '{') break;
    const g = balancedGroup(text, i);
    if (!g) break;
    groups.push(g.content);
    p = g.end + 1;
  }
  return { start, end: p, opt: o.opt, groups };
}

/** Có dấu \True (đánh dấu ý đúng) trong 1 phương án? Trả về phương án đã bỏ dấu. */
function takeTrue(s: string): { text: string; isTrue: boolean } {
  const isTrue = /\\True(?![a-zA-Z])/.test(s);
  return { text: s.replace(/\\True(?![a-zA-Z])\s*/g, '').trim(), isTrue };
}

/**
 * Tách đáp án ra khỏi các ô trống \otraloi[..]{đáp án} / \oktha[..]{đáp án}.
 * Nội dung trả về dùng ô rỗng chuẩn: \otraloi{} (trả lời ngắn) hoặc \oktha{} (kéo thả).
 */
export function extractBlanks(
  content: string,
  as: 'otraloi' | 'oktha',
): { content: string; answers: string[] } {
  const answers: string[] = [];
  let out = '';
  let i = 0;
  const re = /\\(otraloi|oktha)(?![a-zA-Z@])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    const o = skipOptional(content, m.index + m[0].length);
    const j = skipSpaces(content, o.pos);
    const g = content[j] === '{' ? balancedGroup(content, j) : null;
    out += content.slice(i, m.index) + '\\' + as + '{}';
    if (g) {
      answers.push(g.content.trim());
      i = g.end + 1;
    } else {
      answers.push('');
      i = o.pos;
    }
    re.lastIndex = i;
  }
  return { content: out + content.slice(i), answers };
}

/** Số ô trống trong nội dung (dùng khi chấm / hiển thị). */
export function countBlanks(content: string): number {
  return (String(content || '').match(/\\(otraloi|oktha)(?![a-zA-Z@])/g) || []).length;
}

/** Chuẩn hoá đáp án ngắn để so sánh: bỏ $, khoảng trắng, \dfrac→\frac, dấu phẩy thập phân → chấm. */
export function normAnswer(v: unknown): string {
  let s = String(v ?? '')
    .replace(/\$/g, '')
    .replace(/\\[,;:!]|\\quad|\\qquad|~/g, '')
    .replace(/\\[dt]frac/g, '\\frac')
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '$1/$2') // \frac{1}{2} = 1/2 (học sinh gõ a/b)
    .replace(/\\frac(\d)(\d)/g, '$1/$2')
    .replace(/\\left|\\right/g, '')
    .replace(/\{,\}/g, ',')
    .replace(/\s+/g, '')
    .toLowerCase();
  if (/^[-+]?\d+,\d+$/.test(s)) s = s.replace(',', '.');
  return s;
}

/**
 * Phân tích các dạng riêng của TSA trong thân 1 khối \begin{ex}...\end{ex} (đã bỏ \loigiai).
 * Trả null nếu khối không dùng lệnh TSA nào (để bộ đọc ex_test thường xử lý).
 */
export function parseTsaBlock(raw: string): {
  type: 'TRUE_FALSE' | 'MULTI_ANSWER' | 'SHORT_ANSWER' | 'DRAG_DROP';
  content: string;
  options: { id: string; text: string }[] | null;
  answer: any;
  answerMissing: boolean;
} | null {
  // ---- Kéo thả ----
  const kt = readVariadic(raw, 'phuongankeotha');
  if (kt) {
    const rest = (raw.slice(0, kt.start) + raw.slice(kt.end)).trim();
    const tokens = kt.groups.map((t, k) => ({ id: String(k + 1), text: t.trim() }));
    const b = extractBlanks(rest, 'oktha');
    const byNorm = new Map<string, string>();
    for (const t of tokens) if (!byNorm.has(normAnswer(t.text))) byNorm.set(normAnswer(t.text), t.id);
    const answer = b.answers.map((a) => (a ? byNorm.get(normAnswer(a)) || '' : ''));
    return {
      type: 'DRAG_DROP',
      content: b.content.trim(),
      options: tokens,
      answer,
      answerMissing: !answer.length || answer.some((x) => !x),
    };
  }

  // ---- Đúng/Sai nhiều ý ----
  const ds = readVariadic(raw, 'choiceDS');
  if (ds && ds.groups.length) {
    const ids = 'abcdefghijklmnop';
    const options: { id: string; text: string }[] = [];
    const answer: Record<string, boolean> = {};
    let any = false;
    ds.groups.forEach((g, k) => {
      const t = takeTrue(g);
      const id = ids[k] || String(k + 1);
      options.push({ id, text: t.text });
      answer[id] = t.isTrue;
      if (t.isTrue) any = true;
    });
    const content = (raw.slice(0, ds.start).trim() + '\n' + raw.slice(ds.end).trim()).trim();
    return { type: 'TRUE_FALSE', content, options, answer, answerMissing: !any };
  }

  // ---- Chọn nhiều đáp án ----
  const cm = readVariadic(raw, 'choiceM');
  if (cm && cm.groups.length) {
    const options: { id: string; text: string }[] = [];
    const answer: string[] = [];
    cm.groups.forEach((g, k) => {
      const t = takeTrue(g);
      const id = String.fromCharCode(65 + k);
      options.push({ id, text: t.text });
      if (t.isTrue) answer.push(id);
    });
    const content = (raw.slice(0, cm.start).trim() + '\n' + raw.slice(cm.end).trim()).trim();
    return { type: 'MULTI_ANSWER', content, options, answer, answerMissing: !answer.length };
  }

  return null;
}

/** Trả lời ngắn có ô \otraloi / \oktha (không kèm phương án) → SHORT_ANSWER. */
export function parseBlankShortAnswer(raw: string): {
  type: 'SHORT_ANSWER';
  content: string;
  options: null;
  answer: string | string[];
  answerMissing: boolean;
} | null {
  if (!/\\(otraloi|oktha)(?![a-zA-Z@])/.test(raw)) return null;
  const b = extractBlanks(raw, 'otraloi');
  const answer = b.answers.length === 1 ? b.answers[0] : b.answers;
  return {
    type: 'SHORT_ANSWER',
    content: b.content.trim(),
    options: null,
    answer,
    answerMissing: b.answers.some((a) => !a),
  };
}

/** Đưa đáp án ngược vào các ô trống (dùng khi xuất .tex có đáp án). */
export function fillBlanks(content: string, answers: string[]): string {
  let k = 0;
  return String(content || '').replace(/\\(otraloi|oktha)(?![a-zA-Z@])(\[[^\]]*\])?\s*\{\}/g, (m, cmd, opt) => {
    const a = answers[k++];
    return `\\${cmd}${opt || ''}{${a ?? ''}}`;
  });
}

/** Ô trống → chữ "(1) ……" (dùng cho Word / văn bản thuần). */
export function blanksToText(content: string): string {
  let k = 0;
  return String(content || '').replace(/\\(otraloi|oktha)(?![a-zA-Z@])(\[[^\]]*\])?\s*\{[^{}]*\}/g, () => {
    k++;
    return `(${k}) ……`;
  });
}

// ===================== Macro khai báo ở đầu file đề =====================
// Ví dụ: \def\bieudoquat#1#2#3{\begin{tikzpicture}...\end{tikzpicture}} rồi trong câu dùng
// \bieudoquat{60}{180}{300}. Câu hỏi lưu vào ngân hàng phải tự đủ nghĩa, nên mở rộng macro ngay.

type MacroDef = { name: string; nargs: number; body: string };

function collectDefs(outside: string): MacroDef[] {
  const defs: MacroDef[] = [];
  // \def\name#1#2{body}
  const reDef = /\\(?:g|e|x)?def\s*\\([a-zA-Z@]+)((?:#\d)*)\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = reDef.exec(outside))) {
    const g = balancedGroup(outside, m.index + m[0].length - 1);
    if (!g) continue;
    defs.push({ name: m[1], nargs: (m[2].match(/#/g) || []).length, body: g.content });
    reDef.lastIndex = g.end + 1;
  }
  // \newcommand{\name}[n]{body} / \newcommand\name[n]{body}
  const reNew = /\\(?:re)?newcommand\*?\s*(?:\{\\([a-zA-Z@]+)\}|\\([a-zA-Z@]+))\s*(?:\[(\d)\])?\s*(\[[^\]]*\])?\s*\{/g;
  while ((m = reNew.exec(outside))) {
    if (m[4]) continue; // tham số mặc định: bỏ qua, để TeX tự xử lý
    const g = balancedGroup(outside, m.index + m[0].length - 1);
    if (!g) continue;
    defs.push({ name: m[1] || m[2], nargs: Number(m[3] || 0), body: g.content });
    reNew.lastIndex = g.end + 1;
  }
  return defs;
}

function expandOnce(text: string, d: MacroDef): string {
  let out = '';
  let i = 0;
  const re = new RegExp('\\\\' + d.name.replace(/@/g, '@') + '(?![a-zA-Z@])', 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let p = m.index + m[0].length;
    const args: string[] = [];
    let ok = true;
    for (let k = 0; k < d.nargs; k++) {
      const j = skipSpaces(text, p);
      if (text[j] === '{') {
        const g = balancedGroup(text, j);
        if (!g) {
          ok = false;
          break;
        }
        args.push(g.content);
        p = g.end + 1;
      } else if (j < text.length && /[^\s\\}]/.test(text[j])) {
        args.push(text[j]); // tham số 1 ký tự: \cmd x
        p = j + 1;
      } else {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const body = d.body
      .replace(/#(\d)/g, (_x, n: string) => (Number(n) >= 1 && Number(n) <= args.length ? args[Number(n) - 1] : ''))
      .replace(/##/g, '#');
    out += text.slice(i, m.index) + body;
    i = p;
    re.lastIndex = p;
  }
  return out + text.slice(i);
}

/**
 * Mở rộng các macro khai báo NGOÀI các khối \begin{ex}...\end{ex} vào trong các khối dùng tới.
 * Macro khai báo trong chính câu hỏi giữ nguyên (bộ hiển thị đã tự gom định nghĩa đó).
 */
export function expandFileMacros(tex: string): string {
  const exRe = /\\begin\{ex\}[\s\S]*?\\end\{ex\}/g;
  const outside = tex.replace(exRe, ' ');
  const defs = collectDefs(outside).filter((d) => d.name.length > 1);
  if (!defs.length) return tex;
  return tex.replace(exRe, (block) => {
    let b = block;
    for (let pass = 0; pass < 3; pass++) {
      const before = b;
      for (const d of defs) b = expandOnce(b, d);
      if (b === before) break;
    }
    return b;
  });
}

// ===================== Chấm điểm (dùng chung) =====================

/** Số viết thường (dấu phẩy hoặc chấm thập phân) → số; không phải số thì null. */
function plainNumber(s: string): number | null {
  const t = s.replace(/\$/g, '').replace(/[−–]/g, '-').replace(',', '.');
  return /^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(t) ? Number(t) : null;
}

/** Trả lời ngắn: 1 ô (chuỗi) hoặc nhiều ô (mảng). Nhiều ô thì phải đúng HẾT. */
export function gradeShortAnswer(key: unknown, stu: unknown): boolean {
  const keys = Array.isArray(key) ? key : [key];
  const ans = Array.isArray(stu) ? stu : [stu];
  if (!keys.length) return false;
  return keys.every((k, i) => {
    const a = String(k ?? '').trim().toLowerCase().replace(/\s+/g, '');
    const b = String(ans[i] ?? '').trim().toLowerCase().replace(/\s+/g, '');
    if (!a.length) return false;
    if (a === b || (normAnswer(k) !== '' && normAnswer(k) === normAnswer(ans[i]))) return true;
    // Cùng một số thì đúng: 15,0 = 15 · 0,5 = .5 · −2 = -2
    const x = plainNumber(a);
    return x !== null && x === plainNumber(b);
  });
}

/** Kéo thả: mỗi ô so NỘI DUNG thẻ (hai thẻ trùng chữ coi như nhau). Phải đúng hết các ô. */
export function gradeDragDrop(options: unknown, key: unknown, stu: unknown): boolean {
  const opts = Array.isArray(options) ? (options as any[]) : [];
  const text = (id: unknown) => {
    const o = opts.find((x) => String(x?.id) === String(id));
    return o ? normAnswer(o.text) : '';
  };
  const keys = Array.isArray(key) ? key : [];
  const ans = Array.isArray(stu) ? stu : [];
  if (!keys.length) return false;
  return keys.every((k, i) => !!k && ans[i] != null && ans[i] !== '' && text(k) === text(ans[i]));
}

/** Đáp án dạng chữ để in bảng đáp án / xem lại (mọi loại câu). */
export function answerToText(q: { type: string; options?: any; answer?: any }): string {
  const opts = Array.isArray(q.options) ? q.options : [];
  const a = q.answer;
  switch (q.type) {
    case 'MCQ':
      return String(a ?? '');
    case 'MULTI_ANSWER':
      return Array.isArray(a) ? a.join(', ') : String(a ?? '');
    case 'TRUE_FALSE':
      return opts.map((o: any) => (a && a[o.id] === true ? 'Đ' : 'S')).join('');
    case 'SHORT_ANSWER':
      if (Array.isArray(a)) return a.map((x, i) => `(${i + 1}) ${x}`).join('; ');
      return typeof a === 'string' ? a : JSON.stringify(a ?? '');
    case 'DRAG_DROP':
      return (Array.isArray(a) ? a : [])
        .map((id: any, i: number) => `(${i + 1}) ${opts.find((o: any) => String(o.id) === String(id))?.text ?? '?'}`)
        .join('; ');
    default:
      return 'Tự luận';
  }
}

// ===================== Lệnh dự phòng khi XUẤT đề có câu dạng TSA =====================
// Đề xuất ra (.tex tải về / PDF biên dịch trên máy chủ) dùng ex_test thường, chưa có các lệnh của
// template TSA. Khối này định nghĩa bản đơn giản bằng \providecommand: nếu template TSA thật đã nạp
// thì lệnh thật được giữ nguyên. Đáp án trong ô trống KHÔNG in ra (giống \True của ex_test ở đề).
export const TSA_TEX_DEFS: string[] = [
  '% --- Lệnh dạng câu TSA (bản đơn giản; template TSA đầy đủ sẽ thay thế) ---',
  '\\makeatletter',
  '\\@ifundefined{c@lmo}{\\newcounter{lmo}}{}',
  '\\@ifundefined{c@lmy}{\\newcounter{lmy}}{}',
  '\\providecommand{\\yeucau}[1]{{\\itshape #1}\\par\\nopagebreak\\ignorespaces}',
  '\\providecommand{\\otraloi}[2][2.6cm]{\\stepcounter{lmo}\\mbox{\\textbf{(\\thelmo)}\\,\\rule[-2pt]{#1}{0.5pt}}}',
  '\\providecommand{\\oktha}[2][2.2cm]{\\stepcounter{lmo}\\mbox{\\fbox{\\textbf{(\\thelmo)}\\rule{0pt}{2.2ex}\\hspace*{#1}}}}',
  '\\providecommand{\\phuongankeotha}{\\par\\noindent\\textbf{Phương án kéo thả:}\\ \\lm@ktnext}',
  '\\def\\lm@ktnext{\\@ifnextchar\\bgroup{\\lm@ktone}{\\par\\smallskip}}',
  '\\long\\def\\lm@ktone#1{\\fbox{#1}\\ \\lm@ktnext}',
  '\\providecommand{\\choiceDS}{\\par\\setcounter{lmy}{0}\\lm@dsnext}',
  '\\def\\lm@dsnext{\\@ifnextchar\\bgroup{\\lm@dsone}{\\par}}',
  '\\long\\def\\lm@dsone#1{\\stepcounter{lmy}\\par\\noindent\\hspace*{1em}\\parbox[t]{\\dimexpr\\linewidth-9em}{\\textbf{\\alph{lmy})}~{\\def\\True{}#1}}\\hfill $\\square$\\,Đ\\quad$\\square$\\,S\\par\\lm@dsnext}',
  '\\providecommand{\\choiceM}[1][0]{\\par\\setcounter{lmy}{0}\\lm@cmnext}',
  '\\def\\lm@cmnext{\\@ifnextchar\\bgroup{\\lm@cmone}{\\par}}',
  '\\long\\def\\lm@cmone#1{\\stepcounter{lmy}\\par\\noindent\\hspace*{1em}$\\square$~\\textbf{\\Alph{lmy}.}~{\\def\\True{}#1}\\par\\lm@cmnext}',
  '\\makeatother',
];

/** Câu có dùng dạng TSA (cần khối lệnh dự phòng khi xuất)? */
export function needsTsaDefs(q: { type?: string; content?: string; options?: any }): boolean {
  if (q.type === 'DRAG_DROP' || q.type === 'MULTI_ANSWER') return true;
  if (q.type === 'TRUE_FALSE' && Array.isArray(q.options) && q.options.length !== 4) return true;
  return /\\(otraloi|oktha|yeucau)(?![a-zA-Z@])/.test(String(q.content || ''));
}
