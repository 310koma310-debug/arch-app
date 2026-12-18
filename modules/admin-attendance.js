// ========================================
// 出欠フォーム（運営側）
// フォームの作成・編集・締切、回答の集計、CSV の書き出し
// 運営としてログインしたときだけ読み込まれる
// ========================================

import { auth, db } from "../firebase.js";

import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  writeBatch
} from "firebase/firestore";

import {
  createSheet,
  downloadCsv,
  el,
  field,
  formatDateTime,
  fromJstInputValue,
  messageArea,
  notifyChanged,
  setMessage,
  toDate,
  toJstInputValue
} from "./shared.js";

import { ANSWER_LABELS } from "./attendance.js";

const STATUS_LABELS = {
  draft: "下書き",
  open: "受付中",
  closed: "締切"
};

let managerSheet = null;
let resultSheet = null;
let formsCache = new Map();
let eventsCache = new Map();

// ----------------------------------------
// 管理の小窓（作成フォーム + 一覧）
// ----------------------------------------

function buildManagerSheet() {
  const sheet = createSheet({
    id: "admin-attendance-sheet",
    label: "ARCH ADMIN",
    title: "出欠フォーム管理"
  });

  const form = el("form", { className: "profile-edit-form" });

  const idInput = el("input", { type: "hidden" });

  const eventSelect = el("select");

  const titleInput = el("input", {
    attrs: { maxlength: 100, required: true, placeholder: "例：12月作品撮り交流会 出欠確認" }
  });

  const descriptionInput = el("textarea", {
    attrs: { rows: 4, maxlength: 2000, placeholder: "集合時間や持ち物など、回答する人に伝えたいこと" }
  });

  const deadlineInput = el("input", {
    type: "datetime-local",
    attrs: { required: true }
  });

  const allowMaybeInput = el("input", { type: "checkbox" });
  allowMaybeInput.checked = true;

  const questionInput = el("input", {
    attrs: { maxlength: 100, placeholder: "空欄にすると記入欄を出しません" }
  });
  questionInput.value = "連絡事項（任意）";

  const statusSelect = el(
    "select",
    {},
    Object.entries(STATUS_LABELS).map(([value, label]) =>
      el("option", { text: label, attrs: { value } })
    )
  );
  statusSelect.value = "open";

  const message = messageArea();

  const saveButton = el("button", {
    type: "submit",
    className: "main-button",
    text: "出欠フォームを保存する"
  });

  const resetButton = el("button", {
    type: "button",
    className: "admin-reset-button",
    text: "新しい出欠フォームを作る"
  });

  form.append(
    idInput,
    field("対象のイベント（任意）", eventSelect, "選ぶと題名と締切を自動で入れます"),
    field("フォームの題名", titleInput),
    field("説明（任意）", descriptionInput),
    field("回答の締切（日本時間）", deadlineInput),
    el("label", { className: "admin-publish-check" }, [
      allowMaybeInput,
      " 「未定」も選べるようにする"
    ]),
    field("記入欄の見出し（任意）", questionInput),
    field("受付状況", statusSelect, "「下書き」は運営だけに見えます"),
    message,
    saveButton,
    resetButton
  );

  const listHeading = el("h3", {
    className: "admin-events-heading",
    text: "作成済みの出欠フォーム"
  });

  const list = el("div", { attrs: { "aria-live": "polite" } });

  sheet.body.append(form, listHeading, list);

  // イベントを選ぶと、題名と締切（開催前日の18時）を自動で入れる
  eventSelect.addEventListener("change", () => {
    const event = eventsCache.get(eventSelect.value);
    if (!event || idInput.value) return;

    if (!titleInput.value.trim()) {
      titleInput.value = `${event.title || "イベント"} 出欠確認`.slice(0, 100);
    }

    const start = toDate(event.startAt);
    if (start && !deadlineInput.value) {
      const dayBefore = new Date(start.getTime() - 86400000);
      deadlineInput.value = `${toJstInputValue(dayBefore).slice(0, 10)}T18:00`;
    }
  });

  function resetForm() {
    form.reset();
    idInput.value = "";
    allowMaybeInput.checked = true;
    questionInput.value = "連絡事項（任意）";
    statusSelect.value = "open";
    message.show("");
    saveButton.textContent = "出欠フォームを保存する";
  }

  function fillForm(item) {
    idInput.value = item.id;
    eventSelect.value = eventsCache.has(item.eventId) ? item.eventId : "";
    titleInput.value = item.title || "";
    descriptionInput.value = item.description || "";
    deadlineInput.value = toJstInputValue(item.deadline);
    allowMaybeInput.checked = item.allowMaybe === true;
    questionInput.value = item.questionLabel || "";
    statusSelect.value = item.status || "draft";
    message.show(`編集中：${item.title || "無題"}`, "info");
    saveButton.textContent = "変更を保存する";
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  resetButton.addEventListener("click", resetForm);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const user = auth.currentUser;
    if (!user) return;

    const title = titleInput.value.trim();
    const deadline = fromJstInputValue(deadlineInput.value);

    if (!title) {
      message.show("題名を入力してください。");
      return;
    }

    if (!deadline) {
      message.show("締切を正しく入力してください。");
      return;
    }

    const id = idInput.value;
    const old = id ? formsCache.get(id) : null;

    if (!old && deadline.getTime() <= Date.now() && statusSelect.value === "open") {
      message.show("締切は今より後の日時にしてください。");
      return;
    }

    const record = {
      title,
      description: descriptionInput.value.trim(),
      eventId: eventSelect.value || "",
      deadline: Timestamp.fromDate(deadline),
      allowMaybe: allowMaybeInput.checked,
      questionLabel: questionInput.value.trim(),
      status: statusSelect.value,
      createdBy: old?.createdBy || user.uid,
      createdAt: old?.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    saveButton.disabled = true;
    message.show("保存中...", "info");

    try {
      if (id) {
        await setDoc(doc(db, "attendanceForms", id), record);
      } else {
        await addDoc(collection(db, "attendanceForms"), record);
      }

      resetForm();
      message.show("保存しました。", "info");
      await loadForms(list, fillForm);
      notifyChanged("arch:attendance-changed");
    } catch (error) {
      console.error("出欠フォームの保存に失敗しました:", error);
      message.show("保存できませんでした。運営権限と入力内容を確認してください。");
    } finally {
      saveButton.disabled = false;
    }
  });

  sheet.refresh = async () => {
    await loadEvents(eventSelect);
    await loadForms(list, fillForm);
  };

  return sheet;
}

