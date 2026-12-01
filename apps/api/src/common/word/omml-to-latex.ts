/**
 * OMML (công thức gốc của Word) → LaTeX. Tự viết, không cần omml2mathml / mathml2latex.
 * Bao phủ toán phổ thông: phân số, căn, mũ/chỉ số, tổng/tích phân/giới hạn, hàm số,
 * ngoặc, hệ phương trình (cases), ma trận, vectơ/mũ/gạch trên, chữ Hy Lạp, ký hiệu tập hợp…
 * Phần tử lạ không làm hỏng công thức: giữ nội dung bên trong.
 */
import { XNode } from './xml-dom';

// ===== Bảng Unicode → LaTeX =====
const U2L: Record<string, string> = {};
function reg(cmd: string, chars: string) {
  for (const ch of Array.from(chars)) U2L[ch] = '\\' + cmd + ' ';
}
// Hy Lạp
reg('alpha', 'α'); reg('beta', 'β'); reg('gamma', 'γ'); reg('delta', 'δ'); reg('epsilon', 'ϵ');
reg('varepsilon', 'ε'); reg('zeta', 'ζ'); reg('eta', 'η'); reg('theta', 'θ'); reg('vartheta', 'ϑ');
reg('iota', 'ι'); reg('kappa', 'κ'); reg('lambda', 'λ'); reg('mu', 'μµ'); reg('nu', 'ν');
reg('xi', 'ξ'); reg('pi', 'π'); reg('varpi', 'ϖ'); reg('rho', 'ρ'); reg('varrho', 'ϱ');
reg('sigma', 'σ'); reg('varsigma', 'ς'); reg('tau', 'τ'); reg('upsilon', 'υ'); reg('phi', 'ϕ');
reg('varphi', 'φ'); reg('chi', 'χ'); reg('psi', 'ψ'); reg('omega', 'ω');
reg('Gamma', 'Γ'); reg('Delta', 'Δ'); reg('Theta', 'Θ'); reg('Lambda', 'Λ'); reg('Xi', 'Ξ');
reg('Pi', 'Π'); reg('Sigma', 'Σ'); reg('Upsilon', 'Υ'); reg('Phi', 'Φ'); reg('Psi', 'Ψ');
reg('Omega', 'Ω');
// Phép toán
reg('pm', '±'); reg('mp', '∓'); reg('times', '×'); reg('div', '÷'); reg('cdot', '⋅·∙');
reg('ast', '∗'); reg('star', '⋆'); reg('circ', '∘'); reg('oplus', '⊕'); reg('otimes', '⊗');
reg('setminus', '∖'); reg('cup', '∪'); reg('cap', '∩'); reg('wedge', '∧'); reg('vee', '∨');
reg('neg', '¬');
// Quan hệ
reg('leq', '≤'); reg('geq', '≥'); reg('leqslant', '⩽'); reg('geqslant', '⩾'); reg('neq', '≠');
reg('approx', '≈'); reg('equiv', '≡'); reg('sim', '∼'); reg('simeq', '≃'); reg('cong', '≅');
reg('propto', '∝'); reg('ll', '≪'); reg('gg', '≫'); reg('in', '∈'); reg('notin', '∉'); reg('ni', '∋');
reg('subset', '⊂'); reg('supset', '⊃'); reg('subseteq', '⊆'); reg('supseteq', '⊇');
reg('subsetneq', '⊊'); reg('supsetneq', '⊋'); reg('nsubseteq', '⊈'); reg('perp', '⊥');
reg('parallel', '∥'); reg('nparallel', '∦'); reg('mid', '∣'); reg('nmid', '∤'); reg('models', '⊨');
reg('vdash', '⊢');
// Mũi tên
reg('longmapsto', '⟼'); reg('leftarrow', '←'); reg('leftrightarrow', '↔'); reg('Rightarrow', '⇒');
reg('Leftarrow', '⇐'); reg('Leftrightarrow', '⇔'); reg('longrightarrow', '⟶');
reg('longleftarrow', '⟵'); reg('Longrightarrow', '⟹'); reg('Longleftarrow', '⟸');
reg('Longleftrightarrow', '⟺'); reg('mapsto', '↦'); reg('uparrow', '↑'); reg('downarrow', '↓');
reg('nearrow', '↗'); reg('searrow', '↘'); reg('rightleftharpoons', '⇌');
// Khác
reg('infty', '∞'); reg('partial', '∂'); reg('nabla', '∇'); reg('forall', '∀'); reg('exists', '∃');
reg('nexists', '∄'); reg('emptyset', '∅'); reg('angle', '∠'); reg('measuredangle', '∡');
reg('triangle', '△'); reg('square', '□'); reg('ldots', '…'); reg('cdots', '⋯'); reg('vdots', '⋮');
reg('ddots', '⋱'); reg('hbar', 'ℏ'); reg('ell', 'ℓ'); reg('aleph', 'ℵ'); reg('because', '∵');
reg('therefore', '∴'); reg('top', '⊤'); reg('langle', '⟨〈'); reg('rangle', '⟩〉');
reg('lfloor', '⌊'); reg('rfloor', '⌋'); reg('lceil', '⌈'); reg('rceil', '⌉'); reg('dagger', '†');
reg('surd', '√'); reg('complement', '∁'); reg('imath', 'ı'); reg('jmath', 'ȷ');
reg('mathbb{R}', 'ℝ'); reg('mathbb{N}', 'ℕ'); reg('mathbb{Z}', 'ℤ'); reg('mathbb{Q}', 'ℚ');
reg('mathbb{C}', 'ℂ'); reg('mathbb{P}', 'ℙ'); reg('mathbb{H}', 'ℍ');
// Ký tự riêng
U2L['→'] = '\\to '; U2L['−'] = '-'; U2L['–'] = '-'; U2L['—'] = '-'; U2L['′'] = "'"; U2L['″'] = "''";
U2L['°'] = '^\\circ '; U2L['‖'] = '\\| '; U2L['∣'] = '\\mid '; U2L[' '] = ' ';
U2L['∫'] = '\\int '; U2L['∑'] = '\\sum '; U2L['∏'] = '\\prod '; U2L['√'] = '\\sqrt ';
U2L['⁡'] = ''; U2L['⁢'] = ''; U2L['⁣'] = ''; U2L['​'] = '';
U2L[' '] = '\\, '; U2L[' '] = '\\quad ';

