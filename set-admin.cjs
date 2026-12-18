// ========================================
// 運営（管理者）権限を付ける・外すためのスクリプト
//
// 使い方（arch-app フォルダで実行）:
//   npm run set-admin -- メールアドレスまたはUID          … 運営にする
//   npm run set-admin -- メールアドレスまたはUID --remove … 運営から外す
//   npm run set-admin -- --count                           … 運営メンバー数だけ数え直す
//
// 本番で使うときは、Firebase コンソールで作った
// サービスアカウントの鍵を serviceAccountKey.json としてこのフォルダに置く。
// （.gitignore 済み。絶対にコミット・共有しないこと）
//
// 手元のエミュレータで試すときは --emulator を付ける（鍵は不要）。
// ========================================

const path = require("node:path");
const fs = require("node:fs");

const args = process.argv.slice(2);
const useEmulator = args.includes("--emulator");
const remove = args.includes("--remove");
const countOnly = args.includes("--count");
const target = args.find((arg) => !arg.startsWith("--"));

if (useEmulator) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||= "127.0.0.1:9099";
  process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8080";
}

const { initializeApp, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

if (useEmulator) {
  initializeApp({ projectId: "demo-arch-community" });
} else {
  const keyPath = path.join(__dirname, "serviceAccountKey.json");

  if (!fs.existsSync(keyPath)) {
    console.error(
      "serviceAccountKey.json が見つかりません。\n" +
        "Firebase コンソール → プロジェクトの設定 → サービスアカウント →「新しい秘密鍵を生成」で作り、\n" +
        "このフォルダに serviceAccountKey.json という名前で置いてください。"
    );
    process.exit(1);
  }

  initializeApp({ credential: cert(require(keyPath)) });
}

const auth = getAuth();
const db = getFirestore();

async function findUser(value) {
  return value.includes("@") ? auth.getUserByEmail(value) : auth.getUser(value);
}

// 運営権限を持つ人数を数え、ホームの「運営メンバー」に反映する
async function updateStaffCount() {
  let staffCount = 0;
  let pageToken;

  do {
    const result = await auth.listUsers(1000, pageToken);
    staffCount += result.users.filter((user) => user.customClaims?.admin === true).length;
    pageToken = result.pageToken;
  } while (pageToken);

  await db.doc("stats/community").set(
    { staffCount, updatedAt: FieldValue.serverTimestamp() },
    { merge: true }
  );

  return staffCount;
}

async function main() {
  if (!countOnly) {
    if (!target) {
      console.error("運営にする人のメールアドレスか UID を指定してください。\n例: npm run set-admin -- arch@example.com");
      process.exit(1);
    }

    const user = await findUser(target);
    const claims = { ...(user.customClaims || {}) };

    if (remove) delete claims.admin;
    else claims.admin = true;

    await auth.setCustomUserClaims(user.uid, claims);

    // 本人用プロフィールの役割も合わせる（本人は変更できない項目）
    const profileRef = db.doc(`users/${user.uid}`);
    if ((await profileRef.get()).exists) {
      await profileRef.update({ role: remove ? "member" : "admin" });
    }

    console.log(
      `${user.email || user.uid} を${remove ? "運営から外しました" : "運営にしました"}。` +
        "\n本人が一度ログアウトしてログインし直すと反映されます。"
    );
  }

  const staffCount = await updateStaffCount();
  console.log(`運営メンバー数: ${staffCount}人`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error.code === "auth/user-not-found" ? "そのユーザーが見つかりません。" : error);
    process.exit(1);
  });
