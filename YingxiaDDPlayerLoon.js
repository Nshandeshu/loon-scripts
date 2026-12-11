/*
 * Yingxia 视频链接 → DD Player（Loon 剪贴板版）
 * 点击通知复制视频链接，再打开 DD Player，使用网络链接播放。
 * 尚未确认 DD Player 的外部播放 URL Scheme，不使用猜测的协议。
 * 需要支持通知 clipboard 字段的 Loon 版本，建议更新到最新版。
 *
 * 可选：在系统“快捷指令”中新建一个仅含“打开 App → ddPlayer”的快捷指令，
 * 把它的名字填入下面的 OPEN_APP_SHORTCUT。点击通知时会同时运行它。
 * 这只负责打开 App；仍需由 DD Player 识别或手动粘贴视频链接。
 */
const OPEN_APP_SHORTCUT = "";
const SEEN_KEY = "yingxia_ddplayer_loon_seen";
const DEDUP_MS = 10 * 60 * 1000;

try {
  const url = (typeof $request !== "undefined" && $request && $request.url) || "";
  if (isVideo(url) && !seenRecently(url)) {
    const attach = { clipboard: url };
    if (OPEN_APP_SHORTCUT) {
      attach.openUrl = "shortcuts://run-shortcut?name=" + encodeURIComponent(OPEN_APP_SHORTCUT);
    }
    $notification.post(
      "视频链接 · DD Player",
      hostOf(url),
      "点此复制链接，再到 DD Player 的网络链接播放入口粘贴。",
      attach
    );
  }
} catch (e) {
  console.log("[YingxiaDDPlayerLoon] " + String(e));
} finally {
  $done({});
}

function isVideo(url) {
  return /^https?:\/\/[^/?#]+\/[^?#]*\.(m3u8|mp4|mkv|mov|avi|flv|webm)(?:[?#]|$)/i.test(url);
}

function hostOf(url) {
  const match = url.match(/^https?:\/\/([^/?#]+)/i);
  return match ? match[1] : "";
}

function seenRecently(url) {
  try {
    const now = Date.now();
    let seen;
    try { seen = JSON.parse($persistentStore.read(SEEN_KEY) || "{}"); } catch (e) {}
    if (!seen || typeof seen !== "object" || Array.isArray(seen)) seen = {};
    for (const key of Object.keys(seen)) {
      if (typeof seen[key] !== "number" || now - seen[key] >= DEDUP_MS) delete seen[key];
    }
    if (Object.prototype.hasOwnProperty.call(seen, url)) return true;
    seen[url] = now;
    $persistentStore.write(JSON.stringify(seen), SEEN_KEY);
  } catch (e) {
    console.log("[YingxiaDDPlayerLoon] 去重存储不可用，本次仍发送通知。");
  }
  return false;
}
