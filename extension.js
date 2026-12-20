/*
 * Kanban Board for Roam Research
 *
 * A board is any block containing #kanban.
 *   - Its children are the columns.
 *   - Each column's children are the cards (real Roam blocks).
 *
 * Views (per board):
 *   - Board:    columns with drag-and-drop cards
 *   - Overview: totals, completion %, and a grid of boxes
 *
 * Cards show rendered text. Click to edit; leaving the field saves and
 * returns to the rendered view.
 */

const TAG = "#kanban";
const CMD_CREATE = "Create Kanban";
const STYLE_ID = "kb-style";
const DEFAULT_COLUMNS = ["Backlog", "Todo", "Doing", "Done"];
const HIDE_CLASS = "kb-hide-children";
const PULL =
  "[:block/uid :block/string :block/order {:block/children [:block/uid :block/string :block/order {:block/children [:block/uid :block/string :block/order]}]}]";

let xapi = null;
let rapi = null;
let observer = null;
let debounceTimer = null;
let pendingFocus = null;        // uid of a newly created card to open for editing
const views = new Map();        // boardUid -> "board" | "overview"
const sigs = new WeakMap();     // board block element -> last render signature

const STYLE = `
  .kb-panel{margin:6px 0 12px;color:#1f2328;font-size:14px;line-height:1.4}
  .kb-bar{display:flex;align-items:center;gap:6px;margin-bottom:10px}
  .kb-label{color:#6b7280;margin-right:4px;font-size:13px}
  .kb-btn{background:#ffffff;color:#1f2328;border:1px solid #d0d5dd;border-radius:6px;padding:4px 12px;cursor:pointer;font-size:13px}
  .kb-btn:hover{background:#f3f4f6}
  .kb-btn.on{background:#2563eb;border-color:#2563eb;color:#ffffff}
  .kb-board{display:grid;grid-template-columns:repeat(4,minmax(200px,1fr));gap:12px;overflow-x:auto}
  .kb-col{background:#f4f5f7;border:1px solid #e5e7eb;border-radius:10px;padding:10px;min-height:160px;transition:background .15s,border-color .15s}
  .kb-col.over{background:#eaf2ff;border-color:#2563eb}
  .kb-col-h{display:flex;justify-content:space-between;align-items:center;font-weight:600;margin-bottom:8px;padding:0 2px}
  .kb-count{background:#e5e7eb;color:#4b5563;border-radius:10px;padding:0 8px;font-size:12px;font-weight:500}
  .kb-card,.kb-box{background:#ffffff;border:1px solid #e3e5e8;border-radius:8px;padding:8px 10px;margin-bottom:8px;box-shadow:0 1px 2px rgba(0,0,0,.06);display:flex;gap:6px;align-items:flex-start}
  .kb-card:hover,.kb-box:hover{border-color:#93c5fd;box-shadow:0 2px 6px rgba(0,0,0,.08)}
  .kb-card.dragging{opacity:.4}
  .kb-handle{cursor:grab;color:#9ca3af;user-select:none;line-height:20px;font-size:14px;flex:none}
  .kb-handle:active{cursor:grabbing}
  .kb-body{flex:1;min-width:0;display:flex;flex-direction:column}
  .kb-tag{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#6b7280;margin-bottom:4px}
  .kb-text{color:#1f2328;cursor:text;min-height:20px;word-break:break-word;white-space:normal;border-radius:4px;padding:1px 2px;margin:-1px -2px}
  .kb-text:hover{background:#f9fafb}
  .kb-text.kb-editing{background:transparent}
  .kb-text b{font-weight:700}
  .kb-text i{font-style:italic}
  .kb-text s{text-decoration:line-through}
  .kb-text mark{background:#fef08a;color:inherit;padding:0 2px;border-radius:2px}
  .kb-link{color:#2563eb}
  .kb-placeholder{color:#9ca3af}
  .kb-edit{display:block;width:100%;box-sizing:border-box;border:none;background:#ffffff;resize:none;font:inherit;color:#1f2328;outline:none;padding:0;margin:0;overflow:hidden;line-height:1.4;box-shadow:none}
  .kb-edit::selection{background:#bfdbfe}
  .kb-edit::placeholder{color:#9ca3af}
  .kb-open{color:#9ca3af;cursor:pointer;font-size:12px;flex:none;line-height:20px;padding:0 2px}
  .kb-open:hover{color:#2563eb}
  .kb-add{color:#6b7280;cursor:pointer;padding:4px 2px;font-size:13px}
  .kb-add:hover{color:#1f2328}
  .kb-stats{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px}
  .kb-stat{background:#f4f5f7;border:1px solid #e5e7eb;border-radius:10px;padding:10px 14px;min-width:120px}
  .kb-stat span{color:#6b7280;font-size:12px}
  .kb-stat b{display:block;font-size:20px;margin-top:2px;color:#1f2328}
  .kb-track{height:6px;background:#e5e7eb;border-radius:3px;margin-top:6px;overflow:hidden}
  .kb-fill{height:100%;background:#2563eb}
  .kb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
  .kb-grid .kb-box{margin-bottom:0;flex-direction:row;min-height:70px;padding:10px 12px}
  .${HIDE_CLASS}{display:none!important}
  @media (max-width:800px){.kb-board{grid-template-columns:repeat(4,240px)}}
`;

