// ========================================
// Firestore ルールの確認テスト（手元のエミュレータで実行）
//
//   1. npm run emulators          （別のターミナルで起動したままにする）
//   2. npm run test:rules
//
// 本番のデータには触れない（demo- プロジェクトのエミュレータだけを使う）
// ========================================

import { test, before } from "node:test";
import assert from "node:assert/strict";

import { initializeApp as initAdmin } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { getFirestore as getAdminDb, Timestamp as AdminTimestamp } from "firebase-admin/firestore";

import { initializeApp, deleteApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from "firebase/auth";
import {
  collection,
  collectionGroup,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  addDoc,
  where,
  deleteDoc
} from "firebase/firestore";

const PROJECT_ID = "demo-arch-community";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";

initAdmin({ projectId: PROJECT_ID });
const adminAuth = getAdminAuth();
const adminDb = getAdminDb();

const PASSWORD = "test-password-123";
const run = Date.now().toString(36);
const users = {};

async function clientFor(name) {
  const app = initializeApp(
    { apiKey: "demo-api-key", projectId: PROJECT_ID, authDomain: "localhost" },
    `${name}-${run}`
  );
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  await signInWithEmailAndPassword(auth, users[name].email, PASSWORD);
  return { app, auth, db, uid: users[name].uid };
}

async function denied(promise) {
  await assert.rejects(promise, (error) => {
    assert.match(String(error.code || error.message), /permission-denied|PERMISSION_DENIED/);
    return true;
  });
}

let admin;
let alice;
let bob;
let formOpen;
let formNoMaybe;
let formPast;
let eventId;

before(async () => {
  for (const name of ["admin", "alice", "bob"]) {
    const user = await adminAuth.createUser({ email: `${name}-${run}@example.com`, password: PASSWORD });
    users[name] = { uid: user.uid, email: user.email };
    await adminDb.doc(`users/${user.uid}`).set({
      uid: user.uid,
      name: name.toUpperCase(),
      school: "テスト美容専門学校",
      grade: "1年",
      role: "member"
    });
  }
  await adminAuth.setCustomUserClaims(users.admin.uid, { admin: true });

  admin = await clientFor("admin");
  alice = await clientFor("alice");
  bob = await clientFor("bob");

  const future = AdminTimestamp.fromDate(new Date(Date.now() + 7 * 86400000));
  const past = AdminTimestamp.fromDate(new Date(Date.now() - 86400000));

  const base = {
    description: "",
    eventId: "",
    questionLabel: "連絡事項（任意）",
    createdBy: users.admin.uid,
    createdAt: AdminTimestamp.now(),
    updatedAt: AdminTimestamp.now()
  };

  formOpen = (await adminDb.collection("attendanceForms").add({ ...base, title: "受付中", deadline: future, allowMaybe: true, status: "open" })).id;
  formNoMaybe = (await adminDb.collection("attendanceForms").add({ ...base, title: "未定なし", deadline: future, allowMaybe: false, status: "open" })).id;
  formPast = (await adminDb.collection("attendanceForms").add({ ...base, title: "締切済み", deadline: past, allowMaybe: true, status: "open" })).id;
  await adminDb.collection("attendanceForms").add({ ...base, title: "下書き", deadline: future, allowMaybe: true, status: "draft" });

  eventId = (await adminDb.collection("events").add({
    title: "テストイベント",
    description: "説明",
    location: "東京",
    capacity: 10,
    imageUrl: "",
    externalRegistrationUrl: "",
    startAt: future,
    endAt: AdminTimestamp.fromDate(new Date(Date.now() + 8 * 86400000)),
    registrationStatus: "open",
    isPublished: true,
    applicationCount: 0,
    createdBy: users.admin.uid,
    createdAt: AdminTimestamp.now(),
    updatedAt: AdminTimestamp.now()
  })).id;
});

function response(uid, answer, extra = {}) {
  return {
    uid,
    answer,
    comment: "",
    name: "ALICE",
    school: "テスト美容専門学校",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...extra
  };
}

// ---------- 出欠フォーム ----------

test("会員は受付中のフォームを読めるが、下書きは読めない", async () => {
  const visible = await getDocs(query(collection(alice.db, "attendanceForms"), where("status", "in", ["open", "closed"])));
  assert.ok(visible.docs.some((item) => item.id === formOpen));
  await denied(getDocs(collection(alice.db, "attendanceForms")));
});

test("会員は自分の回答を作成・変更できる", async () => {
  const ref = doc(alice.db, "attendanceForms", formOpen, "responses", alice.uid);
  await setDoc(ref, response(alice.uid, "attend"));
  const saved = await getDoc(ref);
  await setDoc(ref, response(alice.uid, "maybe", { createdAt: saved.data().createdAt }));
  assert.equal((await getDoc(ref)).data().answer, "maybe");
});

test("他人になりすました回答はできない", async () => {
  await denied(setDoc(doc(bob.db, "attendanceForms", formOpen, "responses", alice.uid), response(alice.uid, "absent")));
});

test("他人の回答は読めない", async () => {
  await denied(getDoc(doc(bob.db, "attendanceForms", formOpen, "responses", alice.uid)));
});

test("「未定」を許可していないフォームに未定で回答できない", async () => {
  await denied(setDoc(doc(alice.db, "attendanceForms", formNoMaybe, "responses", alice.uid), response(alice.uid, "maybe")));
  await setDoc(doc(alice.db, "attendanceForms", formNoMaybe, "responses", alice.uid), response(alice.uid, "absent"));
});

test("締切を過ぎたフォームには回答できない", async () => {
  await denied(setDoc(doc(alice.db, "attendanceForms", formPast, "responses", alice.uid), response(alice.uid, "attend")));
});

test("会員は出欠フォームを作れない／運営は作れる", async () => {
  const record = {
    title: "新しいフォーム",
    description: "",
    eventId: "",
    deadline: new Date(Date.now() + 86400000),
    allowMaybe: true,
    questionLabel: "",
    status: "open",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  await denied(addDoc(collection(alice.db, "attendanceForms"), { ...record, createdBy: alice.uid }));
  await addDoc(collection(admin.db, "attendanceForms"), { ...record, createdBy: admin.uid });
});

test("運営は全員の回答を読める", async () => {
  const snapshot = await getDocs(collection(admin.db, "attendanceForms", formOpen, "responses"));
  assert.ok(snapshot.size >= 1);
});

// ---------- 会員番号 ----------

async function issue(client) {
  return runTransaction(client.db, async (transaction) => {
    const userRef = doc(client.db, "users", client.uid);
    const counterRef = doc(client.db, "counters", "members");
    const userSnapshot = await transaction.get(userRef);
    if (Number.isInteger(userSnapshot.data().memberNumber)) return userSnapshot.data().memberNumber;
    const counter = await transaction.get(counterRef);
    const next = (counter.exists() ? counter.data().count : 0) + 1;
    transaction.set(counterRef, { count: next, updatedAt: serverTimestamp() });
    transaction.update(userRef, { memberNumber: next });
    return next;
  });
}

test("会員番号は連番で1回だけ発行される", async () => {
  const first = await issue(alice);
  const second = await issue(bob);
  assert.equal(second, first + 1);
  assert.equal(await issue(alice), first);
});

test("会員番号を自分で書き換えられない", async () => {
  await denied(setDoc(doc(alice.db, "users", alice.uid), { memberNumber: 999 }, { merge: true }));
});

test("カウンターだけを勝手に進められない", async () => {
  const counter = await getDoc(doc(alice.db, "counters", "members"));
  await denied(setDoc(doc(alice.db, "counters", "members"), { count: counter.data().count + 1, updatedAt: serverTimestamp() }));
});

// ---------- つながり ----------

test("自分のつながりは作成・削除できる", async () => {
  const ref = doc(alice.db, "users", alice.uid, "connections", bob.uid);
  await setDoc(ref, { targetUserId: bob.uid, createdAt: serverTimestamp() });
  assert.ok((await getDoc(ref)).exists());
  await deleteDoc(ref);
});

test("他人のつながりは作れない・自分自身とはつながれない", async () => {
  await denied(setDoc(doc(bob.db, "users", alice.uid, "connections", bob.uid), { targetUserId: bob.uid, createdAt: serverTimestamp() }));
  await denied(setDoc(doc(alice.db, "users", alice.uid, "connections", alice.uid), { targetUserId: alice.uid, createdAt: serverTimestamp() }));
});

// ---------- 申込者一覧（コレクショングループ） ----------

test("運営は申込者一覧を読める／会員は読めない", async () => {
  await adminDb.doc(`users/${users.alice.uid}/eventApplications/${eventId}`).set({
    eventId,
    status: "pending",
    eventTitle: "テストイベント",
    createdAt: AdminTimestamp.now()
  });
  const list = await getDocs(query(collectionGroup(admin.db, "eventApplications"), where("eventId", "==", eventId)));
  assert.equal(list.size, 1);
  await denied(getDocs(query(collectionGroup(alice.db, "eventApplications"), where("eventId", "==", eventId))));
});

// ---------- お知らせ ----------

test("お知らせは運営だけが作れ、項目が検証される", async () => {
  const notice = {
    title: "テスト",
    category: "運営",
    body: "本文",
    isPublished: true,
    publishedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  await denied(addDoc(collection(alice.db, "notices"), { ...notice, createdBy: alice.uid }));
  await denied(addDoc(collection(admin.db, "notices"), { ...notice, createdBy: admin.uid, extra: "x" }));
  await addDoc(collection(admin.db, "notices"), { ...notice, createdBy: admin.uid });
});

// ---------- 運営メンバー数 ----------

test("集計は会員が読めて、書けるのは運営だけ", async () => {
  await setDoc(doc(admin.db, "stats", "community"), { staffCount: 1 });
  assert.equal((await getDoc(doc(alice.db, "stats", "community"))).data().staffCount, 1);
  await denied(setDoc(doc(alice.db, "stats", "community"), { staffCount: 100 }));
});

test("後片付け", async () => {
  await Promise.all([admin, alice, bob].map((client) => deleteApp(client.app)));
});
