const { initializeApp, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const serviceAccount = require("./serviceAccountKey.json");

initializeApp({
  credential: cert(serviceAccount)
});

const uid = "MFSe59XCyud3LCdWyV5YN2sPheg1";

async function main() {
  await getAuth().setCustomUserClaims(uid, {
    admin: true
  });

  const user = await getAuth().getUser(uid);

  console.log("Custom Claims:", user.customClaims);
  console.log("admin権限を設定しました。");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });