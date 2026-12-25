/**
 * 数学（計算練習）の問題生成（設計書 6.4）。
 *
 * 式のひな形と変数の範囲は items.gen（JSON）に持ち、乱数の種（seed）から毎回新しい問題を作る。
 * 同じ種からは必ず同じ問題ができる（誤答した問題を再出題で同じ形にする／item_state.err_seed）。
 * 乱数は Mulberry32 を自前で持つ（Math.random() は種を指定できないため）。
 *
 * 教材データを実行しない：式は eval を使わず、ここの小さな構文解析で計算する。
 */

export type MathKind = "num" | "expr";

/** 変数の範囲。[最小, 最大] / [最小, 最大, "nz"]（0を除く）/ ["list", 値...]（候補から選ぶ） */
export type VarSpec = [number, number] | [number, number, "nz"] | ["list", ...number[]];

export interface MathTemplate {
  id: string;
  /** 所属する分野（中学数学・数学1A…）。複数に属してよい */
  groups: string[];
  name: string;
  kind: MathKind;
  vars: Record<string, VarSpec>;
  derived?: Record<string, string>;
  /** 値が 0 にならない（=成り立つ）ことを要求する式 */
  where?: string[];
  q: string;
  /** num: 正解の値の式 */
  val?: string;
  ans: string;
  ansLabel?: string;
  /** 典型的な誤り（符号の取り違え・途中の計算ミス・±1） */
  wrong: string[];
}

export interface MathProblem {
  prompt: string;
  /** 画面に出す正解（「x = 3」など） */
  answer: string;
  /** 選択肢に並べる正解の本文 */
  answerText: string;
  /** 数値入力の判定に使う値（kind=num のとき）。expr は NaN */
  value: number;
  kind: MathKind;
  /** 正解を除く誤りの選択肢（最大3） */
  wrongs: string[];
  name: string;
}

export const MATH_GROUPS: Array<{ id: string; name: string }> = [
  { id: "chu", name: "中学数学" },
  { id: "1a", name: "数学1A" },
  { id: "2b", name: "数学2B" },
  { id: "3c", name: "数学3C" },
];

// ── 乱数 ──
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 新しい種（0〜2^32-1 の整数）。Math.random は種の「作成」にだけ使い、問題の生成には使わない */
export function newSeed(rng: () => number = Math.random): number {
  return Math.floor(rng() * 4294967296) >>> 0;
}

const randInt = (lo: number, hi: number, rng: () => number) => lo + Math.floor(rng() * (hi - lo + 1));

// ── 式の計算（eval を使わない）──
const FUNCS: Record<string, (...a: number[]) => number> = {
  gcd: (a, b) => {
    a = Math.abs(a);
    b = Math.abs(b);
    while (b) [a, b] = [b, a % b];
    return a;
  },
  lcm: (a, b) => (a === 0 || b === 0 ? 0 : Math.abs(a * b) / FUNCS.gcd(a, b)),
  fact: (n) => {
    let r = 1;
    for (let i = 2; i <= n; i++) r *= i;
    return r;
  },
  perm: (n, r) => {
    let v = 1;
    for (let i = 0; i < r; i++) v *= n - i;
    return v;
  },
  comb: (n, r) => FUNCS.perm(n, r) / FUNCS.fact(r),
  abs: Math.abs,
  max: Math.max,
  min: Math.min,
  floor: Math.floor,
  ceil: Math.ceil,
};

type Env = Record<string, number>;

