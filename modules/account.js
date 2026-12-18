// ========================================
// アカウントまわり
// ・会員番号（ARCH-0001 のような連番）の発行
// ・ホームの「運営メンバー数」
// ・パスワードの再設定
// ・退会（アカウントと自分のデータの削除）
// ・通知設定の初期値
// ========================================

import { auth, db, storage } from "../firebase.js";

import {
  EmailAuthProvider,
  deleteUser,
  reauthenticateWithCredential,
  sendPasswordResetEmail
} from "firebase/auth";

import {
  collection,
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

import { deleteObject, listAll, ref } from "firebase/storage";

import { createSheet, el, field, messageArea } from "./shared.js";

// ----------------------------------------
// 会員番号
// ----------------------------------------

export function formatMemberNumber(number) {
  return Number.isInteger(number) && number > 0
    ? `ARCH-${String(number).padStart(4, "0")}`
    : "発行準備中";
}

// まだ番号がない会員に、次の番号を1つだけ発行する
export async function ensureMemberNumber(user) {
  const userRef = doc(db, "users", user.uid);
  const counterRef = doc(db, "counters", "members");

  return runTransaction(db, async (transaction) => {
    const userSnapshot = await transaction.get(userRef);
    if (!userSnapshot.exists()) return null;

    const current = userSnapshot.data().memberNumber;
    if (Number.isInteger(current)) return current;

    const counterSnapshot = await transaction.get(counterRef);
    const next = (counterSnapshot.exists() ? Number(counterSnapshot.data().count) || 0 : 0) + 1;

    transaction.set(counterRef, { count: next, updatedAt: serverTimestamp() });
    transaction.update(userRef, { memberNumber: next });

    return next;
  });
}

// ----------------------------------------
// 運営メンバー数（stats/community.staffCount）
// set-admin.cjs で運営を追加・解除すると更新される
// ----------------------------------------

export async function loadStaffCount() {
  const target = document.getElementById("home-staff-count");
  if (!target) return;

  try {
    const snapshot = await getDoc(doc(db, "stats", "community"));
    const count = snapshot.exists() ? Number(snapshot.data().staffCount) : NaN;
    target.textContent = Number.isInteger(count) ? String(count) : "—";
  } catch (error) {
    console.warn("運営メンバー数を読み込めませんでした:", error);
    target.textContent = "—";
  }
}

// ----------------------------------------
// 通知設定の初期値
// 以前は「提供開始後に適用」として全てオフで保存していたので、
// 一度だけオンにそろえる（あとから各自でオフにできる）
// ----------------------------------------

const NOTIFICATION_SETTINGS_VERSION = 1;

export async function ensureNotificationDefaults(user, profile) {
  if (profile.notificationSettingsVersion === NOTIFICATION_SETTINGS_VERSION) {
    return profile;
  }

  const defaults = {
    noticeNotifications: true,
    eventNotifications: true,
    memberNotifications: true,
    notificationSettingsVersion: NOTIFICATION_SETTINGS_VERSION
  };

  await setDoc(
    doc(db, "users", user.uid),
    { ...defaults, updatedAt: serverTimestamp() },
    { merge: true }
  );

  return { ...profile, ...defaults };
}

// ----------------------------------------
// パスワードの再設定（ログイン画面）
// ----------------------------------------

function setupPasswordReset() {
  const button = document.getElementById("password-reset-button");
  const emailInput = document.getElementById("auth-email");
  const message = document.getElementById("auth-message");

  button?.addEventListener("click", async () => {
    const email = emailInput?.value.trim() || "";

    const show = (text, success = false) => {
      if (!message) return;
      message.textContent = text;
      message.classList.toggle("success-message", success);
    };

    if (!email || !emailInput.checkValidity()) {
      show("メールアドレス欄に登録したメールアドレスを入力してから、もう一度押してください。");
      emailInput?.focus();
      return;
    }

    button.disabled = true;

    try {
      await sendPasswordResetEmail(auth, email);
      show(
        "パスワード再設定のメールを送りました。届かないときは迷惑メールフォルダも確認してください。",
        true
      );
    } catch (error) {
      console.error("パスワード再設定メールの送信に失敗しました:", error);
      show(
        error.code === "auth/invalid-email"
          ? "メールアドレスの形式が正しくありません。"
          : error.code === "auth/too-many-requests"
            ? "送信回数が多すぎます。少し時間を空けてください。"
            : "メールを送れませんでした。メールアドレスを確認して、もう一度お試しください。"
      );
    } finally {
      button.disabled = false;
    }
  });
}

// ----------------------------------------
// 退会
// ----------------------------------------

let deleteSheet = null;

function buildDeleteSheet() {
  const sheet = createSheet({
    id: "account-delete-sheet",
    label: "ACCOUNT",
    title: "退会する"
  });

  const form = el("form", { className: "profile-edit-form" });

  const passwordInput = el("input", {
    type: "password",
    attrs: { autocomplete: "current-password", required: true, minlength: 6 }
  });

  const confirmInput = el("input", { type: "checkbox", attrs: { required: true } });

  const message = messageArea();

  const submit = el("button", {
    type: "submit",
    className: "main-button danger-button",
    text: "アカウントを削除して退会する"
  });

  form.append(
    el("div", { className: "attendance-info" }, [
      el("p", { text: "退会すると、次のデータが削除され、元に戻せません。" }),
      el("ul", { className: "attendance-name-list" }, [
        el("li", { text: "プロフィールとプロフィール画像" }),
        el("li", { text: "投稿した作品と画像" }),
        el("li", { text: "つながり、出欠の回答、活動の記録" }),
        el("li", { text: "ログイン用のアカウント" })
      ]),
      el("p", {
        text: "イベントの申込記録は、運営の名簿管理のために残ります（名前などのプロフィールは消えます）。"
      })
    ]),
    field("確認のため、パスワードを入力してください", passwordInput),
    el("label", { className: "admin-publish-check" }, [
      confirmInput,
      " 上の内容を確認し、退会します"
    ]),
    message,
    submit
  );

  sheet.body.append(form);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const user = auth.currentUser;
    if (!user?.email) return;

    if (!confirmInput.checked) {
      message.show("確認のチェックを入れてください。");
      return;
    }

    submit.disabled = true;
    submit.textContent = "削除しています...";
    message.show("");

    try {
      // 本人確認（削除には直近のログインが必要）
      await reauthenticateWithCredential(
        user,
        EmailAuthProvider.credential(user.email, passwordInput.value)
      );

      await deleteMyData(user);
      await deleteUser(user);

      sheet.close();
      window.alert("退会が完了しました。ご利用ありがとうございました。");
    } catch (error) {
      console.error("退会処理に失敗しました:", error);

      message.textContent =
        error.code === "auth/invalid-credential" || error.code === "auth/wrong-password"
          ? "パスワードが違います。"
          : error.code === "auth/too-many-requests"
            ? "試行回数が多すぎます。少し時間を空けてください。"
            : "退会処理を完了できませんでした。通信状態を確認して、もう一度お試しください。";

      submit.disabled = false;
      submit.textContent = "アカウントを削除して退会する";
    }
  });

  sheet.onClose = () => {
    form.reset();
    message.show("");
  };

  return sheet;
}

