# Memo-Nexus 隔離試験手順

## Windows Edge

- 試験ZIPを新しい場所に展開します。Python 3とEdgeを用意し、このフォルダーの `START-MEMO-RECOVERY.cmd` を開きます。専用のEdgeプロファイルが毎回新規に作られ、接続先はWindows内のループバックに限定されます。
- 同梱の `trial-input/source.mnbackup` を選び、確定記録 `trial-input/synthetic-commit.json` と `trial-input/SHA256SUMS` に載せた記録のSHA-256、世代番号1を入力します。この記録と照合値は合成試験用です。
- 「照合する」「復元計画を作成」「現在の隔離領域を退避し、復元予定を照合」「内容を承認して隔離復元」の順に進め、読戻し一致を確認します。「保存済みの世代を開く」で本文と添付を確認します。
- 再起動確認では、CMDとサーバーを開いたまま専用Edgeの全ウィンドウを閉じます。CMDに表示された同じURLと専用プロファイルのパスでEdgeを開き直します。もう一度CMDを開くと別の試験環境になります。
- 確定記録なしの確認では新規試験ウィンドウを用意し、「原稿を選んで隔離救済」で同じ合成資料から1件選びます。出典・回収可能な添付を確認し、隔離で承認後に選択原稿を書き出します。復元の確定前には書き出せません。
- 通常利用のメモ・バックアップと通常のEdgeプロファイルは試験に使用しません。試験後は専用Edgeを閉じ、CMDでCtrl+Cを押します。

## iPhone Safari

試験開始には、所有者だけが閲覧でき、iPhoneからアクセスできる固定版HTTPSオリジンと、合成資料の転送先が必要です。Windows用CMDのループバックURLはWindows内の試験専用です。

1. iPhone機種、iOS/Safariの版、実行者、日時、配信したHEADとtreeを記録します。通常タブを開き、合成メモと添付を入力して再起動後に読めるか確認します。IndexedDB、`navigator.storage.persisted()`、保存拒否時の表示を別々に記録します。
2. Filesから合成バックアップを選び、確定記録照合、隔離復元、添付Blob表示・全バイト照合、ZIPと救済ファイルのダウンロード、Filesからの再選択を確認します。Filesの保存先が端末かiCloudかも記録します。
3. Safariの通常タブ、ホーム画面Webアプリ、プライベートブラウズを別系列とし、各系列で完全終了後のオフライン起動、既存メモ読込み、編集・再読込み、ネットワーク復帰後の整合性を記録します。領域を消去する対照は合成用オリジンに限ります。
4. `navigator.storage.getDirectory()` の可否と、OS上の選択フォルダーへの継続書込み可否を別に観測します。OSフォルダー経路が利用できない場合はFilesを介する保存・再選択の経路を試験します。

WebKit自動試験と携帯幅の確認結果は別記録です。実機の保持期間、プライベートブラウズの永続性、オフライン起動、ダウンロード先は対象端末で記録してください。

参照 [WebKitのストレージ方針](https://webkit.org/blog/14403/updates-to-storage-policy/) · [WebKitのOPFS](https://webkit.org/blog/12257/the-file-system-access-api-with-origin-private-file-system/) · [AppleのSafari設定](https://support.apple.com/en-ae/guide/iphone/iphb3100d149/ios)
