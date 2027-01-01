// 画面テスト共通の補助。未読のお知らせポップアップが開いていれば閉じる。
export async function dismissNotices(page) {
  try {
    await page.waitForSelector(".notice-popup", { state: "visible", timeout: 1500 }).catch(() => {});
    for (let i = 0; i < 2; i++) {
      if (!(await page.locator(".notice-popup .btn").count())) break;
      await page.locator(".notice-popup .btn").click();
      await page.waitForSelector(".notice-popup", { state: "detached", timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(150);
    }
  } catch {
    // 画面遷移中などで操作できないときは無視する
  }
}
