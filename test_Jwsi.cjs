"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "Jwsi.js"), "utf8");
const plugin = fs.readFileSync(path.join(__dirname, "Jwsi.plugin"), "utf8");
const ORIGIN = "https://jarvisai.to", KEY = "jarvis_checkin_state_v1", LOCK = KEY + "_lock";
// Synthetic fixtures only: never read credentials or make network requests.
const SEED = "rt_synthetic_jarvis_initial_00000001";
const ROTATED = "rt_synthetic_jarvis_rotated_00000002";
const ACCESS = "synthetic_jarvis_access_00000000003";
const DAY = "2026-12-14"; // Monday
const at = (day, minute) => Date.parse(`${day}T00:00:00+08:00`) + minute * 60000;
const status = (checkin = {}, user = {}) => ({
  user: { id: 1, name: "private@example.test", banned: false, ...user },
  checkin: { done: false, amount: 340, streak: 2, today: "20261214", ...checkin }
});
const refreshStep = (extra = {}) => ({ method: "post", path: "/api/v1/auth/refresh",
  json: { code: 0, data: { access_token: ACCESS, refresh_token: ROTATED } }, ...extra });
const statusStep = (data = status(), extra = {}) => ({ method: "get", path: "/perks/api/status", json: data, ...extra });
const postStep = (extra = {}) => ({ method: "post", path: "/perks/api/checkin", json: { amount: 340, streak: 3 }, ...extra });
const confirmed = (extra = {}) => statusStep(status({ done: true, streak: 3, ...extra }));
const auto = () => ({ mode: "auto", refresh_token: SEED });
const claim = () => ({ mode: "claim", refresh_token: SEED });
let count = 0;

function run(options = {}) {
  const store = new Map(options.store || []), calls = [], logs = [], notices = [], pending = [];
  if (options.state !== undefined) store.set(KEY, typeof options.state === "string" ? options.state : JSON.stringify(options.state));
  const steps = [...(options.steps || [])], clock = { now: options.now ?? at(DAY, 5) };
  let done = 0, timer, cleared = false, writes = 0, harnessError;
  class MockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  function http(method, req, cb) {
    calls.push({ method, ...req });
    try {
      const step = steps.shift();
      assert.ok(step, `Unexpected request ${method} ${req.url}`);
      assert.equal(method, step.method); assert.equal(req.url, ORIGIN + step.path);
      assert.equal(req.timeout, 15000); assert.equal(req.headers.Origin, ORIGIN);
      assert.equal(req.headers.Referer, ORIGIN + "/perks/");
      if (step.path.startsWith("/perks/")) {
        assert.equal(req.headers.Authorization, "Bearer " + ACCESS);
        assert.equal(req.body, undefined); assert.equal(req.headers["Content-Type"], undefined);
        // Rotated credentials must already be durable before using the access token.
        assert.equal(JSON.parse(store.get(KEY)).refreshToken, ROTATED);
      } else {
        assert.equal(req.headers.Authorization, undefined);
        assert.equal(req.headers["Content-Type"], "application/json");
        assert.ok(JSON.parse(req.body).refresh_token.length >= 16);
      }
      if (step.before) step.before({ clock, store, req });
      const callback = () => cb(step.error || null, { [step.statusCode ? "statusCode" : "status"]: step.http ?? 200 }, step.raw ?? JSON.stringify(step.json));
      if (step.hang) { pending.push(callback); return; }
      if (step.throws) throw new Error("Synthetic network failure");
      callback(); if (step.twice) callback();
    } catch (e) {
      if (e.code === "ERR_ASSERTION") harnessError = e;
      throw e;
    }
  }
  const context = {
    Date: MockDate, $argument: options.args ?? { mode: "diagnose", refresh_token: SEED },
    console: { log: s => logs.push(s) }, $notification: { post: (...args) => notices.push(args) },
    $persistentStore: {
      read(k) { if (options.readFail === k) throw new Error("Synthetic read error"); return store.get(k) ?? null; },
      write(v, k) {
        if (k === KEY) writes++;
        if (options.failWrite && options.failWrite(k, writes)) return false;
        store.set(k, v); return true;
      }
    },
    $httpClient: { get: (req, cb) => http("get", req, cb), post: (req, cb) => http("post", req, cb) },
    $done: () => { done++; },
    setTimeout: (fn, ms) => { assert.equal(ms, 65000); timer = fn; return 1; },
    clearTimeout: () => { cleared = true; }
  };
  vm.runInNewContext(source, context, { timeout: 1000, filename: "Jwsi.js" });
  if (options.watchdog) timer();
  if (options.lateCallback) pending.forEach(fn => fn());
  if (harnessError) throw harnessError;
  assert.equal(steps.length, 0, "Expected requests were not consumed");
  assert.equal(done, 1, "Must finish exactly once"); assert.equal(cleared, true);
  const output = [...logs, ...notices.flat()].join("\n");
  for (const secret of [SEED, ROTATED, ACCESS, "private@example.test"]) assert.ok(!output.includes(secret), "Credential or account leaked");
  let state; try { state = JSON.parse(store.get(KEY) || "{}"); } catch { state = null; }
  return { calls, store, state, output, notices };
}
function test(name, fn) { fn(); count++; console.log(`ok ${count} - ${name}`); }

