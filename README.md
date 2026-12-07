# Loon Scripts

通过 **Loon 本地参数**配置的脚本。仓库不接收真实账号凭证。

## 星驰 API 自动签到

- 入口：[xingchiapi.com/dashboard](https://xingchiapi.com/dashboard)
- 脚本：[xingchi_checkin_v2.js](./xingchi_checkin_v2.js)
- Raw 地址：

  ```text
  https://raw.githubusercontent.com/Nshandeshu/loon-scripts/main/xingchi_checkin_v2.js
  ```

### 1. 添加远程脚本

先停用旧签到任务，不要让两份任务同时刷新同一份 Token。

在 Loon 添加远程脚本，使用上面的 Raw 地址，设置：

| 项目 | 值 |
|---|---|
| 定时表达式（6字段） | `0 */10 0-2 * * *` |
| 脚本总超时 | 90 秒 |
| 本地参数 / argument | 见下面首次诊断步骤 |

手机时区请使用北京时间。Cron 调度依赖 Loon/iOS 实际运行状态，不能保证每次按时唤醒。

### 2. Token 只填在 Loon，不填进 GitHub

在该任务的 **参数 / argument** 中填写下面的 JSON，把占位文字替换成真实的 **Refresh Token**：

```json
{"mode":"diagnose","refresh_token":"在Loon本地粘贴你的Refresh Token"}
```

注意：

- 使用 Refresh Token，不是调用模型的 API Key。
- JSON 使用英文双引号；不要把 Token 直接当成整段参数，也不要保留占位文字。
- 只在 Loon 本地填写，**不要修改 GitHub 文件、提 Issue 或发截图来提交 Token**。
- Token 只会被脚本用于星驰站点的 HTTPS 刷新接口；脚本不把它上传到本仓库。
- Loon 配置如被备份、同步或分享，参数中的 Token 也可能随配置外传，请妥善保护。

保持诊断模式，手动运行一次。该模式允许在白天运行，会刷新并保存凭证、查询签到状态，**不提交签到领取**。

正常结果为“诊断成功”或服务器确认的“今日已签到”。若刷新/查询失败，先处理日志中对应的阶段，不要直接开启正式模式。

### 3. 诊断成功后删掉参数里的 Token

只有确认诊断成功、凭证已保存后，才把参数**整段替换**成：

```json
{"mode":"auto"}
```

此后脚本读取 Loon 本地持久化存储中的凭证，自动保存轮换后的 Refresh Token。GitHub 更新脚本不需要携带你的 Token。

若重新授权取得了不同的新 Refresh Token，再临时改回第2步的诊断 JSON 运行一次。脚本会识别新初始凭证，避免用旧初始值覆盖已经轮换的新值；成功后再次删掉参数中的 Token。

参数未配置时默认是诊断模式，不会自行签到。删除 Loon 持久化数据会丢失已保存凭证。

### 定时行为

- 北京时间 00:00–01:59 首次运行时，生成当前分钟至01:59之间的随机目标并保存。
- 每10分钟检查一次；例如目标01:37，通常在01:40执行，不是精确到01:37。
- 02:00–02:30 允许补执行；首次运行已在此窗口，也会直接检查补签。
- 02:31 起正式模式不发签到请求。Cron仍会在02:40、02:50触发，但脚本直接跳过。
- 正式模式在白天手动运行会正常跳过，不是接口故障；当天已错过窗口可在网页手动领取。
- 已有服务器确认的当天完成记录后，本地后续任务直接跳过。

### 状态、凭证及请求安全

- 只请求 `https://xingchiapi.com/api/v1`，对齐公开网页客户端的签到调用。
- 沿用状态键 `xingchi_checkin_state_v1`，不会自动清空其他脚本的数据。
- 每次重要状态写入都检查结果；轮换凭证先保存，再进入下一步。
- 成功包校验 `code === 0`，不把HTTP 200、空响应或解析失败直接当成领取成功。
- 提交结果不明确时，只GET复查一次，不立即重复POST。
- 新版执行标记能减少重叠运行，但不是数据库原子锁，也无法保护仍在执行的旧任务。
- 日志仅记录阶段及HTTP/code/reason/message，常见Token和邮箱会脱敏；上传日志前仍须自行检查。
- 已泄露的凭证应在网站撤销对应会话并重新授权。单纯修改脚本不等于旧凭证已失效。

### 验证边界

52项Node.js离线模拟通过，覆盖随机时间、补签、存储失败、业务错误、提交后核验以及远程脚本本地参数初始化/轮换/重新授权。可复查：

```sh
node --check xingchi_checkin_v2.js
node test_xingchi_v2.cjs
```

测试中的Token均为合成数据，HTTP/存储/通知/定时器全部为替身。**尚未完成Loon真机、真实账号签到验证；离线通过不代表线上必定成功。**

## 官方参考

- [Loon新版脚本配置](https://nsloon.app/docs/Script/script_v2/)
- [Loon Script API](https://nsloon.app/docs/Script/script_api/)

本仓库不附带用户原始脚本、真实运行日志、Cookie或账号凭证。请自行遵守站点规则使用，不提供验证码绕过功能。
