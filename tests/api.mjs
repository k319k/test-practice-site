// ローカルの Worker に対する API の通しテスト（追加分）。
// 使い方: npm run dev を起動しておき、BASE=http://localhost:5180 node tests/api.mjs
const BASE = process.env.BASE ?? "http://localhost:5180";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};

function client() {
  let jar = {};
  let csrf = null;
  const call = async (method, path, body) => {
    const headers = { "content-type": "application/json", cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") };
    if (csrf) headers["x-csrf"] = csrf;
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(";");
      const i = kv.indexOf("=");
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (/Max-Age=0/i.test(sc)) delete jar[k]; else jar[k] = v;
    }
    const json = await res.json().catch(() => ({}));
    return { status: res.status, ...json };
  };
  return {
    call,
    async boot() { const r = await call("POST", "/api/bootstrap", {}); csrf = r.data.csrf; return r.data; },
    async login(email) {
      await this.boot();
      const s = await call("POST", "/api/auth/email/start", { email, code2: "" });
      const v = await call("POST", "/api/auth/email/verify", { email, code: s.data.devCode });
      csrf = v.data.csrf;
      return v.data;
    },
  };
}

const t = client();
await t.login("demo.teacher@example.com");
const s = client();
const sl = await s.login("demo.student@example.com");
check("生徒ログイン", sl.user.role === "student" && sl.user.id === "demo-3-1-1");
// ── 数学教材の gen（テンプレート定義）を API が落とさない ──
const mathBookRes = await s.call("GET", "/api/books/math");
check(
  "教材APIが数学テンプレート(gen)を返す",
  mathBookRes.status === 200 && typeof mathBookRes.data.book.items[0].gen === "string" && mathBookRes.data.book.items[0].gen.includes('"groups"'),
  JSON.stringify(mathBookRes.data?.book?.items?.[0] ?? mathBookRes).slice(0, 200),
);