const ASCII_ESC: Record<string, string> = {
  '{': '\\{', '}': '\\}', '%': '\\%', '#': '\\#', '$': '\\$', '_': '\\_',
  '\\': '\\backslash ', '~': '\\sim ', '^': '\\hat{} ',
};

const FUNCS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
  'coth', 'log', 'ln', 'lg', 'exp', 'det', 'dim', 'ker', 'arg', 'deg', 'gcd', 'lim', 'max', 'min',
  'sup', 'inf', 'limsup', 'liminf', 'Pr',
]);
const VN_FUNCS: Record<string, string> = { tg: '\\operatorname{tg} ', cotg: '\\operatorname{cotg} ', lcm: '\\operatorname{lcm} ' };

const NARY: Record<string, string> = {
  '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '∫': '\\int', '∬': '\\iint', '∭': '\\iiint',
  '∮': '\\oint', '⋃': '\\bigcup', '⋂': '\\bigcap', '⋁': '\\bigvee', '⋀': '\\bigwedge',
  '⨁': '\\bigoplus', '⨂': '\\bigotimes',
};

const ACC1: Record<string, string> = {
  '̂': 'hat', '̃': 'tilde', '̄': 'bar', '̅': 'bar', '̇': 'dot',
  '̈': 'ddot', '̌': 'check', '̆': 'breve', '́': 'acute', '̀': 'grave',
  '⃗': 'vec', '̊': 'mathring', '^': 'hat', '~': 'tilde', '¯': 'bar', 'ˉ': 'bar',
  '→': 'vec', '˙': 'dot', '¨': 'ddot', 'ˇ': 'check', '´': 'acute', '`': 'grave',
};
const ACCN: Record<string, string> = {
  '̂': 'widehat', '̃': 'widetilde', '̄': 'overline', '̅': 'overline',
  '⃗': 'overrightarrow', '⃖': 'overleftarrow', '⃡': 'overleftrightarrow',
  '^': 'widehat', '~': 'widetilde', '¯': 'overline', 'ˉ': 'overline', '→': 'overrightarrow',
  '←': 'overleftarrow', '↔': 'overleftrightarrow', '⏜': 'widehat', '⌒': 'widehat',
};

