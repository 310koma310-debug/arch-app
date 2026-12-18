// ========================================
// 追加機能で共通して使う小さな道具
// （日付の表示、画面の小窓、CSV の書き出しなど）
// ========================================

const JST = "Asia/Tokyo";

// Firestore の Timestamp / Date / 文字列を Date にそろえる
export function toDate(value) {
  if (value?.toDate) return value.toDate();
  if (value instanceof Date) return value;

  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
  }

  return null;
}

// 例：12月20日(土) 18:00
export function formatDateTime(value) {
  const date = toDate(value);
  if (!date) return "日時未定";

  const day = new Intl.DateTimeFormat("ja-JP", {
    timeZone: JST,
    month: "long",
    day: "numeric",
    weekday: "short"
  }).format(date);

  const time = new Intl.DateTimeFormat("ja-JP", {
    timeZone: JST,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);

  return `${day} ${time}`;
}

// datetime-local の入力欄に入れる文字列（日本時間）
export function toJstInputValue(value) {
  const date = toDate(value);
  if (!date) return "";

  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: JST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  })
    .format(date)
    .replace(" ", "T");
}

// datetime-local の入力値を日本時間として Date にする
export function fromJstInputValue(value) {
  if (!value) return null;

  const date = new Date(`${value}:00+09:00`);
  return Number.isFinite(date.getTime()) ? date : null;
}

// 要素を作る。文字は必ず textContent で入れる（HTML として解釈させない）
export function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);

  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.type) node.type = options.type;
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value === false || value === null || value === undefined) continue;
      node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  if (options.dataset) Object.assign(node.dataset, options.dataset);
  if (options.onClick) node.addEventListener("click", options.onClick);

  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }

  return node;
}

export function setMessage(target, message) {
  if (!target) return;

  target.replaceChildren(
    el("p", { className: "data-message", text: message })
  );
}

// ----------------------------------------
// 下から出てくる小窓（既存のプロフィール編集と同じ見た目）
// ----------------------------------------

const openSheets = new Set();

function updateBodyLock() {
  const anyLegacyModalOpen = [
    ...document.querySelectorAll(
      ".profile-edit-modal, .settings-modal, .notice-modal, .event-modal, .member-modal"
    )
  ].some((modal) => !modal.hidden && !modal.dataset.sheet);

  document.body.classList.toggle(
    "modal-open",
    openSheets.size > 0 || anyLegacyModalOpen
  );
}

export function createSheet({ id, label, title, wide = false }) {
  const root = el("div", {
    className: "profile-edit-modal",
    attrs: {
      id,
      hidden: true,
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": `${id}-heading`
    },
    dataset: { sheet: "true" }
  });

  const background = el("div", { className: "profile-edit-background" });

  const card = el("div", {
    className: `profile-edit-card admin-event-card arch-sheet-card${wide ? " arch-sheet-wide" : ""}`
  });

  const closeButton = el("button", {
    type: "button",
    className: "profile-edit-close",
    text: "×",
    attrs: { "aria-label": "閉じる" }
  });

  const labelNode = el("p", { className: "page-label", text: label });
  const heading = el("h2", { text: title, attrs: { id: `${id}-heading` } });
  const body = el("div", { className: "arch-sheet-body" });

  card.append(closeButton, labelNode, heading, body);
  root.append(background, card);
  document.body.append(root);

  const sheet = {
    root,
    body,
    heading,
    open() {
      root.hidden = false;
      openSheets.add(sheet);
      updateBodyLock();
      card.scrollTop = 0;
    },
    close() {
      root.hidden = true;
      openSheets.delete(sheet);
      updateBodyLock();
      sheet.onClose?.();
    },
    setTitle(text) {
      heading.textContent = text;
    },
    onClose: null
  };

  closeButton.addEventListener("click", () => sheet.close());
  background.addEventListener("click", () => sheet.close());

  return sheet;
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || openSheets.size === 0) return;

  // いちばん新しく開いた小窓だけ閉じる
  const last = [...openSheets].at(-1);
  last?.close();
});

// ----------------------------------------
// 入力欄をまとめて作る
// ----------------------------------------

export function field(labelText, control, hint = "") {
  return el("label", { className: "profile-edit-field" }, [
    el("span", { text: labelText }),
    control,
    hint ? el("small", { className: "arch-field-hint", text: hint }) : null
  ]);
}

export function messageArea() {
  const node = el("p", {
    className: "profile-edit-message",
    attrs: { role: "status", "aria-live": "polite" }
  });

  // 成功・案内は落ち着いた色、エラーは赤で出す
  node.show = (text, kind = "error") => {
    node.textContent = text;
    node.classList.toggle("arch-message-info", kind !== "error");
  };

  return node;
}

// ----------------------------------------
// CSV（Excel で文字化けしないよう BOM 付き）
// ----------------------------------------

export function downloadCsv(fileName, rows) {
  const escape = (value) => {
    const text = String(value ?? "");
    return /[",\n\r]/.test(text)
      ? `"${text.replaceAll('"', '""')}"`
      : text;
  };

  const csv = rows
    .map((row) => row.map(escape).join(","))
    .join("\r\n");

  const blob = new Blob(["﻿" + csv], {
    type: "text/csv;charset=utf-8"
  });

  const url = URL.createObjectURL(blob);
  const link = el("a", { attrs: { href: url, download: fileName } });

  document.body.append(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// 画面全体へ「データが変わった」ことを知らせる
export function notifyChanged(name, detail = {}) {
  document.dispatchEvent(new CustomEvent(name, { detail }));
}
