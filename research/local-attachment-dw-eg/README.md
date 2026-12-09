# ローカル添付の製品経路確認版 (DW〜EG)

隔離試験専用。main・本番・既存データを変更しない。固定基点は統合候補 cf8f6689 / 430a3a3e。新形式は正確に `http://127.0.0.1:18737` だけで有効。その場合もDBを `memo-nexus-local-preview-dw-v1` へ分離する。旧版は `memo-nexus` を開く。オリジン・専用プロファイル・新規の空の試験フォルダーをセットとする。既存保存フォルダーを書込み先として選ばない。試験版のブラウザー内保存先とWindows上の選択フォルダーは別物。ポートは認証機構ではなく、LANへ公開しない。同じプロファイルで旧版を上書きする方式は不採用。

受入条件: 添付メタデータと全バイト、所有メモとコレクション、不正添付/故障時の更新前状態、トランザクション終端、新規接続と再起動後の読戻し。Blob移行なし。新形式は既知の添付DB書込み入口で事前にバイト化し、表示/既存の非常時JSON、ZIP、外部フォルダーの交換口はBlobへ戻す。添付以外のBlobや同期パケットは置換しない。外部形式の既存削除照合条件は維持し、別プロファイルの通常復元拒否を回避しない。未確認の経路・ブラウザーでの動作を製品版受入と扱わない。

## 試験
- `node --test attachment-storage-preview.test.cjs emergency-json-restore.test.cjs startup-resilience.test.cjs attachment-utils.test.js note-tombstone.test.js backup-integrity.test.cjs local-save.test.js`
- `python research/local-attachment-dw-eg/products.py chromium /path/to/chromium`（別途Playwright for Python）
- 同じハーネスを WebKit で実施。使い捨てプロファイルと固定ローカルサーバーのみ。観測は既存UI・外部形式のエクスポート処理・DBの読み戻しを区別する。

## 停止・救済
試験中止時は試験タブ、試験プロファイル、ループバックサーバーを閉じる。元のDB/旧版/通常フォルダーは不変。既存データを移行しない。一括変換しない。交換用バックアップからの救済は、既存の検証付き手順に従い別プロファイルへ取り込み、復元後に本文・ID・添付を照合する。故障対照は実ディスク満杯や物理電源断を証明しない。
