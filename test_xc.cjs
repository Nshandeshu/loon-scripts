// 离线回归：只运行新版脚本，HTTP 和 Loon API 全部为内存模拟。
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const SOURCE = fs.readFileSync(__dirname + '/xc.js', 'utf8');
const KEY = 'xingchi_checkin_state_v1', LOCK = KEY + '_v2_lock';
const RT = 'rt_FAKE_INITIAL_0000000000000001';
const RT2 = 'rt_FAKE_ROTATED_0000000000000002';
const AT = 'eyJFAKE000000000000.eyJFAKE111111111111.FAKE2222222222222';
const TODAY = '2026-12-07';
const refresh = () => ({ code: 0, data: { access_token: AT, refresh_token: RT2 } });
const status = (claimed = false) => ({ code: 0, data: { enabled: true, claimed_today: claimed, amount: 0.25 } });
const claimed = () => ({ code: 0, data: { amount: 0.25, status: { enabled: true, claimed_today: true } } });
function run(o = {}) {
  const stamp = Date.parse((o.day || TODAY) + 'T' + (o.time || '00:10') + ':00+08:00');
  class Clock extends Date { constructor(...a) { super(...(a.length ? a : [stamp])); } static now() { return stamp; } }
  const store = Object.assign({}, o.store);
  if (!o.noState && !Object.hasOwn(store, KEY)) store[KEY] = JSON.stringify(Object.assign({ refreshToken: RT }, o.state));
  const calls = [], logs = [], notices = [], timers = new Map(); let done = 0, nextTimer = 1, writes = 0;
  const queue = [...(o.replies || [])];
  const math = Object.create(Math); math.random = () => o.random === undefined ? 0.5 : o.random;
  let source = SOURCE.replace('var MANUAL_TEST = true;', 'var MANUAL_TEST = ' + (o.manual !== false) + ';');
  if (o.initial) source = source.replace('var INITIAL_REFRESH_TOKEN = "";', 'var INITIAL_REFRESH_TOKEN = ' + JSON.stringify(o.initial) + ';');
  const context = {
    Date: Clock, Math: math, console: { log: x => logs.push(String(x)) },
    setTimeout: (f, ms) => { const id = nextTimer++; timers.set(id, { f, ms }); return id; },
    ...(o.noClearTimeout ? {} : { clearTimeout: id => timers.delete(id) }), $done: () => { done++; },
    $notification: { post: (...a) => notices.push(a) },
    $persistentStore: {
      read: k => { if (o.readThrow === k) throw Error('fake read error'); return store[k] || null; },
      write: (v, k) => { writes++; if (o.writeFail && o.writeFail(k, v, writes)) return false; store[k] = v; return true; }
    }
  };
  function request(method, options, cb) {
    calls.push({ method, ...options });
    const reply = queue.shift();
    if (reply === 'pending') return;
    if (reply === undefined) throw Error('Unexpected simulated HTTP request');
    if (reply && reply.network) { cb('fake network error', null, null); return; }
    const r = reply && reply.payload !== undefined ? reply : { payload: reply };
    cb(null, r.response || { status: r.http || 200 }, typeof r.payload === 'string' ? r.payload : JSON.stringify(r.payload));
  }
  if (Object.hasOwn(o, 'argumentObject')) context.$argument = o.argumentObject;
  else if (Object.hasOwn(o, 'argument')) context.$argument = typeof o.argument === 'string' ? o.argument : JSON.stringify(o.argument);
  context.$httpClient = { get: (x, cb) => request('GET', x, cb), post: (x, cb) => request('POST', x, cb) };
  vm.runInNewContext(source, context, { timeout: 1500 });
  const result = { calls, logs, notices, store, timers, get done() { return done; },
    state: () => JSON.parse(store[KEY] || '{}'), fire: () => [...timers.values()].forEach(t => t.f()) };
  for (const c of calls) assert.ok(c.url.startsWith('https://xingchiapi.com/api/v1/'));
  assert.ok(!logs.join('\n').includes(RT)); assert.ok(!logs.join('\n').includes(RT2)); assert.ok(!logs.join('\n').includes(AT));
  if (done) assert.equal(done, 1, 'must finish exactly once');
  return result;
}
let passed = 0;
function test(name, body) { body(); passed++; console.log('PASS ' + name); }
function finished(r, n) { assert.equal(r.done, 1); assert.equal(r.calls.length, n); assert.equal(r.timers.size, 0); assert.equal(r.store[LOCK], ''); }
function notDone(r) { assert.notEqual(r.state().doneDate, TODAY); }