// ---------- tiny DOM helper ----------
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v);
  }
  kids.flat(Infinity).forEach(c => { if (c != null && c !== false) el.append(c); });
  return el;
};

// ---------- data helpers ----------
const sortByOrder = arr => (arr || []).slice().sort((a, b) => a[":block/order"] - b[":block/order"]);
const rawText = b => (b?.[":block/string"] || "").trim();

const getColumnNames = () => {
  const names = (xapi.settings.get("columns") || "")
    .split(",").map(s => s.trim()).filter(Boolean);
  return names.length ? names : DEFAULT_COLUMNS;
};

function readBoard(boardUid) {
  let root = null;
  try { root = rapi.pull(PULL, [":block/uid", boardUid]); } catch (_) { return []; }
  return sortByOrder(root?.[":block/children"]).map(col => ({
    uid: col[":block/uid"],
    name: rawText(col) || "Untitled",
    items: sortByOrder(col[":block/children"]).map(card => ({
      uid: card[":block/uid"],
      text: rawText(card),
    })),
  }));
}

function findRoots() {
  const ids = new Set();
  for (const needle of [TAG, "#[[kanban]]"]) {
    const q = `[:find ?uid :where [?b :block/string ?s] [(clojure.string/includes? ?s "${needle}")] [?b :block/uid ?uid]]`;
    rapi.q(q).forEach(r => ids.add(r[0]));
  }
  return [...ids];
}

// ---------- rendering text like a Roam block (basic markup) ----------
const escapeHtml = s => s.replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function renderMarkup(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/__(.+?)__/g, "<i>$1</i>")
    .replace(/\^\^(.+?)\^\^/g, "<mark>$1</mark>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/\[\[(.+?)\]\]/g, '<span class="kb-link">$1</span>')
    .replace(/(^|\s)#([\w\-\/]+)/g, '$1<span class="kb-link">#$2</span>')
    .replace(/\n/g, "<br>");
}

// ---------- block actions ----------
const openBlock = uid => rapi.ui.mainWindow.openBlock({ block: { uid } });

async function moveCard(cardUid, colUid, index) {
  await rapi.moveBlock({ location: { "parent-uid": colUid, order: index }, block: { uid: cardUid } });
}

async function addCard(boardUid, colUid, count) {
  const uid = rapi.util.generateUID();
  await rapi.createBlock({ location: { "parent-uid": colUid, order: count }, block: { string: "", uid } });
  pendingFocus = uid;
  refresh(boardUid, true);
}

// Index where a card dropped at clientY should land, ignoring the card being dragged.
function dropIndex(zone, clientY) {
  const cards = [...zone.querySelectorAll(":scope > .kb-card:not(.dragging)")];
  for (let i = 0; i < cards.length; i++) {
    const r = cards[i].getBoundingClientRect();
    if (clientY < r.top + r.height / 2) return i;
  }
  return cards.length;
}

// ---------- display / edit switching ----------
// The holder shows rendered text. Clicking it swaps in a textarea.
// Leaving the textarea saves (if changed) and swaps back to rendered text.

function showText(holder) {
  const t = holder._text || "";
  holder.classList.remove("kb-editing");
  holder.innerHTML = t.trim()
    ? renderMarkup(t)
    : '<span class="kb-placeholder">Untitled</span>';
}

function startEdit(holder, uid) {
  if (holder.querySelector("textarea")) return;
  const original = holder._text || "";

  const ta = h("textarea", { class: "kb-edit", rows: "1", placeholder: "Untitled" });
  ta.value = original;
  holder.classList.add("kb-editing");
  holder.replaceChildren(ta);

  const fit = () => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; };
  ta.addEventListener("input", fit);
  ta.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      ta.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      ta.value = original;
      ta.blur();
    }
  });
  ta.addEventListener("blur", async () => {
    const next = ta.value.trim();
    if (next !== original.trim()) {
      holder._text = next;
      try {
        await rapi.updateBlock({ block: { uid, string: next } });
      } catch (err) {
        console.error("Kanban: failed to save block", err);
        holder._text = original;
      }
    }
    showText(holder);
  });

  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  fit();
}

