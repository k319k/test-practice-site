function doGet() {
  var appUrl = PropertiesService.getScriptProperties().getProperty("APP_URL");
  if (!appUrl || !/^https:\/\//i.test(appUrl)) {
    throw new Error("スクリプトプロパティ APP_URL にサイトのHTTPS URLを設定してください");
  }
  var template = HtmlService.createTemplateFromFile("Index");
  template.appUrl = appUrl;
  return template.evaluate().setTitle("テスト等練習サイト");
}

/** HtmlService の親画面から呼び出し、学校アカウントのIDトークンを返す。 */
function getSchoolIdentityToken() {
  var token = ScriptApp.getIdentityToken();
  if (!token) {
    throw new Error("学校アカウントのIDトークンを取得できませんでした");
  }
  return token;
}
