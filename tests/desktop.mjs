// PC 幅の実測。スマホ用の下タブだけに頼らず、PC でも全画面へ届くことを見る。
// 使い方: BASE=https://... node tests/desktop.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:8787";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log(`PASS ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name} ${extra}`);
  }
};

// 未読のお知らせがあると起動直後にモーダルが開く。ゲストなので「閉じる」は端末内だけの操作
const closeNotice = async (page) => {
  const btn = page.locator('[role="dialog"][aria-label="お知らせ"] button', { hasText: "閉じる" }).last();
  if (await btn.isVisible().catch(() => false)) {
    await btn.click();
    await page.waitForTimeout(150);
    // 閉じるボタンの位置にカーソルが残ると、直下のタイルが hover で2px持ち上がり
    // 行の実測がずれる。計測前に左上へ逃がす
    await page.mouse.move(1, 1).catch(() => {});
    await page.waitForTimeout(170);
  }
};

const lum = (rgb) => {
  const [r, g, b] = rgb.match(/\d+(\.\d+)?/g).slice(0, 3).map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** @type {Array<{w:number,kind:"desk"|"tab"}>} */
const WIDTHS = [
  { w: 2560, kind: "desk" },
  { w: 1920, kind: "desk" },
  { w: 1440, kind: "desk" },
  { w: 1280, kind: "desk" },
  { w: 1024, kind: "desk" },
  { w: 900, kind: "desk" },
  { w: 768, kind: "desk" },
  { w: 560, kind: "tab" },
  { w: 390, kind: "tab" },
  { w: 320, kind: "tab" },
];

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

for (const { w, kind } of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  await closeNotice(page);

  const home = await page.evaluate(() => {
    const rect = (s) => document.querySelector(s)?.getBoundingClientRect() ?? null;
    const visible = (el) => el && getComputedStyle(el).display !== "none";
    const small = [...document.querySelectorAll("main button, header button, nav button")]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (r.height < 44 || r.width < 44);
      })
      .map((b) => (b.getAttribute("aria-label") || b.textContent || "").trim().slice(0, 12));
    return {
      docW: document.documentElement.scrollWidth,
      over: [...document.querySelectorAll(".app *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length,
      desknav: visible(document.querySelector(".desknav")),
      sidenav: visible(document.querySelector(".sidenav")),
      tabbar: visible(document.querySelector(".tabbar")),
      navLabels: [...document.querySelectorAll(".desknav button")].map((b) => b.textContent.trim()),
      sideLabels: [...document.querySelectorAll(".sidenav-link")].map((b) => b.textContent.trim()),
      cols: getComputedStyle(document.querySelector(".home-cols")).gridTemplateColumns.split(" ").length,
      tilesPerRow: (() => {
        const t = [...document.querySelectorAll(".subject-tile")];
        if (!t.length) return 0;
        const top = Math.round(t[0].getBoundingClientRect().top);
        return t.filter((x) => Math.round(x.getBoundingClientRect().top) === top).length;
      })(),
      mainW: Math.round(rect("main").width),
      topbarW: Math.round(rect(".topbar").width),
      sidenavW: Math.round(rect(".sidenav").width),
      theme: document.documentElement.dataset.theme,
      themeMode: document.documentElement.dataset.themeMode,
      // 「続けて学習する」は PC でも出す（要件）。文言は状態で変わるので両方見る
      resume: (() => {
        const el = document.querySelector(".home-start-title");
        if (!el) return "";
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? el.textContent.trim() : "";
      })(),
      // 統計カードの足元（進捗バー・補足）からカード下端までの空白
      statsGap: (() => {
        const cards = [...document.querySelectorAll(".home-stats .stat")];
        if (!cards.length) return 999;
        return Math.max(...cards.map((c) => {
          const cb = c.getBoundingClientRect();
          const kids = [...c.children].map((k) => k.getBoundingClientRect());
          return Math.round(cb.bottom - Math.max(...kids.map((k) => k.bottom)));
        }));
      })(),
      // 320 でもサイト名が省略されないこと
      titleFits: (() => {
        const t = document.querySelector(".app-title");
        return t ? t.scrollWidth <= t.clientWidth + 1 : false;
      })(),
      // 教材を選ぶ教科カードが何段か（スマホ2×2、PC4列）
      shelfRows: (() => {
        const rows = [...document.querySelectorAll(".book-subject-grid .book-subject-card")];
        return new Set(rows.map((r) => Math.round(r.getBoundingClientRect().top))).size;
      })(),
      // 空きマスは枠線を持たず、面の塗りで見える（DESIGN §9-2）
      sqFace: (() => {
        const sq = document.querySelector(".sq:not(.on)");
        if (!sq) return null;
        const cs = getComputedStyle(sq);
        const card = sq.closest(".home-activity");
        return { border: parseFloat(cs.borderTopWidth), bg: cs.backgroundColor, panel: getComputedStyle(card).backgroundColor };
      })(),
      sections: [...document.querySelectorAll(".home-overview > *")].map((e) => e.className),
      small,
    };
  });

  check(`${w} 横スクロール0`, home.docW <= w, `docW=${home.docW}`);
  // 1024px 以上はヘッダーを左バーへ移す。それ未満は今までどおり画面幅（1120px まで）
  if (w >= 1024) {
    check(`${w} ヘッダーは左バーへ移る`, home.topbarW === 0 && home.sidenavW === 240, `topbar=${home.topbarW} side=${home.sidenavW}`);
  } else {
    check(`${w} ヘッダーは画面幅`, home.topbarW === Math.min(w, 1120), `topbar=${home.topbarW}`);
  }
  check(`${w} 画面外へのはみ出し0`, home.over === 0, `over=${home.over}`);
  check(`${w} 44px未満の押せる要素0`, home.small.length === 0, home.small.join(","));
  // PC は教科を4列、スマホは2列（2×2）。左に詰めて右半分が空くのを避ける
  check(`${w} タイルは${w >= 900 ? 4 : 2}列`, home.tilesPerRow === (w >= 900 ? 4 : 2), `tilesPerRow=${home.tilesPerRow}`);
  // 1024 で統計カードだけ背が余るのを防ぐ（足元を下に寄せる）
  check(`${w} 統計の足元の空白は40px以下`, home.statsGap <= 40, `gap=${home.statsGap}`);
  // 320 でもサイト名を省略しない
  check(`${w} サイト名が省略されない`, home.titleFits === true);
  const shelfRows = w >= 900 ? 1 : 2;
  check(`${w} 教材の教科選択は${shelfRows}段`, home.shelfRows === shelfRows, `rows=${home.shelfRows}`);
  // 28日の空きマスは枠線を使わない（DESIGN §9-2 に枠の記述がない）。
  // 面の塗りだけでマスの位置が分かること
  check(`${w} 28日の空きマスは枠線0`, home.sqFace?.border === 0, `border=${home.sqFace?.border}`);
  check(
    `${w} 28日の空きマスが面で見える`,
    !!home.sqFace && contrast(home.sqFace.bg, home.sqFace.panel) >= 1.1,
    home.sqFace ? contrast(home.sqFace.bg, home.sqFace.panel).toFixed(2) : "no square",
  );
  // 統計2枚と28日が連続し、教科の見出しで分断されない
  check(
    `${w} 統計が連続する`,
    home.sections[0]?.includes("stat-pair") && home.sections[1]?.includes("panel") && home.sections[2]?.includes("home-subjects"),
    home.sections.join("/"),
  );
  check(`${w} 初期テーマは自動`, home.themeMode === "auto", `mode=${home.themeMode}`);
  check(`${w} 続けて学習するが出る`, /続けて学習する|続きから始める/.test(home.resume), `resume=${home.resume}`);

  if (kind === "desk") {
    // 1024px 以上は左の縦バー、900/768 はヘッダーの横ナビ（同じ行き先）
    const side = w >= 1024;
    check(`${w} ${side ? "左バーが出る" : "左バーは出ない"}`, home.sidenav === side);
    check(`${w} 下タブは出ない`, home.tabbar === false);
    if (side) {
      check(`${w} 左バーにアイコン`, (await page.locator(".sidenav-ico svg").count()) >= 4);
      check(`${w} 左バーに記録と端末`, home.sideLabels.includes("記録") && home.sideLabels.includes("端末"), home.sideLabels.join("/"));
      check(`${w} ヘッダーの横ナビは出ない`, home.desknav === false);
    } else {
      check(`${w} PCナビが出る`, home.desknav === true);
      check(`${w} PCナビにアイコン`, (await page.locator(".desknav-ico svg").count()) >= 4);
      check(`${w} PCナビに記録と端末`, home.navLabels.includes("記録") && home.navLabels.includes("端末"), home.navLabels.join("/"));
    }
    // 2カラムは 900px から。それ未満は1列のまま（読み幅を守る）
    check(`${w} ホームは${w >= 900 ? 2 : 1}カラム`, home.cols === (w >= 900 ? 2 : 1), `cols=${home.cols}`);
  } else {
    check(`${w} 下タブが出る`, home.tabbar === true);
    check(`${w} PCナビは出ない`, home.desknav === false);
    check(`${w} ホームは1カラム`, home.cols === 1, `cols=${home.cols}`);
  }

  if (kind === "desk") {
    // 記録と端末へ、PC ナビから実際に届くか。端末の見出しは「この端末の記録」。
    // 以前は `|| label === "端末"` で常に真になり、遷移を見ていなかった（監査指摘）。
    const navSel = w >= 1024 ? ".sidenav-link" : ".desknav-link";
    for (const label of ["記録", "端末"]) {
      await page.locator(navSel, { hasText: label }).first().click();
      await page.waitForTimeout(300);
      const head = (await page.locator("main h1, main h2").first().textContent().catch(() => "")) ?? "";
      check(`${w} PCナビから${label}を開ける`, head.includes(label), `head=${head.trim().slice(0, 16)}`);
      await page.locator(navSel, { hasText: "ホーム" }).first().click();
      await page.waitForTimeout(200);
    }

    // テーマ3択が効く
    await page.locator(".icon-btn:visible").last().click();
    await page.waitForTimeout(200);
    // 設定はタブに分かれた。明るさの3択は「表示」タブにある
    await page.getByRole("tab", { name: "画面・音声" }).click();
    await page.waitForTimeout(150);
    const opts = await page.locator(".theme-opt").allTextContents();
    check(`${w} 設定に自動・ダーク・ライト`, opts.length === 3 && opts[0].startsWith("自動"), opts.join("/"));
    const groups = await page.locator(".sheet-group .label").allTextContents();
    check(`${w} 設定に移動が無い`, !groups.some((g) => g.includes("移動")), groups.join("/"));
    await page.locator(".theme-opt", { hasText: "ダーク" }).click();
    await page.waitForTimeout(200);
    const dark = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.locator(".theme-opt", { hasText: "ライト" }).click();
    await page.waitForTimeout(200);
    const light = await page.evaluate(() => document.documentElement.dataset.theme);
    check(`${w} ダークに切り替わる`, dark === "dark", dark);
    check(`${w} ライトに切り替わる`, light === "light", light);
    // ライトでも横溢れ0
    const after = await page.evaluate(() => ({
      docW: document.documentElement.scrollWidth,
      over: [...document.querySelectorAll(".app *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length,
    }));
    check(`${w} ライトでも横溢れ0`, after.docW <= w && after.over === 0, JSON.stringify(after));
    await page.locator(".theme-opt", { hasText: "自動" }).click();
    await page.waitForTimeout(150);
  } else {
    await page.locator(".tab", { hasText: "設定" }).click();
    await page.getByRole("tab", { name: "画面・音声" }).click();
    await page.locator(".theme-opt", { hasText: "ダーク" }).click();
    await page.locator(".theme-opt", { hasText: "自動" }).click();
  }

  const sheet = await page.evaluate(() => {
    const panel = document.querySelector(".sheet-panel");
    const tabs = document.querySelector(".sheet-tabs");
    const r = panel.getBoundingClientRect();
    return {
      left: r.left,
      right: r.right,
      top: r.top,
      bottom: r.bottom,
      docWidth: document.documentElement.scrollWidth,
      tabWidth: tabs.clientWidth,
      tabScrollWidth: tabs.scrollWidth,
    };
  });
  check(`${w} 設定シートが画面内`, sheet.left >= -1 && sheet.right <= w + 1 && sheet.top >= -1 && sheet.bottom <= 901, JSON.stringify(sheet));
  check(`${w} 設定タブの横はみ出し0`, sheet.tabScrollWidth <= sheet.tabWidth + 1 && sheet.docWidth <= w + 1, JSON.stringify(sheet));
  if (kind === "desk") {
    check(`${w} 設定シートは中央`, Math.abs((sheet.left + sheet.right) / 2 - w / 2) <= 1, JSON.stringify(sheet));
  }

  check(`${w} JSエラー0`, errors.length === 0, errors.join(" / "));
  await ctx.close();
}

// PC の左バーを折りたたむとアイコンだけになり、本文が広がる。状態は再読み込み後も残る
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await closeNotice(page);
  const measure = () => page.evaluate(() => {
    const side = document.querySelector(".sidenav");
    const main = document.querySelector("main");
    const toggle = document.querySelector(".sidenav-toggle");
    const sideRect = side.getBoundingClientRect();
    const mainRect = main.getBoundingClientRect();
    const visibleTexts = [...document.querySelectorAll(".sidenav-link .sidenav-text")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 20 && r.height > 5;
    }).length;
    const statusText = document.querySelector(".sidenav-status-text");
    const statusVisible = statusText ? statusText.getBoundingClientRect().width > 20 : false;
    const small = [...document.querySelectorAll(".sidenav button, main button, header button, nav button")].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (r.height < 44 || r.width < 44);
    }).map((b) => (b.getAttribute("aria-label") || b.textContent || "").trim().slice(0, 12));
    const titleEl = document.querySelector(".sidenav-title");
    const icoEl = document.querySelector(".sidenav-link .sidenav-ico");
    const toggleRect = toggle?.getBoundingClientRect();
    const titleRect = titleEl?.getBoundingClientRect();
    const icoRect = icoEl?.getBoundingClientRect();
    return {
      sideW: Math.round(sideRect.width),
      mainW: Math.round(mainRect.width),
      toggleLeftOfTitle: !!(toggleRect && titleRect && toggleRect.right <= titleRect.left + 1),
      toggleAlignedWithIcon: !!(toggleRect && icoRect && Math.abs((toggleRect.left + toggleRect.right) / 2 - (icoRect.left + icoRect.right) / 2) <= 1.5),
      toggleCenterOffset: toggleRect ? Math.round((toggleRect.left + toggleRect.right) / 2 - sideRect.left - sideRect.width / 2) : 999,
      menuTextVisible: visibleTexts,
      icons: document.querySelectorAll(".sidenav-link .sidenav-ico svg").length,
      statusVisible,
      expanded: toggle?.getAttribute("aria-expanded"),
      collapsed: document.querySelector(".app")?.classList.contains("sidenav-collapsed"),
      docW: document.documentElement.scrollWidth,
      over: [...document.querySelectorAll(".app *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length,
      small,
    };
  });
  const before = await measure();
  check("PC 折りたたみ前は左バー240px", before.sideW === 240 && before.menuTextVisible >= 4, JSON.stringify(before));
  check("PC 折りたたみボタンは左端でアイコン列に揃う", before.toggleLeftOfTitle && before.toggleAlignedWithIcon, JSON.stringify(before));
  await page.locator(".sidenav-toggle").click();
  await page.waitForTimeout(200);
  const collapsed = await measure();
  check("PC 折りたたみで左バー72px", collapsed.sideW === 72, JSON.stringify(collapsed));
  check("PC 折りたたみ時もボタンは中央", Math.abs(collapsed.toggleCenterOffset) <= 1, JSON.stringify(collapsed));
  check(
    "PC 折りたたみでアイコンだけ",
    collapsed.collapsed && collapsed.icons >= 4 && collapsed.menuTextVisible === 0 && collapsed.statusVisible === false,
    JSON.stringify(collapsed),
  );
  check("PC 折りたたみで本文が広がる", collapsed.mainW > before.mainW, `before=${before.mainW} after=${collapsed.mainW}`);
  check("PC 折りたたみで横溢れ0", collapsed.docW <= 1440 && collapsed.over === 0, JSON.stringify(collapsed));
  check("PC 折りたたみで44px未満0", collapsed.small.length === 0, collapsed.small.join(","));
  check("PC 折りたたみでaria-expanded=false", collapsed.expanded === "false", collapsed.expanded ?? "");
  await page.locator(".sidenav-link", { hasText: "記録" }).first().click();
  await page.waitForTimeout(300);
  const head = (await page.locator("main h1, main h2").first().textContent().catch(() => "")) ?? "";
  check("PC 折りたたみ中もナビから記録を開ける", head.includes("記録"), `head=${head.trim().slice(0, 16)}`);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await closeNotice(page);
  const reloaded = await measure();
  check(
    "PC 折りたたみ状態が再読み込み後も残る",
    reloaded.sideW === 72 && reloaded.collapsed && reloaded.expanded === "false",
    JSON.stringify(reloaded),
  );
  await page.locator(".sidenav-toggle").click();
  await page.waitForTimeout(200);
  const expanded = await measure();
  check(
    "PC メニューを広げ直せる",
    expanded.sideW === 240 && expanded.menuTextVisible >= 4 && expanded.expanded === "true",
    JSON.stringify(expanded),
  );
  check("PC 折りたたみJSエラー0", errors.length === 0, errors.join(" / "));
  await ctx.close();
}

// 端末がダーク設定のとき、自動はダークになる
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark", locale: "ja-JP" });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.removeItem("tps:theme"));
  await page.reload({ waitUntil: "networkidle" });
  const t = await page.evaluate(() => `${document.documentElement.dataset.theme}/${document.documentElement.dataset.themeMode}`);
  check("自動は端末のダーク設定に従う", t === "dark/auto", t);
  await ctx.close();
}

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);
