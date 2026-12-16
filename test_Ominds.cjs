"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "Ominds.js"), "utf8");
const plugin = fs.readFileSync(path.join(__dirname, "Ominds.plugin"), "utf8");
const KEY = "openminds_daily_state_v1", LOCK = KEY + "_lock";
// Synthetic credentials only. Never read the user's files or contact a service.
const SEED = "rt_synthetic_initial_token_00000001";
const ROTATED = "rt_synthetic_rotated_token_00000002";
const ACCESS = "synthetic_access_token_00000000003";
const at = (date, minute) => Date.parse(`${date}T00:00:00+08:00`) + minute * 60000;
const DAY = "2026-12-14"; // Monday
const refreshed = (data = {}) => ({ code: 0, data: { access_token: ACCESS, refresh_token: ROTATED, ...data } });
const status = (extra = {}) => ({ enabled: true, claimed_today: false, available: 120, target_usd: 200, balance: 80, ...extra });
const refreshStep = (extra = {}) => ({ method: "post", path: "/api/v1/auth/refresh", json: refreshed(), ...extra });
const statusStep = (data = status(), extra = {}) => ({ method: "get", path: "/claim/api/status", json: data, ...extra });
const postStep = (extra = {}) => ({ method: "post", path: "/claim/api/daily", json: { amount: 120 }, ...extra });
const confirmed = () => statusStep(status({ claimed_today: true, available: 0, balance: 200 }));
let count = 0;

function run(options = {}) {
  const store = new Map(options.store || []);
  if (options.state !== undefined) store.set(KEY, typeof options.state === "string" ? options.state : JSON.stringify(options.state));
  const queue = [...(options.steps || [])], calls = [], logs = [], notifications = [];
  const clock = { now: options.now ?? at(DAY, 5) };
  let done = 0, stateWrites = 0, timer, timerCleared = false;
  class MockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  function request(method, req, cb) {
    calls.push({ method, ...req });
    const next = queue.shift();
    assert.ok(next, `Unexpected request: ${method} ${req.url}`);
    assert.equal(method, next.method);
    assert.equal(req.url, "https://openminds.one" + next.path);
    assert.equal(req.timeout, 15000);
    assert.ok(req.url.startsWith("https://openminds.one/"));
    if (next.path.startsWith("/claim/")) {
      assert.equal(req.headers.Authorization, "Bearer " + ACCESS);
      assert.equal(req.body, undefined); // Public claim page sends no body.
    } else {
      assert.equal(req.headers.Authorization, undefined);
      assert.ok(JSON.parse(req.body).refresh_token.length >= 16);
    }
    if (next.before) next.before({ clock, store, req });
    if (next.hang) return;
    if (next.throws) throw new Error("Synthetic network failure");
    const callback = () => cb(next.error || null, { status: next.http ?? 200 }, next.raw ?? JSON.stringify(next.json));
    callback();
    if (next.twice) callback();
  }
  const context = {
    Date: MockDate,
    $argument: options.args ?? { mode: "diagnose", refresh_token: SEED },
    console: { log: s => logs.push(s) },
    $notification: { post: (...args) => notifications.push(args) },
    $persistentStore: {
      read(k) {
        if (options.readFail === k) throw new Error("Synthetic read failure");
        return store.get(k) ?? null;
      },
      write(v, k) {
        if (k === KEY) stateWrites++;
        if (options.failWrite && options.failWrite(k, stateWrites)) return false;
        store.set(k, v); return true;
      }
    },
    $httpClient: { get: (req, cb) => request("get", req, cb), post: (req, cb) => request("post", req, cb) },
    $done: () => { done++; },
    setTimeout: (cb, ms) => { assert.equal(ms, 65000); timer = cb; return 1; },
    clearTimeout: () => { timerCleared = true; }
  };
  // Test harness assertions must escape the script's error-handling catch blocks.
  let harnessError;
  for (const method of ["get", "post"]) {
    const original = context.$httpClient[method];
    context.$httpClient[method] = (...args) => {
      try { return original(...args); } catch (e) {
        if (e.code === "ERR_ASSERTION") harnessError = e;
        throw e;
      }
    };
  }
  vm.runInNewContext(source, context, { timeout: 1000, filename: "Ominds.js" });
  if (options.watchdog) timer();
  if (harnessError) throw harnessError;
  assert.equal(queue.length, 0, "All expected requests must be consumed");
  assert.equal(done, 1, "Must call $done exactly once");
  assert.equal(timerCleared, true);
  const output = [...logs, ...notifications.flat()].join("\n");
  for (const secret of [SEED, ROTATED, ACCESS, "private@example.test"]) assert.ok(!output.includes(secret), "Credential leaked");
  let state;
  try { state = JSON.parse(store.get(KEY) || "{}"); } catch { state = null; }
  return { calls, logs, notifications, store, output, state };
}
function test(name, body) {
  body(); count++;
  console.log(`ok ${count} - ${name}`);
}
function auto(extra = {}) { return { mode: "auto", refresh_token: SEED, ...extra }; }
function claim(extra = {}) { return { mode: "claim", refresh_token: SEED, ...extra }; }

