// ========================================
// 運営ツール
// ・イベントの申込者一覧（確定・見送り・出席の記録）
// ・お知らせの作成・編集
// 運営としてログインしたときだけ読み込まれる
// ========================================

import { auth, db } from "../firebase.js";

import {
  addDoc,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where
} from "firebase/firestore";

import {
  createSheet,
  downloadCsv,
  el,
  field,
  formatDateTime,
  messageArea,
  notifyChanged,
  setMessage,
  toDate
} from "./shared.js";

const APPLICATION_LABELS = {
  pending: "確認待ち",
  confirmed: "参加確定",
  rejected: "見送り",
  cancelled: "キャンセル",
  waitlisted: "キャンセル待ち"
};

// 申込数（applicationCount）に数える状態
const COUNTED_STATUSES = new Set(["pending", "confirmed", "waitlisted"]);

// ----------------------------------------
// 申込者一覧
// ----------------------------------------

let applicantSheet = null;

function getApplicantSheet() {
  if (!applicantSheet) {
    applicantSheet = createSheet({
      id: "admin-applicant-sheet",
      label: "APPLICANTS",
      title: "申込者一覧",
      wide: true
    });
  }
  return applicantSheet;
}

export async function openApplicants(eventId) {
  const sheet = getApplicantSheet();
  setMessage(sheet.body, "申込者を読み込み中...");
  sheet.open();

  try {
    const eventSnapshot = await getDoc(doc(db, "events", eventId));
    if (!eventSnapshot.exists()) throw new Error("イベントが見つかりません");

    const event = { id: eventId, ...eventSnapshot.data() };
    sheet.setTitle(`${event.title || "イベント"} の申込者`);

    const snapshot = await getDocs(
      query(collectionGroup(db, "eventApplications"), where("eventId", "==", eventId))
    );

    const applicants = await Promise.all(
      snapshot.docs.map(async (applicationDoc) => {
        const uid = applicationDoc.ref.parent.parent.id;

        const [userSnapshot, activitySnapshot] = await Promise.all([
          getDoc(doc(db, "users", uid)),
          getDoc(doc(db, "users", uid, "activities", `event-${eventId}`))
        ]);

        return {
          uid,
          ref: applicationDoc.ref,
          application: applicationDoc.data(),
          profile: userSnapshot.exists() ? userSnapshot.data() : {},
          attended: activitySnapshot.exists()
        };
      })
    );

    applicants.sort(
      (a, b) =>
        (toDate(a.application.createdAt)?.getTime() ?? 0) -
        (toDate(b.application.createdAt)?.getTime() ?? 0)
    );

    renderApplicants(sheet, event, applicants);
  } catch (error) {
    console.error("申込者一覧の取得に失敗しました:", error);
    setMessage(
      sheet.body,
      "申込者を読み込めませんでした。Firestore のルールとインデックスを公開済みか確認してください。"
    );
  }
}

