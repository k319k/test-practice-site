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
check("利用規約に同意（研究は同意しない）", r.status === 200 && r.data.account.termsVersion === b0.account.termsCurrent && r.data.account.researchConsent === false, JSON.stringify(r));
const b1 = await s.boot();
check("bootstrapに同意状態が返る", b1.account.termsVersion === b0.account.termsCurrent && b1.account.termsAt);
r = await s.call("POST", "/api/me", { researchConsent: true });
check("研究への同意と日時", r.data.account.researchConsent === true && !!r.data.account.consentAt);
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
// ── クラス分析 ──
r = await t.call("GET", "/api/analytics/class");
check("クラス分析（個人は含まない）", r.status === 200 && Array.isArray(r.data.classes) && r.data.classes.every((c) => !("users" in c) && "inactiveWeek" in c), JSON.stringify(r).slice(0, 300));
r = await s.call("GET", "/api/analytics/class");
check("生徒はクラス分析を見られない", r.status === 403);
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
r = await t.call("DELETE", "/api/me", { confirm: "削除" });
check("教員は自己削除できない", r.status === 403);
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