async function loadEvents(select) {
  try {
    const snapshot = await getDocs(collection(db, "events"));
    eventsCache = new Map(
      snapshot.docs.map((item) => [item.id, { id: item.id, ...item.data() }])
    );
  } catch (error) {
    console.error("イベント一覧の取得に失敗しました:", error);
    eventsCache = new Map();
  }

  const current = select.value;
  const events = [...eventsCache.values()].sort(
    (a, b) => (toDate(b.startAt)?.getTime() ?? 0) - (toDate(a.startAt)?.getTime() ?? 0)
  );

  select.replaceChildren(
    el("option", { text: "選ばない", attrs: { value: "" } }),
    ...events.map((event) =>
      el("option", {
        text: `${event.title || "無題"}（${formatDateTime(event.startAt)}）`,
        attrs: { value: event.id }
      })
    )
  );

  select.value = eventsCache.has(current) ? current : "";
}

async function loadForms(list, onEdit) {
  setMessage(list, "読み込み中...");

  try {
    const snapshot = await getDocs(collection(db, "attendanceForms"));

    formsCache = new Map(
      snapshot.docs.map((item) => [item.id, { id: item.id, ...item.data() }])
    );

    const items = [...formsCache.values()].sort(
      (a, b) => (toDate(b.deadline)?.getTime() ?? 0) - (toDate(a.deadline)?.getTime() ?? 0)
    );

    list.replaceChildren();

    if (!items.length) {
      setMessage(list, "まだ出欠フォームはありません。上の入力欄から作成できます。");
      return;
    }

    for (const item of items) {
      const eventTitle = eventsCache.get(item.eventId)?.title;

      const row = el("div", { className: "admin-event-row admin-form-row" }, [
        el("span", {}, [
          el("strong", { text: item.title || "無題" }),
          el("br"),
          el("small", {
            text: [
              STATUS_LABELS[item.status] || item.status,
              `締切 ${formatDateTime(item.deadline)}`,
              eventTitle ? `イベント：${eventTitle}` : ""
            ]
              .filter(Boolean)
              .join("・")
          })
        ]),
        el("span", { className: "admin-row-actions" }, [
          el("button", {
            type: "button",
            text: "集計",
            onClick: () => openResults(item.id)
          }),
          el("button", {
            type: "button",
            text: "編集",
            onClick: () => onEdit(item)
          }),
          el("button", {
            type: "button",
            className: "admin-danger-button",
            text: "削除",
            onClick: () => removeForm(item, list, onEdit)
          })
        ])
      ]);

      list.append(row);
    }
  } catch (error) {
    console.error("出欠フォーム一覧の取得に失敗しました:", error);
    setMessage(list, "一覧を取得できませんでした。Firestore のルールを公開済みか確認してください。");
  }
}

