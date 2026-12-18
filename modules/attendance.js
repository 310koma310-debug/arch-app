// ========================================
// 出欠フォーム（会員側）
// ホームに「出欠の回答」を出し、出席・欠席・未定を回答する
// ========================================

import { auth, db } from "../firebase.js";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where
} from "firebase/firestore";

import {
  createSheet,
  el,
  field,
  formatDateTime,
  messageArea,
  notifyChanged,
  setMessage,
  toDate
} from "./shared.js";

export const ANSWER_LABELS = {
  attend: "出席",
  absent: "欠席",
  maybe: "未定"
};

// 締切を過ぎてからホームに残しておく日数
const SHOW_AFTER_DEADLINE_DAYS = 7;

const section = document.getElementById("home-attendance-section");
const list = document.getElementById("home-attendance-list");

let forms = [];
const myResponses = new Map();
const eventTitles = new Map();
let loadRequest = 0;

export function isFormAcceptingAnswers(form) {
  const deadline = toDate(form.deadline);
  return (
    form.status === "open" &&
    !!deadline &&
    deadline.getTime() > Date.now()
  );
}

// 通知の数え方などで使う：回答待ちのフォーム
export function getUnansweredForms() {
  return forms.filter(
    (form) => isFormAcceptingAnswers(form) && !myResponses.has(form.id)
  );
}

async function loadEventTitle(eventId) {
  if (!eventId) return "";
  if (eventTitles.has(eventId)) return eventTitles.get(eventId);

  try {
    const snapshot = await getDoc(doc(db, "events", eventId));
    const title = snapshot.exists() ? snapshot.data().title || "" : "";
    eventTitles.set(eventId, title);
    return title;
  } catch {
    // 非公開イベントなどは読めない。題名なしで続ける
    eventTitles.set(eventId, "");
    return "";
  }
}

export async function loadAttendanceForms(user = auth.currentUser) {
  if (!user) return;

  const request = ++loadRequest;

  try {
    const snapshot = await getDocs(
      query(
        collection(db, "attendanceForms"),
        where("status", "in", ["open", "closed"])
      )
    );

    const limit = Date.now() - SHOW_AFTER_DEADLINE_DAYS * 86400000;

    const loaded = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((form) => (toDate(form.deadline)?.getTime() ?? 0) >= limit)
      .sort((a, b) => {
        // 受付中を上に（締切が近い順）、締め切ったものは下に（新しい順）
        const openA = isFormAcceptingAnswers(a);
        const openB = isFormAcceptingAnswers(b);
        if (openA !== openB) return openA ? -1 : 1;
        const diff =
          (toDate(a.deadline)?.getTime() ?? 0) -
          (toDate(b.deadline)?.getTime() ?? 0);
        return openA ? diff : -diff;
      });

    const responses = await Promise.all(
      loaded.map(async (form) => {
        const response = await getDoc(
          doc(db, "attendanceForms", form.id, "responses", user.uid)
        );
        return [form.id, response.exists() ? response.data() : null];
      })
    );

    await Promise.all(loaded.map((form) => loadEventTitle(form.eventId)));

    if (request !== loadRequest || auth.currentUser?.uid !== user.uid) return;

    forms = loaded;
    myResponses.clear();
    for (const [formId, response] of responses) {
      if (response) myResponses.set(formId, response);
    }

    render();
  } catch (error) {
    console.error("出欠フォームの読み込みに失敗しました:", error);

    if (section && list) {
      section.hidden = false;
      setMessage(list, "出欠フォームを読み込めませんでした。");
    }
  }

  notifyChanged("arch:attendance-loaded");
}

function render() {
  if (!section || !list) return;

  section.hidden = forms.length === 0;
  list.replaceChildren();

  for (const form of forms) {
    const response = myResponses.get(form.id);
    const accepting = isFormAcceptingAnswers(form);

    const status = response
      ? `${ANSWER_LABELS[response.answer] || "回答済み"}で回答済み`
      : accepting
        ? "未回答"
        : "回答なし";

    const eventTitle = eventTitles.get(form.eventId);

    const card = el(
      "button",
      {
        type: "button",
        className: `attendance-card${!response && accepting ? " attendance-card-pending" : ""}`,
        onClick: () => openAnswerSheet(form.id)
      },
      [
        el("span", { className: "attendance-card-text" }, [
          el("strong", { text: form.title || "出欠確認" }),
          eventTitle
            ? el("small", { text: `イベント：${eventTitle}` })
            : null,
          el("small", {
            text: accepting
              ? `締切 ${formatDateTime(form.deadline)}`
              : "受付終了"
          })
        ]),
        el("span", {
          className: `attendance-status${response || !accepting ? " attendance-status-done" : ""}`,
          text: status
        })
      ]
    );

    list.append(card);
  }
}

