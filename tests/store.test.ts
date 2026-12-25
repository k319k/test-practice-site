import { describe, expect, it, vi } from "vitest";
import { adoptUser, bumpDaily, DEFAULT_SETTINGS, loadData } from "../src/lib/store";
import { AppData, AnswerEvent } from "../src/lib/types";

function empty(partial: Partial<AppData> = {}): AppData {
  return {
    guestId: "g",
    userId: null,
    user: null,
    progress: {},
    daily: {},
    queue: [],
    activeSession: null,
    settings: { ...DEFAULT_SETTINGS },
    stars: {},
    lastBookId: null,
    deadlinePlans: {},
    ...partial,
  };
}

describe("設定データの整理", () => {
  it("古い端末データのプリセットを無視し、個別設定は引き継ぐ", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => JSON.stringify({ presets: [{ id: "old", name: "旧設定", settings: {} }], settings: { sound: false } }),
    });
    try {
      const data = loadData();
      expect(data.settings.sound).toBe(false);
      expect(data).not.toHaveProperty("presets");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

const ev = (ms: number, mode: AnswerEvent["mode"] = "choice", correct = true): AnswerEvent => ({
  eventId: crypto.randomUUID(),
  itemId: "1",
  bookId: "3-1",
  dir: "fwd",
  mode,
  correct,
  ms,
  retry: false,
  clientAt: Date.parse("2026-12-09T10:00:00Z"),
});

describe("端末内データの引き継ぎ防止（設計書 8.5）", () => {
  it("前回と同じ利用者なら何も消さない", () => {
    const d = empty({ userId: "u1", progress: { a: {} as never }, queue: [ev(3000)] });
    expect(adoptUser(d, "u1")).toBe(false);
    expect(d.queue).toHaveLength(1);
    expect(Object.keys(d.progress)).toHaveLength(1);
  });

  it("別の利用者なら、前の人の未送信キューと進行中セットを消す", () => {
    const d = empty({
      userId: "u1",
      queue: [ev(3000)],
      activeSession: { bookId: "3-1", size: 10, dir: "fwd", typedEnabled: true, savedAt: 0, servedIds: ["1"], retries: [], retryCount: {}, extended: 0, records: [] },
      progress: { a: {} as never },
      daily: { "2026-12-09": { cntSelf: 0, cntChoice: 1, cntTyped: 0, cntRanked: 1, discarded: 0, sumMs: 3000, studySec: 3 } },
    });
    expect(adoptUser(d, "u2")).toBe(true);
    expect(d.userId).toBe("u2");
    expect(d.queue).toHaveLength(0);
    expect(d.activeSession).toBeNull();
    expect(d.progress).toEqual({});
    expect(d.daily).toEqual({});
  });

  it("ゲスト（未ログイン）のデータも、別の人がログインしたら消す", () => {
    const d = empty({ userId: null, queue: [ev(3000)] });
    expect(adoptUser(d, "u9")).toBe(true);
    expect(d.queue).toHaveLength(0);
  });
});

describe("日次の記録（設計書 5.8 / R2）", () => {
  it("1.2秒未満の選択式は破棄として数え、学習回数に入れない", () => {
    const d = empty();
    bumpDaily(d, ev(900, "choice"));
    const day = d.daily["2026-12-09"];
    expect(day.discarded).toBe(1);
    expect(day.cntChoice).toBe(0);
  });

  it("書き込み型は1.2秒未満でも破棄しない（時間を評価に使わない）", () => {
    const d = empty();
    bumpDaily(d, ev(900, "writing"));
    const day = d.daily["2026-12-09"];
    expect(day.discarded).toBe(0);
    expect(day.cntSelf).toBe(1);
  });
});