export function evalExpr(src: string, env: Env): number {
  const toks = String(src).match(/\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*|[-+*/%^(),]/g) ?? [];
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const expr = (): number => {
    let v = term();
    while (peek() === "+" || peek() === "-") {
      const op = next();
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  const term = (): number => {
    let v = unary();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = next();
      const r = unary();
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  };
  const unary = (): number => {
    if (peek() === "-") {
      next();
      return -unary();
    }
    if (peek() === "+") {
      next();
      return unary();
    }
    return pow();
  };
  const pow = (): number => {
    const b = atom();
    if (peek() === "^") {
      next();
      return Math.pow(b, unary());
    }
    return b;
  };
  const atom = (): number => {
    const t = next();
    if (t === undefined) throw new Error("式が途中で終わっています");
    if (t === "(") {
      const v = expr();
      if (next() !== ")") throw new Error("かっこが閉じていません");
      return v;
    }
    if (/^\d/.test(t)) return parseFloat(t);
    if (/^[A-Za-z_]/.test(t)) {
      if (peek() === "(") {
        next();
        const args: number[] = [];
        if (peek() !== ")") {
          args.push(expr());
          while (peek() === ",") {
            next();
            args.push(expr());
          }
        }
        if (next() !== ")") throw new Error("かっこが閉じていません");
        const f = Object.prototype.hasOwnProperty.call(FUNCS, t) ? FUNCS[t] : undefined;
        if (!f) throw new Error("未定義の関数: " + t);
        return f(...args);
      }
      if (!Object.prototype.hasOwnProperty.call(env, t)) throw new Error("未定義の変数: " + t);
      return env[t];
    }
    throw new Error("不正な記号: " + t);
  };
  const v = expr();
  if (p < toks.length) throw new Error("式の最後に余りがあります");
  return v;
}

export function fmtNum(v: number): string {
  const s = Number.isInteger(v) ? String(v) : String(parseFloat(v.toFixed(4)));
  return s.replace("-", "−");
}

function fmtFrac(n: number, d: number): string {
  if (d < 0) {
    n = -n;
    d = -d;
  }
  if (d === 1) return fmtNum(n);
  return (n < 0 ? "−" : "") + Math.abs(n) + "/" + d;
}

/** {式} / {+式}（符号つき・前後に空白）/ {%分子,分母}（分数） */
function placeholder(inner: string, env: Env): { text: string; value: number } {
  inner = inner.trim();
  if (inner[0] === "%") {
    const parts = inner.slice(1).split(",");
    const n = evalExpr(parts[0], env);
    const d = evalExpr(parts[1], env);
    return { value: n / d, text: fmtFrac(n, d) };
  }
  if (inner[0] === "+") {
    const v = evalExpr(inner.slice(1), env);
    return { value: v, text: (v < 0 ? "− " : "+ ") + fmtNum(Math.abs(v)).replace("−", "") };
  }
  const v = evalExpr(inner, env);
  return { value: v, text: fmtNum(v) };
}

const render = (tpl: string, env: Env) => tpl.replace(/\{([^{}]+)\}/g, (_m, inner: string) => placeholder(inner, env).text);

/** 因数分解の答えは掛ける順序が違っても同じ（(x+1)(x+2) と (x+2)(x+1)）。選択肢の重複判定に使う */
function canon(s: string): string {
  const t = s.replace(/\s+/g, "");
  const m = /^\((.+)\)\((.+)\)$/.exec(t);
  return m ? [m[1], m[2]].sort().join("|") : t;
}

/** 種から同じ問題を再現する（6.4） */
export function genMath(tpl: MathTemplate, seed: number): MathProblem {
  const rng = mulberry32(seed || 1);
  let env: Env | null = null;
  for (let attempt = 0; attempt < 300 && !env; attempt++) {
    const e: Env = {};
    for (const [k, spec] of Object.entries(tpl.vars)) {
      if (spec[0] === "list") {
        const list = spec.slice(1) as number[];
        e[k] = list[Math.floor(rng() * list.length)];
        continue;
      }
      let v = randInt(spec[0] as number, spec[1] as number, rng);
      let guard = 0;
      while (spec[2] === "nz" && v === 0 && guard++ < 50) v = randInt(spec[0] as number, spec[1] as number, rng);
      e[k] = v;
    }
    for (const [k, ex] of Object.entries(tpl.derived ?? {})) e[k] = evalExpr(ex, e);
    if ((tpl.where ?? []).every((w) => Math.abs(evalExpr(w, e)) >= 1e-9)) env = e;
  }
  if (!env) throw new Error("問題を作れませんでした: " + tpl.id);
  const prompt = render(tpl.q, env);
  const answerText = render(tpl.ans, env);
  const value = tpl.kind === "num" ? evalExpr(tpl.val ?? "0", env) : NaN;
  const correctInt = tpl.kind === "num" && Number.isInteger(value);
  const seen = new Set<string>([tpl.kind === "expr" ? canon(answerText) : answerText]);
  const wrongs: string[] = [];
  const add = (txt: string, v: number) => {
    const key = tpl.kind === "expr" ? canon(txt) : txt;
    if (seen.has(key)) return;
    if (tpl.kind === "num") {
      if (!Number.isFinite(v) || Math.abs(v - value) < 1e-9) return;
      if (correctInt && !Number.isInteger(v)) return;
    }
    seen.add(key);
    wrongs.push(txt);
  };
  for (const w of tpl.wrong) {
    try {
      const r = tpl.kind === "num" ? placeholder(w.slice(1, -1), env) : { text: render(w, env), value: NaN };
      add(r.text, r.value);
    } catch {
      /* 計算できない誤りの候補は使わない */
    }
  }
  if (tpl.kind === "num") {
    for (const d of [1, -1, 2, -2, 3]) {
      if (wrongs.length < 3) add(fmtNum(value + d), value + d);
    }
  }
  return {
    prompt,
    answer: (tpl.ansLabel ? tpl.ansLabel + " " : "") + answerText,
    answerText,
    value,
    kind: tpl.kind,
    wrongs: wrongs.slice(0, 3),
    name: tpl.name,
  };
}

/** items.gen（JSON文字列）を読む。壊れていれば null（その項目は出題しない） */
export function parseGen(raw: unknown): MathTemplate | null {
  if (typeof raw !== "string" || raw === "") return null;
  try {
    const t = JSON.parse(raw) as MathTemplate;
    if (!t || typeof t !== "object" || typeof t.q !== "string" || typeof t.ans !== "string" || !t.vars || !Array.isArray(t.wrong)) return null;
    if (t.kind !== "num" && t.kind !== "expr") return null;
    return t;
  } catch {
    return null;
  }
}

/** 選択肢（正解＋誤り）を種からシャッフルして返す。種が同じなら並びも同じ */
export function mathChoices(p: MathProblem, seed: number): string[] {
  const rng = mulberry32((seed || 1) ^ 0x9e3779b9);
  const all = [p.answerText, ...p.wrongs];
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all;
}
