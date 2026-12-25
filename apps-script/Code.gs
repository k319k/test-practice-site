function doGet() {
  var appUrl = getAppUrl();
  var response = UrlFetchApp.fetch(appUrl + "gas-app/index.html", {
    followRedirects: true,
    muteHttpExceptions: true,
  });
  if (response.getResponseCode() !== 200) {
    throw new Error("APP_URL の画面を取得できませんでした（HTTP " + response.getResponseCode() + "）");
  }

  var template = HtmlService.createTemplateFromFile("Index");
  template.appHtml = inlineAssets(response.getContentText(), appUrl);
  return template.evaluate().setTitle("テスト等練習サイト");
}

/**
 * HtmlService 画面から呼び出すAPI中継。APIの認証・権限判断はWorkerに委ねる。
 * セッションCookieはユーザー単位のプロパティにのみ保持し、ブラウザーには公開しない。
 */
function call(path, request) {
  var appUrl = getAppUrl();
  if (typeof path !== "string" || path.indexOf("/") !== 0 || path.indexOf("//") === 0 || /[\\\r\n]/.test(path)) {
    throw new Error("中継できないAPIパスです");
  }
  var target = new URL(path, appUrl);
  if (
    target.origin !== new URL(appUrl).origin ||
    target.pathname.indexOf("/api/") !== 0 ||
    target.hash
  ) {
    throw new Error("中継できないAPIパスです");
  }

  if (!request || typeof request !== "object") {
    throw new Error("APIリクエストの形式が正しくありません");
  }
  var method = String(request.method || "GET").toUpperCase();
  if (["GET", "POST", "PUT", "DELETE"].indexOf(method) === -1) {
    throw new Error("中継できないHTTPメソッドです");
  }
  var body = request.body;
  if (body !== null && body !== undefined && typeof body !== "string") {
    throw new Error("APIリクエスト本文の形式が正しくありません");
  }
  if (method === "GET" && body) {
    throw new Error("GETリクエストに本文は指定できません");
  }
  if (body && body.length > 256 * 1024) {
    throw new Error("APIリクエストが大きすぎます");
  }

  var headers = { Accept: "application/json" };
  if (body !== null && body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  var forwardedHeaders = request.headers || {};
  if (typeof forwardedHeaders["X-CSRF"] === "string") {
    headers["X-CSRF"] = forwardedHeaders["X-CSRF"];
  }

  var properties = PropertiesService.getUserProperties();
  var cookie = getSessionCookie(properties);
  if (cookie) headers.Cookie = cookie;

  if (target.pathname === "/api/auth/school") {
    if (method !== "POST") {
      throw new Error("学校アカウント認証はPOSTのみです");
    }
    var identityToken = ScriptApp.getIdentityToken();
    if (!identityToken) {
      throw new Error("学校アカウントのIDトークンを取得できませんでした");
    }
    headers.Authorization = "Bearer " + identityToken;
  }

  var options = {
    method: method.toLowerCase(),
    headers: headers,
    muteHttpExceptions: true,
    followRedirects: false,
  };
  if (body !== null && body !== undefined) options.payload = body;

  var response = UrlFetchApp.fetch(target.toString(), options);
  updateSessionCookies(properties, response);
  return {
    status: response.getResponseCode(),
    body: response.getContentText(),
  };
}

function getAppUrl() {
  var configuredUrl = PropertiesService.getScriptProperties().getProperty("APP_URL");
  if (!configuredUrl) {
    throw new Error("スクリプトプロパティ APP_URL にサイトのHTTPS URLを設定してください");
  }
  var parsed;
  try {
    parsed = new URL(configuredUrl);
  } catch (error) {
    throw new Error("スクリプトプロパティ APP_URL のURLが正しくありません");
  }
  if (
    parsed.protocol !== "https:" ||
    !parsed.host ||
    parsed.username ||
    parsed.password ||
    (parsed.pathname !== "/" && parsed.pathname !== "") ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error("APP_URL にはHTTPSのサイトルートを設定してください");
  }
  return parsed.origin + "/";
}

function inlineAssets(html, appUrl) {
  var appOrigin = new URL(appUrl).origin;
  html = html.replace(/<link\b([^>]*)>/gi, function (tag, attributes) {
    var rel = getAttribute(attributes, "rel");
    if (rel && rel.toLowerCase() === "stylesheet") {
      var href = getAttribute(attributes, "href");
      if (!href) throw new Error("画面のスタイルシートURLがありません");
      var css = fetchAppAsset(href, appUrl, appOrigin);
      return "<style>" + css.replace(/<\/style/gi, "<\\/style") + "</style>";
    }
    // 画像・接続先などの外部リンクをブラウザーに残さない。
    return "";
  });

  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, function (tag, attributes, contents) {
    var src = getAttribute(attributes, "src");
    if (!src) return tag;
    var script = fetchAppAsset(src, appUrl, appOrigin);
    var inlineAttributes = attributes.replace(/\s(?:src|crossorigin|integrity|referrerpolicy|nonce)(?=\s|=|$)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, "");
    if (getAttribute(attributes, "type") === "module") {
      inlineAttributes = inlineAttributes.replace(/\stype\s*=\s*(?:"module"|'module'|module)/i, "") + " defer";
    }
    return "<script" + inlineAttributes + ">" + script.replace(/<\/script/gi, "<\\/script") + "</script>";
  });
  return html;
}

