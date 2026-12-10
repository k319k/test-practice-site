// 最初の描画前にテーマを決める（読み込み中の画面がちらつかないように）。
// CSP は script-src 'self' なので、インラインではなくこの外部ファイルで行う。
(function () {
  var t = "dark";
  try {
    var saved = localStorage.getItem("tps:theme");
    if (saved === "light" || saved === "dark") t = saved;
  } catch (e) {}
  document.documentElement.dataset.theme = t;
  document.documentElement.style.colorScheme = t;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t === "light" ? "#f8fafc" : "#020617");
})();