function renderApplicants(sheet, event, applicants) {
  sheet.body.replaceChildren();

  const counts = { pending: 0, confirmed: 0, rejected: 0, attended: 0 };
  for (const item of applicants) {
    counts[item.application.status] = (counts[item.application.status] || 0) + 1;
    if (item.attended) counts.attended++;
  }

  sheet.body.append(
    el("p", {
      className: "data-message",
      text: `${formatDateTime(event.startAt)}・定員 ${Number(event.capacity) || 0}人・申込数 ${Number(event.applicationCount) || 0}人`
    }),
    el("div", { className: "attendance-summary" }, [
      cell("確認待ち", counts.pending),
      cell("参加確定", counts.confirmed),
      cell("見送り", counts.rejected),
      cell("出席記録", counts.attended)
    ])
  );

  const csvButton = el("button", {
    type: "button",
    className: "main-button",
    text: "CSV でダウンロード"
  });

  csvButton.addEventListener("click", () => {
    const rows = [["名前", "学校", "学年", "メール", "状態", "出席", "申込日時"]];
    for (const item of applicants) {
      rows.push([
        item.profile.name || "",
        item.profile.school || "",
        item.profile.grade || "",
        item.profile.email || "",
        APPLICATION_LABELS[item.application.status] || item.application.status,
        item.attended ? "出席" : "",
        formatDateTime(item.application.createdAt)
      ]);
    }
    const safeTitle = (event.title || "event").replace(/[\\/:*?"<>|]/g, "_");
    downloadCsv(`${safeTitle}_申込者.csv`, rows);
  });

  sheet.body.append(csvButton);

  if (!applicants.length) {
    sheet.body.append(el("p", { className: "data-message", text: "まだ申込はありません。" }));
    return;
  }

  const list = el("div", { className: "applicant-list" });

  for (const item of applicants) {
    const status = item.application.status;

    const actions = el("span", { className: "admin-row-actions" });

    if (status !== "confirmed") {
      actions.append(
        el("button", {
          type: "button",
          text: "確定",
          onClick: () => changeStatus(event, item, "confirmed")
        })
      );
    }

    if (status !== "rejected") {
      actions.append(
        el("button", {
          type: "button",
          className: "admin-danger-button",
          text: "見送り",
          onClick: () => changeStatus(event, item, "rejected")
        })
      );
    }

    if (status === "confirmed") {
      actions.append(
        el("button", {
          type: "button",
          text: item.attended ? "出席を取り消す" : "出席を記録",
          onClick: () => toggleAttendance(event, item)
        })
      );
    }

    list.append(
      el("div", { className: "admin-event-row" }, [
        el("span", {}, [
          el("strong", { text: item.profile.name || "名前未設定" }),
          el("br"),
          el("small", {
            text: [
              [item.profile.school, item.profile.grade].filter(Boolean).join("・"),
              APPLICATION_LABELS[status] || status,
              item.attended ? "出席済み" : ""
            ]
              .filter(Boolean)
              .join(" / ")
          })
        ]),
        actions
      ])
    );
  }

  sheet.body.append(list);
}

function cell(label, count) {
  return el("div", { className: "attendance-summary-cell" }, [
    el("strong", { text: String(count) }),
    el("span", { text: label })
  ]);
}

// 状態を変え、必要なら申込数（定員の枠）も同時に直す
async function changeStatus(event, item, nextStatus) {
  const label = APPLICATION_LABELS[nextStatus];
  const name = item.profile.name || "この会員";

  if (!window.confirm(`${name} さんを「${label}」にします。よろしいですか？`)) return;

  try {
    await runTransaction(db, async (transaction) => {
      const eventRef = doc(db, "events", event.id);
      const [eventSnapshot, applicationSnapshot] = await Promise.all([
        transaction.get(eventRef),
        transaction.get(item.ref)
      ]);

      if (!eventSnapshot.exists() || !applicationSnapshot.exists()) {
        throw new Error("データが見つかりません");
      }

      const before = applicationSnapshot.data().status;
      const count = Number(eventSnapshot.data().applicationCount) || 0;
      const capacity = Number(eventSnapshot.data().capacity) || 0;

      let nextCount = count;
      if (COUNTED_STATUSES.has(before) && !COUNTED_STATUSES.has(nextStatus)) nextCount--;
      if (!COUNTED_STATUSES.has(before) && COUNTED_STATUSES.has(nextStatus)) nextCount++;

      if (nextCount > capacity) throw new Error("定員を超えるため確定できません");

      transaction.update(item.ref, {
        status: nextStatus,
        reviewedBy: auth.currentUser?.uid || "",
        updatedAt: serverTimestamp()
      });

      if (nextCount !== count) {
        transaction.update(eventRef, {
          applicationCount: Math.max(0, nextCount),
          updatedAt: serverTimestamp()
        });
      }
    });

    notifyChanged("arch:events-changed");
    await openApplicants(event.id);
  } catch (error) {
    console.error("申込状態の変更に失敗しました:", error);
    window.alert(
      error.message === "定員を超えるため確定できません"
        ? "定員を超えるため確定できません。定員を増やしてから確定してください。"
        : "変更できませんでした。運営権限を確認してください。"
    );
  }
}

// 出席を記録すると、会員の ARCH PASS「MY ARCH」に活動として残る
async function toggleAttendance(event, item) {
  const activityRef = doc(db, "users", item.uid, "activities", `event-${event.id}`);

  try {
    if (item.attended) {
      if (!window.confirm("出席の記録を取り消します。よろしいですか？")) return;
      await deleteDoc(activityRef);
    } else {
      await setDoc(activityRef, {
        type: "EVENT",
        title: event.title || "イベント参加",
        eventId: event.id,
        attendedAt: event.startAt || null,
        recordedBy: auth.currentUser?.uid || "",
        createdAt: serverTimestamp()
      });
    }

    await openApplicants(event.id);
  } catch (error) {
    console.error("出席の記録に失敗しました:", error);
    window.alert("出席を記録できませんでした。");
  }
}

// ----------------------------------------
// お知らせの作成・編集
// ----------------------------------------

const NOTICE_CATEGORIES = ["イベント", "コミュニティ", "運営", "メンバー"];

let noticeSheet = null;
let noticesCache = new Map();

function buildNoticeSheet() {
  const sheet = createSheet({
    id: "admin-notice-sheet",
    label: "ARCH ADMIN",
    title: "お知らせ管理"
  });

  const form = el("form", { className: "profile-edit-form" });
  const idInput = el("input", { type: "hidden" });

  const titleInput = el("input", { attrs: { maxlength: 100, required: true } });

  const categorySelect = el(
    "select",
    {},
    NOTICE_CATEGORIES.map((category) =>
      el("option", { text: category, attrs: { value: category } })
    )
  );

  const bodyInput = el("textarea", {
    attrs: { rows: 7, maxlength: 5000, required: true }
  });

  const publishInput = el("input", { type: "checkbox" });

  const message = messageArea();

  const saveButton = el("button", {
    type: "submit",
    className: "main-button",
    text: "お知らせを保存する"
  });

  const resetButton = el("button", {
    type: "button",
    className: "admin-reset-button",
    text: "新しいお知らせを書く"
  });

  form.append(
    idInput,
    field("題名", titleInput),
    field("分類", categorySelect),
    field("本文", bodyInput, "5000文字まで"),
    el("label", { className: "admin-publish-check" }, [publishInput, " 会員に公開する"]),
    message,
    saveButton,
    resetButton
  );

  const list = el("div", { attrs: { "aria-live": "polite" } });

  sheet.body.append(
    form,
    el("h3", { className: "admin-events-heading", text: "登録済みのお知らせ" }),
    list
  );

  function resetForm() {
    form.reset();
    idInput.value = "";
    message.show("");
    saveButton.textContent = "お知らせを保存する";
  }

  function fillForm(item) {
    idInput.value = item.id;
    titleInput.value = item.title || "";
    if (item.category && !NOTICE_CATEGORIES.includes(item.category)) {
      categorySelect.append(el("option", { text: item.category, attrs: { value: item.category } }));
    }
    categorySelect.value = item.category || NOTICE_CATEGORIES[0];
    bodyInput.value = item.body || "";
    publishInput.checked = item.isPublished === true;
    message.show(`編集中：${item.title || "無題"}`, "info");
    saveButton.textContent = "変更を保存する";
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function loadList() {
    setMessage(list, "読み込み中...");

    try {
      const snapshot = await getDocs(collection(db, "notices"));
      noticesCache = new Map(snapshot.docs.map((item) => [item.id, { id: item.id, ...item.data() }]));

      const items = [...noticesCache.values()].sort(
        (a, b) =>
          (toDate(b.publishedAt || b.createdAt)?.getTime() ?? 0) -
          (toDate(a.publishedAt || a.createdAt)?.getTime() ?? 0)
      );

      list.replaceChildren();

      if (!items.length) {
        setMessage(list, "まだお知らせはありません。");
        return;
      }

      for (const item of items) {
        list.append(
          el("div", { className: "admin-event-row" }, [
            el("span", {}, [
              el("strong", { text: item.title || "無題" }),
              el("br"),
              el("small", {
                text: `${item.isPublished === true ? "公開中" : "下書き"}・${item.category || "運営"}・${formatDateTime(item.publishedAt || item.createdAt)}`
              })
            ]),
            el("span", { className: "admin-row-actions" }, [
              el("button", { type: "button", text: "編集", onClick: () => fillForm(item) }),
              el("button", {
                type: "button",
                className: "admin-danger-button",
                text: "削除",
                onClick: async () => {
                  if (!window.confirm(`「${item.title || "無題"}」を削除します。元に戻せません。よろしいですか？`)) return;
                  try {
                    await deleteDoc(doc(db, "notices", item.id));
                    await loadList();
                    notifyChanged("arch:notices-changed");
                  } catch (error) {
                    console.error("お知らせの削除に失敗しました:", error);
                    window.alert("削除できませんでした。");
                  }
                }
              })
            ])
          ])
        );
      }
    } catch (error) {
      console.error("お知らせ一覧の取得に失敗しました:", error);
      setMessage(list, "一覧を取得できませんでした。");
    }
  }

  resetButton.addEventListener("click", resetForm);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const user = auth.currentUser;
    if (!user) return;

    const title = titleInput.value.trim();
    const body = bodyInput.value.trim();

    if (!title || !body) {
      message.show("題名と本文を入力してください。");
      return;
    }

    const id = idInput.value;
    const old = id ? noticesCache.get(id) : null;
    const isPublished = publishInput.checked;

    const record = {
      title,
      category: categorySelect.value,
      body,
      isPublished,
      // 初めて公開した日時を「公開日」として残す
      publishedAt: old?.publishedAt || (isPublished ? serverTimestamp() : null),
      createdBy: old?.createdBy || user.uid,
      createdAt: old?.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    saveButton.disabled = true;
    message.show("保存中...", "info");

    try {
      if (id) await setDoc(doc(db, "notices", id), record);
      else await addDoc(collection(db, "notices"), record);

      resetForm();
      message.show("保存しました。", "info");
      await loadList();
      notifyChanged("arch:notices-changed");
    } catch (error) {
      console.error("お知らせの保存に失敗しました:", error);
      message.show("保存できませんでした。運営権限と入力内容を確認してください。");
    } finally {
      saveButton.disabled = false;
    }
  });

  sheet.refresh = loadList;
  return sheet;
}

export async function openNoticeManager() {
  if (!noticeSheet) noticeSheet = buildNoticeSheet();
  noticeSheet.open();
  await noticeSheet.refresh();
}
