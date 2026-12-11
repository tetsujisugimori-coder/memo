# 固定版の書込み入口：部分静的棚卸し（BR PARTIAL）

対象は `90d6cec5ed9426a57b8b01696cdc7321015f0b0a` の app.js。行番号は同固定版。`db.transaction(..., "readwrite")` と終了時イベントの文字列検索を起点とした限定結果であり、別モジュール、別記法、旧キャッシュや実行時経路を含む全件台帳ではない。到達可能性と競合条件は未観測で UNKNOWN。各行は旧版にも存在する同一基点上のコードだが、実行可能性は未試験。以下に共通の旧版書込み遮断機構は確認していない。

| 入口 | 行 | 対象 | 世代・競合の観察 |
| --- | ---: | --- | --- |
| putNote | 2641, 2662 | notes / tombstones 等 | 通常は noteConflictStore に基準を渡す。別の受信経路もあり、全書込みの防護ではない |
| reconcileMemoLinkRenameStoredNote | 2703 | notes / tombstones | 個別処理、全体的な旧版拒否は未確認 |
| putCodexThreadSnapshot | 2772 | notes / tombstones | 同上 |
| deleteAttachmentRecord(s) | 2840, 2855 | attachments | 同上 |
| putCollection / deleteCollectionRecord | 2881, 2894 | collections | 同上 |
| withLocalRestoreTransaction | 3847 | local-config および可変の stores | 復元中断・競合は未試験 |
| updateNotesTransaction | 4310 | 可変 stores | 一括操作。到達する呼出元は未網羅 |
| deleteNote | 4407 | notes | 直接削除。全体的な旧版拒否は未確認 |
| saveCurrentDraftMirror | 4419, 4443 | localStorage 単一原稿 | 上書き方式。別領域の保護や最新性保証はない |
| applyPortableBackupTransaction | 4995 | notes / collections / attachments / tags / tombstones | インポート復元。移行時競合は未試験 |
| createNote 内 receipt | 5734 | local-config | 受信記録。到達条件未確認 |
| createWebClipNoteWithImages | 6317 | notes / attachments / tombstones | 実行時条件未確認 |
| putTagDefinitions | 6871 | tags | 実行時条件未確認 |
| updateCollectionsTransaction | 17080 | collections | 実行時条件未確認 |
| permanentlyDeleteMemos | 17163 | notes / attachments / tombstones | 削除系。実験禁止ではなく実データへの破壊的実行は HOLD |
| deleteCollectionSafely | 17201 | notes / collections / tombstones | 実行時条件未確認 |
| pagehide / visibilitychange | 18877, 18891 | mirror と条件付き saveCurrentNote | 非表示・終了時に保存を開始。完了保証・旧版混在対照は未試験 |

個別コードの基準照合の存在と、旧版による全経路の遮断は別の判定。動的な transaction 作成や他モジュールは上表に含まれず、静的行一覧から網羅性は判定できない。実行時観測、import/sync/SW 履歴、各 call graph、回避経路を追跡すること。
