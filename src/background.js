"use strict";

const api = globalThis.browser ?? globalThis.chrome;

const ACTIONS = new Set(["child-maximized", "child-restored", "restore"]);

// content script 同士は直接通信できないため、ここで中継する。
// 送信元フレームは信頼できる sender.frameId で付与する。
api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;

  if (msg.kind === "pmv-css") {
    fetch(api.runtime.getURL("content.css"))
      .then((res) => res.text())
      .then(sendResponse, () => sendResponse(""));
    return true;
  }

  if (!sender.tab || !ACTIONS.has(msg.action)) return;
  const out = {
    kind: "pmv",
    action: msg.action,
    nonce: typeof msg.nonce === "string" ? msg.nonce : undefined,
    fromFrameId: sender.frameId,
  };

  if (msg.kind === "pmv-broadcast") {
    api.tabs.sendMessage(sender.tab.id, out).catch(() => {});
  } else if (msg.kind === "pmv-direct" && Number.isInteger(msg.toFrameId)) {
    api.tabs
      .sendMessage(sender.tab.id, out, { frameId: msg.toFrameId })
      .catch(() => {});
  }
});
