# Yingxia → DD Player：Loon 剪贴板版

当前未确认 DD Player 的外部播放 URL Scheme。作者截图说明的是“不支持导入服务器的 URL Scheme，支持剪贴板识别”，并未说明是否支持从剪贴板识别视频直链。

本版实现：捕获视频请求 → 发出 Loon 通知 → 点击通知复制完整视频链接 → 打开 DD Player，在网络链接播放入口粘贴。如果 DD Player 自动识别视频链接，也可以使用它弹出的提示。

## 配置

1. 在 Loon 中添加远程脚本，脚本地址填写：

   ```text
   https://raw.githubusercontent.com/Nshandeshu/loon-scripts/main/YingxiaDDPlayerLoon.js
   ```

2. 添加 HTTP 请求脚本规则，使用上述远程脚本，不需要读取请求体。匹配表达式如下：

   ```text
   ^https?:\/\/[^/?#]+\/[^?#]*\.(?i:m3u8|mp4|mkv|mov|avi|flv|webm)(?:[?#]|$)
   ```

   使用旧版配置语法时，将下面一行合并进现有的 `[Script]` 区段：

   ```ini
   http-request ^https?:\/\/[^/?#]+\/[^?#]*\.(?i:m3u8|mp4|mkv|mov|avi|flv|webm)(?:[?#]|$) script-path=https://raw.githubusercontent.com/Nshandeshu/loon-scripts/main/YingxiaDDPlayerLoon.js, requires-body=false, timeout=10, tag=Yingxia-DDPlayer, enable=true
   ```

3. HTTPS 视频请求需要在 Loon 中启用 MitM，安装并信任证书，将实际的视频域名加入 MitM 主机名列表。不要直接添加所有域名；视频域名可能与影匣接口域名不同。
4. 允许 Loon 发送通知，并使用支持通知 `clipboard` 字段的版本，建议更新到最新版。
5. 在影匣开始播放后，点击“视频链接 · DD Player”通知，再打开 DD Player 粘贴链接播放。

## 可选：点击通知后打开 DD Player

1. 在 iOS“快捷指令”中新建快捷指令，命名为 `打开DDPlayer`。
2. 添加一个“打开 App”操作，选择 ddPlayer，并先手动运行一次确认能打开。
3. 如需此选项，下载脚本并在 Loon 中作为本地脚本导入，将规则的脚本路径改成本地文件名，再修改脚本开头为：

   ```javascript
   const OPEN_APP_SHORTCUT = "打开DDPlayer";
   ```

点击通知时，Loon 将复制链接并调用这个快捷指令。快捷指令只负责打开 App，不会向 DD Player 传入播放参数。通知点击、剪贴板写入和 App 切换的实际效果仍需在 iPhone 上确认。

## 范围与限制

- 保留完整链接，包括查询参数；同一个链接在 10 分钟内只提示一次。
- 识别以 m3u8、mp4、mkv、mov、avi、flv、webm 结尾的视频路径；忽略 TS/M4S 分片、图片和字幕。没有这些后缀的播放地址不会触发。
- 只复制视频链接。依赖 Cookie、Referer、User-Agent 等请求头的片源，单独粘贴链接可能无法播放。
- 此规则会匹配 Loon 能看到的所有符合条件的视频请求，不能按来源 App 区分。可按实际片源域名收窄规则。
- 原始 `YingxiaPlayerJump.js` 保留；使用时请停用旧脚本规则，避免重复提示。

## 验证

Node.js 模拟验证已通过：完整链接保留、10 分钟去重与到期、分片过滤、缺少请求上下文、存储损坏或不可用、通知异常时放行请求、可选快捷指令名称编码。尚未完成 iPhone 上的 Loon 通知点击、剪贴板写入、App 切换与 DD Player 播放验证。

Loon 通知接口文档：https://loon0x00.github.io/docs/Script/script_api#6-通知
