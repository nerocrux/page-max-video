"use strict";

(() => {
  if (window.__pmvLoaded) return;
  window.__pmvLoaded = true;

  const MIN_W = 160;
  const MIN_H = 90;
  const IDLE_HIDE_MS = 2500;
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
  let cssText = null;

  // ---------- DOM ヘルパー ----------

  const shadowOf = (el) => el.openOrClosedShadowRoot || el.shadowRoot || null;

  const parentOf = (node) => {
    const p = node.parentNode;
    if (!p) return null;
    if (p instanceof ShadowRoot) return p.host;
    return p.nodeType === Node.ELEMENT_NODE ? p : null;
  };

  const isBigEnough = (r) => r.width >= MIN_W && r.height >= MIN_H;

  const contains = (r, x, y) =>
    x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

  function collectVideos(root, out) {
    for (const v of root.querySelectorAll("video")) out.push(v);
    for (const el of root.querySelectorAll("*")) {
      const sr = shadowOf(el);
      if (sr) collectVideos(sr, out);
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
      v = collectVideos(document, []).find((c) =>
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

  async function ensureShadowStyle(root, styles) {
    if (!(root instanceof ShadowRoot)) return;
    if (cssText === null) {
      try {
        const res = await fetch(browser.runtime.getURL("content.css"));
        cssText = await res.text();
      } catch {
        cssText = "";
      }
    }
    const style = document.createElement("style");
    style.textContent = cssText;
    root.appendChild(style);
    styles.push(style);
  }

  function mark(el, value, marked) {
    el.setAttribute("data-pmv", value);
    marked.push([el, "data-pmv"]);
  }

  function maximize(target, video, childFrameId) {
    if (maximized) restore({ up: false, down: true });

    const marked = [];
    const styles = [];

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

    for (const [el] of marked) ensureShadowStyle(el.getRootNode(), styles);

    maximized = { target, marked, styles, childFrameId: childFrameId ?? null };
    notifyParent("maximize");
    afterLayoutChange();
  }

  function restore({ up, down }) {
    if (!maximized) return;
    const { marked, styles, childFrameId } = maximized;
    maximized = null;
    for (const [el, attr] of marked) el.removeAttribute(attr);
    for (const s of styles) s.remove();
    if (down && childFrameId !== null) relay(childFrameId, "restore");
    if (up) notifyParent("restore");
    afterLayoutChange();
  }

  function afterLayoutChange() {
    // 多くのプレイヤーは resize を契機に内部レイアウトを再計算する
    window.dispatchEvent(new Event("resize"));
    updateButton();
  }

  // ---------- フレーム間連携 ----------

  function relay(toFrameId, action) {
    browser.runtime
      .sendMessage({ kind: "pmv-relay", toFrameId, action })
      .catch(() => {});
  }

  function notifyParent(action) {
    if (IS_TOP) return;
    let parentId;
    try {
      parentId = browser.runtime.getFrameId(window.parent);
    } catch {
      return;
    }
    if (parentId >= 0) relay(parentId, action);
  }

  function findFrameElement(frameId) {
    const frames = [];
    const walk = (root) => {
      for (const f of root.querySelectorAll("iframe, frame, embed, object"))
        frames.push(f);
      for (const el of root.querySelectorAll("*")) {
        const sr = shadowOf(el);
        if (sr) walk(sr);
      }
    };
    walk(document);
    return frames.find((f) => {
      try {
        return browser.runtime.getFrameId(f) === frameId;
      } catch {
        return false;
      }
    });
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.kind !== "pmv") return;
    const fromChild = (id) => maximized && maximized.childFrameId === id;

    if (msg.action === "maximize") {
      // 子フレーム内で動画が拡大された → その iframe 自体をこのページ内で拡大する
      const frameEl = findFrameElement(msg.fromFrameId);
      if (frameEl) maximize(frameEl, null, msg.fromFrameId);
    } else if (msg.action === "restore") {
      if (fromChild(msg.fromFrameId)) restore({ up: true, down: false });
      else if (maximized) restore({ up: false, down: true });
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
