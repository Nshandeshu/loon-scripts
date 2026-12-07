/**
 * xc API · Loon 本地签到 v2（2026-12-07）
 * 仅访问 https://xingchiapi.com；不含账号凭证。
 * Cron 使用 6 字段：秒=0，分=每10分钟，时=0-2，日/月/周=任意。
 * 完整表达式见说明文件，请在 Loon 定时设置中填写；设备使用北京时间。
 * 测试模式会刷新登录凭证并查询状态，不会提交签到。
 */

// ===== 远程脚本请用 Loon 的本地参数 $argument 配置，见 README =====
// 下列变量仅供保存为本地脚本时兼容旧用法；不要把真实凭证提交到 GitHub。
var MANUAL_TEST = true;                 // 验证正常后改为 false，启用签到
var INITIAL_REFRESH_TOKEN = "";         // 本地填写新的 Refresh Token；不是 API Key
var TOKEN_VERSION = "2026-12-07-v2-01"; // 日后换初始 Token 时，同时改此标记

(function () {
  "use strict";
  var API = "https://xingchiapi.com/api/v1";
  // 沿用原脚本的状态键，可继续保存轮换后的 Refresh Token。
  var STORE_KEY = "xingchi_checkin_state_v1";
  var LOCK_KEY = STORE_KEY + "_v2_lock";
  var ended = false, watchdog = null, lockOwner = "";
  var state = {}, secrets = [], now = Date.now();
  var parts = beijing(now), today = parts.date, minute = parts.minute;

  function object(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }
  function text(x) { return typeof x === "string" ? x.trim() : ""; }
  function token(x) { return text(x).length >= 16 && !/填写|在此|YOUR_|PLACEHOLDER/i.test(x); }
  function remember(x) { if (typeof x === "string" && x.length >= 8) secrets.push(x); }
  function beijing(ms) {
    var d = new Date(ms + 8 * 3600000);
    return { date: d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()),
      minute: d.getUTCHours() * 60 + d.getUTCMinutes() };
  }
  function pad(n) { return ("0" + n).slice(-2); }
  function clock(m) { return pad(Math.floor(m / 60)) + ":" + pad(m % 60); }
  function clean(value) {
    var s = String(value === undefined || value === null ? "" : value);
    secrets.forEach(function (v) { s = s.split(v).join("[凭证已隐藏]"); });
    return s.replace(/Bearer\s+[^\s,;"'<>]+/gi, "Bearer [已隐藏]")
      .replace(/rt_[A-Za-z0-9_-]+/g, "[Refresh Token 已隐藏]")
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g, "[JWT 已隐藏]")
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[邮箱已隐藏]")
      .replace(/[\r\n\t]+/g, " ").slice(0, 420);
  }
  function log(s) { console.log("[xc签到 v2] " + clean(s)); }
  function notify(title, message) {
    try { $notification.post("xc API 自动签到", clean(title), clean(message)); }
    catch (e) { log("系统通知发送失败，请查看日志"); }
  }
  function save() {
    try { return $persistentStore.write(JSON.stringify(state), STORE_KEY) === true; }
    catch (e) { return false; }
  }
  function release() {
    if (!lockOwner) return;
    try {
      var raw = $persistentStore.read(LOCK_KEY), lock = raw ? JSON.parse(raw) : null;
      if (lock && lock.owner === lockOwner) $persistentStore.write("", LOCK_KEY);
    } catch (e) { /* 释放失败时，锁会自动到期 */ }
  }
  function finish() {
    if (ended) return;
    ended = true;
    if (watchdog !== null) clearTimeout(watchdog);
    release();
    $done();
  }
  function fail(stage, message) {
    if (ended) return;
    log("失败阶段：" + stage + "；" + message);
    notify("执行失败：" + stage, message);
    finish();
  }
  function parse(raw) {
    try { return typeof raw === "string" ? JSON.parse(raw) : raw; }
    catch (e) { return null; }
  }
  // 只用作识别初始化凭证是否变化，不作密码校验，也不输出标记。
  function seedTag(s) {
    var a = 2166136261, b = 5381;
    for (var i = 0; i < s.length; i++) {
      a = Math.imul(a ^ s.charCodeAt(i), 16777619) >>> 0;
      b = ((b * 33) ^ s.charCodeAt(i)) >>> 0;
    }
    return s.length + "-" + a.toString(16) + "-" + b.toString(16);
  }
  function applyArguments() {
    var supplied = typeof $argument === "undefined" ? null : $argument;
    if (supplied === null || supplied === undefined || supplied === "") return true;
    var args = object(supplied) ? supplied : (typeof supplied === "string" ? parse(text(supplied)) : null);
    if (!object(args)) { fail("本地参数", "参数应为 JSON 对象或插件参数对象；不要把 Token 直接写成整段参数，详见 README"); return false; }
    if (args.mode !== undefined) {
      if (args.mode !== "diagnose" && args.mode !== "auto") {
        fail("本地参数", "mode 只允许 diagnose（诊断）或 auto（定时签到）"); return false;
      }
      MANUAL_TEST = args.mode === "diagnose";
    }
    if (args.refresh_token !== undefined && args.refresh_token !== "") {
      if (!token(args.refresh_token)) { fail("本地参数", "refresh_token 无效；请在 Loon 本地粘贴真实凭证，不要上传给他人"); return false; }
      INITIAL_REFRESH_TOKEN = text(args.refresh_token);
      TOKEN_VERSION = "argument-v1-" + seedTag(INITIAL_REFRESH_TOKEN);
    }
    return true;
  }
  function detail(r) {
    var j = r.json, items = ["HTTP " + (r.status || "无状态码")];
    if (object(j)) {
      ["code", "reason", "message"].forEach(function (key) {
        if (typeof j[key] === "string" || typeof j[key] === "number") items.push(key + "=" + clean(j[key]));
      });
    } else {
      items.push("响应不是有效 JSON");
      if (r.challenge) items.push("疑似网站验证/拦截页，请先在网页正常登录检查");
    }
    // 不记录请求体、响应体、Authorization 或 Cookie。
    return items.join("，");
  }
  function unwrap(r) {
    if (r.error || r.status < 200 || r.status >= 300 || !object(r.json)) return null;
    if (r.json.code !== 0 || r.json.success === false || !object(r.json.data)) return null;
    if (r.json.data.success === false) return null;
    return r.json.data;
  }
  function request(stage, method, path, body, accessToken, callback) {
    if (ended) return;
    var headers = { "Accept": "application/json", "Content-Type": "application/json",
      "Accept-Language": "zh-CN", "Origin": "https://xingchiapi.com",
      "Referer": "https://xingchiapi.com/dashboard" };
    if (path.indexOf("/user/") === 0) headers["X-User-UI-Request"] = "1";
    if (accessToken) headers.Authorization = "Bearer " + accessToken;
    var options = { url: API + path, headers: headers, timeout: 15000 };
    if (body !== null) options.body = JSON.stringify(body);
    var called = false;
    function handler(error, response, raw) {
      if (ended || called) return;
      called = true;
      var r = { error: !!error, status: Number(response && (response.status || response.statusCode)) || 0,
        json: parse(raw), challenge: typeof raw === "string" && /cloudflare|turnstile|captcha|just a moment/i.test(raw) };
      log(stage + "：" + (r.error ? "网络错误，" : "") + detail(r));
      try { callback(r); }
      catch (e) { fail(stage, "处理响应时异常；为保护凭证，不输出原始异常内容"); }
    }
    try {
      if (method === "POST") $httpClient.post(options, handler);
      else $httpClient.get(options, handler);
    } catch (e) { fail(stage, "无法发起网络请求，请检查 Loon 脚本权限和网络连接"); }
  }
  function acquire() {
    try {
      var raw = $persistentStore.read(LOCK_KEY), lock = raw ? JSON.parse(raw) : null;
      if (object(lock) && typeof lock.expires === "number" && lock.expires > Date.now()) {
        log("另一份新版脚本正在执行，本次跳过"); finish(); return false;
      }
      lockOwner = String(Date.now()) + "-" + String(Math.random());
      if (!$persistentStore.write(JSON.stringify({ owner: lockOwner, expires: Date.now() + 75000 }), LOCK_KEY)) {
        fail("执行锁", "无法保存执行标记，未发送任何请求"); return false;
      }
      var check = parse($persistentStore.read(LOCK_KEY));
      if (!check || check.owner !== lockOwner) { log("执行标记已变更，本次跳过"); finish(); return false; }
      return true;
    } catch (e) { fail("执行锁", "无法读取执行标记，未发送任何请求"); return false; }
  }

  function markDone(message, amount) {
    state.doneDate = today;
    if (!save()) { fail("保存签到结果", "服务器已确认今日领取，但本地记录保存失败；请勿反复手动领取"); return; }
    var reward = (typeof amount === "number" && isFinite(amount)) ||
      (typeof amount === "string" && /^\d+(?:\.\d+)?$/.test(amount)) ? String(amount) : "请查看网页账户";
    log(message + "；日期=" + today + "；奖励=" + reward);
    notify(message, "日期：" + today + "；奖励：" + reward);
    finish();
  }
  function alreadyClaimed(r) {
    if (!object(r.json)) return false;
    return r.json.reason === "CHECKIN_ALREADY_CLAIMED" || r.json.code === "CHECKIN_ALREADY_CLAIMED";
  }
  function verifyAfterPost(accessToken, amount, cause) {
    log("提交结果尚未确认，只复查状态，不重复提交签到");
    request("提交后复查", "GET", "/user/checkin?timezone=Asia%2FShanghai", null, accessToken, function (r) {
      var data = unwrap(r);
      if (data && data.claimed_today === true) { markDone("签到已核验", amount); return; }
      fail("提交后复查", cause + "；复查未能确认今日已领取。" + detail(r));
    });
  }
  function submit(accessToken) {
    request("提交签到", "POST", "/user/checkin", null, accessToken, function (r) {
      if (alreadyClaimed(r)) { markDone("今日已签到"); return; }
      var data = unwrap(r);
      if (data && object(data.status) && data.status.claimed_today === true) {
        markDone("签到成功", data.amount); return;
      }
      verifyAfterPost(accessToken, data && data.amount, "提交响应未直接确认领取。" + detail(r));
    });
  }
  function checkStatus(accessToken) {
    request("查询签到状态", "GET", "/user/checkin?timezone=Asia%2FShanghai", null, accessToken, function (r) {
      var data = unwrap(r);
      if (!data) { fail("查询签到状态", detail(r)); return; }
      if (data.enabled === false) { log("服务器表示签到未开放"); notify("签到未开放", "本次没有提交签到"); finish(); return; }
      if (data.enabled !== true || typeof data.claimed_today !== "boolean") {
        fail("查询签到状态", "响应缺少有效的 enabled / claimed_today 字段；没有提交签到"); return;
      }
      if (data.claimed_today === true) { markDone("今日已签到"); return; }
      if (MANUAL_TEST) {
        log("诊断成功：登录凭证已刷新，今日未签到；测试模式没有提交领取请求");
        notify("诊断成功 · 未提交签到", "凭证刷新和状态查询正常；远程版把 Loon 本地参数改为 {\"mode\":\"auto\"}；本地版也可将 MANUAL_TEST 改为 false");
        finish(); return;
      }
      submit(accessToken);
    });
  }
  function refresh() {
    var refreshToken = text(state.refreshToken);
    if (!token(refreshToken)) { fail("读取凭证", "没有可用的 Refresh Token；请在 Loon 本地参数中填写 refresh_token，或仅在本地填写 INITIAL_REFRESH_TOKEN"); return; }
    remember(refreshToken);
    request("刷新登录", "POST", "/auth/refresh", { refresh_token: refreshToken }, null, function (r) {
      var data = unwrap(r);
      if (!data) {
        fail("刷新登录", detail(r) + "。若提示凭证失效，请在网站重新登录，在 Loon 本地参数中更新 refresh_token；本地代码用法还需修改 TOKEN_VERSION"); return;
      }
      remember(data.access_token); remember(data.refresh_token);
      // 轮换后的 Refresh Token 优先落盘，避免后续异常导致新凭证丢失。
      if (token(data.refresh_token)) {
        state.refreshToken = text(data.refresh_token);
        if (!save()) { fail("保存轮换凭证", "新凭证未能保存；已停止，未执行签到。请检查 Loon 存储后重新授权"); return; }
      } else {
        fail("刷新登录", "刷新响应缺少有效的 refresh_token；未执行签到，请检查网站当前登录状态"); return;
      }
      if (!token(data.access_token)) { fail("刷新登录", "刷新响应缺少有效的 access_token；已保存返回的新 Refresh Token"); return; }
      log("登录凭证已刷新并保存；不输出凭证内容");
      checkStatus(text(data.access_token));
    });
  }

  function main() {
    if (!applyArguments()) return;
    remember(INITIAL_REFRESH_TOKEN);
    log("脚本启动；模式=" + (MANUAL_TEST ? "手动诊断（不签到）" : "正式签到"));
    log("北京时间=" + today + " " + clock(minute));
    if (!MANUAL_TEST && minute > 150) { log("已超过 02:30 签到窗口，正常跳过"); finish(); return; }
    // 必须拿到新版执行标记后再读取和更新状态；旧任务仍须手动停用。
    if (!acquire()) return;
    var raw;
    try { raw = $persistentStore.read(STORE_KEY); }
    catch (e) { fail("读取状态", "无法读取 Loon 持久化存储，未发起请求"); return; }
    if (raw) {
      state = parse(raw);
      if (!object(state)) { fail("读取状态", "保存的状态不是有效对象；请保留新凭证后再处理存储，不要盲目清除"); return; }
    }
    remember(state.refreshToken);
    if (token(INITIAL_REFRESH_TOKEN) && (state.tokenVersion !== TOKEN_VERSION || !token(state.refreshToken))) {
      state.refreshToken = text(INITIAL_REFRESH_TOKEN);
      state.tokenVersion = TOKEN_VERSION;
      if (!save()) { fail("初始化凭证", "新凭证无法保存，未发起请求"); return; }
      log("已导入本地填写的新凭证");
    }
    if (!MANUAL_TEST) {
      if (state.doneDate === today) { log("本地已记录今日领取，正常跳过"); finish(); return; }
      var validTarget = state.date === today && typeof state.targetMinute === "number" &&
        isFinite(state.targetMinute) && Math.floor(state.targetMinute) === state.targetMinute &&
        state.targetMinute >= 0 && state.targetMinute < 120;
      if (!validTarget) {
        state.date = today;
        if (minute < 120) {
          state.targetMinute = minute + Math.floor(Math.random() * (120 - minute));
          log("今日随机目标=" + clock(state.targetMinute) + "；实际在到点后的首次定时触发执行");
        } else {
          state.targetMinute = 119;
          log("首次运行已到 02:00-02:30，进入补签检查，不再生成未来随机时间");
        }
        if (!save()) { fail("保存随机时间", "持久化失败，停止本次执行，未发起请求"); return; }
      }
      if (minute < state.targetMinute) {
        log("尚未到随机目标 " + clock(state.targetMinute) + "，正常跳过；请保持每10分钟触发");
        finish(); return;
      }
    }
    refresh();
  }
  watchdog = setTimeout(function () { fail("总执行时限", "65秒内未完成；请检查网络和任务总超时设置。下次会先查状态，不会直接重复领取"); }, 65000);
  try { main(); }
  catch (e) { fail("脚本初始化", "发生处理异常；为保护凭证，不输出原始异常内容"); }
})();
