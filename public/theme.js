// 最初の描画前にテーマを決める（読み込み中の画面がちらつかないように）。
// CSP は script-src 'self' なので、インラインではなくこの外部ファイルで行う。
// 既定は「自動」＝端末のダーク／ライト設定に従う。
(function () {
  var mode = "auto";
  try {
    var saved = localStorage.getItem("tps:theme");
    if (saved === "light" || saved === "dark" || saved === "auto") mode = saved;
  } catch (e) {}
  var theme = mode;
  if (mode === "auto") {
    try {
      theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch (e) {
      theme = "light";
    }
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.style.colorScheme = theme;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f8fafc" : "#020617");
})();
