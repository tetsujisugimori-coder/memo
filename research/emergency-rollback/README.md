# 緊急巻き戻り対策：独立試作（製品未接続）

対象: Memo-Nexus #476、Storage Reliability Lab 第3次 AN–AP。**現用コードには接続されておらず、今起きる巻き戻りを防止しない。実原稿を使用しない。** これは Node.js の合成試作で、ブラウザー、Windows、iPhone、実台帳は未試験。

現行 main `4237b93735acb62e7e95934348119612c5188bce` の `app.js` は複数の IndexedDB transaction から書き込み、pagehide / visibilitychange でも保存を開始する。原稿ミラーは単一 localStorage キー。新しいコードだけの epoch 検査では、既存旧版が直接同じ DB に書くことを阻止できない。新領域の分離、旧領域を読み取り専用にした移行、権限境界などの検討と実旧版での試験が必要。移行は未承認・未実施。

`evaluate` は検証済みという仮定付き観測が一致するときだけ CAS の候補とし、他を停止する。`authenticated` と `fresh` は試験用の外部前提であり、署名・鮮度・実台帳を検証しない。実装済みの真の独立台帳はない。`compareAndCommit` はアダプターへの委譲にすぎず、観測と確定の間の競合を防ぐ実装もない。全記録の同時巻き戻りは検出できない。

`rescue.cjs` は storage 互換オブジェクトに UUID ごとに追加し、例外や読戻し不一致を失敗として返す。実際の localStorage / 複数タブ / クォータ / 再起動 / 比較画面 / 安全なエクスポート先は未検証。同一 origin は別物理媒体でも独立バックアップでもない。タブを閉じる前に退避済みだと仮定しない。

試験: `node --test research/emergency-rollback/*.test.cjs`。製品受入、データ移行、Draft 解除、マージ、公開は HOLD。