async function removeForm(item, list, onEdit) {
  const ok = window.confirm(
    `「${item.title || "無題"}」と、集まった回答をすべて削除します。元に戻せません。よろしいですか？`
  );
  if (!ok) return;

  try {
    // 回答を先に消してから、フォーム本体を消す
    const responses = await getDocs(
      collection(db, "attendanceForms", item.id, "responses")
    );

    for (let i = 0; i < responses.docs.length; i += 400) {
      const batch = writeBatch(db);
      responses.docs.slice(i, i + 400).forEach((response) => batch.delete(response.ref));
      await batch.commit();
    }

    await deleteDoc(doc(db, "attendanceForms", item.id));
    await loadForms(list, onEdit);
    notifyChanged("arch:attendance-changed");
  } catch (error) {
    console.error("出欠フォームの削除に失敗しました:", error);
    window.alert("削除できませんでした。通信状態と運営権限を確認してください。");
  }
}

// ----------------------------------------
// 集計の小窓
// ----------------------------------------

function getResultSheet() {
  if (!resultSheet) {
    resultSheet = createSheet({
      id: "admin-attendance-result-sheet",
      label: "ATTENDANCE RESULT",
      title: "出欠の集計",
      wide: true
    });
  }
  return resultSheet;
}

async function openResults(formId) {
  const form = formsCache.get(formId);
  if (!form) return;

  const sheet = getResultSheet();
  sheet.setTitle(form.title || "出欠の集計");
  setMessage(sheet.body, "回答を集計中...");
  sheet.open();

  try {
    const [responseSnapshot, userSnapshot] = await Promise.all([
      getDocs(collection(db, "attendanceForms", formId, "responses")),
      getDocs(collection(db, "users"))
    ]);

    const responses = responseSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    const answered = new Set(responses.map((item) => item.id));

    // 回答していない会員（運営が users を読める前提）
    const unanswered = userSnapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((member) => !answered.has(member.id))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ja"));

    renderResults(sheet, form, responses, unanswered);
  } catch (error) {
    console.error("出欠の集計に失敗しました:", error);
    setMessage(sheet.body, "集計できませんでした。運営権限と Firestore のルールを確認してください。");
  }
}