function fetchAppAsset(assetPath, appUrl, appOrigin) {
  var assetUrl;
  try {
    assetUrl = new URL(assetPath, appUrl);
  } catch (error) {
    throw new Error("画面に不正な資産URLがあります");
  }
  if (assetUrl.protocol !== "https:" || assetUrl.origin !== appOrigin || assetUrl.username || assetUrl.password) {
    throw new Error("APP_URL と異なる配信元の資産は読み込めません");
  }
  var response = UrlFetchApp.fetch(assetUrl.toString(), {
    followRedirects: false,
    muteHttpExceptions: true,
  });
  if (response.getResponseCode() !== 200) {
    throw new Error("画面の資産を取得できませんでした（HTTP " + response.getResponseCode() + "）");
  }
  return response.getContentText();
}

function getAttribute(attributes, name) {
  var expression = new RegExp("\\b" + name + "\\s*=\\s*(['\"])(.*?)\\1", "i");
  var match = attributes.match(expression);
  return match ? match[2].replace(/&amp;/g, "&") : null;
}

function getSessionCookie(properties) {
  var names = ["__Host-tps_session", "__Host-tps_csrf", "tps_session", "tps_csrf"];
  var values = [];
  names.forEach(function (name) {
    var value = properties.getProperty("cookie:" + name);
    if (value) values.push(name + "=" + value);
  });
  return values.join("; ");
}

function updateSessionCookies(properties, response) {
  var responseHeaders = response.getAllHeaders();
  var setCookie = null;
  Object.keys(responseHeaders).forEach(function (name) {
    if (name.toLowerCase() === "set-cookie") setCookie = responseHeaders[name];
  });
  if (!setCookie) return;
  var values = Array.isArray(setCookie) ? setCookie : [String(setCookie)];
  values.forEach(function (header) {
    var text = String(header);
    var cookies = text.split(/,(?=\s*(?:__Host-)?tps_(?:session|csrf)=)/i);
    cookies.forEach(function (cookie) {
      var match = cookie.match(/^\s*((?:__Host-)?tps_(?:session|csrf))=([^;,\s]*)/i);
      if (!match) return;
      var name = match[1];
      var maxAge = cookie.match(/(?:^|;)\s*Max-Age\s*=\s*(-?\d+)/i);
      if (maxAge && Number(maxAge[1]) === 0) {
        properties.deleteProperty("cookie:" + name);
      } else {
        properties.setProperty("cookie:" + name, match[2]);
      }
      // A response switches between secure and local cookie names; do not retain the old variant.
      properties.deleteProperty("cookie:" + (name.indexOf("__Host-") === 0 ? name.slice(7) : "__Host-" + name));
    });
  });
}