test("默认诊断只刷新与查询", () => {
  const r = run({ steps: [refreshStep(), statusStep()] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.refreshToken, ROTATED);
  assert.equal(r.state.doneDate, undefined); assert.match(r.output, /诊断成功.*未提交签到/);
});
test("正常签到在复查后报告实际到账与连签", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep(), confirmed()] });
  assert.equal(r.state.doneDate, DAY); assert.match(r.output, /本次到账 \$340.00/); assert.match(r.output, /连续 3 天/);
});
test("达到积攒上限仍签到，零到账与连签分别通知", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep({ ...status(), checkin: { ...status().checkin, amount: 0 } }),
    postStep({ json: { amount: 0, streak: 3, capped: true, cap: 3000 } }), confirmed()] });
  assert.equal(r.state.doneDate, DAY); assert.match(r.output, /额度达上限/);
  assert.match(r.output, /本次到账 \$0.00，连签照算/); assert.match(r.output, /积攒上限 \$3000.00/);
});
test("部分奖励受上限限制时显示真实到账", () => {
  const r = run({ args: claim(), steps: [refreshStep(), statusStep(), postStep({ json: { amount: 12.5, streak: 3, capped: true, cap: 3000 } }), confirmed()] });
  assert.match(r.output, /本次到账 \$12.50/); assert.match(r.output, /受签到积攒上限限制/);
});
test("JSON 字符串参数兼容", () => {
  run({ args: JSON.stringify({ mode: "diagnose", refresh_token: SEED }), steps: [refreshStep(), statusStep()] });
});
test("清空初始参数后读取已轮换凭证", () => {
  const first = run({ steps: [refreshStep(), statusStep()] });
  const r = run({ args: { mode: "diagnose", refresh_token: null }, store: first.store, steps: [refreshStep(), statusStep()] });
  assert.equal(JSON.parse(r.calls[0].body).refresh_token, ROTATED);
});
test("保留同一初始参数不会覆盖轮换凭证", () => {
  const first = run({ steps: [refreshStep(), statusStep()] });
  const r = run({ store: first.store, steps: [refreshStep(), statusStep()] });
  assert.equal(JSON.parse(r.calls[0].body).refresh_token, ROTATED);
});
test("本地今日完成标记令自动任务零请求", () => {
  const r = run({ args: { mode: "auto" }, state: { refreshToken: ROTATED, doneDate: DAY } });
  assert.equal(r.calls.length, 0);
});
test("本地今日完成标记令手动任务零请求", () => {
  assert.equal(run({ args: { mode: "claim" }, state: { refreshToken: ROTATED, doneDate: DAY } }).calls.length, 0);
});
test("诊断不受旧完成标记限制", () => {
  run({ args: { mode: "diagnose" }, state: { refreshToken: ROTATED, doneDate: DAY }, steps: [refreshStep(), confirmed()] });
});
test("新账号凭证不继承旧账号今日标记", () => {
  const r = run({ args: claim(), state: { refreshToken: "rt_other_synthetic_account_0000000001", doneDate: DAY }, steps: [refreshStep(), statusStep(), postStep(), confirmed()] });
  assert.equal(r.calls.length, 4);
});
test("服务端已签不重复提交，不猜到账金额", () => {
  const r = run({ args: auto(), steps: [refreshStep(), confirmed()] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.doneDate, DAY); assert.doesNotMatch(r.output, /本次到账/);
});
test("白天自动任务跳过", () => { assert.equal(run({ args: auto(), now: at(DAY, 600) }).calls.length, 0); });
test("白天手动签到可执行", () => {
  const r = run({ args: claim(), now: at(DAY, 600), steps: [refreshStep(), statusStep(), postStep(), confirmed()] });
  assert.equal(r.state.doneDate, DAY);
});
test("00:59 兜底可执行", () => {
  run({ args: auto(), now: at(DAY, 59), steps: [refreshStep(), confirmed()] });
});
test("01:00 不启动自动签到", () => { assert.equal(run({ args: auto(), now: at(DAY, 60) }).calls.length, 0); });
for (let i = 0; i < 7; i++) {
  const date = `2026-12-${14 + i}`, minute = 5 + i * 8;
  test(`${date} 主计划目标分钟执行`, () => {
    const r = run({ args: auto(), now: at(date, minute), steps: [refreshStep(), confirmed({ today: date.replaceAll("-", "") })] });
    assert.equal(r.state.doneDate, date);
  });
  test(`${date} 主计划前一分钟跳过`, () => { assert.equal(run({ args: auto(), now: at(date, minute - 1) }).calls.length, 0); });
}
for (const [name, args] of [
  ["无凭证", {}], ["非法模式", { mode: "bad" }], ["非法 JSON", "{bad}"], ["数组", []],
  ["直接 Token", SEED], ["API Key", { refresh_token: "sk-synthetic_jarvis_api_key_0000000001" }],
  ["非字符串凭证", { refresh_token: 12345 }], ["中文凭证", { refresh_token: "不是真实登录凭证不是真实登录凭证" }]
]) test(name + "不发请求", () => { assert.equal(run({ args }).calls.length, 0); });
test("账号停用不提交", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(status({}, { banned: true }))] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.doneDate, undefined); assert.match(r.output, /账号已停用/);
});
for (const [name, data] of [
  ["缺少用户", { checkin: status().checkin }], ["缺少封禁字段", { user: {}, checkin: status().checkin }],
  ["缺少签到字段", { user: status().user }], ["错误 done 类型", status({ done: "false" })],
  ["负奖励", status({ amount: -1 })], ["字符串奖励", status({ amount: "340" })],
  ["小数连签", status({ streak: 2.5 })], ["日期格式错误", status({ today: "2026-12-14" })],
  ["业务错误响应", { ...status(), error: "private@example.test " + SEED }],
  ["业务失败响应", { ...status(), success: false }], ["Ominds 响应", { enabled: true, claimed_today: true, available: 0, target_usd: 200, balance: 200 }]
]) test(name + "不提交", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(data)] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.doneDate, undefined);
});
test("过期服务端日期不提交也不标记成功", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(status({ today: "20261213", done: true }))] });
  assert.equal(r.state.doneDate, undefined); assert.match(r.output, /日期核对/);
});
test("查询跨午夜不提交", () => {
  const r = run({ args: claim(), now: at(DAY, 1439), steps: [refreshStep(), statusStep(status(), { before: ({ clock }) => { clock.now = at("2026-12-15", 0); } })] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.doneDate, undefined);
});
test("提交后跨午夜不写成功日期", () => {
  const r = run({ args: claim(), now: at(DAY, 1439), steps: [refreshStep(), statusStep(), postStep(), statusStep(status({ done: true, today: "20261215" }), { before: ({ clock }) => { clock.now = at("2026-12-15", 0); } })] });
  assert.equal(r.state.doneDate, undefined); assert.match(r.output, /日期核对/);
});
test("HTTP 200 或金额不能单独当作成功", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep(), statusStep()] });
  assert.equal(r.state.doneDate, undefined); assert.match(r.output, /尚未确认/);
});
test("提交超时后复查成功只确认状态，不猜金额", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep({ error: "timeout", http: 0 }), confirmed()] });
  assert.equal(r.state.doneDate, DAY); assert.doesNotMatch(r.output, /本次到账/);
});
test("提交空响应后仍能核验签到", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep({ raw: "" }), confirmed()] });
  assert.equal(r.state.doneDate, DAY); assert.doesNotMatch(r.output, /本次到账/);
});
test("提交异常后只复查，不重复 POST", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep({ throws: true }), confirmed()] });
  assert.equal(r.state.doneDate, DAY); assert.equal(r.calls.filter(c => c.url.endsWith("/checkin")).length, 1);
});
test("提交报错与复查失败不写成功", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep({ http: 500 }), statusStep({}, { http: 403 })] });
  assert.equal(r.calls.length, 4); assert.equal(r.state.doneDate, undefined);
});
test("业务报错中的金额不用于通知", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep({ json: { amount: 999, streak: 3, error: SEED } }), confirmed()] });
  assert.equal(r.state.doneDate, DAY); assert.doesNotMatch(r.output, /本次到账/);
});
test("复查时账号已停用不标记成功", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep(), statusStep(status({ done: true }, { banned: true }))] });
  assert.equal(r.state.doneDate, undefined);
});
for (const http of [401, 403, 429, 500]) test(`刷新 HTTP ${http} 不重试`, () => {
  const r = run({ steps: [refreshStep({ http, json: { error: SEED + " private@example.test" } })] });
  assert.equal(r.calls.length, 1);
});
test("刷新业务错误不继续", () => {
  const r = run({ steps: [refreshStep({ json: { code: 1, data: refreshStep().json.data } })] });
  assert.equal(r.calls.length, 1);
});
test("缺少新 Refresh Token 不继续", () => {
  const r = run({ steps: [refreshStep({ json: { code: 0, data: { access_token: ACCESS } } })] });
  assert.equal(r.state.refreshToken, SEED); assert.equal(r.calls.length, 1);
});
test("缺少 Access Token 先保存轮换凭证再停止", () => {
  const r = run({ steps: [refreshStep({ json: { code: 0, data: { refresh_token: ROTATED } } })] });
  assert.equal(r.state.refreshToken, ROTATED); assert.equal(r.calls.length, 1);
});
test("Cloudflare HTML 响应不提交", () => {
  const r = run({ steps: [refreshStep(), statusStep({}, { raw: "<html>Cloudflare challenge</html>" })] });
  assert.match(r.output, /非 JSON/); assert.equal(r.calls.length, 2);
});
for (const [name, error, label] of [
  ["超时字符串", "The request timed out. " + SEED, "请求超时"],
  ["DNS 错误", "Could not resolve host", "DNS 解析失败"],
  ["TLS 错误", { code: -1200, message: "private@example.test " + SEED }, "TLS/证书连接失败"],
  ["离线错误", { code: -1009 }, "网络未连接"],
  ["连接失败", "Failed to connect to host", "连接失败"],
  ["未知错误", { message: SEED + " private@example.test" }, "未识别的网络错误"]
]) test(name + "分类诊断且不误报验证页", () => {
  const r = run({ steps: [refreshStep({ error, http: 0, raw: "" })] });
  assert.match(r.output, new RegExp(label));
  assert.doesNotMatch(r.output, /网站验证页|重新授权/);
  assert.equal(r.calls.length, 1);
});
test("普通 HTML 不直接猜测网站验证", () => {
  const r = run({ steps: [refreshStep(), statusStep({}, { raw: "<html>Maintenance</html>" })] });
  assert.match(r.output, /非 JSON 响应/); assert.doesNotMatch(r.output, /网站验证页/);
});
test("同步异常与异步网络错误区分", () => {
  const r = run({ steps: [refreshStep({ throws: true })] });
  assert.match(r.output, /发起请求时异常/); assert.doesNotMatch(r.output, /网站验证页/);
});
test("兼容 statusCode 响应字段", () => {
  run({ steps: [refreshStep({ statusCode: true }), statusStep(status(), { statusCode: true })] });
});
test("其他执行锁未过期不请求且不释放", () => {
  const lock = JSON.stringify({ owner: "other", expires: at(DAY, 6) });
  const r = run({ store: [[LOCK, lock]] }); assert.equal(r.store.get(LOCK), lock); assert.equal(r.calls.length, 0);
});
test("过期执行锁可获取并释放", () => {
  const r = run({ store: [[LOCK, JSON.stringify({ owner: "old", expires: at(DAY, 4) })]], steps: [refreshStep(), statusStep()] });
  assert.equal(r.store.get(LOCK), "");
});
test("执行锁写入失败不请求", () => { assert.equal(run({ failWrite: k => k === LOCK }).calls.length, 0); });
test("存储读取失败不请求", () => { assert.equal(run({ readFail: KEY }).calls.length, 0); });
test("损坏存储不覆盖不请求", () => {
  const r = run({ state: "broken" }); assert.equal(r.store.get(KEY), "broken"); assert.equal(r.calls.length, 0);
});
test("初始凭证保存失败不请求", () => { assert.equal(run({ failWrite: k => k === KEY }).calls.length, 0); });
test("轮换凭证保存失败不继续", () => {
  const r = run({ steps: [refreshStep()], failWrite: (k, n) => k === KEY && n === 2 });
  assert.equal(r.calls.length, 1); assert.match(r.output, /保存轮换凭证/);
});
test("签到结果保存失败不宣称已经保存", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep(), confirmed()], failWrite: (k, n) => k === KEY && n === 3 });
  assert.equal(r.state.doneDate, undefined); assert.match(r.output, /本地结果保存失败/);
});
test("重复回调不重复请求或结束", () => {
  const r = run({ args: auto(), steps: [refreshStep({ twice: true }), statusStep(status(), { twice: true }), postStep({ twice: true }), confirmed()] });
  assert.equal(r.calls.length, 4); assert.equal(r.notices.length, 1);
});
test("看门狗释放执行锁，忽略迟到回调", () => {
  const r = run({ steps: [refreshStep({ hang: true })], watchdog: true, lateCallback: true });
  assert.equal(r.store.get(LOCK), ""); assert.equal(r.calls.length, 1); assert.match(r.output, /总执行时限/);
});
test("已结束后看门狗不重复结束", () => { run({ steps: [refreshStep(), statusStep()], watchdog: true }); });
test("插件八条定时与手动任务均指向 Jwsi，凭证仅本地传入", () => {
  assert.match(plugin, /^#!name = Jwsi$/m);
  const rules = plugin.split("\n").filter(line => line.startsWith("cron "));
  assert.equal(rules.length, 8);
  const weekdays = [1, 2, 3, 4, 5, 6, 0];
  rules.slice(0, 7).forEach((line, i) => assert.ok(line.startsWith(`cron "0 ${5 + i * 8} 0 * * ${weekdays[i]}"`)));
  assert.ok(rules[7].startsWith('cron "0 59 0 * * *"'));
  for (const line of rules) { assert.match(line, /main\/Jwsi\.js/); assert.match(line, /\{\$\{mode\}, \$\{refresh_token\}\}/); assert.match(line, /timeout=90$/); }
  const manual = plugin.split("\n").find(line => line.startsWith("generic "));
  assert.ok(manual.includes('"{\\"mode\\":\\"claim\\"}"')); assert.match(manual, /tag="Jwsi-claim"/);
  assert.equal(plugin.includes("[MITM]"), false);
  assert.ok(!source.includes("openminds.one")); assert.ok(!source.includes("xingchiapi.com"));
});
console.log(`\n${count} Jwsi offline tests passed. No live requests were made.`);
