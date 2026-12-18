// ========================================
// アプリ内のお知らせベル
// 通知設定でオンにした種類だけ、新しいものを数えて表示する
//  ・お知らせ通知：新しく公開されたお知らせ
//  ・イベント通知：新しいイベント、申込結果、回答待ちの出欠フォーム
//  ・メンバー通知：新しく公開されたメンバー
// 「どこまで見たか」はこの端末（ブラウザ）に保存する
// ========================================

import { auth, db } from "../firebase.js";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where
} from "firebase/firestore";

import { getUnansweredForms, openAnswerSheet } from "./attendance.js";
import { createSheet, el, formatDateTime, notifyChanged, setMessage, toDate } from "./shared.js";

const bellButton = document.getElementById("notification-bell");
const bellBadge = document.getElementById("notification-badge");

const FIRST_LOOKBACK_DAYS = 14;
const MAX_MEMBER_IDS = 2000;

let items = [];
let settings = { notices: true, events: true, members: true };
let loadRequest = 0;
let sheet = null;

function storageKey(uid) {
  return `arch:notification-seen:${uid}`;
}

function readSeen(uid) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(uid)) || "null");
    if (saved && typeof saved.seenAt === "number") return saved;
  } catch {
    // 壊れていたら作り直す
  }
  return null;
}

function writeSeen(uid, seen) {
  try {
    localStorage.setItem(storageKey(uid), JSON.stringify(seen));
  } catch {
    // プライベートブラウズなどで保存できなくても、アプリは使える
  }
}

function time(value) {
  return toDate(value)?.getTime() ?? 0;
}

export async function refreshNotifications(user = auth.currentUser) {
  if (!user || !bellButton) return;

  const request = ++loadRequest;

  let seen = readSeen(user.uid);
  const firstRun = !seen;
  if (!seen) {
    seen = {
      seenAt: Date.now() - FIRST_LOOKBACK_DAYS * 86400000,
      memberIds: []
    };
  }

  try {
    const profileSnapshot = await getDoc(doc(db, "users", user.uid));
    const profile = profileSnapshot.exists() ? profileSnapshot.data() : {};

    settings = {
      notices: profile.noticeNotifications !== false,
      events: profile.eventNotifications !== false,
      members: profile.memberNotifications !== false
    };

    const next = [];

    if (settings.notices) {
      const notices = await getDocs(
        query(collection(db, "notices"), where("isPublished", "==", true))
      );

      for (const notice of notices.docs) {
        const data = notice.data();
        const at = time(data.publishedAt || data.createdAt);
        if (at > seen.seenAt) {
          next.push({
            kind: "notice",
            id: notice.id,
            at,
            title: data.title || "お知らせ",
            label: "お知らせ"
          });
        }
      }
    }

    if (settings.events) {
      const events = await getDocs(
        query(collection(db, "events"), where("isPublished", "==", true))
      );

      for (const event of events.docs) {
        const data = event.data();
        const at = time(data.createdAt);
        if (at > seen.seenAt) {
          next.push({
            kind: "event",
            id: event.id,
            at,
            title: data.title || "イベント",
            label: "新しいイベント",
            sub: formatDateTime(data.startAt)
          });
        }
      }

      const applications = await getDocs(
        collection(db, "users", user.uid, "eventApplications")
      );

      for (const application of applications.docs) {
        const data = application.data();
        const at = time(data.updatedAt);
        if (at > seen.seenAt && (data.status === "confirmed" || data.status === "rejected")) {
          next.push({
            kind: "event",
            id: data.eventId || application.id,
            at,
            title: data.eventTitle || "イベント",
            label: data.status === "confirmed" ? "参加が確定しました" : "今回は見送りになりました"
          });
        }
      }

      // 回答待ちの出欠フォームは、回答するまで出し続ける
      for (const form of getUnansweredForms()) {
        next.push({
          kind: "attendance",
          id: form.id,
          at: time(form.updatedAt || form.createdAt),
          title: form.title || "出欠確認",
          label: "出欠の回答をお願いします",
          sub: `締切 ${formatDateTime(form.deadline)}`,
          sticky: true
        });
      }
    }

    let memberIds = seen.memberIds;

    if (settings.members) {
      const members = await getDocs(
        query(collection(db, "publicProfiles"), where("isProfilePublic", "==", true))
      );

      const known = new Set(seen.memberIds);
      const currentIds = members.docs.map((member) => member.id);

      if (!firstRun && known.size > 0) {
        for (const member of members.docs) {
          if (member.id === user.uid || known.has(member.id)) continue;
          next.push({
            kind: "member",
            id: member.id,
            at: time(member.data().updatedAt),
            title: member.data().name || "新しいメンバー",
            label: "新しいメンバーが参加しました",
            sub: member.data().school || ""
          });
        }
      }

      // 初回、または一覧がまだ空のときは「今いる人」を既知として覚える
      if (firstRun || known.size === 0) {
        memberIds = currentIds.slice(0, MAX_MEMBER_IDS);
        writeSeen(user.uid, { ...seen, memberIds });
      }
    }

    if (firstRun) writeSeen(user.uid, { ...seen, memberIds });

    if (request !== loadRequest || auth.currentUser?.uid !== user.uid) return;

    items = next.sort((a, b) => (b.sticky ? 1 : 0) - (a.sticky ? 1 : 0) || b.at - a.at);
    updateBadge();

    if (sheet && !sheet.root.hidden) renderSheet();
  } catch (error) {
    console.warn("通知を確認できませんでした:", error);
  }
}

