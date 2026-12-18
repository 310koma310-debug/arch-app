# ARCH BSS COMMUNITY 会員アプリ

美容学生コミュニティ ARCH の会員アプリです（Vite + Firebase）。

## できること

- ログイン・新規登録・パスワード再設定・退会
- ARCH PASS（デジタル会員証。会員番号は ARCH-0001 からの連番）
- イベントの一覧・申込、MY EVENTS、MY ARCH（活動の記録）
- **出欠フォーム**：運営が作成 → 会員がホームから「出席・欠席・未定」で回答 → 運営が集計・CSV 出力
- お知らせ、メンバー検索、つながり、作品の投稿（写真は自動で縮小）
- 通知ベル（新しいお知らせ・イベント・申込結果・回答待ちの出欠・新メンバー）
- ホーム画面に追加（PWA）

### 運営（admin 権限）だけが使える画面

マイページ下の「アカウント」に表示されます。

| メニュー | 内容 |
|---|---|
| 運営：イベント管理 | イベントの作成・編集。「申込者」から確定・見送り・出席の記録、CSV 出力 |
| 運営：出欠フォーム | 出欠確認の作成・締切・再開・削除、集計（未回答者も表示）、CSV 出力 |
| 運営：お知らせ管理 | お知らせの作成・公開・編集・削除 |

## 手元で動かす

```powershell
npm install
npm run dev
```

本番の Firebase につながります。本番のデータに触れずに試すときは、エミュレータを使います（Java 11 以上が必要）。

```powershell
npm run emulators
```

別のターミナルで:

```powershell
npm run seed:emulator
```

```powershell
npm run dev:emulator
```

試し用アカウントは `tests/seed-emulator.mjs` の先頭に書いてあります（エミュレータの中だけに存在）。

Firestore ルールのテスト（エミュレータ起動中に）:

```powershell
npm run test:rules
```

## 運営権限を付ける・外す

Firebase コンソール →「プロジェクトの設定」→「サービスアカウント」→「新しい秘密鍵を生成」で鍵を作り、このフォルダに `serviceAccountKey.json` という名前で置きます（`.gitignore` 済み。共有・コミットしないこと）。

```powershell
npm run set-admin -- 運営にする人のメールアドレス
```

外すときは最後に `--remove` を付けます。ホームの「運営メンバー」の人数もこのとき更新されます。本人がログインし直すと反映されます。

## 公開（デプロイ）

- `main` ブランチに push すると、GitHub Actions がアプリを組み立てて Firebase Hosting に公開します。
- **Firestore / Storage のルールとインデックスは自動では公開されません。** 変更したときは次を実行します。

```powershell
firebase deploy --only firestore,storage
```

## 通知について

通知はアプリ内のベルに表示します。スマホへのプッシュ通知やメール通知を送るには、Firebase の Blaze プラン（従量課金）で Cloud Functions を使う必要があります。
