"use strict";

// フレーム間の中継だけを行う。content script 同士は直接通信できないため、
// 「どのフレームから来たか」を信頼できる sender.frameId で付与して宛先フレームへ転送する。
browser.runtime.onMessage.addListener((msg, sender) => {
  if (!sender.tab || !msg || msg.kind !== "pmv-relay") return;
  if (!Number.isInteger(msg.toFrameId) || msg.toFrameId < 0) return;
  browser.tabs
    .sendMessage(
      sender.tab.id,
      { kind: "pmv", action: msg.action, fromFrameId: sender.frameId },
      { frameId: msg.toFrameId }
    )
    .catch(() => {});
});