const DELIM: Record<string, string> = {
  '(': '(', ')': ')', '[': '[', ']': ']', '{': '\\{', '}': '\\}', '|': '|', '‖': '\\|',
  '⟨': '\\langle', '⟩': '\\rangle', '〈': '\\langle', '〉': '\\rangle', '⌊': '\\lfloor',
  '⌋': '\\rfloor', '⌈': '\\lceil', '⌉': '\\rceil', '/': '/', '': '.',
};

const isLetter = (ch: string) => /[A-Za-z]/.test(ch);

function mapMathAlnum(cp: number): string | null {
  // Chữ nghiêng toán học (𝐴 𝑎…) và chữ rỗng 𝔸 𝕒
  if (cp >= 0x1d434 && cp <= 0x1d44d) return String.fromCharCode(65 + cp - 0x1d434);
  if (cp >= 0x1d44e && cp <= 0x1d467) return String.fromCharCode(97 + cp - 0x1d44e);
  if (cp >= 0x1d400 && cp <= 0x1d419) return '\\mathbf{' + String.fromCharCode(65 + cp - 0x1d400) + '}';
  if (cp >= 0x1d41a && cp <= 0x1d433) return '\\mathbf{' + String.fromCharCode(97 + cp - 0x1d41a) + '}';
  if (cp >= 0x1d538 && cp <= 0x1d551) return '\\mathbb{' + String.fromCharCode(65 + cp - 0x1d538) + '}';
  if (cp >= 0x1d552 && cp <= 0x1d56b) return '\\mathbb{' + String.fromCharCode(97 + cp - 0x1d552) + '}';
  if (cp === 0x210e) return 'h';
  return null;
}

