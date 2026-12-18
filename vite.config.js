import { defineConfig } from "vite";

// Firebase の部品を、アプリ本体とは別のファイルに分ける。
// アプリを直してもこのファイルは変わらないので、
// 会員のスマホに保存済みのものがそのまま使われ、更新後の読み込みが軽くなる。
export default defineConfig({
  build: {
    // Firebase（認証・データベース・保存）は合わせて約500KBあるため、警告の目安を上げる
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "firebase-auth",
              test: /node_modules[\\/]@firebase[\\/]auth/
            },
            {
              name: "firebase-firestore",
              test: /node_modules[\\/]@firebase[\\/]firestore/
            },
            {
              name: "firebase-core",
              test: /node_modules[\\/](@firebase|firebase)[\\/]/
            }
          ]
        }
      }
    }
  }
});