test('默认诊断模式仅刷新和查询，不提交签到', () => {
  const r = run({ replies: [refresh(), status()] }); finished(r, 2); notDone(r);
  assert.equal(r.calls.filter(c => c.method === 'POST' && c.url.endsWith('/user/checkin')).length, 0);
  assert.equal(r.state().refreshToken, RT2);
});
test('查询使用网站同源API、用户请求头和北京时间参数', () => {
  const r = run({ replies: [refresh(), status()] });
  assert.equal(r.calls[1].headers['X-User-UI-Request'], '1');
  assert.equal(r.calls[1].headers.Authorization, 'Bearer ' + AT);
  assert.ok(r.calls[1].url.endsWith('/user/checkin?timezone=Asia%2FShanghai'));
  assert.deepEqual(JSON.parse(r.calls[0].body), { refresh_token: RT });
});
test('00:00早于周一计划时间，正常跳过且不发请求', () => {
  const r = run({ manual: false, time: '00:00' }); finished(r, 0);
  assert.ok(r.logs.some(x => x.includes('今日计划=周一 00:05'))); assert.equal(r.notices.length, 0);
});
test('七天按各自计划时间执行一次，星期映射使用北京时间', () => {
  const days = ['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-12','2026-12-13'];
  const times = ['00:05','00:13','00:21','00:29','00:37','00:45','00:53'];
  days.forEach((day, i) => {
    const r = run({ manual:false, day, time:times[i], replies:[refresh(),status(),claimed()] });
    assert.equal(r.state().doneDate, day); assert.equal(r.calls.length,3); assert.equal(r.done,1);
    assert.ok(r.logs.some(x => x.includes('今日计划=周' + '一二三四五六日'[i] + ' ' + times[i])));
  });
});
test('计划时间之后未成功时00:59兜底仍会尝试', () => {
  const r = run({ manual:false, time:'00:59', replies:[refresh(),status(),claimed()] });
  finished(r,3); assert.equal(r.state().doneDate,TODAY);
});
test('01:00起不再发请求，避免超过一小时窗口', () => {
  const r = run({ manual:false, time:'01:00' }); finished(r,0);
  assert.ok(r.logs.some(x => x.includes('超过 00:59')));
});
test('兜底时本地已有签到记录则不刷新凭证或请求接口', () => {
  const r = run({ manual:false, time:'00:59', state:{doneDate:TODAY} }); finished(r,0);
  assert.ok(r.logs.some(x => x.includes('今日已签到')));
});
test('正式模式已完成当天不再刷新', () => {
  const r = run({ manual: false, state: { doneDate: TODAY } }); finished(r, 0);
});
test('诊断可在白天运行并重新查询本地已完成记录', () => {
  const r = run({ time: '15:10', state: { doneDate: TODAY }, replies: [refresh(), status(true)] }); finished(r, 2);
});
test('新的一天不会被昨天已签到记录拦截', () => {
  const r = run({ manual: false, time: '00:59', state: { date: '2026-12-06', doneDate: '2026-12-06', targetMinute: 5 }, replies: [refresh(), status(), claimed()] });
  finished(r, 3); assert.equal(r.state().doneDate, TODAY);
});
test('初始新Token导入且版本标记持久化', () => {
  const r = run({ initial: RT, noState: true, replies: [refresh(), status()] }); finished(r, 2);
  assert.equal(r.state().tokenVersion, '2026-12-07-v2-01'); assert.equal(r.state().refreshToken, RT2);
});
test('再次运行不能用初始Token覆盖已经轮换的新Token', () => {
  const r = run({ initial: RT, state: { refreshToken: RT2, tokenVersion: '2026-12-07-v2-01' }, replies: [refresh(), status()] });
  finished(r, 2); assert.equal(JSON.parse(r.calls[0].body).refresh_token, RT2);
});
test('空凭证明确失败且不联网', () => {
  const r = run({ noState: true }); finished(r, 0); assert.ok(r.logs.some(x => x.includes('没有可用的 Refresh Token')));
});
test('初始Token保存失败时立即终止', () => {
  const r = run({ initial: RT, noState: true, writeFail: k => k === KEY }); finished(r, 0);
});
test('计划前无需保存随机目标，也不改写已有凭证', () => {
  const r = run({ manual: false, time: '00:00', writeFail: k => k === KEY }); finished(r, 0);
  assert.equal(r.state().refreshToken, RT); assert.ok(!Object.hasOwn(r.state(), 'targetMinute'));
});
test('轮换Token保存失败时不查询不签到', () => {
  const r = run({ replies: [refresh()], writeFail: k => k === KEY }); finished(r, 1);
});
test('200但code非零的刷新响应不得算成功', () => {
  const r = run({ replies: [{ code: 123, message: 'invalid token' }] }); finished(r, 1); notDone(r);
});
test('401错误只记录安全的code、reason和message', () => {
  const r = run({ replies: [{ http: 401, payload: { code: 401, reason: 'REFRESH_TOKEN_EXPIRED', message: 'Expired ' + RT } }] });
  finished(r, 1); assert.ok(r.logs.some(x => x.includes('HTTP 401') && x.includes('REFRESH_TOKEN_EXPIRED')));
});
test('刷新网络失败不继续后续请求', () => { const r = run({ replies: [{ network: true }] }); finished(r, 1); });
test('缺少access_token时仍先保存有效的轮换Token', () => {
  const r = run({ replies: [{ code: 0, data: { refresh_token: RT2 } }] }); finished(r, 1); assert.equal(r.state().refreshToken, RT2);
});
test('缺少refresh_token的响应不得继续签到', () => {
  const r = run({ replies: [{ code: 0, data: { access_token: AT } }] }); finished(r, 1);
});
test('查询业务失败不能继续提交签到', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), { code: 403, message: 'restricted' }] }); finished(r, 2); notDone(r);
});
test('查询空对象不能视为可签到状态', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), { code: 0, data: {} }] }); finished(r, 2); notDone(r);
});
test('查询claimed_today字符串不能冒充布尔状态', () => {
  const r = run({ replies: [refresh(), { code: 0, data: { enabled: true, claimed_today: 'false' } }] }); finished(r, 2); notDone(r);
});
test('签到未开放时不提交', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), { code: 0, data: { enabled: false } }] }); finished(r, 2); notDone(r);
});
test('查询服务器已签到时记录并停止', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), status(true)] }); finished(r, 2); assert.equal(r.state().doneDate, TODAY);
});
test('重复领取reason可以识别为今日已签到', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), status(), { http: 409, payload: { code: 409, reason: 'CHECKIN_ALREADY_CLAIMED' } }] });
  finished(r, 3); assert.equal(r.state().doneDate, TODAY);
});
test('200空响应不能误记成功，复查仍未领取则失败', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), status(), '', status()] }); finished(r, 4); notDone(r);
});
test('200无效JSON不能误记成功', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), status(), '<html>not json</html>', status()] }); finished(r, 4); notDone(r);
});
test('200业务失败不能误记成功', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), status(), { code: 999, message: 'failed' }, status()] }); finished(r, 4); notDone(r);
});
test('响应标记success=false时仍需复查，不直接认成功', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), status(), { code: 0, success: false, data: { status: { claimed_today: true } } }, status()] });
  finished(r, 4); notDone(r);
});
test('签到返回不完整时，以复查已领取作为最终依据', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), status(), { code: 0, data: { amount: '0.25' } }, status(true)] });
  finished(r, 4); assert.equal(r.state().doneDate, TODAY);
});
test('提交网络中断时只GET复查，不能再次POST', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), status(), { network: true }, status(true)] });
  finished(r, 4); assert.equal(r.state().doneDate, TODAY);
  assert.equal(r.calls.filter(c => c.method === 'POST' && c.url.endsWith('/user/checkin')).length, 1);
});
test('复查失败不得保存已领取', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), status(), { code: 0, data: {} }, { network: true }] }); finished(r, 4); notDone(r);
});
test('签到结果无法落盘时告知服务器已确认，但本地保存失败', () => {
  const r = run({ manual: false, time: '00:59', replies: [refresh(), status(), claimed()], writeFail: (k, v) => k === KEY && JSON.parse(v).doneDate === TODAY });
  finished(r, 3); notDone(r); assert.ok(r.logs.some(x => x.includes('服务器已确认今日领取')));
});
test('Cloudflare/验证码HTML仅提示拦截，不输出原文或绕过', () => {
  const r = run({ replies: [{ http: 403, payload: '<html>Cloudflare captcha PRIVATE_BODY_123</html>' }] }); finished(r, 1);
  assert.ok(r.logs.some(x => x.includes('疑似网站验证'))); assert.ok(!r.logs.join().includes('PRIVATE_BODY_123'));
});
test('并发新版任务有未到期标记时无网络请求', () => {
  const expires = Date.parse(TODAY + 'T00:11:00+08:00');
  const r = run({ store: { [LOCK]: JSON.stringify({ owner: 'another', expires }) } });
  assert.equal(r.done, 1); assert.equal(r.calls.length, 0); assert.equal(JSON.parse(r.store[LOCK]).owner, 'another');
});
test('过期执行标记可以被新一轮接管', () => {
  const r = run({ store: { [LOCK]: JSON.stringify({ owner: 'old', expires: 1 }) }, replies: [refresh(), status()] }); finished(r, 2);
});
test('损坏的持久化状态明确停止，不覆盖凭证', () => {
  const r = run({ store: { [KEY]: '{corrupted' } }); finished(r, 0); assert.equal(r.store[KEY], '{corrupted');
});
test('状态读取失败不发送任何请求', () => { const r = run({ readThrow: KEY }); finished(r, 0); });
test('总执行时限触发后只结束一次并释放执行标记', () => {
  const r = run({ replies: ['pending'] }); assert.equal(r.done, 0); assert.equal(r.timers.size, 1);
  r.fire(); finished(r, 1);
});
test('Loon运行时没有clearTimeout也能结束一次并释放锁', () => {
  const r = run({ noClearTimeout:true, replies:[refresh(),status()] });
  assert.equal(r.done,1); assert.equal(r.calls.length,2); assert.equal(r.store[LOCK],'');
  r.fire(); assert.equal(r.done,1);
});

