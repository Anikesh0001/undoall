// A small line diff. Returns hunks of [kind, oldLine, newLine, text], kind is ' ', '-' or '+'.
const split = t => { const l = t.split('\n'); if (l.at(-1) === '') l.pop(); return l; };
export function lineDiff(a, b, context = 3) {
  const A = split(a), B = split(b); let s = 0, e = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  while (e < A.length - s && e < B.length - s && A.at(-1 - e) === B.at(-1 - e)) e++;
  const x = A.slice(s, A.length - e), y = B.slice(s, B.length - e), mid = [];
  if (x.length * y.length > 4e6) { x.forEach(t => mid.push(['-', t])); y.forEach(t => mid.push(['+', t])); }
  else {
    const w = y.length + 1, L = new Uint32Array((x.length + 1) * w); for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i * w + j] = x[i] === y[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0, j = 0; while (i < x.length || j < y.length) if (i < x.length && j < y.length && x[i] === y[j]) { mid.push([' ', x[i]]); i++; j++; } else if (i < x.length && (j >= y.length || L[(i + 1) * w + j] >= L[i * w + j + 1])) mid.push(['-', x[i++]]); else mid.push(['+', y[j++]]);
  }
  const all = [...A.slice(Math.max(0, s - context), s).map(t => [' ', t]), ...mid, ...A.slice(A.length - e, A.length - e + context).map(t => [' ', t])]; let o = Math.max(0, s - context), n = o;
  const rows = all.map(([k, t]) => [k, k === '+' ? null : ++o, k === '-' ? null : ++n, t]), near = new Uint8Array(rows.length);
  rows.forEach((r, i) => { if (r[0] !== ' ') for (let d = Math.max(0, i - context); d <= Math.min(rows.length - 1, i + context); d++) near[d] = 1; });
  const hunks = []; rows.forEach((r, i) => { if (near[i]) { if (!near[i - 1]) hunks.push([]); hunks.at(-1).push(r); } });
  return { hunks, added: mid.filter(r => r[0] === '+').length, removed: mid.filter(r => r[0] === '-').length };
}