async function deleteStorageFolder(path) {
  try {
    const result = await listAll(ref(storage, path));
    await Promise.all(result.items.map((item) => deleteObject(item)));
  } catch (error) {
    console.warn(`${path} の画像を削除できませんでした:`, error);
  }
}

async function deleteDocs(snapshot) {
  await Promise.all(snapshot.docs.map((item) => deleteDoc(item.ref)));
}

async function deleteMyData(user) {
  const uid = user.uid;

  // 作品（データと画像）
  const portfolios = await getDocs(
    query(collection(db, "portfolios"), where("userId", "==", uid))
  );
  await deleteDocs(portfolios);
  await deleteStorageFolder(`portfolios/${uid}`);
  await deleteStorageFolder(`profile-images/${uid}`);

  // 出欠の回答
  const forms = await getDocs(
    query(collection(db, "attendanceForms"), where("status", "in", ["open", "closed"]))
  );
  await Promise.all(
    forms.docs.map((form) =>
      deleteDoc(doc(db, "attendanceForms", form.id, "responses", uid)).catch(() => {})
    )
  );

  // つながり・活動の記録
  await deleteDocs(await getDocs(collection(db, "users", uid, "connections")));
  await deleteDocs(await getDocs(collection(db, "users", uid, "activities")));

  // 公開プロフィールと本人用プロフィール
  await deleteDoc(doc(db, "publicProfiles", uid));
  await deleteDoc(doc(db, "users", uid));
}

export function openDeleteAccount() {
  if (!deleteSheet) deleteSheet = buildDeleteSheet();
  deleteSheet.open();
}

export function setupAccount() {
  setupPasswordReset();
  document
    .getElementById("account-delete-button")
    ?.addEventListener("click", openDeleteAccount);
}