function makeText(uid, text) {
  const holder = h("div", { class: "kb-text", "data-uid": uid, title: "Click to edit" });
  holder._text = text;
  showText(holder);
  holder.addEventListener("click", () => startEdit(holder, uid));
  return holder;
}

// ---------- rendering ----------
function renderBar(boardUid, view) {
  const set = v => { views.set(boardUid, v); refresh(boardUid, true); };
  return h("div", { class: "kb-bar" },
    h("span", { class: "kb-label", text: "View:" }),
    h("button", { class: "kb-btn" + (view === "board" ? " on" : ""), text: "Board", onclick: () => set("board") }),
    h("button", { class: "kb-btn" + (view === "overview" ? " on" : ""), text: "Overview", onclick: () => set("overview") }),
  );
}

function renderCard(boardUid, card) {
  const wrap = h("div", { class: "kb-card" });

  const handle = h("span", {
    class: "kb-handle",
    title: "Drag to move",
    draggable: "true",
    ondragstart: e => {
      e.dataTransfer.setData("text/plain", card.uid);
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setDragImage(wrap, 20, 16);
      wrap.classList.add("dragging");
    },
    ondragend: () => wrap.classList.remove("dragging"),
  }, "⠿");

  const open = h("span", { class: "kb-open", title: "Open block", text: "↗", onclick: () => openBlock(card.uid) });

  wrap.append(handle, h("div", { class: "kb-body" }, makeText(card.uid, card.text)), open);
  return wrap;
}

function renderBoard(boardUid, cols) {
  return h("div", { class: "kb-board" }, cols.map(col => {
    const zone = h("div", {
      class: "kb-col",
      ondragover: e => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; zone.classList.add("over"); },
      ondragleave: e => { if (!zone.contains(e.relatedTarget)) zone.classList.remove("over"); },
      ondrop: async e => {
        e.preventDefault();
        zone.classList.remove("over");
        const cardUid = e.dataTransfer.getData("text/plain");
        if (!cardUid) return;
        await moveCard(cardUid, col.uid, dropIndex(zone, e.clientY));
        refresh(boardUid, true);
      },
    },
      h("div", { class: "kb-col-h" },
        h("span", { text: col.name }),
        h("span", { class: "kb-count", text: String(col.items.length) })),
      col.items.map(card => renderCard(boardUid, card)),
      h("div", { class: "kb-add", text: "+ New task", onclick: () => addCard(boardUid, col.uid, col.items.length) }),
    );
    return zone;
  }));
}

function renderOverview(boardUid, cols) {
  const total = cols.reduce((n, c) => n + c.items.length, 0);
  const doneCol = cols.find(c => /done/i.test(c.name)) || cols[cols.length - 1];
  const done = doneCol ? doneCol.items.length : 0;
  const pct = total ? Math.round((done / total) * 100) : 0;

  return h("div", {},
    h("div", { class: "kb-stats" },
      h("div", { class: "kb-stat" }, h("span", { text: "Total" }), h("b", { text: String(total) })),
      h("div", { class: "kb-stat" },
        h("span", { text: "Completed" }),
        h("b", { text: pct + "%" }),
        h("div", { class: "kb-track" }, h("div", { class: "kb-fill", style: `width:${pct}%` }))),
      cols.map(c => h("div", { class: "kb-stat" },
        h("span", { text: c.name }),
        h("b", { text: String(c.items.length) }))),
    ),
    h("div", { class: "kb-grid" },
      cols.flatMap(c => c.items.map(it =>
        h("div", { class: "kb-box" },
          h("div", { class: "kb-body" },
            h("div", { class: "kb-tag", text: c.name }),
            makeText(it.uid, it.text)),
          h("span", { class: "kb-open", title: "Open block", text: "↗", onclick: () => openBlock(it.uid) }))))),
  );
}

// ---------- mounting ----------
function findBlockEls(uid) {
  return [...document.querySelectorAll(`[id$="-${uid}"]`)]
    .map(n => n.closest(".roam-block-container"))
    .filter(Boolean);
}

function unmountPanel(panel) {
  const container = panel.parentElement;
  panel.remove();
  container?.querySelector(":scope > .rm-block-children")?.classList.remove(HIDE_CLASS);
}

