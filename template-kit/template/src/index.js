// Template de référence (starter) — Web Component respectant le contrat
// `onirtech.template-host.v1`. Aucune dépendance : DOM natif + Shadow DOM.
// Le template NE PARLE PAS à l'API : il lit `ctx` et appelle `ctx.actions.*`.

import { appendMessageBlocks, contextSignature, reconcileMessages, visibleLegacyMedia } from "./message-view.js";
import { normalizeSources, sourceResourceUrls } from "./sources.js";
import { SOURCE_STYLE, updateSources } from "./source-renderer.js";
import { enhanceRichContent } from "./rich-content.js";

const ELEMENT = "onirtech-template-starter";

function paramText(ctx, key, fallback) {
  const value = ctx.params?.[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : fallback;
}

function safeColor(value, fallback) {
  if (typeof value !== "string") return fallback;
  return /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim() : fallback;
}

function paramColor(ctx, key, themeKey, fallback) {
  return safeColor(ctx.params?.[key], safeColor(ctx.theme?.[themeKey], fallback));
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key === "html") node.innerHTML = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value !== null && value !== undefined) {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(
      typeof child === "string" || typeof child === "number"
        ? document.createTextNode(String(child))
        : child,
    );
  }
  return node;
}

function appendInline(parent, text) {
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) parent.appendChild(document.createTextNode(text.slice(last, match.index)));
    if (match[1] !== undefined && match[2] !== undefined) {
      parent.appendChild(
        el("a", { href: match[2], target: "_blank", rel: "noopener noreferrer", text: match[1] }),
      );
    } else if (match[3] !== undefined) {
      parent.appendChild(el("strong", { text: match[3] }));
    } else if (match[4] !== undefined) {
      parent.appendChild(el("code", { text: match[4] }));
    } else if (match[5] !== undefined) {
      parent.appendChild(el("em", { text: match[5] }));
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

function renderMarkdown(target, content) {
  const root = el("div", { class: "md" });
  const lines = String(content ?? "").replace(/\r\n?/g, "\n").split("\n");
  let paragraph = [];
  let list = null;
  let listTag = null;
  let code = null;
  let codeLang = "";

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const block = el("p");
    paragraph.forEach((line, index) => {
      if (index > 0) block.appendChild(el("br"));
      appendInline(block, line);
    });
    root.appendChild(block);
    paragraph = [];
  };
  const flushList = () => {
    if (list !== null) root.appendChild(list);
    list = null;
    listTag = null;
  };
  const openList = (tag) => {
    if (list !== null && listTag === tag) return;
    flushList();
    list = el(tag);
    listTag = tag;
  };

  for (const source of lines) {
    const line = source.replace(/\s+$/, "");
    if (code !== null) {
      if (/^```/.test(line)) {
        if (codeLang === "mermaid") {
          root.appendChild(
            el("pre", { class: "mermaid-block" }, [el("code", { text: code.join("\n") })]),
          );
        } else {
          root.appendChild(el("pre", {}, [el("code", { text: code.join("\n") })]));
        }
        code = null;
        codeLang = "";
      } else {
        code.push(source);
      }
      continue;
    }
    const fence = /^```(.*)$/.exec(line);
    if (fence !== null) {
      flushParagraph();
      flushList();
      code = [];
      codeLang = (fence[1] ?? "").trim().toLowerCase();
      continue;
    }
    if (line.trim() === "") {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading !== null) {
      flushParagraph();
      flushList();
      const block = el("div", { class: `md-h md-h${heading[1].length}` });
      appendInline(block, heading[2]);
      root.appendChild(block);
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      flushParagraph();
      flushList();
      root.appendChild(el("hr"));
      continue;
    }
    const unordered = /^\s*[-*]\s+(.*)$/.exec(line);
    if (unordered !== null) {
      flushParagraph();
      openList("ul");
      const item = el("li");
      appendInline(item, unordered[1]);
      list.appendChild(item);
      continue;
    }
    const ordered = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (ordered !== null) {
      flushParagraph();
      openList("ol");
      const item = el("li");
      appendInline(item, ordered[1]);
      list.appendChild(item);
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote !== null) {
      flushParagraph();
      flushList();
      const block = el("blockquote");
      appendInline(block, quote[1]);
      root.appendChild(block);
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  if (code !== null) root.appendChild(el("pre", {}, [el("code", { text: code.join("\n") })]));
  flushParagraph();
  flushList();
  target.appendChild(root);
  void enhanceRichContent(root);
}

function generatedDownloads(ctx) {
  const fiches = Array.isArray(ctx.state.generatedFiches) ? ctx.state.generatedFiches : [];
  if (fiches.length === 0) return null;
  return el("div", { class: "downloads" }, [
    el("span", { class: "downloads-title", text: "Vos fiches :" }),
    ...fiches.map((fiche) => {
      const bytes = Uint8Array.from(atob(fiche.pdfBase64 ?? ""), (char) => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      return el("a", {
        class: "download-link",
        href: url,
        download: `${fiche.ficheKey || "fiche"}.pdf`,
        text: `Télécharger ${fiche.label || "la fiche"} (PDF)`,
      });
    }),
  ]);
}

class StarterTemplate extends HTMLElement {
  #root;
  #messageNodes = new Map();
  #ctx;
  #collectionOpen = false;
  #collectionPicker = false;
  #collectionFicheKey = null;
  #authMode = null;
  #historyOpen = false;
  #historyPage = null;
  #historyLoading = false;
  #historyError = "";
  #finishing = false;
  #finishTimer = null;

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: "open" });
  }

  set onirtechContext(ctx) {
    const previous = this.#ctx;
    this.#ctx = ctx;
    const list = this.#root.querySelector(".messages");
    // Publication complémentaire : ne pas reconstruire le formulaire, les lecteurs
    // ni déplacer le focus lorsque le reste du contexte est inchangé.
    if (list && previous?.state.phase === "chat" && ctx?.state.phase === "chat" &&
        contextSignature(previous) === contextSignature(ctx)) {
      const log = this.#root.querySelector(".log");
      const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
      this.#updateMessages(list, ctx);
      if (stick) log.scrollTop = log.scrollHeight;
      return;
    }
    this.#render();
  }

  #updateMessages(list, ctx) {
    reconcileMessages(list, this.#messageNodes, ctx.state.messages, ctx,
      (message) => this.#messageNode(message),
      (item, message) => updateSources(item.querySelector(".source-list"), message, ctx.locale));
  }

  get onirtechContext() {
    return this.#ctx;
  }

  connectedCallback() {
    this.#render();
  }

  disconnectedCallback() {
    window.clearTimeout(this.#finishTimer);
  }

  #requestFinish(ctx) {
    if (this.#finishing || ctx.state.status === "finalisee" || ctx.state.typing) return;
    this.#finishing = true;
    this.#render();
    ctx.actions.finish();
    window.clearTimeout(this.#finishTimer);
    this.#finishTimer = window.setTimeout(() => {
      if (this.#ctx?.state.status !== "finalisee") {
        this.#finishing = false;
        this.#render();
      }
    }, 15000);
  }

  #render() {
    const ctx = this.#ctx;
    if (ctx?.state.phase !== "chat") {
      this.#messageNodes.clear();
      this.#historyOpen = false;
      this.#historyPage = null;
      this.#historyError = "";
    }
    if (!ctx) {
      this.#root.replaceChildren(el("p", { class: "loading", text: "Chargement…" }));
      return;
    }

    const primary = paramColor(ctx, "primary_color", "primary", "#023777");
    const accent = paramColor(ctx, "accent_color", "accent", "#fcad28");
    const background = paramColor(ctx, "background_color", "background", "#f7f9fc");
    const surface = paramColor(ctx, "surface_color", "surface", "#ffffff");
    const ink = paramColor(ctx, "text_color", "text", "#0f172a");
    const muted = paramColor(ctx, "muted_color", "muted", "#64748b");
    const border = paramColor(ctx, "border_color", "border", "#e2e8f0");

    const style = el("style", {
      text: `
        :host {
          display: block;
          font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          color: ${ink};
          --page-primary: ${primary};
          --page-accent: ${accent};
          --page-bg: ${background};
          --page-surface: ${surface};
          --page-ink: ${ink};
          --page-muted: ${muted};
          --page-border: ${border};
        }
        *, *::before, *::after { box-sizing: border-box; }
        button, input, textarea { font: inherit; }
        button { -webkit-tap-highlight-color: transparent; }
        [hidden] { display: none !important; }
        .page {
          width: min(760px, calc(100% - 32px));
          height: min(820px, calc(100dvh - 48px));
          margin: 24px auto;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          border: 1px solid var(--page-border);
          border-radius: 22px;
          background: var(--page-surface);
          box-shadow: 0 24px 70px rgba(15, 23, 42, .12);
        }
        .head {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 16px 18px;
          color: #fff;
          background: linear-gradient(135deg, var(--page-primary), color-mix(in srgb, var(--page-primary) 82%, #000));
        }
        .avatar {
          flex: none;
          width: 42px;
          height: 42px;
          border-radius: 13px;
          display: grid;
          place-items: center;
          overflow: hidden;
          background: color-mix(in srgb, #fff 18%, transparent);
          border: 1px solid color-mix(in srgb, #fff 25%, transparent);
          font-size: 16px;
          font-weight: 800;
        }
        .avatar img { width: 100%; height: 100%; object-fit: contain; padding: 3px; }
        .head-copy { flex: 1; min-width: 0; }
        .head-copy h1 {
          margin: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 15px;
          font-weight: 750;
        }
        .status { display: flex; align-items: center; gap: 6px; margin-top: 3px; font-size: 11px; opacity: .82; }
        .status-dot { width: 7px; height: 7px; border-radius: 50%; background: #4ade80; }
        .status-dot.done { background: #fbbf24; }
        .finish {
          flex: none;
          height: 32px;
          padding: 0 12px;
          border: 1px solid color-mix(in srgb, #fff 32%, transparent);
          border-radius: 999px;
          background: transparent;
          color: inherit;
          font-size: 10px;
          font-weight: 750;
          letter-spacing: .08em;
          text-transform: uppercase;
          cursor: pointer;
        }
        .finish:hover:not(:disabled) { background: color-mix(in srgb, #fff 14%, transparent); }
        .finish:disabled { opacity: .45; cursor: not-allowed; }
        .body { display: flex; flex: 1; min-height: 0; flex-direction: column; }
        .log {
          flex: 1;
          min-height: 0;
          overflow-y: auto;
          overscroll-behavior: contain;
          padding: 18px;
          background: var(--page-bg);
          scrollbar-gutter: stable;
        }
        .intro { display: flex; gap: 10px; margin-bottom: 18px; padding: 14px; border: 1px solid var(--page-border); border-radius: 14px; background: var(--page-surface); }
        .intro strong { display: block; margin-bottom: 3px; font-size: 13px; }
        .intro span { color: var(--page-muted); font-size: 12px; line-height: 1.5; }
        .messages { list-style: none; display: flex; flex-direction: column; gap: 12px; margin: 0; padding: 0; }
        .message { display: flex; gap: 9px; align-items: flex-end; }
        .message.user { flex-direction: row-reverse; }
        .bubble {
          max-width: 82%;
          padding: 10px 13px;
          border: 1px solid var(--page-border);
          border-radius: 14px 14px 14px 5px;
          background: var(--page-surface);
          color: var(--page-ink);
          font-size: 13px;
          line-height: 1.55;
          white-space: pre-wrap;
          overflow-wrap: anywhere;
        }
        .message.user .bubble { border-color: transparent; border-radius: 14px 14px 5px 14px; background: var(--page-primary); color: #fff; }
        .message.operator .bubble { background: #ecfdf5; }
        .msg-author { margin-bottom: 4px; color: #0f766e; font-size: 9px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; }
        .bubble .md { white-space: normal; }
        .bubble .md > :first-child { margin-top: 0; }
        .bubble .md > :last-child { margin-bottom: 0; }
        .bubble .md p { margin: 0 0 .55em; }
        .bubble .md ul, .bubble .md ol { margin: .35em 0 .6em; padding-left: 1.25em; }
        .bubble .md li { margin: .18em 0; }
        .bubble .md .md-h { margin: .7em 0 .3em; font-weight: 800; line-height: 1.25; }
        .bubble .md .md-h1 { font-size: 1.15em; }
        .bubble .md .md-h2 { font-size: 1.05em; }
        .bubble .md .md-h3 { font-size: 1em; }
        .bubble .md code { padding: .12em .32em; border-radius: 4px; background: color-mix(in srgb, currentColor 10%, transparent); font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .9em; }
        .bubble .md pre { overflow-x: auto; margin: .5em 0; padding: .65em .75em; border-radius: 8px; background: color-mix(in srgb, currentColor 9%, transparent); }
        .bubble .md pre code { padding: 0; background: transparent; }
        .bubble .md blockquote { margin: .5em 0; padding-left: .8em; border-left: 3px solid color-mix(in srgb, currentColor 30%, transparent); opacity: .9; }
        .bubble .md hr { border: 0; border-top: 1px solid color-mix(in srgb, currentColor 22%, transparent); margin: .7em 0; }
        .bubble .md a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
        .media { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
        .media img { max-width: 220px; border-radius: 9px; display: block; }
        .media a { color: var(--page-primary); font-size: 12px; }
        .typing { margin: 14px 0 0; color: var(--page-muted); font-size: 12px; }
        .fallback {
          display: flex;
          flex-direction: column;
          gap: 8px;
          margin: 16px 0 0;
          padding: 14px;
          border: 1px dashed var(--page-border);
          border-radius: 14px;
          background: var(--page-surface);
        }
        .fallback-intro { margin: 0; font-size: 12.5px; font-weight: 700; line-height: 1.45; }
        .fallback-options { display: flex; flex-direction: column; gap: 6px; }
        .fallback-option, .fallback-form {
          padding: 9px 11px;
          border: 1px solid var(--page-border);
          border-radius: 10px;
          background: var(--page-bg);
          color: var(--page-primary);
          font-size: 12px;
          font-weight: 650;
          text-align: left;
          cursor: pointer;
        }
        .fallback-option:hover, .fallback-form:hover { border-color: var(--page-primary); }
        .fallback-form { text-align: center; }
        .collection-open { margin-top: 10px; }
        .downloads { display: grid; gap: 6px; margin-top: 10px; }
        .downloads-title { font-weight: 700; }
        .download-link { color: #023777; text-decoration: underline; }
        .mermaid-block { overflow-x: auto; white-space: pre-wrap; }
        .mermaid-block.mermaid-rendered { padding: 0; background: transparent; white-space: normal; }
        .mermaid-block svg { max-width: 100%; height: auto; }
        .mermaid-block.mermaid-error { color: #b42318; }
        .collection-subform { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px; margin: 8px 0; }
        .collection-row { border-top: 1px solid #eef0f3; padding-top: 8px; margin-top: 8px; }
        .composer { padding: 12px 14px 14px; border-top: 1px solid var(--page-border); background: var(--page-surface); }
        .composer-box { display: flex; align-items: flex-end; gap: 8px; padding: 8px 8px 8px 14px; border: 1.5px solid var(--page-border); border-radius: 14px; background: var(--page-surface); }
        .composer-box:focus-within { border-color: var(--page-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--page-primary) 14%, transparent); }
        .composer textarea { flex: 1; min-height: 30px; max-height: 110px; padding: 4px 0; border: 0; outline: 0; resize: none; background: transparent; color: var(--page-ink); font-size: 13px; line-height: 1.45; }
        .send { flex: none; width: 36px; height: 36px; border: 0; border-radius: 11px; background: var(--page-primary); color: #fff; font-size: 16px; cursor: pointer; }
        .hint { margin: 7px 2px 0; color: var(--page-muted); font-size: 10px; text-align: center; }
        .done { padding: 12px 16px; border-top: 1px solid #bbf7d0; background: #f0fdf4; color: #166534; font-size: 12px; font-weight: 650; }
        .identity { flex: 1; min-height: 0; overflow-y: auto; padding: 22px; }
        .identity h2 { margin: 0 0 5px; color: var(--page-primary); font-size: 18px; }
        .identity p { margin: 0 0 16px; color: var(--page-muted); font-size: 13px; line-height: 1.5; }
        .identity form { display: flex; flex-direction: column; gap: 12px; }
        .identity label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; font-weight: 650; }
        .identity input[type="text"], .identity input[type="email"], .identity input[type="password"], .identity input[type="number"], .identity input[type="url"], .identity textarea, .identity select { padding: 10px 11px; border: 1px solid var(--page-border); border-radius: 10px; background: var(--page-surface); color: var(--page-ink); }
        .identity .check { flex-direction: row; align-items: flex-start; gap: 8px; font-weight: 400; line-height: 1.45; }
        .identity button[type="submit"] { padding: 11px; border: 0; border-radius: 10px; background: var(--page-primary); color: #fff; font-weight: 700; cursor: pointer; }
        .identity a { color: var(--page-primary); }
        .identity .otp-error { margin: 0; color: #b42318; font-size: 12px; }
        .identity .otp-links { display: flex; flex-wrap: wrap; gap: 10px; }
        .identity .link-button { padding: 0; border: 0; background: transparent; color: var(--page-primary); font-size: 11px; font-weight: 650; cursor: pointer; text-decoration: underline; }
        .collection { margin-top: 16px; padding: 16px; border: 1px solid var(--page-border); border-radius: 14px; background: var(--page-surface); }
        .collection h3 { margin: 0 0 12px; color: var(--page-primary); font-size: 14px; }
        .collection form { display: flex; flex-direction: column; gap: 10px; }
        .collection label { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; font-weight: 650; }
        .collection input, .collection textarea, .collection select { padding: 9px 10px; border: 1px solid var(--page-border); border-radius: 9px; background: var(--page-surface); color: var(--page-ink); font-size: 12.5px; }
        .collection textarea { min-height: 72px; resize: vertical; }
        .collection-actions { display: flex; gap: 8px; margin-top: 4px; }
        .collection-actions button { flex: 1; padding: 10px; border: 1px solid var(--page-border); border-radius: 9px; background: var(--page-bg); color: var(--page-ink); cursor: pointer; }
        .collection-actions button[type="submit"] { border-color: var(--page-primary); background: var(--page-primary); color: #fff; font-weight: 700; }
        .collection input[type="file"] { padding: 7px; background: var(--page-bg); }
        .collection-files { list-style: none; margin: 2px 0 0; padding: 0; display: grid; gap: 4px; }
        .collection-files li { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--page-border); border-radius: 8px; background: var(--page-bg); font-size: 11px; }
        .collection-files button { border: 0; background: transparent; color: var(--page-primary); cursor: pointer; font-size: 11px; }
        .attach-bar { display: flex; flex-wrap: wrap; gap: 7px; padding: 9px 14px 0; }
        .attach-btn { display: inline-flex; align-items: center; gap: 5px; padding: 7px 10px; border: 1px solid var(--page-border); border-radius: 999px; background: var(--page-surface); color: var(--page-primary); font-size: 11px; font-weight: 700; cursor: pointer; }
        .attach-btn:hover { background: color-mix(in srgb, var(--page-primary) 7%, var(--page-surface)); }
        .attach-btn input { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
        .attach-chips { display: flex; flex-wrap: wrap; gap: 5px; padding: 7px 14px 0; }
        .attach-chip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; padding: 4px 5px 4px 9px; border: 1px solid var(--page-border); border-radius: 999px; background: var(--page-bg); color: var(--page-ink); font-size: 10.5px; }
        .attach-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 15rem; }
        .attach-chip button { border: 0; background: transparent; color: var(--page-primary); cursor: pointer; font-size: 14px; line-height: 1; }
        ${SOURCE_STYLE}
        .bubble { min-width: 0; }
        .loading { padding: 24px; text-align: center; color: #64748b; }
        .history-bar { display: flex; justify-content: flex-end; padding: 10px 14px 0; }
        .history-toggle { padding: 7px 11px; border: 1px solid var(--page-border); border-radius: 999px; background: var(--page-surface); color: var(--page-primary); font-size: 11px; font-weight: 700; cursor: pointer; }
        .history-panel { margin: 10px 14px 0; padding: 12px; border: 1px solid var(--page-border); border-radius: 12px; background: var(--page-surface); }
        .history-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
        .history-panel-head h2 { margin: 0; font-size: 13px; }
        .history-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; max-height: 220px; overflow-y: auto; }
        .history-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border: 1px solid var(--page-border); border-radius: 10px; background: var(--page-bg); }
        .history-item-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        .history-item-copy strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
        .history-item-copy span { color: var(--page-muted); font-size: 10px; }
        .history-item button, .history-new { padding: 6px 9px; border: 1px solid var(--page-primary); border-radius: 8px; background: var(--page-primary); color: #fff; font-size: 10.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
        .history-new { background: transparent; color: var(--page-primary); }
        @media (max-width: 520px) {
          .page { width: 100%; height: 100dvh; margin: 0; border-radius: 0; border-left: 0; border-right: 0; }
          .log { padding: 14px; }
        }
        @media (prefers-reduced-motion: reduce) {
          *, *::before, *::after { animation-duration: .01ms !important; transition-duration: .01ms !important; }
        }
      `,
    });

    if (ctx.state.status === "finalisee" && this.#finishing) {
      this.#finishing = false;
      window.clearTimeout(this.#finishTimer);
    }
    const title = paramText(ctx, "chat_title", ctx.brand.name || "Discussion");
    const assistantLogo = paramText(ctx, "assistant_logo", "");
    const brandLogo =
      typeof ctx.brand.logoUrl === "string" ? ctx.brand.logoUrl.trim() : "";
    const headerLogo = assistantLogo !== "" ? assistantLogo : brandLogo;
    const logo =
      headerLogo !== ""
        ? el("img", { src: headerLogo, alt: "" })
        : el("span", { text: (ctx.brand.name || "A").slice(0, 1).toUpperCase() });
    const finalised = ctx.state.status === "finalisee";
    const header = el("header", { class: "head", "data-onir-region": "header" }, [
      el("div", { class: "avatar" }, [logo]),
      el("div", { class: "head-copy" }, [
        el("h1", { text: title }),
        el("span", { class: "status" }, [
          el("span", { class: `status-dot${finalised ? " done" : ""}` }),
          el("span", { text: finalised ? "Demande enregistrée" : "Assistant en ligne" }),
        ]),
      ]),
    ]);

    const content =
      ctx.state.phase === "auth"
        ? this.#authForm(ctx)
        : ctx.state.phase === "otp"
          ? this.#otpForm(ctx)
          : ctx.state.phase === "identity"
            ? this.#identityForm(ctx)
            : this.#chat(ctx, finalised, header);
    this.#root.replaceChildren(style, el("main", { class: "page" }, [header, content]));
  }

  #authForm(ctx) {
    const auth = ctx.state.auth ?? { step: "login" };
    const error = el("p", { class: "otp-error", role: "alert", text: auth.error ?? "" });
    const root = el("div", { class: "identity" });

    if (auth.step === "pending_approval" || auth.step === "suspended") {
      root.append(
        el("h2", { text: auth.step === "pending_approval" ? "Inscription en attente" : "Compte suspendu" }),
        el("p", {
          text:
            auth.message ??
            (auth.step === "pending_approval"
              ? "Votre email est vérifié. Votre inscription doit être validée par un administrateur."
              : "Votre accès à cette application est suspendu."),
        }),
        el("button", {
          type: "button",
          class: "link-button",
          text: "Retour à la connexion",
          onclick: () => {
            ctx.actions.logoutAppUser().catch(() => undefined);
          },
        }),
      );
      return root;
    }

    if (auth.step === "verify_email" || auth.step === "two_factor") {
      const code = el("input", {
        type: "text",
        inputmode: "numeric",
        maxlength: "6",
        autocomplete: "one-time-code",
        placeholder: "123456",
        required: "true",
      });
      const submit = el("button", { type: "submit", text: "Valider le code" });
      let challengeId = typeof auth.challengeId === "string" ? auth.challengeId : "";
      root.append(
        el("h2", { text: auth.step === "two_factor" ? "Vérification en deux étapes" : "Vérifiez votre email" }),
        el("p", {
          text:
            auth.message ??
            `Un code à 6 chiffres a été envoyé à ${auth.email ?? "votre adresse email"}.`,
        }),
        error,
        el("form", {
          onsubmit: async (event) => {
            event.preventDefault();
            error.textContent = "";
            if (!/^\d{6}$/.test(code.value.trim())) {
              error.textContent = "Saisissez le code à 6 chiffres.";
              return;
            }
            submit.disabled = true;
            submit.textContent = "Vérification…";
            try {
              await ctx.actions.verifyAuthOtp({ challengeId, code: code.value.trim() });
            } catch (cause) {
              error.textContent = cause instanceof Error ? cause.message : "Code invalide ou expiré.";
              submit.disabled = false;
              submit.textContent = "Valider le code";
            }
          },
        }, [
          el("label", {}, ["Code de vérification", code]),
          submit,
        ]),
      );
      if (typeof ctx.actions.resendAuthOtp === "function") {
        const resend = el("button", {
          type: "button", class: "link-button", text: "Renvoyer le code",
          onclick: async () => {
            resend.disabled = true;
            submit.disabled = true;
            code.value = "";
            try { await ctx.actions.resendAuthOtp({ challengeId }); }
            catch (cause) { error.textContent = cause instanceof Error ? cause.message : "Renvoi impossible"; }
            finally { resend.disabled = false; submit.disabled = false; }
          },
        });
        root.append(resend);
      }
      root.append(el("button", {
        type:"button",class:"link-button",text:"Retour à la connexion",
        onclick:()=>ctx.actions.logoutAppUser().catch(()=>undefined),
      }));
      return root;
    }

    const mode = this.#authMode ?? (auth.step === "register" ? "register" : "login");
    const email = el("input", {
      type: "email",
      name: "email",
      required: "true",
      autocomplete: "email",
      placeholder: "vous@exemple.mg",
      value: typeof auth.email === "string" ? auth.email : "",
    });
    const password = el("input", {
      type: "password",
      name: "password",
      required: "true",
      minlength: "8",
      autocomplete: mode === "login" ? "current-password" : "new-password",
      placeholder: "8 caractères minimum",
    });
    const consent = el("input", { type: "checkbox", name: "consentement" });
    const profileFields = mode === "register" && Array.isArray(auth.profileFields) ? auth.profileFields : [];
    const profileControls = new Map();
    const profileNodes = profileFields.map((field) => {
      const key = `profile_${field.name}`;
      let control;
      if (field.type === "textarea") {
        control = el("textarea", { name: key, rows: "3", required: field.required ? "true" : undefined });
      } else if (field.type === "select" && Array.isArray(field.options) && field.options.length > 0) {
        control = el("select", { name: key, required: field.required ? "true" : undefined }, [
          el("option", { value: "", text: "— Choisir —" }),
          ...field.options.map((option) => el("option", { value: option, text: option })),
        ]);
      } else {
        const type = field.type === "email" ? "email" : field.type === "url" ? "url" : field.type === "number" ? "number" : "text";
        control = el("input", {
          type,
          name: key,
          required: field.required ? "true" : undefined,
          placeholder: field.example ?? "",
        });
      }
      profileControls.set(field.name, { field, control });
      return el("label", {}, [`${field.label}${field.required ? " *" : ""}`, control]);
    });
    const submit = el("button", { type: "submit", text: mode === "login" ? "Se connecter" : "Créer mon compte" });
    const switchButton = el("button", {
      type: "button",
      class: "link-button",
      text: mode === "login" ? "Je n’ai pas de compte" : "J’ai déjà un compte",
      onclick: () => {
        this.#authMode = mode === "login" ? "register" : "login";
        this.#render();
      },
    });
    root.append(
      el("h2", { text: mode === "login" ? "Connexion" : "Créer un compte" }),
      el("p", {
        text:
          auth.message ??
          (mode === "login"
            ? "Connectez-vous pour accéder à cette application."
            : "Inscrivez-vous pour accéder à cette application."),
      }),
      error,
      el("form", {
        onsubmit: async (event) => {
          event.preventDefault();
          error.textContent = "";
          if (!email.value.trim() || !password.value) return;
          if (mode === "register" && ctx.consent && !consent.checked) {
            error.textContent = "Vous devez accepter la politique de confidentialité.";
            return;
          }
          submit.disabled = true;
          submit.textContent = "En cours…";
          try {
            if (mode === "login") {
              await ctx.actions.loginAppUser({
                email: email.value.trim().toLowerCase(),
                password: password.value,
              });
            } else {
              const profileData = {};
              for (const [name, { field, control }] of profileControls) {
                const raw = String(control.value ?? "").trim();
                if (raw === "") continue;
                profileData[name] = field.type === "number" ? Number(raw) : raw;
              }
              await ctx.actions.registerAppUser({
                email: email.value.trim().toLowerCase(),
                password: password.value,
                consentement: consent.checked,
                ...(Object.keys(profileData).length === 0 ? {} : { profileData }),
              });
            }
          } catch (cause) {
            error.textContent =
              cause instanceof Error ? cause.message : "Authentification impossible.";
            submit.disabled = false;
            submit.textContent = mode === "login" ? "Se connecter" : "Créer mon compte";
          }
        },
      }, [
        el("label", {}, ["Email", email]),
        el("label", {}, ["Mot de passe", password]),
        ...profileNodes,
        mode === "register" && ctx.consent
          ? el("label", { class: "check" }, [
              consent,
              el("span", { text: ` ${ctx.consent.texte}` }),
            ])
          : null,
        submit,
        switchButton,
      ]),
    );
    return root;
  }

  #otpForm(ctx) {
    const error = el("p", { class: "otp-error", role: "alert" });
    const email = el("input", { type: "email", name: "email", required: "true", placeholder: "vous@exemple.mg", autocomplete: "email" });
    const consent = el("input", { type: "checkbox", name: "consentement" });
    const submit = el("button", { type: "submit", text: "Recevoir un code" });
    const root = el("div", { class: "identity" }, [
      el("h2", { text: "Vérifions votre email" }),
      el("p", { text: "Nous vous enverrons un code à 6 chiffres pour démarrer la discussion." }),
      error,
    ]);

    const emailForm = el("form", {
      onsubmit: async (event) => {
        event.preventDefault();
        error.textContent = "";
        if (!email.value.trim()) return;
        if (ctx.consent && !consent.checked) {
          error.textContent = "Vous devez accepter la politique de confidentialité.";
          return;
        }
        submit.disabled = true;
        submit.textContent = "Envoi…";
        try {
          const challenge = await ctx.actions.requestOtp({
            email: email.value.trim(),
            consentement: consent.checked,
          });
          if (!challenge || !challenge.challengeId) throw new Error("Réponse OTP invalide");
          showCode(challenge);
        } catch (cause) {
          error.textContent = cause instanceof Error ? cause.message : "Impossible d'envoyer le code";
          submit.disabled = false;
          submit.textContent = "Recevoir un code";
        }
      },
    }, [
      el("label", {}, ["Email", email]),
      ctx.consent
        ? el("label", { class: "check" }, [
            consent,
            el("span", {}, [
              el("span", { text: ctx.consent.texte }),
              ctx.consent.lien
                ? el("a", { href: ctx.consent.lien, target: "_blank", rel: "noopener", text: " Politique de confidentialité" })
                : null,
            ]),
          ])
        : null,
      submit,
    ]);

    const showCode = (challenge) => {
      const code = el("input", { type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "6", placeholder: "123456", required: "true" });
      const verify = el("button", { type: "submit", text: "Vérifier et démarrer" });
      const resend = el("button", { type: "button", class: "link-button", text: "Renvoyer le code" });
      const back = el("button", { type: "button", class: "link-button", text: "Changer d'email" });
      const codeError = el("p", { class: "otp-error", role: "alert" });
      const codeForm = el("form", {
        onsubmit: async (event) => {
          event.preventDefault();
          codeError.textContent = "";
          if (!/^\d{6}$/.test(code.value.trim())) {
            codeError.textContent = "Saisissez les 6 chiffres du code.";
            return;
          }
          verify.disabled = true;
          verify.textContent = "Vérification…";
          try {
            await ctx.actions.verifyOtp({ challengeId: challenge.challengeId, code: code.value.trim() });
          } catch (cause) {
            codeError.textContent = cause instanceof Error ? cause.message : "Code invalide ou expiré";
            verify.disabled = false;
            verify.textContent = "Vérifier et démarrer";
          }
        },
      }, [
        codeError,
        el("label", {}, ["Code à 6 chiffres", code]),
        verify,
        el("div", { class: "otp-links" }, [resend, back]),
      ]);
      root.replaceChildren(
        el("h2", { text: "Code envoyé" }),
        el("p", { text: `Saisissez le code reçu à ${email.value.trim()}. Il expire dans 10 minutes.` }),
        codeForm,
      );
      code.focus();
      resend.addEventListener("click", async () => {
        resend.disabled = true;
        resend.textContent = "Envoi…";
        try {
          await ctx.actions.requestOtp({ email: email.value.trim(), consentement: consent.checked });
          codeError.textContent = "Un nouveau code a été envoyé.";
        } catch (cause) {
          codeError.textContent = cause instanceof Error ? cause.message : "Impossible de renvoyer le code";
        } finally {
          resend.disabled = false;
          resend.textContent = "Renvoyer le code";
        }
      });
      back.addEventListener("click", () => {
        root.replaceChildren(
          el("h2", { text: "Vérifions votre email" }),
          el("p", { text: "Nous vous enverrons un code à 6 chiffres pour démarrer la discussion." }),
          emailForm,
        );
      });
    };

    root.appendChild(emailForm);
    return root;
  }

  #identityForm(ctx) {
    const nom = el("input", { type: "text", name: "nom", required: "true", placeholder: "Votre nom" });
    const email = el("input", { type: "email", name: "email", required: "true", placeholder: "vous@exemple.mg" });
    const consent = el("input", { type: "checkbox", name: "consentement" });
    return el("div", { class: "identity" }, [
      el("h2", { text: "Discutons de votre projet" }),
      el("p", { text: "Quelques informations suffisent pour démarrer la conversation." }),
      el("form", {
        onsubmit: (event) => {
          event.preventDefault();
          if (!nom.value.trim() || !email.value.trim()) return;
          ctx.actions.submitIdentity({
            nom: nom.value.trim(),
            email: email.value.trim(),
            consentement: consent.checked,
          });
        },
      }, [
        el("label", {}, ["Nom", nom]),
        el("label", {}, ["Email", email]),
        ctx.consent
          ? el("label", { class: "check" }, [
              consent,
              el("span", {}, [
                el("span", { text: ctx.consent.texte }),
                ctx.consent.lien
                  ? el("a", { href: ctx.consent.lien, target: "_blank", rel: "noopener", text: " Politique de confidentialité" })
                  : null,
              ]),
            ])
          : null,
        el("button", { type: "submit", text: "Démarrer la discussion" }),
      ]),
    ]);
  }

  #messageNode(message) {
    const seen = sourceResourceUrls(normalizeSources(message.sources));
    const author = typeof message.authorName === "string" ? el("div", { class: "msg-author", text: message.authorName }) : null;
    const content = el("div", { class: "bubble-content" });
    if (message.role === "user") content.textContent = message.content;
    else appendMessageBlocks(content, message, renderMarkdown, seen);
    const media = visibleLegacyMedia(message, seen).map((m) => m.type === "photo"
      ? el("img", { src: m.url, alt: m.libelle, loading: "lazy" })
      : el("a", { href: m.url, target: "_blank", rel: "noopener noreferrer", text: m.libelle }));
    const bubble = el("div", { class: "bubble" }, [author, content,
      el("div", { class: "source-list", hidden: "" }),
      media.length ? el("div", { class: "media" }, media) : null]);
    return el("li", { class: `message ${message.role}${author === null ? "" : " operator"}` }, [bubble]);
  }

  async #toggleHistory(ctx) {
    if (this.#historyOpen) {
      this.#historyOpen = false;
      this.#render();
      return;
    }
    this.#historyOpen = true;
    this.#historyLoading = true;
    this.#historyError = "";
    this.#render();
    try {
      this.#historyPage = await ctx.actions.loadConversations({ limit: 20 });
    } catch (cause) {
      this.#historyError = cause instanceof Error ? cause.message : "Historique indisponible";
    } finally {
      this.#historyLoading = false;
      this.#render();
    }
  }

  #historyPanel(ctx) {
    const head = el("div", { class: "history-panel-head" }, [
      el("h2", { text: "Mes conversations" }),
      el("button", {
        type: "button",
        class: "history-new",
        text: "Nouvelle conversation",
        onclick: async () => {
          try {
            await ctx.actions.startConversation();
            this.#historyOpen = false;
            this.#render();
          } catch (cause) {
            this.#historyError = cause instanceof Error ? cause.message : "Démarrage impossible";
            this.#render();
          }
        },
      }),
    ]);
    if (this.#historyLoading) return el("section", { class: "history-panel" }, [head, el("p", { class: "loading", text: "Chargement…" })]);
    if (this.#historyError !== "") return el("section", { class: "history-panel" }, [head, el("p", { class: "otp-error", role: "alert", text: this.#historyError })]);
    const conversations = Array.isArray(this.#historyPage?.conversations) ? this.#historyPage.conversations : [];
    if (conversations.length === 0) {
      return el("section", { class: "history-panel" }, [head, el("p", { class: "loading", text: "Aucune conversation pour le moment." })]);
    }
    const list = el("ul", { class: "history-list" }, conversations.map((conversation) =>
      el("li", { class: "history-item" }, [
        el("div", { class: "history-item-copy" }, [
          el("strong", { text: conversation.title || conversation.assistantName || "Conversation" }),
          el("span", {
            text: `${conversation.statut === "finalisee" ? "Terminée" : "En cours"} · ${new Date(conversation.lastMessageAt ?? conversation.createdAt).toLocaleDateString("fr-FR")}`,
          }),
        ]),
        el("button", {
          type: "button",
          text: "Reprendre",
          onclick: async () => {
            try {
              await ctx.actions.openConversation(conversation.id);
              this.#historyOpen = false;
              this.#render();
            } catch (cause) {
              this.#historyError = cause instanceof Error ? cause.message : "Ouverture impossible";
              this.#render();
            }
          },
        }),
      ]),
    ));
    return el("section", { class: "history-panel" }, [head, list]);
  }

  #chat(ctx, finalised, header) {
    this.#messageNodes.clear();
    const list = el("ul", { class: "messages" });
    this.#updateMessages(list, ctx);

    const welcomeTitle = paramText(ctx, "welcome_title", "Bienvenue");
    const welcomeMessage = paramText(
      ctx,
      "welcome_message",
      "Décrivez votre demande. Je vous réponds directement ici.",
    );
    const intro = el("div", { class: "intro", "data-onir-region": "welcome" }, [
      el("div", {}, [
        el("strong", { text: welcomeTitle }),
        el("span", { text: welcomeMessage }),
      ]),
    ]);

    const fallback = ctx.state.fallback;
    const modelForm = Array.isArray(ctx.resources.modelForm) ? ctx.resources.modelForm : [];
    const collection = ctx.state.collectionForm;
    const collectionForms = Array.isArray(collection?.forms) ? collection.forms : [];
    const selectedForm =
      collectionForms.find((form) => form.ficheKey === this.#collectionFicheKey) ??
      collectionForms.find((form) => form.ficheKey === collection?.activeFicheKey) ??
      collectionForms[0];
    const collectionFields = selectedForm?.fields ?? modelForm;
    const hasCollection = collectionFields.length > 0;
    const collectionOpen = this.#collectionOpen && hasCollection && !finalised;
    const collectionPicker = this.#collectionPicker && !finalised;
    const semiAvailable = collection?.available === true && collectionForms.length > 0;
    const fallbackActive = fallback !== undefined && !collectionOpen && !collectionPicker;
    const fallbackView =
      (fallbackActive || collectionOpen || collectionPicker) && !finalised
        ? el("section", { class: "fallback", "aria-live": "polite" }, [
            ...(collectionPicker
              ? [
                  el("p", { class: "fallback-intro", text: "Choisir une fiche" }),
                  el(
                    "div",
                    { class: "fallback-options" },
                    collectionForms.map((form) =>
                      el("button", {
                        type: "button",
                        class: "fallback-option",
                        text: form.label,
                        onclick: () => {
                          this.#collectionFicheKey = form.ficheKey;
                          this.#collectionPicker = false;
                          this.#collectionOpen = true;
                          ctx.actions.openCollectionForm({ ficheKey: form.ficheKey });
                          this.#render();
                        },
                      }),
                    ),
                  ),
                  el("div", { class: "collection-actions" }, [
                    el("button", {
                      type: "button",
                      text: "Annuler",
                      onclick: () => {
                        this.#collectionPicker = false;
                        this.#render();
                      },
                    }),
                  ]),
                ]
              : collectionOpen
                ? [this.#collectionForm(ctx, collectionFields, selectedForm?.ficheKey ?? null)]
                : [
                    el("p", { class: "fallback-intro", text: fallback.intro }),
                    el(
                      "div",
                      { class: "fallback-options" },
                      fallback.questions.map((question) =>
                        el("button", {
                          type: "button",
                          class: "fallback-option",
                          text: question.label,
                          onclick: () => ctx.actions.selectFallback(question.id),
                        }),
                      ),
                    ),
                    ...(fallback.showCollectionForm && hasCollection
                      ? [
                          el("button", {
                            type: "button",
                            class: "fallback-form",
                            text: "Remplir le formulaire",
                            onclick: () => this.#openCollection(),
                          }),
                        ]
                      : []),
                  ]),
          ])
        : null;

    const textarea = el("textarea", {
      rows: "1",
      maxlength: "4000",
      placeholder: "Écrivez votre message…",
      "aria-label": "Votre message",
    });
    const sendMessage = () => {
      const content = textarea.value.trim();
      if (content === "") return;
      ctx.actions.sendMessage(content);
      textarea.value = "";
      textarea.style.height = "";
    };
    textarea.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendMessage();
      }
    });
    textarea.addEventListener("input", () => {
      textarea.style.height = "auto";
      textarea.style.height = `${Math.min(textarea.scrollHeight, 110)}px`;
    });

    const fileFields = modelForm.filter((field) => field.type === "file");
    const pendingAttachments = Array.isArray(ctx.state.pendingAttachments)
      ? ctx.state.pendingAttachments
      : [];
    const attachBar = fileFields.length === 0
      ? null
      : el(
          "div",
          { class: "attach-bar" },
          fileFields.map((field) => {
            const maxFiles = field.maxFiles ?? 1;
            const count = pendingAttachments.filter((item) => item.fieldName === field.name).length;
            const input = el("input", {
              type: "file",
              accept: Array.isArray(field.accept) ? field.accept.join(",") : "",
              ...(maxFiles > 1 ? { multiple: "true" } : {}),
              disabled: count >= maxFiles,
              onchange: (event) => {
                const files = [...(event.currentTarget.files ?? [])];
                event.currentTarget.value = "";
                for (const file of files) void ctx.actions.attachFile(field.name, file);
              },
            });
            return el("label", { class: "attach-btn", title: field.label }, [
              `Joindre ${field.label}${maxFiles > 1 ? ` (${count}/${maxFiles})` : ""}`,
              input,
            ]);
          }),
        );
    const attachChips = pendingAttachments.length === 0
      ? null
      : el(
          "div",
          { class: "attach-chips" },
          pendingAttachments.map((item) =>
            el("span", { class: "attach-chip" }, [
              el("span", { text: `${item.fieldLabel} — ${item.originalName}` }),
              el("button", {
                type: "button",
                text: "×",
                "aria-label": `Retirer ${item.originalName}`,
                onclick: () => ctx.actions.removeAttachment(item.id),
              }),
            ]),
          ),
        );
    const composer = el("div", { class: "composer", "data-onir-region": "composer" }, [
      attachBar,
      attachChips,
      el("div", { class: "composer-box" }, [
        textarea,
        el("button", {
          type: "button",
          class: "send",
          "aria-label": "Envoyer",
          text: "➤",
          onclick: sendMessage,
        }),
      ]),
    ]);

    const finish =
      hasCollection && !fallbackActive && !collectionOpen && !collectionPicker && !finalised
        ? el("button", {
            type: "button",
            class: "finish",
            text: this.#finishing ? "…" : paramText(ctx, "finish_label", "Terminer"),
            disabled: this.#finishing ? "true" : null,
            onclick: () => this.#requestFinish(ctx),
          })
        : null;
    headerAction(header, finish);
    if (ctx.state.account?.authenticated === true && ctx.state.account.mode === "registered") {
      if (ctx.state.account.profileAvailable === true && typeof ctx.actions.openAccountProfile === "function") {
        headerAction(header, el("button", {
          type: "button",
          class: "history-toggle",
          text: "Mon profil",
          onclick: () => ctx.actions.openAccountProfile(),
        }));
      }
      if (ctx.state.account.securityAvailable === true && typeof ctx.actions.openAccountSecurity === "function") {
        headerAction(header, el("button", {
          type: "button",
          class: "history-toggle",
          text: "Sécurité du compte",
          onclick: () => ctx.actions.openAccountSecurity(),
        }));
      }
      headerAction(header, el("button", {
        type: "button",
        class: "history-toggle",
        text: "Se déconnecter",
        onclick: () => void ctx.actions.logoutAppUser().catch(() => undefined),
      }));
    }

    const log = el("div", { class: "log", role: "log", "aria-live": "polite", "data-onir-region": "conversation" }, [
      intro,
      list,
      ctx.state.typing ? el("p", { class: "typing", text: "L’assistant écrit…" }) : null,
      fallbackView,
    ]);

    const collectionButton =
      semiAvailable && !finalised && !fallbackActive && !collectionOpen && !collectionPicker
        ? el("button", {
            type: "button",
            class: "fallback-form collection-open",
            text: "Remplir le formulaire",
            onclick: () => this.#openCollection(),
          })
        : null;
    const historyAvailable = Array.isArray(ctx.capabilities) && ctx.capabilities.includes("history");
    const historyBar = historyAvailable
      ? el("div", { class: "history-bar" }, [
          el("button", {
            type: "button",
            class: "history-toggle",
            text: this.#historyOpen ? "Masquer mes conversations" : "Mes conversations",
            onclick: () => void this.#toggleHistory(ctx),
          }),
        ])
      : null;
    const historyPanel = historyAvailable && this.#historyOpen ? this.#historyPanel(ctx) : null;
    const body = el("div", { class: "body" }, [
      historyBar,
      historyPanel,
      log,
      finalised
        ? el("div", { class: "done" }, [
            el("p", { text: "Votre demande a bien été enregistrée." }),
            generatedDownloads(ctx),
          ])
        : collectionButton,
      !finalised && !fallbackActive && !collectionOpen && !collectionPicker ? composer : null,
    ]);
    queueMicrotask(() => {
      log.scrollTop = log.scrollHeight;
      if (fallback === undefined) textarea.focus();
    });
    return body;
  }

  #openCollection() {
    const forms = this.#ctx?.state?.collectionForm?.forms ?? [];
    if (forms.length === 0) {
      const fields = this.#ctx?.resources?.modelForm;
      if (!Array.isArray(fields) || fields.length === 0) return;
      this.#collectionOpen = true;
      this.#collectionPicker = false;
      this.#render();
      return;
    }
    if (forms.length > 1) {
      this.#collectionPicker = true;
      this.#render();
      return;
    }
    this.#collectionFicheKey = forms[0].ficheKey;
    this.#collectionOpen = true;
    this.#collectionPicker = false;
    this.#ctx?.actions?.openCollectionForm({ ficheKey: forms[0].ficheKey });
    this.#render();
  }

  #collectionInputs(ctx, fields) {
    const nodes = [];
    const readers = [];
    for (const field of fields) {
      if (field.type === "file") {
        const pending = (ctx.state.pendingAttachments ?? []).filter(
          (attachment) => attachment.fieldName === field.name,
        );
        const maxFiles = field.maxFiles ?? 1;
        const fileInput = el("input", {
          type: "file",
          accept: Array.isArray(field.accept) ? field.accept.join(",") : undefined,
          ...(maxFiles > 1 ? { multiple: "true" } : {}),
          onchange: (event) => {
            const files = [...(event.currentTarget.files ?? [])];
            event.currentTarget.value = "";
            for (const file of files) void ctx.actions.attachFile(field.name, file);
          },
        });
        const files = pending.length === 0
          ? null
          : el("ul", { class: "collection-files" }, pending.map((attachment) =>
              el("li", {}, [
                el("span", { text: attachment.originalName }),
                el("button", {
                  type: "button",
                  text: "Supprimer",
                  onclick: () => ctx.actions.removeAttachment(attachment.id),
                }),
              ]),
            ));
        nodes.push(
          el("label", {}, [
            `${field.label}${field.required ? " *" : ""}`,
            fileInput,
            el("span", {
              class: "hint",
              text: `Formats acceptés : ${Array.isArray(field.accept) ? field.accept.join(", ") : "tous"} — ${maxFiles} fichier${maxFiles > 1 ? "s" : ""} maximum.`,
            }),
            files,
          ]),
        );
        continue;
      }
      if (field.type === "fiche" && Array.isArray(field.fields)) {
        const nested = this.#collectionInputs(ctx, field.fields);
        nodes.push(
          el("fieldset", { class: "collection-subform" }, [
            el("legend", { text: field.label }),
            ...nested.nodes,
          ]),
        );
        readers.push({ field, read: () => nested.read() });
        continue;
      }
      if (field.type === "tableau_de_fiches" && Array.isArray(field.fields)) {
        const rows = [];
        const rowsNode = el("div", { class: "collection-rows" });
        const addRow = () => {
          const nested = this.#collectionInputs(ctx, field.fields);
          const row = el("div", { class: "collection-row" });
          row.append(...nested.nodes);
          const reader = () => nested.read();
          rows.push(reader);
          const remove = el("button", {
            type: "button",
            class: "btn ghost small",
            text: "Retirer la ligne",
            onclick: () => {
              if (rows.length <= 1) return;
              rows.splice(rows.indexOf(reader), 1);
              row.remove();
            },
          });
          row.appendChild(remove);
          rowsNode.appendChild(row);
        };
        addRow();
        nodes.push(
          el("fieldset", { class: "collection-subform" }, [
            el("legend", { text: field.label }),
            rowsNode,
            el("button", {
              type: "button",
              class: "btn ghost small",
              text: "Ajouter une ligne",
              onclick: addRow,
            }),
          ]),
        );
        readers.push({ field, read: () => rows.map((read) => read()) });
        continue;
      }
      let control;
      if (field.type === "textarea") {
        control = el("textarea", { name: field.name, maxlength: "4000" });
      } else if (field.type === "select" && Array.isArray(field.options)) {
        control = el("select", { name: field.name }, [
          el("option", { value: "", text: "Choisir…" }),
          ...field.options.map((option) => el("option", { value: option, text: option })),
        ]);
      } else {
        control = el("input", {
          type: field.type === "email" ? "email" : field.type === "url" ? "url" : "text",
          name: field.name,
          maxlength: "4000",
        });
      }
      nodes.push(el("label", {}, [`${field.label}${field.required ? " *" : ""}`, control]));
      readers.push({
        field,
        read: () => (control.value === undefined ? "" : control.value),
      });
    }
    return {
      nodes,
      read: () => {
        const values = {};
        for (const reader of readers) values[reader.field.name] = reader.read();
        return values;
      },
    };
  }

  #collectionForm(ctx, fields, ficheKey) {
    const inputs = this.#collectionInputs(ctx, fields);
    return el("section", { class: "collection" }, [
      el("h3", { text: "Compléter la fiche" }),
      el("form", {
        onsubmit: async (event) => {
          event.preventDefault();
          await ctx.actions.submitCollection({
            values: inputs.read(),
            ...(ficheKey === null ? {} : { ficheKey }),
          });
          this.#collectionOpen = false;
          this.#collectionPicker = false;
          this.#render();
        },
      }, [
        ...inputs.nodes,
        el("div", { class: "collection-actions" }, [
          el("button", {
            type: "button",
            text: "Annuler",
            onclick: () => {
              this.#collectionOpen = false;
              this.#collectionPicker = false;
              this.#render();
            },
          }),
          el("button", { type: "submit", text: "Enregistrer" }),
        ]),
      ]),
    ]);
  }
}

/** Ajoute l'action Terminer dans l'en-tête après construction. */
function headerAction(header, finish) {
  if (finish === null) return;
  const copy = header.querySelector(".head-copy");
  if (copy !== null) copy.after(finish);
}

if (!customElements.get(ELEMENT)) customElements.define(ELEMENT, StarterTemplate);