// ── ニックネーム ──
let r = await s.call("POST", "/api/me", { nickname: "デモ生徒1" });
check("本名と同じニックネームは拒否", r.status === 400 && r.code === "invalid_nickname", JSON.stringify(r));
r = await s.call("POST", "/api/me", { nickname: "123456" });
check("数字だけは拒否", r.status === 400);
r = await s.call("POST", "/api/me", { nickname: "ほし" });
check("ニックネーム変更", r.status === 200 && r.data.nickname === "ほし", JSON.stringify(r));
r = await s.call("POST", "/api/me", { rankOptIn: false });
check("ランキング参加OFF", r.status === 200 && r.data.rankOptIn === false);
r = await s.call("POST", "/api/me", { rankOptIn: true });
check("ランキング参加ON", r.status === 200 && r.data.rankOptIn === true);
r = await s.call("POST", "/api/me", { nickname: null });
check("ニックネームを消すと参加も外れる", r.status === 200 && r.data.rankOptIn === false, JSON.stringify(r));
r = await s.call("POST", "/api/me", { rankOptIn: true });
check("ニックネーム無しでは参加不可", r.status === 400 && r.code === "nickname_required");
await s.call("POST", "/api/me", { nickname: "ほし" });
// ── 同意 ──
r = await s.call("POST", "/api/me", { termsVersion: "old" });
check("古い版の同意は拒否", r.status === 400);
const b0 = await s.boot();
r = await s.call("POST", "/api/me", { termsVersion: b0.account.termsCurrent, researchConsent: false });
check("利用規約に同意（研究は同意しない回答も記録）", r.status === 200 && r.data.account.termsVersion === b0.account.termsCurrent && r.data.account.researchConsent === false && !!r.data.account.consentAt, JSON.stringify(r));
const b1 = await s.boot();
check("bootstrapに同意状態が返る", b1.account.termsVersion === b0.account.termsCurrent && b1.account.termsAt);
r = await s.call("POST", "/api/me", { researchConsent: true });
check("研究への同意と日時", r.data.account.researchConsent === true && !!r.data.account.consentAt);
// ── 選択肢付き教材の取込（学校のテストと同じ選択肢） ──
const choiceBookId = `choice-api-${Date.now()}`;
const choiceBook = {
  id: choiceBookId, subject: "english", kind: "wordbook", title: "4択APIテスト",
  items: [
    { no: 1, prompt: "create", answer: "を創り出す", choices: ["に従う", "を飾る", "を支配する", "を創り出す"], explanation: "を創り出す；を引き起こす", group_no: 1 },
    { no: 2, prompt: "increase", answer: "増加する", choices: ["比較する", "増加する", "適応する", "を減らす"], group_no: 1 },
  ],
};
r = await t.call("POST", "/api/teacher/books/import", { book: choiceBook, mode: "preview" });
check("選択肢付き教材の差分確認", r.status === 200 && r.data.summary.added === 2, JSON.stringify(r).slice(0, 200));
r = await t.call("POST", "/api/teacher/books/import", { book: { ...choiceBook, items: [{ ...choiceBook.items[0], choices: ["A", "B"] }] }, mode: "preview" });
check("正解を含まない選択肢は拒否", r.status === 400 && /選択肢/.test(r.message ?? ""), JSON.stringify(r));
r = await t.call("POST", "/api/teacher/books/import", { book: choiceBook, mode: "commit" });
check("選択肢付き教材を取り込める", r.status === 200 && r.data.preview === false && r.data.version === 1, JSON.stringify(r).slice(0, 200));
r = await s.call("GET", `/api/books/${choiceBookId}`);
check("選択肢・意味・セクションをAPIが返す", r.status === 200 && JSON.stringify(r.data.book.items[0].choices) === JSON.stringify(choiceBook.items[0].choices) && r.data.book.items[0].explanation === "を創り出す；を引き起こす" && r.data.book.items[0].groupNo === 1, JSON.stringify(r).slice(0, 300));
// ── 教材ごとの出題形式（選択肢の数） ──
r = await s.call("PUT", `/api/teacher/books/${choiceBookId}/settings`, { choiceCount: 4 });
check("生徒は教材の出題形式を変更できない", r.status === 403, JSON.stringify(r));
r = await t.call("PUT", `/api/teacher/books/${choiceBookId}/settings`, { choiceCount: 1 });
check("範囲外の選択肢の数は拒否", r.status === 400, JSON.stringify(r));
r = await t.call("PUT", `/api/teacher/books/${choiceBookId}/settings`, { choiceCount: 4 });
check("教員が4択に設定できる", r.status === 200 && r.data.choiceCount === 4, JSON.stringify(r));
r = await s.call("GET", `/api/books/${choiceBookId}`);
check("教材APIがchoiceCountを返す", r.status === 200 && r.data.book.choiceCount === 4, JSON.stringify(r).slice(0, 200));
const bootChoice = await s.boot();
check("bootstrapの教材一覧にもchoiceCountが入る", bootChoice.books.find((x) => x.id === choiceBookId)?.choiceCount === 4, JSON.stringify(bootChoice.books.find((x) => x.id === choiceBookId)));
r = await t.call("PUT", `/api/teacher/books/${choiceBookId}/settings`, { choiceCount: 6 });
r = await s.call("GET", `/api/books/${choiceBookId}`);
check("6択に切り替えられる", r.status === 200 && r.data.book.choiceCount === 6, JSON.stringify(r).slice(0, 200));
r = await t.call("PUT", `/api/teacher/books/${choiceBookId}/settings`, { choiceCount: null });
r = await s.call("GET", `/api/books/${choiceBookId}`);
check("未設定に戻せる", r.status === 200 && r.data.book.choiceCount === undefined, JSON.stringify(r).slice(0, 200));
// ── お知らせ ──
r = await s.call("POST", "/api/teacher/notices", { body: "x" });
check("生徒はお知らせを作れない", r.status === 403);
r = await t.call("POST", "/api/teacher/notices", { title: "小テスト", body: "明日は小テストです", importance: "important" });
check("教員がお知らせ作成", r.status === 200 && !!r.data.id, JSON.stringify(r));
const nid = r.data.id;
r = await t.call("POST", "/api/teacher/notices", { body: "" });
check("空の本文は拒否", r.status === 400);
r = await t.call("POST", "/api/teacher/notices", { body: "ok", importance: "urgent" });
check("不正な重要度は拒否", r.status === 400);
r = await s.call("GET", "/api/notices");
const n1 = r.data.notices[0];
check("重要なお知らせが先頭・未読", n1.id === nid && n1.importance === "important" && n1.read === false, JSON.stringify(r.data.notices));
r = await s.call("POST", "/api/notices/read", { ids: [nid] });
check("既読にする", r.status === 200);
r = await s.call("GET", "/api/notices");
check("既読が返る", r.data.notices.find((n) => n.id === nid).read === true);
r = await t.call("PUT", `/api/teacher/notices/${nid}`, { title: "小テスト（変更）", body: "明日の1限です", importance: "normal" });
check("お知らせの編集", r.status === 200);
r = await s.call("PUT", `/api/teacher/notices/${nid}`, { body: "x" });
check("生徒は編集できない", r.status === 403);
// ── 試験日程：共有と本人だけの個人日程 ──
const sharedExamDate = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
const privateExamDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
r = await s.call("POST", "/api/exams", { date: sharedExamDate, title: "生徒からの共有試験", visibility: "shared" });
check("生徒は共有日程を登録できない", r.status === 403);
r = await t.call("POST", "/api/exams", { date: sharedExamDate, title: "共有試験", details: "全員に表示", visibility: "shared" });
const sharedExamId = r.data?.exam?.id;
check("教員は共有日程を登録できる", r.status === 200 && r.data.exam.visibility === "shared", JSON.stringify(r));
r = await s.call("POST", "/api/exams", { date: privateExamDate, title: "自分用試験", details: "本人だけ", visibility: "private" });
const privateExamId = r.data?.exam?.id;
check("生徒は自分用日程を登録できる", r.status === 200 && r.data.exam.visibility === "private", JSON.stringify(r));
r = await s.call("GET", "/api/exams");
check("生徒は共有日程と自分用日程を見られる", r.status === 200 && r.data.exams.some((exam) => exam.id === sharedExamId) && r.data.exams.some((exam) => exam.id === privateExamId));
r = await t.call("GET", "/api/exams");
check("教員にも生徒の個人日程は表示されない", r.status === 200 && r.data.exams.some((exam) => exam.id === sharedExamId) && !r.data.exams.some((exam) => exam.id === privateExamId));
r = await t.call("PUT", `/api/exams/${privateExamId}`, { date: privateExamDate, title: "教員から変更", details: "" });
check("教員でも生徒の個人日程を変更できない", r.status === 403);
r = await s.call("PUT", `/api/exams/${sharedExamId}`, { date: sharedExamDate, title: "生徒から変更", details: "" });
check("生徒は共有日程を変更できない", r.status === 403);
r = await s.call("POST", "/api/exams", { date: "2026-02-30", title: "不正日付", visibility: "private" });
check("存在しない日付は拒否", r.status === 400);
r = await t.call("PUT", `/api/exams/${sharedExamId}`, { date: sharedExamDate, title: "共有試験（更新）", details: "" });
check("教員は共有日程を更新できる", r.status === 200);
r = await s.call("PUT", `/api/exams/${privateExamId}`, { date: privateExamDate, title: "自分用試験（更新）", details: "" });
check("生徒は自分用日程を更新できる", r.status === 200);
r = await s.call("DELETE", `/api/exams/${privateExamId}`);
check("生徒は自分用日程を削除できる", r.status === 200);
r = await t.call("DELETE", `/api/exams/${sharedExamId}`);
check("教員は共有日程を削除できる", r.status === 200);
// ── クラス分析 ──
r = await t.call("GET", "/api/analytics/class");
check("クラス分析（個人は含まない）", r.status === 200 && Array.isArray(r.data.classes) && r.data.classes.every((c) => !("users" in c) && "inactiveWeek" in c), JSON.stringify(r).slice(0, 300));
r = await s.call("GET", "/api/analytics/class");
check("生徒はクラス分析を見られない", r.status === 403);
const dailyDate = new Date().toISOString().slice(0, 10);
const dailyBaseAt = Date.now() - 5000;
const dailyEvents = [
  { eventId: crypto.randomUUID(), bookId: "sample-en", itemId: "1", dir: "fwd", mode: "choice", correct: true, ms: 1500, retry: false, clientAt: dailyBaseAt },
  { eventId: crypto.randomUUID(), bookId: "sample-en", itemId: "2", dir: "fwd", mode: "typed", correct: false, ms: 1800, retry: false, clientAt: dailyBaseAt + 2000 },
];
r = await s.call("POST", "/api/sync", { events: dailyEvents });
check("日別集計用の解答を同期", r.status === 200 && r.data.accepted === 2, JSON.stringify(r));
r = await t.call("GET", `/api/teacher/daily-activity?date=${dailyDate}&grade=3&klass=3-1`);
const dailyStudent = r.data?.students?.find((student) => student.schoolNo === "D1");
const dailyBook = dailyStudent?.books?.find((book) => book.bookId === "sample-en");
check("教員は日・学年・組を指定して教材別の学習状況を見られる", r.status === 200 && dailyStudent?.total.answers === 2 && dailyBook?.cntChoice === 1 && dailyBook?.cntTyped === 1 && dailyBook?.cntRanked === 1 && dailyBook?.studySec === 4, JSON.stringify(r).slice(0, 300));
check("クラス内の全生徒を一覧に含む", r.status === 200 && r.data.students.some((student) => student.schoolNo === "D2"));
r = await t.call("GET", "/api/teacher/daily-activity?date=2026-02-30&grade=3&klass=3-1");
check("不正な日付は拒否", r.status === 400 && r.code === "invalid_filter");
r = await s.call("GET", `/api/teacher/daily-activity?date=${dailyDate}&grade=3&klass=3-1`);
check("生徒は日別個人記録を見られない", r.status === 403);
r = await t.call("GET", "/api/audit?limit=20");
check("日別個人記録の閲覧を監査ログに記録", r.status === 200 && r.data.entries.some((entry) => entry.action === "teacher_daily_activity" && entry.targetId === "demo-3-1-1"));
// ── 研究用書き出し ──
// 11.5: 同じ受信セット・同じ方式の初回解答は1行にまとめ、正解数を積む（再出題は含めない）
const researchSet = "api-research-set-1";
const baseAt = Date.now() - 5000;
const rev = (i, correct, retry = false) => ({
  eventId: crypto.randomUUID(),
  setId: researchSet,
  bookId: "sample-en",
  itemId: String(i),
  dir: "fwd",
  mode: "choice",
  correct,
  ms: 3000,
  retry,
  clientAt: baseAt + i,
});
const researchEvents = [rev(1, true), rev(2, true), rev(3, false), rev(4, true, true)];
r = await s.call("POST", "/api/sync", { events: researchEvents });
check("研究協力ありの解答を送信できる", r.status === 200 && r.data.accepted === 4, JSON.stringify(r));
r = await s.call("POST", "/api/sync", { events: researchEvents });
check("同じ解答の再送は二重に記録しない", r.status === 200 && r.data.duplicated === 4, JSON.stringify(r));
r = await t.call("POST", "/api/export/research", {});
check("教員は研究用データを出せない（管理者のみ）", r.status === 403);
const a = client();
await a.login("demo.admin@example.com");
r = await a.call("POST", "/api/export/research", { format: "json" });
check("管理者は研究用データを出せる（同意者のみ・仮名ID）", r.status === 200 && r.data.participants >= 1 && r.data.daily.every((x) => /^[0-9a-f]{16}$/.test(x.pid)) && !JSON.stringify(r.data).includes("demo-3-1-1"), JSON.stringify(r).slice(0, 300));
check("研究用データのセット記録は初回正解数を合算する", (() => {
  const rows = (r.data.research ?? []).filter((x) => x.set_id === researchSet && x.phase === "choice");
  return rows.length === 1 && rows[0].score === 2 && /^[0-9a-f]{16}$/.test(rows[0].pid);
})(), JSON.stringify(r.data.research));
check("研究用データに氏名・クラス・メールが含まれない", !/デモ生徒|3-1|example\.com|klass|name/.test(JSON.stringify(r.data.daily) + JSON.stringify(r.data.items.slice(0, 3))));
r = await a.call("POST", "/api/export/research", { format: "csv" });
check("CSV形式", r.status === 200 && r.data.dailyCsv.startsWith("pid,date"));
// ── 自作テストの共有（M3 / 6.5）──
const g = client();
await g.boot();
r = await g.call("GET", "/api/my-tests");
check("ゲストは共有テスト一覧を見られない", r.status === 401, JSON.stringify(r));
const s2 = client();
const s2u = await s2.login("demo.student2@example.com");
check("同じクラスの別生徒ログイン", s2u.user.id === "demo-3-1-2", JSON.stringify(s2u.user));
const o = client();
const ou = await o.login("demo.other@example.com");
check("別クラスの生徒ログイン", ou.user.id === "demo-3-2-1", JSON.stringify(ou.user));
const mkItems = (n) => Array.from({ length: n }, (_, i) => ({ prompt: `問${i + 1}`, answer: `答${i + 1}`, ...(i === 0 ? { example: "単元A" } : {}) }));
r = await s2.call("POST", "/api/my-tests", { title: "", emoji: "🧪", hand: false, scope: "self", items: mkItems(2) });
check("自作テスト: 名前なしは拒否", r.status === 400);
r = await s2.call("POST", "/api/my-tests", { title: "x", emoji: "あ", hand: false, scope: "self", items: mkItems(2) });
check("自作テスト: 絵文字でない文字は拒否", r.status === 400);
r = await s2.call("POST", "/api/my-tests", { title: "x", emoji: "🧪", hand: false, scope: "self", items: [] });
check("自作テスト: 問題0件は拒否", r.status === 400);
r = await s2.call("POST", "/api/my-tests", { title: "x", emoji: "🧪", hand: false, scope: "secret", items: mkItems(1) });
check("自作テスト: 不正な公開範囲は拒否", r.status === 400);
r = await s2.call("POST", "/api/my-tests", { title: "自分だけのテスト", emoji: "🧪", hand: false, scope: "self", items: mkItems(2) });
check("自作テストを作成（自分のみ）", r.status === 200 && r.data.test.id.startsWith("my-") && r.data.test.scope === "self" && r.data.test.author === "名無し" && r.data.test.mine === true, JSON.stringify(r).slice(0, 200));
const selfId = r.data.test.id;
check("作成者に本名を出さない（ニックネームなしは名無し）", !JSON.stringify(r.data).includes("デモ生徒"));
r = await s2.call("POST", "/api/my-tests", { title: "重複絵文字", emoji: "🧪", hand: false, scope: "self", items: mkItems(1) });
check("同じ利用者の絵文字重複は拒否", r.status === 409 && r.code === "emoji_in_use", JSON.stringify(r));
r = await s2.call("POST", "/api/my-tests", { title: "クラス共有テスト", emoji: "🧮", hand: false, scope: "class", items: mkItems(5) });
check("自作テストをクラスに共有できる", r.status === 200 && r.data.test.scope === "class" && r.data.test.itemCount === 5, JSON.stringify(r).slice(0, 200));
const classId = r.data.test.id;
r = await s.call("GET", "/api/my-tests");
const stList = r.data.tests;
check("同じクラスの生徒にクラス共有テストが届く", Array.isArray(stList) && stList.some((x) => x.id === classId && x.author === "名無し" && x.mine === false && x.scope === "class"), JSON.stringify(stList));
check("自分だけのテストは同じクラスでも見えない", Array.isArray(stList) && !stList.some((x) => x.id === selfId));
check("共有一覧に本名を出さない", !JSON.stringify(stList).includes("デモ生徒"));
r = await s.call("GET", `/api/my-tests/${classId}`);
check("共有テストの詳細（問題付き）を見られる", r.status === 200 && r.data.test.items.length === 5 && r.data.test.items[0].example === "単元A", JSON.stringify(r).slice(0, 200));
r = await s.call("GET", `/api/my-tests/${selfId}`);
check("公開範囲外の詳細は見られない", r.status === 404);
r = await s.call("GET", `/api/books/${selfId}`);
check("教材APIからも公開範囲外は見られない", r.status === 404);
r = await s.call("GET", `/api/books/${classId}`);
check("教材APIからも共有テストは見られる", r.status === 200 && r.data.book.kind === "my");
r = await o.call("GET", "/api/my-tests");
check("別クラスの生徒にはクラス共有が届かない", !r.data.tests.some((x) => x.id === classId));
r = await s.call("POST", "/api/my-tests", { title: "学年共有テスト", emoji: "🗺️", hand: false, scope: "grade", items: mkItems(3) });
check("自作テストを学年に共有できる（作成者はニックネーム）", r.status === 200 && r.data.test.author === "ほし" && r.data.test.scope === "grade", JSON.stringify(r).slice(0, 200));
const gradeId = r.data.test.id;
r = await o.call("GET", "/api/my-tests");
check("同じ学年の別クラスに学年共有テストが届く", r.data.tests.some((x) => x.id === gradeId && x.author === "ほし" && x.mine === false), JSON.stringify(r.data.tests));
check("同じ学年の別クラスにクラス共有は届かない", !r.data.tests.some((x) => x.id === classId));
r = await o.call("GET", `/api/my-tests/${gradeId}`);
check("学年共有の詳細を見られる", r.status === 200 && r.data.test.items.length === 3);
r = await t.call("GET", "/api/my-tests");
check("教員にも学年共有が届く", r.data.tests.some((x) => x.id === gradeId));
r = await a.call("GET", "/api/my-tests");
check("学年・クラス未登録の管理者には共有が届かない", !r.data.tests.some((x) => x.id === gradeId || x.id === classId));
r = await a.call("POST", "/api/my-tests", { title: "共有不可", emoji: "📐", hand: false, scope: "class", items: mkItems(1) });
check("クラス未登録はクラス共有できない", r.status === 400 && r.code === "scope_unavailable");
r = await s.call("PUT", `/api/my-tests/${classId}`, { title: "乗っ取り", emoji: "🧮", hand: false, scope: "class", items: mkItems(1) });
check("他の利用者の自作テストは更新できない", r.status === 404);
r = await s.call("DELETE", `/api/my-tests/${classId}`);
check("他の利用者の自作テストは削除できない", r.status === 404);
r = await s2.call("PUT", `/api/my-tests/${classId}`, { title: "クラス共有テスト（改）", emoji: "🧮", hand: false, scope: "class", items: mkItems(4) });
check("自分の自作テストを更新できる", r.status === 200 && r.data.test.title === "クラス共有テスト（改）" && r.data.test.itemCount === 4, JSON.stringify(r).slice(0, 200));
r = await s.call("GET", `/api/my-tests/${classId}`);
check("更新後の問題が共有先に反映される", r.status === 200 && r.data.test.itemCount === 4);
r = await s2.call("GET", "/api/my-tests");
check("自分の一覧に自分のテストが mine=true で出る", r.data.tests.find((x) => x.id === classId)?.mine === true);
r = await s2.call("POST", "/api/my-tests", { title: "削除するテスト", emoji: "🎓", hand: false, scope: "self", items: mkItems(1) });
const delTestId = r.data.test.id;
r = await s2.call("DELETE", `/api/my-tests/${delTestId}`);
check("自分の自作テストを削除できる", r.status === 200 && r.data.deleted === true);
check("削除後は一覧・詳細から消える", !(await s2.call("GET", "/api/my-tests")).data.tests.some((x) => x.id === delTestId) && (await s2.call("GET", `/api/my-tests/${delTestId}`)).status === 404);
const bootGuest = await g.boot();
check("bootstrap の教材一覧に自作テストを混ぜない", bootGuest.books.every((x) => x.id !== classId && x.id !== gradeId && x.subject !== "my"));
const bootS = await s.boot();
check("ログイン中の bootstrap にも共有テストを混ぜない", bootS.books.every((x) => x.subject !== "my"));
const syncEv = (bookId) => ({ eventId: crypto.randomUUID(), setId: "m3-sync-test", bookId, itemId: "1", dir: "fwd", mode: "choice", correct: true, ms: 3000, retry: false, clientAt: Date.now() });
r = await s.call("POST", "/api/sync", { events: [syncEv(classId)] });
check("自作テストの解答は同期できない（集計・研究用データに入れない）", r.status === 400 && r.code === "unknown_item", JSON.stringify(r));

// ── 削除 ──
r = await t.call("DELETE", `/api/teacher/notices/${nid}`);
check("お知らせの削除", r.status === 200);
const del = client();
await del.login("demo.student@example.com");
r = await del.call("DELETE", "/api/me", { confirm: "x" });
check("確認語が違えば削除しない", r.status === 400);
r = await del.call("DELETE", "/api/me", { confirm: "削除" });
check("アカウントの即時削除", r.status === 200 && r.data.deleted === true, JSON.stringify(r));
r = await del.call("GET", "/api/devices");
check("削除後はセッションも無効", r.status === 401);
r = await o.call("GET", "/api/my-tests");
check("アカウント削除で自作テストも共有先から消える", r.status === 200 && !r.data.tests.some((x) => x.id === gradeId), JSON.stringify(r.data.tests));
r = await t.call("DELETE", "/api/me", { confirm: "削除" });
check("教員は自己削除できない", r.status === 403);
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
