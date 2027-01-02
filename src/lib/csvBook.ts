/**
 * 選択肢付きCSVを教材データへ変換する。
 *
 * 想定する見出し（別名にも対応）:
 *   番号, 単語, 意味, 選択肢1..N, 正解番号, 正解, Section
 *
 * 選択肢の列数・Section の数・問題数は固定しない。
 * 学校のテストと同じ選択肢をそのまま出すため、選択肢の並びもCSVのまま保持する。
 */

export interface ParsedCsvItem {
  no: number;
  prompt: string;
  answer: string;
  group_no?: number;
  choices?: string[];
  explanation?: string;
}

export interface ParsedCsvBook {
  id: string;
  subject: string;
  kind: "wordbook";
  title: string;
  items: ParsedCsvItem[];
}

export type ParseChoiceCsvResult =
  | { ok: true; book: ParsedCsvBook; sections: number[]; rowCount: number }
  | { ok: false; message: string; line?: number };

const MAX_ITEMS = 2000;
const MAX_TEXT = 500;
const MAX_CHOICES = 16;

const toHalfWidth = (s: string) =>
  s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

const normHeader = (s: string) => s.replace(/^\uFEFF/, "").trim().toLowerCase();

function parseDelimited(text: string, delim: string): { rows: Array<{ cells: string[]; line: number }>; error?: string } {
  const rows: Array<{ cells: string[]; line: number }> = [];
  let cells: string[] = [];
  let cur = "";
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  let sawField = false;

  const pushRow = () => {
    cells.push(cur);
    cur = "";
    rows.push({ cells, line: rowLine });
    cells = [];
    sawField = false;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (c === "\n") line++;
        cur += c;
      }
      continue;
    }
    if (c === '"') {
      quoted = true;
      sawField = true;
      continue;
    }
    if (c === delim) {
      cells.push(cur);
      cur = "";
      sawField = true;
      continue;
    }
    if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      pushRow();
      line++;
      rowLine = line;
      continue;
    }
    cur += c;
    sawField = true;
  }
  if (quoted) return { rows, error: "引用符（\"）が閉じていません" };
  if (sawField || cur !== "" || cells.length > 0) pushRow();
  return { rows: rows.filter((r) => r.cells.some((x) => x.trim() !== "")) };
}

function findCol(headers: string[], names: string[]): number {
  for (const name of names) {
    const i = headers.indexOf(name);
    if (i >= 0) return i;
  }
  return -1;
}

