// ========================================
// エミュレータに試し用のデータを入れる（本番には触れない）
//
//   1. npm run emulators
//   2. npm run seed:emulator
//   3. npm run dev:emulator → 下のアカウントでログイン
//
// 試し用アカウント（エミュレータの中だけに存在する）
//   運営: admin@arch.test / arch-test-pass
//   会員: member@arch.test / arch-test-pass
// ========================================

import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";

initializeApp({ projectId: "demo-arch-community" });

const auth = getAuth();
const db = getFirestore();

const PASSWORD = "arch-test-pass";

const accounts = [
  { email: "admin@arch.test", name: "鈴木 葵", school: "山野美容専門学校", grade: "2年", admin: true },
  { email: "member@arch.test", name: "佐藤 美咲", school: "東京美容専門学校", grade: "2年", admin: false },
  { email: "member2@arch.test", name: "田中 蓮", school: "国際文化理容美容専門学校", grade: "1年", admin: false }
];

async function upsertUser(account) {
  let user;
  try {
    user = await auth.getUserByEmail(account.email);
  } catch {
    user = await auth.createUser({ email: account.email, password: PASSWORD, displayName: account.name });
  }

  await auth.setCustomUserClaims(user.uid, account.admin ? { admin: true } : {});

  await db.doc(`users/${user.uid}`).set(
    {
      uid: user.uid,
      email: account.email,
      name: account.name,
      school: account.school,
      grade: account.grade,
      bio: "",
      tags: [],
      role: account.admin ? "admin" : "member",
      isProfilePublic: true,
      isInstagramPublic: false,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    },
    { merge: true }
  );

  return user.uid;
}

const uids = [];
for (const account of accounts) uids.push(await upsertUser(account));

const day = 86400000;
const start = new Date(Date.now() + 10 * day);
start.setHours(13, 0, 0, 0);

await db.doc("events/seed-photo-session").set({
  title: "作品撮り交流会",
  description: "美容学生同士でチームを組み、作品撮りを行う交流イベントです。",
  location: "東京都渋谷区神宮前",
  capacity: 20,
  imageUrl: "",
  externalRegistrationUrl: "",
  startAt: Timestamp.fromDate(start),
  endAt: Timestamp.fromDate(new Date(start.getTime() + 4 * 3600000)),
  registrationStatus: "open",
  isPublished: true,
  applicationCount: 1,
  createdBy: uids[0],
  createdAt: Timestamp.now(),
  updatedAt: Timestamp.now()
});

// 会員2が申し込み済み
await db.doc(`users/${uids[2]}/eventApplications/seed-photo-session`).set({
  eventId: "seed-photo-session",
  status: "pending",
  eventTitle: "作品撮り交流会",
  createdAt: Timestamp.now()
});

await db.doc("notices/seed-welcome").set({
  title: "ARCHアプリへようこそ",
  category: "運営",
  body: "イベントへの申込や出欠の回答ができるようになりました。",
  isPublished: true,
  publishedAt: Timestamp.now(),
  createdBy: uids[0],
  createdAt: Timestamp.now(),
  updatedAt: Timestamp.now()
});

await db.doc("stats/community").set({ staffCount: 1, updatedAt: Timestamp.now() });

console.log("エミュレータに試し用データを入れました。");
console.log("運営: admin@arch.test / 会員: member@arch.test（パスワードはこのファイルの PASSWORD）");
process.exit(0);