test('八个Cron每天仅包含当日主任务和00:59兜底', () => {
  const weekdays = [1,2,3,4,5,6,0], minutes = [5,13,21,29,37,45,53];
  const ticks = weekdays.map((day,i) => ({day, minute:minutes[i]}));
  assert.equal(new Set(ticks.map(x => x.day)).size, 7);
  assert.ok(ticks.every((x,i) => x.minute >= 5 && x.minute <= 53 && (i === 0 || x.minute > ticks[i-1].minute)));
  const plugin = fs.readFileSync(__dirname + '/xc.plugin','utf8');
  const entries = plugin.split('\n').filter(x => x.startsWith('cron '));
  assert.equal(entries.length, 8);
  for (let i=0;i<7;i++) assert.ok(entries[i].includes('0 '+minutes[i]+' 0 * * '+weekdays[i]+'"'));
  assert.ok(entries[7].includes('0 59 0 * * *'));
  assert.ok(entries.every(x => x.includes('timeout=90')));
});
test('插件配置不会修改凭证存储键', () => {
  assert.ok(SOURCE.includes('var STORE_KEY = "xingchi_checkin_state_v1";'));
});
test('远程参数可诊断并将新Token保存在本地，不写入源码', () => {
  const r = run({ noState: true, argument: { mode: 'diagnose', refresh_token: RT }, replies: [refresh(), status()] });
  finished(r, 2); assert.equal(r.state().refreshToken, RT2); assert.ok(r.state().tokenVersion.startsWith('argument-v1-'));
  assert.ok(SOURCE.includes('var INITIAL_REFRESH_TOKEN = "";'));
});
test('本地mode=auto可启用远程版签到，不需要修改GitHub', () => {
  const r = run({ time: '00:59', argument: { mode: 'auto' }, replies: [refresh(), status(), claimed()] });
  finished(r, 3); assert.equal(r.state().doneDate, TODAY);
});
test('插件对象的null凭证表示清空，仍使用持久化凭证', () => {
  const r = run({ time:'00:59', argumentObject:{mode:'auto',refresh_token:null}, replies:[refresh(),status(),claimed()] });
  finished(r,3); assert.equal(r.state().doneDate,TODAY);
});
test('诊断成功后移除参数中的Token，后续继续使用保存的轮换Token', () => {
  const first = run({ noState: true, argument: { mode: 'diagnose', refresh_token: RT }, replies: [refresh(), status()] });
  const r = run({ store: first.store, argument: { mode: 'diagnose' }, replies: [refresh(), status()] });
  finished(r, 2); assert.equal(JSON.parse(r.calls[0].body).refresh_token, RT2);
});
test('参数中保留相同初始Token不能覆盖新轮换Token', () => {
  const first = run({ noState: true, argument: { mode: 'diagnose', refresh_token: RT }, replies: [refresh(), status()] });
  const r = run({ store: first.store, argument: { mode: 'diagnose', refresh_token: RT }, replies: [refresh(), status()] });
  finished(r, 2); assert.equal(JSON.parse(r.calls[0].body).refresh_token, RT2);
});
test('参数换新Token可自动识别，不必手动改版本标记', () => {
  const first = run({ noState: true, argument: { mode: 'diagnose', refresh_token: RT }, replies: [refresh(), status()] });
  const third = 'rt_FAKE_RELOGIN_33333333333333333';
  const r = run({ store: first.store, argument: { mode: 'diagnose', refresh_token: third }, replies: [refresh(), status()] });
  finished(r, 2); assert.equal(JSON.parse(r.calls[0].body).refresh_token, third);
  assert.notEqual(first.state().tokenVersion, r.state().tokenVersion); assert.ok(!r.logs.join().includes(third));
});
test('无效JSON参数明确失败且不打印参数原文', () => {
  const r = run({ argument: '{INVALID_SECRET_ARGUMENT_' + RT });
  assert.equal(r.done, 1); assert.equal(r.calls.length, 0); assert.ok(!r.logs.join().includes('INVALID_SECRET_ARGUMENT_'));
});
test('无效运行模式不能意外触发签到', () => {
  const r = run({ argument: { mode: 'true', refresh_token: RT } }); assert.equal(r.done, 1); assert.equal(r.calls.length, 0);
});
test('参数Token占位文本不能覆盖已有凭证', () => {
  const r = run({ argument: { mode: 'diagnose', refresh_token: '填写你自己的RefreshToken占位符' } });
  assert.equal(r.done, 1); assert.equal(r.calls.length, 0); assert.equal(r.state().refreshToken, RT);
});
test('空参数保持原来的本地脚本用法', () => {
  const r = run({ argument: '', replies: [refresh(), status()] }); finished(r, 2);
});
test('插件对象可完成首次诊断与初始化保存', () => {
  const r = run({ noState: true, argumentObject: { mode: 'diagnose', refresh_token: RT }, replies: [refresh(), status()] });
  finished(r, 2); assert.equal(r.state().refreshToken, RT2); notDone(r);
});
test('插件auto模式凭证留空时使用已有本地凭证', () => {
  const r = run({ time: '00:59', argumentObject: { mode: 'auto', refresh_token: '' }, replies: [refresh(), status(), claimed()] });
  finished(r, 3); assert.equal(r.state().doneDate, TODAY);
});
test('插件保存后清空初始凭证仍使用最新轮换值', () => {
  const first = run({ noState: true, argumentObject: { mode: 'diagnose', refresh_token: RT }, replies: [refresh(), status()] });
  const r = run({ store: first.store, argumentObject: { mode: 'diagnose', refresh_token: '' }, replies: [refresh(), status()] });
  finished(r, 2); assert.equal(JSON.parse(r.calls[0].body).refresh_token, RT2);
});
test('插件对象非法mode不会意外触发签到', () => {
  const r = run({ argumentObject: { mode: true, refresh_token: RT } }); assert.equal(r.done, 1); assert.equal(r.calls.length, 0);
});
test('Loon未配置参数返回null时保持默认诊断模式', () => {
  const r = run({ argumentObject: null, replies: [refresh(), status()] }); finished(r, 2); notDone(r);
});
test('插件静态校验：固定远程Cron、声明本地参数、不包含MitM或真实凭证', () => {
  const p = fs.readFileSync(__dirname + '/xc.plugin', 'utf8');
  assert.ok(p.includes('cron "0 59 0 * * *" then script('));
  assert.ok(!p.includes('*/10'));
  assert.ok(p.includes('https://raw.githubusercontent.com/Nshandeshu/loon-scripts/main/xc.js'));
  assert.ok(p.includes('{${mode}, ${refresh_token}}'));
  assert.ok(p.includes('mode = select,"diagnose","auto"'));
  assert.ok(p.includes('refresh_token = input,""')); assert.ok(p.includes('timeout=90'));
  assert.ok(!p.includes('[Mitm]')); assert.ok(!/rt_[0-9a-f]{32,}/i.test(p));
});
test('两周内每天主计划前一分钟跳过、到点和稍晚均可执行', () => {
  const targets = [5,13,21,29,37,45,53];
  for (let i = 0; i < 14; i++) {
    const day = '2026-12-' + String(7 + i).padStart(2, '0');
    const target = targets[i % 7], at = m => '00:' + String(m).padStart(2, '0');
    const early = run({ manual:false, day, time:at(target - 1) }); finished(early,0);
    for (const minute of [target, target + 1, 59]) {
      const r = run({ manual:false, day, time:at(minute), replies:[refresh(),status(),claimed()] });
      finished(r,3); assert.equal(r.state().doneDate,day);
    }
    for (const time of ['01:00','02:30','12:00','23:59']) {
      const late = run({ manual:false, day, time }); finished(late,0);
    }
  }
});
test('按配置中的数值星期约定枚举两周：每天正好两条且时间与计划一致', () => {
  // 此处验证文件与数值Cron约定一致，不冒充Loon实际解析器/调度验证。
  const entries = fs.readFileSync(__dirname + '/xc.plugin','utf8').split('\n')
    .filter(x => x.startsWith('cron ')).map(x => {
      const match = x.match(/^cron "([^"]+)".*tag="([^"]+)"/); assert.ok(match);
      return {fields:match[1].split(' '), tag:match[2]};
    });
  assert.equal(new Set(entries.map(x => x.tag)).size,8);
  for (let i = 0; i < 14; i++) {
    const weekday = (i + 1) % 7, ticks = [];
    for (let minute = 0; minute < 1440; minute++) {
      for (const e of entries) {
        const [s,m,h,dom,month,dow] = e.fields;
        assert.equal(s,'0'); assert.equal(dom,'*'); assert.equal(month,'*');
        if (+h === Math.floor(minute / 60) && +m === minute % 60 && (dow === '*' || +dow === weekday)) ticks.push(minute);
      }
    }
    assert.deepEqual(ticks,[[5,13,21,29,37,45,53][i % 7],59]);
  }
});
test('主任务成功后00:59兜底只读完成记录，不再刷新或写入凭证', () => {
  const first = run({ manual:false, time:'00:05', replies:[refresh(),status(),claimed()] }); finished(first,3);
  const r = run({ manual:false, time:'00:59', store:first.store, writeFail:k => {
    assert.notEqual(k,KEY); return false;
  }});
  finished(r,0); assert.equal(r.store[KEY],first.store[KEY]);
});
test('主任务查询失败后兜底沿用刚轮换的凭证再次尝试', () => {
  const first = run({ manual:false, time:'00:05', replies:[refresh(),{network:true}] }); finished(first,2); notDone(first);
  const r = run({ manual:false, time:'00:59', store:first.store, replies:[refresh(),status(),claimed()] });
  finished(r,3); assert.equal(JSON.parse(r.calls[0].body).refresh_token,RT2); assert.equal(r.state().doneDate,TODAY);
});
test('旧版未来随机目标不再阻止新主计划执行', () => {
  const r = run({ manual:false, time:'00:05', state:{date:TODAY,targetMinute:119}, replies:[refresh(),status(),claimed()] });
  finished(r,3); assert.equal(r.state().doneDate,TODAY);
});
test('白天已有成功记录时优先提示已签到，并且不导入替换初始凭证', () => {
  const r = run({ manual:false, time:'12:00', initial:RT2, state:{doneDate:TODAY}, writeFail:k => {
    assert.notEqual(k,KEY); return false;
  }});
  finished(r,0); assert.equal(r.state().refreshToken,RT);
  assert.ok(r.logs.some(x => x.includes('今日已签到'))); assert.ok(!r.logs.some(x => x.includes('已超过')));
});
console.log(JSON.stringify({ passed, failed: 0, mode: 'offline Loon API mocks; no real network or credentials' }));
