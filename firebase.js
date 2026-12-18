import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";
import { connectStorageEmulator, getStorage } from "firebase/storage";

// `npm run dev:emulator` で起動したときだけ、手元のエミュレータにつなぐ。
// 本番のデータには一切触れないよう、プロジェクトIDも demo- から始まる別物にする。
const useEmulators =
  import.meta.env.VITE_USE_EMULATORS === "true";

const firebaseConfig = useEmulators
  ? {
      apiKey: "demo-api-key",
      authDomain: "demo-arch-community.firebaseapp.com",
      projectId: "demo-arch-community",
      storageBucket: "demo-arch-community.appspot.com",
      appId: "demo-app-id"
    }
  : {
      apiKey: "AIzaSyA28JUJlqBkOUWhBkgWewdBbYtl5XBMoLw",
      authDomain: "arch-community-6c4ce.firebaseapp.com",
      projectId: "arch-community-6c4ce",
      storageBucket: "arch-community-6c4ce.firebasestorage.app",
      messagingSenderId: "599172888374",
      appId: "1:599172888374:web:da55da7673c8b66eb6e597",
      measurementId: "G-X10XFDMFNS"
    };

const app = initializeApp(firebaseConfig);

const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

if (useEmulators) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", {
    disableWarnings: true
  });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
}

export {
  app,
  auth,
  db,
  storage,
  useEmulators
};
