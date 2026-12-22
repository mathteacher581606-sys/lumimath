// Ô nhận xét là chữ thường (học sinh thấy nguyên văn) → đổi LaTeX đơn giản sang ký hiệu đọc được
const SYM: Record<string, string> = {
  ge: '≥', geq: '≥', geqslant: '≥', le: '≤', leq: '≤', leqslant: '≤', ne: '≠', neq: '≠', pm: '±', times: '×', cdot: '·',
  div: ':', in: '∈', notin: '∉', cup: '∪', cap: '∩', setminus: '\\', emptyset: '∅', varnothing: '∅', infty: '∞',
  Rightarrow: '⇒', Leftrightarrow: '⇔', to: '→', rightarrow: '→', perp: '⊥', parallel: '∥', angle: '∠', triangle: '△',
  alpha: 'α', beta: 'β', gamma: 'γ', varphi: 'φ', phi: 'φ', theta: 'θ', pi: 'π', Delta: 'Δ', int: '∫', forall: '∀',
  exists: '∃', approx: '≈', sim: '∼', circ: '°', left: '', right: '', quad: ' ', displaystyle: '',
};
export function plainMath(text: string): string {
  return text.replace(/\$+([^$]*)\$+/g, (_, t: string) => {
    let m = t;
    for (let i = 0; i < 4; i++) {
      m = m
        .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_x, a, b) => {
          const w = (v: string) => (/^[\w.,]+$/.test(v.trim()) ? v.trim() : `(${v.trim()})`);
          return `${w(a)}/${w(b)}`;
        })
        .replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)')
        .replace(/\\(?:text|mathrm|mathbb|overrightarrow|vec|overline|widehat)\s*\{([^{}]*)\}/g, '$1');
    }
    return m
      .replace(/\^\{?2\}?(?!\d)/g, '²')
      .replace(/\^\{?3\}?(?!\d)/g, '³')
      .replace(/\\([a-zA-Z]+)\s?/g, (x, w) => (w in SYM ? SYM[w] : x))
      .replace(/\\([{}])/g, '\u0001$1')
      .replace(/(^|[^\u0001])[{}]/g, '$1')
      .replace(/\u0001/g, '')
      .replace(/\\[,;:! ]/g, ' ')
      .trim();
  });
}