function escText(s: string): string {
  return s.replace(/[{}%#$&_\\^~]/g, (c) =>
    c === '\\' ? '\\textbackslash{}' : c === '^' ? '\\^{}' : c === '~' ? '\\~{}' : '\\' + c,
  );
}

function mapChars(text: string, raw: boolean): string {
  let out = '';
  for (const ch of Array.from(text)) {
    const cp = ch.codePointAt(0)!;
    if (ch === '&' && raw) out += '&';
    else if (ch === '&') out += '\\& ';
    else if (U2L[ch] !== undefined) out += U2L[ch];
    else if (ASCII_ESC[ch] !== undefined) out += ASCII_ESC[ch];
    else if (ch === ' ' || ch === '\t' || ch === '\n') out += ' ';
    else {
      const m = cp > 0xffff || cp === 0x210e ? mapMathAlnum(cp) : null;
      if (m) out += m;
      else out += ch;
    }
  }
  return out;
}

function isAtom(s: string): boolean {
  return /^[A-Za-z0-9]$/.test(s) || /^\\[A-Za-z]+$/.test(s);
}
function wrap(s: string): string {
  const t = s.trim();
  return isAtom(t) ? t : '{' + t + '}';
}
function tidy(s: string): string {
  return s.replace(/[ \t]+/g, ' ').replace(/ ?([_^]) ?/g, '$1').trim();
}

class Conv {
  seq(n: XNode | null, raw = false): string {
    if (!n) return '';
    let s = '';
    for (const c of n.childNodes) {
      if (c.nodeType === 3) {
        s += mapChars(c.nodeValue, raw);
        continue;
      }
      s += this.node(c, raw);
    }
    return s;
  }

  private prop(n: XNode, pr: string, key: string): string | null {
    const p = n.kid(pr);
    const k = p ? p.kid(key) : null;
    return k ? k.getAttribute('m:val') : null;
  }
  private flag(n: XNode, pr: string, key: string): boolean {
    const p = n.kid(pr);
    const k = p ? p.kid(key) : null;
    if (!k) return false;
    const v = k.getAttribute('m:val');
    return v === null || v === '1' || v === 'on' || v === 'true';
  }

  node(n: XNode, raw: boolean): string {
    const name = n.nodeName;
    switch (name) {
      case 'm:r': return this.run(n, raw);
      case 'm:f': {
        const num = this.seq(n.kid('m:num'), raw);
        const den = this.seq(n.kid('m:den'), raw);
        const t = this.prop(n, 'm:fPr', 'm:type');
        if (t === 'noBar') return `\\binom{${num.trim()}}{${den.trim()}} `;
        if (t === 'lin' || t === 'skw') return `${wrap(num)}/${wrap(den)}`;
        return `\\frac{${num.trim()}}{${den.trim()}} `;
      }
      case 'm:sSup': return this.script(this.seq(n.kid('m:e'), raw), '', this.seq(n.kid('m:sup'), raw));
      case 'm:sSub': return this.script(this.seq(n.kid('m:e'), raw), this.seq(n.kid('m:sub'), raw), '');
      case 'm:sSubSup':
        return this.script(this.seq(n.kid('m:e'), raw), this.seq(n.kid('m:sub'), raw), this.seq(n.kid('m:sup'), raw));
      case 'm:sPre': {
        const sub = this.seq(n.kid('m:sub'), raw).trim();
        const sup = this.seq(n.kid('m:sup'), raw).trim();
        return `{}${sub ? '_' + wrap(sub) : ''}${sup ? '^' + wrap(sup) : ''}${wrap(this.seq(n.kid('m:e'), raw))}`;
      }
      case 'm:rad': {
        const e = this.seq(n.kid('m:e'), raw).trim();
        const deg = this.seq(n.kid('m:deg'), raw).trim();
        if (!deg || this.flag(n, 'm:radPr', 'm:degHide')) return `\\sqrt{${e}} `;
        return `\\sqrt[${deg}]{${e}} `;
      }
      case 'm:d': return this.delim(n, raw);
      case 'm:eqArr': return this.eqArr(n, 'aligned');
      case 'm:m': return this.matrix(n, 'matrix');
      case 'm:nary': {
        const chr = this.prop(n, 'm:naryPr', 'm:chr');
        const cmd = NARY[chr === null ? '∫' : chr] || (chr ? mapChars(chr, false).trim() : '\\int');
        const subHide = this.flag(n, 'm:naryPr', 'm:subHide');
        const supHide = this.flag(n, 'm:naryPr', 'm:supHide');
        const sub = subHide ? '' : this.seq(n.kid('m:sub'), raw).trim();
        const sup = supHide ? '' : this.seq(n.kid('m:sup'), raw).trim();
        const e = this.seq(n.kid('m:e'), raw).trim();
        return `${cmd}${sub ? '_' + wrap(sub) : ''}${sup ? '^' + wrap(sup) : ''} ${e} `;
      }
      case 'm:func': {
        const fn = this.seq(n.kid('m:fName'), raw).trim();
        const e = this.seq(n.kid('m:e'), raw).trim();
        return `${this.funcName(fn)} ${e} `;
      }
      case 'm:limLow': {
        const e = this.seq(n.kid('m:e'), raw).trim();
        const lim = this.seq(n.kid('m:lim'), raw).trim();
        const bare = e.replace(/^\\/, '').trim();
        if (FUNCS.has(bare) || /^\\(lim|max|min|sup|inf)/.test(e)) return `${this.funcName(e)}_{${lim}} `;
        return `\\underset{${lim}}{${e}} `;
      }
      case 'm:limUpp': {
        const e = this.seq(n.kid('m:e'), raw).trim();
        const lim = this.seq(n.kid('m:lim'), raw).trim();
        return `\\overset{${lim}}{${e}} `;
      }
      case 'm:acc': {
        const chr = this.prop(n, 'm:accPr', 'm:chr');
        const c = chr === null ? '̂' : chr;
        const e = this.seq(n.kid('m:e'), raw).trim();
        const single = isAtom(e);
        if (single && ACC1[c]) return `\\${ACC1[c]}{${e}} `;
        if (ACCN[c]) return `\\${ACCN[c]}{${e}} `;
        if (ACC1[c]) return `\\${ACC1[c]}{${e}} `;
        return e;
      }
      case 'm:bar': {
        const pos = this.prop(n, 'm:barPr', 'm:pos');
        const e = this.seq(n.kid('m:e'), raw).trim();
        return pos === 'bot' ? `\\underline{${e}} ` : `\\overline{${e}} `;
      }
      case 'm:groupChr': {
        const chr = this.prop(n, 'm:groupChrPr', 'm:chr');
        const pos = this.prop(n, 'm:groupChrPr', 'm:pos');
        const e = this.seq(n.kid('m:e'), raw).trim();
        if (chr === '⏜' || chr === '⌒') return `\\widehat{${e}} `;
        if (chr === '⏞' || pos === 'top') return `\\overbrace{${e}} `;
        return `\\underbrace{${e}} `;
      }
      case 'm:borderBox': return `\\boxed{${this.seq(n.kid('m:e'), raw).trim()}} `;
      case 'm:oMathPara': {
        const parts: string[] = [];
        for (const c of n.elements) if (c.nodeName === 'm:oMath') parts.push(this.seq(c, raw).trim());
        return parts.join(' \\\\ ');
      }
      case 'm:oMath':
      case 'm:box':
      case 'm:phant':
      case 'm:e':
      case 'm:num':
      case 'm:den':
      case 'm:sub':
      case 'm:sup':
      case 'm:deg':
      case 'm:lim':
      case 'm:fName':
        return this.seq(n, raw);
      default:
        // Thuộc tính / định dạng: bỏ qua; phần tử lạ khác: lấy nội dung
        if (/Pr$/.test(name) || name === 'w:rPr' || name === 'm:ctrlPr') return '';
        return this.seq(n, raw);
    }
  }

  private funcName(fn: string): string {
    const bare = fn.replace(/^\\/, '').trim();
    // đã là lệnh LaTeX (có thể kèm cận như \lim_{x\to 0}) → giữ nguyên
    const lead = /^\\([a-zA-Z]+)/.exec(fn);
    if (lead && (FUNCS.has(lead[1]) || /^(operatorname|mathrm|text)$/.test(lead[1]))) return fn;
    if (FUNCS.has(bare)) return '\\' + bare;
    if (VN_FUNCS[bare]) return VN_FUNCS[bare].trim();
    if (/^\\[a-zA-Z]+$/.test(fn)) return fn;
    return `\\operatorname{${fn.replace(/\s+/g, '')}}`;
  }

  private script(base: string, sub: string, sup: string): string {
    const b = base.trim();
    const sb = sub.trim();
    const sp = sup.trim();
    if (!sb && (sp === "'" || sp === "''" || sp === "'''")) return b + sp;
    const bb = b ? (isAtom(b) || /^\\[A-Za-z]+(\{[^{}]*\})?$/.test(b) ? b : '{' + b + '}') : '{}';
    return `${bb}${sb ? '_' + wrap(sb) : ''}${sp ? '^' + wrap(sp) : ''} `;
  }

  private run(n: XNode, raw: boolean): string {
    let text = '';
    for (const c of n.childNodes) {
      if (c.nodeName === 'm:t') text += c.textContent;
    }
    if (!text) return '';
    const rp = n.kid('m:rPr');
    const sty = rp && rp.kid('m:sty') ? rp.kid('m:sty')!.getAttribute('m:val') : null;
    const nor = !!(rp && rp.kid('m:nor') && rp.kid('m:nor')!.getAttribute('m:val') !== '0');
    const trimmed = text.trim();
    // Chữ thường (có dấu tiếng Việt / nhiều từ) → \text{}
    const hasVn = /[À-ỹ]/.test(text) && /[A-Za-zÀ-ỹ]{2,}/.test(text) && !/^[Α-Ωα-ω]+$/.test(text);
    if (nor || (hasVn && /\s/.test(trimmed)) || (hasVn && !Array.from(trimmed).some((c) => U2L[c]))) {
      return `\\text{${escText(text)}} `;
    }
    if (sty === 'p' && /^[A-Za-z]{2,}$/.test(trimmed)) {
      return FUNCS.has(trimmed) ? `\\${trimmed} ` : VN_FUNCS[trimmed] ? VN_FUNCS[trimmed] : `\\mathrm{${trimmed}} `;
    }
    if (sty === 'p' && /^[A-Za-z]$/.test(trimmed)) return `\\mathrm{${trimmed}} `;
    if (sty === 'b' || sty === 'bi') {
      return /^[A-Za-z0-9]+$/.test(trimmed) ? `\\mathbf{${trimmed}} ` : mapChars(text, raw);
    }
    // Chữ thường liền nhau (x, y…) giữ nguyên; chuỗi từ 2 chữ cái trở lên đứng độc lập = tên hàm?
    if (/^[A-Za-z]{2,}$/.test(trimmed) && FUNCS.has(trimmed) && !rp) return `\\${trimmed} `;
    return mapChars(text, raw);
  }

  private delim(n: XNode, raw: boolean): string {
    const beg = this.prop(n, 'm:dPr', 'm:begChr');
    const end = this.prop(n, 'm:dPr', 'm:endChr');
    const sep = this.prop(n, 'm:dPr', 'm:sepChr');
    const b = beg === null ? '(' : beg;
    const e = end === null ? ')' : end;
    const s = sep === null ? '|' : sep;
    const cells = n.kids('m:e');

    // d({ , e = eqArr) → hệ phương trình (cases)
    if (cells.length === 1) {
      const only = cells[0].elements.filter((x) => !/Pr$/.test(x.nodeName));
      if (only.length === 1 && only[0].nodeName === 'm:eqArr' && b === '{' && e === '') {
        return this.eqArr(only[0], 'cases');
      }
      // d(…) bọc quanh phân số không gạch ngang = tổ hợp \binom
      if (
        only.length === 1 &&
        only[0].nodeName === 'm:f' &&
        this.prop(only[0], 'm:fPr', 'm:type') === 'noBar' &&
        b === '(' &&
        e === ')'
      ) {
        return this.node(only[0], raw);
      }
      if (only.length === 1 && only[0].nodeName === 'm:m') {
        const env =
          b === '(' && e === ')' ? 'pmatrix' :
          b === '[' && e === ']' ? 'bmatrix' :
          b === '|' && e === '|' ? 'vmatrix' :
          b === '‖' && e === '‖' ? 'Vmatrix' :
          b === '{' && e === '}' ? 'Bmatrix' : null;
        if (env) return this.matrix(only[0], env);
      }
    }
    const l = DELIM[b] !== undefined ? DELIM[b] : b;
    const r = DELIM[e] !== undefined ? DELIM[e] : e;
    const sepL = DELIM[s] !== undefined ? DELIM[s] : s;
    const inner = cells.map((c) => this.seq(c, raw).trim()).join(sepL === '|' ? ' \\middle| ' : ' ' + sepL + ' ');
    return `\\left${l} ${inner} \\right${r} `;
  }

  private eqArr(n: XNode, env: string): string {
    const rows = n.kids('m:e').map((r) => this.seq(r, true).trim());
    return `\\begin{${env}} ${rows.join(' \\\\ ')} \\end{${env}} `;
  }

  private matrix(n: XNode, env: string): string {
    const rows = n.kids('m:mr').map((r) =>
      r.kids('m:e').map((c) => this.seq(c, false).trim()).join(' & '),
    );
    return `\\begin{${env}} ${rows.join(' \\\\ ')} \\end{${env}} `;
  }
}

/** Chuyển 1 phần tử m:oMath / m:oMathPara sang LaTeX (không bọc $). Rỗng nếu không có nội dung. */
export function ommlNodeToLatex(node: XNode): string {
  try {
    return tidy(new Conv().node(node, false));
  } catch {
    return '';
  }
}