test("默认诊断仅刷新和查询，不提交", () => {
  const r = run({ steps: [refreshStep(), statusStep()] });
  assert.equal(r.calls.length, 2); assert.match(r.output, /诊断成功/);
  assert.equal(r.state.refreshToken, ROTATED); assert.equal(r.state.doneDate, undefined);
});
test("正常领取必须在提交后确认服务端状态", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep(), confirmed()] });
  assert.equal(r.calls.length, 4); assert.equal(r.state.doneDate, DAY); assert.match(r.output, /本次补入 \$120.00/);
});
test("JSON 字符串参数与插件对象参数兼容", () => {
  const r = run({ args: JSON.stringify({ mode: "diagnose", refresh_token: SEED }), steps: [refreshStep(), statusStep()] });
  assert.match(r.output, /诊断成功/);
});
test("未填写凭证明确报错，不请求接口", () => {
  const r = run({ args: {} }); assert.equal(r.calls.length, 0); assert.match(r.output, /读取凭证/);
});
for (const [name, args] of [
  ["非法 JSON", "{not json}"], ["Token 直接作为参数", SEED], ["数组参数", []],
  ["非法模式", { mode: "unknown" }], ["模型 API Key", { refresh_token: "sk-synthetic_api_key_0000000001" }],
  ["包含中文", { refresh_token: "不是真实登录凭证不是真实登录凭证" }],
  ["非字符串凭证", { refresh_token: 1234567890123456 }]
]) test(name + "不会发请求", () => { assert.equal(run({ args }).calls.length, 0); });
test("本地当天完成标记优先，零网络请求", () => {
  const r = run({ args: { mode: "auto" }, state: { refreshToken: ROTATED, doneDate: DAY } });
  assert.equal(r.calls.length, 0); assert.match(r.output, /本地记录/);
});
test("白天 auto 不请求", () => {
  assert.equal(run({ args: auto(), now: at(DAY, 600) }).calls.length, 0);
});
test("计划时间之前不请求", () => {
  assert.equal(run({ args: auto(), now: at(DAY, 4) }).calls.length, 0);
});
test("00:59 兜底仍可领取", () => {
  const r = run({ args: auto(), now: at(DAY, 59), steps: [refreshStep(), statusStep(), postStep(), confirmed()] });
  assert.equal(r.state.doneDate, DAY);
});
test("01:00 启动不请求", () => { assert.equal(run({ args: auto(), now: at(DAY, 60) }).calls.length, 0); });
for (let i = 0; i < 7; i++) {
  const date = `2026-12-${14 + i}`, minute = 5 + i * 8;
  test(`${date} 星期计划在目标分钟开始`, () => {
    const r = run({ args: auto(), now: at(date, minute), steps: [refreshStep(), confirmed()] });
    assert.equal(r.state.doneDate, date);
  });
  test(`${date} 星期计划前一分钟跳过`, () => {
    assert.equal(run({ args: auto(), now: at(date, minute - 1) }).calls.length, 0);
  });
}
test("claim 支持白天手动补领", () => {
  const r = run({ args: claim(), now: at(DAY, 600), steps: [refreshStep(), statusStep(), postStep(), confirmed()] });
  assert.equal(r.state.doneDate, DAY);
});
test("已领取状态不重复 POST，暂停时仍可确认此前领取", () => {
  const r = run({ args: claim(), steps: [refreshStep(), statusStep(status({ enabled: false, claimed_today: true }))] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.doneDate, DAY);
});
test("暂停领取不提交", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(status({ enabled: false }))] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.doneDate, undefined); assert.match(r.output, /暂停中/);
});
test("余额已满不误记为今日已领", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(status({ available: 0 }))] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.doneDate, undefined); assert.match(r.output, /余额已满/);
});
test("小于一美分不提交", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(status({ available: 0.009 }))] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.doneDate, undefined);
});
test("不同账号的新凭证不会继承今日成功标记", () => {
  const r = run({ args: claim(), state: { refreshToken: "rt_other_account_token_0000000000", doneDate: DAY }, steps: [refreshStep(), statusStep(), postStep(), confirmed()] });
  assert.equal(r.calls.length, 4); assert.equal(r.state.doneDate, DAY);
});
test("保留原始参数不覆盖已轮换凭证", () => {
  const first = run({ steps: [refreshStep(), statusStep()] });
  const second = run({ store: first.store, steps: [refreshStep(), statusStep()] });
  assert.equal(JSON.parse(second.calls[0].body).refresh_token, ROTATED);
});
test("清空初始参数后可从持久化存储读取", () => {
  const first = run({ steps: [refreshStep(), statusStep()] });
  const second = run({ args: { mode: "diagnose", refresh_token: null }, store: first.store, steps: [refreshStep(), statusStep()] });
  assert.equal(JSON.parse(second.calls[0].body).refresh_token, ROTATED);
});
test("旧执行锁不被另一任务释放", () => {
  const lock = JSON.stringify({ owner: "another", expires: at(DAY, 6) });
  const r = run({ store: [[LOCK, lock]] }); assert.equal(r.calls.length, 0); assert.equal(r.store.get(LOCK), lock);
});
test("过期锁可重新获取", () => {
  run({ store: [[LOCK, JSON.stringify({ owner: "old", expires: at(DAY, 4) })]], steps: [refreshStep(), statusStep()] });
});
test("锁保存失败不请求", () => {
  const r = run({ failWrite: k => k === LOCK }); assert.equal(r.calls.length, 0);
});
test("状态读取失败不请求", () => {
  assert.equal(run({ readFail: KEY }).calls.length, 0);
});
test("损坏存储不会清除凭证或请求", () => {
  const r = run({ state: "broken" }); assert.equal(r.calls.length, 0); assert.equal(r.store.get(KEY), "broken");
});
test("初始凭证保存失败不请求", () => {
  assert.equal(run({ failWrite: k => k === KEY }).calls.length, 0);
});
test("轮换凭证保存失败立即停，不查询不领取", () => {
  const r = run({ args: auto(), steps: [refreshStep()], failWrite: (k, n) => k === KEY && n === 2 });
  assert.equal(r.calls.length, 1); assert.match(r.output, /保存轮换凭证/);
});
test("缺少 Access Token 仍先保存新 Refresh Token", () => {
  const r = run({ steps: [refreshStep({ json: refreshed({ access_token: "" }) })] });
  assert.equal(r.state.refreshToken, ROTATED); assert.equal(r.calls.length, 1);
});
test("缺少轮换凭证不继续", () => {
  const r = run({ steps: [refreshStep({ json: refreshed({ refresh_token: "" }) })] });
  assert.equal(r.calls.length, 1); assert.equal(r.state.refreshToken, SEED);
});
for (const http of [401, 403, 429, 500]) test(`刷新 HTTP ${http} 不重试`, () => {
  const r = run({ steps: [refreshStep({ http, json: { message: SEED + " private@example.test" } })] });
  assert.equal(r.calls.length, 1); assert.match(r.output, /失败阶段/);
});
test("刷新 HTTP 200 业务错误不当成功", () => {
  const r = run({ steps: [refreshStep({ json: { code: 1, data: refreshed().data } })] });
  assert.equal(r.calls.length, 1);
});
for (const [name, data] of [
  ["字段缺失", {}], ["旧 xc 包装", { code: 0, data: status() }],
  ["错误布尔值", status({ claimed_today: "false" })], ["负可领额", status({ available: -1 })],
  ["非数值额度", status({ target_usd: "200" })]
]) test(name + "不提交领取", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(data)] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.doneDate, undefined);
});
test("Cloudflare HTML 状态页不算成功", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(null, { raw: "<html>Cloudflare challenge</html>" })] });
  assert.equal(r.calls.length, 2); assert.match(r.output, /非 JSON/);
});
test("提交超时后只复查，确认成功即记录", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep({ error: "timeout", http: 0 }), confirmed()] });
  assert.equal(r.calls.length, 4); assert.equal(r.state.doneDate, DAY);
});
test("提交 HTTP 500 后只复查，未确认不记成功", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep({ http: 500 }), statusStep()] });
  assert.equal(r.calls.length, 4); assert.equal(r.state.doneDate, undefined); assert.match(r.output, /尚未确认/);
});
test("提交 HTTP 200 和 amount 不足以判定成功", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep(), statusStep()] });
  assert.equal(r.state.doneDate, undefined);
});
test("提交空响应后仍可通过状态确认", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep({ raw: "" }), confirmed()] });
  assert.equal(r.state.doneDate, DAY);
});
test("提交同步网络异常后复查，不重复 POST", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep({ throws: true }), confirmed()] });
  assert.equal(r.state.doneDate, DAY); assert.equal(r.calls.filter(c => c.url.endsWith("/daily")).length, 1);
});
test("领取成功但本地保存失败不能报告已保存", () => {
  const r = run({ args: auto(), steps: [refreshStep(), statusStep(), postStep(), confirmed()], failWrite: (k, n) => k === KEY && n === 3 });
  assert.match(r.output, /本地结果保存失败/); assert.equal(r.state.doneDate, undefined);
});
test("重复 HTTP 回调不产生额外提交或通知", () => {
  const r = run({ args: auto(), steps: [refreshStep({ twice: true }), statusStep(status(), { twice: true }), postStep({ twice: true }), confirmed()] });
  assert.equal(r.calls.length, 4); assert.equal(r.notifications.length, 1);
});
test("查询期间跨午夜则不提交", () => {
  const r = run({ args: claim(), now: at(DAY, 1439), steps: [refreshStep(), statusStep(status(), { before: ({ clock }) => { clock.now = at("2026-12-15", 0); } })] });
  assert.equal(r.calls.length, 2); assert.equal(r.state.doneDate, undefined); assert.match(r.output, /日期边界/);
});
test("提交后跨午夜则不写不确定的日期", () => {
  const r = run({ args: claim(), now: at(DAY, 1439), steps: [refreshStep(), statusStep(), postStep(), statusStep(status({ claimed_today: true }), { before: ({ clock }) => { clock.now = at("2026-12-15", 0); } })] });
  assert.equal(r.state.doneDate, undefined); assert.match(r.output, /日期边界/);
});
test("没有回调时总时限会释放锁并结束", () => {
  const r = run({ steps: [refreshStep({ hang: true })], watchdog: true });
  assert.equal(r.store.get(LOCK), ""); assert.match(r.output, /总执行时限/);
});
test("任务正常完成后看门狗不重复结束", () => {
  run({ steps: [refreshStep(), statusStep()], watchdog: true });
});
test("插件保持八条 Cron、独立手动补领和本地凭证参数", () => {
  const rules = plugin.split("\n").filter(line => line.startsWith("cron "));
  assert.equal(rules.length, 8);
  assert.equal(plugin.includes("[MITM]"), false);
  for (const line of rules) {
    assert.match(line, /\{\$\{mode\}, \$\{refresh_token\}\}/);
    assert.match(line, /timeout=90$/);
    assert.match(line, /main\/Ominds\.js/);
  }
  const days = [1, 2, 3, 4, 5, 6, 0];
  rules.slice(0, 7).forEach((line, i) => assert.ok(line.startsWith(`cron "0 ${5 + i * 8} 0 * * ${days[i]}"`)));
  assert.ok(rules[7].startsWith('cron "0 59 0 * * *"'));
  const manual = plugin.split("\n").find(line => line.startsWith("generic "));
  assert.ok(manual.includes('"{\\"mode\\":\\"claim\\"}"'));
  assert.match(manual, /tag="Ominds-claim"/);
});
console.log(`\n${count} Ominds offline tests passed. No live requests were made.`);
