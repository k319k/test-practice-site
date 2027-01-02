/**
 * 画面と URL の対応。画面は1枚のクライアントアプリのままなので、
 * ここでパスを決めて history に積む（Void のページルーターは使わない）。
 */
export type RouteName =
  | "home"
  | "setup"
  | "quiz"
  | "result"
  | "progress"
  | "devices"
  | "email"
  | "login"
  | "teacher"
  | "ranking"
  | "mytests"
  | "books";

export interface Route {
  name: RouteName;
  bookId?: string;
}

const PATHS: Record<RouteName, string> = {
  home: "/",
  setup: "/setup",
  quiz: "/quiz",
  result: "/result",
  progress: "/progress",
  devices: "/devices",
  email: "/email",
  login: "/login",
  teacher: "/teacher",
  ranking: "/ranking",
  mytests: "/my",
  books: "/books",
};

const TITLES: Record<RouteName, string | null> = {
  home: null,
  setup: "セットの設定",
  quiz: "学習中",
  result: "結果",
  progress: "記録",
  devices: "この端末の記録",
  email: "個人メールの登録",
  login: "ログイン",
  teacher: "教員",
  ranking: "ランキング",
  mytests: "自作テスト",
  books: "教材一覧",
};

/** 画面から URL を作る。セット設定の教材はクエリに載せる */
export function routePath(r: Route): string {
  const base = PATHS[r.name] ?? "/";
  if (r.name === "setup" && r.bookId) return `${base}?book=${encodeURIComponent(r.bookId)}`;
  return base;
}

/** URL から画面を決める。知らないパス・状態を持てない画面はホームに寄せる */
export function parsePath(pathname: string, search = ""): Route {
  const p = pathname.replace(/\/+$/, "") || "/";
  switch (p) {
    case "/":
      return { name: "home" };
    case "/setup": {
      const book = new URLSearchParams(search).get("book");
      return book ? { name: "setup", bookId: book } : { name: "home" };
    }
    case "/progress":
      return { name: "progress" };
    case "/devices":
      return { name: "devices" };
    case "/email":
      return { name: "email" };
    case "/login":
      return { name: "login" };
    case "/teacher":
      return { name: "teacher" };
    case "/ranking":
      return { name: "ranking" };
    case "/my":
      return { name: "mytests" };
    case "/books":
      return { name: "books" };
    // 出題中・結果は端末の状態が要る。直接開いたときはホームへ
    case "/quiz":
    case "/result":
    default:
      return { name: "home" };
  }
}

export function routeTitle(r: Route): string {
  const t = TITLES[r.name];
  return t ? `${t} | テスト等練習サイト` : "テスト等練習サイト";
}
