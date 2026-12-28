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
  if (
    typeof path !== "string" ||
    path.indexOf("/api/") !== 0 ||
    path.indexOf("#") !== -1 ||
    /[\\\r\n]/.test(path) ||
    /(?:^|\/)\.\.(?:\/|\?|$)/.test(path)
  ) {
    throw new Error("中継できないAPIパスです");
  }
  var target = appUrl + path.slice(1);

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

  if (path.split("?")[0] === "/api/auth/school") {
    if (method !== "POST") {
      throw new Error("学校アカウント認証はPOSTのみです");
    }
    // 「実行ユーザー: 自分」で配信する場合、利用者ごとの OAuth 同意画面
    // （未確認アプリの警告）を出さずに済む。GAS がアクセス中の学校メールを
    // 共有秘密付きで Worker の /api/auth/gas に渡す。
    var bridgeSecret = PropertiesService.getScriptProperties().getProperty("BRIDGE_SECRET");
    if (bridgeSecret) {
      var email = Session.getActiveUser().getEmail();
      if (!email) {
        throw new Error("学校アカウントのメールアドレスを取得できませんでした");
      }
      target = appUrl + "api/auth/gas";
      headers["X-GAS-Secret"] = bridgeSecret;
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({ email: email });
    } else {
      var identityToken = ScriptApp.getIdentityToken();
      if (!identityToken) {
        throw new Error("学校アカウントのIDトークンを取得できませんでした");
      }
      headers.Authorization = "Bearer " + identityToken;
    }
  }

  var options = {
    method: method.toLowerCase(),
    headers: headers,
    muteHttpExceptions: true,
    followRedirects: false,
  };
  if (body !== null && body !== undefined) options.payload = body;

  var response = UrlFetchApp.fetch(target, options);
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
  // Apps Script の V8 には Web API の URL が無いため、文字列で検証する。
  // コピペで付いた引用符・空白（全角・改行・ゼロ幅）・大文字の HTTPS・
  // スキーム省略（inkstudy.app）も受け入れる。
  var text = String(configuredUrl)
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/^[\s\u3000"']+|[\s\u3000"']+$/g, "");
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(text)) text = "https://" + text;
  var match = text.match(
    /^https:\/\/(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*)(?::(\d{1,5}))?\/?$/i
  );
  if (!match) {
    throw new Error("スクリプトプロパティ APP_URL のURLが正しくありません（https://inkstudy.app のように設定してください）");
  }
  var port = match[2];
  if (port && (Number(port) < 1 || Number(port) > 65535)) {
    throw new Error("スクリプトプロパティ APP_URL のURLが正しくありません（例: https://inkstudy.app）");
  }
  var origin = "https://" + match[1].toLowerCase() + (port ? ":" + port : "");
  return origin + "/";
}

function inlineAssets(html, appUrl) {
  var appOrigin = appUrl.replace(/\/$/, "");
  html = html.replace(/<link\b([^>]*)>/gi, function (tag, attributes) {
    var rel = getAttribute(attributes, "rel");
    if (rel && rel.toLowerCase() === "stylesheet") {
      var href = getAttribute(attributes, "href");
      if (!href) throw new Error("画面のスタイルシートURLがありません");
      var css = fetchAppAsset(href, appUrl, appOrigin);
      if (css === null) return "";
      return "<style>" + css.replace(/<\/style/gi, "<\\/style") + "</style>";
    }
    // 画像・接続先などの外部リンクをブラウザーに残さない。
    return "";
  });

  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, function (tag, attributes, contents) {
    var src = getAttribute(attributes, "src");
    if (!src) return tag;
    var script = fetchAppAsset(src, appUrl, appOrigin);
    if (script === null) return "";
    var inlineAttributes = attributes.replace(/\s(?:src|crossorigin|integrity|referrerpolicy|nonce)(?=\s|=|$)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, "");
    // type="module" は残す。インラインの module スクリプトは自動で遅延実行され、
    // defer を付けた classic スクリプトにすると #root より先に動いて画面が空になる。
    return "<script" + inlineAttributes + ">" + script.replace(/<\/script/gi, "<\\/script") + "</script>";
  });
  return html;
}

function fetchAppAsset(assetPath, appUrl, appOrigin) {
  if (typeof assetPath !== "string" || !assetPath || /[\\\r\n]/.test(assetPath)) {
    throw new Error("画面に不正な資産URLがあります");
  }
  var assetUrl;
  if (assetPath.indexOf("//") === 0) {
    assetUrl = "https:" + assetPath;
  } else if (/^https:\/\//.test(assetPath)) {
    assetUrl = assetPath;
  } else if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(assetPath)) {
    // data: や blob: など、画面の資産として取得しないスキーム。
    return null;
  } else if (assetPath.charAt(0) === "/") {
    assetUrl = appOrigin + assetPath;
  } else {
    assetUrl = appUrl + assetPath;
  }
  if (assetUrl.indexOf(appOrigin + "/") !== 0) {
    // Cloudflare Web Analytics の beacon など、配信元がHTMLへ自動挿入する外部資産は
    // GASが取得も読み込みもしない（タグごと外す）。
    return null;
  }
  var response = UrlFetchApp.fetch(assetUrl, {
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
