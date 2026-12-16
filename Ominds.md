# Ominds · Loon 每日领取

站点：<https://openminds.one/>。文件：[Ominds.js](./Ominds.js)、[Ominds.plugin](./Ominds.plugin)。

沿用 xc 插件的低频定时、诊断模式、本地保存 Refresh Token、凭证轮换和通知。OpenMinds 每日领取是**补满当天额度**，并非每次追加固定金额；每天北京时间 0 点刷新。本插件只领取每日额度，不领取邀请奖励或 TG 福利码。

## 安装

在 Loon 中添加以下插件订阅地址：

```text
https://raw.githubusercontent.com/Nshandeshu/loon-scripts/main/Ominds.plugin
```

1. Loon 升级到支持新版脚本语法的 3.5.1(983) 或更新版本，添加插件，手机时区设置为北京时间。
2. 用浏览器正常登录 OpenMinds，完成网站要求的验证。插件参数中 `mode` 保持 `diagnose`，`refresh_token` 填入**网站登录的 Refresh Token**。
3. 手动运行任意 `Ominds-mon` 至 `Ominds-fallback` 任务。诊断只刷新登录并查询状态，不领取。
4. 看到“诊断成功”或“今日领取已核验”且没有存储错误后，清空初始凭证参数，将 `mode` 改为 `auto`。之后读取 Loon 本地保存的轮换凭证。
5. 白天首次补领或漏签时，先完成步骤 3，再手动运行 **Ominds-claim**。该任务使用已保存凭证，不受 00 点窗口限制，不参与定时；运行后通过状态查询确认领取。

也可本地测试：把 `Ominds.js` 导入 Loon，把插件各行脚本路径改成本地 `Ominds.js` 后导入；不要同时启用本地版和远程版。

## 获取 Refresh Token

这与配置模型所用的 `sk-...` API Key 不同。脚本会拒绝把 API Key 当登录凭证。

在本人电脑浏览器中登录 <https://openminds.one/>，打开开发者工具 → Application/应用 → Local Storage/本地存储 → `https://openminds.one`，复制 **`refresh_token`** 的值，只粘贴到 Loon 插件本地参数。不要复制 `auth_token`，不要复制整段 JSON，也不要发到聊天、GitHub 或截图中。

凭证来自当前网页客户端，可能随服务更新改变。若找不到该键或网站拦截请求，先手动在网页领取并检查登录状态；本插件不提供验证码绕过。

成功初始化后，保留参数中的同一初始值不会覆盖已轮换的新 Token，但建议清空初始参数。网站与 Loon 会分别持有会话凭证；网页退出登录或刷新可能令复制的 Token 失效，届时重新正常登录、复制新值，再运行诊断。不要让多个任务共用同一 Refresh Token 并发刷新。

## 定时与保护

- 与 xc 一样，周一至周日分别在 00:05、00:13、00:21、00:29、00:37、00:45、00:53 触发，另有每天 00:59 兜底。以北京时间判定，自动任务 01:00 起不再启动网络流程。
- 已确认今日领取后，同一天自动任务和手动补领直接退出，不发网络请求。诊断仍可查询；更换初始凭证时不会继承旧凭证的完成标记。
- 先查 `enabled`、`claimed_today`、`available`。网站暂停、余额已满、字段缺失均不提交；余额已满不等于“今日已领”，不会写成功标记。
- 每次流程最多一次领取 POST；成功、超时或报错之后均只复查一次状态。HTTP 200 或返回 amount 不能单独作为成功依据。
- 刷新返回的新 Refresh Token 先落盘，保存失败立即停止。执行锁减少重叠，但 Loon 持久化存储不提供原子锁；不要重复安装。
- 跨北京时间午夜时不提交或不记录不确定的领取结果；后续任务重新查服务端状态。
- 总时限 65 秒，单请求超时 15 秒，插件任务超时 90 秒；不进行连续重试。iOS 可能延迟或漏掉后台任务，漏签请网页领取或手动运行 Ominds-claim。
- 参数、持久化存储和 Loon 备份可能含登录凭证，请自行保管。脚本不输出原始响应、请求头或凭证。

## 接口依据与验证边界

2026-12-16 核对本站公开网页：

- 登录刷新：`POST https://openminds.one/api/v1/auth/refresh`，JSON `{refresh_token: ...}`，成功外层为 `code: 0`，`data` 含 `access_token`、`refresh_token`。
- 状态：`GET https://openminds.one/claim/api/status`，Bearer Access Token；响应直接含 `enabled`、`claimed_today`、`available`、`target_usd`、`balance`。
- 领取：`POST https://openminds.one/claim/api/daily`，Bearer Access Token，无请求体；网页使用返回的 `amount` 展示补入额度，随后重查状态。

离线测试使用合成 Token、模拟 HTTP 和 Loon 存储，不会访问真实账号：

```sh
node --check Ominds.js
node test_Ominds.cjs
node test_xc.cjs
```

接口已依据公开网页核对；**尚未用网站登录凭证执行真实领取，也尚未在 Loon 真机验证定时**。网站接口、风控与返回字段可能变化，离线测试不能证明线上一定成功。领取脚本不使用本机已配置的模型 API Key。