function updateBadge() {
  if (!bellBadge || !bellButton) return;

  const count = items.length;
  bellBadge.hidden = count === 0;
  bellBadge.textContent = count > 99 ? "99+" : String(count);
  bellButton.setAttribute(
    "aria-label",
    count ? `通知 ${count}件` : "通知"
  );
}

function getSheet() {
  if (!sheet) {
    sheet = createSheet({ id: "notification-sheet", label: "NOTIFICATIONS", title: "通知" });

    // 閉じたら「ここまで見た」として既読にする（回答待ちの出欠は残す）
    sheet.onClose = () => markAllSeen();
  }
  return sheet;
}

function renderSheet() {
  const target = getSheet();
  target.body.replaceChildren();

  const anyEnabled = settings.notices || settings.events || settings.members;

  if (!anyEnabled) {
    setMessage(target.body, "通知はすべてオフになっています。マイページの「通知設定」から変更できます。");
    return;
  }

  if (!items.length) {
    setMessage(target.body, "新しい通知はありません。");
    return;
  }

  const list = el("div", { className: "notice-card notification-list" });

  for (const item of items) {
    list.append(
      el(
        "button",
        {
          type: "button",
          className: `notice-item notification-item${item.sticky ? " notification-item-sticky" : ""}`,
          onClick: () => openItem(item)
        },
        [
          el("span", { className: "notice-icon", text: iconFor(item.kind) }),
          el("span", { className: "notice-text" }, [
            el("strong", { text: item.title }),
            el("small", { text: [item.label, item.sub].filter(Boolean).join("・") })
          ]),
          el("span", { text: "›" })
        ]
      )
    );
  }

  target.body.append(
    list,
    el("p", {
      className: "data-message",
      text: "通知の種類は、マイページの「通知設定」で選べます。"
    })
  );
}

function iconFor(kind) {
  return { notice: "✦", event: "📅", attendance: "✓", member: "👤" }[kind] || "•";
}

function openItem(item) {
  sheet?.close();

  if (item.kind === "attendance") {
    openAnswerSheet(item.id);
    return;
  }

  notifyChanged("arch:open-item", { kind: item.kind, id: item.id });
}

async function markAllSeen() {
  const user = auth.currentUser;
  if (!user) return;

  const seen = readSeen(user.uid) || { memberIds: [] };
  const memberIds = new Set(seen.memberIds || []);
  for (const item of items) {
    if (item.kind === "member") memberIds.add(item.id);
  }

  writeSeen(user.uid, {
    seenAt: Date.now(),
    memberIds: [...memberIds].slice(-MAX_MEMBER_IDS)
  });

  items = items.filter((item) => item.sticky);
  updateBadge();
}

export function setupNotifications() {
  bellButton?.addEventListener("click", () => {
    renderSheet();
    getSheet().open();
  });

  // データが変わったら数え直す
  for (const name of [
    "arch:attendance-loaded",
    "arch:notices-changed",
    "arch:events-changed",
    "arch:notification-settings-changed"
  ]) {
    document.addEventListener(name, () => refreshNotifications());
  }

  // アプリに戻ってきたとき（1分以上あいていれば）数え直す
  let lastCheck = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - lastCheck < 60000) return;
    lastCheck = Date.now();
    refreshNotifications();
  });
}

export function resetNotifications() {
  loadRequest++;
  items = [];
  updateBadge();
  sheet?.close();
}
