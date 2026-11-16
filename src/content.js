"use strict";

(() => {
  if (window.__pmvLoaded) return;
  window.__pmvLoaded = true;

  const api = globalThis.browser ?? globalThis.chrome;

  const MIN_W = 160;
  const MIN_H = 90;
  const IDLE_HIDE_MS = 2500;
  const PAIR_TTL_MS = 5000;
  const IS_TOP = window === window.top;

  const ICON_MAX = "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5";
  const ICON_MIN = "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5";

  const SVG_NS = "http://www.w3.org/2000/svg";
  function makeIcon(d) {
    const svg = document.createElementNS(SVG_NS, "svg");
    const attrs = {
      viewBox: "0 0 24 24",
      width: "20",
      height: "20",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    };
    for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
    return svg;
  }

  // 拡大中の状態。null なら通常表示。
  // { target, marked: [[el, attr]], styles: [HTMLStyleElement], childFrameId: number|null }
  let maximized = null;
  let hoveredVideo = null;
  let cssTextPromise = null;

  // ---------- DOM ヘルパー ----------

  // 閉じた shadow root も辿る。Firefox は要素のプロパティ、Chrome は chrome.dom で取得する。
  function shadowOf(el) {
    if (el.openOrClosedShadowRoot) return el.openOrClosedShadowRoot;
    if (api.dom && api.dom.openOrClosedShadowRoot && el instanceof HTMLElement) {
      try {
        return api.dom.openOrClosedShadowRoot(el);
      } catch {
        return el.shadowRoot || null;
      }
    }
    return el.shadowRoot || null;
  }

  const parentOf = (node) => {
    const p = node.parentNode;
    if (!p) return null;
    if (p instanceof ShadowRoot) return p.host;
    return p.nodeType === Node.ELEMENT_NODE ? p : null;
  };

  const isBigEnough = (r) => r.width >= MIN_W && r.height >= MIN_H;

  const contains = (r, x, y) =>
    x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

  function collectDeep(root, selector, out) {
    for (const el of root.querySelectorAll(selector)) out.push(el);
    for (const el of root.querySelectorAll("*")) {
      const sr = shadowOf(el);
      if (sr) collectDeep(sr, selector, out);
    }
    return out;
  }

  function deepVideoFromPoint(root, x, y, depth = 0) {
    if (depth > 8 || !root.elementsFromPoint) return null;
    for (const el of root.elementsFromPoint(x, y)) {
      if (el instanceof HTMLVideoElement) return el;
      const sr = shadowOf(el);
      if (sr && sr !== root) {
        const found = deepVideoFromPoint(sr, x, y, depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  function videoAt(x, y) {
    let v = deepVideoFromPoint(document, x, y);
    if (!v) {
      // pointer-events: none の動画など、ヒットテストに出てこないものを矩形で探す
      v = collectDeep(document, "video", []).find((c) =>
        contains(c.getBoundingClientRect(), x, y)
      );
    }
    if (!v || !isBigEnough(v.getBoundingClientRect())) return null;
    return v;
  }

  // 動画とほぼ同じ大きさの祖先（＝独自コントロールを含むプレイヤー本体）まで遡る
  function playerContainer(video) {
    const vr = video.getBoundingClientRect();
    let el = video;
    for (let p = parentOf(el); p; p = parentOf(p)) {
      if (p === document.body || p === document.documentElement) break;
      const r = p.getBoundingClientRect();
      const similar =
        r.width >= vr.width * 0.95 &&
        r.width <= vr.width * 1.05 + 2 &&
        r.height >= vr.height * 0.95 &&
        r.height <= vr.height * 1.05 + 2;
      if (!similar) break;
      el = p;
    }
    return el;
  }

  // ---------- 拡大 / 復元 ----------

  function loadCssText() {
    if (!cssTextPromise) {
      cssTextPromise = api.runtime
        .sendMessage({ kind: "pmv-css" })
        .then((text) => (typeof text === "string" ? text : ""))
        .catch(() => "");
    }
    return cssTextPromise;
  }

  // content script の CSS は shadow root の中には効かないので、同じ内容を注入する
  async function injectShadowStyles(state) {
    const roots = new Set();
    for (const [el] of state.marked) {
      const root = el.getRootNode();
      if (root instanceof ShadowRoot) roots.add(root);
    }
    if (roots.size === 0) return;
    const text = await loadCssText();
    if (maximized !== state) return;
    for (const root of roots) {
      const style = document.createElement("style");
      style.textContent = text;
      root.appendChild(style);
      state.styles.push(style);
    }
  }

  function mark(el, value, marked) {
    el.setAttribute("data-pmv", value);
    marked.push([el, "data-pmv"]);
  }

  function maximize(target, video, childFrameId) {
    if (maximized) restore({ up: false, down: true });

    const marked = [];

    if (video && video !== target) {
      mark(video, "video", marked);
      for (let p = parentOf(video); p && p !== target; p = parentOf(p)) {
        mark(p, "inner", marked);
      }
    }
    mark(target, "target", marked);
    for (let p = parentOf(target); p; p = parentOf(p)) {
      if (p === document.documentElement) break;
      mark(p, "ancestor", marked);
    }
    document.documentElement.setAttribute("data-pmv-root", "");
    marked.push([document.documentElement, "data-pmv-root"]);

    maximized = { target, marked, styles: [], childFrameId: childFrameId ?? null };
    injectShadowStyles(maximized);
    notifyParentMaximized();
    afterLayoutChange();
  }

  function restore({ up, down }) {
    if (!maximized) return;
    const { marked, styles, childFrameId } = maximized;
    maximized = null;
    for (const [el, attr] of marked) el.removeAttribute(attr);
    for (const s of styles) s.remove();
    if (down && childFrameId !== null) {
      send({ kind: "pmv-direct", toFrameId: childFrameId, action: "restore" });
    }
    if (up && !IS_TOP) send({ kind: "pmv-broadcast", action: "child-restored" });
    afterLayoutChange();
  }

  function afterLayoutChange() {
    // 多くのプレイヤーは resize を契機に内部レイアウトを再計算する
    window.dispatchEvent(new Event("resize"));
    updateButton();
  }

  // ---------- フレーム間連携 ----------
  //
  // 子フレームで動画を拡大したら、親ページ側でその iframe 自体も拡大する必要がある。
  // 親が「どの iframe か」を知るには postMessage の event.source を使うしかないが、
  // postMessage はページのスクリプトからも送れてしまう。そこで使い捨ての nonce を
  // postMessage と background 経由（拡張だけが使える経路）の両方で送り、
  // 両方が揃ったときだけ親が動く。

  function send(msg) {
    try {
      const p = api.runtime.sendMessage(msg);
      if (p && p.catch) p.catch(() => {});
    } catch {
      // 拡張の再読み込み直後など、接続が切れている場合は何もしない
    }
  }

  function newNonce() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function notifyParentMaximized() {
    if (IS_TOP) return;
    const nonce = newNonce();
    send({ kind: "pmv-broadcast", action: "child-maximized", nonce });
    window.parent.postMessage({ __pmvNonce: nonce }, "*");
  }

  // nonce -> { frameId?, source? }
  const pendingPairs = new Map();

  function pair(nonce, part) {
    let entry = pendingPairs.get(nonce);
    if (!entry) {
      if (pendingPairs.size >= 32) return;
      entry = {};
      pendingPairs.set(nonce, entry);
      setTimeout(() => pendingPairs.delete(nonce), PAIR_TTL_MS);
    }
    Object.assign(entry, part);
    if (entry.frameId === undefined || !entry.source) return;

    pendingPairs.delete(nonce);
    const frameEl = collectDeep(document, "iframe, frame", []).find((f) => {
      try {
        return f.contentWindow === entry.source;
      } catch {
        return false;
      }
    });
    if (frameEl) maximize(frameEl, null, entry.frameId);
  }

  window.addEventListener("message", (e) => {
    const nonce = e.data && e.data.__pmvNonce;
    if (typeof nonce !== "string" || !e.source || e.source === window) return;
    pair(nonce, { source: e.source });
  });

  api.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.kind !== "pmv") return;

    if (msg.action === "child-maximized") {
      if (typeof msg.nonce === "string") pair(msg.nonce, { frameId: msg.fromFrameId });
    } else if (msg.action === "child-restored") {
      if (maximized && maximized.childFrameId === msg.fromFrameId) {
        restore({ up: true, down: false });
      }
    } else if (msg.action === "restore") {
      restore({ up: false, down: true });
    }
  });

  // ---------- ボタン ----------

  const host = document.createElement("pmv-button-host");
  host.style.cssText =
    "all: initial !important; position: fixed !important; z-index: 2147483647 !important; display: none !important; top: 0; left: 0;";
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
      button {
        all: initial;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 36px;
        height: 36px;
        border-radius: 8px;
        background: rgba(20, 20, 20, 0.72);
        color: #fff;
        cursor: pointer;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
        outline: 1px solid rgba(255, 255, 255, 0.25);
        transition: background 0.12s;
      }
      button:hover { background: rgba(0, 110, 230, 0.95); }
      button:focus-visible { outline: 2px solid #fff; }`;
  const button = document.createElement("button");
  button.type = "button";
  shadow.append(style, button);

  let overButton = false;
  let idleTimer = 0;

  function showButton(rect) {
    if (!host.isConnected) document.documentElement.appendChild(host);
    const size = 36;
    const gap = 10;
    const top = Math.max(gap, Math.min(rect.top + gap, innerHeight - size - gap));
    const left = Math.max(
      gap,
      Math.min(rect.right - size - gap, innerWidth - size - gap)
    );
    host.style.setProperty("top", `${top}px`, "important");
    host.style.setProperty("left", `${left}px`, "important");
    host.style.setProperty("display", "block", "important");

    const isMax = Boolean(maximized);
    button.replaceChildren(makeIcon(isMax ? ICON_MIN : ICON_MAX));
    const label = isMax ? "元のサイズに戻す (Esc)" : "ページ内で最大化";
    button.title = label;
    button.setAttribute("aria-label", label);

    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!overButton) hideButton();
    }, IDLE_HIDE_MS);
  }

  function hideButton() {
    clearTimeout(idleTimer);
    host.style.setProperty("display", "none", "important");
  }

  function updateButton(x, y) {
    if (document.fullscreenElement) return hideButton();

    if (maximized) {
      if (!maximized.target.isConnected) {
        restore({ up: true, down: false });
        return hideButton();
      }
      // iframe を拡大している側ではボタンを出さない（中のフレームが出す）
      if (maximized.childFrameId !== null) return hideButton();
      return showButton(maximized.target.getBoundingClientRect());
    }

    if (x === undefined) {
      if (hoveredVideo && hoveredVideo.isConnected)
        showButton(hoveredVideo.getBoundingClientRect());
      else hideButton();
      return;
    }
    hoveredVideo = videoAt(x, y);
    if (hoveredVideo) showButton(hoveredVideo.getBoundingClientRect());
    else if (!overButton) hideButton();
  }

  button.addEventListener("mouseenter", () => {
    overButton = true;
    clearTimeout(idleTimer);
  });
  button.addEventListener("mouseleave", () => {
    overButton = false;
  });
  for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick"]) {
    button.addEventListener(type, (e) => e.stopPropagation());
  }
  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (maximized) {
      restore({ up: true, down: true });
    } else if (hoveredVideo && hoveredVideo.isConnected) {
      maximize(playerContainer(hoveredVideo), hoveredVideo, null);
    }
  });

  // ---------- イベント ----------

  let pending = null;
  window.addEventListener(
    "mousemove",
    (e) => {
      if (overButton) return;
      const first = pending === null;
      pending = [e.clientX, e.clientY];
      if (!first) return;
      requestAnimationFrame(() => {
        const [x, y] = pending;
        pending = null;
        updateButton(x, y);
      });
    },
    { capture: true, passive: true }
  );

  document.addEventListener(
    "mouseleave",
    () => {
      if (!overButton) hideButton();
    },
    { passive: true }
  );

  window.addEventListener(
    "scroll",
    () => {
      if (!maximized && !overButton) hideButton();
    },
    { capture: true, passive: true }
  );

  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !maximized || document.fullscreenElement) return;
      e.preventDefault();
      e.stopPropagation();
      restore({ up: true, down: true });
    },
    true
  );

  document.addEventListener("fullscreenchange", () => updateButton());

  // SPA 遷移などで拡大対象が消えたら後始末する
  setInterval(() => {
    if (maximized && !maximized.target.isConnected) {
      restore({ up: true, down: false });
      hideButton();
    }
  }, 1000);
})();