function refresh(boardUid, force = false) {
  const cols = readBoard(boardUid);
  if (!cols.length) {
    findBlockEls(boardUid).forEach(el => el.querySelectorAll(":scope > .kb-panel").forEach(unmountPanel));
    return;
  }

  const view = views.get(boardUid) || "board";
  const sig = view + JSON.stringify(cols);

  for (const el of findBlockEls(boardUid)) {
    let panel = el.querySelector(":scope > .kb-panel");

    // Don't rebuild while the user is editing a card in this board
    const editing = panel && panel.contains(document.activeElement) &&
      document.activeElement.tagName === "TEXTAREA";
    if (!force && panel && (editing || sigs.get(el) === sig)) continue;
    sigs.set(el, sig);

    if (!panel) {
      panel = h("div", { class: "kb-panel" });
      panel.dataset.uid = boardUid;
      // Keep interactions inside the board from triggering Roam's own handlers
      ["mousedown", "click", "keydown", "keyup",
       "dragstart", "dragend", "dragover", "dragenter", "dragleave", "drop"]
        .forEach(ev => panel.addEventListener(ev, e => e.stopPropagation()));
      const main = el.querySelector(":scope > .rm-block-main") || el.firstElementChild;
      main?.after(panel);
    }

    el.querySelector(":scope > .rm-block-children")?.classList.add(HIDE_CLASS);
    panel.replaceChildren(
      renderBar(boardUid, view),
      view === "board" ? renderBoard(boardUid, cols) : renderOverview(boardUid, cols),
    );

    if (pendingFocus) {
      const holder = panel.querySelector(`.kb-text[data-uid="${pendingFocus}"]`);
      if (holder) { startEdit(holder, pendingFocus); pendingFocus = null; }
    }
  }
}

function scan() {
  const roots = new Set(findRoots());
  document.querySelectorAll(".kb-panel").forEach(p => {
    if (!roots.has(p.dataset.uid)) unmountPanel(p);
  });
  roots.forEach(uid => refresh(uid));
}

// ---------- command: Create Kanban ----------
async function createKanban() {
  const focused = rapi.ui.getFocusedBlock();
  if (!focused) {
    alert("Click into a block first, then run Create Kanban.");
    return;
  }
  const boardUid = focused["block-uid"];
  const root = rapi.pull(PULL, [":block/uid", boardUid]);
  const title = rawText(root);
  const existing = root?.[":block/children"] || [];
  const alreadyTagged = /#(\[\[kanban\]\]|kanban)(?![\w-])/i.test(title);

  if (alreadyTagged && existing.length) {
    refresh(boardUid, true);
    return;
  }

  if (!alreadyTagged) {
    await rapi.updateBlock({ block: { uid: boardUid, string: `${title || "Kanban"} ${TAG}` } });
  }

  const names = getColumnNames();
  for (let i = 0; i < names.length; i++) {
    await rapi.createBlock({
      location: { "parent-uid": boardUid, order: existing.length + i },
      block: { uid: rapi.util.generateUID(), string: names[i] },
    });
  }

  views.set(boardUid, "board");
  setTimeout(() => refresh(boardUid, true), 300);
}

// ---------- lifecycle ----------
export default {
  onload: ({ extensionAPI }) => {
    xapi = extensionAPI;
    rapi = window.roamAlphaAPI;

    xapi.settings.panel.create({
      tabTitle: "Kanban Board",
      settings: [
        {
          id: "columns",
          name: "Column names",
          description: "Comma-separated column names used by Create Kanban for new boards. Existing boards keep their own columns.",
          action: { type: "input", placeholder: "Backlog, Todo, Doing, Done" },
        },
      ],
    });

    xapi.ui.commandPalette.addCommand({ label: CMD_CREATE, callback: createKanban });

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = STYLE;
    document.head.appendChild(style);

    observer = new MutationObserver(muts => {
      const outsidePanels = muts.some(m => {
        const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        return !t?.closest?.(".kb-panel");
      });
      if (!outsidePanels) return;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(scan, 250);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    setTimeout(scan, 800);
  },

  onunload: () => {
    observer?.disconnect();
    clearTimeout(debounceTimer);
    document.querySelectorAll(".kb-panel").forEach(unmountPanel);
    document.querySelectorAll(`.${HIDE_CLASS}`).forEach(el => el.classList.remove(HIDE_CLASS));
    document.getElementById(STYLE_ID)?.remove();
    views.clear();
  },
};
