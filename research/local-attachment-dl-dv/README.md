# DL–DV 隔離試作: ローカル保存の受入境界

基準 `cf8f6689f67b0aeb40c15f5d3dfadfe86e11cb70` / tree `430a3a3eeb5201bfc59d8f942a3dea5fd10a7358`。製品への採用、既存DBの作成・変更・移行、本番公開ではない。合成専用のDB名・loopback・一時プロファイルで実行する。

## 独立した合格条件（提案。既存の統合条件は変えない）

1. 同期未設定または失敗・ネットワークなしでも、ローカル編集／確定／削除／コレクション移動ができ、再起動・別読取りでDB実状態を確認できる。要求成功と確定は別。IDと内容の期待値は保存処理と別に固定する。
2. 添付の追加・表示・ダウンロード・削除、メタデータ、全バイトを確認。旧→新読取、新→旧読取、既存交換形式による往復を別判定。失敗時は直前の本文と添付の組が残る。不明形式は誤表示・黙った上書きなし。
3. 最低限の既存JSON・ZIP、緊急復元、破損拒否、添付・コレクション・削除履歴の一体性を確認。ディスク不足、権限喪失、強制終了は実測と合成対照を分離。
4. IndexedDBはオリジン／ブラウザプロファイル内。サイトデータ消去やOS／ブラウザの領域制約に備え、ユーザー管理のJSON・ZIP・フォルダーと区別する。File System Access APIや権限のない端末でフォルダー成功と表示しない。
5. WindowsとiPhoneの実機、正式CI、固定版の独立審査・現行保全条件を照合。高度な同期の完了は独立ローカル必須条件ではないが、旧同期で巻戻らないことは本製品の既存安全条件。

## 何を試したか

`attachment-store.mjs` は ArrayBuffer の正確な範囲だけ保存し、必要時に表示用 Blob を組み立てる。元形式は非破壊読取り。別接続で確定チェック、同一キーの重複制約で本文更新も中止、ブラウザプロセス再起動後に同一データを確認。試作は新規合成添付のみ、既存メモDB・既存UIに接続しない。表示用Blobのtypeと保存メタデータは別比較。製品のkind、寸法、既存JSON/ZIP、隔離バックアップとフォルダー、旧クライアントの逆互換はこの試作で立証しない。

```sh
node --test research/local-attachment-dl-dv/attachment-store.test.mjs
DL_ENGINE=chromium node research/local-attachment-dl-dv/browser-check.mjs
DL_ENGINE=webkit node research/local-attachment-dl-dv/browser-check.mjs
```

Playwrightはリポジトリのlockfileに従う。ブラウザ試験はローカル専用で所要時間制限あり。既存利用中プロファイルとフォルダーを使わない。
