/**
 * Jwsi · Loon 每日签到（2026-12-16）
 * 仅访问 https://jarvisai.to；不包含账号凭证。
 * 依据公开 /perks/ 网页：GET perks/api/status，POST perks/api/checkin。
 * 默认诊断，不签到；轮换凭证先保存。网络诊断版本 2026-12-16.2。
 * 详见 Jwsi.md。
 */
(function () {
  "use strict";
  var ORIGIN = "https://jarvisai.to";
  var STORE_KEY = "jarvis_checkin_state_v1", LOCK_KEY = STORE_KEY + "_lock";
  var WEEK_MINUTES = { 1: 5, 2: 13, 3: 21, 4: 29, 5: 37, 6: 45, 0: 53 };
  var ended = false, watchdog = null, lockOwner = "", state = {}, secrets = [];
  var mode = "diagnose", initialToken = "", started = beijing(Date.now()), today = started.date;

  function object(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }
  function text(x) { return typeof x === "string" ? x.trim() : ""; }
  function token(x) { return typeof x === "string" && x.length >= 16 && /^[\x21-\x7e]+$/.test(x) && !/^sk-|填写|在此|YOUR_|PLACEHOLDER/i.test(x); }
  function number(x) { return typeof x === "number" && isFinite(x) && x >= 0; }
  function integer(x) { return number(x) && Math.floor(x) === x; }
  function pad(x) { return ("0" + x).slice(-2); }
  function beijing(ms) {
    var d = new Date(ms + 8 * 3600000);
    return { date: d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()),
      weekday: d.getUTCDay(), minute: d.getUTCHours() * 60 + d.getUTCMinutes() };
  }
  function parse(raw) { try { return typeof raw === "string" ? JSON.parse(raw) : raw; } catch (e) { return null; } }
  function remember(x) { if (typeof x === "string" && x.length >= 8) secrets.push(x); }
  function clean(value) {
    var s = String(value === undefined || value === null ? "" : value);
    secrets.forEach(function (v) { s = s.split(v).join("[凭证已隐藏]"); });
    return s.replace(/Bearer\s+[^\s,;"'<>]+/gi, "Bearer [已隐藏]")
      .replace(/(?:rt_|sk-)[A-Za-z0-9_-]+/g, "[凭证已隐藏]")
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g, "[JWT 已隐藏]")
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[邮箱已隐藏]")
      .replace(/[\r\n\t]+/g, " ").slice(0, 420);
  }
  function log(s) { console.log("[Jwsi 签到] " + clean(s)); }
  function notify(title, message) {
    try { $notification.post("Jwsi", clean(title), clean(message)); }
    catch (e) { log("通知发送失败，请查看日志"); }
  }
  function save() {
    try { return $persistentStore.write(JSON.stringify(state), STORE_KEY) === true; }
    catch (e) { return false; }
  }
  function finish() {
    if (ended) return;
    ended = true;
    if (watchdog !== null) clearTimeout(watchdog);
    try {
      var lock = parse($persistentStore.read(LOCK_KEY));
      if (lockOwner && lock && lock.owner === lockOwner) $persistentStore.write("", LOCK_KEY);
    } catch (e) { /* 锁到期自动失效 */ }
    $done();
  }
  function fail(stage, message) {
    if (ended) return;
    log("失败阶段：" + stage + "；" + message);
    notify("执行失败：" + stage, message);
    finish();
  }
  function acquire() {
    try {
      var lock = parse($persistentStore.read(LOCK_KEY));
      if (object(lock) && typeof lock.expires === "number" && lock.expires > Date.now()) {
        log("已有任务执行中，本次跳过"); finish(); return false;
      }
      lockOwner = Date.now() + "-" + Math.random();
      if (!$persistentStore.write(JSON.stringify({ owner: lockOwner, expires: Date.now() + 75000 }), LOCK_KEY)) {
        fail("执行锁", "无法保存执行标记，未发送请求"); return false;
      }
      lock = parse($persistentStore.read(LOCK_KEY));
      if (!lock || lock.owner !== lockOwner) { log("执行标记变更，本次跳过"); finish(); return false; }
      return true;
    } catch (e) { fail("执行锁", "无法读取或保存执行标记"); return false; }
  }
  function seedTag(s) {
    var a = 2166136261, b = 5381;
    for (var i = 0; i < s.length; i++) {
      a = Math.imul(a ^ s.charCodeAt(i), 16777619) >>> 0;
      b = ((b * 33) ^ s.charCodeAt(i)) >>> 0;
    }
    return s.length + "-" + a.toString(16) + "-" + b.toString(16);
  }
  function argumentsOK() {
    var raw = typeof $argument === "undefined" ? null : $argument;
    var args = raw === null || raw === undefined || raw === "" ? {} : (object(raw) ? raw : parse(raw));
    if (!object(args)) { fail("本地参数", "参数须为 JSON 对象或插件参数对象，见 Jwsi.md"); return false; }
    if (args.mode !== undefined && args.mode !== null) {
      if (args.mode !== "diagnose" && args.mode !== "auto" && args.mode !== "claim") {
        fail("本地参数", "mode 只允许 diagnose、auto 或 claim"); return false;
      }
      mode = args.mode;
    }
    if (args.refresh_token !== undefined && args.refresh_token !== null && args.refresh_token !== "") {
      initialToken = text(args.refresh_token); remember(initialToken);
      if (!token(initialToken)) { fail("本地参数", "请填写网站登录的 Refresh Token，不是 sk- 开头的模型 API Key"); return false; }
    }
    return true;
  }
  function networkError(error, synchronous) {
    // 仅分类，绝不输出原始 error（可能含 URL、请求体或登录凭证）。
    var code = object(error) ? Number(error.code) : NaN;
    var message = typeof error === "string" ? error :
      (error && typeof error.message === "string" ? error.message : "");
    if (synchronous) return "发起请求时异常，请检查 Loon 脚本运行环境";
    if (code === -1001 || /timed?\s*out|timeout|超时/i.test(message)) return "请求超时";
    if (code === -1003 || code === -1006 || /dns|resolve|找不到.*主机|域名.*解析/i.test(message)) return "DNS 解析失败";
    if ((code <= -1200 && code >= -1206) || /tls|ssl|certificate|证书|安全连接/i.test(message)) return "TLS/证书连接失败";
    if (code === -1009 || /offline|not connected|网络未连接/i.test(message)) return "网络未连接";
    if (code === -1004 || code === -1005 || /connect|connection|连接失败|连接.*断开/i.test(message)) return "连接失败或中断";
    return "未识别的网络错误，请检查 Loon 请求记录和当前节点";
  }
  function detail(r) {
    var s = "HTTP " + (r.status || "无状态码");
    // 不输出原始响应、任意 error/message 或请求头。
    if (object(r.json) && typeof r.json.code === "string" && /^[A-Z0-9_]{1,80}$/.test(r.json.code)) s += "，code=" + r.json.code;
    if (r.error) s += "，" + r.networkError;
    if (!r.hasBody) s += "，未收到响应正文";
    else if (!object(r.json)) s += "，非 JSON 响应" + (r.challenge ? "（疑似网站验证页）" : "");
    if (r.status === 401) s += "，请在网页重新登录，并更新 Loon 中的 Refresh Token";
    if (r.status === 403) s += "，网站拒绝访问，请先在浏览器检查账号及验证状态";
    if (r.status === 429) s += "，请求受限，本次不重试";
    return s;
  }
  function request(stage, method, path, body, accessToken, callback) {
    if (ended) return;
    var headers = { Accept: "application/json", Origin: ORIGIN, Referer: ORIGIN + "/perks/" };
    if (accessToken) headers.Authorization = "Bearer " + accessToken;
    if (body !== null) headers["Content-Type"] = "application/json";
    var options = { url: ORIGIN + path, headers: headers, timeout: 15000 };
    if (body !== null) options.body = JSON.stringify(body);
    var called = false;
    function handler(error, response, raw, synchronous) {
      if (ended || called) return;
      called = true;
      var r = { error: !!error, status: Number(response && (response.status || response.statusCode)) || 0,
        json: parse(raw), networkError: error ? networkError(error, synchronous) : "",
        hasBody: raw !== undefined && raw !== null && raw !== "",
        challenge: typeof raw === "string" && /cloudflare|turnstile|captcha|just a moment/i.test(raw) };
      log(stage + "：" + detail(r));
      try { callback(r); } catch (e) { fail(stage, "响应处理异常，未输出原始内容"); }
    }
    try {
      if (method === "POST") $httpClient.post(options, handler);
      else $httpClient.get(options, handler);
    } catch (e) { handler(e, null, null, true); }
  }
  function ok(r) { return !r.error && r.status >= 200 && r.status < 300 && object(r.json) && !r.json.error && r.json.success !== false; }
  function statusData(r) {
    if (!ok(r)) return null;
    var d = r.json, c = d.checkin;
    if (!object(d.user) || typeof d.user.banned !== "boolean" || !object(c) || typeof c.done !== "boolean" ||
      !number(c.amount) || !integer(c.streak) || typeof c.today !== "string" || !/^\d{8}$/.test(c.today)) return null;
    return d;
  }
  function sameDay(d) {
    return beijing(Date.now()).date === today && d.checkin.today === today.replace(/-/g, "");
  }
  function markDone(d, result) {
    if (!sameDay(d)) { fail("日期核对", "服务端日期与本次北京时间日期不一致，未记录成功，请稍后重新查询"); return; }
    state.doneDate = today;
    if (!save()) { fail("保存结果", "服务器确认今日已签，但本地结果保存失败，请先在网页核对"); return; }
    var message = "日期：" + today + "；连续 " + d.checkin.streak + " 天";
    var title = "今日签到已核验";
    if (result && result.capped === true && result.amount === 0) {
      title = "今日签到已核验 · 额度达上限";
      message += "；本次到账 $0.00，连签照算";
      if (number(result.cap)) message += "；签到积攒上限 $" + result.cap.toFixed(2);
    } else if (result) {
      message += "；本次到账 $" + result.amount.toFixed(2);
      if (result.capped === true) message += "（受签到积攒上限限制）";
    }
    notify(title, message);
    finish();
  }
  function submit(accessToken) {
    if (beijing(Date.now()).date !== today) { fail("日期核对", "日期已变更，本次未提交签到"); return; }
    request("提交签到", "POST", "/perks/api/checkin", null, accessToken, function (r) {
      var result = ok(r) && number(r.json.amount) && integer(r.json.streak) &&
        (r.json.capped === undefined || typeof r.json.capped === "boolean") ? r.json : null;
      log("提交后查询状态确认；不会在本次任务中重复 POST");
      request("签到后核验", "GET", "/perks/api/status", null, accessToken, function (v) {
        var d = statusData(v);
        if (d && !d.user.banned && d.checkin.done === true) { markDone(d, result); return; }
        fail("签到后核验", "尚未确认今日已签，请在网页核对；提交：" + detail(r) + "；复查：" + detail(v));
      });
    });
  }
  function checkStatus(accessToken) {
    request("查询签到", "GET", "/perks/api/status", null, accessToken, function (r) {
      var d = statusData(r);
      if (!d) { fail("查询签到", "响应结构不符合当前网页接口，未提交签到。" + detail(r)); return; }
      if (!sameDay(d)) { fail("日期核对", "服务端日期与本次北京时间日期不一致，未提交签到，请稍后再试"); return; }
      if (d.user.banned) { fail("账号状态", "网站显示账号已停用，未提交签到；请在网页检查"); return; }
      if (d.checkin.done) { markDone(d, null); return; }
      if (mode === "diagnose") {
        notify("诊断成功 · 未提交签到", "当前连签 " + d.checkin.streak + " 天；网页显示今日签到额度 $" + d.checkin.amount.toFixed(2) + "，实际到账受积攒上限影响。可切 auto 定时，或运行 Jwsi-claim 手动签到。");
        finish(); return;
      }
      // amount 为 0 也可能需要签到以保持连签，不能以余额已满为由跳过。
      submit(accessToken);
    });
  }
  function refresh() {
    var rt = text(state.refreshToken);
    if (!token(rt)) { fail("读取凭证", "请在 Loon 本地填写 refresh_token；不能用模型 API Key"); return; }
    remember(rt);
    request("刷新登录", "POST", "/api/v1/auth/refresh", { refresh_token: rt }, null, function (r) {
      var data = ok(r) && r.json.code === 0 && object(r.json.data) ? r.json.data : null;
      if (!data || data.success === false) {
        fail("刷新登录", detail(r) + (r.error && !r.status ? "；尚未取得 HTTP 响应，先检查网络连接及当前节点" : "；请检查网页登录状态，必要时重新授权")); return;
      }
      remember(data.refresh_token); remember(data.access_token);
      if (!token(data.refresh_token)) { fail("刷新登录", "缺少有效的轮换 Refresh Token，未继续签到"); return; }
      state.refreshToken = text(data.refresh_token);
      if (!save()) { fail("保存轮换凭证", "新凭证未保存，已停止；请检查存储并在网页重新授权"); return; }
      if (!token(data.access_token)) { fail("刷新登录", "缺少有效 Access Token；已保存轮换 Refresh Token"); return; }
      checkStatus(text(data.access_token));
    });
  }
  function main() {
    if (!argumentsOK() || !acquire()) return;
    var raw;
    try { raw = $persistentStore.read(STORE_KEY); }
    catch (e) { fail("读取状态", "本地存储读取失败，未发请求"); return; }
    if (raw) {
      state = parse(raw);
      if (!object(state)) { fail("读取状态", "本地状态损坏，请先保留凭证，不要盲目清空存储"); return; }
    }
    remember(state.refreshToken);
    var importing = initialToken && (state.seedTag !== seedTag(initialToken) || !token(state.refreshToken));
    if (mode !== "diagnose" && state.doneDate === today && !importing) {
      log("今日已签（本地记录），不发请求"); finish(); return;
    }
    if (mode === "auto" && (started.minute > 59 || started.minute < WEEK_MINUTES[started.weekday])) {
      log("当前不在自动签到窗口；白天补签请运行 Jwsi-claim"); finish(); return;
    }
    if (importing) {
      state = { refreshToken: initialToken, seedTag: seedTag(initialToken) };
      if (!save()) { fail("导入凭证", "无法保存初始凭证，未发请求"); return; }
    }
    refresh();
  }
  watchdog = setTimeout(function () { fail("总执行时限", "65秒内未完成；下次先查状态，不会直接重复提交"); }, 65000);
  try { main(); } catch (e) { fail("脚本初始化", "发生异常，未输出原始内容"); }
})();