/** 選択肢付きCSVを読み、教材の取込形式にする */
export function parseChoiceCsv(text: string, meta: { id: string; title: string; subject?: string }): ParseChoiceCsvResult {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delim = firstLine.includes("\t") && !firstLine.includes(",") ? "\t" : ",";
  const parsed = parseDelimited(clean, delim);
  if (parsed.error) return { ok: false, message: parsed.error };
  const rows = parsed.rows;
  if (rows.length < 2) return { ok: false, message: "見出し行と1行以上のデータが必要です" };

  const headers = rows[0].cells.map(normHeader);
  const noCol = findCol(headers, ["番号", "no", "number"]);
  const promptCol = findCol(headers, ["単語", "問題", "prompt", "question"]);
  const meaningCol = findCol(headers, ["意味", "説明", "explanation"]);
  const answerCol = findCol(headers, ["正解", "答え", "answer"]);
  const indexCol = findCol(headers, ["正解番号", "correct_index", "answer_index"]);
  const sectionCol = findCol(headers, ["section", "セクション"]);
  const choiceCols: Array<{ n: number; col: number }> = [];
  headers.forEach((h, col) => {
    const m = toHalfWidth(h).match(/^(?:選択肢|choice)\s*(\d+)$/);
    if (m) choiceCols.push({ n: Number(m[1]), col });
  });
  choiceCols.sort((a, b) => a.n - b.n);

  if (promptCol < 0) return { ok: false, message: "「単語」または「問題」の列が必要です" };
  if (choiceCols.length < 2) return { ok: false, message: "選択肢の列が2つ以上必要です" };
  if (choiceCols.length > MAX_CHOICES) return { ok: false, message: `選択肢は${MAX_CHOICES}個までです` };
  if (indexCol < 0 && answerCol < 0) return { ok: false, message: "「正解」または「正解番号」の列が必要です" };

  const items: ParsedCsvItem[] = [];
  const seenNo = new Set<number>();
  const sections = new Set<number>();

  for (let r = 1; r < rows.length; r++) {
    const { cells, line } = rows[r];
    const cell = (i: number) => (i >= 0 ? (cells[i] ?? "").trim() : "");
    const fail = (msg: string): ParseChoiceCsvResult => ({ ok: false, line, message: `${line}行目: ${msg}` });

    if (items.length >= MAX_ITEMS) return fail(`項目は${MAX_ITEMS}件までです`);

    const noRaw = cell(noCol);
    let no: number;
    if (noCol >= 0 && noRaw !== "") {
      if (!/^\d+$/.test(toHalfWidth(noRaw))) return fail("番号は正の整数にしてください");
      no = Number(toHalfWidth(noRaw));
    } else {
      no = items.length + 1;
    }
    if (!Number.isInteger(no) || no <= 0 || no > 100000) return fail("番号は1〜100000の整数にしてください");
    if (seenNo.has(no)) return fail(`番号 ${no} が重複しています`);

    const prompt = cell(promptCol);
    if (!prompt) return fail("単語・問題文が空です");
    if (prompt.length > MAX_TEXT) return fail(`単語・問題文は${MAX_TEXT}文字までです`);

    const choices = choiceCols.map((c) => cell(c.col));
    if (choices.some((c) => !c)) return fail("選択肢が空のものがあります");
    if (choices.some((c) => c.length > MAX_TEXT)) return fail(`選択肢は${MAX_TEXT}文字までです`);
    if (new Set(choices).size !== choices.length) return fail("選択肢の中に同じ文が2つ以上あります");

    const idxRaw = cell(indexCol);
    const answerText = cell(answerCol);
    let index = -1;
    if (idxRaw !== "") {
      const idxNorm = toHalfWidth(idxRaw);
      if (!/^\d+$/.test(idxNorm)) return fail("正解番号は整数にしてください");
      index = Number(idxNorm);
      if (index < 1 || index > choices.length) return fail(`正解番号は1〜${choices.length}にしてください`);
    }
    let answer = "";
    if (answerText !== "") {
      answer = answerText;
      if (answer.length > MAX_TEXT) return fail(`正解は${MAX_TEXT}文字までです`);
      const found = choices.indexOf(answer);
      if (found < 0) return fail(`正解「${answer}」が選択肢にありません`);
      if (index >= 0 && found !== index - 1) return fail("正解番号と正解の文字が一致しません");
      index = found + 1;
    } else {
      answer = choices[index - 1];
    }
    if (!answer) return fail("正解を特定できません");

    let groupNo: number | undefined;
    const sectionRaw = cell(sectionCol);
    if (sectionRaw !== "") {
      const sectionNorm = toHalfWidth(sectionRaw);
      if (!/^\d+$/.test(sectionNorm)) return fail("Sectionは正の整数にしてください");
      groupNo = Number(sectionNorm);
      if (!Number.isInteger(groupNo) || groupNo <= 0 || groupNo > 100000) return fail("Sectionは1〜100000の整数にしてください");
      sections.add(groupNo);
    }

    const meaning = cell(meaningCol);
    if (meaning.length > MAX_TEXT) return fail(`意味・説明は${MAX_TEXT}文字までです`);
    const explanation = meaning && meaning !== answer ? meaning : undefined;

    seenNo.add(no);
    items.push({
      no,
      prompt,
      answer,
      ...(groupNo === undefined ? {} : { group_no: groupNo }),
      choices,
      ...(explanation ? { explanation } : {}),
    });
  }

  if (items.length === 0) return { ok: false, message: "データ行がありません" };

  return {
    ok: true,
    book: {
      id: meta.id.trim(),
      subject: meta.subject?.trim() || "english",
      kind: "wordbook",
      title: meta.title.trim(),
      items,
    },
    sections: [...sections].sort((a, b) => a - b),
    rowCount: items.length,
  };
}
