# Windows 合成ページのオリジン対照（研究）
Memo-Nexus の製品版を読み込まない、合成データだけの独立した簡易試験。専用のブラウザーコンテキスト、2つのランダム localhost ポート、専用 IndexedDB を使う。外部要求は中断、Service Worker は無効。旧／新ページは空の合成ページで、テストが直接 put を実行する。実利用データ、既存ブラウザープロファイル、製品 API は使用しない。
判定は同一オリジンで NEW 世代2 が OLD 世代1 になること、別オリジンで NEW 世代2 が維持されること、および両方の書込み前の値が期待どおりであること。オブジェクト全体を比較する。
## 実行と記録
Node.js、Playwright、利用可能な Chromium 系ブラウザーが必要。インストール済みのブラウザーを利用する場合は `CHROMIUM_PATH` に実行ファイルを指定して `node research/windows-origin-fixture-20261212/contrast.cjs` を実行する。未指定の場合は Playwright の既定ブラウザーを利用する。
2026-12-12 06:42:59 JST、Windows 11 / Work Local、Node.js 24.20.0、Playwright 1.62.1、Chrome 158.0.8127.108、単一担当で PASS。検査対象はこの独立した合成ページだけ。既存の #484 固定版ページの独立再実行ではない。別担当・別資格情報の独立審査は未実施。
#484 の GitHub-hosted Chromium 対照とは異なる環境・試験プログラムとしてブラウザー境界の一例を示す。実旧版 UI、終了時保存、Service Worker、移行や迂回、実製品の旧版遮断、原稿救済、復元は NOT_TESTED。製品受入・公開・Draft解除・マージは HOLD。
