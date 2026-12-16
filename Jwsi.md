# Jwsi · Loon 每日签到

站点：<https://jarvisai.to/dashboard>，签到页：<https://jarvisai.to/perks/>。文件：[Jwsi.js](./Jwsi.js)、[Jwsi.plugin](./Jwsi.plugin)。

沿用 xc / Ominds 的本地参数、凭证轮换、低频定时和兜底。贾维斯按连续签到天数奖励额度；网页显示达到签到积攒上限时，可能本次到账为零但连签仍计数。通知会区分“今日已签”“实际到账”和“额度达到上限”。只执行每日签到，不开补给箱，不绑定 Telegram。

## 安装与凭证

在 Loon 中添加以下插件订阅地址：

```text
https://raw.githubusercontent.com/Nshandeshu/loon-scripts/main/Jwsi.plugin
```

1. 使用 Loon 3.5.1(983) 或更新版本，手机时区设为北京时间，添加插件。
2. 在电脑浏览器正常登录贾维斯并完成网页验证，打开开发者工具 → Application/应用 → Local Storage/本地存储 → `https://jarvisai.to`，复制 `refresh_token` 的值，只粘贴到 Loon 插件的初始凭证参数。不是模型 API Key，也不是 `auth_token`。
3. 模式保持 `diagnose`，手动运行任意 `Jwsi-mon` 至 `Jwsi-fallback` 任务。诊断只刷新登录并查询状态，不提交签到。
4. 看到“诊断成功”或“今日签到已核验”，且没有存储错误后，清空初始凭证输入框，将模式改成 `auto`。
5. 白天需要立即签到时，先完成诊断，再手动运行 **Jwsi-claim**。该任务使用已保存的凭证，不受自动任务的时间窗口限制。

也可将 `Jwsi.js` 导入 Loon，将插件各行脚本地址改成本地脚本路径后导入。只启用一份任务，避免同时刷新同一凭证。

凭证保存在 Loon 本地 `jarvis_checkin_state_v1`，与 Ominds、xc 分开。网页和 Loon 共用复制的 Refresh Token，可能因会话轮换或退出登录失效；出现 401 时在网页重新正常登录，再复制新值运行诊断。保留参数中的相同初始值不会覆盖已轮换凭证，但仍建议初始化后清空。参数、存储、配置备份可能含凭证，请勿公开。

## 定时与结果判断

- 周一到周日分别在 00:05、00:13、00:21、00:29、00:37、00:45、00:53 触发，每天 00:59 兜底；沿用 xc / Ominds 的安排。
- 自动模式只在当日计划时间到 00:59 之间启动请求。当天已确认成功后，后续自动/手动签到不再请求；诊断仍能查询。
- 刷新返回的新 Refresh Token 先保存，失败立即停止；缺少 Access Token 时仍保留已轮换的 Refresh Token。
- 查询服务端 `user.banned`、`checkin.done`、`checkin.today`、`amount`、`streak`。日期须与本次北京时间日期一致；账号停用、字段缺失、异常日期或验证页均不提交。
- `amount` 为零仍可签到以保持连签。成功必须在 POST 后复查到当日 `checkin.done: true`；仅有 HTTP 200 或到账金额不算核验成功。
- 达上限且本次到账为零时明确提示“连签照算”，不会宣称拿到了网页预估的额度。若提交超时后复查已签，只确认签到状态，不猜到账金额。
- 每次最多一次签到 POST，随后只复查一次。单请求超时 15 秒，总时限 65 秒，插件超时 90 秒。临时执行锁减少重叠，但存储没有原子锁，不能保证重复安装情况下互斥。
- iOS 可能延迟或漏掉后台任务，漏签可运行 Jwsi-claim 或在网页签到。执行跨过北京时间午夜时不会把不确定的结果记为成功。

## 接口依据与验证

### 网络错误排查

脚本日志带有“请求超时”“DNS 解析失败”“TLS/证书连接失败”等分类时，说明请求未正常完成；没有 HTTP 状态码不能证明登录凭证失效。保持 `diagnose`，确认 Loon 已连接，在同一网络下用 Safari 打开贾维斯，并在 Loon 请求记录中查看 `jarvisai.to` 命中的规则和节点；必要时切换可用节点后再诊断。浏览器可访问不代表脚本请求必然可访问。

日志仅依据 Loon 错误信息分类，不输出原始错误、凭证或请求体。没有响应正文时不会再猜测网站验证；只有响应中出现相关特征才提示疑似验证页。2026-12-16.2 版本新增这些诊断，但不代表手机端的连接故障已经解决。

2026-12-16 根据贾维斯公开前端代码核对：

- `POST /api/v1/auth/refresh`：JSON `{refresh_token: ...}`；成功响应外层 `code: 0`，`data` 包含 `access_token`、`refresh_token`。
- `GET /perks/api/status`：Bearer Access Token，直接返回 `user`、`checkin` 等对象；`checkin.today` 为 `YYYYMMDD`，`done` 为是否已签。
- `POST /perks/api/checkin`：Bearer Access Token，无请求体。返回 `amount`、`streak`，可能含 `capped`、`cap`；网页随后重新查询状态。

检查命令：

```sh
node --check Jwsi.js
node test_Jwsi.cjs
node test_Ominds.cjs
node test_xc.cjs
```

离线测试仅使用合成凭证和模拟的 Loon HTTP/存储，不访问真实账号。**尚未执行真实账号签到或 Loon 真机验证**。网页代码可能与线上实际响应发生变化，首次使用请先诊断。本任务不读取本机模型 API Key。
