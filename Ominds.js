/**
 * Ominds · Loon 每日领取（2026-12-16）
 * 仅访问 https://openminds.one；不包含账号凭证。
 * 参考本站公开 /claim/ 网页：GET claim/api/status，POST claim/api/daily。
 * 默认诊断，不提交领取；刷新后的凭证优先保存。详见 Ominds.md。
 */
(function () {
  "use strict";
  var ORIGIN = "https://openminds.one";
  var STORE_KEY = "openminds_daily_state_v1", LOCK_KEY = STORE_KEY + "_lock";
  var WEEK_MINUTES = { 1: 5, 2: 13, 3: 21, 4: 29, 5: 37, 6: 45, 0: 53 };
  var ended = false, watchdog = null, lockOwner = "", state = {}, secrets = [];
  var mode = "diagnose", initialToken = "", started = beijing(Date.now()), today = started.date;

  function object(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }
  function text(x) { return typeof x === "string" ? x.trim() : ""; }
  function token(x) { return typeof x === "string" && x.length >= 16 && /^[\x21-\x7e]+$/.test(x) && !/^sk-|填写|在此|YOUR_|PLACEHOLDER/i.test(x); }
  function number(x) { return typeof x === "number" && isFinite(x) && x >= 0; }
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
  function log(s) { console.log("[Ominds 每日领取] " + clean(s)); }
  function notify(title, message) {
    try { $notification.post("Ominds", clean(title), clean(message)); }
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
    if (!object(args)) { fail("本地参数", "参数须为 JSON 对象或插件参数对象，见 Ominds.md"); return false; }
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
  function detail(r) {
    var s = "HTTP " + (r.status || "无状态码");
    // 只保留服务端错误代码，不输出响应正文或任意 message，避免包含凭证。
    if (object(r.json) && typeof r.json.code === "string" && /^[A-Z0-9_]{1,80}$/.test(r.json.code)) s += "，code=" + r.json.code;
    if (r.error) s += "，网络错误";
    if (!object(r.json)) s += "，非 JSON 响应（可能是网站验证页）";
    if (r.status === 401) s += "，请在网页重新登录，并更新 Loon 中的 Refresh Token";
    if (r.status === 403) s += "，网站拒绝访问，请先在浏览器检查账号及验证状态";
    if (r.status === 429) s += "，请求受限，本次不重试";
    return s;
  }
  function request(stage, method, path, body, accessToken, callback) {
    if (ended) return;
    var headers = { Accept: "application/json", Origin: ORIGIN, Referer: ORIGIN + "/claim/" };
    if (accessToken) headers.Authorization = "Bearer " + accessToken;
    if (body !== null) headers["Content-Type"] = "application/json";
    var options = { url: ORIGIN + path, headers: headers, timeout: 15000 };
    if (body !== null) options.body = JSON.stringify(body);
    var called = false;
    function handler(error, response, raw) {
      if (ended || called) return;
      called = true;
      var r = { error: !!error, status: Number(response && (response.status || response.statusCode)) || 0, json: parse(raw) };
      log(stage + "：" + detail(r));
      try { callback(r); } catch (e) { fail(stage, "响应处理异常，未输出原始内容"); }
    }
    try {
      if (method === "POST") $httpClient.post(options, handler);
      else $httpClient.get(options, handler);
    } catch (e) {
      // 同异步失败统一走回调，领取请求若不明确仍只查状态，不重提。
      handler(true, null, null);
    }
  }
  function ok(r) { return !r.error && r.status >= 200 && r.status < 300 && object(r.json); }
  function statusData(r) {
    if (!ok(r)) return null;
    var d = r.json;
    if (typeof d.enabled !== "boolean" || typeof d.claimed_today !== "boolean" ||
      !number(d.available) || !number(d.target_usd) || !number(d.balance)) return null;
    return d;
  }
  function markDone(d, amount) {
    // 状态没有日期字段，跨北京时间午夜时不把不确定的结果记到任一天。
    if (beijing(Date.now()).date !== today) { fail("日期边界", "执行跨过北京时间午夜，请稍后重新查询领取状态"); return; }
    state.doneDate = today;
    if (!save()) { fail("保存结果", "服务器确认今日已领，但本地结果保存失败，请勿反复手动提交"); return; }
    var message = "日期：" + today + "；今日已领取；目标额度 $" + d.target_usd.toFixed(2);
    if (number(amount)) message += "；本次补入 $" + amount.toFixed(2);
    notify("今日领取已核验", message);
    finish();
  }
  function submit(accessToken) {
    if (beijing(Date.now()).date !== today) { fail("日期边界", "日期已变更，本次未提交领取"); return; }
    request("提交每日领取", "POST", "/claim/api/daily", null, accessToken, function (r) {
      var amount = ok(r) && number(r.json.amount) ? r.json.amount : null;
      log("提交后查询状态确认；不会在本次任务中重复 POST");
      request("领取后核验", "GET", "/claim/api/status", null, accessToken, function (v) {
        var d = statusData(v);
        if (d && d.claimed_today === true) { markDone(d, amount); return; }
        fail("领取后核验", "尚未确认今日已领，请在网页核对；提交：" + detail(r) + "；复查：" + detail(v));
      });
    });
  }
  function checkStatus(accessToken) {
    request("查询每日领取", "GET", "/claim/api/status", null, accessToken, function (r) {
      var d = statusData(r);
      if (!d) { fail("查询每日领取", "响应结构不符合当前网页接口，未提交领取。" + detail(r)); return; }
      if (d.claimed_today) { markDone(d, null); return; }
      if (!d.enabled) { notify("每日领取暂停中", "本次未提交领取"); finish(); return; }
      if (d.available < 0.01) { notify("当前余额已满", "可领不足 $0.01，未提交、未标记今日已领"); finish(); return; }
      if (mode === "diagnose") {
        notify("诊断成功 · 未提交领取", "可补入 $" + d.available.toFixed(2) + "；目标 $" + d.target_usd.toFixed(2) + "。可切 auto 定时，或用 claim 手动补领。");
        finish(); return;
      }
      submit(accessToken);
    });
  }
  function refresh() {
    var rt = text(state.refreshToken);
    if (!token(rt)) { fail("读取凭证", "请在 Loon 本地填写 refresh_token；不能用模型 API Key"); return; }
    remember(rt);
    request("刷新登录", "POST", "/api/v1/auth/refresh", { refresh_token: rt }, null, function (r) {
      var data = ok(r) && r.json.code === 0 && r.json.success !== false && object(r.json.data) ? r.json.data : null;
      if (!data || data.success === false) { fail("刷新登录", detail(r) + "；请检查网页登录状态，必要时重新授权"); return; }
      remember(data.refresh_token); remember(data.access_token);
      if (!token(data.refresh_token)) { fail("刷新登录", "缺少有效的轮换 Refresh Token，未继续领取"); return; }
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
    // 更新凭证时允许先刷新/诊断，不能被旧账号当天完成标记阻挡。
    if (mode !== "diagnose" && state.doneDate === today && !importing) {
      log("今日已领（本地记录），不发请求"); finish(); return;
    }
    if (mode === "auto") {
      if (started.minute > 59 || started.minute < WEEK_MINUTES[started.weekday]) {
        log("当前不在自动领取窗口；白天补领请临时使用 claim"); finish(); return;
      }
    }
    if (importing) {
      // 新凭证可能属于另一个账号，不能继承此前账号的完成标记。
      state = { refreshToken: initialToken, seedTag: seedTag(initialToken) };
      if (!save()) { fail("导入凭证", "无法保存初始凭证，未发请求"); return; }
    }
    refresh();
  }
  watchdog = setTimeout(function () { fail("总执行时限", "65秒内未完成；下次先查状态，不会直接重复提交"); }, 65000);
  try { main(); } catch (e) { fail("脚本初始化", "发生异常，未输出原始内容"); }
})();
