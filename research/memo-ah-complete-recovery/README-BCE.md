# Memo-Nexus A〜H / B・C・E 隔離ファイル実証
2026-12-09 JST。別担当 / Work Cloud Linux / Node v24.22.3。照合した元のコード：research/es-fd-recovery-preflight-20261209 の HEAD 52677670647b01495b0e3e3a965a9683240fca40／tree 8f008681f8a75530a4313364d3f814efa995e534。変更はすべて別領域。従来のフォルダー読取り試作と実製品の IndexedDB・世代台帳・同期台帳は無変更。

## B: 仕様と安全境界
- 製品の従来 archive.js encode/decode（MNBACK01）を再利用。元名・MIME・ハッシュ・構造・タグ・削除履歴・収録設定を既存の受入契約で検査。付加記録はこれに上書きせず、独立ディレクトリにソフトウェア用の来歴を追加する。
- 連番を名前にした create-only の JSON receipt。recordVersion/status/sequence/parentReceiptSha256/createdAt/archiveBytes/archiveSha256/bundle。bundle は generation/version/schema/appVersion/counts/inventory/inventorySha256/tombstonesSha256/coverage。archiveSha256 は原ファイル全バイト、内部目録・削除一覧の各ハッシュは現行 decoder の JSON.stringify→UTF-8。内容の真正性・独立媒体は保証しない。
- 書込みは一時ファイルを同期し、全バイト照合して同ディレクトリ内に exclusive hard-link で新規作成。ディレクトリ同期、原記録の読み戻し。要件を満たさなければ停止する。既存の原ファイル・確定記録に上書きしない。別ルートは同一ディスクもありうる。試験では実際に同一 device。
- 次の確定世代は親記録の生バイトSHA・連番を結合し、新しい archive から既知の完全削除履歴が消えていないことを確認。手元に持つ最低許容連番＋別途保持した生の receipt SHA-256 がない限り、復旧可能の判定を出さない。親として直前の receipt を直接再取得できる必要がある。
- 返り値 anchorCandidate は外部に保持して照合するための指紋の候補。別媒体・別資格情報への書込みは本アダプタで自動化せず、認証済み署名や本人性の保証にしない。receipt と同じ領域から作った指紋や最低連番は独立した根拠として使わない。ルートは権限管理された試験用のディレクトリ限定。敵対的な同時ディレクトリ差替え対策、長期保持、物理メディア故障、OSの電源断・NTFS互換は未実証。
- 再開：原 receipt がない時は旧世代を最新に格上げしない。未完の .stage-* と receipt 根拠のないアーカイブは現在の確定世代ではない。応答断が最終 publish 後だった場合は、保持していた一致根拠で先に確認し、指紋を捏造しない。ここで確認した同バイトの再試行は同じ作成時刻を再利用した入力に限る。

## C: 完全復旧と部分救済
- 取れた bundle が自己整合していても、確定記録喪失時は READONLY_SALVAGE_PROPOSAL。「現在削除されていない」は不明。ごみ箱・既知 tombstone は候補外。残存メモも常用データへ自動書込みしない。
- バックアップ全体が読める場合、本文・タイトルと元IDを出典だけに使い、候補自身を新規の隔離IDで示す。Markdown 単体はUTF-8本文だけの出典付き隔離候補で、元IDを主張しない。形式破損や不完全入力では UNREADABLE_QUARANTINE。添付断片、欠けた管理情報や階層の部分再建、複数残存世代の自動選定は未実装。既知削除すら確認不能な単独テキストはプレビューだけで、ユーザー承認なしに新規メモへ昇格しない。

## E: 結果
- 14/14。内容同サイズ置換、目録と記録を整合させた別バックアップ、切詰めた記録、別領域でない保管、シンボリックリンク、先祖欠落・古い世代、削除履歴巻戻りを拒否。
- 合成 fault 4点（作成前、書込み半分、receipt 直前、receipt 半分）で旧原バイト不変。現実 Linux subprocess の SIGKILL 1回で receipt の途中を停止し、未完stageだけが残って旧世代を別途照合できた。競合書込みでは1つの連番receiptだけを作成し、敗者の不確定アーカイブは候補に昇格させなかった。
- 新プロセスへ外部指紋を入力し、ファイルを直接取得して元名・添付SHA・削除IDを確認。同一ホスト・同じOSアカウントであり、独立担当の保全再取得、Windows/Edge、IndexedDB再起動、正式CI、ブラウザー強制終了・タブ競合、ディスク満杯や切断の実機、iPhoneの代用ではない。

再試験：対象コミットを別に固定し **名前だけで通常使用場所を指定しない**。
```sh
MEMO_SOURCE=/path/to/fixed-checkout node --test detached-commit.test.cjs
```
テストは一時ディレクトリに合成データを作成する。WindowsではNTFSの試験領域を使う。Windows経路は一時ファイルをflushしてからハードリンクで公開し、既存の名前は全バイトを再読して比較する。確定名のディレクトリメタデータのflushは確認できないため `directoryMetadataSynced: false` を返す。電源断時の耐久性、全種類の再解析ポイント、権限の異なる第三者とディレクトリを共有する運用、物理別媒体、真正性と最新性は別途検証する。