function renderResults(sheet, form, responses, unanswered) {
  sheet.body.replaceChildren();

  const groups = {
    attend: responses.filter((item) => item.answer === "attend"),
    absent: responses.filter((item) => item.answer === "absent"),
    maybe: responses.filter((item) => item.answer === "maybe")
  };

  const summary = el("div", { className: "attendance-summary" }, [
    summaryCell("出席", groups.attend.length),
    summaryCell("欠席", groups.absent.length),
    form.allowMaybe || groups.maybe.length ? summaryCell("未定", groups.maybe.length) : null,
    summaryCell("未回答", unanswered.length)
  ]);

  const meta = el("p", {
    className: "data-message",
    text: `${STATUS_LABELS[form.status] || form.status}・締切 ${formatDateTime(form.deadline)}`
  });

  const toggleButton = el("button", {
    type: "button",
    className: "admin-reset-button",
    text: form.status === "open" ? "回答を締め切る" : "受付を再開する"
  });

  toggleButton.addEventListener("click", async () => {
    const nextStatus = form.status === "open" ? "closed" : "open";

    if (nextStatus === "open" && (toDate(form.deadline)?.getTime() ?? 0) <= Date.now()) {
      window.alert("締切を過ぎています。受付を再開するには「編集」で締切を延ばしてください。");
      return;
    }

    toggleButton.disabled = true;

    try {
      const { id, ...data } = form;
      await setDoc(doc(db, "attendanceForms", id), {
        ...data,
        status: nextStatus,
        updatedAt: serverTimestamp()
      });
      form.status = nextStatus;
      formsCache.set(id, form);
      await managerSheet?.refresh();
      await openResults(id);
      notifyChanged("arch:attendance-changed");
    } catch (error) {
      console.error("受付状況の変更に失敗しました:", error);
      window.alert("受付状況を変更できませんでした。");
      toggleButton.disabled = false;
    }
  });

  const csvButton = el("button", {
    type: "button",
    className: "main-button",
    text: "CSV でダウンロード"
  });

  csvButton.addEventListener("click", () => {
    const rows = [["回答", "名前", "学校", form.questionLabel || "記入欄", "回答日時"]];

    for (const answer of ["attend", "absent", "maybe"]) {
      for (const item of groups[answer]) {
        rows.push([
          ANSWER_LABELS[answer],
          item.name,
          item.school,
          item.comment,
          formatDateTime(item.updatedAt)
        ]);
      }
    }

    for (const member of unanswered) {
      rows.push(["未回答", member.name || "", member.school || "", "", ""]);
    }

    const safeTitle = (form.title || "attendance").replace(/[\\/:*?"<>|]/g, "_");
    downloadCsv(`${safeTitle}.csv`, rows);
  });

  sheet.body.append(summary, meta, csvButton, toggleButton);

  const sections = [
    ["出席", groups.attend],
    ["欠席", groups.absent],
    ["未定", groups.maybe]
  ];

  for (const [label, items] of sections) {
    if (label === "未定" && !items.length) continue;
    sheet.body.append(responseList(label, items, form.questionLabel));
  }

  sheet.body.append(
    el("h3", { className: "admin-events-heading", text: `未回答（${unanswered.length}人）` }),
    unanswered.length
      ? el(
          "ul",
          { className: "attendance-name-list" },
          unanswered.map((member) =>
            el("li", {
              text: [member.name || "名前未設定", member.school].filter(Boolean).join("・")
            })
          )
        )
      : el("p", { className: "data-message", text: "全員が回答しました。" })
  );
}

function summaryCell(label, count) {
  return el("div", { className: "attendance-summary-cell" }, [
    el("strong", { text: String(count) }),
    el("span", { text: label })
  ]);
}

function responseList(label, items, questionLabel) {
  const wrap = el("div");

  wrap.append(
    el("h3", { className: "admin-events-heading", text: `${label}（${items.length}人）` })
  );

  if (!items.length) {
    wrap.append(el("p", { className: "data-message", text: "まだいません。" }));
    return wrap;
  }

  const sorted = [...items].sort((a, b) =>
    String(a.name || "").localeCompare(String(b.name || ""), "ja")
  );

  wrap.append(
    el(
      "ul",
      { className: "attendance-name-list" },
      sorted.map((item) =>
        el("li", {}, [
          el("strong", { text: item.name || "名前未設定" }),
          item.school ? el("small", { text: `・${item.school}` }) : null,
          item.comment
            ? el("p", {
                className: "attendance-comment",
                text: `${questionLabel || "記入"}：${item.comment}`
              })
            : null
        ])
      )
    )
  );

  return wrap;
}

export async function openAttendanceManager() {
  if (!managerSheet) managerSheet = buildManagerSheet();
  managerSheet.open();
  await managerSheet.refresh();
}