// ----------------------------------------
// 回答の小窓
// ----------------------------------------

let answerSheet = null;

function getAnswerSheet() {
  if (!answerSheet) {
    answerSheet = createSheet({
      id: "attendance-answer-sheet",
      label: "ATTENDANCE",
      title: "出欠の回答"
    });
  }
  return answerSheet;
}

export function openAnswerSheet(formId) {
  const form = forms.find((item) => item.id === formId);
  if (!form) return;

  const sheet = getAnswerSheet();
  const response = myResponses.get(form.id) || null;
  const accepting = isFormAcceptingAnswers(form);
  const eventTitle = eventTitles.get(form.eventId);

  sheet.setTitle(form.title || "出欠の回答");
  sheet.body.replaceChildren();

  const info = el("div", { className: "attendance-info" }, [
    eventTitle ? el("p", { text: `イベント：${eventTitle}` }) : null,
    el("p", {
      text: accepting
        ? `回答の締切：${formatDateTime(form.deadline)}`
        : "この出欠フォームは受付を終了しました。"
    }),
    form.description
      ? el("p", { className: "attendance-description", text: form.description })
      : null
  ]);

  const formElement = el("form", { className: "profile-edit-form" });

  const choices = ["attend", "absent", ...(form.allowMaybe ? ["maybe"] : [])];

  const choiceGroup = el("fieldset", { className: "attendance-choices" }, [
    el("legend", { text: "出欠" }),
    ...choices.map((answer) =>
      el("label", { className: "attendance-choice" }, [
        el("input", {
          type: "radio",
          attrs: {
            name: "attendance-answer",
            value: answer,
            required: true,
            checked: response?.answer === answer,
            disabled: !accepting
          }
        }),
        el("span", { text: ANSWER_LABELS[answer] })
      ])
    )
  ]);

  formElement.append(choiceGroup);

  let commentInput = null;

  if (form.questionLabel) {
    commentInput = el("textarea", {
      attrs: { rows: 3, maxlength: 500, disabled: !accepting }
    });
    commentInput.value = response?.comment || "";
    formElement.append(field(form.questionLabel, commentInput, "500文字まで"));
  }

  const message = messageArea();
  formElement.append(message);

  if (accepting) {
    const submit = el("button", {
      type: "submit",
      className: "main-button",
      text: response ? "回答を変更する" : "回答する"
    });
    formElement.append(submit);

    formElement.addEventListener("submit", async (event) => {
      event.preventDefault();

      const answer = formElement.querySelector(
        'input[name="attendance-answer"]:checked'
      )?.value;

      if (!answer) {
        message.show("出欠を選んでください。");
        return;
      }

      submit.disabled = true;
      submit.textContent = "送信中...";
      message.show("");

      try {
        await saveResponse(form, answer, commentInput?.value.trim() || "");
        sheet.close();
        await loadAttendanceForms();
      } catch (error) {
        console.error("出欠の回答に失敗しました:", error);
        message.show("回答できませんでした。締切を過ぎていないか確認して、もう一度お試しください。");
        submit.disabled = false;
        submit.textContent = response ? "回答を変更する" : "回答する";
      }
    });
  } else if (response) {
    message.show(`あなたの回答：${ANSWER_LABELS[response.answer] || "回答済み"}`, "info");
  }

  sheet.body.append(info, formElement);
  sheet.open();
}

async function saveResponse(form, answer, comment) {
  const user = auth.currentUser;
  if (!user) throw new Error("ログインしていません");

  // 運営が一覧で見分けられるよう、名前と学校を一緒に残す
  const profileSnapshot = await getDoc(doc(db, "users", user.uid));
  const profile = profileSnapshot.exists() ? profileSnapshot.data() : {};

  const responseRef = doc(
    db,
    "attendanceForms",
    form.id,
    "responses",
    user.uid
  );

  const existing = await getDoc(responseRef);

  await setDoc(responseRef, {
    uid: user.uid,
    answer,
    comment: comment.slice(0, 500),
    name: String(profile.name || "").slice(0, 100),
    school: String(profile.school || "").slice(0, 100),
    createdAt: existing.exists()
      ? existing.data().createdAt
      : serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export function resetAttendance() {
  loadRequest++;
  forms = [];
  myResponses.clear();
  eventTitles.clear();
  if (section) section.hidden = true;
  list?.replaceChildren();
  answerSheet?.close();
}
