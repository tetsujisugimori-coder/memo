// IndexedDBで使うデータベース名・保存箱名・バージョン。
// バージョンを上げると、あとで保存形式の変更処理を追加できます。
const DB_NAME = "memo-nexus";
const STORE_NAME = "notes";
const COLLECTION_STORE_NAME = "collections";
const ATTACHMENT_STORE_NAME = "attachments";
const LOCAL_CONFIG_STORE_NAME = "local-config";
const TAG_STORE_NAME = "tags";
const TOMBSTONE_STORE_NAME = "note-tombstones";
const DB_VERSION = 7;
const APP_VERSION = "0.5.0";
const APP_LABEL = "Bridge Update";
const APP_BUILD = "2026-08-19";
const UNCLASSIFIED_COLLECTION_ID = "system-unclassified";
const MAX_COLLECTION_DEPTH = 5;
const DRAFT_STORAGE_KEY = "memo-nexus-current-draft";
// 派生UIは入力停止後にまとめ、200ms draft mirrorと280ms通常保存より先に最新表示へ揃えます。
const TYPING_DERIVED_UI_DEBOUNCE_MS = 180;
// 連続入力をまとめつつ、既存280ms通常保存より先に復元用コピーを残します。
const DRAFT_MIRROR_DEBOUNCE_MS = 200;
const POPOUT_WINDOW_STORAGE_KEY = "memo-nexus-popout-window";
const POPOUT_SYNC_CHANNEL = "memo-nexus-sync";
const THEME_STORAGE_KEY = "memo-nexus-theme";
const COLLECTION_SORT_STORAGE_KEY = "memo-nexus-collection-sort";
const IMAGE_BLOCK_SIZE_STORAGE_KEY = "memo-nexus-image-block-size";
const LAYOUT_RESIZE_STORAGE_KEY = "memo-nexus-layout-widths";
const LOGO_ANIMATION_STORAGE_KEY = "memo-nexus-logo-animation";
const EDITOR_CARET_ANIMATION_STORAGE_KEY = "memo-nexus-editor-caret-animation";
const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const UNDO_LIMIT = 50;
const UNDO_INPUT_INTERVAL_MS = 800;
const HIGHLIGHT_AUTO_MIN_RELEVANCE = 2;
const MAX_ATTACHMENT_IMAGE_DIMENSION = 1800;
const ATTACHMENT_IMAGE_QUALITY = 0.86;
const HIGHLIGHT_LANGUAGE_ALIASES = {
  js: "javascript",
  ts: "typescript",
  html: "xml",
  py: "python",
  sh: "bash",
  shell: "bash",
  ps: "powershell",
  md: "markdown",
  yml: "yaml"
};
function createMermaidTemplate(type, name, description, lines, notes) {
  return {
    category: "mermaid",
    type,
    name,
    description,
    syntax: ["```mermaid", ...lines, "```"].join("\n"),
    notes
  };
}

const SYNTAX_GUIDE_ITEMS = [
  { category: "markdown", name: "見出し1", syntax: "# 見出し", description: "最も大きな見出しです。", notes: "行頭に#と半角スペースを書きます。" },
  { category: "markdown", name: "見出し2", syntax: "## 見出し", description: "2段階目の見出しです。", notes: "行頭に##と半角スペースを書きます。" },
  { category: "markdown", name: "見出し3", syntax: "### 見出し", description: "3段階目の見出しです。", notes: "行頭に###と半角スペースを書きます。" },
  { category: "markdown", name: "太字", syntax: "**重要**", description: "文字を太字で強調します。", notes: "文字の前後を**で囲みます。" },
  { category: "markdown", name: "斜体", syntax: "*強調* または _強調_", description: "文字を斜体で強調します。", notes: "単語の途中のアンダースコア、コード、エスケープした記号は変換しません。" },
  { category: "markdown", name: "打ち消し線", syntax: "~~削除予定~~", description: "文字に打ち消し線を付けます。", notes: "コード内では変換しません。" },
  { category: "markdown", name: "ハイライト", syntax: "==重要な部分==", description: "選択した文字列を黄色の蛍光ペンで強調します。", notes: "［蛍光ペン］で追加・解除できます。コードブロックとインラインコード内は変換しません。" },
  { category: "markdown", name: "番号付きリスト", syntax: "1. 1つ目\n2. 2つ目", description: "連続した項目を番号付きリストで表示します。", notes: "番号はHTMLの自然な番号付きリストとして表示されます。" },
  { category: "markdown", name: "チェックリスト", syntax: "- [ ] 未完了\n- [x] 完了", description: "完了状態を持つ項目を表示します。", notes: "プレビューのチェック操作は、現在開いているメモの本文だけを更新します。" },
  { category: "markdown", name: "水平線", syntax: "---", description: "内容の区切り線を表示します。", notes: "行全体をハイフン3個以上にします。" },
  { category: "markdown", name: "通常リンク", syntax: "[OpenAI](https://openai.com)", description: "http/httpsの外部リンクを安全に新しいタブで開きます。", notes: "javascript:など危険なURLはリンクにしません。Wikiリンクとは別の一般的なMarkdownです。" },
  { category: "markdown", name: "注意書き", syntax: "> [!NOTE]\n> 補足情報です。", description: "NOTE、TIP、IMPORTANT、WARNINGを色とアイコン付きで表示します。", notes: "Memo NexusではGitHub形式をそのまま本文へ保存するため、Markdown出力でも読めます。" },
  { category: "markdown", name: "画像ブロック", syntax: ["<!-- memo-nexus:image-block -->", "![画像説明](attachment://a1b2c3)", "<!-- memo-nexus:image-caption -->", "画像の説明文", "<!-- /memo-nexus:image-block -->"].join("\n"), description: "本文中で連続画像をまとめてカード表示する記法です。", notes: "本文では `attachment://` 参照を保存し、カードは本文順に描画されます。2枚目まで対応し、2枚以上の画像ブロックは連続で記述してください。", copyable: false },
  { category: "markdown", name: "画像キャプション", syntax: ["<!-- memo-nexus:image-block -->", "![画像](attachment://a1b2c3)", "<!-- memo-nexus:image-caption -->", "タイトル", "- 箇条書き", "画像コメント", "<!-- /memo-nexus:image-block -->"].join("\n"), description: "画像ブロック内に本文由来の説明を付けるための記法です。", notes: "見出し、箇条書き、インライン装飾を含む自由形式を使えます。", copyable: false },
  { category: "markdown", name: "解説ブロック", syntax: "本文を選択して［解説］を挿入、またはカーソル位置へ雛形を挿入", description: "本文中の対象文章と同じ順序で、対象の直後へ解説カードを表示します。", notes: "本文テキストとは別に保存され、対象が見つからない場合は保持して再確定します。", copyable: false },
  { category: "markdown", name: "画像", syntax: "画像ボタンでカーソル位置へ画像を挿入", description: "画像ボタンで添付画像を保存し、画像ブロックとして本文のカーソル位置へ挿入します。", notes: "カーソル位置が取得できない場合は本文末尾へ追加します。", copyable: false },
  { category: "markdown", name: "本文から画像を削除して添付保持", syntax: "本文中の画像ブロックを削除しても添付画像は残る", description: "本文の画像参照を削除しても添付画像本体は削除されません。", notes: "画像参照の再生成が必要な場合は、画像ボタンから参照を再挿入できます。", copyable: false },
  { category: "markdown", name: "インラインコード", syntax: "`const value = 1;`", description: "文中の短いコードを表示します。", notes: "文字列をバッククォート1個ずつで囲みます。" },
  { category: "markdown", name: "箇条書き", syntax: "- 項目", description: "項目を箇条書きで表示します。", notes: "行頭に-と半角スペースを書きます。" },
  { category: "markdown", name: "引用", syntax: "> 引用文", description: "引用文として表示します。", notes: "行頭に>と半角スペースを書きます。" },
  { category: "markdown", name: "語句リンク", syntax: "[[SQLite]]", description: "登録語句として扱い、同じ語句を含むメモとの関係を作ります。", notes: "リンク先が存在しない場合は、語句を起点としたメモを作成できます。" },
  { category: "markdown", name: "メモリンク", syntax: "[[* SQLite実験結果]]", description: "既存メモそのものをタイトルの完全一致で参照します。", notes: "*の直後に半角スペースが必要です。同名メモが複数ある場合はambiguousとなり、新規作成もしません。タイトル変更時は一意解決済みのリンクだけが改名へ追従します。missing／ambiguousやコード領域内は更新せず、新タイトルが重複した場合はambiguousになります。" },
  {
    category: "tag",
    name: "登録済みタグの作成・付与・絞り込み",
    syntax: ["右側［タグ］タブの［タグを作成］で「資料」を登録", "→ 登録済みタグ「資料」が作られる", "", "タイトル下のタグ選択欄で「資料」を選択", "→ このメモへ登録済みタグ「資料」が付く", "", "#資料", "→ 本文。タグにはならない", "", "# 見出し", "→ Markdown見出し。タグではない"].join("\n"),
    description: "タグはメモを分類・絞り込みするための登録済みラベルです。新しいタグは右側［タグ］タブの［タグを作成］から作ります。メモにはタイトル下のタグ選択欄、またはエディタ操作列の［# タグ］ボタンから登録済みタグを付けます。",
    notes: "本文に「#資料」と書いてもタグにはなりません。「# 見出し」は従来どおりMarkdown見出しです。本文検索とタグ絞り込みは別の機能で、未登録の文字列をタグ選択欄へ入力してもメモには追加されません。",
    copyable: false
  },
  {
    category: "code",
    name: "JavaScriptコードブロック",
    syntax: ["```javascript", "const greeting = \"Hello, Memo Nexus!\";", "console.log(greeting);", "```"].join("\n"),
    description: "開始側のバッククォート3個の直後に言語名を書き、終了側はバッククォート3個だけを書きます。",
    notes: "言語名を省略するとhighlight.jsが自動判定を試み、判定できない場合は色を付けずに表示します。コードは実行されません。"
  },
  {
    category: "table",
    name: "表ブロック",
    syntax: [
      "表の説明を入力",
      "┌────────┬────────┐",
      "│ 見出し1 │ 見出し2 │",
      "├────────┼────────┤",
      "│ セル     │ セル     │",
      "└────────┴────────┘",
      "出典や補足を入力"
    ].join("\n"),
    description: "エディタ上部の［表］からカーソル位置へ挿入し、説明・セル・出典や補足を編集できます。Excel・Googleスプレッドシートのタブ区切りデータ、Markdown表、WebページのHTML表を本文へ貼り付け、表またはテキストとして挿入することもできます。貼り付け前に1行目を見出しにするか選べます。表の操作メニューから、Excel・Googleスプレッドシート向けの表全体コピーと、Markdown表としてのコピーができます。HTML対応アプリでは表として貼り付けられる場合があります。左端の行番号または上端の列記号を押すと、選択中の行・列の直後へ追加できます。未選択時は末尾へ追加され、追加後は選択が解除されて新しい行・列の先頭セルへカーソルが移ります。削除時は確認画面を表示します。",
    notes: "コピー対象はセルだけで、説明文と補足文は含みません。行や列を選択していても現時点では表全体をコピーします。貼り付け上限は100行・30列・3000セルです。CSVは通常文章との誤判定を避けるため自動判定しません。HTMLの結合セルは左上へ値を置き、残りを空セルにしますが、元の結合表示は完全には再現されません。行と列は同時には選択されません。最後の1行・1列は削除できません。セルはプレーンテキスト専用です。Tabで右へ、Shift+Tabで左へ移動し、最後のセルでTabを押すと行を追加します。見出し行のオン／オフと表全体の削除も操作メニューから行えます。カードでは空の説明や補足を隠し、狭い画面では表だけを横スクロールできます。数式・計算・セル結合・色指定・並べ替え・絞り込みには未対応です。",
    copyable: false
  },
  { category: "math", name: "インライン数式", syntax: "円の面積は $A = \\pi r^2$ です。", description: "文章中に短い数式を表示します。", notes: "数式記法はKaTeXによる表示用で、自動計算は行いません。" },
  { category: "math", name: "ブロック数式", syntax: ["$$", "E = mc^2", "$$"].join("\n"), description: "数式を独立したブロックとして表示します。", notes: "長い数式は数式部分だけを横スクロールできます。" },
  { category: "math", name: "分数", syntax: "$\\frac{a}{b}$", description: "分数を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "平方根", syntax: "$\\sqrt{x}$", description: "平方根を表示します。", notes: "表示専用です。計算ブロックのsqrt()には対応していません。" },
  { category: "math", name: "累乗", syntax: "$x^2$", description: "累乗を表示します。", notes: "表示専用です。計算ブロックの^には対応していません。" },
  { category: "math", name: "添字", syntax: "$a_n$", description: "添字を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "円周率", syntax: "$\\pi$", description: "円周率の記号を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "掛け算記号", syntax: "$\\times$", description: "掛け算記号を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "割り算記号", syntax: "$\\div$", description: "割り算記号を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "プラスマイナス", syntax: "$\\pm$", description: "プラスマイナス記号を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "等しくない", syntax: "$\\neq$", description: "等しくない記号を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "およそ等しい", syntax: "$\\approx$", description: "およそ等しい記号を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "以下", syntax: "$\\le$", description: "以下の記号を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "以上", syntax: "$\\ge$", description: "以上の記号を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "総和", syntax: ["$$", "\\sum_{i=1}^{n} i", "$$"].join("\n"), description: "総和を独立した数式として表示します。", notes: "数式を表示するだけで、合計は計算しません。" },
  { category: "math", name: "積分", syntax: ["$$", "\\int_a^b f(x)\\,dx", "$$"].join("\n"), description: "積分を独立した数式として表示します。", notes: "数式を表示するだけで、積分値は計算しません。" },
  { category: "math", name: "極限", syntax: ["$$", "\\lim_{x \\to 0} f(x)", "$$"].join("\n"), description: "極限を独立した数式として表示します。", notes: "数式を表示するだけで、極限値は計算しません。" },
  { category: "math", name: "括弧", syntax: "$\\left( \\frac{a}{b} \\right)$", description: "内容に合う大きさの括弧を表示します。", notes: "短い数式として文章中でも使用できます。" },
  { category: "math", name: "行列", syntax: ["$$", "\\begin{pmatrix}", "a & b \\\\", "c & d", "\\end{pmatrix}", "$$"].join("\n"), description: "行列を独立した数式として表示します。", notes: "ブロック数式としてコピー後そのまま使用できます。" },
  { category: "math", name: "複数行の式", syntax: ["$$", "\\begin{aligned}", "a &= b + c \\\\", "  &= d + e", "\\end{aligned}", "$$"].join("\n"), description: "位置を揃えた複数行の式を独立表示します。", notes: "ブロック数式としてコピー後そのまま使用できます。コードブロック内では数式に変換されません。" },
  { category: "calculation", name: "基本構文", syntax: [":::calc", "100 * 1.08", ":::"].join("\n"), description: "1つの独立した式を計算し、式と結果を表示します。", notes: "数式ブロックは表示用、計算ブロックは計算用です。仕様はCalculator Memoの現在のmainに合わせています。" },
  { category: "calculation", name: "加算", syntax: [":::calc", "100 + 200", ":::"].join("\n"), description: "加算を計算します。", notes: "1ブロックにつき1つの式だけ使用できます。" },
  { category: "calculation", name: "減算", syntax: [":::calc", "500 - 120", ":::"].join("\n"), description: "減算を計算します。", notes: "負数にも対応します。" },
  { category: "calculation", name: "乗算", syntax: [":::calc", "25 * 4", ":::"].join("\n"), description: "乗算を計算します。", notes: "表示時だけ*を×として見せ、元の式を計算に使用します。" },
  { category: "calculation", name: "除算", syntax: [":::calc", "100 / 4", ":::"].join("\n"), description: "除算を計算します。", notes: "表示時だけ/を÷として見せます。0では割れません。" },
  { category: "calculation", name: "括弧", syntax: [":::calc", "(12 + 18) / 3", ":::"].join("\n"), description: "括弧内を先に計算します。", notes: "括弧の対応が不正な式は計算できません。" },
  { category: "calculation", name: "小数", syntax: [":::calc", "12.5 * 4", ":::"].join("\n"), description: "小数を含む式を計算します。", notes: "結果はCalculator Memoと同じ方法で整形します。" },
  { category: "calculation", name: "パーセント", syntax: [":::calc", "200 * 10%", ":::"].join("\n"), description: "Calculator Memoと同じく、10%を10÷100として扱うため結果は20です。", notes: "加減算でも相対増減にはせず、200 + 10% は200.1です。独自の%解釈は行いません。" },
  { category: "calculation", name: "Calculator Memoで計算", syntax: "2 * (5 + 3)", description: "本文中の計算式を選択して［計算］を押すと、Calculator Memoに式を渡して新しいタブで開きます。", notes: "文字列を選択していない場合は、空のCalculator Memoを開きます。", copyable: false },
  { category: "calculation", name: "非対応項目", syntax: [":::calc", "2^10", ":::", "", ":::calc", "sqrt(2)", ":::"].join("\n"), description: "累乗、平方根、数学関数、変数、複数式、複数行計算、ブロック間参照には対応していません。", notes: "KaTeXで表示できる式が計算ブロックでも計算できるとは限りません。コードブロック内の計算記法は実行されません。", copyable: false }
];
const MERMAID_TEMPLATE_TYPES = [
  { type: "flowchart", name: "フローチャート" },
  { type: "sequenceDiagram", name: "シーケンス図" },
  { type: "stateDiagram-v2", name: "状態遷移図" },
  { type: "classDiagram", name: "クラス図" },
  { type: "erDiagram", name: "ER図" },
  { type: "gantt", name: "ガントチャート" },
  { type: "gitGraph", name: "Gitグラフ" },
  { type: "timeline", name: "タイムライン" },
  { type: "mindmap", name: "マインドマップ" }
];
const MERMAID_TEMPLATE_ITEMS = [
  createMermaidTemplate("flowchart", "基本的な処理の流れ", "開始から完了までの処理順序を表す例です。", [
    "flowchart TD", "  Start([開始]) --> Input[内容を入力]", "  Input --> Save[保存する]", "  Save --> End([完了])"
  ], "TDは上から下、矢印は処理の進行方向を表します。"),
  createMermaidTemplate("flowchart", "条件分岐", "条件によって処理先が分かれる例です。", [
    "flowchart TD", "  A[内容を確認] --> B{条件を満たす?}", "  B -- はい --> C[保存する]", "  B -- いいえ --> D[見直す]", "  D --> A", "  C --> E([完了])"
  ], "{ }は判断、矢印上の文字は分岐条件を表します。"),
  createMermaidTemplate("flowchart", "繰り返し", "全項目を処理するまで繰り返す例です。", [
    "flowchart TD", "  A[最初の項目] --> B{未処理の項目がある?}", "  B -- はい --> C[項目を処理]", "  C --> D[次の項目へ]", "  D --> B", "  B -- いいえ --> E([終了])"
  ], "判断ノードへ矢印を戻すと繰り返しを表現できます。"),
  createMermaidTemplate("flowchart", "サブグラフ", "関連する工程をグループ化する例です。", [
    "flowchart LR", "  A[依頼] --> B", "  subgraph Review[レビュー工程]", "    B[内容確認] --> C[承認]", "  end", "  C --> D[公開]"
  ], "subgraphとendの間にまとめたい処理を書きます。"),
  createMermaidTemplate("flowchart", "エラー処理", "成功時と失敗時の処理を分ける例です。", [
    "flowchart TD", "  A[保存を開始] --> B{保存成功?}", "  B -- はい --> C[完了を通知]", "  B -- いいえ --> D[エラーを記録]", "  D --> E[再試行を案内]", "  C --> F([終了])", "  E --> F"
  ], "正常系と異常系を別の矢印で示すと流れを追いやすくなります。"),

  createMermaidTemplate("sequenceDiagram", "基本的な通信", "利用者とアプリ間の要求・応答を表す例です。", [
    "sequenceDiagram", "  participant User as ユーザー", "  participant App as Memo Nexus", "  User->>App: メモを保存", "  App-->>User: 保存完了"
  ], "->>は要求、-->>は応答を表します。"),
  createMermaidTemplate("sequenceDiagram", "複数の参加者", "画面、API、データベースの連携を表す例です。", [
    "sequenceDiagram", "  actor User as ユーザー", "  participant App as アプリ", "  participant API as API", "  participant DB as データベース", "  User->>App: 保存", "  App->>API: 保存要求", "  API->>DB: データ登録", "  DB-->>API: 登録結果", "  API-->>App: 成功", "  App-->>User: 完了表示"
  ], "actorとparticipantで役割を区別できます。"),
  createMermaidTemplate("sequenceDiagram", "条件分岐（alt）", "結果に応じて応答が変わる例です。", [
    "sequenceDiagram", "  participant App as アプリ", "  participant Server as サーバー", "  App->>Server: 認証を要求", "  alt 認証成功", "    Server-->>App: トークンを返す", "  else 認証失敗", "    Server-->>App: エラーを返す", "  end"
  ], "alt、else、endで条件分岐を囲みます。"),
  createMermaidTemplate("sequenceDiagram", "繰り返し（loop）", "複数項目を順番に送信する例です。", [
    "sequenceDiagram", "  participant App as アプリ", "  participant Server as サーバー", "  loop 未送信項目ごと", "    App->>Server: 項目を送信", "    Server-->>App: 受信確認", "  end"
  ], "loopとendの間が繰り返される処理です。"),
  createMermaidTemplate("sequenceDiagram", "非同期処理", "受付後にバックグラウンド処理が進む例です。", [
    "sequenceDiagram", "  participant User as ユーザー", "  participant App as アプリ", "  participant Worker as ワーカー", "  User->>App: エクスポート要求", "  App-)Worker: 非同期ジョブを開始", "  App-->>User: 受付完了", "  Worker-->>App: 処理完了"
  ], ")で終わる矢印は非同期メッセージを表します。"),

  createMermaidTemplate("stateDiagram-v2", "基本的な状態遷移", "開始から終了までの状態変化を表す例です。", [
    "stateDiagram-v2", "  [*] --> 待機中", "  待機中 --> 実行中 : 開始", "  実行中 --> 完了 : 正常終了", "  完了 --> [*]"
  ], "[*]は開始状態または終了状態を表します。"),
  createMermaidTemplate("stateDiagram-v2", "保存状態", "メモの編集・保存状態を表す例です。", [
    "stateDiagram-v2", "  [*] --> 未変更", "  未変更 --> 編集中 : 入力", "  編集中 --> 保存中 : 保存", "  保存中 --> 保存済み : 成功", "  保存中 --> 編集中 : 失敗", "  保存済み --> 編集中 : 再編集"
  ], "矢印の後ろにコロンで遷移のきっかけを書けます。"),
  createMermaidTemplate("stateDiagram-v2", "認証状態", "ログインからログアウトまでの状態を表す例です。", [
    "stateDiagram-v2", "  [*] --> 未認証", "  未認証 --> 認証中 : ログイン", "  認証中 --> 認証済み : 成功", "  認証中 --> 未認証 : 失敗", "  認証済み --> 未認証 : ログアウト"
  ], "失敗時に元の状態へ戻る流れも表せます。"),
  createMermaidTemplate("stateDiagram-v2", "処理状態", "キュー処理の待機・実行・再試行を表す例です。", [
    "stateDiagram-v2", "  [*] --> キュー待ち", "  キュー待ち --> 実行中", "  実行中 --> 成功", "  実行中 --> 再試行 : 一時エラー", "  再試行 --> 実行中", "  再試行 --> 失敗 : 上限到達", "  成功 --> [*]", "  失敗 --> [*]"
  ], "複数の終了経路を別々に示せます。"),
  createMermaidTemplate("stateDiagram-v2", "複合状態", "大きな状態の内部に複数状態を持つ例です。", [
    "stateDiagram-v2", "  [*] --> 編集", "  state 編集 {", "    [*] --> 入力中", "    入力中 --> 確認中 : プレビュー", "    確認中 --> 入力中 : 修正", "  }", "  編集 --> 公開済み : 公開", "  公開済み --> [*]"
  ], "state名と波括弧で状態を入れ子にできます。"),

  createMermaidTemplate("classDiagram", "基本的なクラス", "プロパティとメソッドを持つクラスの例です。", [
    "classDiagram", "  class Memo {", "    +String title", "    +String body", "    +save()", "  }"
  ], "+は公開メンバーを表します。"),
  createMermaidTemplate("classDiagram", "クラス間の関連", "メモと添付ファイルの関連を表す例です。", [
    "classDiagram", "  class Memo", "  class Attachment", "  Memo \"1\" --> \"0..*\" Attachment : contains"
  ], "1と0..*で1件対複数件の関係を表します。"),
  createMermaidTemplate("classDiagram", "継承", "基底クラスと派生クラスを表す例です。", [
    "classDiagram", "  class Document {", "    +String title", "    +save()", "  }", "  class Memo", "  class DailyNote", "  Document <|-- Memo", "  Document <|-- DailyNote"
  ], "<|--の三角側が継承元です。"),
  createMermaidTemplate("classDiagram", "複数クラスの関係", "利用者、メモ、コレクションの関係を表す例です。", [
    "classDiagram", "  class User", "  class Memo", "  class Collection", "  User \"1\" --> \"0..*\" Memo : owns", "  Collection \"1\" o-- \"0..*\" Memo : groups"
  ], "-->は関連、o--は集約を表します。"),
  createMermaidTemplate("classDiagram", "インターフェース", "インターフェースを実装するクラスの例です。", [
    "classDiagram", "  class Repository {", "    <<interface>>", "    +save(memo)", "    +find(id)", "  }", "  class IndexedDbRepository", "  Repository <|.. IndexedDbRepository"
  ], "<<interface>>で種別を示し、<|..で実装関係を表します。"),

  createMermaidTemplate("erDiagram", "基本的なテーブル関係", "複数のテーブルと関係を表す例です。", [
    "erDiagram", "  USER ||--o{ MEMO : owns", "  COLLECTION ||--o{ MEMO : contains", "  MEMO ||--o{ ATTACHMENT : has"
  ], "||--o{は1対多の関係を表します。"),
  createMermaidTemplate("erDiagram", "1対多", "1つの著者が複数の記事を書く関係の例です。", [
    "erDiagram", "  AUTHOR ||--o{ ARTICLE : writes", "  AUTHOR {", "    int id PK", "    string name", "  }", "  ARTICLE {", "    int id PK", "    int author_id FK", "    string title", "  }"
  ], "PKは主キー、FKは外部キーを表します。"),
  createMermaidTemplate("erDiagram", "多対多", "学生と講座を中間テーブルで結ぶ例です。", [
    "erDiagram", "  STUDENT ||--o{ ENROLLMENT : registers", "  COURSE ||--o{ ENROLLMENT : includes", "  STUDENT { int id PK }", "  COURSE { int id PK }", "  ENROLLMENT {", "    int student_id FK", "    int course_id FK", "  }"
  ], "多対多は中間エンティティを2つの1対多で表します。"),
  createMermaidTemplate("erDiagram", "ユーザーと注文", "顧客、注文、注文明細、商品の関係を表す例です。", [
    "erDiagram", "  USER ||--o{ ORDER : places", "  ORDER ||--|{ ORDER_ITEM : contains", "  PRODUCT ||--o{ ORDER_ITEM : referenced_by", "  USER { int id PK }", "  ORDER { int id PK }", "  ORDER_ITEM { int quantity }", "  PRODUCT { int id PK }"
  ], "|{は1件以上、o{は0件以上を表します。"),
  createMermaidTemplate("erDiagram", "メモ・コレクション・添付ファイル", "Memo Nexusの主要データ関係を表す例です。", [
    "erDiagram", "  COLLECTION ||--o{ MEMO : contains", "  MEMO ||--o{ ATTACHMENT : has", "  MEMO ||--o{ WIKI_LINK : references", "  COLLECTION { string id PK }", "  MEMO { string id PK }", "  ATTACHMENT { string id PK }", "  WIKI_LINK { string target_title }"
  ], "アプリ固有のデータ構造を整理するときに使える例です。"),

  createMermaidTemplate("gantt", "基本的な予定", "日付と期間を持つ作業予定の例です。", [
    "gantt", "  title 基本的な予定", "  dateFormat YYYY-MM-DD", "  section 作業", "  要件整理 :done, task1, 2026-08-01, 3d", "  実装 :active, task2, after task1, 5d", "  確認 :task3, after task2, 2d"
  ], "dateFormatに合わせて開始日を書きます。"),
  createMermaidTemplate("gantt", "依存関係", "前の作業が終わってから次へ進む例です。", [
    "gantt", "  title 依存関係", "  dateFormat YYYY-MM-DD", "  section 開発", "  設計 :design, 2026-08-01, 4d", "  実装 :build, after design, 7d", "  テスト :test, after build, 3d", "  公開 :after test, 1d"
  ], "after IDで前のタスクへの依存を指定します。"),
  createMermaidTemplate("gantt", "マイルストーン", "重要な到達点を含む予定の例です。", [
    "gantt", "  title リリース計画", "  dateFormat YYYY-MM-DD", "  section リリース", "  候補版 :release_candidate, 2026-09-01, 5d", "  v1.0公開 :milestone, release, after release_candidate, 0d", "  振り返り :after release, 2d"
  ], "milestoneと期間0dで到達点を表します。"),
  createMermaidTemplate("gantt", "複数セクション", "担当領域ごとに予定を分ける例です。", [
    "gantt", "  title 複数チームの予定", "  dateFormat YYYY-MM-DD", "  section デザイン", "  画面設計 :ui, 2026-08-01, 5d", "  section 開発", "  実装 :dev, after ui, 7d", "  section 品質確認", "  テスト :qa, after dev, 3d"
  ], "sectionでタスクを領域別に整理できます。"),
  createMermaidTemplate("gantt", "プロジェクト進行", "計画からリリースまでの全体工程の例です。", [
    "gantt", "  title プロジェクト進行", "  dateFormat YYYY-MM-DD", "  excludes weekends", "  section 計画", "  要件定義 :done, req, 2026-08-03, 5d", "  section 制作", "  開発 :active, dev, after req, 10d", "  section 公開", "  受入確認 :accept, after dev, 3d", "  リリース :milestone, after accept, 0d"
  ], "excludes weekendsで土日を期間計算から除外できます。"),

  createMermaidTemplate("gitGraph", "基本的なブランチ", "mainから作業ブランチを作る例です。", [
    "gitGraph", "  commit id: \"初期\"", "  branch feature", "  checkout feature", "  commit id: \"機能追加\""
  ], "branchで作成し、checkoutで作業先を切り替えます。"),
  createMermaidTemplate("gitGraph", "featureブランチとマージ", "機能ブランチをmainへ統合する例です。", [
    "gitGraph", "  commit id: \"開始\"", "  branch feature", "  checkout feature", "  commit id: \"実装\"", "  commit id: \"テスト\"", "  checkout main", "  merge feature", "  commit id: \"公開準備\""
  ], "mergeの後ろに統合するブランチ名を書きます。"),
  createMermaidTemplate("gitGraph", "複数ブランチ", "開発とドキュメントを並行して進める例です。", [
    "gitGraph", "  commit id: \"開始\"", "  branch develop", "  checkout develop", "  commit id: \"開発\"", "  checkout main", "  branch docs", "  checkout docs", "  commit id: \"文書更新\"", "  checkout main", "  merge docs", "  merge develop"
  ], "checkoutで複数ブランチを行き来できます。"),
  createMermaidTemplate("gitGraph", "タグ付きリリース", "リリースコミットへタグを付ける例です。", [
    "gitGraph", "  commit id: \"初期版\"", "  branch release", "  checkout release", "  commit id: \"調整\"", "  checkout main", "  merge release", "  commit id: \"v1公開\" tag: \"v1.0.0\""
  ], "commitへtagを付けるとリリース点を明示できます。"),
  createMermaidTemplate("gitGraph", "hotfix", "公開後の緊急修正をmainへ戻す例です。", [
    "gitGraph", "  commit id: \"v1.0\" tag: \"v1.0.0\"", "  branch hotfix", "  checkout hotfix", "  commit id: \"緊急修正\"", "  checkout main", "  merge hotfix", "  commit id: \"v1.0.1\" tag: \"v1.0.1\""
  ], "hotfixブランチの短い修正履歴を表せます。"),

  createMermaidTemplate("timeline", "年表", "年ごとの主な出来事を並べる例です。", [
    "timeline", "  title サービス年表", "  2024 : 構想開始", "  2025 : 試作版を公開", "  2026 : 正式版を公開"
  ], "時点の後ろにコロンで出来事を書きます。"),
  createMermaidTemplate("timeline", "プロジェクト履歴", "プロジェクトの段階を時系列でまとめる例です。", [
    "timeline", "  title プロジェクト履歴", "  企画 : 要件を整理", "  設計 : 画面とデータを設計", "  開発 : 機能を実装", "  公開 : 利用を開始"
  ], "日付以外の段階名も時点として使用できます。"),
  createMermaidTemplate("timeline", "技術の発展", "技術選定の変化を年ごとに示す例です。", [
    "timeline", "  title 技術の発展", "  2023 : ローカル保存を採用", "  2024 : Markdown表示を追加", "       : Wikiリンクを追加", "  2025 : Mermaid表示を追加"
  ], "同じ時点へ複数の出来事を追加できます。"),
  createMermaidTemplate("timeline", "リリース履歴", "バージョンごとの変更点をまとめる例です。", [
    "timeline", "  title リリース履歴", "  v0.1 : メモ編集", "  v0.2 : 添付ファイル", "  v0.3 : コレクション", "  v0.4 : Mermaidテンプレート"
  ], "バージョン名を時点として使うと変更履歴を整理できます。"),
  createMermaidTemplate("timeline", "出来事と説明", "各時点に複数の説明を添える例です。", [
    "timeline", "  title 開発の節目", "  7月 : 課題を発見", "      : 再現条件を整理", "  8月 : 修正を実装", "      : 自動テストを追加", "  9月 : 利用者へ公開"
  ], "同じインデントのコロン行で説明を追加できます。"),

  createMermaidTemplate("mindmap", "基本的な階層", "中心テーマから項目を枝分かれさせる例です。", [
    "mindmap", "  root((中心テーマ))", "    項目A", "      詳細A1", "      詳細A2", "    項目B", "      詳細B1"
  ], "インデントを深くすると子要素になります。"),
  createMermaidTemplate("mindmap", "プロジェクト整理", "プロジェクトの要素を領域別に整理する例です。", [
    "mindmap", "  root((プロジェクト))", "    目的", "      解決する課題", "      成功条件", "    作業", "      設計", "      実装", "      テスト", "    関係者", "      利用者", "      開発者"
  ], "大きな分類から具体的な項目へ展開します。"),
  createMermaidTemplate("mindmap", "学習計画", "学ぶ内容と実践方法を整理する例です。", [
    "mindmap", "  root((学習計画))", "    基礎", "      用語", "      文法", "    実践", "      小さな課題", "      成果物", "    振り返り", "      理解度確認", "      次の目標"
  ], "学習段階ごとに枝を分けると進め方が見えます。"),
  createMermaidTemplate("mindmap", "アイデア整理", "検討中のアイデアを観点別に広げる例です。", [
    "mindmap", "  root((新しい機能))", "    利用者", "      困りごと", "      期待", "    価値", "      時間短縮", "      ミス削減", "    実現方法", "      UI", "      データ", "      テスト"
  ], "最初は広く枝を作り、あとから具体化できます。"),
  createMermaidTemplate("mindmap", "知識分類", "知識を分野と具体例に分類する例です。", [
    "mindmap", "  root((知識))", "    データ構造", "      配列", "      木", "      グラフ", "    アルゴリズム", "      探索", "      並べ替え", "    品質", "      テスト", "      レビュー"
  ], "階層構造を使って関連知識を俯瞰できます。")
];
const {
  buildCollectionLocalPlan,
  hasNameCollision,
  sanitizeWindowsName,
  supportsDirectoryPicker,
  uniqueFileName
} = window.MemoNexusExportUtils;
const {
  MAX_ATTACHMENT_TOTAL_BYTES,
  attachmentCapacity,
  buildMemoExportBundle,
  classifyAttachment,
  createKeyedSerialQueue,
  extractAttachmentReferenceIds,
  findAttachmentReference,
  formatAttachmentBytes,
  insertAttachmentReferences,
  normalizeImageBlockAlignment,
  normalizeImageBlockSize,
  prepareAttachmentItems,
  renderImageCaptionMarkdown,
  remapImportedAttachmentReferences,
  resolveImportedAttachmentId,
  replaceImageBlock,
  removeDuplicateFigureIds,
  saveAttachmentAdditionWithRollback,
  serializeImageBlock,
  splitImageBlocks
} = window.MemoNexusAttachmentUtils;
const { figureSourceTypeLabel, hasFigureMetadata, normalizeFigureMetadata, safeFigureSourceUrl } = window.MemoNexusFigureMetadataUtils;
const { normalizeTimeline, serializeTimelineBlock, splitTimelineBlocks, replaceTimelineBlock } = window.MemoNexusTimelineBlockUtils;
const { scanFencedLines } = window.MemoNexusMarkdownFenceUtils;
const { SOURCE_TYPES: SOURCE_TYPE_LABELS, parseSourceDocument, sourceSelectionFromRaw, insertSourceCitation, withSources, safeSourceUrl, extractCitations, sourceDisplayLabel } = window.MemoNexusSourceUtils;
const {
  TAG_COLOR_PALETTE,
  assignRegisteredTag,
  countTagUsage,
  createTagDefinition,
  findTagDefinition,
  mergeTagDefinitions,
  mergeTagDefinitionsFromNotes,
  normalizeTagDefinitions,
  normalizeTagId,
  normalizeTagIds,
  removeMemoTag,
  restrictTagIds,
  searchTagOptions,
  summarizeTagIds,
  tagColorFromId,
  tagColorForId,
  tagNameForId,
  updateTagDefinitionColor
} = window.MemoNexusTags;
const { buildMemoListView } = window.MemoNexusMemoListUtils;
const { buildMarkdownBundleImport, crc32, MAX_IMPORT_ZIP_BYTES, parseStoredZipEntries } = window.MemoNexusMarkdownBundleUtils;
const { attachmentIdsToReplace, buildPortableBackupFiles, importedWins, isPortableBackup, parsePortableBackup } = window.MemoNexusBackupBundleUtils;
const { parseFlaggedMarkdown, serializeNoteForMarkdown, withNormalizedFlag } = window.MemoNexusNoteFlagUtils;
const {
  applyLocalSaveSuccess,
  classifyLocalSaveFailure,
  createLocalSaveState,
  localSaveLabel,
  resolveDisplayedCreatedAt,
  resolveLocalScanState,
  transitionLocalSaveState
} = window.MemoNexusLocalSaveState;
const { createLocalSaveQueue, runLocalScanAfterQueue } = window.MemoNexusLocalSaveQueue;
const {
  cloneSnapshot: cloneNoteSnapshot,
  createNoteSaveFoundation,
  createSaveRequest,
  normalizeRevision: normalizeNoteRevision
} = window.MemoNexusNoteSaveFoundation;
const {
  createCodexThreadSaveCoordinator,
  isCodexThreadSaveRequest,
  mergeStoredCodexThread
} = window.MemoNexusCodexChatUtils;
const {
  guardWrites: guardNoteWrites,
  installStore: installTombstoneStore,
  putTombstones,
  transactionError: noteTransactionError,
  writeAttachments: writeAttachmentsWithTombstoneGuard
} = window.MemoNexusNoteTombstone;
const { parseLocalNote, restoreAttachmentReferences, serializeLocalNote } = window.MemoNexusLocalMarkdown;
const {
  attachmentExtension,
  buildLocalScanAnalysis,
  buildManifest,
  contentHash,
  createLocalConflictResolution,
  deleteLocalConflictResolution,
  hasExternalModification,
  localConflictResolutionFileName,
  localConflictResolutionMatches,
  localConflictResolutionPaths,
  managedMarkdownComparableHash,
  normalizeSyncState,
  parseCollections,
  safeStableNoteFileName,
  serializeCollections
} = window.MemoNexusLocalSyncUtils;
const localFs = window.MemoNexusLocalFsAdapter;
const { openManagedDatabase, runGuardedStartup, startupFailureReason } = window.MemoNexusIndexedDbLifecycle;
const { runManualLocalSave } = window.MemoNexusManualLocalSave;
const {
  compareDateTimes,
  dateTimeAttribute,
  formatDateTimeWithSeconds,
  formatLocalDate,
  formatNoteDateTime,
  formatSaveSuccessTime,
  localDateKey,
  timestampValue,
  validLocalDate
} = window.MemoNexusStatusTimeUtils;
const {
  MAX_WEB_CLIP_IMAGE_BYTES,
  validateWebClipUrl,
  normalizeWebClipComparisonUrl,
  normalizeWebClip,
  buildWebClipMarkdown,
  replaceWebClipImageMarkers,
  webClipImageFailureMarkdown,
  readWebClipFragment,
  isWebClipperVersionCompatible,
  webClipUrlWithoutLaunchMarker
} = window.MemoNexusWebClipUtils;
const { rebuildClipResultForImages } = window.MemoNexusClipResult;
const { createTermRelationCache, extractExplicitTerms, findAutomaticTermMatches, findTermCountMatches, termColor } = window.MemoNexusTermLinkUtils;
const { buildMemoLinkRelationIndex, createMemoLinkRelationCache, parseMemoLinks, resolveMemoLinkTitle, rewriteMemoLinksFromRenameNotification, rewriteResolvedMemoLinks } = window.MemoNexusMemoLinkUtils;
const { openCalculatorMemo } = window.MemoNexusCalculatorLink;
const {
  BODY_FONT_SIZES,
  CODE_FONT_SIZES,
  DEFAULT_FONT_SETTINGS,
  FONT_OPTIONS,
  FONT_SETTINGS_STORAGE_KEY,
  buildFontComparisonUrl,
  comparisonSample,
  effectiveFontSettings,
  fontOption,
  fontWeightRequestsInSettings,
  normalizeFontSettings,
  normalizeNoteFontSettings,
  noteFontSettingsEqual,
  populateFontSelectOptions,
  readFontSelection,
  TITLE_FONT_SIZES,
  withoutFontSelectionParams
} = window.MemoNexusFontSettings;
const { recommendationTarget, recommendFonts } = window.MemoNexusFontRecommendation;
const { createWebFontLoader } = window.MemoNexusWebFontLoader;
const {
  TABLE_PASTE_LIMITS,
  TABLE_FILE_IMPORT_LIMITS,
  validateMixedTablePaste,
  serializeMixedTablePaste,
  insertTablePasteContent,
  addTableColumn,
  addTableRow,
  createTableBlock,
  deleteTableColumn,
  deleteTableRow,
  detectPastedTable,
  insertTableBlock,
  moveTableCell,
  normalizeTableBlock,
  parseCsvTable,
  parseTsvTable,
  serializeDelimitedFile,
  serializeTableFile,
  replaceTableBlock,
  splitTableBlocks,
  tableColumnLabel,
  tableBlockPlainText,
  tableBlockToMarkdown,
  updateTableCell,
  validatePastedTableSize,
  writeTableToClipboard,
  writeTextToClipboard
} = window.MemoNexusTableBlockUtils;
const { chartFileExportName, downloadDelimitedFile, downloadTableFile, tableFileExportName } = window.MemoNexusTableFileExportUtils;
const {
  chartBlockPlainText,
  chartDisplaySeries,
  chartDataTable,
  chartFileRows,
  chartToTsv,
  parseChartBlockLine,
  chartCategoryLabels,
  chartLabelLayout,
  chartDivergingStacks,
  chartStackedTotals,
  comboChartLayout,
  comboAxisRanges,
  formatChartAxisTitle,
  chartSeriesUnit,
  parseChartTsv,
  tableToChartDraft,
  replaceChartTable,
  CHART_SERIES_COLORS,
  chartDatumDescription,
  comboValueAxisLayout,
  comboSeriesKinds,
  groupedBarLayout,
  chartValueLabelLayout,
  chartBarExtent,
  chartValueRange,
  chartValueRatio,
  chartValidationError,
  finiteChartNumber,
  isValidChartNumber,
  chartTextWidth,
  chartValueMaximum,
  chartValueAxisLayout,
  createChartBlock,
  formatChartStackTotal,
  formatChartStackTotalDetail,
  horizontalBarLabel,
  horizontalBarLabelWidth,
  horizontalBarSegments,
  insertChartBlock,
  lineChartPoints,
  lineChartWidth,
  moveChartItem,
  moveChartSeries,
  nonNegativeFiniteNumber,
  normalizeChartBlock,
  PIE_CHART_COLORS,
  pieItemColor,
  pieChartSegments,
  replaceChartBlock,
  resolvePieSeries,
  serializeChartBlock,
  shouldShowStackTotals,
  stackedBarSegments,
  splitChartBlocks
} = window.MemoNexusChartBlockUtils;
const {
  createGeometryBlock,
  normalizeGeometryDiagramForSave,
  insertGeometryBlock,
  replaceGeometryBlock,
  splitGeometryBlocks
} = window.MemoNexusGeometryBlockUtils;
const { createGeometryBlockEditor } = window.MemoNexusGeometryBlockEditor;
const {
  AI_CONNECTION_STATES,
  AI_GENERATION_STATES,
  AI_SETTINGS_STORAGE_KEY,
  DEFAULT_AI_SETTINGS,
  friendlyAiError,
  groupModels,
  isLoopbackBaseUrl,
  normalizeAiSettings,
  resolveSavedAiState,
  withAiProviderSettings
} = window.MemoNexusAiProvider;
const { OllamaAdapter } = window.MemoNexusOllamaAdapter;
const { GeminiAdapter, groupGeminiModels } = window.MemoNexusGeminiAdapter;
const { AI_PROMPTS, aiAppendMarkdown, aiMemoTitle, buildAiMessages } = window.MemoNexusAiPrompts;
const {
  AI_REFERENCE_MODES,
  AI_REFERENCE_MAX_CHARS,
  aiReferenceLabel,
  aiReferenceSnapshot,
  createAiReferenceContext,
  emptyAiReference,
  isAiReferenceWithinLimit
} = window.MemoNexusAiContext;
const {
  selectAllReferenceNotes,
  selectCollectionReferenceNotes
} = window.MemoNexusAiReferenceSelection;
const {
  buildCalloutMarkdown,
  checklistEntries,
  createExplanationCollapsedStateSaver,
  buildExplanationAnchorComment,
  insertExplanationAnchorIntoBody,
  removeExplanationAnchorFromBody,
  hydrateExplanationCardsIntoDom,
  stripExplanationAnchorComments,
  updateChecklistAt
} = window.MemoNexusMarkdownEnhancements;
const { createPopoutGhost, getMemoSyncDecision } = window.MemoNexusPopoutUtils;
const {
  applyLogoAnimationPreviewPose,
  clearLogoAnimationPreviewPose,
  createLogoAnimationController,
  createLogoAnimationPreviewManager,
  createLogoAnimationSettingsSession,
  createTentacleGeometry,
  normalizeLogoAnimation,
  replaceLogoAnimationDom
} = window.MemoNexusLogoAnimationUtils;
const { EDITOR_CARET_REPEAT_DELAY, canPlayEditorCaretAnimation, editorCaretPrefersReducedMotion, normalizeEditorCaretAnimationSettings } = window.MemoNexusEditorCaretAnimationUtils;

// HTML要素を短く取得するための小さなヘルパー。
const $ = (id) => document.getElementById(id);
const popoutMemoId = new URLSearchParams(location.search).get("popout");
const isPopoutWindow = Boolean(popoutMemoId);
const memoSyncChannel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(POPOUT_SYNC_CHANNEL);
const appStartupGuard = $("appStartupGuard");
const appStartupTitle = $("appStartupTitle");
const appStartupMessage = $("appStartupMessage");
const appStartupSafety = $("appStartupSafety");
const appStartupReloadBtn = $("appStartupReloadBtn");

// 画面上のボタンや入力欄をJavaScriptから操作できるように取得します。
const newBtn = $("newBtn");
const todayBtn = $("todayBtn");
const undoBtn = $("undoBtn");
const redoBtn = $("redoBtn");
const backupBtn = $("backupBtn");
const graphBtn = $("graphBtn");
const linkStatsBtn = $("linkStatsBtn");
const settingsBtn = $("settingsBtn");
const deleteBtn = $("deleteBtn");
const collectionsBtn = $("collectionsBtn");
const collectionExplorer = $("collectionExplorer");
const collectionBackdrop = $("collectionBackdrop");
const closeCollectionsBtn = $("closeCollectionsBtn");
const contextPanel = $("contextPanel");
const contextPanelSeparator = $("contextPanelSeparator");
const contextCollectionTab = $("contextCollectionTab");
const contextTagTab = $("contextTagTab");
const contextAiTab = $("contextAiTab");
const contextMemoListTab = $("contextMemoListTab");
const closeContextPanelBtn = $("closeContextPanelBtn");
const memoListCount = $("memoListCount");
const memoSidebar = $("memoSidebar");
const memoPaneBtn = $("memoPaneBtn");
const closeMemoPaneBtn = $("closeMemoPaneBtn");
const cardPaneBtn = $("cardPaneBtn");
const cardPaneButtonLabel = $("cardPaneButtonLabel");
const closeCardPaneBtn = $("closeCardPaneBtn");
const layoutBackdrop = $("layoutBackdrop");
const memoListHeading = $("memoListHeading");
const tagPanel = $("tagPanel");
const tagList = $("tagList");
const tagFilterStatus = $("tagFilterStatus");
const tagPanelStatus = $("tagPanelStatus");
const createTagBtn = $("createTagBtn");
const clearTagFilterBtn = $("clearTagFilterBtn");
const createTagDialog = $("createTagDialog");
const createTagForm = $("createTagForm");
const createTagNameInput = $("createTagNameInput");
const createTagColorPalette = $("createTagColorPalette");
const createTagStatus = $("createTagStatus");
const closeCreateTagDialogBtn = $("closeCreateTagDialogBtn");
const cancelCreateTagBtn = $("cancelCreateTagBtn");
const editTagColorDialog = $("editTagColorDialog");
const editTagColorForm = $("editTagColorForm");
const editTagColorDescription = $("editTagColorDescription");
const editTagColorPalette = $("editTagColorPalette");
const editTagColorStatus = $("editTagColorStatus");
const closeEditTagColorDialogBtn = $("closeEditTagColorDialogBtn");
const cancelEditTagColorBtn = $("cancelEditTagColorBtn");
const addCollectionBtn = $("addCollectionBtn");
const collectionAddMenuBtn = $("collectionAddMenuBtn");
const collectionAddMenu = $("collectionAddMenu");
const collectionTree = $("collectionTree");
const collectionMenu = $("collectionMenu");
const collectionSelectionBar = $("collectionSelectionBar");
const collectionSortSelect = $("collectionSortSelect");
const collectionToast = $("collectionToast");
const collectionMoveDialog = $("collectionMoveDialog");
const collectionMoveTitle = $("collectionMoveTitle");
const collectionMoveSelect = $("collectionMoveSelect");
const closeCollectionMoveBtn = $("closeCollectionMoveBtn");
const cancelCollectionMoveBtn = $("cancelCollectionMoveBtn");
const runCollectionMoveBtn = $("runCollectionMoveBtn");
const importAiInput = $("importAiInput");
const settingsImportMarkdownZipBtn = $("settingsImportMarkdownZipBtn");
const importMarkdownZipInput = $("importMarkdownZipInput");
const backupImportStatus = $("backupImportStatus");
const cancelBackupReadBtn = $("cancelBackupReadBtn");
const backupPreviewDialog = $("backupPreviewDialog");
const backupPreviewContent = $("backupPreviewContent");
const backupPreviewStatus = $("backupPreviewStatus");
const cancelBackupPreviewBtn = $("cancelBackupPreviewBtn");
const confirmBackupPreviewBtn = $("confirmBackupPreviewBtn");
let backupImportSession = 0;
let activeBackupPreview = null;
const backupImportErrors = new WeakSet();
const webClipBtn = $("webClipBtn");
const webClipDialog = $("webClipDialog");
const webClipForm = $("webClipForm");
const closeWebClipBtn = $("closeWebClipBtn");
const cancelWebClipBtn = $("cancelWebClipBtn");
const saveWebClipTextOnlyBtn = $("saveWebClipTextOnlyBtn");
const saveWebClipBtn = $("saveWebClipBtn");
const retryFailedWebClipImagesBtn = $("retryFailedWebClipImagesBtn");
const webClipExistingNoteSection = $("webClipExistingNoteSection");
const webClipExistingNoteSummary = $("webClipExistingNoteSummary");
const webClipExistingNoteSelectRow = $("webClipExistingNoteSelectRow");
const webClipExistingNoteSelect = $("webClipExistingNoteSelect");
const webClipSaveAsUpdate = $("webClipSaveAsUpdate");
const webClipTitle = $("webClipTitle");
const webClipUrl = $("webClipUrl");
const webClipHost = $("webClipHost");
const webClipSelection = $("webClipSelection");
const webClipMode = $("webClipMode");
const webClipModeLockedNote = $("webClipModeLockedNote");
const webClipImagesSection = $("webClipImagesSection");
const webClipImagesCount = $("webClipImagesCount");
const webClipImagesSummary = $("webClipImagesSummary");
const webClipImagesList = $("webClipImagesList");
const selectAllWebClipImagesBtn = $("selectAllWebClipImagesBtn");
const clearAllWebClipImagesBtn = $("clearAllWebClipImagesBtn");
const webClipUserMemo = $("webClipUserMemo");
const webClipUserMemoRow = $("webClipUserMemoRow");
const webClipCapturedAt = $("webClipCapturedAt");
const webClipCollection = $("webClipCollection");
const webClipError = $("webClipError");
const webClipReceivedStatus = $("webClipReceivedStatus");
const webClipReceiveActions = $("webClipReceiveActions");
const webClipReceiveGuidance = $("webClipReceiveGuidance");
const retryWebClipTransferBtn = $("retryWebClipTransferBtn");
const copyWebClipTransferDiagnosticsBtn = $("copyWebClipTransferDiagnosticsBtn");
const settingsImportAiBtn = $("settingsImportAiBtn");
const settingsPasteJsonBtn = $("settingsPasteJsonBtn");
const settingsBackupBtn = $("settingsBackupBtn");
const reloadAppBtn = $("reloadAppBtn");
const settingsDialog = $("settingsDialog");
const closeSettingsBtn = $("closeSettingsBtn");
const themeSelect = $("themeSelect");
const imageBlockSizeSelect = $("imageBlockSizeSelect");
const memoNexusLogo = $("memoNexusLogo");
const memoNexusLivingLogoTemplate = $("memoNexusLivingLogoTemplate");
const memoNexusLegacyLogoTemplate = $("memoNexusLegacyLogoTemplate");
const logoAnimationCards = $("logoAnimationCards");
const resetLogoAnimationBtn = $("resetLogoAnimationBtn");
const applyLogoAnimationBtn = $("applyLogoAnimationBtn");
const logoAnimationSettingStatus = $("logoAnimationSettingStatus");
const LOGO_TENTACLE_CENTER = { x: 22, y: 20 };
const LOGO_TENTACLE_ENDPOINTS = [
  { x: 8, y: 7 },
  { x: 37, y: 6 },
  { x: 38, y: 34 },
  { x: 7, y: 33 }
];

function createLogoAnimationFamilyContent(family) {
  const template = family === "legacy" ? memoNexusLegacyLogoTemplate : memoNexusLivingLogoTemplate;
  if (!template?.content) throw new Error(`Logo template is unavailable: ${family}`);
  return template.content.cloneNode(true);
}

function mountLogoAnimationDom(element, value, controller = null) {
  return replaceLogoAnimationDom(element, value, {
    createContent: createLogoAnimationFamilyContent,
    beforeReplace: () => controller?.setSetting("off")
  });
}

function renderLogoTentaclesFor(element, snapshot) {
  const tentaclePaths = [...(element?.querySelectorAll("[data-logo-tentacle]") || [])];
  const tentacleNodes = [...(element?.querySelectorAll("[data-logo-node]") || [])];
  snapshot.tentacles.forEach((tentacle) => {
    const path = tentaclePaths[tentacle.index];
    const node = tentacleNodes[tentacle.index];
    const base = LOGO_TENTACLE_ENDPOINTS[tentacle.index];
    if (!path || !node || !base) return;
    const geometry = createTentacleGeometry({ center: LOGO_TENTACLE_CENTER, endpoint: base, tentacle });
    path.setAttribute("d", geometry.path);
    path.dataset.logoPhase = tentacle.phase;
    node.setAttribute("cx", String(Number(geometry.endX.toFixed(2))));
    node.setAttribute("cy", String(Number(geometry.endY.toFixed(2))));
    node.dataset.logoPhase = tentacle.phase;
  });
}

mountLogoAnimationDom(memoNexusLogo, "living-nexus");

const logoAnimationController = createLogoAnimationController({
  element: memoNexusLogo,
  windowObject: window,
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (frame) => cancelAnimationFrame(frame),
  initialVisible: document.visibilityState !== "hidden",
  renderMotion: (snapshot) => renderLogoTentaclesFor(memoNexusLogo, snapshot)
});
const logoAnimationSettingsSession = createLogoAnimationSettingsSession();
const logoAnimationPreviewManager = createLogoAnimationPreviewManager({
  createController: ({ setting, target }) => {
    const controller = createLogoAnimationController({
      element: target,
      windowObject: window,
      requestFrame: (callback) => requestAnimationFrame(callback),
      cancelFrame: (frame) => cancelAnimationFrame(frame),
      initialVisible: document.visibilityState !== "hidden",
      renderMotion: (snapshot) => renderLogoTentaclesFor(target, snapshot),
      onStateChange: (state) => {
        if (!state.playing && state.phase === "idle") {
          target.classList.add("is-logo-demo-static");
          applyLogoAnimationPreviewPose(target, setting);
        }
      }
    });
    return {
      setSetting: (...args) => controller.setSetting(...args),
      play: (...args) => {
        target.classList.remove("is-logo-demo-static");
        clearLogoAnimationPreviewPose(target);
        const played = controller.play(...args);
        if (!played) {
          target.classList.add("is-logo-demo-static");
          applyLogoAnimationPreviewPose(target, setting);
        }
        return played;
      }
    };
  },
  onStop: ({ setting, target }) => {
    target.classList.add("is-logo-demo-static");
    applyLogoAnimationPreviewPose(target, setting);
  }
});
const editorCaretAnimationEnabled = $("editorCaretAnimationEnabled");
const editorCaretAnimationDelay = $("editorCaretAnimationDelay");
const editorCaretAnimationReducedMotion = $("editorCaretAnimationReducedMotion");
const editorCaretAnimation = $("editorCaretAnimation");
const storageStatusDetails = $("storageStatusDetails");
const storageEstimateMessage = $("storageEstimateMessage");
const localSaveEnabled = $("localSaveEnabled");
const selectLocalFolderBtn = $("selectLocalFolderBtn");
const reconnectLocalFolderBtn = $("reconnectLocalFolderBtn");
const saveLocalNowBtn = $("saveLocalNowBtn");
const saveLocalQuickBtn = $("saveLocalQuickBtn");
const rescanLocalMarkdownBtn = $("rescanLocalMarkdownBtn");
const restoreFromLocalBtn = $("restoreFromLocalBtn");
const disconnectLocalFolderBtn = $("disconnectLocalFolderBtn");
const localFolderDetails = $("localFolderDetails");
const localFolderStatus = $("localFolderStatus");
const localScanResults = $("localScanResults");
const webClipperSettingsDetails = $("webClipperSettingsDetails");
const globalTitleFontSelect = $("globalTitleFontSelect");
const globalTitleFontSizeSelect = $("globalTitleFontSizeSelect");
const globalBodyFontSelect = $("globalBodyFontSelect");
const globalBodyFontSizeSelect = $("globalBodyFontSizeSelect");
const globalHeadingFontSelect = $("globalHeadingFontSelect");
const globalCodeFontSelect = $("globalCodeFontSelect");
const globalCodeFontSizeSelect = $("globalCodeFontSizeSelect");
const noteFontOverrideEnabled = $("noteFontOverrideEnabled");
const noteFontSettingsGroup = $("noteFontSettingsGroup");
const noteTitleFontSelect = $("noteTitleFontSelect");
const noteTitleFontSizeSelect = $("noteTitleFontSizeSelect");
const noteBodyFontSelect = $("noteBodyFontSelect");
const noteBodyFontSizeSelect = $("noteBodyFontSizeSelect");
const noteHeadingFontSelect = $("noteHeadingFontSelect");
const noteCodeFontSelect = $("noteCodeFontSelect");
const noteCodeFontSizeSelect = $("noteCodeFontSizeSelect");
const fontComparisonSample = $("fontComparisonSample");
const receivedFontSelection = $("receivedFontSelection");
const receivedFontSelectionDetails = $("receivedFontSelectionDetails");
const useReceivedFontBtn = $("useReceivedFontBtn");
const cancelReceivedFontBtn = $("cancelReceivedFontBtn");
const fontSettingsPreview = $("fontSettingsPreview");
const saveFontSettingsBtn = $("saveFontSettingsBtn");
const resetFontSettingsBtn = $("resetFontSettingsBtn");
const fontSettingsStatus = $("fontSettingsStatus");
const fontWebLoadStatus = $("fontWebLoadStatus");
const fontRecommendationForm = $("fontRecommendationForm");
const fontRecommendationDestination = $("fontRecommendationDestination");
const fontRecommendationResults = $("fontRecommendationResults");
const fontCompareButtons = document.querySelectorAll(".font-compare-button");
const jsonImportDialog = $("jsonImportDialog");
const closeJsonImportBtn = $("closeJsonImportBtn");
const cancelJsonImportBtn = $("cancelJsonImportBtn");
const runJsonImportBtn = $("runJsonImportBtn");
const jsonImportText = $("jsonImportText");
const jsonImportError = $("jsonImportError");
const closeGraphBtn = $("closeGraphBtn");
const searchInput = $("searchInput");
const memoTagFilterSelect = $("memoTagFilterSelect");
const clearMemoTagFilterBtn = $("clearMemoTagFilterBtn");
const memoList = $("memoList");
const titleInput = $("titleInput");
const noteExportBtn = $("noteExportBtn");
const reportPreviewBtn = $("reportPreviewBtn");
const reportPreviewMobileBtn = $("reportPreviewMobileBtn");
const reportPreviewBackBtn = $("reportPreviewBackBtn");
const reportPreviewTitle = $("reportPreviewTitle");
const reportPreviewHeading = document.querySelector(".report-preview-heading");
const manageSourcesBtn = $("manageSourcesBtn");
const sourceDialog = $("sourceDialog");
const sourceList = $("sourceList");
const sourceForm = $("sourceForm");
const sourceStatus = $("sourceStatus");
let editingSourceId = null;
let sourceInsertRange = null;
let citationRenderContext = null;
const noteFlagBtn = $("noteFlagBtn");
const popoutMemoBtn = $("popoutMemoBtn");
const popoutBackBtn = $("popoutBackBtn");
const popoutUnavailable = $("popoutUnavailable");
const popoutUnavailableBackBtn = $("popoutUnavailableBackBtn");
const memoSyncNotice = $("memoSyncNotice");
const loadMemoSyncBtn = $("loadMemoSyncBtn");
const noteCreatedAt = $("noteCreatedAt");
const noteUpdatedAt = $("noteUpdatedAt");
const noteTagEditor = $("noteTagEditor");
const noteTagList = $("noteTagList");
const noteTagForm = $("noteTagForm");
const noteTagInput = $("noteTagInput");
const noteTagOptions = $("noteTagOptions");
const noteTagStatus = $("noteTagStatus");
const textStatsBtn = $("textStatsBtn");
const textStatsPopover = $("textStatsPopover");
const textStatsBody = $("textStatsBody");
const closeTextStatsBtn = $("closeTextStatsBtn");
const editor = $("editor");
const mobileAppMenu = $("mobileAppMenu");
const mobileWritingDoneBtn = $("mobileWritingDoneBtn");
const mobileWritingTools = $("mobileWritingTools");
const mobileCalloutTypeSelect = $("mobileCalloutTypeSelect");
const focusNoteTagBtn = $("focusNoteTagBtn");
const insertTableBtn = $("insertTableBtn");
const importTableFileBtn = $("importTableFileBtn");
const tableFileImportInput = $("tableFileImportInput");
const tableFileImportStatus = $("tableFileImportStatus");
const insertGeometryBtn = $("insertGeometryBtn");
const insertChartBtn = $("insertChartBtn");
const calloutTypeSelect = $("calloutTypeSelect");
const insertCalloutBtn = $("insertCalloutBtn");
const toggleHighlightBtn = $("toggleHighlightBtn");
const insertImageBlockBtn = $("insertImageBlockBtn");
const addExplanationBtn = $("addExplanationBtn");
const explanationDialog = $("explanationDialog");
const explanationForm = $("explanationForm");
const explanationTypeSelect = $("explanationTypeSelect");
const explanationBodyInput = $("explanationBodyInput");
const explanationTarget = $("explanationTarget");
const closeExplanationDialogBtn = $("closeExplanationDialogBtn");
const cancelExplanationBtn = $("cancelExplanationBtn");
const calculatorLinkBtn = $("calculatorLinkBtn");
const tableBlockEditors = $("tableBlockEditors");
const geometryBlockEditors = $("geometryBlockEditors");
const chartBlockEditors = $("chartBlockEditors");
const tableAxisDeleteDialog = $("tableAxisDeleteDialog");
const tableAxisDeleteTitle = $("tableAxisDeleteTitle");
const tableAxisDeleteMessage = $("tableAxisDeleteMessage");
const closeTableAxisDeleteBtn = $("closeTableAxisDeleteBtn");
const cancelTableAxisDeleteBtn = $("cancelTableAxisDeleteBtn");
const confirmTableAxisDeleteBtn = $("confirmTableAxisDeleteBtn");
const tablePasteDialog = $("tablePasteDialog");
const tablePasteTitle = $("tablePasteTitle");
const tablePasteSummary = $("tablePasteSummary");
const tablePasteFileName = $("tablePasteFileName");
const tablePasteFormat = $("tablePasteFormat");
const tablePasteWarning = $("tablePasteWarning");
const tablePasteTables = $("tablePasteTables");
const tablePasteHeaderOption = $("tablePasteHeaderOption");
const tablePasteHeaderCheckbox = $("tablePasteHeaderCheckbox");
const closeTablePasteBtn = $("closeTablePasteBtn");
const confirmTablePasteBtn = $("confirmTablePasteBtn");
const pasteTableAsImageBtn = $("pasteTableAsImageBtn");
const pasteTableAsTextBtn = $("pasteTableAsTextBtn");
const cancelTablePasteBtn = $("cancelTablePasteBtn");
const editorCard = document.querySelector(".editor-card");
const workspace = document.querySelector(".workspace");
const editorCardSeparator = $("editorCardSeparator");
const appHeader = document.querySelector(".app-header");
const preview = $("preview");
const previewCard = $("previewCard");
let reportPreviewOrigin = null;
let reportPrintState = null;
let attachmentRenderPromise = Promise.resolve();
const saveStatus = $("saveStatus");
const browserSaveStatusBtn = $("browserSaveStatusBtn");
const localSaveStatusBtn = $("localSaveStatusBtn");
const browserSaveSuccessTime = $("browserSaveSuccessTime");
const localSaveSuccessTime = $("localSaveSuccessTime");
const combinedSaveStatusBtn = $("combinedSaveStatusBtn");
const browserSavePopover = $("browserSavePopover");
const localSavePopover = $("localSavePopover");
const combinedSavePopover = $("combinedSavePopover");
const browserSavePopoverBody = $("browserSavePopoverBody");
const localSavePopoverBody = $("localSavePopoverBody");
const combinedSavePopoverBody = $("combinedSavePopoverBody");
const deleteUndoNotice = $("deleteUndoNotice");
const appVersionDisplays = document.querySelectorAll(".app-version");
const storageWarning = $("storageWarning");
const relatedToggleBtn = $("relatedToggleBtn");
const relatedCount = $("relatedCount");
const relatedBackdrop = $("relatedBackdrop");
const auxiliaryPanel = $("auxiliaryPanel");
const closeRelatedPanelBtn = $("closeRelatedPanelBtn");
const relatedLimitNotice = $("relatedLimitNotice");
const relatedList = $("relatedList");
const discoveryPanel = $("discoveryPanel");
const linkStatsPanel = $("linkStatsPanel");
const graphDialog = $("graphDialog");
const graphCanvas = $("graphCanvas");
const attachmentSection = $("attachmentSection");
const attachmentCount = $("attachmentCount");
const attachmentUsage = $("attachmentUsage");
const attachmentStatus = $("attachmentStatus");
const attachmentDropZone = $("attachmentDropZone");
const attachmentList = $("attachmentList");
const addAttachmentBtn = $("addAttachmentBtn");
const attachmentInput = $("attachmentInput");
const imagePreviewDialog = $("imagePreviewDialog");
const imagePreviewTitle = $("imagePreviewTitle");
const imagePreview = $("imagePreview");
const closeImagePreviewBtn = $("closeImagePreviewBtn");
const imageBlockInput = $("imageBlockInput");
const exportDialog = $("exportDialog");
const exportDialogTitle = $("exportDialogTitle");
const exportDescription = $("exportDescription");
const exportLocalNameRow = $("exportLocalNameRow");
const exportLocalName = $("exportLocalName");
const exportStatus = $("exportStatus");
const exportFailures = $("exportFailures");
const closeExportBtn = $("closeExportBtn");
const cancelExportBtn = $("cancelExportBtn");
const downloadExportBtn = $("downloadExportBtn");
const localExportBtn = $("localExportBtn");
const syntaxGuideBtn = $("syntaxGuideBtn");
const syntaxGuideDialog = $("syntaxGuideDialog");
const closeSyntaxGuideBtn = $("closeSyntaxGuideBtn");
const syntaxGuideBody = $("syntaxGuideBody");
const syntaxGuideStatus = $("syntaxGuideStatus");
const mermaidTemplateDialog = $("mermaidTemplateDialog");
const mermaidTemplateTitle = $("mermaidTemplateTitle");
const closeMermaidTemplateBtn = $("closeMermaidTemplateBtn");
const mermaidTemplateBody = $("mermaidTemplateBody");
const mermaidTemplateStatus = $("mermaidTemplateStatus");
const aiRobotBtn = $("aiRobotBtn");
const aiRobotStatus = $("aiRobotStatus");
const aiBackdrop = $("aiBackdrop");
const aiPanel = $("aiPanel");
const closeAiPanelBtn = $("closeAiPanelBtn");
const aiConnectionBadge = $("aiConnectionBadge");
const aiActiveModel = $("aiActiveModel");
const aiTargetSelect = $("aiTargetSelect");
const aiTargetPreview = $("aiTargetPreview");
const aiChatModeTitle = $("aiChatModeTitle");
const aiReferenceBadge = $("aiReferenceBadge");
const aiClearReferenceBtn = $("aiClearReferenceBtn");
const aiSpecifiedNotePicker = $("aiSpecifiedNotePicker");
const aiSpecifiedNoteSearch = $("aiSpecifiedNoteSearch");
const aiSpecifiedNoteList = $("aiSpecifiedNoteList");
const aiCollectionPicker = $("aiCollectionPicker");
const aiCollectionSearch = $("aiCollectionSearch");
const aiCollectionList = $("aiCollectionList");
const aiChatHistory = $("aiChatHistory");
const aiPurposeSelect = $("aiPurposeSelect");
const aiTranslationRow = $("aiTranslationRow");
const aiTranslationSelect = $("aiTranslationSelect");
const aiInstructionInput = $("aiInstructionInput");
const aiSendBtn = $("aiSendBtn");
const aiStopBtn = $("aiStopBtn");
const aiGenerationStatus = $("aiGenerationStatus");
const aiAnswer = $("aiAnswer");
const aiCopyBtn = $("aiCopyBtn");
const aiAppendBtn = $("aiAppendBtn");
const aiSaveNewBtn = $("aiSaveNewBtn");
const aiSummarizeNoteBtn = $("aiSummarizeNoteBtn");
const aiSendSelectionBtn = $("aiSendSelectionBtn");
const aiEnabledInput = $("aiEnabledInput");
const aiProviderSelect = $("aiProviderSelect");
const aiProviderDescription = $("aiProviderDescription");
const aiBaseUrlField = $("aiBaseUrlField");
const aiBaseUrlInput = $("aiBaseUrlInput");
const aiExternalUrlWarning = $("aiExternalUrlWarning");
const aiGeminiApiKeyField = $("aiGeminiApiKeyField");
const aiGeminiApiKeyInput = $("aiGeminiApiKeyInput");
const aiGeminiPrivacyNote = $("aiGeminiPrivacyNote");
const aiCheckConnectionBtn = $("aiCheckConnectionBtn");
const aiRefreshModelsBtn = $("aiRefreshModelsBtn");
const aiSettingsConnectionStatus = $("aiSettingsConnectionStatus");
const aiModelSelect = $("aiModelSelect");
const aiModelHelp = $("aiModelHelp");
const aiTimeoutInput = $("aiTimeoutInput");
const aiSystemInstructionInput = $("aiSystemInstructionInput");
const aiSaveSettingsBtn = $("aiSaveSettingsBtn");

// アプリ全体で共有する状態。
// notesはIndexedDBから読み込んだメモ一覧のメモリ上コピーです。
let db;
let dbConnectionClosedForUpgrade = false;
let notes = [];
let collections = [];
let currentId = null;
let saveTimer = null;
let scheduledSaveNoteId = null;
let pendingMemoSync = null;
let memoSyncMessageTail = Promise.resolve();
let isLocalMemoDirty = false;
let localDirtyMemoId = null;
// 未保存の編集中状態はnotes配列と同じオブジェクトを共有し、入力時の全体cloneを避けます。
// IndexedDBへ渡す固定snapshotはenqueueNoteSave()またはbatch開始時にだけ作成します。
const noteLiveDrafts = new Map();
// Persisted CAS baseline is separate from the foundation's local edit counter.
const noteSaveBases = new Map();
const noteStoredSnapshots = new WeakMap();
const noteConflictStates = new Map();
const noteConflictAttempts = new Map();
const noteConflictResolutions = new Map();
const noteConflictStore = window.MemoNexusNoteConflictStore;
const noteConflictOwnerId = (() => {
  try {
    const state = history.state && typeof history.state === "object" ? history.state : {};
    const id = typeof state.memoConflictOwner === "string" ? state.memoConflictOwner : crypto.randomUUID();
    history.replaceState({ ...state, memoConflictOwner: id }, "");
    return id;
  } catch { return crypto.randomUUID(); }
})();
let noteConflictUi = null;
let noteConflictRenderSequence = 0;
let deletedDraftSelection = null;
let webClipDraftSelection = null;
const failedDeletedDraftRecoveries = new Map();
// 入力時は解析せず変更前本文の参照だけを保持し、リンク増加判定は保存成功側で行います。
const noteSaveBeforeBodies = new Map();
const noteSaveUiChanges = new Map();
const memoLinkRenameSaveTasks = new Map();
const processedMemoLinkRenameSyncIds = new Set();
const pendingMemoLinkRenameSyncs = new Map();
const memoLinkRenameSyncIntents = new Map();
const memoLinkRenameSyncNoteTails = new Map();
const permanentDeletionCleanupTasks = new Map();
let lastDiscovery = "";
let linkStatsVisible = false;
const termRelationCache = createTermRelationCache();
const memoLinkRelationCache = createMemoLinkRelationCache();
let previewAutomaticTerms = [];
let saveStatusState = "unknown";
const confirmedSaveRevisions = new Map();
let saveStatusTime = null;
let saveStatusNotice = "";
let activeSaveStatusPopoverButton = null;
let localDirectoryHandle = null;
let localSaveTargetGeneration = 0;
let localTargetOperationEpoch = 0;
let localFolderSelectionEpoch = 0;
let localFolderInitEpoch = 0;
let localSavePermissionApprovedGeneration = -1;
let localSaveAttemptEpoch = 0;
let localSaveOutcomeUnknown = false;
let localSaveConfigVerified = false;
let localLegacyRecoveryHandle = null;
let localFolderSelectionInProgress = false;
let localSaveSettings = { enabled: false };
let localSaveState = createLocalSaveState();
let localSyncState = normalizeSyncState();
let localScanCandidates = [];
let suppressLocalSaveQueue = false;
let localWorkspaceChangeVersion = 0;
const localConflictResolutions = new Map();
let localPendingExclusions = new Set();
let localSaveTargetBinding = null;
const localSaveQueue = createLocalSaveQueue((reason) => performLocalWorkspaceSave(reason), 420);
const noteSaveFoundation = createNoteSaveFoundation({
  writeSnapshot: (snapshot, request) => isCodexThreadSaveRequest(request)
    ? noteSaveFoundation.runExclusive([snapshot.noteId], () => codexThreadSaveCoordinator.isCurrentRequest(request)
      ? putCodexThreadSnapshot(snapshot).then((result) => {
        codexThreadSaveCoordinator.markPersisted(request);
        return result;
      })
      : Promise.resolve(snapshot))
    : putNote(snapshot, { preserveStoredCodexThread: true, expectedBase: noteSaveBases.get(snapshot.id),
      conflictRequestId: noteConflictAttemptId(snapshot), resolveRequestId: noteConflictResolutions.get(snapshot.id) }),
  onStateChange: handleNoteSaveStateChange,
  onSaveSuccess: (request, state, context) => isCodexThreadSaveRequest(request)
    ? handleCodexThreadSaveSuccess(request, state)
    : handleNoteSaveSuccess(request, state, context),
  onSaveError: (request, error, state, context) => isCodexThreadSaveRequest(request)
    ? handleCodexThreadSaveError(request, error, state)
    : handleNoteSaveError(request, error, state, context)
});
const codexThreadSaveCoordinator = createCodexThreadSaveCoordinator({ foundation: noteSaveFoundation, createSaveRequest });
const draftMirrorScheduler = MemoNexusDraftMirror.createDraftMirrorScheduler({
  delay: DRAFT_MIRROR_DEBOUNCE_MS,
  getCurrentNoteId: () => currentId,
  onFlush: saveCurrentDraftMirror
});
globalThis.MemoNexusDraftMirrorScheduler = draftMirrorScheduler;
// 連続入力では途中状態を描画せず、入力が止まった時点の派生UIだけを反映します。
// rAF/throttleは入力継続中にも再描画するため、末尾1回へ集約できるtrailing debounceを使います。
const typingDerivedUiScheduler = MemoNexusTypingDerivedUi.createTypingDerivedUiScheduler({
  delay: TYPING_DERIVED_UI_DEBOUNCE_MS,
  getCurrentNoteId: () => currentId,
  onFlush: renderTypingDerivedUi
});
globalThis.MemoNexusTypingDerivedUiScheduler = typingDerivedUiScheduler;
const typingPerformance = globalThis.MemoNexusTypingPerformance;
const typingPerformanceEnabled = typingPerformance?.isEnabled() === true;
let noteFlagAnimationToken = 0;
let mermaidConfiguredTheme = null;
let mermaidRenderGeneration = 0;
let mermaidRenderQueue = Promise.resolve();
let mermaidSvgRenderSequence = 0;
let undoStack = [];
let redoStack = [];
let lastUndoSnapshotAt = 0;
let deletedNoteSnapshot = null;
let selectedCollectionId = null;
let selectedTagFilter = null;
let registeredTags = [];
let selectedCreateTagColor = tagColorFromId("");
let createTagColorManuallySelected = false;
let editingTagColorId = null;
let selectedEditTagColor = null;
let editTagColorReturnFocus = null;
let collectionSortOrder = "newest";
let expandedCollectionIds = new Set([UNCLASSIFIED_COLLECTION_ID]);
let selectedMemoIds = new Set();
let selectionAnchorId = null;
let pendingMoveMemoIds = [];
let pendingMoveCollectionId = null;
let collectionToastTimer = null;
let webClipReceiverReady = false;
const webClipTransferLifecycle = window.MemoNexusClipperTransferLifecycle;
const WEB_CLIP_TRANSFER_TYPES = webClipTransferLifecycle?.TRANSFER_MESSAGE_TYPES || {};
const WEB_CLIP_TRANSFER_RESPONSE_TIMEOUT_MS = 8000;
let pendingWebClipTransferId = readInitialWebClipTransferId();
let pendingWebClipTransferState = pendingWebClipTransferId ? "receiver_waiting" : "idle";
let pendingWebClipTransferErrorCode = "";
let pendingWebClipTransferDiagnostics = {};
let webClipTransferResponseTimer = 0;
const completedWebClipTransferIds = new Set();
let pendingWebClipImages = [];
let pendingWebClipOmittedImageCount = 0;
let pendingWebClipDiagnostics = {};
let pendingWebClipMatches = [];
let webClipSaveInProgress = false;
let webClipImageRetryInProgress = false;
let activeWebClipImageRetry = null;
let webClipDialogSessionId = 0;
let pendingWebClipReceiveError = "";
let pendingWebClipCompatibilityWarning = "";
let pendingWebClipFromExtension = false;
const WEB_CLIPPER_RECEIPT_STORAGE_KEY = "memoNexusWebClipperLastReceipt";
let editingCollectionId = null;
let draggedCollectionId = null;
let draggedMemoIds = [];
let pendingExport = null;
let syntaxGuideRendered = false;
const syntaxGuideCopyTimers = new WeakMap();
let pendingExplanation = null;
let editorSelectionRangeSnapshot = null;
let pendingExplanationSelection = null;
const tableCopyStatusTimers = new WeakMap();
const tableFileExportButtons = new WeakSet();
const chartFileExportButtons = new WeakSet();
let activeTableCell = null;
const tableAxisSelections = new Map();
let pendingTableAxisDeletion = null;
let pendingTablePaste = null;
let preparedTableFileImport = null;
let tableFileImportRequestId = 0;
let tableFileImportReading = false;
let mermaidTemplateTrigger = null;
let currentAttachments = [];
let imageBlockSize = "medium";
let logoAnimationSetting = "living-nexus";
let editorCaretAnimationSettings = normalizeEditorCaretAnimationSettings(null);
let editorCaretIdleTimer = null;
let editorCaretAnimationTimer = null;
let editorCaretAnimationRequestId = 0;
let editorCaretAnimationActive = false;
let editorCaretCompositionActive = false;
let editorCompositionNoteId = null;
let titleCompositionNoteId = null;
let compositionUndoSnapshot = null;
let completedComposition = null;
const noteCompositionWaiters = new Map();
let tableEditorCompositionNoteId = null;
let pendingImageBlockTarget = null;
let pendingImageInsertTarget = null;
let attachmentRenderToken = 0;
let attachmentObjectUrls = new Map();
let pdfObjectUrls = new Map();
let pdfObjectUrlTimers = new Map();
let layoutMode = "wide";
let mobileCardOpen = false;
let compactCardVisible = true;
let mobileWritingModeNoteId = null;
let mobileEditorContext = null;
let mobileWritingPreviousContextPanelOpen = null;
let suppressMobileWritingModeFocus = false;
let contextPanelTab = "collection";
let contextPanelOpen = true;
let contextPanelUserClosed = false;
let layoutResizeWidths = { editorWidth: null, contextPanelWidth: 340 };
let appliedLayoutResizeWidths = { editorWidth: null, contextPanelWidth: 340 };
let activeLayoutResize = null;
let layoutResizeAnimationFrame = 0;
let globalFontSettings = { ...DEFAULT_FONT_SETTINGS };
let fontSettingsDraft = null;
let pendingFontSelection = null;
let fontSelectionMessage = "";
const webFontLoader = createWebFontLoader({
  fontLookup: fontOption,
  onStateChange: renderWebFontLoadStatus
});
let aiSettings = { ...DEFAULT_AI_SETTINGS };
let aiSettingsDraft = { ...DEFAULT_AI_SETTINGS };
let aiModels = [];
let aiModelsEndpoint = "";
let aiVerifiedModelId = "";
let aiDraftConnection = AI_CONNECTION_STATES.UNCHECKED;
let aiDraftConnectionMessage = "";
let aiConnectionRequestId = 0;
let aiConnectionAbortController = null;
let aiSettingsSessionId = 0;
let aiAbortController = null;
let aiAssistantState = {
  panelOpen: false,
  connection: AI_CONNECTION_STATES.UNCHECKED,
  generation: AI_GENERATION_STATES.DISABLED,
  answer: "",
  error: "",
  requestId: 0,
  requestNoteId: null,
  requestNoteTitle: "",
  requestPurpose: "question",
  referenceMode: AI_REFERENCE_MODES.NONE,
  reference: emptyAiReference(),
  selectedTextSnapshot: null,
  specifiedNoteId: null,
  collectionId: null,
  history: []
};
let pendingAiTextSelection = null;
const enqueueAttachmentAddition = createKeyedSerialQueue();
const pendingAttachmentAdditions = new Map();

function showStartupGuard({ title, message, failure = false, reload = false, busy = true }) {
  if (!appStartupGuard) return;
  document.body.classList.add("app-starting");
  appStartupGuard.hidden = false;
  appStartupGuard.setAttribute("aria-busy", String(busy));
  appStartupTitle.textContent = title;
  appStartupMessage.textContent = message;
  appStartupSafety.hidden = !failure;
  appStartupReloadBtn.hidden = !reload;
}

function hideStartupGuard() {
  if (!appStartupGuard || dbConnectionClosedForUpgrade) return false;
  appStartupGuard.hidden = true;
  appStartupGuard.setAttribute("aria-busy", "false");
  document.body.classList.remove("app-starting");
  return true;
}

function handleStartupReady() {
  if (!hideStartupGuard() || isPopoutWindow) return;
  scheduleInitialLogoAnimation();
}

function showStartupLoading() {
  showStartupGuard({
    title: "メモを読み込んでいます",
    message: "ブラウザ内の保存データを安全に確認しています。"
  });
}

function showDatabaseBlocked() {
  showStartupGuard({
    title: "更新の準備をしています",
    message: "別のMemo Nexusタブを閉じると更新を続行します"
  });
}

function handleDatabaseVersionChange() {
  globalThis.MemoNexusTypingDerivedUiScheduler?.cancelAll();
  if (typingPerformanceEnabled) typingPerformance.discardTransient();
  try {
    applyCurrentEditorDraft(currentNote());
    forceFlushDraftMirror();
  } catch (error) {
    console.warn("Draft mirror before database upgrade failed", error);
  }
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    scheduledSaveNoteId = null;
  }
  dbConnectionClosedForUpgrade = true;
  saveStatusState = "error";
  saveStatusNotice = "保存接続を閉じました";
  renderSaveStatus();
  showStartupGuard({
    title: "再読み込みが必要です",
    message: "新しい版を開くため保存接続を閉じました。再読み込みしてください",
    reload: true,
    busy: false
  });
}

const startupResilience = globalThis.MemoNexusStartupResilience;
const startupJournal = startupResilience.createJournal();
let startupRecoverySnapshot = null;
let startupRecoveryActive = false;
async function startupStage(name, action, deadline = startupResilience.LIMITS.read) {
  const startedAt = performance.now();
  const controller = new AbortController();
  startupJournal.record(name, "start");
  if (appStartupMessage) appStartupMessage.textContent = "処理中: " + name;
  try {
    const value = await startupResilience.withDeadline(() => action(controller.signal), deadline, name);
    startupJournal.record(name, "complete", performance.now() - startedAt);
    return value;
  } catch (error) {
    controller.abort(error);
    startupJournal.record(name, error?.code === "STARTUP_TIMEOUT" ? "timeout" : "error", performance.now() - startedAt);
    throw error;
  }
}
function captureStartupRecoverySnapshot() {
  startupRecoverySnapshot = {
    notes: startupResilience.snapshot(notes),
    collections: startupResilience.snapshot(collections)
  };
}
function showStartupFailure(error) {
  console.error("Memo Nexus startup failed", error?.code || error?.name || "unknown");
  if (startupRecoverySnapshot && !dbConnectionClosedForUpgrade) {
    startupRecoveryActive = true;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    scheduledSaveNoteId = null;
    globalThis.MemoNexusTypingDerivedUiScheduler?.cancelAll();
    localSavePermissionApprovedGeneration = -1;
    ++localFolderInitEpoch; // Invalidate any delayed permission/config callback.
    startupJournal.record("recovery", "readonly");
    showStartupGuard({
      title: "読み取り専用の緊急復旧",
      message: "通常起動を完了できません。新しい編集・保存・同期は停止しています。すでに開始した処理の結果は未確認の場合があります。ブラウザのサイトデータを削除しないでください。",
      failure: true, reload: true, busy: false
    });
    startupResilience.openRecoveryScreen({
      document, guard: appStartupGuard, notes: startupRecoverySnapshot.notes,
      collections: startupRecoverySnapshot.collections, db,
      getDraft: () => localStorage.getItem(DRAFT_STORAGE_KEY),
      journal: startupJournal, reason: error?.stage || error?.code || error?.name || "UNKNOWN"
    });
    return;
  }
  showStartupGuard({
    title: "メモを読み込めませんでした",
    message: startupFailureReason(error),
    failure: true,
    reload: true,
    busy: false
  });
}

function mountContextPanel() {
  if (!contextPanel) return;
  contextPanel.append(collectionExplorer, tagPanel, aiPanel, memoSidebar);
  setContextPanelTab("collection", { focus: false });
}

// ページ読み込み後、すぐにアプリを起動します。
if (!isPopoutWindow) mountContextPanel();
appStartupReloadBtn?.addEventListener("click", () => location.reload());
void runGuardedStartup({
  start: init,
  onLoading: showStartupLoading,
  onReady: handleStartupReady,
  onFailure: showStartupFailure
});
memoSyncChannel?.addEventListener("message", (event) => {
  memoSyncMessageTail = memoSyncMessageTail
    .then(() => handleMemoSyncMessage(event.data))
    .catch((error) => console.warn("Memo sync failed", error));
});

// 起動処理。DBを開き、初期メモを用意し、今日メモを開いて即入力できる状態にします。
async function init() {
  console.log(`Memo Nexus v${APP_VERSION} "${APP_LABEL}" (${APP_BUILD})`);
  console.log("Memo Nexus URL:", location.href);
  appVersionDisplays.forEach((element) => {
    element.textContent = `v${APP_VERSION} "${APP_LABEL}"`;
  });
  restoreTheme();
  restoreLogoAnimationSetting();
  restoreEditorCaretAnimationSettings();
  if (isPopoutWindow) document.body.classList.add("popout-window");
  if (isPopoutWindow) {
    await initPopout();
    return;
  }
  restoreImageBlockSize();
  restoreCollectionSortOrder();
  restoreGlobalFontSettings();
  restoreAiSettings();
  consumeReturnedFontSelection();
  initializeResponsiveLayout();
  renderAiSettings();
  renderAiUi();

  const localStorageAvailable = checkLocalStorageAvailable();
  db = await startupStage("openDb", () => openDb(), startupResilience.LIMITS.openDb);
  // Capture readable notes before any optional collection initialization can stall.
  notes = await startupStage("getAllNotes", () => getAllNotes());
  captureStartupRecoverySnapshot();
  collections = await startupStage("getAllCollections", () => getAllCollections());
  captureStartupRecoverySnapshot();
  await startupStage("ensureInitialCollections", ensureInitialCollections, startupResilience.LIMITS.write);
  notes.forEach((note) => registerNoteSaveState(note));
  await startupStage("migrateLegacyNotes", () => migrateLegacyNotesToUnclassified(), startupResilience.LIMITS.write);
  notes = await startupStage("getAllNotesAfterMigration", () => getAllNotes());
  captureStartupRecoverySnapshot();
  console.log("IndexedDB notes count:", notes.length);
  warnIfStorageRisky(localStorageAvailable, notes.length);
  const restoredDraftId = await startupStage("restoreCurrentDraftMirror", restoreCurrentDraftMirror, startupResilience.LIMITS.write);
  if (restoredDraftId) {
    notes = await startupStage("getAllNotesAfterDraft", () => getAllNotes());
  }
  await startupStage("ensureStartupNotes", ensureStartupNotes, startupResilience.LIMITS.write);
  captureStartupRecoverySnapshot();
  await startupStage("synchronizeRegisteredTags", (signal) => synchronizeRegisteredTagsForNotes({ signal }), startupResilience.LIMITS.tags);
  validatePendingFontSelectionMemo();
  renderAll();
  const returnedNote = pendingFontSelection?.memoId && notes.find((note) => note.id === pendingFontSelection.memoId);
  const restoredNote = restoredDraftId && notes.find((note) => note.id === restoredDraftId);
  openNote(returnedNote?.id || restoredNote?.id || getTodayNote().id);
  // File System Access is optional. It must never gate readable IndexedDB data.
  startLocalFolderInitialization();
  if (restoredNote && !returnedNote) {
    setSaveStatusNotice("前回の編集中メモを復元しました");
  }
  if (pendingFontSelection || fontSelectionMessage) {
    await openSettingsDialog();
  }
  webClipReceiverReady = true;
  const webClipLaunchRequested = new URLSearchParams(location.search).has("web-clip");
  const webClipFragment = consumeWebClipFragment();
  try {
    if (webClipLaunchRequested || webClipFragment.present) {
      if (webClipFragment.clip) recordWebClipperReceipt(null, webClipFragment.clip);
      if (webClipFragment.transferId) setPendingWebClipTransferState("receiver_waiting");
      else if (webClipFragment.errorCode) setPendingWebClipTransferState("error", webClipFragment.errorCode);
      openWebClipDialog(webClipFragment.clip, webClipFragment.error, { preserveTransferState: Boolean(webClipFragment.transferId || webClipFragment.errorCode) });
      if (webClipFragment.transferId) postWebClipReceiverReady();
    }
  } finally {
    if (webClipLaunchRequested) consumeWebClipLaunchMarker();
  }
  notifyWebClipOpenerReady();
  if (!settingsDialog.open) {
    titleInput.focus();
    titleInput.select();
  }
}

// localStorageへ試し書きし、現在の保存領域で利用できるかを確認します。
function checkLocalStorageAvailable() {
  try {
    const key = "memo-nexus-storage-test";
    localStorage.setItem(key, "1");
    localStorage.removeItem(key);
    return true;
  } catch (error) {
    console.warn("localStorage unavailable", error);
    return false;
  }
}

// 保存領域が分かれている可能性を断定せず、必要な場合だけ画面上へ注意を表示します。
function warnIfStorageRisky(localStorageAvailable, noteCount) {
  if (!storageWarning) return;

  if (!localStorageAvailable) {
    storageWarning.textContent = "保存注意: この環境ではドラフト退避を利用できません。プライベートブラウズ、別タブグループ、ホーム画面版とSafari版の違いにより、メモが残らない・別保存になる場合があります。通常ブラウズ、または同じホーム画面アイコンから開いて使ってください。";
    storageWarning.hidden = false;
    storageWarning.classList.add("storage-warning-strong");
    return;
  }

  if (noteCount <= 1) {
    storageWarning.textContent = "保存注意：プライベートブラウズで開いている可能性があります。\n通常ブラウズ側のメモとは別に保存される場合があります。\nいつもと同じ開き方で開き直してください。";
    storageWarning.hidden = false;
    storageWarning.classList.remove("storage-warning-strong");
    return;
  }

  storageWarning.hidden = true;
  storageWarning.textContent = "";
  storageWarning.classList.remove("storage-warning-strong");
}

function restoreTheme() {
  let savedTheme = "light";
  try {
    const storedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    if (storedTheme === "dark" || storedTheme === "light") {
      savedTheme = storedTheme;
    }
  } catch (error) {
    console.warn("Theme restore failed", error);
  }

  applyTheme(savedTheme);
}

function currentTheme() {
  return document.body.classList.contains("dark") ? "dark" : "light";
}

function applyTheme(theme) {
  const nextTheme = theme === "dark" ? "dark" : "light";
  document.body.classList.toggle("dark", nextTheme === "dark");
  if (themeSelect) {
    themeSelect.value = nextTheme;
  }
}

function saveTheme(theme) {
  const nextTheme = theme === "dark" ? "dark" : "light";
  const previousTheme = currentTheme();
  applyTheme(nextTheme);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  } catch (error) {
    console.warn("Theme save failed", error);
  }
  if (nextTheme !== previousTheme) renderPreview();
}

function restoreImageBlockSize() {
  let savedSize = "medium";
  try {
    savedSize = normalizeImageBlockSize(localStorage.getItem(IMAGE_BLOCK_SIZE_STORAGE_KEY));
  } catch (error) {
    console.warn("Image block size restore failed", error);
  }
  applyImageBlockSize(savedSize);
}

function applyImageBlockSize(value) {
  imageBlockSize = normalizeImageBlockSize(value);
  if (imageBlockSizeSelect) imageBlockSizeSelect.value = imageBlockSize;
  if (preview) preview.dataset.imageSize = imageBlockSize;
}

function saveImageBlockSize(value) {
  applyImageBlockSize(value);
  try {
    localStorage.setItem(IMAGE_BLOCK_SIZE_STORAGE_KEY, imageBlockSize);
  } catch (error) {
    console.warn("Image block size save failed", error);
  }
  renderPreview();
}

function normalizeCollectionSortOrder(value) {
  return value === "oldest" ? "oldest" : "newest";
}

function applyCollectionSortOrder(value) {
  collectionSortOrder = normalizeCollectionSortOrder(value);
  if (collectionSortSelect) collectionSortSelect.value = collectionSortOrder;
}

function restoreCollectionSortOrder() {
  let savedOrder = "newest";
  try {
    savedOrder = normalizeCollectionSortOrder(localStorage.getItem(COLLECTION_SORT_STORAGE_KEY));
  } catch (error) {
    console.warn("Collection sort restore failed", error);
  }
  applyCollectionSortOrder(savedOrder);
}

function saveCollectionSortOrder(value) {
  applyCollectionSortOrder(value);
  try {
    localStorage.setItem(COLLECTION_SORT_STORAGE_KEY, collectionSortOrder);
  } catch (error) {
    console.warn("Collection sort save failed", error);
  }
  renderCollectionExplorer();
}

function layoutModeForWidth(width) {
  if (width < 720) return "mobile";
  if (width < 1040) return "compact";
  return "wide";
}

function restoreLayoutResizeWidths() {
  try {
    const saved = window.MemoNexusLayoutResizeUtils.parseLayoutWidths(localStorage.getItem(LAYOUT_RESIZE_STORAGE_KEY));
    layoutResizeWidths = {
      editorWidth: saved.editorWidth ?? null,
      contextPanelWidth: saved.contextPanelWidth ?? window.MemoNexusLayoutResizeUtils.DEFAULT_CONTEXT_PANEL_WIDTH
    };
  } catch (error) {
    console.warn("Layout width restore failed", error);
  }
}

function persistLayoutResizeWidths(kind) {
  layoutResizeWidths = window.MemoNexusLayoutResizeUtils.commitLayoutWidthsForKind(
    layoutResizeWidths,
    appliedLayoutResizeWidths,
    kind
  );
  try {
    localStorage.setItem(LAYOUT_RESIZE_STORAGE_KEY, JSON.stringify(layoutResizeWidths));
  } catch (error) {
    console.warn("Layout width save failed", error);
  }
}

function horizontalPadding(element) {
  if (!element) return 0;
  const style = getComputedStyle(element);
  return (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
}

function currentEditorWidthRange() {
  return window.MemoNexusLayoutResizeUtils.calculateEditorRange(
    workspace?.clientWidth || 0,
    horizontalPadding(workspace),
    16
  );
}

function currentContextPanelWidthRange() {
  const workspaceMinimumWidth = window.MemoNexusLayoutResizeUtils.EDITOR_MIN_WIDTH
    + window.MemoNexusLayoutResizeUtils.CARD_MIN_WIDTH
    + horizontalPadding(workspace)
    + 16;
  return window.MemoNexusLayoutResizeUtils.calculateContextPanelRange(
    document.body.clientWidth,
    workspaceMinimumWidth
  );
}

function updateSeparatorValue(separator, value, range) {
  if (!separator || !Number.isFinite(value)) return;
  separator.setAttribute("aria-valuemin", String(Math.round(range.minimum)));
  separator.setAttribute("aria-valuemax", String(Math.round(range.maximum)));
  separator.setAttribute("aria-valuenow", String(Math.round(value)));
}

function updateLayoutSeparatorAvailability() {
  const wideActive = layoutMode === "wide" && !isPopoutWindow;
  const states = [
    [editorCardSeparator, wideActive],
    [contextPanelSeparator, wideActive && contextPanelOpen]
  ];
  states.forEach(([separator, active]) => {
    if (!separator) return;
    separator.tabIndex = active ? 0 : -1;
    separator.setAttribute("aria-disabled", String(!active));
  });
}

function applyWideLayoutResizeWidths() {
  updateLayoutSeparatorAvailability();
  if (layoutMode !== "wide" || isPopoutWindow || !workspace) return;

  const resizeUtils = window.MemoNexusLayoutResizeUtils;
  const contextRange = currentContextPanelWidthRange();
  const requestedContextWidth = layoutResizeWidths.contextPanelWidth
    ?? resizeUtils.DEFAULT_CONTEXT_PANEL_WIDTH;
  const contextPanelWidth = resizeUtils.clampWidth(requestedContextWidth, contextRange.minimum, contextRange.maximum);
  document.body.style.setProperty("--context-panel-width", `${contextPanelWidth}px`);
  appliedLayoutResizeWidths.contextPanelWidth = contextPanelWidth;
  updateSeparatorValue(contextPanelSeparator, contextPanelWidth, contextRange);

  const editorRange = currentEditorWidthRange();
  const requestedEditorWidth = layoutResizeWidths.editorWidth ?? resizeUtils.defaultEditorWidth(
    workspace.clientWidth,
    horizontalPadding(workspace),
    16
  );
  const editorWidth = resizeUtils.clampWidth(requestedEditorWidth, editorRange.minimum, editorRange.maximum);
  workspace.style.setProperty("--editor-column-width", `${editorWidth}px`);
  appliedLayoutResizeWidths.editorWidth = editorWidth;
  updateSeparatorValue(editorCardSeparator, editorWidth, editorRange);
}

function applyLayoutResizePointer(clientX) {
  if (!activeLayoutResize || !Number.isFinite(clientX)) return;
  const delta = clientX - activeLayoutResize.startX;
  if (activeLayoutResize.kind === "editor") {
    layoutResizeWidths.editorWidth = activeLayoutResize.startWidth + delta;
  } else {
    layoutResizeWidths.contextPanelWidth = activeLayoutResize.startWidth - delta;
  }
  applyWideLayoutResizeWidths();
}

function scheduleLayoutResizePointer(clientX) {
  if (!activeLayoutResize) return;
  activeLayoutResize.pendingClientX = clientX;
  if (layoutResizeAnimationFrame) return;
  layoutResizeAnimationFrame = requestAnimationFrame(() => {
    layoutResizeAnimationFrame = 0;
    try {
      applyLayoutResizePointer(activeLayoutResize?.pendingClientX);
    } catch (error) {
      console.error("Layout resize failed", error);
      finishLayoutResize({ cancel: true });
    }
  });
}

function finishLayoutResize({ cancel = false, persist = false } = {}) {
  const resize = activeLayoutResize;
  if (!resize) return false;
  activeLayoutResize = null;
  if (layoutResizeAnimationFrame) cancelAnimationFrame(layoutResizeAnimationFrame);
  layoutResizeAnimationFrame = 0;
  if (cancel) layoutResizeWidths = { ...resize.startWidths };
  resize.separator.classList.remove("is-dragging");
  document.body.classList.remove("layout-resizing");
  try {
    if (resize.separator.hasPointerCapture?.(resize.pointerId)) {
      resize.separator.releasePointerCapture(resize.pointerId);
    }
  } catch (error) {
    console.warn("Layout resize pointer release failed", error);
  }
  applyWideLayoutResizeWidths();
  if (persist && !cancel) persistLayoutResizeWidths(resize.kind);
  return true;
}

function startLayoutResize(kind, separator, event) {
  if (event.button !== 0 || layoutMode !== "wide" || isPopoutWindow || separator.getAttribute("aria-disabled") === "true") return;
  if (activeLayoutResize) finishLayoutResize({ cancel: true });
  event.preventDefault();
  const startWidth = kind === "editor"
    ? appliedLayoutResizeWidths.editorWidth
    : appliedLayoutResizeWidths.contextPanelWidth;
  activeLayoutResize = {
    kind,
    pointerId: event.pointerId,
    separator,
    startX: event.clientX,
    startWidth,
    startWidths: { ...layoutResizeWidths },
    pendingClientX: event.clientX
  };
  separator.classList.add("is-dragging");
  document.body.classList.add("layout-resizing");
  try {
    separator.setPointerCapture(event.pointerId);
  } catch (error) {
    console.warn("Layout resize pointer capture failed", error);
    finishLayoutResize({ cancel: true });
  }
}

function changeLayoutWidthFromKeyboard(kind, direction, multiplier = 1) {
  if (layoutMode !== "wide" || isPopoutWindow) return;
  const step = 16 * multiplier;
  if (kind === "editor") {
    layoutResizeWidths.editorWidth = appliedLayoutResizeWidths.editorWidth + direction * step;
  } else {
    layoutResizeWidths.contextPanelWidth = appliedLayoutResizeWidths.contextPanelWidth - direction * step;
  }
  applyWideLayoutResizeWidths();
  persistLayoutResizeWidths(kind);
}

function resetLayoutWidth(kind) {
  if (layoutMode !== "wide" || isPopoutWindow) return;
  if (kind === "editor") layoutResizeWidths.editorWidth = null;
  else layoutResizeWidths.contextPanelWidth = window.MemoNexusLayoutResizeUtils.DEFAULT_CONTEXT_PANEL_WIDTH;
  applyWideLayoutResizeWidths();
  persistLayoutResizeWidths(kind);
}

function bindLayoutSeparator(separator, kind) {
  if (!separator) return;
  separator.addEventListener("pointerdown", (event) => startLayoutResize(kind, separator, event));
  separator.addEventListener("pointermove", (event) => {
    if (activeLayoutResize?.separator === separator && activeLayoutResize.pointerId === event.pointerId) {
      scheduleLayoutResizePointer(event.clientX);
    }
  });
  separator.addEventListener("pointerup", (event) => {
    if (activeLayoutResize?.separator !== separator || activeLayoutResize.pointerId !== event.pointerId) return;
    try {
      if (layoutResizeAnimationFrame) cancelAnimationFrame(layoutResizeAnimationFrame);
      layoutResizeAnimationFrame = 0;
      applyLayoutResizePointer(event.clientX);
      finishLayoutResize({ persist: true });
    } catch (error) {
      console.error("Layout resize completion failed", error);
      finishLayoutResize({ cancel: true });
    }
  });
  separator.addEventListener("pointercancel", () => finishLayoutResize({ cancel: true }));
  separator.addEventListener("lostpointercapture", () => finishLayoutResize({ persist: true }));
  separator.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    changeLayoutWidthFromKeyboard(kind, event.key === "ArrowRight" ? 1 : -1, event.shiftKey ? 3 : 1);
  });
  separator.addEventListener("dblclick", () => resetLayoutWidth(kind));
}

function initializeLayoutResizers() {
  restoreLayoutResizeWidths();
  bindLayoutSeparator(editorCardSeparator, "editor");
  bindLayoutSeparator(contextPanelSeparator, "context");
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !activeLayoutResize) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    finishLayoutResize({ cancel: true });
  });
}

function initializeResponsiveLayout() {
  initializeLayoutResizers();
  syncLayoutMode(true);
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width || document.body.clientWidth;
      syncLayoutMode(false, width);
    });
    observer.observe(document.body);
  }
}

function scheduleInitialLogoAnimation() {
  logoAnimationController.scheduleInitial();
}

function updateLogoAnimationLabel(value = logoAnimationController.getSetting()) {
  if (!memoNexusLogo) return;
  const setting = normalizeLogoAnimation(value);
  const label = setting === "off"
    ? "Memo Nexus ロゴアニメーションはオフです（再生できません）"
    : `Memo Nexus「${logoAnimationLabel(setting)}」のロゴアニメーションを再生`;
  memoNexusLogo.setAttribute("aria-label", label);
}

function applyLogoAnimationSetting(value, { scheduleAmbient = false } = {}) {
  const setting = normalizeLogoAnimation(value);
  mountLogoAnimationDom(memoNexusLogo, setting, logoAnimationController);
  logoAnimationController.setSetting(setting, { scheduleAmbient });
  updateLogoAnimationLabel(setting);
  return setting;
}

function restoreLogoAnimationSetting() {
  let savedSetting = "living-nexus";
  try {
    const storedSetting = localStorage.getItem(LOGO_ANIMATION_STORAGE_KEY);
    savedSetting = normalizeLogoAnimation(storedSetting);
    if (storedSetting === "daily") localStorage.setItem(LOGO_ANIMATION_STORAGE_KEY, savedSetting);
  } catch (error) {
    console.warn("Logo animation restore failed", error);
  }
  logoAnimationSetting = savedSetting;
  logoAnimationSettingsSession.begin(savedSetting);
  applyLogoAnimationSetting(savedSetting);
}

function createLogoAnimationDemo(target, setting) {
  if (!target || !memoNexusLogo) return null;
  const demo = document.createElement("div");
  demo.className = `${memoNexusLogo.className} logo-animation-demo-logo is-logo-demo-static`;
  mountLogoAnimationDom(demo, setting);
  applyLogoAnimationPreviewPose(demo, setting);
  demo.setAttribute("aria-hidden", "true");
  target.replaceChildren(demo);
  return demo;
}

function resetLogoAnimationDemos() {
  logoAnimationPreviewManager.stop();
  logoAnimationCards?.querySelectorAll("[data-logo-animation-demo]").forEach((target) => {
    createLogoAnimationDemo(target, target.dataset.logoAnimationDemo);
  });
}

function renderLogoAnimationCards(state = logoAnimationSettingsSession.getState()) {
  logoAnimationCards?.querySelectorAll("[data-logo-animation-card]").forEach((card) => {
    const selected = card.dataset.logoAnimationCard === state.selected;
    card.classList.toggle("is-selected", selected);
    const radio = card.querySelector(".logo-animation-card-radio");
    if (radio) radio.checked = selected;
    const marker = card.querySelector(".logo-animation-card-selection");
    if (marker) marker.textContent = selected ? "選択中" : "選択";
  });
}

function selectLogoAnimationSetting(value, { focus = false } = {}) {
  const state = logoAnimationSettingsSession.select(value);
  logoAnimationPreviewManager.stop();
  applyLogoAnimationSetting(state.selected);
  renderLogoAnimationCards(state);
  const selectedCard = logoAnimationCards?.querySelector(`[data-logo-animation-card="${state.selected}"]`);
  if (focus) selectedCard?.querySelector(".logo-animation-card-radio")?.focus();
  if (logoAnimationSettingStatus) logoAnimationSettingStatus.textContent = state.dirty ? "未適用です" : "保存済みの設定です";
  return state;
}

function prepareLogoAnimationSettings() {
  const state = logoAnimationSettingsSession.begin(logoAnimationSetting);
  applyLogoAnimationSetting(state.saved);
  resetLogoAnimationDemos();
  renderLogoAnimationCards(state);
  if (logoAnimationSettingStatus) logoAnimationSettingStatus.textContent = "";
}

function previewLogoAnimation(value) {
  const preview = normalizeLogoAnimation(value);
  logoAnimationSettingsSession.preview(preview);
  const target = logoAnimationCards?.querySelector(`[data-logo-animation-demo="${preview}"] .logo-animation-demo-logo`);
  const played = logoAnimationPreviewManager.play(preview, target);
  if (logoAnimationSettingStatus) {
    logoAnimationSettingStatus.textContent = preview === "off"
      ? "オフは静止表示のため再生しません"
      : (played ? `${logoAnimationLabel(preview)}をプレビュー中（未適用）` : "動きを減らす設定により静止表示しています");
  }
  return played;
}

function saveLogoAnimationSetting() {
  logoAnimationPreviewManager.stop();
  const state = logoAnimationSettingsSession.apply();
  logoAnimationSetting = state.saved;
  const nextSetting = applyLogoAnimationSetting(state.saved, { scheduleAmbient: true });
  try {
    localStorage.setItem(LOGO_ANIMATION_STORAGE_KEY, nextSetting);
  } catch (error) {
    console.warn("Logo animation save failed", error);
  }
  if (logoAnimationSettingStatus) logoAnimationSettingStatus.textContent = "適用しました";
}

function resetLogoAnimationSettingsPreview() {
  logoAnimationPreviewManager.stop();
  const state = logoAnimationSettingsSession.cancel();
  applyLogoAnimationSetting(state.saved, { scheduleAmbient: true });
  renderLogoAnimationCards(state);
}

function resetLogoAnimationToDefault() {
  const state = selectLogoAnimationSetting("living-nexus");
  if (logoAnimationSettingStatus) logoAnimationSettingStatus.textContent = state.dirty ? "生体Nexusを選択しました（未適用）" : "すでに標準の生体Nexusです";
}

function logoAnimationLabel(value) {
  return ({
    "living-nexus": "生体Nexus",
    typewriter: "タイプライター",
    nexus: "Nexus接続",
    scan: "光の走査",
    off: "オフ"
  })[normalizeLogoAnimation(value)];
}

function restoreEditorCaretAnimationSettings() {
  let saved = null;
  try {
    const raw = localStorage.getItem(EDITOR_CARET_ANIMATION_STORAGE_KEY);
    saved = raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.warn("Editor caret animation restore failed", error);
  }
  applyEditorCaretAnimationSettings(saved);
}

function applyEditorCaretAnimationSettings(value) {
  editorCaretAnimationSettings = normalizeEditorCaretAnimationSettings(value);
  document.documentElement.dataset.editorCaretRespectReducedMotion = String(editorCaretAnimationSettings.respectReducedMotion);
  if (editorCaretAnimationEnabled) editorCaretAnimationEnabled.checked = editorCaretAnimationSettings.enabled;
  if (editorCaretAnimationDelay) editorCaretAnimationDelay.value = String(editorCaretAnimationSettings.idleDelay);
  if (editorCaretAnimationReducedMotion) editorCaretAnimationReducedMotion.checked = editorCaretAnimationSettings.respectReducedMotion;
}

function saveEditorCaretAnimationSettings() {
  applyEditorCaretAnimationSettings({
    enabled: editorCaretAnimationEnabled?.checked,
    idleDelay: Number(editorCaretAnimationDelay?.value),
    respectReducedMotion: editorCaretAnimationReducedMotion?.checked
  });
  try {
    localStorage.setItem(EDITOR_CARET_ANIMATION_STORAGE_KEY, JSON.stringify(editorCaretAnimationSettings));
  } catch (error) {
    console.warn("Editor caret animation save failed", error);
  }
  resetEditorCaretIdle();
}

function hasDesktopEditorCaretPointer() {
  return typeof window.matchMedia === "function" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

function editorCaretAnimationIsBlocked() {
  const selectionStart = editor?.selectionStart;
  const selectionEnd = editor?.selectionEnd;
  return !canPlayEditorCaretAnimation({
    enabled: editorCaretAnimationSettings.enabled,
    desktopPointer: hasDesktopEditorCaretPointer(),
    focused: document.activeElement === editor,
    collapsed: Number.isInteger(selectionStart) && selectionStart === selectionEnd,
    composing: editorCaretCompositionActive,
    hidden: document.visibilityState !== "visible",
    modalOpen: Boolean(document.querySelector("dialog[open]")),
    popout: isPopoutWindow,
    aiBusy: aiAssistantState.panelOpen || aiAssistantState.generation === AI_GENERATION_STATES.STREAMING,
    respectReducedMotion: editorCaretAnimationSettings.respectReducedMotion,
    reducedMotion: editorCaretPrefersReducedMotion()
  });
}

function stopEditorCaretAnimation() {
  editorCaretAnimationRequestId += 1;
  if (editorCaretIdleTimer) window.clearTimeout(editorCaretIdleTimer);
  if (editorCaretAnimationTimer) window.clearTimeout(editorCaretAnimationTimer);
  editorCaretIdleTimer = null;
  editorCaretAnimationTimer = null;
  editorCaretAnimationActive = false;
  editor?.classList.remove("is-caret-animating");
  if (!editorCaretAnimation) return;
  editorCaretAnimation.classList.remove("is-animating");
  editorCaretAnimation.hidden = true;
}

function getEditorCaretPosition() {
  if (!editor || editor.selectionStart !== editor.selectionEnd) return null;
  const editorRect = editor.getBoundingClientRect();
  const style = window.getComputedStyle(editor);
  const mirror = document.createElement("div");
  const marker = document.createElement("span");
  Object.assign(mirror.style, {
    position: "fixed",
    left: `${editorRect.left}px`,
    top: `${editorRect.top - editor.scrollTop}px`,
    width: `${editor.clientWidth}px`,
    boxSizing: "border-box",
    overflow: "hidden",
    visibility: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    wordBreak: style.wordBreak,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    letterSpacing: style.letterSpacing,
    lineHeight: style.lineHeight,
    textTransform: style.textTransform,
    textIndent: style.textIndent,
    padding: style.padding,
    border: style.border
  });
  mirror.textContent = editor.value.slice(0, editor.selectionStart);
  marker.textContent = editor.value.slice(editor.selectionStart, editor.selectionStart + 1) || "\u200b";
  marker.style.display = "inline-block";
  marker.style.width = "1px";
  mirror.append(marker);
  document.body.append(mirror);
  const markerRect = marker.getBoundingClientRect();
  mirror.remove();
  const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.75;
  if (!Number.isFinite(markerRect.left) || markerRect.left < editorRect.left || markerRect.left > editorRect.right || markerRect.top < editorRect.top || markerRect.top + lineHeight > editorRect.bottom) return null;
  return { left: markerRect.left, top: markerRect.top, height: lineHeight };
}

function playEditorCaretAnimation() {
  editorCaretIdleTimer = null;
  if (editorCaretAnimationIsBlocked()) return;
  const position = getEditorCaretPosition();
  if (!position || !editorCaretAnimation) return;
  const requestId = ++editorCaretAnimationRequestId;
  editorCaretAnimationActive = true;
  editorCaretAnimation.style.left = `${position.left}px`;
  editorCaretAnimation.style.top = `${position.top}px`;
  editorCaretAnimation.style.setProperty("--editor-caret-height", `${position.height}px`);
  editor.classList.add("is-caret-animating");
  editorCaretAnimation.hidden = false;
  requestAnimationFrame(() => {
    if (requestId === editorCaretAnimationRequestId) editorCaretAnimation.classList.add("is-animating");
  });
  editorCaretAnimationTimer = window.setTimeout(finishEditorCaretAnimation, 700);
}

function scheduleEditorCaretAnimation(delay) {
  if (editorCaretIdleTimer) window.clearTimeout(editorCaretIdleTimer);
  editorCaretIdleTimer = null;
  if (editorCaretAnimationIsBlocked()) return;
  editorCaretIdleTimer = window.setTimeout(playEditorCaretAnimation, delay);
}

function finishEditorCaretAnimation() {
  if (!editorCaretAnimationActive) return;
  editorCaretAnimationActive = false;
  if (editorCaretAnimationTimer) window.clearTimeout(editorCaretAnimationTimer);
  editorCaretAnimationTimer = null;
  editor?.classList.remove("is-caret-animating");
  if (editorCaretAnimation) {
    editorCaretAnimation.classList.remove("is-animating");
    editorCaretAnimation.hidden = true;
  }
  scheduleEditorCaretAnimation(EDITOR_CARET_REPEAT_DELAY);
}

function resetEditorCaretIdle() {
  stopEditorCaretAnimation();
  scheduleEditorCaretAnimation(editorCaretAnimationSettings.idleDelay);
}

function syncLayoutMode(force = false, width = document.body.clientWidth) {
  const nextMode = layoutModeForWidth(width);
  if (!force && nextMode === layoutMode) {
    applyWideLayoutResizeWidths();
    return;
  }

  if (activeLayoutResize) finishLayoutResize({ cancel: true });
  layoutMode = nextMode;
  if (layoutMode !== "mobile") setMobileWritingMode(false);
  mobileCardOpen = false;
  compactCardVisible = true;
  document.body.dataset.layoutMode = layoutMode;
  document.body.classList.remove("mobile-card-open", "compact-card-hidden");
  updateResponsiveLayoutUi();
  if (layoutMode === "wide" && !contextPanelOpen && !contextPanelUserClosed) {
    setContextPanelOpen(true, { restoreFocus: false, explicit: false });
    setAiAssistantPanelActive(contextPanelTab === "ai");
  }
  applyWideLayoutResizeWidths();
}

function isMobileWritingMode() {
  return Boolean(mobileWritingModeNoteId && document.body.classList.contains("mobile-writing-mode"));
}

function closeMobileWritingMenus(except = null) {
  mobileWritingTools?.querySelectorAll("details[open]").forEach((menu) => {
    if (menu !== except) menu.open = false;
  });
}

function canStartMobileWritingMode(note = currentNote()) {
  return Boolean(layoutMode === "mobile" && !isPopoutWindow && note && !note.deletedAt && !editor.readOnly);
}

function setMobileWritingMode(open) {
  const note = currentNote();
  const wasOpen = isMobileWritingMode();
  const shouldOpen = Boolean(open && canStartMobileWritingMode(note));
  if (open && !shouldOpen) return false;
  if (!open && !wasOpen) return false;
  if (!shouldOpen) featurePalette?.close();
  mobileWritingModeNoteId = shouldOpen ? note.id : null;
  document.body.classList.toggle("mobile-writing-mode", shouldOpen);
  if (shouldOpen) {
    if (!wasOpen) {
      mobileWritingPreviousContextPanelOpen = contextPanelOpen;
      if (contextPanelOpen) setContextPanelOpen(false, { restoreFocus: false, explicit: false });
    }
    setRelatedDrawerOpen(false, { restoreFocus: false });
    if (mobileCalloutTypeSelect && calloutTypeSelect) mobileCalloutTypeSelect.value = calloutTypeSelect.value;
    captureMobileEditorContext();
  } else {
    const restoreContextPanel = wasOpen && mobileWritingPreviousContextPanelOpen;
    mobileWritingPreviousContextPanelOpen = null;
    closeMobileWritingMenus();
    mobileEditorContext = null;
    editor?.blur();
    mobileWritingDoneBtn?.blur();
    if (restoreContextPanel) setContextPanelOpen(true, { restoreFocus: false, explicit: false });
  }
  if (typeof featurePalette !== "undefined") featurePalette?.reposition();
  return shouldOpen;
}

function captureMobileEditorContext() {
  if (!isMobileWritingMode() || mobileWritingModeNoteId !== currentId) return null;
  const range = rememberEditorSelectionRange();
  mobileEditorContext = {
    noteId: currentId,
    start: range?.start,
    end: range?.end,
    scrollTop: editor.scrollTop
  };
  return mobileEditorContext;
}

function restoreMobileEditorContext() {
  const context = mobileEditorContext;
  if (!context || context.noteId !== currentId || mobileWritingModeNoteId !== currentId) return false;
  const range = currentEditorInsertRange(context);
  editor.focus({ preventScroll: true });
  editor.setSelectionRange(range.start, range.end);
  editor.scrollTop = context.scrollTop;
  editorSelectionRangeSnapshot = { start: range.start, end: range.end };
  return true;
}

function runMobileEditorTool(targetId) {
  const target = document.getElementById(targetId);
  if (!target || !restoreMobileEditorContext()) return false;
  target.click();
  closeMobileWritingMenus();
  return true;
}

function setContextPanelOpen(open, { restoreFocus = true, explicit = true } = {}) {
  let focusTarget = null;
  contextPanelOpen = Boolean(open);
  if (contextPanelOpen) contextPanelUserClosed = false;
  else if (explicit) contextPanelUserClosed = true;
  contextPanel?.classList.toggle("context-panel-closed", !contextPanelOpen);
  document.body.classList.toggle("context-panel-closed", !contextPanelOpen);
  contextPanel?.setAttribute("aria-hidden", String(!contextPanelOpen));
  if (!contextPanelOpen) {
    contextPanel?.setAttribute("inert", "");
    if (aiAssistantState.panelOpen) setAiAssistantPanelActive(false);
    if (restoreFocus && layoutMode !== "wide") {
      focusTarget = contextPanelTab === "ai" ? aiRobotBtn : contextPanelTab === "memo-list" ? memoPaneBtn : collectionsBtn;
    }
  } else {
    contextPanel?.removeAttribute("inert");
  }
  updateResponsiveLayoutUi();
  applyWideLayoutResizeWidths();
  focusTarget?.focus();
}

function setContextPanelTab(tab, { focus = true } = {}) {
  const nextTab = ["collection", "tag", "ai", "memo-list"].includes(tab) ? tab : "collection";
  contextPanelTab = nextTab;
  setContextPanelOpen(true, { restoreFocus: false });
  const panels = [
    ["collection", collectionExplorer, contextCollectionTab],
    ["tag", tagPanel, contextTagTab],
    ["ai", aiPanel, contextAiTab],
    ["memo-list", memoSidebar, contextMemoListTab]
  ];
  panels.forEach(([id, panel, button]) => {
    const selected = id === nextTab;
    if (panel) {
      panel.hidden = !selected;
      panel.setAttribute("aria-hidden", String(!selected));
      panel.inert = !selected;
    }
    button?.setAttribute("aria-selected", String(selected));
    button?.classList.toggle("active", selected);
  });
  setAiAssistantPanelActive(nextTab === "ai");
  collectionsBtn?.setAttribute("aria-expanded", String(nextTab === "collection"));
  if (nextTab === "collection") renderCollectionExplorer();
  if (nextTab === "tag") renderTagPanel();
  if (nextTab === "memo-list") renderMemoListPanel();
  if (focus) {
    const button = nextTab === "collection" ? contextCollectionTab : nextTab === "tag" ? contextTagTab : nextTab === "ai" ? contextAiTab : contextMemoListTab;
    button?.focus();
  }
}

function setAiAssistantPanelActive(active) {
  aiAssistantState.panelOpen = Boolean(active);
  document.body.classList.toggle("ai-open", aiAssistantState.panelOpen);
  aiPanel.setAttribute("aria-hidden", String(!aiAssistantState.panelOpen));
  aiPanel.inert = !aiAssistantState.panelOpen;
  aiRobotBtn.setAttribute("aria-expanded", String(aiAssistantState.panelOpen));
  aiRobotBtn.setAttribute("aria-label", aiAssistantState.panelOpen ? "AIアシスタントを閉じる" : "AIアシスタントを開く");
  aiBackdrop.hidden = true;
}

function renderMemoListPanel() {
  renderMemoTagFilter();
  renderList();
  if (memoListCount) {
    const total = activeNotes().length;
    memoListCount.textContent = String(total);
    memoListCount.hidden = total === 0;
  }
}

function setMemoListPanelOpen(open, { restoreFocus = true } = {}) {
  if (open) {
    mobileCardOpen = false;
    setContextPanelTab("memo-list", { focus: false });
    setRelatedDrawerOpen(false, { restoreFocus: false });
  } else if (contextPanelTab === "memo-list") {
    setContextPanelOpen(false, { restoreFocus: false });
  }
  updateResponsiveLayoutUi();
  if (open) focusLayoutPanel(memoSidebar);
  else if (restoreFocus) memoPaneBtn.focus();
}

function setCardPaneOpen(open, { restoreFocus = true } = {}) {
  if (layoutMode === "wide") return;
  if (layoutMode === "compact") {
    compactCardVisible = Boolean(open);
  } else {
    mobileCardOpen = Boolean(open);
    if (mobileCardOpen) {
      setContextPanelOpen(false, { restoreFocus: false, explicit: false });
      setRelatedDrawerOpen(false, { restoreFocus: false });
    }
  }
  updateResponsiveLayoutUi();
  if (layoutMode === "mobile" && mobileCardOpen) focusLayoutPanel(previewCard);
  else if (restoreFocus) cardPaneBtn.focus();
}

function closeLayoutOverlays({ restoreFocus = true } = {}) {
  if (layoutMode !== "wide" && contextPanelOpen) {
    setContextPanelOpen(false, { restoreFocus });
    return true;
  }
  if (mobileCardOpen) {
    setCardPaneOpen(false, { restoreFocus });
    return true;
  }
  return false;
}

function updateResponsiveLayoutUi() {
  const reportMode = document.body.classList.contains("report-preview-mode");
  const cardVisible = reportMode || layoutMode === "wide"
    || (layoutMode === "compact" && compactCardVisible)
    || (layoutMode === "mobile" && mobileCardOpen);
  const contextPanelOverlayOpen = layoutMode !== "wide" && contextPanelOpen;
  const overlayOpen = contextPanelOverlayOpen || (layoutMode === "mobile" && mobileCardOpen);

  document.body.classList.toggle("mobile-card-open", layoutMode === "mobile" && mobileCardOpen);
  document.body.classList.toggle("compact-card-hidden", layoutMode === "compact" && !compactCardVisible);
  document.body.classList.toggle("layout-overlay-open", overlayOpen);
  if (mobileAppMenu) mobileAppMenu.open = layoutMode !== "mobile";

  const memoListVisible = contextPanelOpen && contextPanelTab === "memo-list";
  memoPaneBtn.setAttribute("aria-expanded", String(memoListVisible));
  memoPaneBtn.title = memoListVisible ? "メモ一覧を閉じる" : "メモ一覧を表示";
  memoPaneBtn.setAttribute("aria-label", memoPaneBtn.title);

  previewCard.setAttribute("aria-hidden", String(!cardVisible));
  previewCard.inert = !cardVisible || contextPanelOverlayOpen;
  if (reportMode) previewCard.inert = false;
  cardPaneBtn.setAttribute("aria-expanded", String(cardVisible));
  const cardAction = layoutMode === "compact" && cardVisible ? "カード表示を収納する" : cardVisible ? "カード表示を閉じる" : "カード表示を開く";
  cardPaneBtn.title = cardAction;
  cardPaneBtn.setAttribute("aria-label", cardAction);
  cardPaneButtonLabel.textContent = cardVisible ? "カードを閉じる" : "カードを表示";

  layoutBackdrop.hidden = !overlayOpen;
  editorCard.inert = overlayOpen;
  appHeader.inert = overlayOpen;
}

function focusLayoutPanel(panel) {
  requestAnimationFrame(() => {
    const target = panel.querySelector("button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex=\"-1\"])");
    if (target) target.focus();
  });
}

// IndexedDBを開きます。初回起動時だけnotesストアと検索用indexを作ります。
function openDb() {
  return openManagedDatabase({
    indexedDB,
    name: DB_NAME,
    version: DB_VERSION,
    onBlocked: showDatabaseBlocked,
    onVersionChange: handleDatabaseVersionChange,
    upgrade: (database) => {
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("updatedAt", "updatedAt");
        store.createIndex("title", "title");
      }
      if (!database.objectStoreNames.contains(COLLECTION_STORE_NAME)) {
        const collectionStore = database.createObjectStore(COLLECTION_STORE_NAME, { keyPath: "id" });
        collectionStore.createIndex("parentId", "parentId");
        collectionStore.createIndex("sortOrder", "sortOrder");
      }
      if (!database.objectStoreNames.contains(ATTACHMENT_STORE_NAME)) {
        const attachmentStore = database.createObjectStore(ATTACHMENT_STORE_NAME, { keyPath: "id" });
        attachmentStore.createIndex("memoId", "memoId");
        attachmentStore.createIndex("createdAt", "createdAt");
      }
      if (!database.objectStoreNames.contains(LOCAL_CONFIG_STORE_NAME)) {
        database.createObjectStore(LOCAL_CONFIG_STORE_NAME, { keyPath: "key" });
      }
      if (!database.objectStoreNames.contains(TAG_STORE_NAME)) {
        database.createObjectStore(TAG_STORE_NAME, { keyPath: "id" });
      }
      installTombstoneStore(database, TOMBSTONE_STORE_NAME);
      noteConflictStore.installStore(database);
    }
  });
}

// IndexedDBの操作単位を作る関数。readonlyは読み取り、readwriteは保存用です。
function tx(mode = "readonly") {
  if (!db || dbConnectionClosedForUpgrade) throw new Error("保存接続が閉じられています。ページを再読み込みしてください。");
  return db.transaction(STORE_NAME, mode).objectStore(STORE_NAME);
}

// 保存済みメモをすべて読み込み、更新日時が新しい順に並べます。
function withNormalizedMemoTags(note) {
  return { ...note, tags: normalizeTagIds(note?.tags) };
}

function getStoredNotes() {
  return new Promise((resolve, reject) => {
    const request = tx().getAll();
    request.onsuccess = () => {
      const storedNotes = request.result.map((raw) => {
        const note = withNormalizedMemoTags(withNormalizedFlag(raw));
        noteStoredSnapshots.set(note, { id: raw.id, title: raw.title, body: raw.body,
          ...(Object.hasOwn(raw, "revision") ? { revision: raw.revision } : {}) });
        return note;
      });
      resolve(storedNotes.sort((a, b) => compareDateTimes(a.updatedAt, b.updatedAt, "desc") || String(a.id).localeCompare(String(b.id))));
    };
    request.onerror = () => reject(request.error);
  });
}

function getStoredNoteSnapshots(noteIds) {
  const ids = [...new Set(noteIds || [])].filter(Boolean).sort();
  if (!ids.length) return Promise.resolve(new Map());
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const store = transaction.objectStore(STORE_NAME);
    const snapshots = new Map();
    ids.forEach((noteId) => {
      const request = store.get(noteId);
      request.onsuccess = () => {
        if (request.result) snapshots.set(noteId, cloneNoteSnapshot(request.result));
      };
    });
    transaction.oncomplete = () => resolve(snapshots);
    transaction.onerror = () => reject(noteTransactionError(transaction));
    transaction.onabort = () => reject(noteTransactionError(transaction));
  });
}

function noteConflictAttemptId(note) {
  const previous = noteConflictAttempts.get(note.id);
  if (previous && previous.revision === note.revision && previous.body === note.body && previous.title === note.title) return previous.id;
  const attempt = { id: crypto.randomUUID(), revision: note.revision, body: note.body, title: note.title };
  noteConflictAttempts.set(note.id, attempt);
  return attempt.id;
}

// UI mutation boundary; does not grant a new CAS baseline or touch storage.
function noteConflictEditingBlocked(noteId = currentId) {
  return Boolean(noteId && noteConflictStates.has(noteId));
}

function rejectConflictEditing(noteId = currentId) {
  if (!noteConflictEditingBlocked(noteId)) return false;
  setSaveStatusNotice("競合原稿を保全しています。比較画面の「再編集」を選んでから変更してください。");
  return true;
}

function noteConflictUiError(error) {
  setSaveStatusNotice(error?.message || "回復操作に失敗しました。原稿を保持して再試行してください。");
}

async function chooseConflictDraft(draft) {
  if (draft.webClipRetry) {
    webClipDraftSelection = { recovery: await noteConflictStore.readRecovery(db, draft.requestId), preserved: true };
    deletedDraftSelection = null;
    await renderNoteConflictUi();
    return;
  }
  const failed = failedDeletedDraftRecoveries.get(draft.requestId);
  if (failed || !(await getStoredNoteSnapshots([draft.noteId])).has(draft.noteId)) {
    deletedDraftSelection = failed || { recovery: await noteConflictStore.readRecovery(db, draft.requestId), preserved: true };
    webClipDraftSelection = null;
    await renderNoteConflictUi();
    return;
  }
  if (draft.noteId !== currentId) return;
  if (noteSaveFoundation.isDirty(draft.noteId) && !noteConflictStates.has(draft.noteId)) {
    throw new Error("現在の未保存原稿があります。先に保存または書出しで保全してください。");
  }
  const recovery = await noteConflictStore.readRecovery(db, draft.requestId);
  if (draft.noteId !== currentId) return;
  deletedDraftSelection = null;
  webClipDraftSelection = null;
  noteConflictStates.set(draft.noteId, { recovery, preserved: true });
  await renderNoteConflictUi();
}

async function resumeConflictDraft(draft) {
  if (draft.webClipRetry) throw new Error("画像付きの再クリップはWebクリップの確認画面からやり直してください。");
  if (draft.noteId !== currentId) return;
  await noteSaveFoundation.whenIdle(draft.noteId);
  if (draft.noteId !== currentId) return;
  const live = noteForSave(draft.noteId);
  if (live && noteSaveFoundation.isDirty(draft.noteId) && (live.body !== draft.body || live.title !== draft.title)) {
    try { await enqueueNoteSaveSnapshot(draft.noteId); }
    catch (error) { if (!error?.preserved) throw error; }
    await noteSaveFoundation.whenIdle(draft.noteId);
    if (draft.noteId !== currentId) return;
  }
  clearScheduledNoteSave(draft.noteId);
  const stored = (await getStoredNoteSnapshots([draft.noteId])).get(draft.noteId);
  if (draft.noteId !== currentId) return;
  if (!stored || stored.deletedAt || noteConflictStore.revisionOf(stored) === undefined) {
    throw new Error("現在の保存内容を確認できません。原稿を書き出して保全してください。");
  }
  // Explicit user choice rebases this draft, but does not write immediately.
  noteSaveBases.set(draft.noteId, cloneNoteSnapshot(stored));
  noteConflictStates.delete(draft.noteId);
  noteConflictResolutions.set(draft.noteId, draft.requestId);
  const note = { ...stored, id: draft.noteId,
    body: draft.body, title: draft.title,
    revision: Math.max(stored.revision, noteSaveFoundation.getState(draft.noteId)?.currentRevision || 0) };
  rememberNoteDraft(note);
  markLocalMemoDirty(note);
  titleInput.value = note.title;
  editor.value = note.body;
  editor.readOnly = false;
  titleInput.readOnly = false;
  setSaveStatus("editing");
  await renderNoteConflictUi();
  editor.focus();
}

function ensureNoteConflictUi() {
  const host = document.getElementById("noteConflictHost");
  if (!host) return null;
  if (!noteConflictUi) noteConflictUi = window.MemoNexusNoteConflictUi.create({ host,
    onChoose: chooseConflictDraft, onResume: resumeConflictDraft, onError: noteConflictUiError,
    onSave: (noteId) => flushScheduledNoteSave(noteId) });
  return noteConflictUi;
}

async function renderNoteConflictUi() {
  const sequence = ++noteConflictRenderSequence, noteId = currentId;
  if (!db || !noteId || !ensureNoteConflictUi()) return;
  const failed = [...failedDeletedDraftRecoveries.values()].filter((item) => !isPopoutWindow || item.recovery.draft.noteId === noteId);
  let available, stored;
  try {
    available = await noteConflictStore.readDrafts(db, isPopoutWindow ? noteId : null);
    stored = await getStoredNoteSnapshots([noteId, ...available.map((draft) => draft.noteId)]);
  } catch (error) {
    if (!failed.length) throw error;
    if (sequence !== noteConflictRenderSequence || noteId !== currentId) return;
    const display = failed.includes(deletedDraftSelection) ? deletedDraftSelection : failed[0];
    noteConflictUi.render({ noteId: display.recovery.draft.noteId, state: display, missing: true,
      drafts: failed.map((item) => item.recovery.draft) });
    return true;
  }
  const drafts = available.filter((draft) => draft.noteId === noteId || !stored.has(draft.noteId));
  const draftIds = new Set(drafts.map((draft) => draft.requestId));
  drafts.push(...failed.map((item) => item.recovery.draft).filter((draft) => !draftIds.has(draft.requestId)));
  const committed = stored.get(noteId);
  if (sequence !== noteConflictRenderSequence || noteId !== currentId) return;
  if (committed && !noteConflictStates.has(noteId) && !noteConflictResolutions.has(noteId)) {
    const owned = drafts.find((draft) => !draft.webClipRetry && draft.noteId === noteId && draft.ownerId === noteConflictOwnerId);
    if (owned) noteConflictStates.set(noteId, { recovery: await noteConflictStore.readRecovery(db, owned.requestId), preserved: true });
  }
  if (sequence !== noteConflictRenderSequence || noteId !== currentId) return;
  const state = noteConflictStates.get(noteId);
  const blocked = Boolean(state) || noteSaveFoundation.isTerminal(noteId) || (isPopoutWindow && !committed);
  editor.readOnly = blocked;
  titleInput.readOnly = blocked;
  if (state && committed) {
    featurePalette?.close({ restoreFocus: false });
    if (isMobileWritingMode()) setMobileWritingMode(false);
    setSaveStatus(state.preserved ? "conflict" : "preservation-error");
  }
  const selected = deletedDraftSelection;
  const selectionId = selected?.recovery.draft.noteId;
  const showDeleted = selected && !stored.has(selectionId) && (!isPopoutWindow || selectionId === noteId);
  const selectedClip = webClipDraftSelection?.recovery.draft.noteId === noteId ? webClipDraftSelection : null;
  const display = showDeleted ? selected : selectedClip || state;
  noteConflictUi.render({ noteId: showDeleted ? selectionId : noteId, state: display, drafts,
    committed: showDeleted ? null : committed, missing: showDeleted || !committed, editing: noteConflictResolutions.has(noteId) });
  return Boolean(display || drafts.length);
}

function refreshNoteConflictUi() {
  void renderNoteConflictUi().catch(noteConflictUiError);
}

// メモを1件保存します。通常編集は同一transactionで基準revisionを比較します。
function putNote(note, { preserveStoredCodexThread = false, receivedReceipt = null, expectedBase, conflictRequestId, resolveRequestId } = {}) {
  if (!receivedReceipt && !conflictRequestId) {
    conflictRequestId = noteConflictAttemptId(note);
    expectedBase = noteSaveBases.has(note.id) ? noteSaveBases.get(note.id) : null;
  }
  if (conflictRequestId) {
    return noteConflictStore.writeNote({ database: db, note: withNormalizedMemoTags(note), base: expectedBase,
      requestId: conflictRequestId, ownerId: noteConflictOwnerId, guard: guardNoteWrites,
      transactionError: noteTransactionError, resolveRequestId,
      merge: (incoming, stored) => withNormalizedMemoTags(mergeStoredCodexThread(incoming, stored))
    }).then((savedNote) => {
      noteSaveBases.set(note.id, cloneNoteSnapshot(savedNote));
      notifyMemoChanged(savedNote);
      markLocalWorkspacePending();
      return savedNote;
    });
  }
  return new Promise((resolve, reject) => {
    note = withNormalizedMemoTags(note);
    let savedNote = note;
    let receivedWriteError = null;
    const transaction = db.transaction([STORE_NAME, TOMBSTONE_STORE_NAME, ...(receivedReceipt ? [LOCAL_CONFIG_STORE_NAME, COLLECTION_STORE_NAME] : [])], "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const write = () => {
      if (receivedReceipt) transaction.objectStore(LOCAL_CONFIG_STORE_NAME).put({ ...receivedReceipt, phase: "committed" });
      if (!preserveStoredCodexThread) {
        if (receivedReceipt) store.add(savedNote); else store.put(savedNote);
        return;
      }
      const request = store.get(note.id);
      request.onsuccess = () => {
        savedNote = withNormalizedMemoTags(mergeStoredCodexThread(note, request.result));
        store.put(savedNote);
      };
    };
    guardNoteWrites(transaction, [note.id], () => {
      if (!receivedReceipt || note.collectionId === UNCLASSIFIED_COLLECTION_ID) return write();
      const destination = transaction.objectStore(COLLECTION_STORE_NAME).get(note.collectionId);
      destination.onsuccess = () => {
        if (destination.result) return write();
        receivedWriteError = Object.assign(new Error("保存先がなくなりました。メモと保存先を確認してください。"), { code: "recovery_blocked", userMessage: true });
        transaction.abort();
      };
    }, TOMBSTONE_STORE_NAME);
    transaction.oncomplete = () => {
      noteSaveBases.set(note.id, cloneNoteSnapshot(savedNote));
      notifyMemoChanged(savedNote);
      markLocalWorkspacePending();
      resolve(savedNote);
    };
    transaction.onerror = () => reject(receivedWriteError || noteTransactionError(transaction));
    transaction.onabort = () => reject(receivedWriteError || noteTransactionError(transaction));
  });
}

// 遅延した通常保存が改名batchを後から巻き戻しても、最新レコードの改名対象フィールドだけを再調整します。
function reconcileMemoLinkRenameStoredNote(noteId, rename) {
  return new Promise((resolve, reject) => {
    let storedNote = null;
    let savedNote = null;
    let changed = false;
    let writeError = null;
    const transaction = db.transaction([STORE_NAME, TOMBSTONE_STORE_NAME], "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    guardNoteWrites(transaction, [noteId], () => {
      const request = store.get(noteId);
      request.onsuccess = () => {
        storedNote = request.result ? cloneNoteSnapshot(request.result) : null;
        if (!storedNote || storedNote.deletedAt) return;
        const nextNote = cloneNoteSnapshot(storedNote);
        let titleChanged = false;
        let bodyChanged = false;

        if (noteId === rename.targetNoteId && String(nextNote.title || "") === String(rename.oldTitle || "")) {
          nextNote.title = rename.newTitle;
          titleChanged = true;
        }
        if ((rename.resolvedSourceNoteIds || []).includes(noteId)) {
          const rewritten = rewriteMemoLinksFromRenameNotification(nextNote.body, {
            ...rename,
            sourceNoteId: noteId
          });
          if (rewritten.changed) {
            nextNote.body = rewritten.body;
            bodyChanged = true;
          }
        }
        const storedRevision = normalizeNoteRevision(storedNote.revision);
        const notifiedRevision = normalizeNoteRevision(rename.revisions?.[noteId]);
        const revisionNeedsRepair = storedRevision < notifiedRevision;
        if (!titleChanged && !bodyChanged && !revisionNeedsRepair) {
          savedNote = storedNote;
          return;
        }

        const contentChanged = titleChanged || bodyChanged;
        nextNote.revision = Math.max(storedRevision, notifiedRevision) + (contentChanged ? 1 : 0);
        if (contentChanged) {
          const changedAt = Math.max(
            Date.now(),
            timestampValue(storedNote.updatedAt) ?? 0,
            timestampValue(rename.updatedAt) ?? 0
          );
          nextNote.updatedAt = changedAt;
          if (bodyChanged) nextNote.bodyUpdatedAt = changedAt;
        }
        savedNote = nextNote;
        changed = true;
        store.put(savedNote);
      };
      request.onerror = () => {
        writeError = request.error || new Error("改名追従の保存済みメモを読み込めませんでした");
      };
    }, TOMBSTONE_STORE_NAME);
    transaction.oncomplete = () => {
      if (changed && savedNote) {
        notifyMemoChanged(savedNote);
        markLocalWorkspacePending();
      }
      resolve({ changed, savedNote: cloneNoteSnapshot(savedNote || storedNote) });
    };
    transaction.onerror = () => reject(writeError || noteTransactionError(transaction));
    transaction.onabort = () => reject(writeError || noteTransactionError(transaction));
  });
}

// Codexスレッド要求はメモ全体の古いsnapshotを書かず、固定済みの関連情報だけを最新レコードへ反映します。
function putCodexThreadSnapshot(snapshot) {
  return new Promise((resolve, reject) => {
    let savedNote = null;
    let writeError = null;
    const transaction = db.transaction([STORE_NAME, TOMBSTONE_STORE_NAME], "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    guardNoteWrites(transaction, [snapshot.noteId], () => {
      const request = store.get(snapshot.noteId);
      request.onsuccess = () => {
        const stored = request.result;
        if (!stored || stored.deletedAt) {
          writeError = new Error("Codexスレッドの保存対象メモを利用できません");
          writeError.code = "CODEX_THREAD_NOTE_UNAVAILABLE";
          try { transaction.abort(); } catch (_) {}
          return;
        }
        if (snapshot.codexChat) {
          savedNote = withNormalizedMemoTags({ ...stored, codexChat: snapshot.codexChat });
        } else {
          const { codexChat: _removedCodexThread, ...withoutThread } = stored;
          savedNote = withNormalizedMemoTags(withoutThread);
        }
        store.put(savedNote);
      };
      request.onerror = () => {
        writeError = request.error || new Error("Codexスレッドの保存対象メモを読み込めませんでした");
      };
    }, TOMBSTONE_STORE_NAME);
    transaction.oncomplete = () => {
      notifyMemoChanged(savedNote);
      markLocalWorkspacePending();
      resolve(snapshot);
    };
    transaction.onerror = () => reject(writeError || noteTransactionError(transaction));
    transaction.onabort = () => reject(writeError || noteTransactionError(transaction));
  });
}

function attachmentTx(mode = "readonly") {
  return db.transaction(ATTACHMENT_STORE_NAME, mode).objectStore(ATTACHMENT_STORE_NAME);
}

function getAttachmentsForMemo(memoId) {
  return new Promise((resolve, reject) => {
    const request = attachmentTx().index("memoId").getAll(memoId);
    request.onsuccess = () => resolve(request.result.sort((a, b) => compareDateTimes(a.createdAt, b.createdAt) || String(a.id).localeCompare(String(b.id))));
    request.onerror = () => reject(request.error);
  });
}

function getAttachmentRecord(id) {
  return new Promise((resolve, reject) => {
    const request = attachmentTx().get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

function putAttachments(items) {
  return writeAttachmentsWithTombstoneGuard({
    database: db,
    items,
    attachmentStoreName: ATTACHMENT_STORE_NAME,
    tombstoneStoreName: TOMBSTONE_STORE_NAME
  }).then((saved) => {
    markLocalWorkspacePending();
    return saved;
  });
}

function deleteAttachmentRecord(id) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(ATTACHMENT_STORE_NAME, "readwrite");
    const request = transaction.objectStore(ATTACHMENT_STORE_NAME).delete(id);
    transaction.oncomplete = () => {
      markLocalWorkspacePending();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error || request.error);
    transaction.onabort = () => reject(transaction.error || request.error);
  });
}

function deleteAttachmentRecords(ids) {
  const targets = new Set(Array.isArray(ids) ? ids : []);
  if (!targets.size) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(ATTACHMENT_STORE_NAME, "readwrite");
    const store = transaction.objectStore(ATTACHMENT_STORE_NAME);
    targets.forEach((id) => store.delete(id));
    transaction.oncomplete = () => {
      markLocalWorkspacePending();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function collectionTx(mode = "readonly") {
  return db.transaction(COLLECTION_STORE_NAME, mode).objectStore(COLLECTION_STORE_NAME);
}

function getAllCollections() {
  return new Promise((resolve, reject) => {
    const request = collectionTx().getAll();
    request.onsuccess = () => resolve(request.result.sort(compareCollections));
    request.onerror = () => reject(request.error);
  });
}

function putCollection(collection) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(COLLECTION_STORE_NAME, "readwrite");
    const request = transaction.objectStore(COLLECTION_STORE_NAME).put(collection);
    transaction.oncomplete = () => {
      markLocalWorkspacePending();
      resolve(collection);
    };
    transaction.onerror = () => reject(transaction.error || request.error);
    transaction.onabort = () => reject(transaction.error || request.error);
  });
}

function deleteCollectionRecord(id) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(COLLECTION_STORE_NAME, "readwrite");
    const request = transaction.objectStore(COLLECTION_STORE_NAME).delete(id);
    transaction.oncomplete = () => {
      markLocalWorkspacePending();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error || request.error);
    transaction.onabort = () => reject(transaction.error || request.error);
  });
}

function setLocalSaveState(status, patch = {}, { persist = true } = {}) {
  // An unresolved write is a stronger state than a permission or UI status.
  // Do not persist a weaker status which would authorize retry after reload.
  if (localSaveOutcomeUnknown && status !== "save-unknown") {
    status = "save-unknown";
    patch = { ...patch, pendingChanges: true, errorCode: "write-outcome-unknown",
      errorMessage: "保存結果を確認できません。照合が終わるまで再保存しません。", requiresUserAction: true };
  }
  localSaveState = transitionLocalSaveState(localSaveState, status, patch);
  // The write intent is stored separately. Observing another tab's intent
  // must not turn a normal in-progress save into a persisted legacy failure.
  const transient = status === "saving" || (status === "save-unknown" && localSaveState.errorCode === "write-intent-pending");
  if (persist && !transient && db && localSaveConfigVerified && !startupRecoveryActive) void localFs.putConfig(db, LOCAL_CONFIG_STORE_NAME, "state", localSaveState).catch((error) => console.warn("Local save state persistence failed", error));
  renderSaveStatus();
  renderLocalFolderSettings();
  renderLocalSaveWarning();
}

function markLocalWorkspacePending() {
  if (suppressLocalSaveQueue) return;
  localWorkspaceChangeVersion += 1;
  if (!localSaveSettings.enabled || !localDirectoryHandle) return;
  const protectedStatus = ["permission-required", "permission-checking", "permission-timeout", "error", "unsupported", "conflict", "save-unknown"].includes(localSaveState.status);
  setLocalSaveState(protectedStatus ? localSaveState.status : "pending", {
    directoryName: localDirectoryHandle.name,
    pendingChanges: true,
    ...(protectedStatus ? {} : { errorCode: "", errorMessage: "", requiresUserAction: false })
  });
}

function localSupport() {
  return localFs.supportStatus(window);
}

async function localSaveTargetsMatch(left, right, strict = false) {
  if (left === right) return true;
  if (!left || !right || typeof left.isSameEntry !== "function") return false;
  try {
    return await startupResilience.withDeadline(() => left.isSameEntry(right), startupResilience.LIMITS.targetMatch, "localSaveTargetsMatch");
  } catch (error) {
    if (strict) throw error;
    // UNKNOWN equality means treat target as changed, never reuse an old grant.
    return false;
  }
}

async function setLocalSaveTarget(handle, isValid = () => true) {
  const epoch = ++localTargetOperationEpoch;
  const changed = !await localSaveTargetsMatch(localDirectoryHandle, handle);
  if (epoch !== localTargetOperationEpoch || !isValid()) return false;
  const referenceChanged = localDirectoryHandle !== (handle || null);
  localDirectoryHandle = handle || null;
  // Even an alias of the same entry needs its own permission verification.
  if (referenceChanged) localSavePermissionApprovedGeneration = -1;
  if (changed) localSaveTargetGeneration += 1;
  return changed;
}

function createLocalSaveRequest(reason = "change") {
  const directoryHandle = localDirectoryHandle;
  return Object.freeze({
    reason,
    directoryHandle,
    directoryName: directoryHandle?.name || "",
    targetBinding: localSaveTargetBinding,
    localSaveTargetGeneration,
    localSaveAttemptEpoch
  });
}

function localSaveRequestIsCurrent(request) {
  return Boolean(request && localSaveConfigVerified && localSaveSettings.enabled && !startupRecoveryActive
    && request.directoryHandle === localDirectoryHandle
    && request.targetBinding === localSaveTargetBinding
    && request.localSaveTargetGeneration === localSaveTargetGeneration
    && request.localSaveAttemptEpoch === localSaveAttemptEpoch
    && !localSaveOutcomeUnknown);
}
function localSavePermissionIsApproved() {
  return localSaveConfigVerified && localSaveSettings.enabled && Boolean(localDirectoryHandle)
    && localSavePermissionApprovedGeneration === localSaveTargetGeneration
    && !startupRecoveryActive && !localSaveOutcomeUnknown
    && localSaveState.status !== "save-unknown";
}

function recordLocalConfigFailure(error, stage) {
  const name = /^[A-Za-z]+Error$/.test(error?.name) ? error.name : "Error";
  startupJournal.record(error?.localConfigStage || error?.stage || stage, "error:" + name);
}

function showLocalTargetWriteBlock(code) {
  localSaveOutcomeUnknown = code === "write-outcome-unknown";
  setLocalSaveState("save-unknown", {
    pendingChanges: true, errorCode: code,
    errorMessage: "別のタブの保存中か、前回の保存結果が未確認です。完了を確認してからページを再読み込みしてください。",
    requiresUserAction: true
  }, { persist: false });
}

function canChangeLocalSaveFolder() {
  return (localSaveConfigVerified || Boolean(localLegacyRecoveryHandle))
    && !startupRecoveryActive && !localSaveOutcomeUnknown && !localFolderSelectionInProgress
    && !["saving", "save-unknown"].includes(localSaveState.status);
}

function startLocalFolderInitialization() {
  const epoch = ++localFolderInitEpoch;
  startupJournal.record("localFolderInitialization", "start");
  void startupResilience.withDeadline(
    () => initializeLocalFolderSaving(epoch), startupResilience.LIMITS.localInit, "localFolderInitialization"
  ).then(() => {
    if (epoch === localFolderInitEpoch) startupJournal.record("localFolderInitialization", "complete");
  }).catch((error) => {
    if (epoch !== localFolderInitEpoch || startupRecoveryActive) return;
    ++localFolderInitEpoch; // Reject callbacks from a previously timed-out attempt.
    localSavePermissionApprovedGeneration = -1;
    startupJournal.record("localFolderInitialization", error?.code === "STARTUP_TIMEOUT" ? "timeout" : "error");
    recordLocalConfigFailure(error, "localFolderInitialization");
    if (["write-outcome-unknown", "write-intent-pending"].includes(error?.code)) {
      showLocalTargetWriteBlock(error.code);
      return;
    }
    setLocalSaveState(error?.code === "STARTUP_TIMEOUT" ? "permission-timeout" : "error", {
      pendingChanges: localSaveState.pendingChanges || localWorkspaceChangeVersion > 0,
      errorCode: error?.code || error?.name || "local-init",
      errorMessage: localLegacyRecoveryHandle
        ? "以前の保存先を登録できませんでした。「再接続」するか、フォルダを選び直してください。"
        : "保存先の確認を完了できませんでした。メモの閲覧は可能ですが、ローカル保存は停止しています。",
      requiresUserAction: true
    }, { persist: false });
  });
}

async function persistLocalSaveSettings() {
  await localFs.putConfig(db, LOCAL_CONFIG_STORE_NAME, "settings", localSaveSettings);
}

async function initializeLocalFolderSaving(epoch = localFolderInitEpoch) {
  const current = () => epoch === localFolderInitEpoch && !startupRecoveryActive;
  localSaveConfigVerified = false;
  const support = localSupport();
  const { settings, storedState, writeBlock, handle, binding, exclusions, legacyHandle, migrationError } = await startupResilience.withDeadline(
    () => localFs.initializeLocalTarget(db, LOCAL_CONFIG_STORE_NAME), startupResilience.LIMITS.localConfig, "localTargetConfig"
  );
  if (!current()) return false;
  localSaveState = createLocalSaveState({
    ...storedState, pendingChanges: Boolean(storedState?.pendingChanges) || localWorkspaceChangeVersion > 0
  });
  if (writeBlock) {
    showLocalTargetWriteBlock(writeBlock);
    return true;
  }
  if (migrationError) {
    localLegacyRecoveryHandle = legacyHandle;
    throw migrationError;
  }
  await setLocalSaveTarget(handle, current);
  if (!current()) return false;
  localSaveSettings = { enabled: Boolean(settings?.enabled) };
  localSaveTargetBinding = binding;
  localPendingExclusions = new Set(exclusions?.pending);
  localSaveState = createLocalSaveState({
    ...storedState, directoryName: localDirectoryHandle?.name || storedState?.directoryName || "",
    pendingChanges: Boolean(storedState?.pendingChanges) || localWorkspaceChangeVersion > 0
  });
  localSaveConfigVerified = true;
  if (!support.supported) {
    setLocalSaveState("unsupported", { errorCode: "unsupported", errorMessage: support.reason, requiresUserAction: false }, { persist: false });
    return true;
  }
  if (!localDirectoryHandle || !localSaveSettings.enabled) {
    // Do not wipe pendingChanges when there is no configured folder.
    setLocalSaveState("unconfigured", { directoryName: localDirectoryHandle?.name || "", requiresUserAction: false }, { persist: false });
    return true;
  }
  setLocalSaveState("permission-checking", {
    directoryName: localDirectoryHandle.name, pendingChanges: localSaveState.pendingChanges
  }, { persist: false });
  const generation = localSaveTargetGeneration;
  const permission = await startupResilience.withDeadline(
    () => localFs.queryPermission(localDirectoryHandle, "readwrite"),
    startupResilience.LIMITS.permission, "queryPermission"
  );
  if (!current() || generation !== localSaveTargetGeneration) return false;
  if (permission !== "granted") {
    setLocalSaveState("permission-required", {
      directoryName: localDirectoryHandle.name, errorCode: "permission",
      errorMessage: "保存先への読み書き権限を再接続してください。"
    }, { persist: false });
    return true;
  }
  localSavePermissionApprovedGeneration = generation;
  localSaveState = createLocalSaveState({
    ...localSaveState,
    status: localSaveState.pendingChanges || localWorkspaceChangeVersion > 0 || !localSaveState.lastSuccessAt ? "pending" : "saved",
    directoryName: localDirectoryHandle.name,
    pendingChanges: localSaveState.pendingChanges || localWorkspaceChangeVersion > 0,
    requiresUserAction: false
  });
  renderSaveStatus();
  renderLocalFolderSettings();
  return true;
}

function queueLocalWorkspaceSave(reason = "change") {
  if (suppressLocalSaveQueue || !localSaveSettings.enabled || !localDirectoryHandle) return Promise.resolve(false);
  if (localSaveOutcomeUnknown || startupRecoveryActive) return Promise.resolve(false);
  if (!localSavePermissionIsApproved()) {
    const status = ["permission-timeout", "permission-required", "unsupported", "error"].includes(localSaveState.status)
      ? localSaveState.status : "permission-checking";
    setLocalSaveState(status, {
      pendingChanges: true, directoryName: localDirectoryHandle.name,
      errorMessage: "保存先への権限確認が完了していません。書き込みを停止しています。"
    });
    return Promise.resolve(false);
  }
  const support = localSupport();
  if (!support.supported) {
    setLocalSaveState("unsupported", { errorCode: "unsupported", errorMessage: support.reason, requiresUserAction: false });
    return Promise.resolve(false);
  }
  const unresolved = localScanCandidates.some((candidate) => ["restore", "conflict"].includes(candidate.classification.type));
  if (unresolved) {
    const scanState = resolveLocalScanState(localSaveState, localScanCandidates) || {
      status: "conflict",
      patch: {
        errorCode: "scan-pending",
        errorMessage: "ローカルに復元または競合の確認が必要なMarkdownがあります。",
        requiresUserAction: true
      }
    };
    setLocalSaveState(scanState.status, {
      ...scanState.patch,
      directoryName: localDirectoryHandle.name,
      pendingChanges: localSaveState.pendingChanges || reason !== "startup"
    });
    return Promise.resolve(false);
  }
  setLocalSaveState("pending", { directoryName: localDirectoryHandle.name, errorCode: "", errorMessage: "", requiresUserAction: false });
  const execution = localSaveQueue.enqueue(reason);
  const queued = startupResilience.withDeadline(
    () => execution, 120000, "localWorkspaceWrite"
  ).catch((error) => {
    if (error?.code === "STARTUP_TIMEOUT" && !localSaveOutcomeUnknown) {
      ++localSaveAttemptEpoch;
      localSaveOutcomeUnknown = true;
      localSavePermissionApprovedGeneration = -1;
      setLocalSaveState("save-unknown", {
        pendingChanges: true, errorCode: "write-outcome-unknown",
        errorMessage: "保存結果を確認できません。進行中の書き込みが残る可能性があり、再実行は停止しました。",
        requiresUserAction: true
      });
    }
    throw error;
  });
  queued.catch(() => console.warn("Local workspace save failed"));
  return queued;
}

async function optionalLocalText(root, path) {
  try { return await localFs.readText(root, path); }
  catch (error) {
    if (error?.name === "NotFoundError") return null;
    throw error;
  }
}

function localOutputConflict(path) {
  return Object.assign(new Error(`保存予定の「${path}」を安全に更新できません。既存ファイルと除外設定を確認してください。`), { code: "local-output-conflict" });
}

async function localOutputHash(content) {
  const bytes = await new Blob([content]).arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isLegacyWorkspaceManifest(text, savedAt, plannedManifest) {
  if (!savedAt || !text) return false;
  let existing;
  try { existing = JSON.parse(text); } catch { return false; }
  const counts = ["notesCount", "collectionsCount", "tagsCount", "assetsCount"];
  if (typeof existing?.appVersion !== "string" || !counts.every((key) => Number.isSafeInteger(existing[key]) && existing[key] >= 0)) return false;
  const expected = { ...plannedManifest, appVersion: existing.appVersion, savedAt, exportedAt: savedAt };
  for (const key of counts) expected[key] = existing[key];
  return text === `${JSON.stringify(expected, null, 2)}\n`;
}

async function preflightLocalOutput({ root, storedSync, nextSync, backupFiles, manifest }) {
  const pathKey = (path) => String(path).replace(/\\/g, "/").toLowerCase();
  const reserved = new Set(nextSync.excluded.map(pathKey));
  const managedAssets = new Set(Object.values(storedSync.assets).map((asset) => pathKey(`assets/${asset?.fileName}`)));
  const unchanged = new Set();
  const metadataHashes = {};
  for (const file of [...backupFiles, { name: "sync-state.json" }]) {
    const key = pathKey(file.name);
    if (reserved.has(key)) throw localOutputConflict(file.name);
    reserved.add(key);
    if (key.startsWith("notes/") || key === "sync-state.json") continue;

    const current = root ? await localFs.readFile(root, file.name).catch((error) => {
      if (error?.name === "NotFoundError") return null;
      throw error;
    }) : null;
    if (key.startsWith("assets/")) {
      if (!current && managedAssets.has(key)) throw localOutputConflict(file.name);
      if (current) {
        if (await localOutputHash(current) !== await localOutputHash(file.content)) throw localOutputConflict(file.name);
        unchanged.add(file.name);
      }
      continue;
    }

    const plannedHash = await localOutputHash(file.content);
    metadataHashes[file.name] = plannedHash;
    const previousHash = storedSync.metadataHashes?.[file.name];
    if (!current) {
      if (previousHash || storedSync.savedAt) throw localOutputConflict(file.name);
      continue;
    }
    const currentHash = await localOutputHash(current);
    if (currentHash === plannedHash) {
      unchanged.add(file.name);
      continue;
    }
    if (previousHash ? currentHash === previousHash : key === "manifest.json" && isLegacyWorkspaceManifest(await current.text(), storedSync.savedAt, manifest)) continue;
    throw localOutputConflict(file.name);
  }
  return { metadataHashes, unchanged };
}

function buildLocalSaveLiveNoteIndex(onVisit = null) {
  // Values are live references for this metadata batch, not local-file snapshots.
  const liveNotesById = new Map();
  notes.forEach((note) => {
    if (onVisit) onVisit(note.id, "note");
    liveNotesById.set(note.id, note);
  });
  noteLiveDrafts.forEach((draft, noteId) => {
    if (onVisit) onVisit(noteId, "draft");
    liveNotesById.set(noteId, draft);
  });
  return liveNotesById;
}

function localSavePlanMatchesRevision(plan, liveNotesById) {
  const liveNote = liveNotesById.get(plan?.note?.id);
  return Boolean(liveNote)
    && normalizeNoteRevision(liveNote.revision) === normalizeNoteRevision(plan.startRevision);
}

function localSaveMetadataStaleError() {
  const error = new Error("Local workspace save metadata request is stale");
  error.code = "LOCAL_SAVE_METADATA_STALE";
  return error;
}

async function applyLocalSaveMetadata(plans, options) {
  options ||= {};
  const liveNoteIndexFactory = options.liveNoteIndexFactory || buildLocalSaveLiveNoteIndex;
  const isCurrent = typeof options.isCurrent === "function" ? options.isCurrent : () => true;
  plans.forEach((plan) => {
    const error = noteSaveFoundation.terminalError(plan.note.id);
    if (error) throw error;
  });
  const liveNotesById = liveNoteIndexFactory();
  const eligiblePlans = plans.filter((plan) => localSavePlanMatchesRevision(plan, liveNotesById));
  const expectedRevisionsAfterMetadata = new Map(plans.map((plan) => [
    plan.note.id,
    normalizeNoteRevision(plan.startRevision)
  ]));
  if (!eligiblePlans.length) {
    if (!isCurrent()) return { expectedRevisionsAfterMetadata, liveNotesById, results: [], stale: true };
    if (plans.length && !isPopoutWindow) renderList();
    return { expectedRevisionsAfterMetadata, liveNotesById, results: [], stale: false };
  }

  const savedMetadata = new Map(eligiblePlans.map((plan) => [plan.note.id, {
    localCreatedAt: plan.note.localCreatedAt,
    localSavedAt: plan.note.localSavedAt
  }]));
  const expectedRevisions = new Map(eligiblePlans.map((plan) => [
    plan.note.id,
    normalizeNoteRevision(plan.startRevision)
  ]));
  if (typeof options.beforeMetadataTransaction === "function") {
    await options.beforeMetadataTransaction();
  }
  if (!isCurrent()) {
    return { expectedRevisionsAfterMetadata, liveNotesById, results: [], stale: true };
  }
  let results;
  try {
    results = await mutateNotesAtomically(eligiblePlans.map((plan) => plan.note.id), (note) => {
      const metadata = savedMetadata.get(note.id);
      if (!metadata) return false;
      note.localCreatedAt = note.localCreatedAt || metadata.localCreatedAt;
      note.localSavedAt = metadata.localSavedAt;
    }, (items) => updateNotesTransaction(items, {
      markLocalPending: false, preserveStoredCodexThread: true, localRequest: options.localRequest,
      validateBeforePut: () => { if (!isCurrent()) throw localSaveMetadataStaleError(); }
    }), {
      allowedChangedFields: ["localCreatedAt", "localSavedAt"],
      applyCommittedChangesWhenDirty: false,
      captureCurrentDraft: false,
      clearScheduledSaves: false,
      expectedRevisions,
      invalidateTermRelations: false,
      liveNotesById,
      render: "list",
      validateBeforeWrite: () => {
        if (!isCurrent()) throw localSaveMetadataStaleError();
      }
    });
  } catch (error) {
    if (!["LOCAL_SAVE_METADATA_STALE", "local-target-changed"].includes(error?.code)) throw error;
    return { expectedRevisionsAfterMetadata, liveNotesById, results: [], stale: true };
  }
  results.forEach(({ request }) => {
    expectedRevisionsAfterMetadata.set(request.noteId, request.revision);
  });
  if (!results.length && plans.length && !isPopoutWindow) renderList();
  return { expectedRevisionsAfterMetadata, liveNotesById, results, stale: false };
}

function localSaveBoundaryChanged(plans, expectedRevisionsAfterMetadata, liveNotesById) {
  return plans.some((plan) => {
    const liveNote = liveNotesById.get(plan.note.id);
    return !liveNote
      || normalizeNoteRevision(liveNote.revision) !== expectedRevisionsAfterMetadata.get(plan.note.id);
  });
}

async function performLocalWorkspaceSave(reason = "change") {
  const request = createLocalSaveRequest(reason);
  if (!localSaveSettings.enabled || !request.directoryHandle) return false;
  if (!localSavePermissionIsApproved() || !localSaveRequestIsCurrent(request)) return false;
  let permission;
  try {
    permission = await startupResilience.withDeadline(
      () => localFs.queryPermission(request.directoryHandle, "readwrite"),
      startupResilience.LIMITS.permission, "localSavePermission"
    );
  } catch (error) {
    if (localSaveRequestIsCurrent(request)) {
      localSavePermissionApprovedGeneration = -1;
      setLocalSaveState(error?.code === "STARTUP_TIMEOUT" ? "permission-timeout" : "error", {
        directoryName: request.directoryName, pendingChanges: true,
        errorCode: error?.code || error?.name || "permission",
        errorMessage: "保存先の権限確認に失敗しました。書き込みは実施していません。"
      });
    }
    throw error;
  }
  if (!localSaveRequestIsCurrent(request)) return false;
  if (permission !== "granted") {
    localSavePermissionApprovedGeneration = -1;
    setLocalSaveState("permission-required", { directoryName: request.directoryName,
      pendingChanges: true, errorCode: "permission", errorMessage: "保存先への読み書き権限を再接続してください。" });
    throw new Error("ローカル保存には再接続が必要です");
  }

  if (!localSaveRequestIsCurrent(request)) return false;
  const owner = crypto.randomUUID();
  let claimed;
  try {
    claimed = await startupResilience.withDeadline(
      () => localFs.claimWriteIntent(db, LOCAL_CONFIG_STORE_NAME, owner),
      startupResilience.LIMITS.localConfig, "localWriteIntent"
    );
  } catch (error) {
    if (localSaveRequestIsCurrent(request)) {
      localSaveOutcomeUnknown = true;
      localSavePermissionApprovedGeneration = -1;
      setLocalSaveState("save-unknown", { pendingChanges: true, errorCode: "write-intent-unconfirmed",
        errorMessage: "保存開始の記録を確認できません。再保存を停止しました。", requiresUserAction: true });
    }
    throw error;
  }
  if (!claimed) {
    if (localSaveRequestIsCurrent(request)) {
      setLocalSaveState("pending", {
        pendingChanges: true, errorCode: "write-intent-pending",
        errorMessage: "別のタブで保存中か、前回の保存結果が未確認です。保存を開始しませんでした。",
        requiresUserAction: true
      });
    }
    return false;
  }

  const assertCurrent = () => {
    if (!localSaveRequestIsCurrent(request)) throw new Error("Local save is no longer current");
  };
  // Keep the intent if files may be partial. A stale tab cannot clear someone
  // else's intent, and an in-flight request is never cleared by the deadline.
  let filesMayBePartial = false;
  let releaseAttempted = false;
  async function releaseIntent() {
    releaseAttempted = true;
    try {
      return await startupResilience.withDeadline(
        () => localFs.completeWriteIntent(db, LOCAL_CONFIG_STORE_NAME, owner),
        startupResilience.LIMITS.localConfig, "localWriteCompletion"
      );
    } catch {
      return false;
    }
  }
  function markWriteOutcomeUnknown() {
    localSaveOutcomeUnknown = true;
    localSavePermissionApprovedGeneration = -1;
    setLocalSaveState("save-unknown", {
      pendingChanges: true, errorCode: "write-outcome-unknown",
      errorMessage: "ローカルファイルの保存結果を確認できません。再保存を停止しました。",
      requiresUserAction: true
    });
  }
  try {
    if (!localSaveRequestIsCurrent(request)) return false;
    setLocalSaveState("saving", { directoryName: request.directoryName, pendingChanges: true, errorCode: "", errorMessage: "", requiresUserAction: false });
    normalizeEditorFigureIdsBeforeSave();
    const savedAt = new Date().toISOString();
    const savedChangeVersion = localWorkspaceChangeVersion;
    const resolvedConflicts = new Map(localConflictResolutions);
    // getAllNotes() may overlay live drafts, so clone exactly once at the local-save boundary.
    const storedNotes = (await getAllNotes()).map(cloneNoteSnapshot);
    if (!localSaveRequestIsCurrent(request)) return false;
    // Check the shared target and snapshot exclusions before touching the folder.
    const sharedExclusions = await localFs.getTargetExclusions(db, LOCAL_CONFIG_STORE_NAME, request.targetBinding);
    if (!localSaveRequestIsCurrent(request)) return false;
    const root = await localFs.resolveWorkspaceRoot(request.directoryHandle, false).catch((error) => {
      if (error?.name === "NotFoundError") return null;
      throw error;
    });
    const syncText = root ? await optionalLocalText(root, "sync-state.json") : null;
    const rawSync = syncText === null ? normalizeSyncState() : JSON.parse(syncText);
    if (rawSync?.formatVersion !== 1 || [rawSync.notes, rawSync.assets].some((section) =>
      !section || typeof section !== "object" || Array.isArray(section)) || !Array.isArray(rawSync.excluded)) {
      throw localOutputConflict("sync-state.json");
    }
    const storedSync = normalizeSyncState(rawSync);
    const acceptedExclusions = sharedExclusions.pending;
    const nextSync = { ...storedSync, notes: { ...storedSync.notes }, assets: { ...storedSync.assets } };
    nextSync.excluded = [...new Set([...nextSync.excluded, ...sharedExclusions.committed, ...acceptedExclusions])];
    const storedCollections = await getAllCollections();
    const storedTags = await getAllTagDefinitions();
    const plans = [];
    const assetPlans = new Map();

    for (const note of storedNotes) {
      const savedNote = applyLocalSaveSuccess(note, savedAt);
      const previous = nextSync.notes[note.id] || {};
      const resolution = resolvedConflicts.get(note.id);
      const fileName = previous.fileName || localConflictResolutionFileName(resolution, note.id) || safeStableNoteFileName(note, sanitizeWindowsName);
      const noteAttachments = await getAttachmentsForMemo(note.id);
      const attachmentFiles = noteAttachments.map((attachment) => {
        const assetFileName = nextSync.assets[attachment.id]?.fileName || `${attachment.id}.${attachmentExtension(attachment)}`;
        assetPlans.set(attachment.id, { ...attachment, fileName: assetFileName });
        nextSync.assets[attachment.id] = { fileName: assetFileName, memoId: note.id, mimeType: attachment.mimeType || attachment.blob?.type || "" };
        return { id: attachment.id, fileName: assetFileName };
      });
      const markdown = serializeLocalNote(savedNote, savedNote.body, attachmentFiles);
      const hash = contentHash(markdown);
      if (!resolution) {
        const writePath = `notes/${fileName}`;
        const currentText = root ? await optionalLocalText(root, writePath) : null;
        if ((currentText === null && previous.hash) || (currentText !== null && !previous.hash)) {
          throw localOutputConflict(writePath);
        }
        const currentHash = currentText == null ? null : contentHash(currentText);
        const currentComparableHash = currentText == null ? null : managedMarkdownComparableHash(currentText);
        const nextComparableHash = managedMarkdownComparableHash(markdown);
        if (hasExternalModification(previous.hash, currentHash, hash, currentComparableHash, nextComparableHash)) {
          const conflict = new Error(`「${note.title}」はローカルで変更されています。確認してから保存してください。`);
          conflict.code = "conflict";
          throw conflict;
        }
      }
      plans.push({
        note: savedNote,
        startRevision: normalizeNoteRevision(note.revision),
        fileName,
        markdown,
        hash,
        attachmentIds: attachmentFiles.map((item) => item.id)
      });
    }

    plans.forEach((plan) => {
      nextSync.notes[plan.note.id] = { fileName: plan.fileName, hash: plan.hash, attachmentIds: plan.attachmentIds };
    });
    nextSync.savedAt = savedAt;
    const manifest = buildManifest({ appVersion: APP_VERSION, savedAt, notes: storedNotes, collections: storedCollections, tags: storedTags, assetsCount: assetPlans.size });
    const backupFiles = buildPortableBackupFiles({
      manifest,
      collections: JSON.parse(serializeCollections(storedCollections)),
      tagDefinitions: storedTags,
      notePlans: plans,
      assetPlans: [...assetPlans.values()],
      normalizeTagDefinitions
    });
    for (const plan of plans) {
      const resolution = resolvedConflicts.get(plan.note.id);
      if (!resolution) continue;
      const writePath = `notes/${plan.fileName}`;
      const currentText = root ? await optionalLocalText(root, resolution.confirmedPath) : null;
      const currentLocalHash = currentText == null ? null : contentHash(currentText);
      if (localConflictResolutionMatches(resolution, {
        noteId: plan.note.id,
        confirmedPath: resolution.confirmedPath,
        writePath,
        currentLocalHash
      })) continue;
      deleteLocalConflictResolution(localConflictResolutions, plan.note.id, resolution);
      const conflict = new Error(`「${plan.note.title}」は競合解決後にローカルで変更されています。もう一度確認してから保存してください。`);
      conflict.code = "conflict";
      throw conflict;
    }
    const preflight = await preflightLocalOutput({ root, storedSync, nextSync, backupFiles, manifest });
    nextSync.metadataHashes = preflight.metadataHashes;
    if (!localSaveRequestIsCurrent(request)) return false;
    filesMayBePartial = true;
    const layout = await localFs.ensureWorkspaceLayout(request.directoryHandle, assertCurrent);
    for (const file of backupFiles) {
      if (!localSaveRequestIsCurrent(request)) return false;
      if (preflight.unchanged.has(file.name)) continue;
      await localFs.writeFile(layout.root, file.name, file.content, assertCurrent);
    }
    if (!localSaveRequestIsCurrent(request)) return false;
    filesMayBePartial = true;
    await localFs.writeJson(layout.root, "sync-state.json", nextSync, assertCurrent);
    filesMayBePartial = false;

    if (!localSaveRequestIsCurrent(request)) {
      console.log("Stale local workspace save completed", { reason, localSaveTargetGeneration: request.localSaveTargetGeneration });
      return false;
    }

    const metadataResult = await applyLocalSaveMetadata(plans, {
      beforeMetadataTransaction: performLocalWorkspaceSave.beforeMetadataTransaction,
      localRequest: request,
      isCurrent: () => localSaveRequestIsCurrent(request)
    });
    if (metadataResult.stale || !localSaveRequestIsCurrent(request)) return false;
    await localFs.removePendingExclusions(db, LOCAL_CONFIG_STORE_NAME, acceptedExclusions, request.targetBinding);
    if (!localSaveRequestIsCurrent(request)) return false;
    if (!await releaseIntent()) {
      if (localSaveRequestIsCurrent(request)) markWriteOutcomeUnknown();
      return false;
    }
    if (!localSaveRequestIsCurrent(request)) return false;
    const remainingExclusions = await localFs.getTargetExclusions(db, LOCAL_CONFIG_STORE_NAME, request.targetBinding);
    if (!localSaveRequestIsCurrent(request)) return false;
    localSyncState = nextSync;
    localPendingExclusions = new Set(remainingExclusions.pending);
    plans.forEach((plan) => {
      const resolution = resolvedConflicts.get(plan.note.id);
      if (resolution) deleteLocalConflictResolution(localConflictResolutions, plan.note.id, resolution);
    });
    const changedDuringSave = localWorkspaceChangeVersion !== savedChangeVersion
      || localPendingExclusions.size > 0
      || localSaveBoundaryChanged(plans, metadataResult.expectedRevisionsAfterMetadata, metadataResult.liveNotesById);
    setLocalSaveState(changedDuringSave ? "pending" : "saved", {
      directoryName: request.directoryName,
      lastSuccessAt: savedAt,
      pendingChanges: changedDuringSave
    });
    renderNoteMeta();
    console.log("Local workspace saved", { reason, notes: plans.length, assets: assetPlans.size });
    return true;
  } catch (error) {
    if (localSaveRequestIsCurrent(request)) {
      if (filesMayBePartial) {
        markWriteOutcomeUnknown();
      } else {
        const failure = classifyLocalSaveFailure(error);
        setLocalSaveState(failure.status, { directoryName: request.directoryName, ...failure });
      }
    }
    throw error;
  } finally {
    if (!releaseAttempted && !filesMayBePartial && !localSaveOutcomeUnknown && !await releaseIntent()) {
      if (localSaveRequestIsCurrent(request)) markWriteOutcomeUnknown();
    }
  }
}

async function selectLocalSaveFolder(reconnectLegacy = false) {
  if (!canChangeLocalSaveFolder() || !localSupport().supported) return false;
  const legacyHandle = localLegacyRecoveryHandle;
  const expected = localSaveTargetBinding;
  ++localFolderInitEpoch;
  const selectionEpoch = ++localFolderSelectionEpoch;
  const current = () => selectionEpoch === localFolderSelectionEpoch && !startupRecoveryActive && !localSaveOutcomeUnknown;
  localFolderSelectionInProgress = true;
  renderLocalFolderSettings();
  let stage = "selectDirectory";
  let connected = false;
  try {
    const handle = reconnectLegacy ? legacyHandle : await localFs.selectDirectory(window);
    stage = reconnectLegacy ? "reconnectLegacyPermission" : "selectFolderPermission";
    const permission = await startupResilience.withDeadline(
      () => reconnectLegacy ? localFs.requestPermission(handle, "readwrite") : localFs.queryPermission(handle, "readwrite"),
      startupResilience.LIMITS.permission, stage
    );
    if (permission !== "granted") {
      if (!reconnectLegacy) stage = "selectFolderRequest";
      if (reconnectLegacy || await startupResilience.withDeadline(
        () => localFs.requestPermission(handle, "readwrite"), startupResilience.LIMITS.permission, stage
      ) !== "granted") {
        throw Object.assign(new Error(), { name: "NotAllowedError" });
      }
    }
    if (!current()) return false;
    stage = "localTargetRegistration";
    const { binding, pending, state } = await startupResilience.withDeadline(
      () => localFs.selectLocalTarget(db, LOCAL_CONFIG_STORE_NAME, handle,
        (left, right) => localSaveTargetsMatch(left, right, true), current, expected, { legacyHandle, updateSettings: true }),
      startupResilience.LIMITS.localInit, stage
    );
    await setLocalSaveTarget(handle, current);
    if (!current() || localDirectoryHandle !== handle) return false;
    localSaveTargetBinding = binding;
    localLegacyRecoveryHandle = null;
    localPendingExclusions = new Set(pending);
    localSyncState = normalizeSyncState();
    localScanCandidates = [];
    localConflictResolutions.clear();
    localSaveSettings = { enabled: true };
    localSaveConfigVerified = true;
    localSavePermissionApprovedGeneration = localSaveTargetGeneration;
    setLocalSaveState("pending", state, { persist: false });
    renderLocalScanResults();
    connected = true;
    return true;
  } catch (error) {
    if (!current() || (stage === "selectDirectory" && error?.name === "AbortError")) return false;
    recordLocalConfigFailure(error, stage);
    if (["write-outcome-unknown", "write-intent-pending"].includes(error?.code)) {
      localSavePermissionApprovedGeneration = -1;
      showLocalTargetWriteBlock(error.code);
      return false;
    }
    const reload = error?.code === "local-target-changed" || (stage === "localTargetRegistration" && error?.code === "STARTUP_TIMEOUT");
    if (reload) {
      ++localFolderSelectionEpoch;
      localSaveConfigVerified = false;
      localLegacyRecoveryHandle = null;
      localSavePermissionApprovedGeneration = -1;
    }
    setLocalSaveState(error?.name === "NotAllowedError" ? "permission-required" : "error", {
      errorCode: error?.code || error?.name || "Error",
      errorMessage: reload ? "保存先の設定を確認するため、ページを再読み込みしてください。"
        : error?.name === "NotAllowedError" ? "保存先への読み書き権限が許可されませんでした。"
        : "保存先を登録できませんでした。フォルダを選び直してください。",
      requiresUserAction: true
    }, { persist: false });
    return false;
  } finally {
    localFolderSelectionInProgress = false;
    renderLocalFolderSettings();
    if (connected) localFolderStatus.textContent = "接続しました。「ローカルへ保存」を押すまでファイルは変更しません。";
  }
}

async function reconnectLocalSaveFolder() {
  if (!canChangeLocalSaveFolder()) return false;
  if (localLegacyRecoveryHandle) return selectLocalSaveFolder(true);
  if (!localDirectoryHandle) return selectLocalSaveFolder();
  const epoch = ++localFolderInitEpoch;
  localSavePermissionApprovedGeneration = -1;
  const request = createLocalSaveRequest("reconnect");
  try {
    const permission = await startupResilience.withDeadline(
      () => localFs.requestPermission(request.directoryHandle, "readwrite"),
      startupResilience.LIMITS.permission, "reconnectPermission"
    );
    if (epoch !== localFolderInitEpoch || !localSaveRequestIsCurrent(request)) return false;
    if (permission !== "granted") {
      const denied = Object.assign(new Error("保存先への読み書き権限が許可されませんでした"), { code: "permission" });
      const failure = classifyLocalSaveFailure(denied);
      recordLocalConfigFailure(denied, "reconnectPermission");
      setLocalSaveState(failure.status, { directoryName: localDirectoryHandle.name, ...failure }, { persist: false });
      return false;
    }
    const storedState = await startupResilience.withDeadline(
      () => localFs.verifyLocalTarget(db, LOCAL_CONFIG_STORE_NAME, request.targetBinding),
      startupResilience.LIMITS.localConfig, "verifyLocalTarget"
    );
    if (epoch !== localFolderInitEpoch || !localSaveRequestIsCurrent(request)) return false;
    localSavePermissionApprovedGeneration = localSaveTargetGeneration;
    const status = localSaveState.pendingChanges || storedState?.pendingChanges || !localSaveState.lastSuccessAt ? "pending" : "saved";
    setLocalSaveState(status, {
      directoryName: localDirectoryHandle.name,
      lastSuccessAt: localSaveState.lastSuccessAt,
      errorCode: "",
      errorMessage: "",
      requiresUserAction: false
    }, { persist: false });
    localFolderStatus.textContent = "再接続しました。外部変更の確認または保存は、対応するボタンを押したときに実行します。";
    return true;
  } catch (error) {
    if (epoch !== localFolderInitEpoch || !localSaveRequestIsCurrent(request)) return false;
    recordLocalConfigFailure(error, "reconnectPermission");
    if (["write-outcome-unknown", "write-intent-pending"].includes(error?.code)) {
      showLocalTargetWriteBlock(error.code);
      return false;
    }
    if (error?.code === "local-target-changed") localSaveConfigVerified = false;
    setLocalSaveState(error?.code === "STARTUP_TIMEOUT" ? "permission-timeout" : "error", {
      errorCode: error?.code || error?.name || "Error",
      errorMessage: "保存先を確認できませんでした。ページを再読み込みしてください。"
    }, { persist: false });
    return false;
  }
}

async function disconnectLocalSaveFolder() {
  if (!localSaveConfigVerified || !canChangeLocalSaveFolder()) return false;
  localSavePermissionApprovedGeneration = -1;
  ++localFolderInitEpoch;
  const selectionEpoch = ++localFolderSelectionEpoch;
  try {
    const { binding, state } = await localFs.selectLocalTarget(db, LOCAL_CONFIG_STORE_NAME, null, localSaveTargetsMatch,
      () => selectionEpoch === localFolderSelectionEpoch, localSaveTargetBinding, { updateSettings: true });
    if (selectionEpoch !== localFolderSelectionEpoch) return false;
    localSaveTargetBinding = binding;
    localSaveSettings = { enabled: false };
    await setLocalSaveTarget(null);
    if (selectionEpoch !== localFolderSelectionEpoch) return false;
    localSyncState = normalizeSyncState();
    localScanCandidates = [];
    localConflictResolutions.clear();
    localPendingExclusions.clear();
    setLocalSaveState("unconfigured", state, { persist: false });
  } catch (error) {
    if (selectionEpoch !== localFolderSelectionEpoch) return false;
    recordLocalConfigFailure(error, "disconnectLocalTarget");
    if (["write-outcome-unknown", "write-intent-pending"].includes(error?.code)) {
      showLocalTargetWriteBlock(error.code);
      return false;
    }
    if (error?.code === "local-target-changed") localSaveConfigVerified = false;
    setLocalSaveState("error", {
      errorCode: error?.code || error?.name || "Error",
      errorMessage: "保存先の接続を解除できませんでした。ページを再読み込みしてください。"
    }, { persist: false });
    return false;
  }
  renderLocalScanResults();
}

async function setLocalSaveEnabled(enabled) {
  if (!localSaveConfigVerified || !canChangeLocalSaveFolder()) return false;
  const epoch = ++localFolderInitEpoch;
  if (!enabled) ++localSaveAttemptEpoch;
  ++localFolderSelectionEpoch;
  localSavePermissionApprovedGeneration = -1;
  localSaveSettings = { enabled: Boolean(enabled) };
  await persistLocalSaveSettings();
  if (epoch !== localFolderInitEpoch) return false;
  if (!enabled) {
    setLocalSaveState("unconfigured", { directoryName: localDirectoryHandle?.name || "", pendingChanges: localSaveState.pendingChanges, requiresUserAction: false });
    return;
  }
  if (!localDirectoryHandle) {
    setLocalSaveState("unconfigured", { errorMessage: "フォルダを選択してください。", directoryName: "" });
    return;
  }
  const request = createLocalSaveRequest("enable");
  let permission;
  try {
    permission = await startupResilience.withDeadline(
      () => localFs.queryPermission(request.directoryHandle, "readwrite"),
      startupResilience.LIMITS.permission, "enablePermission"
    );
  } catch (error) {
    if (epoch === localFolderInitEpoch && localSaveRequestIsCurrent(request)) {
      setLocalSaveState(error?.code === "STARTUP_TIMEOUT" ? "permission-timeout" : "error", {
        pendingChanges: localSaveState.pendingChanges,
        errorCode: error?.code || error?.name || "permission",
        errorMessage: "保存先の権限確認を完了できませんでした。再接続してください。"
      });
    }
    return;
  }
  if (epoch !== localFolderInitEpoch || !localSaveRequestIsCurrent(request)) return;
  if (permission !== "granted") {
    setLocalSaveState("permission-required", { directoryName: localDirectoryHandle.name, errorCode: "permission", errorMessage: "再接続を押して権限を許可してください。" });
    return;
  }
  localSavePermissionApprovedGeneration = localSaveTargetGeneration;
  setLocalSaveState("pending", {
    directoryName: localDirectoryHandle.name,
    pendingChanges: true,
    errorCode: "",
    errorMessage: "",
    requiresUserAction: false
  });
}

function localMimeType(fileName, fallback = "") {
  const extension = String(fileName || "").toLowerCase().match(/\.([^.]+)$/)?.[1] || "";
  return fallback || ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", pdf: "application/pdf" })[extension] || "application/octet-stream";
}

async function scanExternalLocalMarkdown({
  automatic = false, throwOnError = false, request = createLocalSaveRequest("scan")
} = {}) {
  const emptyAnalysis = { candidates: [], appAheadNoteIds: [], needsLocalSave: false };
  if (!request.directoryHandle) return emptyAnalysis;
  let permission;
  try {
    permission = await startupResilience.withDeadline(
      () => localFs.queryPermission(request.directoryHandle, "read"),
      startupResilience.LIMITS.permission, "scanPermission"
    );
  } catch (error) {
    if (throwOnError) throw error;
    if (!automatic && localSaveRequestIsCurrent(request)) {
      setLocalSaveState("permission-timeout", { pendingChanges: localSaveState.pendingChanges,
        errorCode: error?.code || error?.name || "permission",
        errorMessage: "保存先の確認に失敗しました。スキャンを開始していません。" });
    }
    return emptyAnalysis;
  }
  if (!localSaveRequestIsCurrent(request)) return emptyAnalysis;
  if (permission !== "granted") {
    if (!automatic) setLocalSaveState("permission-required", { errorCode: "permission", errorMessage: "再接続して読み取り権限を許可してください。" });
    if (throwOnError) throw Object.assign(new Error("再接続して読み取り権限を許可してください。"), { code: "permission" });
    return emptyAnalysis;
  }
  try {
    const root = await localFs.resolveWorkspaceRoot(request.directoryHandle, false).catch((error) => {
      if (error?.name === "NotFoundError") return null;
      throw error;
    });
    const syncState = root
      ? normalizeSyncState(await localFs.readJson(root, "sync-state.json", normalizeSyncState()))
      : normalizeSyncState();
    const shared = await localFs.getTargetExclusions(db, LOCAL_CONFIG_STORE_NAME, request.targetBinding);
    if (!localSaveRequestIsCurrent(request)) return emptyAnalysis;
    syncState.excluded = [...new Set([...syncState.excluded, ...shared.pending, ...shared.committed])];
    const files = await localFs.scanMarkdownFiles(request.directoryHandle);
    const analysis = await buildLocalScanAnalysis({
      files,
      syncState,
      notes,
      parseNote: parseLocalNote,
      serializeNote: serializeLocalNote,
      getAttachmentsForNote: getAttachmentsForMemo,
      resolvedConflicts: localConflictResolutions
    });
    if (!localSaveRequestIsCurrent(request)) return emptyAnalysis;
    localSyncState = syncState;
    localPendingExclusions = new Set(shared.pending);
    analysis.invalidatedResolutionNoteIds.forEach((noteId) => deleteLocalConflictResolution(localConflictResolutions, noteId));
    localScanCandidates = analysis.candidates;
    await reconcileLocalScanCandidates({
      markPendingChanges: analysis.needsLocalSave
    });
    if (!automatic) localFolderStatus.textContent = localScanCandidates.length ? `${localScanCandidates.length}件を確認してください。自動上書きはしません。` : "新しい外部Markdownはありません。";
    return analysis;
  } catch (error) {
    if (!automatic) localFolderStatus.textContent = `再スキャンに失敗しました: ${error.message || error}`;
    if (throwOnError) throw error;
    return emptyAnalysis;
  }
}

async function reconcileLocalScanCandidates({
  markPendingChanges = false
} = {}) {
  const scanState = resolveLocalScanState(localSaveState, localScanCandidates);
  if (scanState) {
    const status = markPendingChanges && scanState.status === "saved" ? "pending" : scanState.status;
    setLocalSaveState(status, {
      ...scanState.patch,
      ...(markPendingChanges ? { pendingChanges: true } : {})
    });
  } else if (markPendingChanges) {
    const protectedStatus = localSaveState.errorCode === "local-output-conflict"
      || ["permission-required", "error", "unsupported"].includes(localSaveState.status);
    setLocalSaveState(protectedStatus ? localSaveState.status : "pending", {
      pendingChanges: true,
      lastAttemptAt: localSaveState.lastAttemptAt,
      ...(protectedStatus ? {} : { errorCode: "", errorMessage: "", requiresUserAction: false })
    });
  }
  renderLocalScanResults();
  return !localScanCandidates.some((candidate) => ["restore", "conflict"].includes(candidate.classification.type));
}

async function scanExternalLocalMarkdownAfterSaves({ automatic = false, reason = "before-scan" } = {}) {
  await flushSave();
  return runLocalScanAfterQueue({
    queue: localSaveQueue,
    reason,
    scan: () => scanExternalLocalMarkdown({ automatic }),
    onSaveError: (error) => console.warn("Pending local save before scan failed", error)
  });
}

async function saveLocalWorkspaceNow(reason = "manual") {
  if (localSaveOutcomeUnknown || startupRecoveryActive) return false;
  if (!localSaveSettings.enabled || !localDirectoryHandle) {
    setLocalSaveState("unconfigured", { errorMessage: "先にローカル保存先を選択してください。", requiresUserAction: true });
    return false;
  }
  const outcome = await runManualLocalSave({
    flushBrowserSave: flushSave,
    waitForLocalSave: () => startupResilience.withDeadline(
      () => localSaveQueue.flush(`${reason}-before-scan`), 120000, "previousLocalWorkspaceWrite"
    ),
    scan: () => scanExternalLocalMarkdown({ automatic: false, throwOnError: true }),
    hasBlockingCandidates: (analysis) => analysis.candidates.some((candidate) => ["restore", "conflict"].includes(candidate.classification.type)),
    requestLocalSave: () => queueLocalWorkspaceSave(reason),
    flushLocalSave: () => localSaveQueue.flush(reason),
    onPreviousSaveError: (error) => console.warn("Previous local save before manual save failed", error),
    scanAfterSaveError: () => scanExternalLocalMarkdown({ automatic: false }).catch(() => {})
  });
  return outcome.saved;
}

async function candidateAttachments(candidate, memoId, directoryHandle = localDirectoryHandle) {
  const { assets: syncAssets } = localSyncState;
  const root = await localFs.resolveWorkspaceRoot(directoryHandle, false);
  const assets = [];
  const records = [];
  const occupiedIds = new Set(Object.keys(syncAssets));
  for (const relativePath of candidate.parsed.assetPaths) {
    const fileName = relativePath.split("/").pop();
    const known = Object.entries(syncAssets).find(([, value]) => value.fileName === fileName);
    const knownId = known?.[0] || "";
    const existingAttachment = knownId ? await getAttachmentRecord(knownId) : null;
    const id = resolveImportedAttachmentId({
      knownId,
      existingAttachment,
      targetMemoId: memoId,
      occupiedIds,
      createId: () => crypto.randomUUID()
    });
    occupiedIds.add(id);
    try {
      const file = await localFs.readFile(root, relativePath.replace(/^\.\.\//, ""));
      const mimeType = localMimeType(fileName, file.type);
      assets.push({ path: relativePath, id, sourceId: knownId || null });
      records.push({ id, memoId, fileName, mimeType, kind: mimeType.startsWith("image/") ? "image" : "pdf", size: file.size, blob: file, createdAt: new Date().toISOString() });
    } catch (error) {
      console.warn("Local attachment restore skipped", { relativePath, error });
    }
  }
  return { assets, records };
}

function noteFromLocalCandidate(candidate, { preserveId = false, overwrite = null } = {}) {
  const metadata = candidate.parsed.metadata;
  const fallbackCreatedAt = candidate.parsed.displayedCreatedAt;
  return {
    ...(overwrite || {}),
    id: preserveId && metadata.memoNexusId ? String(metadata.memoNexusId) : overwrite?.id || crypto.randomUUID(),
    title: String(metadata.title || candidate.name.replace(/\.md$/i, "") || "外部Markdown"),
    body: candidate.parsed.body,
    collectionId: collectionExists(metadata.collectionId) ? metadata.collectionId : UNCLASSIFIED_COLLECTION_ID,
    createdAt: metadata.createdAt || metadata.localCreatedAt || fallbackCreatedAt,
    localCreatedAt: metadata.localCreatedAt || metadata.createdAt || fallbackCreatedAt,
    updatedAt: metadata.updatedAt || candidate.file.lastModified || Date.now(),
    bodyUpdatedAt: metadata.bodyUpdatedAt || metadata.updatedAt || candidate.file.lastModified || Date.now(),
    localSavedAt: metadata.localSavedAt || null,
    isFlagged: Boolean(metadata.flagged),
    tags: normalizeTagIds(metadata.tags),
    deletedAt: metadata.deletedAt || null,
    sortOrder: Number(metadata.sortOrder || 0)
  };
}

function rememberLocalConflictResolution(candidate, noteId, action) {
  const paths = localConflictResolutionPaths({
    candidatePath: candidate?.path,
    managedFileName: localSyncState.notes[noteId]?.fileName
  });
  const resolution = createLocalConflictResolution({
    noteId,
    action,
    ...paths,
    confirmedLocalHash: candidate?.classification?.currentLocalHash
  });
  if (resolution) localConflictResolutions.set(resolution.noteId, resolution);
}

function canResolveLocalConflictInPlace(candidate) {
  const noteId = candidate?.classification?.existing?.id;
  return Boolean(noteId && localConflictResolutionPaths({
    candidatePath: candidate.path,
    managedFileName: localSyncState.notes[noteId]?.fileName
  }));
}

function withLocalRestoreTransaction(request, stores, work) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([LOCAL_CONFIG_STORE_NAME, ...stores], "readwrite");
    let failure, result;
    const abort = error => { failure = error; transaction.abort(); };
    const read = (operation, callback) => {
      operation.onsuccess = () => {
        try { callback(operation.result); } catch (error) { abort(error); }
      };
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure || noteTransactionError(transaction));
    localFs.readTargetExclusions(transaction, LOCAL_CONFIG_STORE_NAME, request.targetBinding, exclusions => {
      if (!localSaveRequestIsCurrent(request)) return;
      work(transaction, exclusions, read, value => { result = value; });
    }, abort);
  });
}

function writeLocalRestoreCandidate(request, candidate, note, attachments) {
  return withLocalRestoreTransaction(request, [STORE_NAME, TOMBSTONE_STORE_NAME, ATTACHMENT_STORE_NAME],
    (transaction, exclusions, read, finish) => {
      if (exclusions.pending.includes(candidate.path) || exclusions.committed.includes(candidate.path)) return;
      const notesStore = transaction.objectStore(STORE_NAME);
      const files = transaction.objectStore(ATTACHMENT_STORE_NAME);
      const deleted = transaction.objectStore(TOMBSTONE_STORE_NAME);
      read(deleted.get(note.id), tombstone => {
        if (tombstone) return;
        read(notesStore.get(note.id), stored => {
          if (stored || !localSaveRequestIsCurrent(request)) return;
          const saved = withNormalizedMemoTags({ ...note, revision: 1 });
          notesStore.add(saved);
          for (const attachment of attachments) files.add(attachment);
          finish(saved);
        });
      });
    });
}

function assertLocalChoiceBase(note, base) {
  if (!note || note.id !== base.id || normalizeNoteRevision(note.revision) !== normalizeNoteRevision(base.revision)
      || note.body !== base.body || note.title !== base.title) {
    throw Object.assign(new Error("対象メモが変更されました。再スキャンしてください。"), { code: "local-choice-base-changed" });
  }
}

async function applyLocalCandidate(index, action, request = createLocalSaveRequest("apply-candidate")) {
  const candidate = localScanCandidates[index];
  if (!candidate) return;
  if (action === "hold") {
    setLocalSaveState("conflict", { directoryName: localDirectoryHandle?.name || "", errorCode: "conflict-held", errorMessage: "競合を保留しています。どちらを残すか選ぶまで自動上書きしません。", requiresUserAction: true });
    return;
  }
  if (action === "exclude") {
    if (candidate.exclusionPending) return false;
    candidate.exclusionPending = true;
    try {
      if (!localSaveRequestIsCurrent(request)) return false;
      const persistedExclusions = await localFs.appendPendingExclusion(db, LOCAL_CONFIG_STORE_NAME, candidate.path, request.targetBinding);
      if (!localSaveRequestIsCurrent(request)) return false;
      localPendingExclusions = new Set(persistedExclusions);
      localSyncState.excluded = [...new Set([...localSyncState.excluded, candidate.path, ...persistedExclusions])];
      const position = localScanCandidates.indexOf(candidate);
      if (position >= 0) localScanCandidates.splice(position, 1);
      await reconcileLocalScanCandidates({ markPendingChanges: true });
      return true;
    } finally {
      candidate.exclusionPending = false;
    }
  }
  if (["app", "local", "separate"].includes(action) && candidate.classification.type === "conflict" && !canResolveLocalConflictInPlace(candidate)) {
    setLocalSaveState("conflict", { directoryName: localDirectoryHandle?.name || "", errorCode: "unsafe-conflict-path", errorMessage: "このMarkdownは通常のnotes/保存先ではありません。元ファイルを残したまま上書き済みと誤認しないよう、除外または保留を選んでください。", requiresUserAction: true });
    return;
  }
  if (action === "app") {
    const targetId = candidate.classification.existing?.id;
    rememberLocalConflictResolution(candidate, targetId, action);
    localScanCandidates.splice(index, 1);
    await reconcileLocalScanCandidates({ markPendingChanges: true });
    return;
  }

  const overwrite = action === "local" && candidate.classification.existing
    ? cloneNoteSnapshot(candidate.classification.existing) : null;
  const preserveId = action === "restore" || Boolean(overwrite);
  const draft = noteFromLocalCandidate(candidate, { preserveId, overwrite });
  const attachmentResult = await candidateAttachments(candidate, draft.id, request.directoryHandle);
  draft.body = remapImportedAttachmentReferences(
    restoreAttachmentReferences(candidate.parsed.body, attachmentResult.assets),
    attachmentResult.assets
  );
  suppressLocalSaveQueue = true;
  try {
    if (overwrite) {
      const latest = noteForSave(draft.id);
      assertLocalChoiceBase(latest, overwrite);
      const results = await mutateNotesAtomically([draft.id], note => {
        const revision = note.revision;
        Object.assign(note, draft, { revision });
      }, items => updateNotesTransaction(items, {
        preserveStoredCodexThread: true, localRequest: request,
        localCandidate: { path: candidate.path, attachments: attachmentResult.records, base: overwrite }
      }), {
        applyCommittedChangesWhenDirty: false,
        clearScheduledSaves: false,
        expectedRevisions: new Map([[overwrite.id, normalizeNoteRevision(overwrite.revision)]])
      });
      if (!results.length) return false;
    } else {
      const saved = await writeLocalRestoreCandidate(request, candidate, draft, attachmentResult.records);
      if (!saved) return false;
      notes.unshift(saved);
      registerNoteSaveState(saved);
      noteSaveBases.set(saved.id, cloneNoteSnapshot(saved));
      invalidateTermRelationIndex();
      notifyMemoChanged(saved);
      markLocalWorkspacePending();
    }
  } finally {
    suppressLocalSaveQueue = false;
  }
  await synchronizeRegisteredTagsForNotes();
  renderAll();
  openNote(draft.id);
  if (overwrite?.id) rememberLocalConflictResolution(candidate, overwrite.id, action);
  if (action === "separate" && candidate.classification.type === "conflict") {
    rememberLocalConflictResolution(candidate, candidate.classification.existing?.id, action);
  }
  const position = localScanCandidates.indexOf(candidate);
  if (position >= 0) localScanCandidates.splice(position, 1);
  await reconcileLocalScanCandidates({ markPendingChanges: true });
  return true;
}

async function restoreCollectionsFromLocal(request) {
  const root = await localFs.resolveWorkspaceRoot(request.directoryHandle, false);
  const text = await optionalLocalText(root, "collections.json");
  if (!text) return 0;
  const imported = parseCollections(text);
  const existingIds = new Set(collections.map((item) => item.id));
  const additions = imported.filter((item) => !existingIds.has(item.id));
  if (!additions.length) return 0;
  suppressLocalSaveQueue = true;
  try {
    const restored = await withLocalRestoreTransaction(request, [COLLECTION_STORE_NAME], (transaction, _excluded, read, finish) => {
      const store = transaction.objectStore(COLLECTION_STORE_NAME);
      let count = 0;
      for (const collection of additions) {
        read(store.get(collection.id), existing => {
          if (!existing) {
            store.add(collection);
            count++;
          }
          finish(count);
        });
      }
    });
    collections = await getAllCollections();
    if (restored) markLocalWorkspacePending();
    return restored ?? 0;
  } finally {
    suppressLocalSaveQueue = false;
  }
}

function tagDefinitionChanged(existing, incoming) {
  return !existing
    || existing.name !== incoming.name
    || existing.color !== incoming.color
    || existing.createdAt !== incoming.createdAt
    || existing.updatedAt !== incoming.updatedAt;
}

async function restoreTagsFromLocal(request) {
  const root = await localFs.resolveWorkspaceRoot(request.directoryHandle, false);
  const text = await optionalLocalText(root, "tags.json");
  if (!text) return { restored: 0, total: 0, skipped: false };
  let source;
  try {
    source = JSON.parse(text);
    if (!Array.isArray(source)) throw new Error("配列ではありません");
  } catch (error) {
    console.warn("Local tags restore skipped", error);
    return { restored: 0, total: 0, skipped: true };
  }
  const imported = normalizeTagDefinitions(source);
  const restored = await withLocalRestoreTransaction(request, [TAG_STORE_NAME], (transaction, _excluded, read, finish) => {
    const store = transaction.objectStore(TAG_STORE_NAME);
    read(store.getAll(), current => {
      const existing = normalizeTagDefinitions(current);
      const existingById = new Map(existing.map(definition => [definition.id, definition]));
      const merged = mergeTagDefinitions(existing, imported);
      const updates = merged.filter(definition => tagDefinitionChanged(existingById.get(definition.id), definition));
      for (const definition of updates) store.put(definition);
      finish(updates.length);
    });
  });
  registeredTags = await getAllTagDefinitions();
  if (restored) markLocalWorkspacePending();
  return { restored: restored ?? 0, total: imported.length, skipped: false };
}

async function restoreFromLocalFolder() {
  if (!localDirectoryHandle) return;
  const request = createLocalSaveRequest("restore");
  let permission;
  try {
    permission = await startupResilience.withDeadline(
      () => localFs.queryPermission(request.directoryHandle, "read"),
      startupResilience.LIMITS.permission, "restorePermission"
    );
  } catch (error) {
    if (localSaveRequestIsCurrent(request)) {
      setLocalSaveState("permission-timeout", { pendingChanges: localSaveState.pendingChanges,
        errorCode: error?.code || error?.name || "permission",
        errorMessage: "保存先の権限確認を完了できず、復元は実施していません。" });
    }
    return;
  }
  if (!localSaveRequestIsCurrent(request)) return;
  if (permission !== "granted") {
    setLocalSaveState("permission-required", { errorCode: "permission", errorMessage: "再接続して読み取り権限を許可してください。" });
    return;
  }
  const restoredTags = await restoreTagsFromLocal(request);
  const restoredCollections = await restoreCollectionsFromLocal(request);
  const { candidates } = await scanExternalLocalMarkdown({ automatic: true, throwOnError: true, request });
  let restoredNotes = 0;
  for (const candidate of candidates) {
    if (!["restore", "new"].includes(candidate.classification.type)) continue;
    const index = localScanCandidates.indexOf(candidate);
    if (await applyLocalCandidate(index, candidate.classification.type, request)) restoredNotes += 1;
  }
  notes = await getAllNotes();
  const supplementedTags = await synchronizeRegisteredTagsForNotes();
  renderAll();
  const tagMessage = restoredTags.skipped
    ? "タグ定義は読み込めませんでした。"
    : `${restoredTags.restored + supplementedTags.length}/${restoredTags.total + supplementedTags.length}件のタグを追加・更新しました。`;
  localFolderStatus.textContent = `${restoredCollections}件のコレクションと${restoredNotes}件のメモを追加・統合しました。${tagMessage} 競合は変更していません。`;
}

function renderLocalScanResults() {
  if (!localScanResults) return;
  localScanResults.innerHTML = "";
  localScanCandidates.forEach((candidate, index) => {
    const item = document.createElement("article");
    item.className = "local-scan-item";
    const typeLabels = { new: "新規候補", restore: "復元候補", conflict: "競合", duplicate: "重複候補" };
    const title = escapeHtml(candidate.parsed.metadata.title || candidate.name);
    const preview = escapeHtml(String(candidate.parsed.body || "").slice(0, 180));
    const type = candidate.classification.type;
    const actions = type === "conflict"
      ? (canResolveLocalConflictInPlace(candidate)
        ? [["local", "ローカル版を読み込む"], ["app", "Memo-Nexus版で上書き"], ["separate", "両方を残す"], ["hold", "保留する"]]
        : [["exclude", "除外"], ["hold", "保留する"]])
      : [[type === "restore" ? "restore" : "new", type === "restore" ? "復元" : "新規取込"], ["separate", "別メモとして取込"], ["exclude", "除外"]];
    item.innerHTML = `<strong>${title}</strong><span>${typeLabels[type] || type}</span><p>${preview}</p><div class="settings-actions">${actions.map(([value, label]) => `<button type="button" data-local-candidate="${index}" data-local-action="${value}">${label}</button>`).join("")}</div>`;
    localScanResults.appendChild(item);
  });
}

function renderLocalFolderSettings() {
  if (!localFolderDetails) return;
  const support = localSupport();
  const blocked = !localSaveConfigVerified || !canChangeLocalSaveFolder();
  const permissionLabel = localSaveState.status === "permission-required" ? "再接続が必要"
    : localSaveState.status === "permission-timeout" ? "権限確認タイムアウト"
    : localSaveState.status === "permission-checking" ? "権限確認中"
    : localSaveState.status === "save-unknown" ? "保存結果不明（照合が必要）"
    : !support.supported ? "非対応"
    : localSavePermissionIsApproved() ? "接続済み" : "未確認・未接続";
  localSaveEnabled.checked = Boolean(localSaveSettings.enabled);
  localSaveEnabled.disabled = blocked || !support.supported;
  selectLocalFolderBtn.disabled = !canChangeLocalSaveFolder() || !support.supported;
  reconnectLocalFolderBtn.disabled = selectLocalFolderBtn.disabled || !(localDirectoryHandle || localLegacyRecoveryHandle);
  saveLocalNowBtn.disabled = blocked || !support.supported || !localSavePermissionIsApproved();
  if (saveLocalQuickBtn) {
    saveLocalQuickBtn.disabled = blocked || !support.supported || localSaveState.status === "saving";
    saveLocalQuickBtn.textContent = localSaveState.status === "saving" ? "ローカル 保存中" : "ローカルへ保存";
    saveLocalQuickBtn.setAttribute("aria-label", localSaveSettings.enabled && localDirectoryHandle ? "現在の内容をローカルへ保存" : "ローカル保存設定を開く");
  }
  rescanLocalMarkdownBtn.disabled = blocked || !support.supported || !localDirectoryHandle;
  restoreFromLocalBtn.disabled = blocked || !support.supported || !localDirectoryHandle;
  disconnectLocalFolderBtn.disabled = blocked || !localDirectoryHandle;
  localFolderDetails.innerHTML = [
    ["選択中のフォルダ", localDirectoryHandle?.name || "未選択"],
    ["権限状態", permissionLabel],
    ["現在の状態", localSaveLabel(localSaveState.status)],
    ["最終保存成功日時", localSaveState.lastSuccessAt ? formatDateTimeWithSeconds(localSaveState.lastSuccessAt) : "—"]
  ].map(([label, value]) => `<dt>${label}</dt><dd>${escapeHtml(value)}</dd>`).join("");
  localFolderStatus.textContent = localSaveState.errorMessage || support.reason || (localSaveSettings.enabled
    ? "本文はブラウザへ自動保存されます。ローカルファイルは「ローカルへ保存」を押したときだけ更新します。"
    : "ローカル保存は無効です。");
}

function renderLocalSaveWarning() {
  if (!storageWarning) return;
  const warning = localSaveOutcomeUnknown || (localSaveSettings.enabled && ["permission-required", "permission-timeout", "conflict", "error", "save-unknown"].includes(localSaveState.status));
  if (warning) {
    storageWarning.dataset.localSaveWarning = "true";
    storageWarning.textContent = `ローカル保存: ${localSaveLabel(localSaveState.status)}。${localSaveState.errorMessage || "設定を確認してください。"}`;
    storageWarning.hidden = false;
    storageWarning.classList.toggle("storage-warning-strong", localSaveState.status === "error");
  } else if (storageWarning.dataset.localSaveWarning) {
    delete storageWarning.dataset.localSaveWarning;
    warnIfStorageRisky(checkLocalStorageAvailable(), notes.length);
  }
}

function activeNotes() {
  return notes.filter((note) => !note.deletedAt);
}

function createTypingPerformanceContext(inputKind, event = null) {
  if (!typingPerformanceEnabled) return null;
  const note = currentNote();
  const compositionNoteId = inputKind === "title"
    ? titleCompositionNoteId
    : inputKind === "table"
      ? tableEditorCompositionNoteId
      : editorCompositionNoteId;
  return {
    noteKey: currentId,
    revision: note?.revision,
    inputKind,
    inputType: event?.inputType || "unknown",
    isComposing: Boolean(event?.isComposing || (compositionNoteId && compositionNoteId === currentId))
  };
}

function typingPerformanceContextFromEvent(event) {
  if (!typingPerformanceEnabled) return null;
  if (event?.typingInputKind) return createTypingPerformanceContext(event.typingInputKind, event);
  if (event?.currentTarget === titleInput) return createTypingPerformanceContext("title", event);
  if (event?.currentTarget === editor) return createTypingPerformanceContext("body", event);
  return null;
}

function typingPerformanceAttributes() {
  const note = currentNote();
  return {
    bodyLength: editor.value.length,
    titleLength: titleInput.value.length,
    memoCount: activeNotes().length,
    isCurrentNote: Boolean(note && note.id === currentId)
  };
}

function measureTypingPerformanceOperation(durations, name, operation) {
  if (!durations) return operation();
  const startedAt = typingPerformance.start();
  const result = operation();
  durations[name] = (durations[name] || 0) + typingPerformance.elapsed(startedAt);
  return result;
}

function createTypingPerformanceMeasurement(inputKind, event) {
  if (!typingPerformanceEnabled) return null;
  const context = createTypingPerformanceContext(inputKind, event);
  return {
    context,
    token: typingPerformance.consumeInput(context),
    durations: {},
    derived: null
  };
}

function completeTypingPerformanceMeasurement(measurement, totalDuration, renderType) {
  if (!measurement) return;
  typingPerformance.completeInput(measurement.token, {
    durations: measurement.durations,
    totalDuration,
    renderType,
    derived: measurement.derived,
    attributesFactory: typingPerformanceAttributes
  });
}

function initialCollections() {
  const now = new Date().toISOString();
  return [
    ["collection-history", "歴史", 10],
    ["collection-programming", "プログラミング", 20],
    ["collection-it", "IT技術", 30],
    ["collection-technology-history", "技術史", 40],
    ["collection-trivia", "雑学", 50],
    [UNCLASSIFIED_COLLECTION_ID, "未分類", 100000]
  ].map(([id, name, sortOrder]) => ({
    id,
    name,
    parentId: null,
    sortOrder,
    isSystem: id === UNCLASSIFIED_COLLECTION_ID,
    createdAt: now,
    updatedAt: now
  }));
}

async function ensureInitialCollections(signal) {
  const existingIds = new Set(collections.map((collection) => collection.id));
  for (const collection of initialCollections()) {
    if (existingIds.has(collection.id)) continue;
    signal?.throwIfAborted();
    await putCollection(collection);
  }
  signal?.throwIfAborted();
  const storedCollections = await getAllCollections();
  signal?.throwIfAborted();
  collections = storedCollections;
}

async function migrateLegacyNotesToUnclassified() {
  const legacy = notes.filter((note) => !collectionExists(note.collectionId) || !Object.prototype.hasOwnProperty.call(note, "deletedAt"));
  if (!legacy.length) return;

  await updateNotesTransaction(legacy.map((note) => ({
    ...note,
    collectionId: collectionExists(note.collectionId) ? note.collectionId : UNCLASSIFIED_COLLECTION_ID,
    deletedAt: note.deletedAt || null
  })));
  console.log("Collection migration", { assignedToUnclassified: legacy.length });
}

function prepareNoteSnapshotsInTransaction(store, items, { preserveStoredCodexThread = false, prepareStoredNote = null } = {}, onReady, onError = null) {
  if ((!preserveStoredCodexThread && !prepareStoredNote) || !items.length) {
    onReady(items);
    return;
  }
  const savedItems = new Array(items.length);
  let remaining = items.length;
  let failed = false;
  items.forEach((note, index) => {
    const request = store.get(note.id);
    request.onsuccess = () => {
      if (failed) return;
      try {
        savedItems[index] = prepareStoredNote
          ? prepareStoredNote(note, request.result)
          : mergeStoredCodexThread(note, request.result);
      } catch (error) {
        failed = true;
        if (onError) onError(error);
        return;
      }
      remaining -= 1;
      if (!remaining) onReady(savedItems);
    };
  });
}

function updateNotesTransaction(items, {
  markLocalPending = true, preserveStoredCodexThread = false, prepareStoredNote = null, validateBeforePut = null,
  localRequest = null, localCandidate = null, additionalStores = [], stageSideEffects = null,
  webClipDraftBody = null, webClipBase = null
} = {}) {
  return new Promise((resolve, reject) => {
    let savedItems = items;
    let validationError = null;
    const recoveries = new Map(), observed = new Map();
    const baseFor = (noteId) => webClipBase?.id === noteId ? webClipBase : noteSaveBases.get(noteId);
    let conflictDetected = false;
    let firstConflict = null;
    const stores = [STORE_NAME, TOMBSTONE_STORE_NAME, noteConflictStore.STORE];
    if (localRequest) stores.push(LOCAL_CONFIG_STORE_NAME);
    const attachments = localCandidate?.attachments ?? [];
    if (attachments.length) stores.push(ATTACHMENT_STORE_NAME);
    const transaction = db.transaction([...new Set([...stores, ...additionalStores])], "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const abortWithValidationError = (error) => {
      validationError = error;
      try { transaction.abort(); } catch (_) {}
    };
    const write = () => guardNoteWrites(transaction, items.map((note) => note.id), () => {
      const prepareChecked = (note, stored) => {
        if (localCandidate) assertLocalChoiceBase(stored, localCandidate.base);
        observed.set(note.id, stored);
        if (!noteConflictStore.matches(baseFor(note.id), stored, note.id) || noteConflictStates.has(note.id)) {
          conflictDetected = true;
          firstConflict ||= note;
          return note;
        }
        const prepared = prepareStoredNote ? prepareStoredNote(note, stored)
          : preserveStoredCodexThread ? mergeStoredCodexThread(note, stored) : { ...stored, ...note };
        const revision = noteConflictStore.revisionOf(stored);
        if (revision !== undefined && (revision == null || revision < Number.MAX_SAFE_INTEGER)) {
          prepared.revision = Math.max(normalizeNoteRevision(note.revision), revision == null ? 0 : revision + 1);
        } else { conflictDetected = true; firstConflict ||= note; }
        return prepared;
      };
      prepareNoteSnapshotsInTransaction(store, items, { preserveStoredCodexThread, prepareStoredNote: prepareChecked }, (preparedItems) => {
        try {
          if (conflictDetected) {
            for (const note of items) {
              const draft = webClipDraftBody === null ? note : { ...note, body: webClipDraftBody };
              const records = noteConflictStore.conflictRecords(draft, baseFor(note.id), observed.get(note.id), noteConflictAttemptId(draft), noteConflictOwnerId);
              if (webClipDraftBody !== null) records.draft.webClipRetry = true;
              recoveries.set(note.id, records);
              noteConflictStore.stageRecovery(transaction, records, abortWithValidationError);
            }
            return;
          }
          if (localRequest && !localSaveRequestIsCurrent(localRequest)) throw localSaveMetadataStaleError();
          if (validateBeforePut) validateBeforePut();
          if (stageSideEffects) stageSideEffects(transaction, abortWithValidationError);
          if (attachments.length) {
            const files = transaction.objectStore(ATTACHMENT_STORE_NAME);
            for (const attachment of attachments) {
              const lookup = files.get(attachment.id);
              lookup.onsuccess = () => {
                try {
                  if (lookup.result && lookup.result.memoId !== attachment.memoId) throw new Error("添付の所有メモが変更されました");
                  files.put(attachment);
                } catch (error) { abortWithValidationError(error); }
              };
            }
          }
          savedItems = preparedItems;
          savedItems.forEach((note) => store.put(note));
        } catch (error) {
          abortWithValidationError(error);
        }
      }, abortWithValidationError);
    }, TOMBSTONE_STORE_NAME);
    if (localRequest) {
      localFs.readTargetExclusions(transaction, LOCAL_CONFIG_STORE_NAME, localRequest.targetBinding, exclusions => {
        if (!localSaveRequestIsCurrent(localRequest)) throw localSaveMetadataStaleError();
        const candidatePath = localCandidate?.path;
        if (candidatePath && (exclusions.pending.includes(candidatePath) || exclusions.committed.includes(candidatePath))) {
          throw new Error("別のタブでこのMarkdownが除外されました。再スキャンしてください。");
        }
        write();
      }, abortWithValidationError);
    } else write();
    transaction.oncomplete = () => {
      if (conflictDetected) {
        const error = noteConflictStore.conflictError(firstConflict, recoveries.get(firstConflict.id), true);
        error.recoveries = recoveries;
        reject(error);
        return;
      }
      savedItems.forEach((note) => noteSaveBases.set(note.id, cloneNoteSnapshot(note)));
      savedItems.forEach((note) => notifyMemoChanged(note));
      if (markLocalPending) markLocalWorkspacePending();
      resolve(savedItems);
    };
    transaction.onerror = () => { validationError ||= noteTransactionError(transaction); };
    transaction.onabort = () => {
      const cause = validationError || noteTransactionError(transaction);
      if (!conflictDetected) { reject(cause); return; }
      const error = noteConflictStore.conflictError(firstConflict, recoveries.get(firstConflict.id), false, cause);
      error.recoveries = recoveries;
      reject(error);
    };
  });
}

function collectionExists(id) {
  return collections.some((collection) => collection.id === id);
}

function compareCollections(a, b) {
  return Number(a.sortOrder || 0) - Number(b.sortOrder || 0) || String(a.name).localeCompare(String(b.name), "ja");
}

function deleteNote(id) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const request = transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => {
      markLocalWorkspacePending();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error || request.error);
    transaction.onabort = () => reject(transaction.error || request.error);
  });
}

let lastReplaceableDraftMirror = null;
const RETIRED_DRAFT_MIRROR_KEY = `${DRAFT_STORAGE_KEY}:retired`;

// 現在編集中の1件だけを、IndexedDB保存前の保険としてlocalStorageへ退避します。
function saveCurrentDraftMirror(noteId = currentId) {
  if (!noteId || noteId !== currentId) return false;
  const note = currentNote();
  if (!note || note.id !== noteId) return false;
  normalizeEditorFigureIdsBeforeSave(noteId);
  const composing = isNoteEditorComposing(noteId);
  const compositionConflict = noteConflictStates.get(noteId)?.compositionConflict
    ? noteConflictStates.get(noteId).recovery.draft : null;

  const editorMatchesNote = editor.value === note.body && titleInput.value === note.title;
  const normalEdit = !composing && !noteConflictStates.has(noteId) && !noteSaveFoundation.isTerminal(noteId);
  const cleanEditor = !composing && !compositionConflict && !noteSaveFoundation.isDirty(noteId) && editorMatchesNote;
  if (cleanEditor) {
    try {
      const previous = JSON.parse(localStorage.getItem?.(DRAFT_STORAGE_KEY) || "null");
      if (previous && (previous.id !== noteId || previous.body !== note.body || previous.title !== note.title)) return false;
    } catch (error) { console.warn("Draft mirror read failed", error); }
  }

  const now = Date.now();
  const base = noteSaveBases.get(note.id);
  const draft = {
    id: note.id,
    title: compositionConflict ? compositionConflict.title : composing ? note.title : titleInput.value || titleFromBody(editor.value) || "無題メモ",
    body: compositionConflict ? compositionConflict.body : composing ? note.body : editor.value,
    collectionId: note.collectionId || UNCLASSIFIED_COLLECTION_ID,
    deletedAt: note.deletedAt || null,
    createdAt: note.createdAt || now,
    bodyUpdatedAt: now,
    updatedAt: now,
    isFlagged: Boolean(note.isFlagged),
    tags: normalizeTagIds(note.tags),
    conflictBase: compositionConflict ? undefined : base,
    conflictRequestId: compositionConflict?.requestId || noteConflictAttemptId(note),
    mirrorId: crypto.randomUUID(),
    draftSavedAt: now
  };
  draft.selectionOnly = normalEdit && cleanEditor && noteConflictStore.matches(base, note, noteId)
    && sameDraftMirrorContents(base, draft);

  try {
    const raw = JSON.stringify(draft);
    localStorage.setItem(DRAFT_STORAGE_KEY, raw);
    lastReplaceableDraftMirror = normalEdit && draft.body === note.body && draft.title === note.title
      ? { noteId, revision: normalizeNoteRevision(note.revision), mirrorId: draft.mirrorId, raw }
      : null;
    console.log("Draft mirror saved", { id: draft.id, title: draft.title });
    return true;
  } catch (error) {
    console.warn("Draft mirror save failed", error);
    return false;
  }
}

function retireSupersededDraftMirror(request) {
  const mirror = lastReplaceableDraftMirror;
  if (!mirror || mirror.noteId !== request.noteId || mirror.revision > request.revision
    || noteSaveFoundation.isTerminal(request.noteId) || noteConflictStates.has(request.noteId)) return;
  try {
    recordDraftMirrorRetirement(mirror.raw, mirror.mirrorId);
    lastReplaceableDraftMirror = null;
  } catch (error) { console.warn("Draft mirror retirement failed", error); }
}

function isRetiredDraftMirror(draft) {
  if (typeof draft?.mirrorId !== "string" || !draft.mirrorId) return false;
  if (draft.selectionOnly === true) return true;
  try { return localStorage.getItem(RETIRED_DRAFT_MIRROR_KEY) === draft.mirrorId; }
  catch (error) { console.warn("Draft mirror receipt read failed", error); return false; }
}

function sameDraftMirrorContents(note, draft) {
  const fields = ["body", "title", "collectionId", "deletedAt", "isFlagged", "tags"];
  return fields.every((field) => JSON.stringify(note?.[field]) === JSON.stringify(draft[field]));
}

function recordDraftMirrorRetirement(raw, mirrorId) {
  // The receipt names only the observed mirror, even if another tab replaces the draft.
  if (localStorage.getItem(DRAFT_STORAGE_KEY) === raw) {
    localStorage.setItem(RETIRED_DRAFT_MIRROR_KEY, mirrorId);
  }
}

function scheduleDraftMirror(note = currentNote()) {
  if (!note || note.id !== currentId) return false;
  return globalThis.MemoNexusDraftMirrorScheduler?.schedule(note.id, note.revision) || false;
}

function flushDraftMirror(noteId = currentId) {
  const note = noteForSave(noteId);
  return globalThis.MemoNexusDraftMirrorScheduler?.flush(noteId, note?.revision) || false;
}

function forceFlushDraftMirror(noteId = currentId) {
  const note = noteForSave(noteId);
  if (note && noteId === currentId && noteSaveFoundation.isTerminal(noteId) && !isNoteEditorComposing(noteId)
    && (note.body !== editor.value || note.title !== titleInput.value)) {
    // A terminal delete blocks normal revision advances while the editor may still receive input.
    globalThis.MemoNexusDraftMirrorScheduler?.cancelNote(noteId);
  }
  return globalThis.MemoNexusDraftMirrorScheduler?.forceFlush(noteId, note?.revision) || false;
}

// IndexedDBより新しいドラフトだけを復元し、古すぎるものは削除します。
async function restoreCurrentDraftMirror(signal, deletedPopoutId = null) {
  let rawDraft;
  try {
    rawDraft = localStorage.getItem(DRAFT_STORAGE_KEY);
  } catch (error) {
    console.warn("Draft mirror read failed", error);
    return null;
  }

  if (!rawDraft) return null;

  let draft;
  try {
    draft = JSON.parse(rawDraft);
  } catch (error) {
    console.warn("Draft mirror parse failed", error);
    return null;
  }

  if (!draft || typeof draft.id !== "string" || typeof draft.body !== "string" || typeof draft.title !== "string") return null;
  if (deletedPopoutId && draft.id !== deletedPopoutId) return null;

  const existingNote = notes.find((note) => note.id === draft.id);
  const now = Date.now();
  const draftSavedAt = Number(draft.draftSavedAt);
  const expired = Number.isFinite(draftSavedAt) && now - draftSavedAt >= DRAFT_MAX_AGE_MS;
  if (isRetiredDraftMirror(draft)) return existingNote && !existingNote.deletedAt && !deletedPopoutId && !expired ? draft.id : null;
  if (!existingNote) {
    const tombstone = await new Promise((resolve, reject) => {
      const transaction = db.transaction(TOMBSTONE_STORE_NAME, "readonly");
      const request = transaction.objectStore(TOMBSTONE_STORE_NAME).get(draft.id);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(noteTransactionError(transaction));
    });
    signal?.throwIfAborted();
    if (tombstone) {
      noteSaveFoundation.finishPermanentDeletion([draft.id], tombstone);
      await preserveDeletedMirror(draft, rawDraft);
      return null;
    }
  }
  if (deletedPopoutId) return null;

  if (expired) {
    try {
      if (localStorage.getItem(DRAFT_STORAGE_KEY) === rawDraft) localStorage.removeItem(DRAFT_STORAGE_KEY);
      console.log("Old draft mirror removed", { id: draft.id });
    } catch (error) {
      console.warn("Old draft mirror removal failed", error);
    }
    return null;
  }

  if (existingNote) {
    const sameMirror = (candidate) => sameDraftMirrorContents(candidate, draft);
    if (sameMirror(existingNote)) {
      // Record the committed match while it is observable, before later edits change the DB.
      if (!existingNote.deletedAt && typeof draft.mirrorId === "string" && draft.mirrorId) {
        try { recordDraftMirrorRetirement(rawDraft, draft.mirrorId); }
        catch (error) { console.warn("Draft mirror retirement failed", error); }
      }
      return draft.id;
    }
    // A shared mirror cannot be silently rebased onto the just-read database.
    const existingRecovery = await noteConflictStore.readDrafts(db, draft.id);
    signal?.throwIfAborted();
    if (existingRecovery.some((row) => row.body === draft.body && row.title === draft.title && sameMirror(row.snapshot))) return draft.id;
    const base = Object.hasOwn(draft, "conflictBase") ? draft.conflictBase : undefined;
    const { conflictBase, conflictRequestId, draftSavedAt: mirrorSavedAt, mirrorId, selectionOnly, ...incomingDraft } = draft;
    const attempted = { ...existingNote, ...incomingDraft, revision: Math.max(normalizeNoteRevision(existingNote.revision) + 1, normalizeNoteRevision(draft.revision)) };
    try {
      await putNote(attempted, { preserveStoredCodexThread: true, expectedBase: base,
        conflictRequestId: draft.conflictRequestId || crypto.randomUUID() });
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.code === "NOTE_PERMANENTLY_DELETED") {
        noteSaveFoundation.finishPermanentDeletion([draft.id], error.tombstone);
        await preserveDeletedMirror(draft, rawDraft);
        notes = notes.filter((note) => note.id !== draft.id);
        return null;
      }
      if (!error?.conflictDetected) throw error;
      noteConflictStates.set(draft.id, { recovery: error.recovery, preserved: error.preserved });
      return draft.id;
    }
    return draft.id;
  }
  if (existingNote && (!Number.isFinite(draftSavedAt) || draftSavedAt <= (timestampValue(existingNote.updatedAt) ?? 0))) {
    return null;
  }

  const draftUpdatedAt = timestampValue(draft.updatedAt);
  const restoredUpdatedAt = Math.max(
    draftUpdatedAt ?? 0,
    Number.isFinite(draftSavedAt) ? draftSavedAt : now
  );
  const restoredNote = {
    ...(existingNote || {}),
    id: draft.id,
    title: String(draft.title || "無題メモ"),
    body: String(draft.body || ""),
    collectionId: collectionExists(draft.collectionId || existingNote?.collectionId)
      ? (draft.collectionId || existingNote.collectionId)
      : UNCLASSIFIED_COLLECTION_ID,
    deletedAt: draft.deletedAt || existingNote?.deletedAt || null,
    createdAt: draft.createdAt || existingNote?.createdAt || now,
    bodyUpdatedAt: draft.bodyUpdatedAt || restoredUpdatedAt,
    updatedAt: restoredUpdatedAt,
    isFlagged: Boolean(draft.isFlagged),
    revision: Object.hasOwn(draft, "revision") ? draft.revision : 0,
    tags: normalizeTagIds(draft.tags || existingNote?.tags)
  };

  try {
    await persistIncomingNote(restoredNote);
  } catch (error) {
    signal?.throwIfAborted();
    if (error?.code !== "NOTE_PERMANENTLY_DELETED") throw error;
    noteSaveFoundation.finishPermanentDeletion([error.noteId || restoredNote.id], error.tombstone);
    await preserveDeletedMirror(draft, rawDraft);
    notes = notes.filter((note) => note.id !== restoredNote.id);
    return null;
  }
  console.log("Draft mirror restored", { id: restoredNote.id, title: restoredNote.title });
  return restoredNote.id;
}

// 削除したメモが次回起動時にドラフトから復活しないよう、一致する1件だけを消します。
function removeDraftMirrorForNote(id, { committedOnly = false } = {}) {
  globalThis.MemoNexusDraftMirrorScheduler?.cancelNote(id);
  try {
    const rawDraft = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!rawDraft) return;
    const draft = JSON.parse(rawDraft);
    if (committedOnly) {
      const committed = noteSaveBases.get(id);
      if (!committed || draft?.body !== committed.body || draft.title !== committed.title) return;
    }
    if (draft?.id === id) {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    }
  } catch (error) {
    console.warn("Draft mirror removal failed", error);
  }
}

async function importAiNewsFile(file) {
  if (!file) return;

  await saveCurrentNote();
  const text = await file.text();
  const imported = parseImportedNote(file.name, text);
  const note = await createNote(imported.title, imported.body, { isFlagged: imported.isFlagged });
  notes = await getAllNotes();
  renderAll();
  openNote(note.id);
  setSaveStatusNotice("AI朝刊を取り込みました");
}

function replaceImportedMissingImage(markdown, attachmentId, reason) {
  const escapedId = String(attachmentId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(markdown || "").replace(
    new RegExp(`!\\[((?:\\\\.|[^\\]\\\\\\n])*)\\]\\(attachment:\\/\\/${escapedId}\\)`, "g"),
    (_match, alt) => `> 画像を保存できませんでした: ${alt || "画像"}（${reason}）`
  );
}

async function importMarkdownZip(file) {
  if (!file) return;
  const session = ++backupImportSession;
  cancelBackupReadBtn.hidden = false;
  if (backupImportStatus) backupImportStatus.textContent = "ZIPを読み込んでいます…";
  if (file.size > MAX_IMPORT_ZIP_BYTES) throw new Error("ZIPは100MB以下にしてください");
  const entries = parseStoredZipEntries(new Uint8Array(await file.arrayBuffer()));
  if (session !== backupImportSession) return false;
  if (isPortableBackup(entries)) {
    const imported = parsePortableBackup(entries, {
      parseNote: parseLocalNote,
      normalizeTagDefinitions,
      verifyInventory: true,
      idFactory: () => crypto.randomUUID()
    });
    if (!imported) throw new Error("バックアップのmanifest.jsonが見つかりません");
    const plan = await createPortableBackupPlan(imported, file.name);
    if (session !== backupImportSession) return false;
    activeBackupPreview = { session, imported, plan, busy: false, committed: false };
    renderPortableBackupPreview(plan);
    backupPreviewStatus.textContent = "内容を確認してから取り込んでください。";
    backupPreviewDialog.showModal();
    cancelBackupPreviewBtn.focus();
    cancelBackupReadBtn.hidden = true;
    return false;
  }
  cancelBackupReadBtn.hidden = true;
  if (backupImportStatus) backupImportStatus.textContent = "Markdown ZIPを取り込んでいます…";
  const plans = buildMarkdownBundleImport(entries, () => crypto.randomUUID());
  await saveCurrentNote();
  if (session !== backupImportSession) return false;
  const importedNotes = [];
  let failedImages = 0;

  for (const plan of plans) {
    const memoId = crypto.randomUUID();
    const parsedPlan = parseLocalNote(plan.body);
    const hasMemoNexusMetadata = Boolean(parsedPlan.metadata.memoNexusId || parsedPlan.metadata.tags?.length);
    const flagged = parseFlaggedMarkdown(hasMemoNexusMetadata ? parsedPlan.body : plan.body);
    let body = flagged.body;
    const prepared = [];
    let preparedBytes = 0;
    for (const image of plan.attachments) {
      try {
        const fileImage = new File([image.data], image.fileName, { type: image.mimeType });
        const attachment = await prepareAttachmentFile(fileImage, "image", memoId);
        const capacity = attachmentCapacity(preparedBytes, attachment.size, MAX_ATTACHMENT_TOTAL_BYTES);
        if (!capacity.allowed) throw new Error("1メモ20MBの上限を超えています");
        preparedBytes = capacity.total;
        prepared.push({ ...attachment, id: image.id });
      } catch (error) {
        failedImages += 1;
        body = replaceImportedMissingImage(body, image.id, error.message || "画像を取り込めませんでした");
      }
    }

    let stored = [];
    if (prepared.length) {
      try {
        await putAttachments(prepared);
        stored = prepared;
      } catch (_) {
        prepared.forEach((attachment) => {
          failedImages += 1;
          body = replaceImportedMissingImage(body, attachment.id, "ローカル保存に失敗しました");
        });
      }
    }

    try {
      const note = await createNote(hasMemoNexusMetadata ? (parsedPlan.metadata.title || plan.title) : plan.title, body, {
        id: memoId,
        isFlagged: flagged.isFlagged || (hasMemoNexusMetadata && Boolean(parsedPlan.metadata.flagged)),
        tags: hasMemoNexusMetadata ? parsedPlan.metadata.tags : [],
        createdAt: hasMemoNexusMetadata ? parsedPlan.metadata.createdAt : undefined,
        localCreatedAt: hasMemoNexusMetadata ? parsedPlan.metadata.localCreatedAt : undefined,
        updatedAt: hasMemoNexusMetadata ? parsedPlan.metadata.updatedAt : undefined,
        bodyUpdatedAt: hasMemoNexusMetadata ? parsedPlan.metadata.bodyUpdatedAt : undefined,
        localSavedAt: hasMemoNexusMetadata ? parsedPlan.metadata.localSavedAt : undefined
      });
      importedNotes.push(note);
    } catch (error) {
      if (stored.length) await deleteAttachmentRecords(stored.map((attachment) => attachment.id)).catch(() => {});
      throw error;
    }
  }

  notes = await getAllNotes();
  await synchronizeRegisteredTagsForNotes();
  renderAll();
  if (importedNotes[0]) openNote(importedNotes[0].id);
  setSaveStatusNotice(`${importedNotes.length}件のMarkdownを取り込みました${failedImages ? `（画像${failedImages}件は取り込めませんでした）` : ""}`);
  cancelBackupReadBtn.hidden = true;
  return true;
}

function normalizedBackupNote(note, collectionIds) {
  const now = new Date().toISOString();
  const validCollectionId = note.collectionId && collectionIds.has(note.collectionId) ? note.collectionId : UNCLASSIFIED_COLLECTION_ID;
  return {
    ...note,
    title: note.title || "無題のメモ",
    collectionId: validCollectionId,
    createdAt: note.createdAt || now,
    updatedAt: note.updatedAt || now,
    bodyUpdatedAt: note.bodyUpdatedAt || note.updatedAt || now,
    deletedAt: note.deletedAt || null,
    isFlagged: Boolean(note.isFlagged),
    tags: normalizeTagIds(note.tags)
  };
}

// All stores that can affect a backup decision are read in one snapshot. The
// signature also includes attachment bytes, so a same-size replacement counts.
const BACKUP_STATE_STORES = [STORE_NAME, COLLECTION_STORE_NAME, TAG_STORE_NAME, ATTACHMENT_STORE_NAME, TOMBSTONE_STORE_NAME];

function readPortableBackupState() {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(BACKUP_STATE_STORES, "readonly");
    const state = {};
    BACKUP_STATE_STORES.forEach((name) => {
      const request = transaction.objectStore(name).getAll();
      request.onsuccess = () => { state[name] = request.result; };
    });
    transaction.oncomplete = () => resolve(state);
    transaction.onerror = () => reject(noteTransactionError(transaction, "復元前の保存データを読めませんでした"));
    transaction.onabort = () => reject(noteTransactionError(transaction, "復元前の保存データを読めませんでした"));
  });
}

async function portableBackupStateSignature(state, attachmentComparison) {
  const stable = (records, key) => [...records].sort((a, b) => String(a[key]).localeCompare(String(b[key])));
  const memoIds = new Set(attachmentComparison.memoIds);
  const assetIds = new Set(attachmentComparison.assetIds);
  const relevantAttachments = state[ATTACHMENT_STORE_NAME].filter((item) => memoIds.has(item.memoId) || assetIds.has(item.id));
  const attachments = await Promise.all(stable(relevantAttachments, "id").map(async (record) => {
    const { blob, ...metadata } = record;
    const bytes = blob ? await blob.arrayBuffer() : new ArrayBuffer(0);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return { metadata, digest: Array.from(new Uint8Array(digest)) };
  }));
  return JSON.stringify({
    notes: stable(state[STORE_NAME], "id"),
    collections: stable(state[COLLECTION_STORE_NAME], "id"),
    tags: stable(state[TAG_STORE_NAME], "id"),
    attachments,
    tombstones: stable(state[TOMBSTONE_STORE_NAME], "noteId")
  });
}

function portableBackupConflictError() {
  const error = new Error("確認後にデータが変更されたため、取り込み内容を再確認してください");
  error.code = "BACKUP_PREVIEW_STALE";
  return error;
}

function restoreMissingBackupAttachmentReferences(note, existingAttachments, missingAttachmentPaths) {
  let body = String(note.body || "");
  for (const assetPath of missingAttachmentPaths || []) {
    const fileName = decodeURIComponent(String(assetPath).split("/").pop());
    const existing = (existingAttachments || []).find((attachment) => `${attachment.id}.${attachmentExtension(attachment)}` === fileName);
    if (!existing) continue;
    const encodedPath = `../assets/${encodeURIComponent(fileName)}`;
    body = body.replaceAll(`(${encodedPath})`, `(attachment://${existing.id})`).replaceAll(`(${assetPath})`, `(attachment://${existing.id})`);
  }
  return body === note.body ? note : { ...note, body };
}

function attachmentRestoreKind(mimeType, bytes) {
  const mediaType = mimeType.split(";", 1)[0].trim().toLowerCase();
  if (/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(mediaType)) return "image";
  if (mediaType === "application/pdf" && bytes?.length >= 5
      && new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-") return "pdf";
  return "file";
}

async function createPortableBackupPlan(imported, fileName) {
  const state = await readPortableBackupState();
  const attachmentComparison = {
    memoIds: imported.notes.map((item) => item.note.id),
    assetIds: imported.notes.flatMap((item) => item.attachments.map((asset) => asset.id))
  };
  const baseline = await portableBackupStateSignature(state, attachmentComparison);
  const existingNotes = state[STORE_NAME].map(withNormalizedFlag).map(withNormalizedMemoTags);
  const existingCollections = state[COLLECTION_STORE_NAME];
  const existingTags = normalizeTagDefinitions(state[TAG_STORE_NAME]);
  const existingByNoteId = new Map(existingNotes.map((note) => [note.id, note]));
  const existingByCollectionId = new Map(existingCollections.map((collection) => [collection.id, collection]));
  const tombstoneIds = new Set(state[TOMBSTONE_STORE_NAME].map((item) => item.noteId));
  const collectionUpdates = imported.collections.filter((collection) => !collection.isSystem && importedWins(existingByCollectionId.get(collection.id), collection));
  const availableCollectionIds = new Set([...existingByCollectionId.keys(), ...collectionUpdates.map((collection) => collection.id), UNCLASSIFIED_COLLECTION_ID]);
  const skipped = [...imported.skipped];
  const keptExisting = [];
  const importedNotePlans = [];
  const noteDecisions = [];
  for (const plan of imported.notes) {
    const existing = existingByNoteId.get(plan.note.id);
    const detail = { id: plan.note.id, title: plan.note.title, incomingAt: plan.note.updatedAt, existingAt: existing?.updatedAt || null };
    if (tombstoneIds.has(plan.note.id)) {
      noteDecisions.push({ ...detail, kind: "skip", reason: "このIDのメモは完全削除済みです" });
      skipped.push(`notes/${plan.note.id}（完全削除済み）`);
      continue;
    }
    if (!importedWins(existing, plan.note)) {
      const existingTime = Date.parse(existing?.updatedAt);
      const incomingTime = Date.parse(plan.note.updatedAt);
      const reason = !Number.isFinite(existingTime) || !Number.isFinite(incomingTime)
        ? "更新日時を比較できないため現在の内容を維持"
        : existingTime === incomingTime ? "更新日時が同じため現在の内容を維持" : "現在の更新日時が新しいため維持";
      noteDecisions.push({ ...detail, kind: "keep", reason });
      keptExisting.push(plan.note.id);
      continue;
    }
    const note = normalizedBackupNote(plan.note, availableCollectionIds);
    noteDecisions.push({ ...detail, kind: existing ? "update" : "add", reason: existing ? "バックアップの更新日時が新しい" : "現在の保存データにないID" });
    if (plan.note.collectionId && note.collectionId === UNCLASSIFIED_COLLECTION_ID) skipped.push(`notes/${plan.note.id}（不明なコレクションを未分類へ移動）`);
    importedNotePlans.push({
      note,
      attachments: plan.attachments || [],
      attachmentsComplete: plan.attachmentsComplete !== false,
      missingAttachmentPaths: plan.missingAttachmentPaths || []
    });
  }
  const existingAttachmentsByMemo = new Map();
  for (const plan of importedNotePlans) existingAttachmentsByMemo.set(plan.note.id, state[ATTACHMENT_STORE_NAME].filter((item) => item.memoId === plan.note.id));
  const preservedAttachmentMemoIds = [];
  const notePlans = importedNotePlans.map((plan) => {
    const existingAttachments = existingAttachmentsByMemo.get(plan.note.id) || [];
    if (plan.attachmentsComplete) return plan;
    if (existingAttachments.length) {
      preservedAttachmentMemoIds.push(plan.note.id);
      skipped.push(`notes/${plan.note.id}（添付の一部を復元できないため既存添付を保持）`);
    }
    return { ...plan, note: restoreMissingBackupAttachmentReferences(plan.note, existingAttachments, plan.missingAttachmentPaths) };
  });
  const existingAssetsById = new Map(state[ATTACHMENT_STORE_NAME].map(item => [item.id, item]));
  for (const plan of notePlans) {
    for (const asset of plan.attachments) {
      const existing = existingAssetsById.get(asset.id);
      if (existing && (existing.memoId !== plan.note.id || !plan.attachmentsComplete)) {
        throw new Error("端末内の添付IDまたは所有メモが競合しています");
      }
    }
  }
  const attachmentRecords = notePlans.flatMap((plan) => plan.attachments.map((asset) => ({
    id: asset.id, memoId: plan.note.id, fileName: asset.fileName, kind: asset.kind === "file" ? "file" : attachmentRestoreKind(asset.mimeType, asset.data),
    originalMimeKnown: asset.originalMimeKnown,
    mimeType: asset.mimeType, size: asset.data.byteLength, blob: new Blob([asset.data], { type: asset.mimeType }), createdAt: plan.note.updatedAt
  })));
  const importedTags = normalizeTagDefinitions(imported.tags);
  const mergedImportedTags = mergeTagDefinitions(existingTags, importedTags);
  const projectedNotesById = new Map(existingNotes.map((note) => [note.id, note]));
  notePlans.forEach((plan) => projectedNotesById.set(plan.note.id, plan.note));
  const mergedTags = mergeTagDefinitionsFromNotes(mergedImportedTags, [...projectedNotesById.values()]);
  const existingTagIds = new Set(existingTags.map((definition) => definition.id));
  const importedTagIds = new Set(importedTags.map((definition) => definition.id));
  const existingTagsById = new Map(existingTags.map((definition) => [definition.id, definition]));
  const rawTagsById = new Map(state[TAG_STORE_NAME].map((definition) => [normalizeTagId(definition?.id ?? definition?.name), definition]));
  const tagUpdates = mergedTags.filter((definition) => tagDefinitionChanged(existingTagsById.get(definition.id), definition)
    || rawTagsById.get(definition.id)?.color !== definition.color);
  const supplementedTagIds = tagUpdates.filter((definition) => !existingTagIds.has(definition.id) && !importedTagIds.has(definition.id));
  const attachmentIds = attachmentIdsToReplace(notePlans, existingAttachmentsByMemo);
  const report = {
    notes: {
      restored: notePlans.length, total: imported.notes.length,
      added: noteDecisions.filter((item) => item.kind === "add").length,
      updated: noteDecisions.filter((item) => item.kind === "update").length,
      kept: keptExisting.length,
      skipped: noteDecisions.filter((item) => item.kind === "skip").length
        + imported.skipped.filter((item) => item.startsWith("notes/") && !item.includes(":")).length
    },
    collections: { restored: collectionUpdates.length, total: imported.collections.length },
    tags: {
      restored: tagUpdates.length,
      total: importedTags.length + supplementedTagIds.length,
      supplemented: supplementedTagIds.length,
      sourcePresent: Boolean(imported.tagsFilePresent)
    },
    attachments: {
      restored: attachmentRecords.length,
      replaced: attachmentIds.length,
      total: imported.notes.flatMap((plan) => plan.attachmentTotal ?? (plan.attachments || []).length).reduce((sum, count) => sum + count, 0),
      preservedExisting: preservedAttachmentMemoIds.length
    },
    keptExisting,
    skipped
  };
  return {
    source: { fileName, exportedAt: imported.manifest.exportedAt, version: imported.sourceVersion },
    baseline, attachmentComparison, existingNotes, existingCollections, existingTags, existingAttachmentsByMemo,
    noteDecisions, collectionUpdates, tagUpdates, supplementedTagIds,
    notePlans, oldAttachmentIds: attachmentIds, attachmentRecords, report,
    parsedCounts: { notes: imported.notes.length, collections: imported.collections.length, tags: importedTags.length,
      attachments: report.attachments.total },
    hasChanges: Boolean(notePlans.length || collectionUpdates.length || tagUpdates.length || attachmentIds.length || attachmentRecords.length)
  };
}

function appendBackupPreviewSection(title, lines, open = false) {
  const details = document.createElement("details");
  details.open = open;
  const summary = document.createElement("summary");
  summary.textContent = `${title}（${lines.length}件）`;
  const list = document.createElement("ul");
  lines.forEach((line) => {
    const item = document.createElement("li");
    item.textContent = line;
    list.append(item);
  });
  details.append(summary, list);
  backupPreviewContent.append(details);
}

function renderPortableBackupPreview(plan) {
  backupPreviewContent.replaceChildren();
  const { source, parsedCounts, noteDecisions } = plan;
  const overview = document.createElement("p");
  overview.textContent = `ファイル: ${source.fileName}／書き出し: ${source.exportedAt}／形式: version ${source.version}${source.version < 2 ? "（旧形式から読み込み時に移行）" : ""}。ZIPから読み取った項目: メモ ${parsedCounts.notes}、コレクション ${parsedCounts.collections}、タグ ${parsedCounts.tags}、添付 ${parsedCounts.attachments}。`;
  backupPreviewContent.append(overview);
  const labels = { add: "追加するメモ", update: "更新するメモ", keep: "現在の内容を維持するメモ", skip: "保護によりスキップするメモ" };
  for (const [kind, label] of Object.entries(labels)) {
    appendBackupPreviewSection(label, noteDecisions.filter((item) => item.kind === kind).map((item) =>
      `${item.title}（ID: ${item.id}）: ${item.reason}${item.kind === "update" || item.kind === "keep" ? `。バックアップ: ${item.incomingAt || "日時なし"}／現在: ${item.existingAt || "日時なし"}` : ""}`
    ), kind === "add" || kind === "update");
  }
  const collectionById = new Map(plan.existingCollections.map((item) => [item.id, item]));
  appendBackupPreviewSection("コレクションの追加・更新", plan.collectionUpdates.map((item) =>
    `${item.name}（ID: ${item.id}）: ${collectionById.has(item.id) ? "更新" : "追加"}`));
  const tagById = new Map(plan.existingTags.map((item) => [item.id, item]));
  const supplemented = new Set(plan.supplementedTagIds.map((item) => item.id));
  appendBackupPreviewSection("タグ定義の追加・変更・補完", plan.tagUpdates.map((item) =>
    `${item.name}（ID: ${item.id}）: ${supplemented.has(item.id) ? "メモから補完" : tagById.has(item.id) ? "定義を変更。既存メモの表示にも影響する場合があります" : "追加"}`));
  appendBackupPreviewSection("添付の追加・置換・保持・欠損", plan.notePlans.filter((item) =>
    (plan.existingAttachmentsByMemo.get(item.note.id) || []).length || item.attachments.length || !item.attachmentsComplete
  ).map((item) => {
    const oldCount = (plan.existingAttachmentsByMemo.get(item.note.id) || []).length;
    const incomingCount = item.attachments.length;
    const action = item.attachmentsComplete
      ? `既存 ${oldCount}件を削除して ${incomingCount}件に置換`
      : `欠損 ${item.missingAttachmentPaths.length}件。既存 ${oldCount}件は保持し、読めた ${incomingCount}件を追加`;
    return `${item.note.title}（ID: ${item.note.id}）: ${action}`;
  }));
  const oldNoteById = new Map(plan.existingNotes.map((item) => [item.id, item]));
  appendBackupPreviewSection("ゴミ箱・所属コレクションの変更", plan.notePlans.flatMap((item) => {
    const old = oldNoteById.get(item.note.id);
    if (!old) return item.note.deletedAt ? [`${item.note.title}（ID: ${item.note.id}）: ゴミ箱内のメモとして追加`] : [];
    const changes = [];
    if (Boolean(old.deletedAt) !== Boolean(item.note.deletedAt)) changes.push(item.note.deletedAt ? "ゴミ箱へ移動" : "ゴミ箱から復元");
    if (old.collectionId !== item.note.collectionId) changes.push(`所属を ${item.note.collectionId} へ変更`);
    return changes.length ? [`${item.note.title}（ID: ${item.note.id}）: ${changes.join("、")}`] : [];
  }));
  appendBackupPreviewSection("注意事項・読み込めずスキップした項目", plan.report.skipped, plan.report.skipped.length > 0);
  if (!plan.hasChanges) {
    const noChange = document.createElement("p");
    noChange.textContent = "変更する項目はありません。保存処理は行いません。";
    backupPreviewContent.append(noChange);
  }
  confirmBackupPreviewBtn.disabled = !plan.hasChanges;
  confirmBackupPreviewBtn.hidden = false;
  cancelBackupPreviewBtn.textContent = "キャンセル";
}

function portableBackupResultText(report) {
  return `取り込みが完了しました。メモ追加 ${report.notes.added}件・更新 ${report.notes.updated}件・現在の内容を維持 ${report.notes.kept}件・スキップ ${report.notes.skipped}件、コレクション ${report.collections.restored}件、タグ ${report.tags.restored}件、添付追加 ${report.attachments.restored}件・置換に伴う削除 ${report.attachments.replaced}件を保存しました。${report.skipped.length ? ` 注意事項: ${report.skipped.join("、")}` : ""}`;
}

async function applyPortableBackupImport(plan) {
  if (!plan.hasChanges) return { ...plan.report, saved: false };
  const targetIds = plan.notePlans.map((item) => item.note.id);
  for (const noteId of targetIds) {
    if (!noteForSave(noteId)) continue;
    const state = noteSaveFoundation.getState(noteId);
    if (!state?.dirty && state?.lastError && backupImportErrors.has(state.lastError)) continue;
    await flushScheduledNoteSave(noteId);
    await waitForNoteSave(noteId);
  }
  const importedPlansById = new Map(plan.notePlans.map((item) => [item.note.id, item]));
  const storedById = new Map(plan.existingNotes.map((note) => [note.id, note]));
  const liveNotesById = new Map(plan.notePlans.map((item) => [
    item.note.id, cloneNoteSnapshot(storedById.get(item.note.id) || item.note)
  ]));
  try {
    if (plan.notePlans.length) {
      await mutateNotesAtomically(targetIds, (snapshot) => {
        const incoming = importedPlansById.get(snapshot.id).note;
        const revision = normalizeNoteRevision(snapshot.revision);
        Object.keys(snapshot).forEach((key) => { if (key !== "id") delete snapshot[key]; });
        Object.assign(snapshot, incoming, { id: incoming.id, revision });
      }, (snapshots) => applyPortableBackupTransaction(plan, snapshots.map((note) => ({ ...importedPlansById.get(note.id), note }))), {
        liveNotesById, captureCurrentDraft: false, clearScheduledSaves: false, invalidateTermRelations: false, render: "none"
      });
    } else {
      await applyPortableBackupTransaction(plan, []);
    }
  } catch (error) {
    if (error && typeof error === "object") backupImportErrors.add(error);
    if (!plan.committed) throw error;
    console.error("Backup import committed, but save completion failed", error);
    return { ...plan.report, saved: true, refreshError: error };
  }
  try {
    notes = await getAllNotes();
    collections = await getAllCollections();
    registeredTags = await getAllTagDefinitions();
    invalidateTermRelationIndex();
    renderAll();
    if (plan.notePlans[0]) openNote(plan.notePlans[0].note.id);
    return { ...plan.report, saved: true };
  } catch (error) {
    console.error("Backup import committed, but UI refresh failed", error);
    return { ...plan.report, saved: true, refreshError: error };
  }
}

function applyPortableBackupTransaction(plan, notePlans) {
  const { collectionUpdates, oldAttachmentIds, attachmentRecords, tagUpdates } = plan;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME, COLLECTION_STORE_NAME, ATTACHMENT_STORE_NAME, TAG_STORE_NAME, TOMBSTONE_STORE_NAME], "readwrite");
    const noteStore = transaction.objectStore(STORE_NAME);
    const collectionStore = transaction.objectStore(COLLECTION_STORE_NAME);
    const attachmentStore = transaction.objectStore(ATTACHMENT_STORE_NAME);
    const tagStore = transaction.objectStore(TAG_STORE_NAME);
    let validationError = null;
    let verified = false;
    let currentState = null;
    let applied = false;
    const reads = BACKUP_STATE_STORES.map((name) => new Promise((readResolve, readReject) => {
      const request = transaction.objectStore(name).getAll();
      request.onsuccess = () => readResolve([name, request.result]);
      request.onerror = () => readReject(request.error);
    }));
    const abort = (error) => {
      validationError = error;
      try { transaction.abort(); } catch (_) {}
    };
    // Keep this transaction active while attachment bytes are hashed. A write
    // from another tab cannot enter between the comparison and the puts.
    const keepAlive = () => {
      const request = noteStore.count();
      request.onsuccess = () => {
        if (!verified) { keepAlive(); return; }
        if (validationError) { abort(validationError); return; }
        if (applied) return;
        applied = true;
        guardNoteWrites(transaction, notePlans.map((item) => item.note.id), () => {
          collectionUpdates.forEach((collection) => collectionStore.put(collection));
          oldAttachmentIds.forEach((id) => attachmentStore.delete(id));
          attachmentRecords.forEach((attachment) => attachmentStore.put(attachment));
          tagUpdates.forEach((definition) => tagStore.put(definition));
          notePlans.forEach((item) => noteStore.put(item.note));
        }, TOMBSTONE_STORE_NAME);
      };
    };
    keepAlive();
    Promise.all(reads).then(async (pairs) => {
      currentState = Object.fromEntries(pairs);
      if (await portableBackupStateSignature(currentState, plan.attachmentComparison) !== plan.baseline) validationError = portableBackupConflictError();
    }).catch((error) => { validationError = error; }).finally(() => { verified = true; });
    transaction.oncomplete = () => {
      plan.committed = true;
      try {
        notePlans.forEach((item) => notifyMemoChanged(item.note));
        markLocalWorkspacePending();
      } catch (error) { console.error("Backup import committed, but notification failed", error); }
      resolve();
    };
    transaction.onerror = () => reject(validationError || noteTransactionError(transaction, "バックアップの保存に失敗しました"));
    transaction.onabort = () => reject(validationError || noteTransactionError(transaction, "バックアップの保存を安全のため中止しました"));
  });
}

async function importPastedItNewsJson() {
  clearJsonImportError();
  const text = jsonImportText.value.trim();
  if (!text) {
    showJsonImportError("JSONを貼り付けてください。");
    return;
  }

  let built;
  try {
    built = parsePastedJson(text);
  } catch (error) {
    showJsonImportError(error.message);
    return;
  }

  try {
    await saveCurrentNote();
    const note = await createNote(built.title, built.body);
    notes = await getAllNotes();
    renderAll();
    openNote(note.id);
    closeJsonImportDialog();
    setSaveStatusNotice(built.importMessage || "JSONから1件のメモを作成しました");
    jsonImportText.value = "";
  } catch (error) {
    showJsonImportError(`保存に失敗しました: ${error.message}`);
  }
}

function parsePastedJson(text) {
  return jsonImportRouterApi.parseJsonImportText(text, jsonImportRouter, { source: "paste" });
}

function parseItNewsJson(text) {
  try {
    const payload = JSON.parse(text);
    return validateItNewsJsonPayload(payload);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`JSONの解析に失敗しました: ${error.message}`);
    }
    throw error;
  }
}

function validateItNewsJsonPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("JSONのルートはオブジェクトにしてください。");
  }
  if (!Array.isArray(payload.items)) {
    throw new Error("items が存在しない、または配列ではありません。");
  }
  if (!payload.items.length) {
    throw new Error("items にニュースがありません。");
  }
  return payload;
}

function buildItNewsNotes(payload) {
  const date = pickFirstString(payload, ["date", "publishedAt", "day", "日付"]) || todayStampDashed();
  const baseTitle = pickFirstString(payload, ["title", "heading", "headline", "見出し", "name"]) || "ニュースメモ";
  const title = `${baseTitle} ${date}`;
  const trendSummary = pickFirstTextLines(payload, ["trend_summary", "trendSummary", "summary", "overview", "全体傾向"]);
  const items = payload.items.map(normalizeItNewsItem);
  const missingHeadingIndex = items.findIndex((item) => !item.heading);
  if (missingHeadingIndex >= 0) {
    throw new Error(`items[${missingHeadingIndex}] の見出しが空です。`);
  }

  return {
    title,
    body: buildItNewsParentBody(title, date, trendSummary, items)
  };
}

function normalizeItNewsItem(item) {
  const source = item && typeof item === "object" ? item : {};
  const sourceValue = source.source && typeof source.source === "object" ? source.source : {};
  return {
    heading: pickFirstString(source, ["title", "heading", "headline", "見出し"]),
    category: pickFirstString(source, ["category", "カテゴリ"]),
    period: pickFirstString(source, ["period", "era", "時代", "期間"]),
    importance: pickFirstString(source, ["importance", "重要度"]),
    urgency: pickFirstString(source, ["urgency", "緊急度"]),
    summary: pickFirstTextLines(source, ["summary", "overview", "points", "keyPoints", "details", "要点"]),
    impact: pickFirstTextLines(source, ["impact", "whyImportant", "why", "実務への影響", "なぜ重要か"]),
    sourceLabel: pickFirstString(source, ["sourceLabel", "source", "情報源"]) || pickFirstString(sourceValue, ["label", "title", "name"]),
    sourceUrl: pickFirstString(source, ["sourceUrl", "url", "link", "情報源リンク"]) || pickFirstString(sourceValue, ["url", "link"]),
    tags: normalizeTags(source.tags || source["カテゴリタグ"])
  };
}

function buildItNewsParentBody(title, date, trendSummary, items) {
  const body = [
    `# ${title}`,
    "",
    `日付: ${date}`,
    ""
  ];

  items.forEach((item, index) => {
    body.push(`${index + 1}. ${item.heading}`, "");

    appendBulletIfPresent(body, "カテゴリ", item.category);
    appendBulletIfPresent(body, "時代", item.period);
    appendBulletIfPresent(body, "重要度", item.importance);
    appendBulletIfPresent(body, "緊急度", item.urgency);
    appendBulletIfPresent(body, "タグ", formatTags(item.tags));
    item.summary.forEach((line) => body.push(`- ${line}`));
    item.impact.forEach((line) => body.push(`- なぜ重要か: ${line}`));

    const sourceLine = formatSource(item);
    if (sourceLine) {
      body.push(`- 情報源: ${sourceLine}`);
    }

    body.push("");
  });

  if (trendSummary.length) {
    body.push("## 全体傾向", "");
    appendTextLines(body, trendSummary);
    body.push("");
  }

  return body.join("\n").trim();
}

function pickFirstString(source, keys) {
  const value = pickFirstValue(source, keys);
  if (value === null || value === undefined || typeof value === "object") return "";
  return String(value).trim();
}

function pickFirstTextLines(source, keys) {
  for (const key of keys) {
    const lines = normalizeTextLines(source?.[key]);
    if (lines.length) return lines;
  }
  return [];
}

function pickFirstValue(source, keys) {
  if (!source || typeof source !== "object") return "";
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null && source[key] !== "") {
      return source[key];
    }
  }
  return "";
}

function normalizeTextLines(value) {
  if (Array.isArray(value)) {
    return value.flatMap(normalizeTextLines);
  }
  if (value === null || value === undefined) return [];
  if (typeof value === "object") {
    return [JSON.stringify(value)];
  }
  return String(value)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function appendTextLines(body, lines) {
  lines.forEach((line) => body.push(line));
}

function appendBulletIfPresent(body, label, value) {
  if (value) {
    body.push(`- ${label}: ${value}`);
  }
}

function normalizeTags(value) {
  const rawTags = Array.isArray(value)
    ? value
    : String(value || "").split(/[\s,、]+/);
  return [...new Set(rawTags
    .map((tag) => String(tag).replace(/^#/, "").trim())
    .filter(Boolean))];
}

function formatTags(tags) {
  return tags.map((tag) => `#${tag.replace(/\s+/g, "")}`).join(" ");
}

function formatSource(item) {
  if (item.sourceLabel && item.sourceUrl) {
    return `${item.sourceLabel} (${item.sourceUrl})`;
  }
  return item.sourceLabel || item.sourceUrl || "";
}

function buildLangBenchResultNote(payload) {
  return {
    title: buildLangBenchNoteTitle(payload),
    body: buildLangBenchNoteBody(payload)
  };
}

function buildLangBenchNoteTitle(payload) {
  const benchmark = langBenchText(payload.benchmark || payload.experiment || "unknown_benchmark", "unknown_benchmark");
  const language = langBenchText(payload.language || "unknown_language", "unknown_language");
  const createdAt = langBenchText(payload.created_at || new Date().toISOString(), new Date().toISOString());
  return `LangBench: ${benchmark} / ${language} / ${createdAt}`;
}

function buildLangBenchNoteBody(payload) {
  const benchmark = langBenchText(payload.benchmark || payload.experiment || "unknown_benchmark", "unknown_benchmark");
  const language = langBenchText(payload.language || "unknown_language", "unknown_language");
  const execution = payload.execution && typeof payload.execution === "object" ? payload.execution : {};
  const runtime = payload.runtime && typeof payload.runtime === "object" ? payload.runtime : {};
  const engine = payload.engine && typeof payload.engine === "object" ? payload.engine : {};
  const environment = payload.environment && typeof payload.environment === "object" ? payload.environment : {};
  const summary = payload.summary && typeof payload.summary === "object" ? payload.summary : {};

  const body = [
    `# LangBench Result: ${benchmark} / ${language}`,
    "",
    "## Basic Info",
    `- Project: ${langBenchValue(payload.project)}`,
    `- Benchmark: ${langBenchValue(payload.benchmark)}`,
    `- Experiment: ${langBenchValue(payload.experiment)}`,
    `- Language: ${langBenchValue(payload.language)}`,
    `- Created: ${langBenchValue(payload.created_at)}`,
    `- Status: ${langBenchValue(payload.status)}`,
    `- Schema version: ${langBenchValue(payload.schema_version)}`,
    "",
    "## Runtime / Engine",
    `- Runtime: ${langBenchValue(runtime.name || engine.runtime)}`,
    `- Runtime version: ${langBenchValue(runtime.version)}`,
    `- Node version: ${langBenchValue(engine.node_version)}`,
    `- V8 version: ${langBenchValue(engine.v8_version)}`,
    "",
    "## Execution",
    `- Runner: ${langBenchValue(execution.runner)}`,
    `- Runner label: ${langBenchValue(execution.runner_label)}`,
    `- CWD: ${langBenchValue(execution.cwd)}`,
    `- Command: ${langBenchValue(execution.command)}`,
    `- Script path: ${langBenchValue(execution.script_path)}`,
    `- Output file: ${langBenchValue(payload.output_file)}`,
    "",
    "## Environment",
    `- OS: ${langBenchValue(environment.os_name)}`,
    `- OS platform: ${langBenchValue(environment.os_platform)}`,
    `- OS version: ${langBenchValue(environment.os_version)}`,
    `- CPU model: ${langBenchValue(environment.cpu_model)}`,
    `- CPU threads: ${langBenchValue(environment.cpu_threads)}`,
    `- Memory total bytes: ${langBenchValue(environment.memory_total_bytes)}`,
    "",
    "## Benchmark Settings",
    `- Array size: ${langBenchValue(payload.array_size)}`,
    `- Iterations: ${langBenchValue(payload.iterations)}`,
    `- Setup ms: ${langBenchValue(payload.setup_ms)}`,
    `- Expected checksum: ${langBenchValue(payload.expected_checksum)}`,
    "",
    "## Summary",
    `- Count: ${langBenchValue(summary.count)}`,
    `- Average ms: ${langBenchValue(summary.average_ms)}`,
    `- Median ms: ${langBenchValue(summary.median_ms)}`,
    `- Fastest ms: ${langBenchValue(summary.fastest_ms)}`,
    `- Slowest ms: ${langBenchValue(summary.slowest_ms)}`,
    "",
    "## Observations",
    buildLangBenchObservations(payload),
    "",
    "## Results Detail",
    buildLangBenchResultsTable(payload.results),
    "",
    "## Raw JSON",
    "```json",
    JSON.stringify(payload, null, 2),
    "```"
  ];

  return body.join("\n").trim();
}

function buildLangBenchObservations(payload) {
  const results = Array.isArray(payload.results) ? payload.results : [];
  if (!results.length) {
    return "results 配列がないため、iteration ごとの詳細分析はできません。";
  }

  const elapsedRows = results
    .map((result, index) => ({
      index,
      elapsedMs: langBenchNumber(result && typeof result === "object" ? result.elapsed_ms : undefined)
    }))
    .filter((row) => row.elapsedMs !== null);
  const firstRow = elapsedRows.find((row) => row.index === 0);
  const afterFirst = elapsedRows.filter((row) => row.index > 0).map((row) => row.elapsedMs);
  const afterFirstAverage = afterFirst.length ? averageNumbers(afterFirst) : null;
  const expectedChecksum = payload.expected_checksum;
  const hasExpectedChecksum = expectedChecksum !== null && expectedChecksum !== undefined && expectedChecksum !== "";
  const checksumMismatchCount = hasExpectedChecksum
    ? results.filter((result) => {
      if (!result || typeof result !== "object") return false;
      if (result.checksum === null || result.checksum === undefined) return false;
      return String(result.checksum) !== String(expectedChecksum);
    }).length
    : null;
  const firstGap = firstRow && afterFirstAverage !== null ? firstRow.elapsedMs - afterFirstAverage : null;

  const lines = [
    `- First iteration elapsed ms: ${firstRow ? formatLangBenchNumber(firstRow.elapsedMs) : ""}`,
    `- Average ms after first iteration: ${afterFirstAverage === null ? "not enough data" : formatLangBenchNumber(afterFirstAverage)}`,
    `- Fastest ms after first iteration: ${afterFirst.length ? formatLangBenchNumber(Math.min(...afterFirst)) : "not enough data"}`,
    `- Slowest ms after first iteration: ${afterFirst.length ? formatLangBenchNumber(Math.max(...afterFirst)) : "not enough data"}`,
    `- First iteration gap: ${firstGap === null ? "not enough data" : formatLangBenchNumber(firstGap)}`,
    `- Checksum mismatches: ${hasExpectedChecksum ? checksumMismatchCount : "unknown"}`,
    ""
  ];

  if (firstGap !== null && firstGap > 0) {
    lines.push("初回実行が2回目以降の平均より大きく、ウォームアップやJIT最適化前の影響を疑う余地があります。");
  }

  if (afterFirst.length >= 2 && Math.max(...afterFirst) !== Math.min(...afterFirst)) {
    lines.push("途中の elapsed_ms に変動があるため、実行環境や最適化状態の変化も含めて確認する価値があります。");
  }

  if (lines[lines.length - 1] === "") {
    lines.push("elapsed_ms の傾向は、実行環境や測定条件と合わせて確認してください。");
  }

  return lines.join("\n");
}

function buildLangBenchResultsTable(results) {
  if (!Array.isArray(results) || !results.length) {
    return "results がありません";
  }

  const rows = [
    "| Iteration | Elapsed ms | Checksum |",
    "|---:|---:|---:|"
  ];

  const visibleResults = results.length <= 200
    ? results.map((result) => ({ result }))
    : [
      ...results.slice(0, 100).map((result) => ({ result })),
      { omitted: true },
      ...results.slice(-100).map((result) => ({ result }))
    ];

  visibleResults.forEach((entry) => {
    if (entry.omitted) {
      rows.push("| ... | ... | ... |");
      return;
    }
    const result = entry.result && typeof entry.result === "object" ? entry.result : {};
    rows.push(`| ${langBenchTableValue(result.iteration)} | ${langBenchTableValue(result.elapsed_ms)} | ${langBenchTableValue(result.checksum)} |`);
  });

  return rows.join("\n");
}

function averageNumbers(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function langBenchNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

function formatLangBenchNumber(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/\.?0+$/, "");
}

function langBenchText(value, fallback = "unknown") {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function langBenchValue(value) {
  return langBenchText(value, "unknown");
}

function langBenchTableValue(value) {
  if (value === null || value === undefined) return "";
  return langBenchText(value, "").replace(/\|/g, "\\|");
}

function openJsonImportDialog() {
  clearJsonImportError();
  jsonImportDialog.showModal();
  jsonImportText.focus();
}

function closeJsonImportDialog() {
  jsonImportDialog.close();
}

function showJsonImportError(message) {
  jsonImportError.textContent = message;
}

function clearJsonImportError() {
  jsonImportError.textContent = "";
}

function parseImportedNote(fileName, text) {
  const flagged = parseFlaggedMarkdown(text);
  text = flagged.body;
  const trimmed = text.trim();
  const fencedJson = extractJsonCodeBlock(text);
  if (fencedJson) {
    try {
      const payload = JSON.parse(fencedJson);
      return { ...buildNewsNoteFromJson(fileName, payload), isFlagged: flagged.isFlagged };
    } catch (error) {
      if (jsonImportRouterApi.isAdapterConversionError(error)) throw error;
      // Fall through to other parsers when the fenced block is not valid JSON.
    }
  }

  const looksLikeJson = fileName.toLowerCase().endsWith(".json") || /^[\[{]/.test(trimmed);

  if (!looksLikeJson) {
    return { ...buildPlainTextImport(fileName, text), isFlagged: flagged.isFlagged };
  }

  try {
    const payload = JSON.parse(text);
    return { ...buildNewsNoteFromJson(fileName, payload), isFlagged: flagged.isFlagged };
  } catch (error) {
    if (jsonImportRouterApi.isAdapterConversionError(error)) throw error;
    return { ...buildPlainTextImport(fileName, text), isFlagged: flagged.isFlagged };
  }
}

function buildPlainTextImport(fileName, text) {
  const base = fileName.replace(/\.[^.]+$/, "") || "AI news";
  return {
    title: uniqueTitle(base),
    body: text.trim() || "(empty import)"
  };
}

function extractJsonCodeBlock(text) {
  let match = text.match(/(?:^|\n)```json[ \t]*\n([\s\S]*?)\n```/i);
  if (!match) {
    match = text.match(/```json\s*([\s\S]*?)```/i);
  }
  return match ? match[1].trim() : "";
}

function buildNewsNoteFromJson(fileName, payload) {
  const converted = jsonImportRouter.convert(payload, { source: "file", fileName });
  if (converted) return converted;

  return buildLegacyNewsNoteFromJson(fileName, payload);
}

function buildLegacyNewsNoteFromJson(fileName, payload) {
  const normalized = normalizeNewsPayload(payload);
  if (!normalized.items.length) {
    return buildPlainTextImport(fileName, JSON.stringify(payload, null, 2));
  }

  const heading = normalized.title || "AI最新ニュース朝刊";
  const noteDate = normalized.date || todayStampDashed();
  const body = [
    `# ${heading}`,
    "",
    `日付: ${noteDate}`,
    ""
  ];

  normalized.items.forEach((item, index) => {
    body.push(`${index + 1}. ${item.heading}`);
    body.push("");
    item.points.forEach((point) => body.push(`- ${point}`));
    if (item.whyImportant) {
      body.push(`- なぜ重要か: ${item.whyImportant}`);
    }
    if (item.sourceLabel || item.sourceUrl) {
      const label = item.sourceLabel || item.sourceUrl;
      body.push(`- 情報源: ${label}${item.sourceUrl ? ` (${item.sourceUrl})` : ""}`);
    }
    body.push("");
  });

  if (normalized.trendSummary) {
    body.push("## 全体傾向");
    body.push("");
    body.push(normalized.trendSummary);
    body.push("");
  }

  return {
    title: uniqueTitle(`AI朝刊 ${noteDate}`),
    body: body.join("\n").trim()
  };
}

const jsonImportRouterApi = globalThis.MemoJsonImportRouter;
const jsonImportAdaptersApi = globalThis.MemoJsonImportAdapters;
const jsonImportRouter = jsonImportRouterApi.createJsonImportRouter([
  jsonImportAdaptersApi.createLangBenchResultAdapter({
    buildNote: buildLangBenchResultNote
  }),
  jsonImportAdaptersApi.createLegacyItNewsAdapter({
    buildPastedNote(payload) {
      return buildItNewsNotes(validateItNewsJsonPayload(payload));
    },
    buildFileNote(payload, context) {
      return buildLegacyNewsNoteFromJson(context.fileName, payload);
    }
  })
]);

function normalizeNewsPayload(payload) {
  const root = Array.isArray(payload) ? { items: payload } : (payload || {});
  const items = Array.isArray(root.items) ? root.items : Array.isArray(root.newsItems) ? root.newsItems : Array.isArray(root.articles) ? root.articles : [];

  return {
    title: root.title || root.headline || root.name || root["見出し"] || "",
    date: root.date || root.publishedAt || root.day || root["日付"] || "",
    trendSummary: root.trendSummary || root.summary || root.overview || root["全体傾向"] || "",
    items: items.map(normalizeNewsItem).filter((item) => item.heading)
  };
}

function normalizeNewsItem(item) {
  const points = []
    .concat(item.points || [])
    .concat(item.summary ? [item.summary] : [])
    .concat(item.keyPoints || [])
    .concat(item.details || [])
    .concat(item["要点"] || [])
    .filter(Boolean)
    .map((value) => String(value).trim())
    .filter(Boolean);

  return {
    heading: String(item.heading || item.title || item.headline || item["見出し"] || "").trim(),
    points,
    whyImportant: String(item.whyImportant || item.importance || item.why || item["なぜ重要か"] || "").trim(),
    sourceLabel: String(item.sourceLabel || item.source || item["情報源"] || "").trim(),
    sourceUrl: String(item.sourceUrl || item.url || item.link || item["情報源リンク"] || "").trim()
  };
}

// 起動時に最低限の「新規メモ」と「今日メモ」がある状態を保証します。
async function ensureStartupNotes(signal) {
  if (!activeNotes().length) {
    signal?.throwIfAborted();
    await createNote("新規メモ", "");
  }

  if (!getTodayNote()) {
    signal?.throwIfAborted();
    await createNote(todayTitle(), `# ${todayTitle()}\n\n`);
  }

  signal?.throwIfAborted();
  const storedNotes = await getAllNotes();
  signal?.throwIfAborted();
  notes = storedNotes;
}

// 今日の日付に対応する日次メモを探します。
function getTodayNote() {
  const title = todayTitle();
  return activeNotes().find((note) => note.title === title);
}

// 今日メモのタイトルを YYYY-MM-DD 今日メモ の形で作ります。
function todayTitle(value = Date.now(), options = {}) {
  return `${localDateKey(value, options)} 今日メモ`;
}

// 新しいメモを作ってIndexedDBへ保存します。
async function createNote(title = "新規メモ", body = "", options = {}) {
  const now = Date.now();
  const resolvedTitle = title || temporaryMemoTitle();
  const noteTitle = options.avoidDuplicateTitle === false
    ? resolvedTitle
    : uniqueTitle(resolvedTitle);
  const note = {
    id: options.id || crypto.randomUUID(),
    title: noteTitle,
    body,
    collectionId: resolveNewNoteCollection(options.collectionId),
    deletedAt: null,
    createdAt: options.createdAt ?? now,
    bodyUpdatedAt: options.bodyUpdatedAt ?? options.updatedAt ?? now,
    updatedAt: options.updatedAt ?? now,
    revision: Number.isSafeInteger(options.revision) && options.revision >= 0 ? options.revision : 0,
    isFlagged: Boolean(options.isFlagged),
    tags: normalizeTagIds(options.tags)
  };
  if (options.localCreatedAt != null) note.localCreatedAt = options.localCreatedAt;
  if (options.localSavedAt != null) note.localSavedAt = options.localSavedAt;
  if (options.source) note.source = options.source;

  if (options.receivedReceipt && note.collectionId !== options.receivedReceipt.collectionId) throw Object.assign(new Error("保存先が変更されています。メモと保存先を確認してください。"), { code: "recovery_blocked", userMessage: true });
  if (options.receivedReceipt && noteForSave(note.id)) throw Object.assign(new Error("既存メモが競合しています。メモを確認してください。"), { code: "recovery_blocked" });
  if (noteForSave(note.id)) return persistIncomingNote(note);
  if (options.receivedReceipt) await putNote(note, { receivedReceipt: options.receivedReceipt });
  else await putNote(note);
  notes.unshift(note);
  registerNoteSaveState(note);
  invalidateTermRelationIndex();
  return note;
}

// MCP検索専用。ドラフトの重畳や保存・移行を呼ばず、既存readonly APIだけを使う。
window.MemoNexusSavedSearch = {
  async collections() {
    if (!db || dbConnectionClosedForUpgrade) throw Object.assign(new Error("storage_unavailable"), { code: "storage_unavailable" });
    return getAllCollections();
  },
  async read(input, allowedScope) {
    if (!db || dbConnectionClosedForUpgrade) throw Object.assign(new Error("storage_unavailable"), { code: "storage_unavailable" });
    const request = window.MemoNexusSearch.readConditions(input);
    let note;
    try { note = (await getStoredNoteSnapshots([request.memoId])).get(request.memoId); }
    catch { throw Object.assign(new Error("storage_unavailable"), { code: "storage_unavailable" }); }
    return window.MemoNexusSearch.read(note, request, allowedScope);
  },
  async search(input, afterId) {
    if (!db || dbConnectionClosedForUpgrade) throw Object.assign(new Error("storage_unavailable"), { code: "storage_unavailable" });
    try {
      const request = window.MemoNexusSearch.conditions(input);
      if (request.scope.type === "collection" && !(await getAllCollections()).some(c => c.id === request.scope.collectionId))
        throw Object.assign(new Error("collection_unavailable"), { code: "collection_unavailable" });
      return window.MemoNexusSearch.search(await getStoredNotes(), request, afterId);
    } catch (error) {
      throw Object.assign(new Error("search_read_failed"), { code: error.code === "collection_unavailable" ? error.code : "storage_unavailable" });
    }
  }
};

// 受信プレビュー専用。IDと保存先はbrowser-only begin応答の固定計画を使う。
// 呼び出し側UIがrequestIdのロックを取得済み。ここでは入れ子のロックを取らない。
// 保存済みIDを再作成・上書きせず、transaction完了後の再試行も同じ結果へ戻す。
window.MemoNexusReceivedPreview = {
  destination(fixedCollectionId) {
    const collectionId = fixedCollectionId || resolveNewNoteCollection();
    return { collectionId, label: collections.find((item) => item.id === collectionId)?.name || "未分類", warning: storageWarning && !storageWarning.hidden ? storageWarning.textContent : "" };
  },
  async save(record) {
    const previewError = (message) => Object.assign(new Error(message), { userMessage: true });
    if (!db || dbConnectionClosedForUpgrade || !navigator.locks) throw previewError("保存領域を利用できません。再読み込みして再試行してください。");
    const plan = record.savePlan;
    if (record.dummy || !["saving", "saved"].includes(record.state) || !plan || typeof plan.noteId !== "string"
      || typeof record.title !== "string" || typeof record.body !== "string") throw previewError("保存計画が不正です。");
    const recoveryError = (message) => Object.assign(new Error(message), { code: "recovery_blocked", userMessage: true });
    const receiptKey = `received-preview:${record.requestId}:${record.itemId || "single"}`;
    const readReceipt = () => new Promise((resolve, reject) => {
      const tx = db.transaction([LOCAL_CONFIG_STORE_NAME, COLLECTION_STORE_NAME], "readonly");
      const request = tx.objectStore(LOCAL_CONFIG_STORE_NAME).get(receiptKey);
      const destination = plan.collectionId !== UNCLASSIFIED_COLLECTION_ID ? tx.objectStore(COLLECTION_STORE_NAME).get(plan.collectionId) : null;
      tx.oncomplete = () => { if (destination && !destination.result) reject(recoveryError("保存先がなくなりました。メモと保存先を確認してください。")); else resolve(request.result); }; tx.onabort = tx.onerror = () => reject(new Error("保存証跡を確認できません。"));
    });
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([record.title, record.body]))))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    let receipt = await readReceipt();
    if (receipt && (Object.keys(receipt).length !== 6 || receipt.key !== receiptKey || receipt.noteId !== plan.noteId || receipt.collectionId !== plan.collectionId || receipt.digest !== digest
      || typeof receipt.title !== "string" || !["intent", "committed"].includes(receipt.phase))) throw recoveryError("保存証跡が一致しません。保存に使ったブラウザでメモを確認してください。");
    if (plan.collectionId !== UNCLASSIFIED_COLLECTION_ID && !collectionExists(plan.collectionId)) throw recoveryError("保存先がなくなりました。メモと保存先を確認してください。");
    const stored = (await getStoredNoteSnapshots([plan.noteId])).get(plan.noteId);
    if (stored) {
      if (!receipt || receipt.phase !== "committed" || stored.deletedAt || stored.title !== receipt.title || stored.body !== record.body || stored.collectionId !== plan.collectionId) throw recoveryError("保存結果が受信内容と一致しません。メモを確認してください。");
      if (!noteForSave(stored.id)) { notes.unshift(stored); registerNoteSaveState(stored); }
      invalidateTermRelationIndex(); renderMemoListPanel(); return stored;
    }
    if (record.state === "saved" || receipt?.phase === "committed" || (record.recoveryRequired && !receipt)) throw recoveryError("この保存領域では復旧情報を確認できません。保存に使ったブラウザでメモを確認してください。");
    // The intent alone is not proof of a save; note + committed receipt are atomic.
    if (!receipt) {
      receipt = { key: receiptKey, noteId: plan.noteId, collectionId: plan.collectionId, digest, title: uniqueTitle(record.title), phase: "intent" };
      await new Promise((resolve, reject) => {
        const tx = db.transaction(LOCAL_CONFIG_STORE_NAME, "readwrite"); tx.objectStore(LOCAL_CONFIG_STORE_NAME).add(receipt);
        tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(new Error("保存証跡を準備できません。"));
      });
    }
    let note;
    try { note = await createNote(receipt.title, record.body, { id: plan.noteId, collectionId: plan.collectionId, avoidDuplicateTitle: false, receivedReceipt: receipt }); }
    catch (error) {
      if (error.code === "NOTE_PERMANENTLY_DELETED" || error.name === "ConstraintError") throw recoveryError("削除済みまたは既存メモとの競合です。メモを確認してください。");
      throw error;
    }
    renderMemoListPanel();
    return note;
  }
};

// インポートやdraft復元で既存IDを上書きする場合も、進行中の通常保存と同じキューへ接続します。
async function persistIncomingNote(incoming) {
  const existing = noteForSave(incoming.id);
  if (!existing) {
    await putNote(incoming);
    notes.unshift(incoming);
    registerNoteSaveState(incoming);
    invalidateTermRelationIndex();
    return incoming;
  }

  registerNoteSaveState(existing);
  const currentRevision = normalizeNoteRevision(existing.revision);
  Object.keys(existing).forEach((key) => {
    if (key !== "id") delete existing[key];
  });
  Object.assign(existing, incoming, { id: incoming.id, revision: currentRevision });
  markLocalMemoDirty(existing);
  await enqueueNoteSave(existing.id);
  invalidateTermRelationIndex();
  return existing;
}

function allowedWebClipperOrigins() {
  const configured = window.MemoNexusWebClipperConfig?.allowedExtensionOrigins;
  return (Array.isArray(configured) ? configured : []).filter(isWebClipperOrigin);
}

function isWebClipperOrigin(origin) {
  return /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
}

function webClipperAppUrl() {
  const url = new URL(location.href);
  url.search = "";
  url.hash = "";
  return url.href;
}

function readLastWebClipperReceipt() {
  try {
    const receipt = JSON.parse(localStorage.getItem(WEB_CLIPPER_RECEIPT_STORAGE_KEY) || "null");
    if ((receipt?.origin && !isWebClipperOrigin(receipt.origin)) || !Number.isFinite(Date.parse(receipt?.receivedAt))) return null;
    return {
      origin: receipt.origin || "",
      receivedAt: new Date(receipt.receivedAt).toISOString(),
      extensionVersion: String(receipt.extensionVersion || "").slice(0, 40),
      manifestVersion: Math.max(0, Math.floor(Number(receipt.manifestVersion) || 0)),
      browserFamily: String(receipt.browserFamily || "").slice(0, 40),
      targetEnvironment: ["development", "production"].includes(receipt.targetEnvironment) ? receipt.targetEnvironment : "",
      distributionChannel: ["unpacked-development", "edge-store"].includes(receipt.distributionChannel) ? receipt.distributionChannel : ""
    };
  } catch (_) {
    return null;
  }
}

function recordWebClipperReceipt(origin, clip = {}) {
  const normalized = normalizeWebClip(clip);
  const receipt = {
    origin: isWebClipperOrigin(origin) ? origin : "",
    receivedAt: new Date().toISOString(),
    extensionVersion: normalized.extensionVersion,
    manifestVersion: normalized.manifestVersion,
    browserFamily: normalized.browserFamily,
    targetEnvironment: normalized.targetEnvironment,
    distributionChannel: normalized.distributionChannel
  };
  try {
    localStorage.setItem(WEB_CLIPPER_RECEIPT_STORAGE_KEY, JSON.stringify(receipt));
  } catch (_) {
    // 保存できない環境でも、既存のWeb Clipper受信処理は継続します。
  }
  renderWebClipperSettings();
}

function renderWebClipperSettings() {
  if (!webClipperSettingsDetails) return;
  const origins = allowedWebClipperOrigins();
  const receipt = readLastWebClipperReceipt();
  const status = receipt ? (!receipt.origin ? "転送受信済み" : origins.includes(receipt.origin) ? "許可済み" : "未許可") : "未受信";
  const originRows = origins.length
    ? origins.map((origin) => {
      const extensionId = origin.slice("chrome-extension://".length);
      return `<div class="web-clipper-origin-row"><span>Origin</span><code>${escapeHtml(origin)}</code><button type="button" data-web-clipper-copy="${escapeAttr(origin)}">コピー</button><span>拡張ID</span><code>${escapeHtml(extensionId)}</code><button type="button" data-web-clipper-copy="${escapeAttr(extensionId)}">コピー</button></div>`;
    }).join("")
    : '<p class="settings-note">許可済みのWeb Clipper送信元はありません。</p>';
  const lastReceivedAt = receipt
    ? new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "medium" }).format(new Date(receipt.receivedAt))
    : "まだ受信していません";
  webClipperSettingsDetails.innerHTML = `
    <section class="web-clipper-settings-group" aria-labelledby="webClipperOriginsHeading">
      <h3 id="webClipperOriginsHeading">許可済み拡張機能ID</h3>
      ${originRows}
    </section>
    <section class="web-clipper-settings-group" aria-labelledby="webClipperRecoveryHeading">
      <h3 id="webClipperRecoveryHeading">Edgeで拡張機能が見つからない場合</h3>
      <ol class="settings-note">
        <li>Edge の拡張機能一覧を開きます。</li>
        <li>Memo-Nexus Web Clipper を有効化するか、「展開して読み込み」で再登録します。</li>
        <li>表示された拡張機能IDが、この画面の許可IDと一致するか確認します。</li>
      </ol>
    </section>
    <section class="web-clipper-settings-group" aria-labelledby="webClipperDestinationHeading">
      <h3 id="webClipperDestinationHeading">連携先</h3>
      <div class="web-clipper-value-row"><code>${escapeHtml(webClipperAppUrl())}</code><button type="button" data-web-clipper-copy="${escapeAttr(webClipperAppUrl())}">コピー</button></div>
    </section>
    <section class="web-clipper-settings-group" aria-labelledby="webClipperConnectionHeading">
      <h3 id="webClipperConnectionHeading">接続状態</h3>
      <dl class="settings-details web-clipper-connection-details" role="status" aria-live="polite">
        <dt>最後に受信した送信元Origin</dt><dd>${escapeHtml(receipt?.origin || (receipt ? "転送経路（Originなし）" : "まだ受信していません"))}</dd>
        <dt>拡張バージョン</dt><dd>${escapeHtml(receipt?.extensionVersion || (receipt ? "不明（旧版）" : "まだ受信していません"))}</dd>
        <dt>Manifest</dt><dd>${receipt?.manifestVersion || "—"}</dd>
        <dt>ブラウザ</dt><dd>${escapeHtml(receipt?.browserFamily || "—")}</dd>
        <dt>接続先</dt><dd>${escapeHtml(receipt?.targetEnvironment || "—")}</dd>
        <dt>配布方式</dt><dd>${escapeHtml(receipt?.distributionChannel || "—")}</dd>
        <dt>状態</dt><dd>${status}</dd>
        <dt>最終受信日時</dt><dd>${lastReceivedAt}</dd>
      </dl>
    </section>`;
}

async function copyWebClipperSetting(value, button) {
  try {
    await writeTextToClipboard(value, { fallbackCopyText });
    const label = button.textContent;
    button.textContent = "コピーしました";
    setTimeout(() => { button.textContent = label; }, 1600);
  } catch (_) {
    button.textContent = "コピーできませんでした";
  }
}

function notifyWebClipOpenerReady() {
  if (!window.opener) return;
  allowedWebClipperOrigins().forEach((origin) => {
    window.opener.postMessage({ type: "memo-nexus-web-clip-ready" }, origin);
  });
}

function fillWebClipCollection(selectedId) {
  if (!webClipCollection) return;
  webClipCollection.innerHTML = collectionOptions()
    .filter(({ collection }) => collection.id !== "trash")
    .map(({ collection, depth }) => `<option value="${escapeAttr(collection.id)}">${escapeHtml(`${"　".repeat(depth - 1)}${collection.name}`)}</option>`)
    .join("");
  webClipCollection.value = resolveNewNoteCollection(selectedId);
}

function webClipImageStatusLabel(image) {
  if (image.saveError) return "保存失敗";
  if (image.status === "pending") return "取得中";
  if (image.status === "ready") return "保存できます";
  if (image.status === "unsupported") return "対応外形式";
  if (image.status === "too-large") return "容量上限超過";
  if (image.status === "permission-denied") return "権限不足";
  if (image.status === "timeout") return "タイムアウト";
  return "取得失敗";
}

function webClipImageFailureReason(image) {
  const labels = {
    PERMISSION_DENIED: "画像ホストへのアクセス権限がありません",
    AUTH_REQUIRED: "画像を取得するにはログインが必要です",
    URL_EXPIRED: "画像URLの有効期限が切れている可能性があります",
    ACCESS_DENIED: "画像サーバーがアクセスを拒否しました",
    TIMEOUT: "画像取得がタイムアウトしました",
    NETWORK_ERROR: "ネットワーク経由で画像を取得できませんでした",
    TOO_LARGE: "画像が容量上限を超えています",
    TOTAL_LIMIT_EXCEEDED: "画像合計が容量上限を超えています",
    UNSUPPORTED_FORMAT: "対応していない画像形式です"
  };
  return image.saveError || labels[image.errorCode] || image.error || "画像を取得できませんでした";
}

function findMatchingWebClipNotes(url) {
  const normalized = normalizeWebClipComparisonUrl(url);
  if (!normalized) return [];
  return activeNotes().filter((note) => normalizeWebClipComparisonUrl(note.source?.url) === normalized);
}

function renderWebClipExistingNoteChoice() {
  if (!webClipExistingNoteSection) return;
  const matches = pendingWebClipMatches;
  webClipExistingNoteSection.hidden = !matches.length;
  if (!matches.length) return;
  webClipExistingNoteSummary.textContent = matches.length === 1
    ? `「${matches[0].title || "無題"}」を更新します。メモID、コレクション、フラグと追加メタデータは維持されます。`
    : `同じURLのWebクリップが${matches.length}件あります。更新対象を選ぶか、新しいメモとして保存してください。`;
  webClipExistingNoteSelect.replaceChildren(...matches.map((note) => {
    const option = document.createElement("option");
    option.value = note.id;
    option.textContent = `${note.title || "無題"}（更新: ${formatNoteDateTime(note.updatedAt)}）`;
    return option;
  }));
  webClipExistingNoteSelectRow.hidden = matches.length < 2;
  if (webClipSaveAsUpdate) webClipSaveAsUpdate.checked = true;
}

function readInitialWebClipTransferId() {
  const fragment = new URLSearchParams(location.hash.replace(/^#/, ""));
  if (fragment.has("clip-transfer")) {
    const fragmentId = fragment.get("clip-transfer");
    if (webClipTransferLifecycle?.isTransferId(fragmentId)) {
      try { sessionStorage.setItem(webClipTransferLifecycle.TRANSFER_SESSION_STORAGE_KEY, fragmentId); } catch (_) {}
      return fragmentId;
    }
    try { sessionStorage.removeItem(webClipTransferLifecycle?.TRANSFER_SESSION_STORAGE_KEY || ""); } catch (_) {}
    return "";
  }
  try {
    const sessionId = sessionStorage.getItem(webClipTransferLifecycle?.TRANSFER_SESSION_STORAGE_KEY || "");
    return webClipTransferLifecycle?.isTransferId(sessionId) ? sessionId : "";
  } catch (_) {
    return "";
  }
}

function clearPendingWebClipTransferSession(transferId = pendingWebClipTransferId) {
  try {
    const key = webClipTransferLifecycle?.TRANSFER_SESSION_STORAGE_KEY;
    if (key && sessionStorage.getItem(key) === transferId) sessionStorage.removeItem(key);
  } catch (_) {}
}

function clearWebClipTransferResponseTimer() {
  if (webClipTransferResponseTimer) clearTimeout(webClipTransferResponseTimer);
  webClipTransferResponseTimer = 0;
}

function safeWebClipTransferDiagnostics(value = {}) {
  const attempt = Number(value.attempt);
  const suppliedTransferProtocol = ["current", "legacy", "unknown"].includes(value.transferProtocol) ? value.transferProtocol : "";
  const existingTransferProtocol = ["current", "legacy"].includes(pendingWebClipTransferDiagnostics.transferProtocol)
    ? pendingWebClipTransferDiagnostics.transferProtocol
    : "";
  const transferProtocol = suppliedTransferProtocol || existingTransferProtocol || "unknown";
  return {
    transferId: pendingWebClipTransferId,
    state: pendingWebClipTransferState,
    code: String(value.code || pendingWebClipTransferErrorCode || "").slice(0, 64),
    attempt: Number.isFinite(attempt) ? Math.max(0, Math.min(9999, Math.trunc(attempt))) : 0,
    ackReceived: value.ackReceived === true,
    extensionVersion: String(value.extensionVersion || pendingWebClipDiagnostics.extensionVersion || "").slice(0, 32),
    transferProtocol
  };
}

function setPendingWebClipTransferState(state, code = "", diagnostics = {}) {
  pendingWebClipTransferState = state;
  pendingWebClipTransferErrorCode = code;
  pendingWebClipTransferDiagnostics = safeWebClipTransferDiagnostics({ ...diagnostics, code });
  if (state === "error" || state === "success") clearWebClipTransferResponseTimer();
  if (webClipDialog?.open) {
    renderPendingWebClipOutcome();
    syncWebClipActionButtons();
  }
}

function webClipTransferErrorMessage(code) {
  const messages = {
    content_script_missing: "拡張機能の受信用スクリプトが見つかりません。",
    record_missing: "拡張機能の一時データが見つかりません。",
    transfer_expired: "拡張機能の一時データは期限切れです。",
    record_invalid: "転送レコードの形式が不正です。",
    created_at_missing: "転送レコードの作成日時が不正です。",
    created_at_invalid: "転送レコードの作成日時が不正です。",
    created_at_future: "転送レコードの作成日時が不正です。",
    clip_invalid: "payload形式が不正です。",
    title_invalid: "payloadのタイトルが不正です。",
    url_invalid: "payloadのURLが不正です。",
    host_invalid: "payloadのホスト名が不正です。",
    selection_invalid: "payloadの本文が不正です。",
    captured_at_invalid: "payloadの取得日時が不正です。",
    extension_update_required: "この転送payload形式には対応していません。Web Clipperを更新してください。",
    transfer_id_invalid: "転送IDの形式が不正です。",
    storage_unavailable: "拡張機能の一時データを読み取れませんでした。",
    storage_remove_failed: "受信確認後に一時データを削除できませんでした。",
    ack_timeout: "本文は届きましたが、受信確認がタイムアウトしました。",
    unknown_transfer_error: "不明な転送エラーが発生しました。"
  };
  return messages[code] || messages.unknown_transfer_error;
}

function webClipTransferBlocksSave() {
  if (!pendingWebClipTransferId && pendingWebClipTransferState !== "error") return false;
  if (pendingWebClipTransferFromExtension()) return ["receiver_waiting", "receiving", "validating", "ack_waiting"].includes(pendingWebClipTransferState);
  return pendingWebClipTransferState !== "idle" && pendingWebClipTransferState !== "success";
}

function pendingWebClipTransferFromExtension() {
  return Boolean(pendingWebClipFromExtension && webClipTitle?.value.trim() && /^https?:\/\//i.test(webClipUrl?.value.trim() || ""));
}

function scheduleWebClipTransferResponseTimeout() {
  clearWebClipTransferResponseTimer();
  webClipTransferResponseTimer = setTimeout(() => {
    if (pendingWebClipTransferId && ["receiver_waiting", "receiving"].includes(pendingWebClipTransferState)) {
      setPendingWebClipTransferState("error", "content_script_missing", pendingWebClipTransferDiagnostics);
    }
  }, WEB_CLIP_TRANSFER_RESPONSE_TIMEOUT_MS);
}

function scheduleWebClipTransferAckTimeout() {
  clearWebClipTransferResponseTimer();
  webClipTransferResponseTimer = setTimeout(() => {
    if (pendingWebClipTransferId && pendingWebClipTransferState === "ack_waiting") {
      setPendingWebClipTransferState("error", "ack_timeout", pendingWebClipTransferDiagnostics);
    }
  }, WEB_CLIP_TRANSFER_RESPONSE_TIMEOUT_MS);
}

function postWebClipReceiverReady() {
  if (!webClipReceiverReady || !pendingWebClipTransferId) return;
  setPendingWebClipTransferState("receiving", "", pendingWebClipTransferDiagnostics);
  window.postMessage({ type: WEB_CLIP_TRANSFER_TYPES.RECEIVER_READY, transferId: pendingWebClipTransferId }, location.origin);
  scheduleWebClipTransferResponseTimeout();
}

function retryPendingWebClipTransfer() {
  if (!pendingWebClipTransferId) return;
  setPendingWebClipTransferState("receiving");
  window.postMessage({ type: WEB_CLIP_TRANSFER_TYPES.RETRY, transferId: pendingWebClipTransferId }, location.origin);
  scheduleWebClipTransferResponseTimeout();
}

function cancelPendingWebClipTransfer() {
  if (!pendingWebClipTransferId || pendingWebClipTransferState === "success") return;
  const transferId = pendingWebClipTransferId;
  window.postMessage({ type: WEB_CLIP_TRANSFER_TYPES.CANCEL, transferId }, location.origin);
  clearWebClipTransferResponseTimer();
  clearPendingWebClipTransferSession(transferId);
  pendingWebClipTransferId = "";
  pendingWebClipTransferState = "idle";
  pendingWebClipTransferErrorCode = "";
  pendingWebClipTransferDiagnostics = {};
}

async function copyPendingWebClipTransferDiagnostics() {
  const diagnostics = safeWebClipTransferDiagnostics(pendingWebClipTransferDiagnostics);
  try {
    await writeSyntaxGuideText(JSON.stringify(diagnostics, null, 2));
    copyWebClipTransferDiagnosticsBtn.textContent = "診断情報をコピーしました";
    setTimeout(() => { copyWebClipTransferDiagnosticsBtn.textContent = "診断情報をコピー"; }, 1800);
  } catch (_) {
    copyWebClipTransferDiagnosticsBtn.textContent = "コピーできませんでした";
  }
}

function syncWebClipActionButtons() {
  const disabled = webClipSaveInProgress || webClipImageRetryInProgress || webClipTransferBlocksSave();
  if (saveWebClipBtn) saveWebClipBtn.disabled = disabled;
  if (saveWebClipTextOnlyBtn) saveWebClipTextOnlyBtn.disabled = disabled;
  if (retryFailedWebClipImagesBtn) retryFailedWebClipImagesBtn.disabled = disabled;
}

function renderPendingWebClipOutcome() {
  const result = pendingWebClipDiagnostics.clipResult || {};
  const resultNotice = pendingWebClipFromExtension ? result.notice : "";
  const transferMessages = {
    receiver_waiting: "Memo Nexusの受信準備中です。",
    receiving: "ページ本文を受信しています。",
    validating: "受信したpayloadを検証しています。",
    ack_waiting: "ページ本文を受信しました。受信確認を完了しています。"
  };
  const transferError = pendingWebClipTransferState === "error"
    ? `[${pendingWebClipTransferErrorCode || "unknown_transfer_error"}] ${webClipTransferErrorMessage(pendingWebClipTransferErrorCode)}`
    : "";
  const transferProgress = transferMessages[pendingWebClipTransferState] || "";
  webClipReceivedStatus.textContent = [transferError || transferProgress || pendingWebClipReceiveError, pendingWebClipTransferState === "success" ? resultNotice : "", pendingWebClipCompatibilityWarning].filter(Boolean).join(" ")
    || (pendingWebClipFromExtension ? "拡張からクリップ候補を受け取りました。内容を確認して保存してください。" : "タイトル・URL・本文を入力して、通常メモとして保存できます。");
  webClipReceivedStatus.dataset.outcome = transferError || pendingWebClipReceiveError ? "failure" : transferProgress ? "partial" : pendingWebClipFromExtension ? result.status : "success";
  if (webClipReceiveActions) webClipReceiveActions.hidden = !transferError;
  if (retryWebClipTransferBtn) retryWebClipTransferBtn.disabled = !pendingWebClipTransferId;
  if (webClipReceiveGuidance) {
    webClipReceiveGuidance.textContent = transferError
      ? "「もう一度受信する」を試してください。復旧しない場合は元のページから再実行するか、拡張機能で「リンクのみ」を選んで保存してください。"
      : "";
  }
}

function rebuildPendingWebClipResult() {
  pendingWebClipDiagnostics = {
    ...pendingWebClipDiagnostics,
    clipResult: rebuildClipResultForImages(pendingWebClipDiagnostics.clipResult, pendingWebClipImages)
  };
  renderPendingWebClipOutcome();
}

function cancelWebClipImageRetry() {
  if (activeWebClipImageRetry) {
    clearTimeout(activeWebClipImageRetry.timer);
    window.removeEventListener("message", activeWebClipImageRetry.receive);
  }
  activeWebClipImageRetry = null;
  webClipImageRetryInProgress = false;
  syncWebClipActionButtons();
}

function renderWebClipImages() {
  if (!webClipImagesSection || !webClipImagesList) return;
  const supportsImages = webClipMode.value === "page" || webClipMode.value === "selection";
  const hasImages = pendingWebClipImages.length > 0 || pendingWebClipOmittedImageCount > 0;
  webClipImagesSection.hidden = !supportsImages || !hasImages;
  if (saveWebClipTextOnlyBtn) saveWebClipTextOnlyBtn.hidden = !supportsImages || !pendingWebClipImages.length;
  const failed = pendingWebClipImages.filter((image) => image.status !== "ready");
  if (retryFailedWebClipImagesBtn) retryFailedWebClipImagesBtn.hidden = !failed.length;
  syncWebClipActionButtons();
  webClipImagesList.replaceChildren();
  if (webClipImagesSection.hidden) return;
  const ready = pendingWebClipImages.filter((image) => image.status === "ready");
  const selected = ready.filter((image) => image.selected);
  webClipImagesCount.textContent = `候補 ${pendingWebClipImages.length}件`;
  webClipImagesSummary.textContent = [
    `候補${pendingWebClipImages.length}件のうち、保存可能${ready.length}件・選択${selected.length}件です。`,
    failed.length ? `本文は保存できますが、画像${pendingWebClipImages.length}件のうち${failed.length}件を取得できませんでした。` : "",
    pendingWebClipOmittedImageCount ? `候補上限を超えた${pendingWebClipOmittedImageCount}件は除外しました。` : ""
  ].filter(Boolean).join(" ");
  selectAllWebClipImagesBtn.disabled = !ready.length;
  clearAllWebClipImagesBtn.disabled = !ready.length;

  pendingWebClipImages.forEach((image, index) => {
    const card = document.createElement("article");
    card.className = `web-clip-image-card status-${image.status}`;
    card.classList.toggle("has-save-error", Boolean(image.saveError));
    const selector = document.createElement("label");
    selector.className = "web-clip-image-selector";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = Boolean(image.selected && image.status === "ready");
    checkbox.disabled = image.status !== "ready";
    checkbox.dataset.webClipImageIndex = String(index);
    const label = document.createElement("span");
    label.textContent = image.alt || image.caption || image.fileName || `画像${index + 1}`;
    selector.append(checkbox, label);
    card.append(selector);

    if (image.dataBase64 && image.mimeType) {
      const preview = document.createElement("img");
      preview.src = `data:${image.mimeType};base64,${image.dataBase64}`;
      preview.alt = image.alt || `画像${index + 1}のプレビュー`;
      preview.loading = "lazy";
      card.append(preview);
    }

    const details = document.createElement("dl");
    details.className = "web-clip-image-details";
    [
      ["状態", `${webClipImageStatusLabel(image)}${image.errorCode ? ` [${image.errorCode}]` : ""}${image.status === "ready" ? "" : `: ${webClipImageFailureReason(image)}`}`],
      ["説明", image.alt || "—"],
      ["キャプション", image.caption || "—"],
      ["形式・容量", `${image.mimeType || "不明"}${image.size ? ` / ${formatAttachmentBytes(image.size)}` : ""}`],
      ["元URL", image.url || "—"]
    ].forEach(([term, value]) => {
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = term;
      dd.textContent = value;
      dd.className = term === "状態" ? "web-clip-image-state" : term === "元URL" ? "web-clip-image-source-url" : "";
      if (term === "元URL" || term === "状態") dd.title = value;
      details.append(dt, dd);
    });
    card.append(details);
    webClipImagesList.append(card);
  });
}

function setAllWebClipImagesSelected(selected) {
  pendingWebClipImages = pendingWebClipImages.map((image) => ({ ...image, selected: image.status === "ready" ? selected : false }));
  renderWebClipImages();
}

function webClipImageBlob(image) {
  if (image.status !== "ready" || !image.dataBase64 || !image.mimeType) throw new Error(image.error || "画像データがありません");
  const binary = atob(image.dataBase64);
  if (!binary.length || binary.length > MAX_WEB_CLIP_IMAGE_BYTES) throw new Error("1画像5MBの上限を超えています");
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new File([bytes], image.fileName || "web-clip-image", { type: image.mimeType });
}

function webClipImageSourceMetadata(image, capturedAt, extra = {}) {
  return {
    token: image.token,
    originalUrl: image.url || null,
    alt: image.alt || null,
    caption: image.caption || null,
    capturedAt,
    status: image.status,
    sourceMimeType: image.sourceMimeType || image.mimeType || null,
    storedMimeType: image.mimeType || null,
    converted: Boolean(image.converted),
    ...extra
  };
}

async function createWebClipNoteWithImages(title, clip, source, collectionId, existingNote = null) {
  const memoId = existingNote?.id || crypto.randomUUID();
  const webClipBase = existingNote ? cloneNoteSnapshot(noteStoredSnapshots.get(existingNote) || existingNote) : null;
  const replacements = new Map();
  const prepared = [];
  const sourceImages = [];
  const imageFailures = [];
  let preparedBytes = 0;

  for (const image of clip.images) {
    if (image.status !== "ready") {
      replacements.set(image.token, webClipImageFailureMarkdown(image, image.error));
      sourceImages.push(webClipImageSourceMetadata(image, clip.capturedAt, { saved: false, reason: image.error || webClipImageStatusLabel(image) }));
      continue;
    }
    if (!image.selected) {
      replacements.set(image.token, "");
      sourceImages.push(webClipImageSourceMetadata(image, clip.capturedAt, { saved: false, reason: "確認画面で除外" }));
      continue;
    }
    try {
      const attachment = await prepareAttachmentFile(webClipImageBlob(image), "image", memoId);
      const capacity = attachmentCapacity(preparedBytes, attachment.size, MAX_ATTACHMENT_TOTAL_BYTES);
      if (!capacity.allowed) throw new Error("クリップ画像合計20MBの上限を超えています");
      preparedBytes = capacity.total;
      attachment.source = {
        type: "web-clip",
        originalUrl: image.url || null,
        alt: image.alt || null,
        caption: image.caption || null,
        capturedAt: clip.capturedAt,
        token: image.token,
        sourceMimeType: image.sourceMimeType || image.mimeType || null,
        converted: Boolean(image.converted)
      };
      prepared.push(attachment);
      replacements.set(image.token, serializeImageBlock([{ ...attachment, alt: image.alt || attachment.fileName }], image.caption));
      sourceImages.push(webClipImageSourceMetadata(image, clip.capturedAt, { saved: true, attachmentId: attachment.id }));
    } catch (error) {
      const reason = error.message || String(error);
      imageFailures.push({ token: image.token, label: image.alt || image.fileName || "画像", reason });
    }
  }

  if (imageFailures.length) {
    const error = new Error(`${imageFailures.map((failure) => `${failure.label}: ${failure.reason}`).join(" / ")}。画像を確認して再試行するか、「本文のみ保存」を選んでください。`);
    error.imageFailures = imageFailures;
    throw error;
  }

  const body = replaceWebClipImageMarkers(buildWebClipMarkdown(clip), replacements, clip.images);
  if (prepared.length && !existingNote) {
    try {
      await putAttachments(prepared);
    } catch (cause) {
      await deleteAttachmentRecords(prepared.map((attachment) => attachment.id)).catch(() => {});
      const failures = prepared.map((attachment) => ({
        token: attachment.source?.token,
        label: attachment.source?.alt || attachment.fileName || "画像",
        reason: cause?.message || "添付用IndexedDBへの保存に失敗しました"
      }));
      const error = new Error(`${failures.map((failure) => `${failure.label}: ${failure.reason}`).join(" / ")}。再試行するか、「本文のみ保存」を選んでください。`);
      error.imageFailures = failures;
      throw error;
    }
  }

  try {
    if (existingNote) {
      if ((memoId === currentId && isNoteEditorComposing(memoId))
        || (noteSaveFoundation.isDirty(memoId) && !noteConflictStates.has(memoId))) {
        throw new Error("対象メモに未保存の編集があります。先に保存してから再クリップしてください。");
      }
      const writeWebClipTransaction = (snapshots) => updateNotesTransaction(snapshots, {
        preserveStoredCodexThread: true,
        additionalStores: [ATTACHMENT_STORE_NAME],
        webClipBase,
        webClipDraftBody: prepared.length ? replaceWebClipImageMarkers(buildWebClipMarkdown(clip), new Map(), clip.images) : null,
        stageSideEffects: (transaction, abort) => {
          const attachments = transaction.objectStore(ATTACHMENT_STORE_NAME);
          const previous = attachments.index("memoId").getAll(memoId);
          previous.onsuccess = () => {
            try {
              for (const attachment of previous.result) {
                if (attachment.source?.type === "web-clip") attachments.delete(attachment.id);
              }
              for (const attachment of prepared) attachments.put(attachment);
            } catch (error) { abort(error); }
          };
        }
      });
      const results = await mutateNotesAtomically([memoId], (note) => {
        note.title = title;
        note.body = body;
        note.source = { ...note.source, ...source, webClipVersion: 3, images: sourceImages };
        note.bodyUpdatedAt = new Date().toISOString();
        note.updatedAt = new Date().toISOString();
      }, writeWebClipTransaction, { applyCommittedChangesWhenDirty: false, syncCurrentEditorAfterBatch: true });
      if (!results.length) throw new Error("更新対象のメモが見つかりません。対象を選び直してください。");
      return noteForSave(memoId);
    }
    return await createNote(title, body, { id: memoId, collectionId, createdAt: clip.capturedAt, source: { ...source, webClipVersion: 3, images: sourceImages } });
  } catch (error) {
    if (prepared.length && !existingNote) await deleteAttachmentRecords(prepared.map((attachment) => attachment.id)).catch(() => {});
    throw error;
  }
}

function consumeWebClipFragment() {
  const result = readWebClipFragment(location.hash);
  const fragment = new URLSearchParams(location.hash.replace(/^#/, ""));
  const hasTransferId = fragment.has("clip-transfer");
  const transferId = fragment.get("clip-transfer");
  if (hasTransferId) {
    const url = new URL(location.href); url.hash = "";
    history.replaceState(history.state, "", `${url.pathname}${url.search}`);
    if (!webClipTransferLifecycle?.isTransferId(transferId)) {
      pendingWebClipTransferId = "";
      return { present: true, clip: null, error: "転送IDの形式が不正です。", errorCode: "transfer_id_invalid", transferId: "" };
    }
    pendingWebClipTransferId = transferId;
    try { sessionStorage.setItem(webClipTransferLifecycle.TRANSFER_SESSION_STORAGE_KEY, transferId); } catch (_) {}
    return { present: true, clip: null, error: "", transferId };
  }
  if (pendingWebClipTransferId) return { present: true, clip: null, error: "", transferId: pendingWebClipTransferId };
  if (!result.present) return { present: false, clip: null, error: "" };
  const url = new URL(location.href);
  url.hash = "";
  history.replaceState(history.state, "", `${url.pathname}${url.search}`);
  return result.clip
    ? { present: true, clip: result.clip, error: "" }
    : { present: true, clip: null, error: "クリップデータを読み取れませんでした。元のページからもう一度実行してください。" };
}

function consumeWebClipLaunchMarker() {
  if (!new URLSearchParams(location.search).has("web-clip")) return false;
  history.replaceState(history.state, "", webClipUrlWithoutLaunchMarker(location.href));
  return true;
}

function webClipperCompatibilityWarning(clip, transferProtocol = "") {
  if (!clip) return "";
  const minimum = window.MemoNexusWebClipperConfig?.minimumCompatibleVersion || "0.3.0";
  const current = String(clip.extensionVersion || "").trim();
  if (!isWebClipperVersionCompatible(current, minimum)) {
    return `古いWeb Clipperが動作しています。拡張機能を更新してください。現在: ${current || "不明"}／必要: ${minimum}以上`;
  }
  if (transferProtocol === "legacy") {
    const recommended = window.MemoNexusWebClipperConfig?.transferProtocol?.currentExtensionVersion || "0.3.8";
    return `旧転送方式で受信しました。保存できますが、Web Clipper ${recommended}以上への更新を推奨します。`;
  }
  return "";
}

function openWebClipDialog(clip = null, receiveError = "", { preserveTransferState = false, transferProtocol = "" } = {}) {
  if (!webClipDialog || !webClipReceiverReady) return;
  cancelWebClipImageRetry();
  if (!preserveTransferState) {
    pendingWebClipTransferId = "";
    pendingWebClipTransferState = "idle";
    pendingWebClipTransferErrorCode = "";
    pendingWebClipTransferDiagnostics = {};
  }
  webClipDialogSessionId += 1;
  const normalized = normalizeWebClip(clip || { capturedAt: new Date().toISOString() });
  webClipTitle.value = normalized.title;
  webClipUrl.value = normalized.url;
  webClipHost.value = normalized.host || (normalized.url ? new URL(normalized.url).hostname : "");
  webClipSelection.value = normalized.selection;
  webClipMode.value = normalized.clipMode;
  webClipMode.disabled = Boolean(clip);
  if (webClipModeLockedNote) webClipModeLockedNote.hidden = !clip;
  pendingWebClipImages = normalized.images;
  pendingWebClipOmittedImageCount = normalized.omittedImageCount;
  pendingWebClipDiagnostics = {
    extensionVersion: normalized.extensionVersion,
    manifestVersion: normalized.manifestVersion,
    browserFamily: normalized.browserFamily,
    targetEnvironment: normalized.targetEnvironment,
    distributionChannel: normalized.distributionChannel,
    metadata: normalized.metadata,
    clipResult: normalized.clipResult
  };
  pendingWebClipDiagnostics.clipResult = rebuildClipResultForImages(pendingWebClipDiagnostics.clipResult, pendingWebClipImages);
  pendingWebClipMatches = clip ? findMatchingWebClipNotes(normalized.url) : [];
  webClipUserMemo.value = normalized.userMemo;
  webClipUserMemoRow.hidden = normalized.clipMode !== "memo";
  webClipCapturedAt.value = normalized.capturedAt;
  webClipError.textContent = "";
  pendingWebClipReceiveError = receiveError;
  pendingWebClipCompatibilityWarning = webClipperCompatibilityWarning(clip ? normalized : null, transferProtocol);
  pendingWebClipFromExtension = Boolean(clip);
  renderPendingWebClipOutcome();
  if (clip && normalized.clipResult.diagnostic.code) {
    console.info("Memo-Nexus Web Clipper diagnostic", normalized.clipResult.diagnostic);
  }
  fillWebClipCollection(selectedCollectionId);
  renderWebClipExistingNoteChoice();
  renderWebClipImages();
  if (!webClipDialog.open) webClipDialog.showModal();
  webClipTitle.focus();
}

function selectedWebClipUpdateTarget() {
  const mode = document.querySelector('input[name="webClipSaveMode"]:checked')?.value;
  if (mode !== "update" || !pendingWebClipMatches.length) return null;
  const id = pendingWebClipMatches.length === 1 ? pendingWebClipMatches[0].id : webClipExistingNoteSelect?.value;
  return pendingWebClipMatches.find((note) => note.id === id) || null;
}

function retryFailedWebClipImages() {
  if (webClipImageRetryInProgress || webClipSaveInProgress) return;
  const failed = pendingWebClipImages.filter((image) => image.status !== "ready" && image.url);
  if (!failed.length) return;
  const requestId = crypto.randomUUID();
  const sessionId = webClipDialogSessionId;
  const retryState = { requestId, sessionId, timer: null, receive: null };
  activeWebClipImageRetry = retryState;
  webClipImageRetryInProgress = true;
  pendingWebClipImages = pendingWebClipImages.map((image) => failed.some((item) => item.token === image.token)
    ? { ...image, status: "pending", error: "", errorCode: "", saveError: "", selected: false }
    : image);
  renderWebClipImages();
  webClipError.textContent = "失敗した画像だけを拡張機能で再取得しています。";
  function finish(error, images = []) {
    if (activeWebClipImageRetry !== retryState || retryState.sessionId !== webClipDialogSessionId || !webClipDialog.open) return;
    clearTimeout(retryState.timer);
    window.removeEventListener("message", receive);
    activeWebClipImageRetry = null;
    webClipImageRetryInProgress = false;
    if (error) {
      pendingWebClipImages = pendingWebClipImages.map((image) => image.status === "pending" ? { ...image, status: "failed", error: error.message, errorCode: "RETRY_FAILED" } : image);
      webClipError.textContent = `${error.message}。画像なしで保存することもできます。`;
    } else {
      const results = new Map((Array.isArray(images) ? images : []).map((image) => [image.token, image]));
      pendingWebClipImages = pendingWebClipImages.map((image) => image.status !== "pending" ? image
        : results.get(image.token) || { ...image, status: "failed", error: "画像取得結果を受信できませんでした", errorCode: "RESPONSE_MISSING" });
      webClipError.textContent = "画像の再試行が完了しました。";
    }
    rebuildPendingWebClipResult();
    renderWebClipImages();
  }
  function receive(event) {
    if (event.source !== window || event.origin !== location.origin || event.data?.type !== "memo-nexus-web-clip-retry-images-result" || event.data.requestId !== requestId) return;
    finish(event.data.ok ? null : new Error(event.data.error || "画像を再取得できませんでした"), event.data.images);
  }
  retryState.receive = receive;
  retryState.timer = setTimeout(() => finish(new Error("再試行がタイムアウトしました")), 20000);
  window.addEventListener("message", receive);
  window.postMessage({ type: "memo-nexus-web-clip-retry-images", requestId, candidates: failed }, location.origin);
}

async function saveWebClip({ textOnly = false } = {}) {
  if (webClipSaveInProgress || webClipImageRetryInProgress || webClipTransferBlocksSave()) return;
  const rawUrl = webClipUrl.value.trim();
  const urlValidation = validateWebClipUrl(rawUrl);
  const safeUrl = urlValidation.url;
  if (!urlValidation.ok) {
    webClipReceivedStatus.dataset.outcome = "failure";
    webClipError.textContent = urlValidation.code === "unsupported_scheme"
      ? "このURL形式には対応していません。http:// または https:// のURLを入力してください。"
      : "URLが無効です。入力内容を確認してください。";
    webClipUrl.focus();
    return;
  }
  pendingWebClipImages = pendingWebClipImages.map((image) => ({ ...image, saveError: "" }));
  const clip = normalizeWebClip({
    title: webClipTitle.value,
    url: safeUrl,
    host: webClipHost.value,
    selection: webClipSelection.value,
    clipMode: webClipMode.value,
    userMemo: webClipUserMemo.value,
    capturedAt: webClipCapturedAt.value,
    ...pendingWebClipDiagnostics,
    images: textOnly ? pendingWebClipImages.map((image) => ({ ...image, selected: false })) : pendingWebClipImages,
    omittedImageCount: pendingWebClipOmittedImageCount
  });
  const title = clip.title || clip.host || "Webクリップ";
  const source = {
    type: "web-clip", clipMode: clip.clipMode, userMemo: clip.userMemo || null, title: clip.title,
    url: clip.url || null, host: clip.host || null, capturedAt: clip.capturedAt,
    extensionVersion: clip.extensionVersion || null, manifestVersion: clip.manifestVersion || null,
    browserFamily: clip.browserFamily || null, targetEnvironment: clip.targetEnvironment || null,
    distributionChannel: clip.distributionChannel || null,
    metadata: clip.metadata,
    clipResult: clip.clipResult
  };
  webClipError.textContent = "";
  webClipSaveInProgress = true;
  syncWebClipActionButtons();
  try {
    const updateTarget = selectedWebClipUpdateTarget();
    const note = clip.images.length || updateTarget
      ? await createWebClipNoteWithImages(title, clip, source, webClipCollection.value, updateTarget)
      : await createNote(title, buildWebClipMarkdown(clip), { collectionId: webClipCollection.value, createdAt: clip.capturedAt, source });
    notes = await getAllNotes();
    webClipDialog.close();
    renderAll();
    openNote(note.id);
    setSaveStatusNotice(clip.clipResult.status === "partial"
      ? `Webクリップを部分保存しました。${clip.clipResult.notice}`
      : "Webクリップを保存しました");
  } catch (error) {
    if (Array.isArray(error.imageFailures)) {
      const failures = new Map(error.imageFailures.map((failure) => [failure.token, failure.reason]));
      pendingWebClipImages = pendingWebClipImages.map((image) => failures.has(image.token) ? { ...image, saveError: failures.get(image.token) } : image);
      renderWebClipImages();
    }
    console.error("Web clip save failed", {
      stage: "memo_save",
      code: "save_failed",
      imageFailureCount: Array.isArray(error.imageFailures) ? error.imageFailures.length : 0,
      clipResult: clip.clipResult.diagnostic
    });
    webClipReceivedStatus.dataset.outcome = "failure";
    webClipError.textContent = Array.isArray(error.imageFailures)
      ? "選択した画像を保存できませんでした。画像を確認して再試行するか、「画像なしで保存」を選んでください。入力内容は保持されています。"
      : "メモを保存できませんでした。入力内容は保持されています。再試行してください。";
  } finally {
    webClipSaveInProgress = false;
    syncWebClipActionButtons();
  }
}

async function saveWebClipFromDialog(event) {
  event.preventDefault();
  await saveWebClip();
}

function receiveWebClipMessage(event) {
  if (event.source === window && event.origin === location.origin) {
    const message = event.data;
    const transferId = String(message?.transferId || "");
    if (message?.type === WEB_CLIP_TRANSFER_TYPES.CONTENT_READY) {
      if (webClipReceiverReady && transferId === pendingWebClipTransferId) postWebClipReceiverReady();
      return;
    }
    if (message?.type === WEB_CLIP_TRANSFER_TYPES.PAYLOAD) {
      if (!webClipReceiverReady || !pendingWebClipTransferId || transferId !== pendingWebClipTransferId) return;
      if (completedWebClipTransferIds.has(transferId)) {
        window.postMessage({ type: WEB_CLIP_TRANSFER_TYPES.ACK, transferId }, location.origin);
        return;
      }
      clearWebClipTransferResponseTimer();
      setPendingWebClipTransferState("validating", "", message.diagnostics);
      const validation = webClipTransferLifecycle?.resolveTransferPayload(message);
      if (!validation?.ok) {
        const code = validation?.code || "extension_update_required";
        const diagnostics = { ...message.diagnostics, code, transferProtocol: validation?.protocol || "unknown" };
        setPendingWebClipTransferState("error", code, diagnostics);
        console.info("Memo-Nexus Web Clip transfer rejected", safeWebClipTransferDiagnostics(diagnostics));
        return;
      }
      const clip = validation.clip;
      const transferProtocol = validation.protocol;
      completedWebClipTransferIds.add(transferId);
      recordWebClipperReceipt(null, clip);
      openWebClipDialog(clip, "", { preserveTransferState: true, transferProtocol });
      if (transferProtocol === "legacy") {
        window.postMessage({ type: WEB_CLIP_TRANSFER_TYPES.ACK, transferId }, location.origin);
        clearPendingWebClipTransferSession(transferId);
        setPendingWebClipTransferState("success", "", {
          ...message.diagnostics,
          extensionVersion: clip.extensionVersion || "",
          transferProtocol: "legacy",
          ackReceived: true
        });
        return;
      }
      setPendingWebClipTransferState("ack_waiting", "", {
        ...message.diagnostics,
        extensionVersion: clip.extensionVersion || "",
        transferProtocol: "current"
      });
      window.postMessage({ type: WEB_CLIP_TRANSFER_TYPES.ACK, transferId }, location.origin);
      scheduleWebClipTransferAckTimeout();
      return;
    }
    if (message?.type === WEB_CLIP_TRANSFER_TYPES.ACK_CONFIRMED) {
      if (transferId !== pendingWebClipTransferId || !completedWebClipTransferIds.has(transferId)) return;
      setPendingWebClipTransferState("success", "", message.diagnostics);
      return;
    }
    if (message?.type === WEB_CLIP_TRANSFER_TYPES.ERROR) {
      if (!pendingWebClipTransferId || transferId !== pendingWebClipTransferId) return;
      const knownCodes = new Set([
        "record_missing", "transfer_expired", "record_invalid", "created_at_missing", "created_at_invalid", "created_at_future",
        "clip_invalid", "title_invalid", "url_invalid", "host_invalid", "selection_invalid", "captured_at_invalid",
        "extension_update_required", "storage_unavailable", "storage_remove_failed", "ack_timeout"
      ]);
      const code = knownCodes.has(message.code) ? message.code : "unknown_transfer_error";
      setPendingWebClipTransferState("error", code, message.diagnostics);
      console.info("Memo-Nexus Web Clip transfer error", safeWebClipTransferDiagnostics({ ...message.diagnostics, code }));
      return;
    }
  }
  if (event.data?.type !== "memo-nexus-web-clip") return;
  if (!isWebClipperOrigin(event.origin)) return;
  if (!webClipReceiverReady || !allowedWebClipperOrigins().includes(event.origin)) return;
  recordWebClipperReceipt(event.origin, event.data.clip);
  openWebClipDialog(event.data.clip);
}

function temporaryMemoTitle() {
  return `memo${activeNotes().length + 1}`;
}

function resolveNewNoteCollection(requestedId) {
  const candidate = requestedId || selectedCollectionId;
  if (!candidate || candidate === "trash" || candidate === UNCLASSIFIED_COLLECTION_ID) {
    return UNCLASSIFIED_COLLECTION_ID;
  }
  return collectionExists(candidate) ? candidate : UNCLASSIFIED_COLLECTION_ID;
}

// 同名タイトルがあるとリンク先が曖昧になるので、末尾に番号を付けて重複を避けます。
function uniqueTitle(base) {
  const clean = base || "無題メモ";
  const titles = new Set(activeNotes().map((note) => note.title));
  if (!titles.has(clean)) return clean;

  let index = 2;
  while (titles.has(`${clean} ${index}`)) index += 1;
  return `${clean} ${index}`;
}

// 画面全体の再描画をまとめて呼ぶ入口です。
function renderAll() {
  renderCollectionExplorer();
  renderTagPanel();
  renderMemoListPanel();
  renderNoteMeta();
  renderNoteTags();
  renderTextStats();
  renderRelated();
  renderDiscovery();
  renderLinkStats();
  updateUndoButton();
  window.MemoNexusCodexChat?.onMemoChanged(currentNote());
}

// 通常保存成功では、保存で初めて変化する表示だけを更新します。
function renderCurrentNoteSaveSuccessUi({ titleChanged = false } = {}) {
  renderNoteMeta();
  if (titleChanged) updateCollectionMemoTitle(currentId);
  renderDiscovery();
  renderLinkStats();
  updateUndoButton();
  window.MemoNexusCodexChat?.onMemoChanged(currentNote());
}

function applyTagColorValue(element, color) {
  if (!element) return;
  element.style.setProperty("--tag-color", color);
}

function applyTagColor(element, tagId) {
  applyTagColorValue(element, tagColorForId(registeredTags, tagId));
}

function setTagPaletteSelection(container, color) {
  if (!container) return;
  Array.from(container.querySelectorAll(".tag-color-swatch")).forEach((button) => {
    const selected = button.dataset.color === color;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-checked", String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
}

function renderTagColorPalette(container, selectedColor, onSelect, labelPrefix) {
  if (!container) return;
  container.innerHTML = "";
  TAG_COLOR_PALETTE.forEach((color, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tag-color-swatch";
    button.dataset.color = color;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-label", `${labelPrefix} ${index + 1}`);
    applyTagColorValue(button, color);
    button.addEventListener("click", () => {
      setTagPaletteSelection(container, color);
      onSelect(color);
    });
    button.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const buttons = Array.from(container.querySelectorAll(".tag-color-swatch"));
      const direction = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1;
      const next = buttons[(buttons.indexOf(button) + direction + buttons.length) % buttons.length];
      setTagPaletteSelection(container, next.dataset.color);
      onSelect(next.dataset.color);
      next.focus();
    });
    container.appendChild(button);
  });
  setTagPaletteSelection(container, selectedColor);
}

function createTagColorDot(tagId) {
  const dot = document.createElement("span");
  dot.className = "tag-color-dot";
  dot.setAttribute("aria-hidden", "true");
  applyTagColor(dot, tagId);
  return dot;
}

function createTagChip(tagId, { location = "メモ" } = {}) {
  const tagName = tagNameForId(registeredTags, tagId);
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "tag-chip";
  chip.dataset.tagId = tagId;
  chip.textContent = tagName;
  chip.setAttribute("aria-label", `${location}のタグ「${tagName}」でメモ一覧を絞り込む`);
  chip.setAttribute("aria-pressed", String(selectedTagFilter === tagId));
  applyTagColor(chip, tagId);
  chip.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    applyTagFilter(tagId, { revealMemoList: true });
  });
  return chip;
}

function createMemoListTags(note) {
  const { visibleTagIds, hiddenCount } = summarizeTagIds(note.tags, 3);
  if (!visibleTagIds.length) return null;
  const group = document.createElement("div");
  group.className = "memo-item-tags";
  group.setAttribute("aria-label", `${note.title}のタグ`);
  visibleTagIds.forEach((tagId) => group.appendChild(createTagChip(tagId, { location: `メモ「${note.title}」` })));
  if (hiddenCount > 0) {
    const overflow = document.createElement("span");
    overflow.className = "memo-tag-overflow";
    overflow.textContent = `+${hiddenCount}`;
    overflow.setAttribute("aria-label", `ほか${hiddenCount}件のタグ`);
    group.appendChild(overflow);
  }
  return group;
}

// 左側のメモ一覧を描画します。検索欄に入力があればタイトル・本文から絞り込みます。
function renderList() {
  const query = searchInput.value.trim().toLowerCase();
  const listView = buildMemoListView(notes, selectedCollectionId, selectedTagFilter);
  renderMemoListHeading(listView.heading);
  const filtered = listView.notes.filter((note) => {
    const haystack = `${note.title}\n${note.body}`.toLowerCase();
    return !query || haystack.includes(query);
  }).sort((a, b) => compareDateTimes(resolveDisplayedCreatedAt(a), resolveDisplayedCreatedAt(b), "desc") || String(a.id).localeCompare(String(b.id)));

  memoList.innerHTML = "";
  const relations = currentTermRelationIndex();

  filtered.forEach((note) => {
    const relation = relations.byNoteId.get(note.id) || { terms: [] };
    const visibleTerms = relation.terms.slice(0, 4);
    const hiddenTermCount = relation.terms.length - visibleTerms.length;
    const item = document.createElement("div");
    item.className = `memo-item${note.id === currentId ? " active" : ""}${relation.terms.length ? " has-term-relations" : ""}`;
    item.title = `作成 ${formatNoteDateTime(resolveDisplayedCreatedAt(note))}\n更新 ${formatNoteDateTime(note.bodyUpdatedAt || note.updatedAt)}`;
    item.innerHTML = `
      <div class="memo-title">${note.isFlagged ? '<span class="note-flag-indicator" title="フラグ付き" aria-label="フラグ付き">⚑</span>' : ""}${escapeHtml(note.title)}</div>
      <div class="memo-snippet">${escapeHtml(snippet(note.body))}</div>
      ${relation.terms.length ? `<div class="term-card-footer"><span class="term-accent-list" aria-hidden="true">${visibleTerms.map((entry) => `<i style="--term-color:${entry.color}"></i>`).join("")}${hiddenTermCount ? `<b>+${hiddenTermCount}</b>` : ""}</span><span class="term-chip-list">${visibleTerms.map((entry) => `<button type="button" class="term-chip" data-title="${escapeAttr(entry.term)}" data-term-source="${entry.source}" style="--term-color:${entry.color}">${escapeHtml(entry.term)}</button>`).join("")}</span></div>` : ""}
    `;
    const memoTags = createMemoListTags(note);
    if (memoTags) item.querySelector(".memo-title")?.after(memoTags);
    item.addEventListener("click", () => {
      openNote(note.id);
      if (layoutMode !== "wide") {
        setContextPanelOpen(false, { restoreFocus: false, explicit: false });
      }
    });
    item.querySelectorAll(".term-chip").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        openOrCreateLinkedNote(button.dataset.title);
      });
    });
    memoList.appendChild(item);
  });
}

function currentTermRelationIndex() {
  return termRelationCache.get(activeNotes());
}

function currentMemoLinkRelationIndex() {
  return memoLinkRelationCache.get(activeNotes());
}

function invalidateTermRelationIndex() {
  termRelationCache.invalidate();
  memoLinkRelationCache.invalidate();
}

function renderMemoListHeading(heading) {
  if (!memoListHeading) return;
  memoListHeading.textContent = heading;
  memoSidebar.setAttribute("aria-label", heading);
}

function tagTx(mode = "readonly") {
  if (!db || dbConnectionClosedForUpgrade) throw new Error("保存接続が閉じられています。ページを再読み込みしてください。");
  return db.transaction(TAG_STORE_NAME, mode).objectStore(TAG_STORE_NAME);
}

function getRawTagDefinitions() {
  return new Promise((resolve, reject) => {
    const request = tagTx().getAll();
    request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
    request.onerror = () => reject(request.error);
  });
}

async function getAllTagDefinitions() {
  return normalizeTagDefinitions(await getRawTagDefinitions());
}

function putTagDefinitions(items) {
  const definitions = normalizeTagDefinitions(items);
  if (!definitions.length) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(TAG_STORE_NAME, "readwrite");
    const store = transaction.objectStore(TAG_STORE_NAME);
    definitions.forEach((definition) => store.put(definition));
    transaction.oncomplete = () => {
      markLocalWorkspacePending();
      resolve(definitions);
    };
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function synchronizeRegisteredTagsForNotes({ render = false, signal } = {}) {
  const rawStored = await getRawTagDefinitions();
  signal?.throwIfAborted();
  const stored = normalizeTagDefinitions(rawStored);
  const merged = mergeTagDefinitionsFromNotes(stored, notes);
  const existingIds = new Set(stored.map((definition) => definition.id));
  const rawById = new Map(rawStored.map((definition) => [normalizeTagId(definition?.id ?? definition?.name), definition]));
  const additions = merged.filter((definition) => !existingIds.has(definition.id));
  const colorUpdates = merged.filter((definition) => rawById.get(definition.id)?.color !== definition.color);
  if (colorUpdates.length) await putTagDefinitions(colorUpdates);
  signal?.throwIfAborted();
  registeredTags = merged;
  if (render) {
    renderTagPanel();
    renderNoteTagOptions();
  }
  return additions;
}

async function ensureRegisteredTagsForNotes(options) {
  return synchronizeRegisteredTagsForNotes(options);
}

function renderNoteTags(note = currentNote()) {
  if (!noteTagEditor || !noteTagList) return;
  noteTagEditor.hidden = !note;
  noteTagList.innerHTML = "";
  if (!note) return;

  normalizeTagIds(note.tags).forEach((tagId) => {
    const tagName = tagNameForId(registeredTags, tagId);
    const entry = document.createElement("span");
    entry.className = "note-tag-entry";
    const chip = createTagChip(tagId, { location: "本文タイトル下" });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "note-tag-remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `タグ「${tagName}」をこのメモから外す`);
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      void updateCurrentNoteTags(removeMemoTag(note.tags, tagId), note.id).catch((error) => {
        console.error("Tag save failed", error);
        setSaveStatus("error");
      });
    });
    entry.append(chip, remove);
    noteTagList.appendChild(entry);
  });
}

async function updateCurrentNoteTags(value, targetNoteId = currentId) {
  const noteId = targetNoteId;
  if (!noteId || !noteForSave(noteId)) return false;
  await ensureRegisteredTagsForNotes();
  const note = noteForSave(noteId);
  if (!note) return false;
  const nextTags = restrictTagIds(value, registeredTags);
  const currentTags = normalizeTagIds(note.tags);
  if (nextTags.length === currentTags.length && nextTags.every((tag, index) => tag === currentTags[index])) return false;
  note.tags = nextTags;
  markLocalMemoDirty(note);
  if (currentId === noteId) {
    renderNoteTags(note);
    renderNoteTagOptions();
  }
  renderTagPanel();
  renderList();
  await enqueueNoteSave(noteId);
  return true;
}

function setNoteTagStatus(message = "") {
  if (noteTagStatus) noteTagStatus.textContent = message;
}

function hideNoteTagOptions() {
  if (noteTagOptions) noteTagOptions.hidden = true;
  noteTagInput?.setAttribute("aria-expanded", "false");
}

function renderNoteTagOptions() {
  const note = currentNote();
  if (!note || !noteTagInput || !noteTagOptions) return;
  const options = searchTagOptions(registeredTags, noteTagInput.value, note.tags);
  noteTagOptions.innerHTML = "";
  options.forEach((definition) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "note-tag-option";
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", "false");
    button.dataset.tagId = definition.id;
    const label = document.createElement("span");
    label.textContent = definition.name;
    button.append(createTagColorDot(definition.id), label);
    button.addEventListener("click", () => {
      void addRegisteredTagToCurrentNote(definition.id);
    });
    noteTagOptions.appendChild(button);
  });
  const shouldShow = document.activeElement === noteTagInput && options.length > 0;
  noteTagOptions.hidden = !shouldShow;
  noteTagInput.setAttribute("aria-expanded", String(shouldShow));
}

async function addRegisteredTagToCurrentNote(tagId) {
  const note = currentNote();
  const noteId = note?.id;
  const definition = findTagDefinition(registeredTags, tagId);
  if (!note || !definition) {
    setNoteTagStatus("タグタブから新しいタグを作成してください。");
    renderNoteTagOptions();
    return false;
  }
  const currentTags = normalizeTagIds(note.tags);
  const nextTags = assignRegisteredTag(currentTags, definition.id, registeredTags);
  if (nextTags.length === currentTags.length) {
    setNoteTagStatus(`タグ「${definition.name}」はすでに付いています。`);
    return false;
  }
  await updateCurrentNoteTags(nextTags, noteId);
  if (currentId === noteId) {
    noteTagInput.value = "";
    hideNoteTagOptions();
    setNoteTagStatus(`タグ「${definition.name}」を追加しました。`);
  }
  return true;
}

function submitCurrentNoteTagSelection() {
  const definition = findTagDefinition(registeredTags, noteTagInput?.value);
  if (!definition) {
    setNoteTagStatus("タグタブから新しいタグを作成してください。");
    renderNoteTagOptions();
    return;
  }
  void addRegisteredTagToCurrentNote(definition.id).catch((error) => {
    console.error("Tag save failed", error);
    setSaveStatus("error");
  });
}

function focusNoteTagInput() {
  if (!noteTagInput) return;
  noteTagInput.scrollIntoView({ block: "nearest" });
  noteTagInput.focus();
}

function renderTagPanel() {
  if (!tagList || !tagFilterStatus || !clearTagFilterBtn) return;
  const counts = countTagUsage(registeredTags, notes);
  tagList.innerHTML = "";
  clearTagFilterBtn.hidden = !selectedTagFilter;
  const selectedDefinition = findTagDefinition(registeredTags, selectedTagFilter);
  tagFilterStatus.textContent = selectedTagFilter
    ? `タグ「${selectedDefinition?.name || selectedTagFilter}」でメモ一覧を絞り込み中です。`
    : "タグを選ぶとメモ一覧を絞り込みます。";

  if (!registeredTags.length) {
    const empty = document.createElement("p");
    empty.className = "tag-list-empty";
    empty.textContent = "登録済みタグはありません。";
    tagList.appendChild(empty);
    return;
  }

  normalizeTagDefinitions(registeredTags).forEach((definition) => {
    const count = counts.get(definition.id) || 0;
    const row = document.createElement("div");
    row.className = "tag-list-row";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tag-list-item";
    button.setAttribute("aria-label", `タグ「${definition.name}」でメモ一覧を絞り込む`);
    button.setAttribute("aria-pressed", String(selectedTagFilter === definition.id));
    applyTagColor(button, definition.id);
    const label = document.createElement("span");
    label.className = "tag-list-label";
    const labelText = document.createElement("span");
    labelText.textContent = definition.name;
    label.append(createTagColorDot(definition.id), labelText);
    const countLabel = document.createElement("span");
    countLabel.className = "tag-list-count";
    countLabel.textContent = `${count}件`;
    button.append(label, countLabel);
    button.addEventListener("click", () => applyTagFilter(definition.id, { revealMemoList: true }));
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "tag-color-edit";
    editButton.dataset.editTagId = definition.id;
    editButton.textContent = "色";
    editButton.setAttribute("aria-label", `タグ「${definition.name}」の色を変更`);
    applyTagColor(editButton, definition.id);
    editButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openEditTagColorDialog(definition.id, editButton);
    });
    row.append(button, editButton);
    tagList.appendChild(row);
  });
}

function renderMemoTagFilter() {
  if (!memoTagFilterSelect || !clearMemoTagFilterBtn) return;
  const fragment = document.createDocumentFragment();
  const allOption = document.createElement("option");
  allOption.value = "";
  allOption.textContent = "すべて";
  fragment.appendChild(allOption);
  normalizeTagDefinitions(registeredTags).forEach((definition) => {
    const option = document.createElement("option");
    option.value = definition.id;
    option.textContent = definition.name;
    fragment.appendChild(option);
  });
  memoTagFilterSelect.replaceChildren(fragment);
  memoTagFilterSelect.value = selectedTagFilter || "";
  clearMemoTagFilterBtn.hidden = !selectedTagFilter;
}

function applyTagFilter(value, { revealMemoList = false } = {}) {
  selectedTagFilter = normalizeTagId(value);
  renderTagPanel();
  renderNoteTags();
  renderMemoListPanel();
  if (revealMemoList && !isPopoutWindow) {
    setContextPanelTab("memo-list", { focus: false });
    requestAnimationFrame(() => memoTagFilterSelect?.focus({ preventScroll: true }));
  }
}

function clearTagFilter() {
  applyTagFilter(null);
}

function openCreateTagDialog() {
  if (!createTagDialog || !createTagNameInput || !createTagStatus || !createTagColorPalette) return;
  createTagNameInput.value = "";
  createTagStatus.textContent = "";
  createTagColorManuallySelected = false;
  selectedCreateTagColor = tagColorFromId("");
  renderTagColorPalette(createTagColorPalette, selectedCreateTagColor, (color) => {
    selectedCreateTagColor = color;
    createTagColorManuallySelected = true;
  }, "新しいタグの色");
  createTagDialog.showModal();
  requestAnimationFrame(() => createTagNameInput.focus());
}

function closeCreateTagDialog() {
  if (createTagDialog?.open) createTagDialog.close();
}

async function registerNewTag() {
  const result = createTagDefinition(createTagNameInput?.value, registeredTags, undefined, selectedCreateTagColor);
  if (result.status === "invalid") {
    createTagStatus.textContent = "タグ名を入力してください。";
    return;
  }
  if (result.status === "exists") {
    createTagStatus.textContent = `タグ「${result.definition.name}」はすでに登録されています。`;
    return;
  }
  await putTagDefinitions([result.definition]);
  registeredTags = normalizeTagDefinitions([...registeredTags, result.definition]);
  renderTagPanel();
  renderNoteTagOptions();
  if (tagPanelStatus) tagPanelStatus.textContent = `タグ「${result.definition.name}」を登録しました。`;
  closeCreateTagDialog();
}

function openEditTagColorDialog(tagId, returnFocus = null) {
  const definition = findTagDefinition(registeredTags, tagId);
  if (!definition || !editTagColorDialog || !editTagColorPalette || !editTagColorStatus) return;
  editingTagColorId = definition.id;
  selectedEditTagColor = definition.color;
  editTagColorReturnFocus = returnFocus;
  if (editTagColorDescription) editTagColorDescription.textContent = `タグ「${definition.name}」の色を選択してください。`;
  editTagColorStatus.textContent = "";
  renderTagColorPalette(editTagColorPalette, selectedEditTagColor, (color) => {
    selectedEditTagColor = color;
  }, `タグ「${definition.name}」の色`);
  editTagColorDialog.showModal();
  requestAnimationFrame(() => editTagColorPalette.querySelector('[aria-checked="true"]')?.focus());
}

function closeEditTagColorDialog() {
  if (editTagColorDialog?.open) editTagColorDialog.close();
}

async function saveEditedTagColor() {
  const current = findTagDefinition(registeredTags, editingTagColorId);
  const result = updateTagDefinitionColor(current, selectedEditTagColor);
  if (result.status === "invalid") {
    if (editTagColorStatus) editTagColorStatus.textContent = "タグが見つかりません。";
    return;
  }
  if (result.status === "unchanged") {
    closeEditTagColorDialog();
    return;
  }
  await putTagDefinitions([result.definition]);
  registeredTags = normalizeTagDefinitions(registeredTags.map((definition) => (
    definition.id === result.definition.id ? result.definition : definition
  )));
  renderTagPanel();
  renderNoteTags();
  renderNoteTagOptions();
  renderMemoListPanel();
  if (tagPanelStatus) tagPanelStatus.textContent = `タグ「${result.definition.name}」の色を変更しました。`;
  closeEditTagColorDialog();
}

// メモ一覧カードに出す短い本文プレビューを作ります。
function snippet(body) {
  const blockText = tableBlockPlainText(parseSourceDocument(body).body);
  const text = stripLinkMarkupForText(typeof chartBlockPlainText === "function" ? chartBlockPlainText(blockText) : blockText).replace(/#/g, "").trim();
  return text || "空のカード";
}

// 指定したidのメモをエディタに読み込みます。
function openNote(id) {
  if (typeof featurePalette !== "undefined") featurePalette?.close();
  if (noteSaveFoundation.isTerminal(id)) return;
  const previousId = currentId;
  if (noteConflictStates.get(previousId)?.compositionConflict && !noteConflictStates.get(previousId).preserved) {
    setSaveStatusNotice("競合原稿の保全が完了していないため切替を停止しました。タブを閉じず、原稿を書き出してください。");
    return;
  }
  if (isNoteEditorComposing(previousId)) {
    if (previousId !== id) setSaveStatusNotice("入力変換を確定してからメモを切り替えてください。");
    return;
  }
  if (previousId && previousId !== id && noteSaveFoundation.isTerminal(previousId)) {
    const previous = currentNote();
    if (previous && (noteSaveFoundation.isDirty(previousId)
      || previous.body !== editor.value || previous.title !== titleInput.value)) {
      forceFlushDraftMirror(previousId);
      setSaveStatusNotice("完全削除と編集中の原稿を確認しています。原稿の状態が確定してからメモを切り替えてください。");
      return;
    }
  }
  if (typeof setMobileWritingMode === "function"
      && typeof mobileWritingModeNoteId !== "undefined"
      && mobileWritingModeNoteId
      && mobileWritingModeNoteId !== id) setMobileWritingMode(false);
  if (previousId && previousId !== id) {
    const hasPendingDraftMirror = globalThis.MemoNexusDraftMirrorScheduler?.pendingNoteId() === previousId;
    const draftChanged = applyCurrentEditorDraft(currentNote());
    if (hasPendingDraftMirror) flushDraftMirror(previousId);
    else if (draftChanged) forceFlushDraftMirror(previousId);
    flushScheduledNoteSave(previousId).catch((error) => console.error("Memo switch save failed", error));
  }

  const draft = noteLiveDrafts.get(id);
  const note = draft || notes.find((item) => item.id === id);
  if (!note) return;
  // openNoteは新しいメモの全派生UIを同期描画するため、旧メモ自身の予約だけを破棄します。
  if (previousId) {
    globalThis.MemoNexusTypingDerivedUiScheduler?.cancelNote(previousId);
    if (typingPerformanceEnabled) typingPerformance.discardNote(previousId);
  }
  if (draft) {
    const index = notes.findIndex((item) => item.id === id);
    if (index === -1) notes.unshift(draft); else notes[index] = draft;
  }
  const saveState = registerNoteSaveState(note, { adoptStoredBase: true });

  // 関連ドロワーは広い画面では本文と並べて使えるため維持します。
  // 狭幅では本文を見やすくするため、メモ選択後だけ一時的に閉じます。
  if (layoutMode !== "wide") {
    setRelatedDrawerOpen(false, { restoreFocus: false });
  }
  completedComposition = null;
  currentId = note.id;
  // メモ切替では旧メモの予約を破棄したあと、同期描画が共有する派生索引を無効化します。
  invalidateTermRelationIndex();
  syncLegacyDirtyState(note.id);
  pendingMemoSync = null;
  renderMemoSyncNotice();
  tableAxisSelections.clear();
  pendingTableAxisDeletion = null;
  titleInput.value = note.title;
  editor.value = note.body;
  renderNoteFlagButton(note);
  renderNoteTags(note);
  if (noteTagInput) noteTagInput.value = "";
  setNoteTagStatus("");
  hideNoteTagOptions();
  lastUndoSnapshotAt = 0;
  handleNoteSaveStateChange(note.id, saveState);
  if (normalizeEditorFigureIds()) scheduleSave({ render: false });
  renderNoteMeta();
  renderTextStats();
  renderList();
  renderCollectionExplorer();
  renderTableBlockEditors();
  globalThis.renderChartBlockEditors?.();
  globalThis.renderGeometryBlockEditors?.();
  applyEffectiveFontSettings();
  renderPreview();
  attachmentRenderPromise = renderAttachmentsForCurrentNote();
  renderRelated();
  renderDiscovery();
  updateUndoButton();
  renderAiUi();
  globalThis.MemoNexusTypingDerivedUiScheduler?.markRendered(note.id, note.revision);
  window.MemoNexusCodexChat?.onMemoChanged(note);
  if (isPopoutWindow) document.title = `${note.title} — Memo Nexus`;
  if (typeof suppressMobileWritingModeFocus !== "undefined") {
    suppressMobileWritingModeFocus = previousId !== note.id;
    editor.focus();
    queueMicrotask(() => { suppressMobileWritingModeFocus = false; });
  } else {
    editor.focus();
  }
}

// ポップアウトは本体のペイン・AI・モーダルを初期化せず、同じメモの編集だけを起動します。
async function initPopout() {
  restoreGlobalFontSettings();
  db = await startupStage("openDb", () => openDb(), startupResilience.LIMITS.openDb);
  notes = await startupStage("getAllNotes", () => getAllNotes());
  captureStartupRecoverySnapshot();
  collections = await startupStage("getAllCollections", () => getAllCollections());
  captureStartupRecoverySnapshot();
  notes.forEach((note) => registerNoteSaveState(note));
  registeredTags = await startupStage("getAllTagDefinitions", () => getAllTagDefinitions());
  await startupStage("synchronizeRegisteredTags", (signal) => ensureRegisteredTagsForNotes({ signal }), startupResilience.LIMITS.tags);
  startLocalFolderInitialization();
  const note = notes.find((item) => item.id === popoutMemoId && !item.deletedAt);
  if (!note) {
    currentId = popoutMemoId;
    showPopoutUnavailable();
    await restoreCurrentDraftMirror(undefined, popoutMemoId);
    if (await renderNoteConflictUi()) editorCard.hidden = false;
    return;
  }

  currentId = note.id;
  const saveState = registerNoteSaveState(note, { adoptStoredBase: true });
  titleInput.value = note.title;
  editor.value = note.body;
  renderNoteFlagButton(note);
  renderNoteTags(note);
  setNoteTagStatus("");
  hideNoteTagOptions();
  handleNoteSaveStateChange(note.id, saveState);
  if (normalizeEditorFigureIds()) scheduleSave({ render: false });
  renderNoteMeta();
  renderTextStats();
  renderTableBlockEditors();
  globalThis.renderChartBlockEditors?.();
  globalThis.renderGeometryBlockEditors?.();
  applyEffectiveFontSettings();
  document.title = `${note.title} — Memo Nexus`;
  refreshNoteConflictUi();
  requestAnimationFrame(() => editor.focus());
}

// 今開いているメモ本体をnotes配列から取り出します。
function currentNote() {
  return noteLiveDrafts.get(currentId) || notes.find((note) => note.id === currentId);
}

function noteForSave(noteId) {
  return noteLiveDrafts.get(noteId) || notes.find((note) => note.id === noteId);
}

function applyCodexThreadToMemory(noteId, codexChat) {
  const targets = new Set([
    notes.find((note) => note.id === noteId),
    noteLiveDrafts.get(noteId)
  ].filter(Boolean));
  targets.forEach((target) => {
    if (codexChat) target.codexChat = cloneNoteSnapshot(codexChat);
    else delete target.codexChat;
  });
  return noteForSave(noteId);
}

async function enqueueCodexThreadSave(noteId, updater) {
  const existing = noteForSave(noteId);
  if (!existing || existing.deletedAt) return null;
  if (typeof updater !== "function") throw new Error("Codex thread updater is required");
  const previousThreadId = existing.codexChat?.threadId || "";
  const updated = updater(existing);
  const codexChat = updated?.codexChat || null;
  const threadId = codexChat?.threadId || previousThreadId;
  if (!threadId) return applyCodexThreadToMemory(noteId, codexChat);
  const result = await codexThreadSaveCoordinator.enqueue({ noteId, threadId, codexChat });
  return applyCodexThreadSaveResult(result);
}

function applyCodexThreadSaveResult(result) {
  if (!result?.request || !codexThreadSaveCoordinator.wasPersisted(result.request)) {
    return result?.request?.snapshot?.noteId ? noteForSave(result.request.snapshot.noteId) : null;
  }
  const { noteId, codexChat } = result.request.snapshot;
  return applyCodexThreadToMemory(noteId, codexChat);
}

async function retryCodexThreadSave(threadId) {
  const result = await codexThreadSaveCoordinator.retry(threadId);
  return result ? applyCodexThreadSaveResult(result) : null;
}

function registerNoteSaveState(note, { adoptStoredBase = false } = {}) {
  if (!note) return null;
  const stored = noteStoredSnapshots.get(note);
  const state = noteSaveFoundation.getState(note.id);
  if (stored && (!noteSaveBases.has(note.id) || adoptStoredBase)
    && !state?.dirty && state?.activeRevision == null && state?.pendingRevision == null && !noteConflictStates.has(note.id)) {
    noteSaveBases.set(note.id, cloneNoteSnapshot(stored));
  }
  note.revision = normalizeNoteRevision(note.revision);
  const registered = noteSaveFoundation.registerNote(note.id, note.revision);
  if (stored && registered && !registered.dirty && registered.status !== "error"
    && registered.activeRevision == null && registered.pendingRevision == null
    && !noteConflictStates.has(note.id) && Number.isSafeInteger(stored.revision)
    && stored.revision === note.revision && stored.id === note.id
    && stored.title === note.title && stored.body === note.body) {
    confirmedSaveRevisions.set(note.id, note.revision);
  } else if (stored || registered?.dirty || registered?.status === "error") {
    confirmedSaveRevisions.delete(note.id);
  }
  return registered;
}

function rememberNoteDraft(note) {
  const existingDraft = noteLiveDrafts.get(note.id);
  const draft = existingDraft && existingDraft !== note ? Object.assign(existingDraft, note) : note;
  noteLiveDrafts.set(note.id, draft);
  const index = notes.findIndex((item) => item.id === note.id);
  if (index === -1) notes.unshift(draft); else notes[index] = draft;
  return draft;
}

function syncLegacyDirtyState(noteId = currentId) {
  if (!noteId || noteId !== currentId) return;
  const dirty = noteSaveFoundation.isDirty(noteId);
  isLocalMemoDirty = dirty;
  localDirtyMemoId = dirty ? noteId : null;
}

function markLocalMemoDirty(note = currentNote()) {
  if (!note) return 0;
  if (noteSaveFoundation.isTerminal(note.id)) return normalizeNoteRevision(note.revision);
  registerNoteSaveState(note);
  note.revision = noteSaveFoundation.markChanged(note.id, note.revision);
  note.updatedAt = Date.now();
  rememberNoteDraft(note);
  syncLegacyDirtyState(note.id);
  return note.revision;
}

function clearLocalMemoDirty(memoId = currentId) {
  if (localDirtyMemoId !== memoId) return;
  isLocalMemoDirty = false;
  localDirtyMemoId = null;
}

function captureMemoLinkRenameChange(note, nextBody) {
  const relationNotes = activeNotes().map((item) => item.id === note.id
    ? { ...item, title: note.title, body: nextBody }
    : item);
  const relationIndex = buildMemoLinkRelationIndex(relationNotes);
  const sourceNoteIds = [...relationIndex.bySourceNoteId]
    .filter(([, relations]) => relations.some((relation) => relation.resolutionStatus === "resolved" && relation.targetNoteId === note.id))
    .map(([sourceNoteId]) => sourceNoteId);
  return {
    titleBefore: note.title,
    bodyBefore: note.body,
    memoLinkRename: { relationIndex, sourceNoteIds, targetNoteId: note.id }
  };
}

function normalizeEditorFigureIds() {
  if (!currentNote() || currentNote().deletedAt || noteSaveFoundation.isTerminal(currentId)) return false;
  const { body, removals } = removeDuplicateFigureIds(editor.value);
  if (!removals.length) return false;
  const adjust = (position) => position - removals.reduce((total, range) =>
    total + Math.max(0, Math.min(position, range.end) - range.start), 0);
  const start = adjust(editor.selectionStart);
  const end = adjust(editor.selectionEnd);
  const direction = editor.selectionDirection;
  editor.value = body;
  editor.setSelectionRange(start, end, direction);
  return true;
}

// Keep normalization outside scheduleSave/applyCurrentEditorDraft: those run on
// every keystroke. At a persistence boundary, update the live draft/revision
// before taking the existing save snapshot, rather than rewriting snapshots.
function normalizeEditorFigureIdsBeforeSave(noteId = currentId) {
  if (noteId !== currentId || isNoteEditorComposing(noteId)
      || noteConflictStates.get(noteId)?.compositionConflict || !normalizeEditorFigureIds()) return false;
  applyCurrentEditorDraft(currentNote());
  return true;
}

function isNoteEditorComposing(noteId = currentId) {
  return Boolean(noteId && (editorCompositionNoteId === noteId
    || titleCompositionNoteId === noteId || compositionUndoSnapshot?.noteId === noteId));
}

function waitForNoteEditorComposition(noteId) {
  if (!isNoteEditorComposing(noteId)) return Promise.resolve();
  return new Promise((resolve) => {
    const waiters = noteCompositionWaiters.get(noteId) || [];
    waiters.push(resolve);
    noteCompositionWaiters.set(noteId, waiters);
  });
}

function rememberCompositionUndoSnapshot(noteId, field) {
  if (!noteId) return;
  completedComposition = null;
  if (compositionUndoSnapshot?.noteId === noteId) {
    if (!compositionUndoSnapshot.fields.includes(field)) compositionUndoSnapshot.fields.push(field);
    return;
  }
  compositionUndoSnapshot = { noteId, title: titleInput.value, body: editor.value, savedAt: Date.now(),
    fields: [field], committedRenames: [] };
}

// A local rename may finish after compositionstart. Rebase only its known link
// substitutions; never treat a stale, untouched DOM field as a document edit.
function rebaseCompositionRenameBody(body, noteId, renames) {
  return renames.reduce((value, rename) => rewriteMemoLinksFromRenameNotification(value, {
    ...rename, sourceNoteId: noteId
  }).body, body);
}

function rebaseMemoLinkRenameHistory(noteId, rename) {
  if (!rename?.resolvedSourceNoteIds?.includes(noteId)) return;
  for (const snapshot of [...undoStack, ...redoStack]) {
    if (snapshot.noteId === noteId) snapshot.body = rebaseCompositionRenameBody(snapshot.body, noteId, [rename]);
  }
  const tail = completedComposition;
  if (tail?.noteId === noteId) {
    tail.committedRenames.push(rename);
    tail.body = rebaseCompositionRenameBody(tail.body, noteId, [rename]);
    tail.undoBefore.body = rebaseCompositionRenameBody(tail.undoBefore.body, noteId, [rename]);
  }
}

// Only an explicitly composition-related final input belongs to this tail.
// Do not reinterpret subsequent ordinary typing as a continued IME edit.
function isExplicitCompositionCompletionInput(event) {
  return ["insertFromComposition", "insertCompositionText", "deleteCompositionText"].includes(event?.inputType);
}

function handleCompletedCompositionInput(field, event) {
  const tail = completedComposition;
  if (!tail) return false;
  if (tail.noteId === currentId && tail.fields.includes(field) && event?.inputType === "insertText") {
    const note = currentNote();
    const before = tail.genericBefore;
    const value = field === "title" ? titleInput.value : editor.value;
    const current = field === "title" ? note?.title : note?.body;
    const expected = before && typeof before.data === "string"
      ? before.value.slice(0, before.start) + before.data + before.value.slice(before.end)
      : null;
    if (!note || before?.field !== field || before.value !== current || expected !== value) {
      if (note) preserveCompositionMergeConflict(note, {
        title: field === "title" ? value : note.title,
        body: field === "body" ? value : note.body
      });
      return true;
    }
    completedComposition = null;
    return false;
  }
  if (tail.noteId !== currentId || !tail.fields.includes(field) || !isExplicitCompositionCompletionInput(event)) {
    completedComposition = null;
    return false;
  }
  const note = currentNote();
  if (!note || note.deletedAt || noteSaveFoundation.isTerminal(note.id)) return true;
  const held = noteConflictStates.get(note.id);
  if (held?.compositionConflict) {
    // A distinct late final value is another recovery candidate, never a
    // normal save. Preserve the unedited field from the existing recovery.
    const draft = held.recovery.draft;
    const title = field === "title" ? titleInput.value : draft.title;
    const body = field === "body" ? editor.value : draft.body;
    if (title !== draft.title || body !== draft.body) {
      preserveCompositionMergeConflict(note, { title, body });
    } else {
      titleInput.value = draft.title;
      editor.value = draft.body;
    }
    return true;
  }
  // The browser may deliver the final IME value after our first projection.
  // Reapply only known committed link changes; the other field comes from
  // the latest model. An unrelated same-field update must not be overwritten.
  const nextTitle = field === "title" ? titleInput.value : note.title;
  const nextBody = field === "body" ? rebaseCompositionRenameBody(editor.value, note.id, tail.committedRenames) : note.body;
  if ((field === "title" && note.title !== tail.title && nextTitle !== note.title)
      || (field === "body" && note.body !== tail.body && nextBody !== note.body)) {
    preserveCompositionMergeConflict(note, { title: nextTitle, body: field === "body" ? editor.value : note.body });
    return true;
  }
  const changed = nextTitle !== note.title || nextBody !== note.body;
  titleInput.value = nextTitle;
  const bodyProjected = editor.value !== nextBody;
  if (bodyProjected) {
    editor.value = nextBody;
    renderTableBlockEditors();
    globalThis.renderChartBlockEditors?.();
    globalThis.renderGeometryBlockEditors?.();
    renderPreview();
  }
  // A later, unrelated update to the untouched field is not part of the
  // composition's undo. Keep that field on the latest model.
  if (tail.historyRecorded && tail.fields.length === 1) {
    if (field === "title") tail.undoBefore.body = note.body;
    else tail.undoBefore.title = note.title;
  }
  if (changed) {
    if (!tail.historyRecorded) {
      redoStack = redoStack.filter((snapshot) => snapshot.noteId !== note.id);
      tail.undoBefore = { noteId: note.id, title: note.title, body: note.body, savedAt: tail.undoBefore.savedAt };
      pushUndoSnapshot(tail.undoBefore);
      tail.historyRecorded = true;
    }
    scheduleSave();
  }
  tail.title = titleInput.value;
  tail.body = editor.value;
  return true;
}

function reconcileCompositionBatch(before) {
  const note = currentNote();
  if (!note || note.id !== before.noteId || note.deletedAt || noteSaveFoundation.isTerminal(note.id)) return null;
  const latest = { noteId: note.id, title: note.title, body: note.body, savedAt: before.savedAt };
  const titleEdited = titleInput.value !== before.title;
  const bodyEdited = editor.value !== before.body;
  const rebasedBefore = rebaseCompositionRenameBody(before.body, note.id, before.committedRenames);
  const rebasedBody = rebaseCompositionRenameBody(editor.value, note.id, before.committedRenames);
  const nextTitle = titleEdited ? titleInput.value : note.title;
  const nextBody = bodyEdited ? rebasedBody : note.body;

  // Simultaneous changes outside our known rename transformation are not safe
  // to overwrite. Keep the confirmed input separately as a recovery draft.
  if ((titleEdited && note.title !== before.title && nextTitle !== note.title)
      || (bodyEdited && note.body !== rebasedBefore && nextBody !== note.body)) {
    preserveCompositionMergeConflict(note, {
      title: titleEdited ? titleInput.value : note.title,
      body: bodyEdited ? editor.value : note.body
    });
    return null;
  }

  const bodyProjected = editor.value !== nextBody;
  if (titleInput.value !== nextTitle) titleInput.value = nextTitle;
  if (bodyProjected) editor.value = nextBody;
  if (bodyProjected) {
    renderTableBlockEditors();
    globalThis.renderChartBlockEditors?.();
    globalThis.renderGeometryBlockEditors?.();
    renderPreview();
  }
  if (isPopoutWindow) document.title = `${nextTitle || "メモ"} — Memo Nexus`;
  const changed = nextTitle !== note.title || nextBody !== note.body;
  if (!changed && !noteSaveFoundation.isDirty(note.id)) removeDraftMirrorForNote(note.id);
  return { latest, changed };
}

function preserveCompositionMergeConflict(note, input) {
  const candidate = { ...cloneNoteSnapshot(note), ...input, updatedAt: Date.now() };
  const requestId = noteConflictAttemptId(candidate);
  // An undefined expected base cannot match any committed record. The existing
  // conflict writer therefore stores only recovery records, never the note.
  const recovery = noteConflictStore.conflictRecords(candidate, undefined, noteSaveBases.get(note.id), requestId, noteConflictOwnerId);
  const state = { recovery, preserved: false, compositionConflict: true };
  noteConflictStates.set(note.id, state);
  clearScheduledNoteSave(note.id);
  titleInput.value = candidate.title;
  editor.value = candidate.body;
  titleInput.readOnly = true;
  editor.readOnly = true;
  setSaveStatus("preservation-error");
  // A conflict draft is a different payload even at the same note revision.
  // Invalidate the ordinary/model mirror receipt before forcing the recovery
  // payload; a failed write leaves the next forceFlush eligible to retry.
  globalThis.MemoNexusDraftMirrorScheduler?.cancelNote(note.id);
  forceFlushDraftMirror(note.id);
  void putNote(candidate, { preserveStoredCodexThread: true, expectedBase: undefined, conflictRequestId: requestId })
    .catch((error) => {
      if (noteConflictStates.get(note.id) !== state) return;
      if (error?.conflictDetected) {
        state.recovery = error.recovery;
        state.preserved = error.preserved;
      }
      if (note.id === currentId) {
        setSaveStatus(state.preserved ? "conflict" : "preservation-error");
        refreshNoteConflictUi();
      }
    });
}

function finishNoteEditorComposition(noteId) {
  queueMicrotask(() => {
    if (!noteId || editorCompositionNoteId === noteId || titleCompositionNoteId === noteId) return;
    const before = compositionUndoSnapshot?.noteId === noteId ? compositionUndoSnapshot : null;
    if (before) compositionUndoSnapshot = null;
    try {
      if (before && noteId === currentId) {
        let undoBefore = { noteId, title: before.title, body: before.body, savedAt: before.savedAt };
        let changed = titleInput.value !== before.title || editor.value !== before.body;
        if (before.committedRenames.length) {
          const reconciled = reconcileCompositionBatch(before);
          if (!reconciled) {
            if (noteConflictStates.get(noteId)?.compositionConflict) {
              completedComposition = { noteId, fields: before.fields, committedRenames: [...before.committedRenames],
                title: titleInput.value, body: editor.value, undoBefore, historyRecorded: false };
            }
            return;
          }
          undoBefore = reconciled.latest;
          changed = reconciled.changed;
          // A pre-existing dirty draft merged by the batch still needs saving,
          // even when the user cancels composition without a new edit.
          if (!changed && noteSaveFoundation.isDirty(noteId)) scheduleSave();
        }
        if (changed) {
          redoStack = redoStack.filter((snapshot) => snapshot.noteId !== noteId);
          pushUndoSnapshot(undoBefore);
          updateUndoButton();
          scheduleSave();
        }
        completedComposition = { noteId, fields: before.fields, committedRenames: [...before.committedRenames],
          title: titleInput.value, body: editor.value, undoBefore, historyRecorded: changed };
      }
    } finally {
      for (const resolve of noteCompositionWaiters.get(noteId) || []) resolve();
      noteCompositionWaiters.delete(noteId);
      void flushPendingMemoLinkRenameSyncs(noteId)
        .catch((error) => console.warn("Deferred memo link rename sync failed", error));
      if (noteId === currentId) {
        try { renderSaveStatus(); } catch (error) { console.warn("Save status rendering failed", error); }
      }
    }
  });
}

function applyCurrentEditorDraft(note = currentNote()) {
  if (!note || note.id !== currentId || isNoteEditorComposing(note.id)
      || noteConflictStates.get(note.id)?.compositionConflict) return false;
  if (noteSaveFoundation.isTerminal(note.id)) return false;
  const nextBody = editor.value;
  const nextTitle = titleInput.value || titleFromBody(nextBody) || "無題メモ";
  const bodyChanged = note.body !== nextBody;
  const titleChanged = note.title !== nextTitle;
  if (!bodyChanged && !titleChanged) return false;
  if (bodyChanged && !noteSaveFoundation.isDirty(note.id)) {
    noteSaveBeforeBodies.set(note.id, note.body);
  }
  if (titleChanged && !noteSaveUiChanges.has(note.id)) {
    noteSaveUiChanges.set(note.id, captureMemoLinkRenameChange(note, nextBody));
  }

  const now = Date.now();
  note.body = nextBody;
  note.title = nextTitle;
  note.tags = normalizeTagIds(note.tags);
  if (!note.createdAt) note.createdAt = now;
  if (!note.bodyUpdatedAt || bodyChanged) note.bodyUpdatedAt = now;
  note.updatedAt = now;
  markLocalMemoDirty(note);
  return true;
}

function waitForNoteSave(noteId) {
  return noteSaveFoundation.whenIdle(noteId).then((state) => {
    if (state?.status === "error") throw state.lastError || new Error("メモの保存に失敗しました");
    return state;
  });
}

async function getAllNotes() {
  const stored = await getStoredNotes();
  const byId = new Map(stored.map((note) => [note.id, note]));
  noteLiveDrafts.forEach((draft, noteId) => {
    if (noteSaveFoundation.isDirty(noteId)) byId.set(noteId, draft);
  });
  return [...byId.values()].sort((a, b) => compareDateTimes(a.updatedAt, b.updatedAt, "desc") || String(a.id).localeCompare(String(b.id)));
}

function memoLinkRenameConflictError(noteId) {
  const error = new Error("メモリンクの改名追従中に本文が更新されたため、古い内容の保存を中止しました");
  error.code = "MEMO_LINK_RENAME_STALE";
  error.noteId = noteId;
  return error;
}

function memoLinkRenameStoredConflictError(noteId) {
  const error = new Error("別ウィンドウで保存されたメモを検出したため、改名追従による古い内容の上書きを中止しました");
  error.code = "MEMO_LINK_RENAME_STORED_CONFLICT";
  error.noteId = noteId;
  return error;
}

function memoLinkRenameStoredComparable(note) {
  if (!note || note.deletedAt) return null;
  const { codexChat: _codexChat, ...comparable } = note;
  return comparable;
}

function memoLinkRenameStoredSnapshotsMatch(baseline, stored) {
  return noteBatchValueEquals(
    memoLinkRenameStoredComparable(baseline),
    memoLinkRenameStoredComparable(stored)
  );
}

function mergeMemoLinkRenameFieldsIntoStored(proposed, stored, { targetNoteId, bodyChangedNoteIds } = {}) {
  if (!stored || stored.deletedAt) throw memoLinkRenameStoredConflictError(proposed?.id);
  const merged = cloneNoteSnapshot(stored);
  const fields = new Set(["revision"]);
  if (proposed.id === targetNoteId) {
    fields.add("title");
    fields.add("updatedAt");
  }
  if (bodyChangedNoteIds.has(proposed.id)) {
    fields.add("body");
    fields.add("bodyUpdatedAt");
    fields.add("updatedAt");
  }
  fields.forEach((field) => {
    if (Object.prototype.hasOwnProperty.call(proposed, field)) merged[field] = cloneNoteSnapshot(proposed[field]);
    else delete merged[field];
  });
  return merged;
}

function validateMemoLinkRenameRevisions(expectedRevisions, targetNoteId, newTitle) {
  expectedRevisions.forEach((expectedRevision, noteId) => {
    const note = noteForSave(noteId);
    if (!note || note.deletedAt || normalizeNoteRevision(note.revision) !== normalizeNoteRevision(expectedRevision)) {
      throw memoLinkRenameConflictError(noteId);
    }
  });
  if (noteForSave(targetNoteId)?.title !== newTitle) throw memoLinkRenameConflictError(targetNoteId);
}

async function saveMemoLinkTitleRenameAtomically(noteId, uiChanges) {
  const targetNote = noteForSave(noteId);
  const rename = uiChanges?.memoLinkRename;
  const oldTitle = String(uiChanges?.titleBefore || "");
  const newTitle = String(targetNote?.title || "");
  if (!targetNote || !rename || oldTitle === newTitle) return enqueueNoteSaveSnapshot(noteId);

  const sourceNoteIds = rename.sourceNoteIds.filter((sourceNoteId) => {
    const source = noteForSave(sourceNoteId);
    return source && !source.deletedAt;
  });
  if (!sourceNoteIds.length) return enqueueNoteSaveSnapshot(noteId);
  const sourceNoteIdSet = new Set(sourceNoteIds);

  const changedIds = [...new Set([noteId, ...sourceNoteIds])].sort();
  const revisionsBeforeStoredRead = new Map(changedIds.map((id) => [id, normalizeNoteRevision(noteForSave(id)?.revision)]));
  const validateBeforeStoredRead = () => validateMemoLinkRenameRevisions(revisionsBeforeStoredRead, noteId, newTitle);
  validateBeforeStoredRead();
  const storedBaselines = await getStoredNoteSnapshots(changedIds);
  validateBeforeStoredRead();
  changedIds.forEach((id) => {
    if (!storedBaselines.has(id)) throw memoLinkRenameStoredConflictError(id);
  });
  const storedTargetBaseline = storedBaselines.get(noteId);
  if (String(storedTargetBaseline.title || "") !== oldTitle) throw memoLinkRenameStoredConflictError(noteId);
  if (String(targetNote.body || "") !== String(uiChanges?.bodyBefore || "")
      && String(storedTargetBaseline.body || "") !== String(uiChanges?.bodyBefore || "")) {
    throw memoLinkRenameStoredConflictError(noteId);
  }

  const changedAt = Date.now();
  const batchLiveNotesById = new Map();
  changedIds.forEach((id) => {
    const local = noteForSave(id);
    const stored = cloneNoteSnapshot(storedBaselines.get(id));
    const state = noteSaveFoundation.getState(id);
    if (id === noteId) {
      const target = stored;
      target.title = newTitle;
      target.updatedAt = changedAt;
      target.revision = Math.max(normalizeNoteRevision(local.revision), normalizeNoteRevision(stored.revision));
      if (String(local.body || "") !== String(uiChanges?.bodyBefore || "")) {
        target.body = local.body;
        target.bodyUpdatedAt = local.bodyUpdatedAt;
      }
      batchLiveNotesById.set(id, target);
      return;
    }
    if (state?.dirty || noteLiveDrafts.has(id)) {
      const dirtySource = cloneNoteSnapshot(local);
      dirtySource.revision = Math.max(normalizeNoteRevision(local.revision), normalizeNoteRevision(stored.revision));
      batchLiveNotesById.set(id, dirtySource);
      return;
    }
    const index = notes.findIndex((note) => note.id === id);
    if (index === -1) notes.unshift(stored); else notes[index] = stored;
    registerNoteSaveState(stored);
    batchLiveNotesById.set(id, cloneNoteSnapshot(stored));
  });

  const expectedLiveRevisions = new Map(changedIds.map((id) => [id, normalizeNoteRevision(noteForSave(id)?.revision)]));
  const expectedBatchRevisions = new Map(changedIds.map((id) => [id, normalizeNoteRevision(batchLiveNotesById.get(id)?.revision)]));
  const bodyChangedNoteIds = new Set();
  const validateRename = () => validateMemoLinkRenameRevisions(expectedLiveRevisions, noteId, newTitle);
  const persistRenameSnapshots = (snapshots) => updateNotesTransaction(snapshots, {
    preserveStoredCodexThread: true,
    prepareStoredNote: (proposed, stored) => {
      const baseline = storedBaselines.get(proposed.id);
      if (!memoLinkRenameStoredSnapshotsMatch(baseline, stored)) {
        throw memoLinkRenameStoredConflictError(proposed.id);
      }
      return mergeMemoLinkRenameFieldsIntoStored(proposed, stored, { targetNoteId: noteId, bodyChangedNoteIds });
    },
    validateBeforePut: validateRename
  });

  try {
    const results = await mutateNotesAtomically(changedIds, (snapshot, sourceNoteId) => {
      if (!sourceNoteIdSet.has(sourceNoteId)) return;
      const rewritten = rewriteResolvedMemoLinks(snapshot.body, {
        oldTitle,
        newTitle,
        targetNoteId: noteId,
        sourceNoteId,
        relationIndex: rename.relationIndex
      });
      if (!rewritten.changed) return sourceNoteId === noteId ? undefined : false;
      snapshot.body = rewritten.body;
      snapshot.bodyUpdatedAt = changedAt;
      snapshot.updatedAt = changedAt;
      bodyChangedNoteIds.add(sourceNoteId);
    }, persistRenameSnapshots, {
      expectedRevisions: expectedBatchRevisions,
      liveNotesById: batchLiveNotesById,
      validateBeforeWrite: validateRename,
      syncCurrentEditorAfterBatch: true,
      memoLinkRename: {
        oldTitle,
        newTitle,
        targetNoteId: noteId,
        resolvedSourceNoteIds: sourceNoteIds
      }
    });
    notifyMemoLinkRenamed({
      renameId: results.find(({ request }) => request.noteId === noteId)?.request.saveRequestId,
      targetNoteId: noteId,
      oldTitle,
      newTitle,
      resolvedSourceNoteIds: sourceNoteIds,
      results
    });
    return results;
  } catch (error) {
    changedIds.forEach((id) => {
      const note = noteForSave(id);
      const state = noteSaveFoundation.getState(id);
      if (note && state) note.revision = state.currentRevision;
    });
    if (["MEMO_LINK_RENAME_STALE", "MEMO_LINK_RENAME_STORED_CONFLICT"].includes(error?.code)) {
      setSaveStatusNotice("別ウィンドウまたは保存中の編集を検出し、古い本文の保存を中止しました。編集内容は失われていません。最新状態を確認して再度保存してください。");
    }
    throw error;
  }
}

function enqueueMemoLinkTitleRename(noteId, uiChanges) {
  const existing = memoLinkRenameSaveTasks.get(noteId);
  if (existing) return existing;
  const task = saveMemoLinkTitleRenameAtomically(noteId, uiChanges)
    .finally(() => {
      if (memoLinkRenameSaveTasks.get(noteId) === task) memoLinkRenameSaveTasks.delete(noteId);
    });
  memoLinkRenameSaveTasks.set(noteId, task);
  return task;
}

function enqueueNoteSaveSnapshot(noteId) {
  const conflict = noteConflictStates.get(noteId);
  if (conflict?.compositionConflict) return Promise.reject(Object.assign(new Error("IME競合原稿を保全中です"), { preserved: conflict.preserved }));
  const note = noteForSave(noteId);
  if (!note) return Promise.resolve(null);
  registerNoteSaveState(note);
  const state = noteSaveFoundation.getState(noteId);
  if (!state?.dirty) return waitForNoteSave(noteId);
  if (state.activeRevision === note.revision || state.pendingRevision === note.revision) {
    return waitForNoteSave(noteId);
  }
  const request = createSaveRequest({
    noteId,
    revision: note.revision,
    snapshot: note
  });
  return noteSaveFoundation.enqueueSave(request).catch((error) => {
    if (error?.code === "NOTE_PERMANENTLY_DELETED") {
      return cleanupPermanentlyDeletedMemos([error.noteId || noteId], error.tombstone).then(() => null);
    }
    if (error?.code === "NOTE_BATCH_ACTIVE") {
      return noteSaveFoundation.whenIdle(noteId).then(() => enqueueNoteSave(noteId));
    }
    throw error;
  });
}

function enqueueNoteSave(noteId) {
  if (noteConflictStates.get(noteId)?.compositionConflict) return enqueueNoteSaveSnapshot(noteId);
  if (noteSaveFoundation.isTerminal(noteId)) return Promise.resolve(null);
  normalizeEditorFigureIdsBeforeSave(noteId);
  const note = noteForSave(noteId);
  if (!note) return Promise.resolve(null);
  const uiChanges = noteSaveUiChanges.get(noteId);
  if (uiChanges?.memoLinkRename && note.title !== uiChanges.titleBefore && uiChanges.memoLinkRename.sourceNoteIds.length) {
    return enqueueMemoLinkTitleRename(noteId, uiChanges);
  }
  return enqueueNoteSaveSnapshot(noteId);
}

function clearScheduledNoteSave(noteId) {
  if (!saveTimer || scheduledSaveNoteId !== noteId) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  scheduledSaveNoteId = null;
}

function noteBatchValueEquals(left, right) {
  if (Object.is(left, right)) return true;
  try { return JSON.stringify(left) === JSON.stringify(right); }
  catch (_) { return false; }
}

function noteBatchChanges(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  keys.delete("revision");
  return [...keys].filter((key) => {
    const beforeHas = Object.prototype.hasOwnProperty.call(before, key);
    const afterHas = Object.prototype.hasOwnProperty.call(after, key);
    return beforeHas !== afterHas || !noteBatchValueEquals(before[key], after[key]);
  }).map((key) => ({
    key,
    beforeHas: Object.prototype.hasOwnProperty.call(before, key),
    beforeValue: cloneNoteSnapshot(before[key]),
    afterHas: Object.prototype.hasOwnProperty.call(after, key),
    afterValue: cloneNoteSnapshot(after[key])
  }));
}

function applyCommittedBatchChanges(note, changes) {
  changes.forEach((change) => {
    const currentHas = Object.prototype.hasOwnProperty.call(note, change.key);
    const stillAtBatchBase = currentHas === change.beforeHas
      && noteBatchValueEquals(note[change.key], change.beforeValue);
    if (!stillAtBatchBase) return;
    if (change.afterHas) note[change.key] = cloneNoteSnapshot(change.afterValue);
    else delete note[change.key];
  });
}

function adjustedMemoLinkRenameOffset(offset, replacements) {
  if (!Number.isInteger(offset)) return offset;
  let adjusted = offset;
  for (const replacement of replacements || []) {
    const delta = replacement.replacementLength - (replacement.end - replacement.start);
    if (offset <= replacement.start) break;
    if (offset >= replacement.end) adjusted += delta;
    else return replacement.start + replacement.replacementLength;
  }
  return adjusted;
}

function mergeMemoLinkRenameIntoLiveDraft(noteId, rename, updatedAt = Date.now()) {
  if (noteConflictStates.get(noteId)?.compositionConflict) return false;
  const rewritesBody = Boolean(rename?.resolvedSourceNoteIds?.includes(noteId));
  const mayRewriteTitle = noteId === rename?.targetNoteId;
  if (!rewritesBody && !mayRewriteTitle) return false;
  if (noteId === currentId) applyCurrentEditorDraft(currentNote());
  const note = noteForSave(noteId);
  if (!note || note.deletedAt) return false;
  const rewritten = rewritesBody
    ? rewriteMemoLinksFromRenameNotification(note.body, { ...rename, sourceNoteId: noteId })
    : { body: note.body, changed: false, replacements: [] };
  const titleChanged = mayRewriteTitle && String(note.title || "") === String(rename.oldTitle || "");
  if (!rewritten.changed && !titleChanged) return false;

  const selectionStart = noteId === currentId ? editor.selectionStart : null;
  const selectionEnd = noteId === currentId ? editor.selectionEnd : null;
  if (rewritten.changed) {
    note.body = rewritten.body;
    note.bodyUpdatedAt = updatedAt;
  }
  if (titleChanged) {
    note.title = rename.newTitle;
    noteSaveUiChanges.delete(noteId);
  }
  note.updatedAt = updatedAt;
  note.revision = Math.max(
    normalizeNoteRevision(note.revision),
    normalizeNoteRevision(rename.revisions?.[noteId])
  );
  markLocalMemoDirty(note);
  if (noteId === currentId) {
    if (isNoteEditorComposing(noteId)) return true;
    if (titleChanged) titleInput.value = note.title;
    if (rewritten.changed) editor.value = rewritten.body;
    if (rewritten.changed && typeof editor.setSelectionRange === "function") {
      editor.setSelectionRange(
        adjustedMemoLinkRenameOffset(selectionStart, rewritten.replacements),
        adjustedMemoLinkRenameOffset(selectionEnd, rewritten.replacements)
      );
    }
    scheduleSave();
  } else {
    enqueueNoteSave(noteId).catch((error) => console.warn("Background memo link rename merge save failed", error));
  }
  return true;
}

function mergeMemoLinkRenameIntoDirtyBatchDrafts(results, rename) {
  if (!rename) return;
  results.forEach(({ request, state, savedSnapshot }) => {
    if (!state.dirty || !rename.resolvedSourceNoteIds.includes(request.noteId)) return;
    mergeMemoLinkRenameIntoLiveDraft(request.noteId, rename, savedSnapshot?.updatedAt || Date.now());
  });
}

// バッチ固有の変更は固定snapshotへだけ適用し、transaction成功後にlive draftへ合流します。
// 失敗時は通常編集だけがlive draftに残り、保存中の追加編集は別revisionとして維持されます。
async function mutateNotesAtomically(noteIds, mutate, writeSnapshots = null, uiOptions = {}) {
  const {
    allowedChangedFields = null,
    applyCommittedChangesWhenDirty = true,
    captureCurrentDraft = true,
    clearScheduledSaves = true,
    expectedRevisions = null,
    liveNotesById = null,
    validateBeforeWrite = null
  } = uiOptions;
  const persistSnapshots = writeSnapshots || ((snapshots) => updateNotesTransaction(snapshots, { preserveStoredCodexThread: true }));
  const liveNote = (noteId) => liveNotesById ? liveNotesById.get(noteId) : noteForSave(noteId);
  const ids = [...new Set(noteIds || [])].filter(Boolean).sort();
  if (!ids.length) return Promise.resolve([]);
  if (captureCurrentDraft && ids.includes(currentId)) {
    normalizeEditorFigureIdsBeforeSave();
    applyCurrentEditorDraft(currentNote());
  }

  const plans = ids.map((noteId) => {
    const note = liveNote(noteId);
    if (!note) return null;
    if (expectedRevisions && (
      !expectedRevisions.has(noteId)
      || normalizeNoteRevision(note.revision) !== normalizeNoteRevision(expectedRevisions.get(noteId))
    )) return null;
    const before = cloneNoteSnapshot(note);
    const snapshot = cloneNoteSnapshot(note);
    if (mutate(snapshot, noteId) === false) return null;
    const changes = noteBatchChanges(before, snapshot);
    if (allowedChangedFields) {
      const allowed = new Set(allowedChangedFields);
      const unexpected = changes.find((change) => !allowed.has(change.key));
      if (unexpected) throw new Error(`batch mutation changed disallowed field: ${unexpected.key}`);
    }
    return { noteId, before, snapshot, changes };
  }).filter(Boolean);
  if (!plans.length) return [];

  const changedIds = plans.map((plan) => plan.noteId);
  const batch = noteSaveFoundation.beginAtomicBatch(changedIds);
  if (clearScheduledSaves) changedIds.forEach(clearScheduledNoteSave);
  const requests = plans.map((plan) => {
    plan.snapshot.revision = noteSaveFoundation.markBatchChanged(batch, plan.noteId, plan.before.revision);
    return createSaveRequest({ noteId: plan.noteId, revision: plan.snapshot.revision, snapshot: plan.snapshot });
  });

  let results;
  try {
    results = await noteSaveFoundation.enqueueBatchSave({
      batch,
      noteIds: changedIds,
      createRequests: () => requests,
      validateBeforeWrite,
      writeSnapshots: persistSnapshots
    });
  } catch (error) {
    const states = noteSaveFoundation.abortAtomicBatch(batch);
    states.forEach((state) => {
      const note = liveNote(state.noteId);
      if (note) note.revision = state.currentRevision;
    });
    throw error;
  }

  try {
    applyNoteBatchSaveSuccess(results, liveNotesById);
    const resultById = new Map(results.map((result) => [result.request.noteId, result]));
    plans.forEach((plan) => {
      if (!applyCommittedChangesWhenDirty && resultById.get(plan.noteId)?.state.dirty) return;
      const note = liveNote(plan.noteId);
      if (note) applyCommittedBatchChanges(note, plan.changes);
    });
    if (uiOptions.memoLinkRename) {
      noteSaveUiChanges.delete(uiOptions.memoLinkRename.targetNoteId);
      mergeMemoLinkRenameIntoDirtyBatchDrafts(results, uiOptions.memoLinkRename);
    }
  } finally {
    noteSaveFoundation.completeAtomicBatch(batch);
  }
  try {
    handleNoteBatchSaveSuccess(results, uiOptions);
  } catch (error) {
    console.error("Note batch save UI refresh failed", error);
  }
  return results;
}

function runExclusiveNoteOperation(noteIds, operation) {
  const ids = [...new Set(noteIds || [])].filter(Boolean).sort();
  if (ids.includes(currentId)) applyCurrentEditorDraft(currentNote());
  ids.forEach(clearScheduledNoteSave);
  return noteSaveFoundation.runExclusive(ids, operation);
}

function flushScheduledNoteSave(noteId) {
  if (saveTimer && scheduledSaveNoteId === noteId) {
    clearTimeout(saveTimer);
    saveTimer = null;
    scheduledSaveNoteId = null;
  }
  return enqueueNoteSave(noteId);
}

function handleNoteSaveStateChange(noteId, state) {
  if (noteId !== currentId) return;
  syncLegacyDirtyState(noteId);
  const conflict = noteConflictStates.get(noteId);
  if (conflict) { setSaveStatus(conflict.preserved ? "conflict" : "preservation-error"); return; }
  if (state.status === "saving") setSaveStatus("saving");
  else if (state.status === "error") setSaveStatus("error");
  else if (state.dirty) setSaveStatus("editing");
  else if (confirmedSaveRevisions.get(noteId) === state.currentRevision) setSaveStatus("saved", noteForSave(noteId)?.updatedAt);
  else setSaveStatus("unknown");
}

function applyNoteBatchSaveSuccess(results, liveNotesById = null) {
  const savedById = new Map();
  const linkChecks = [];
  results.forEach(({ request, state, savedSnapshot }) => {
    if (state.currentRevision !== request.revision) return;
    const committedSnapshot = savedSnapshot || request.snapshot;
    savedById.set(request.noteId, cloneNoteSnapshot(committedSnapshot));
    if (!state.dirty) noteLiveDrafts.delete(request.noteId);
    const beforeBody = noteSaveBeforeBodies.get(request.noteId);
    if (typeof beforeBody === "string") linkChecks.push({ beforeBody, savedNote: committedSnapshot });
    noteSaveBeforeBodies.delete(request.noteId);
    noteSaveUiChanges.delete(request.noteId);
  });
  if (!savedById.size) return;
  const existingIds = new Set(notes.map((note) => note.id));
  notes = notes.map((note) => savedById.get(note.id) || note);
  [...savedById].reverse().forEach(([noteId, note]) => {
    if (!existingIds.has(noteId)) notes.unshift(note);
  });
  if (liveNotesById) savedById.forEach((note, noteId) => liveNotesById.set(noteId, note));
  if (linkChecks.length) {
    const discovered = linkChecks.find(({ beforeBody, savedNote }) => extractExplicitTerms(savedNote.body).length > extractExplicitTerms(beforeBody).length);
    if (discovered) lastDiscovery = buildDiscoveryMessage(discovered.savedNote);
  }
}

function confirmBrowserSave(request, state) {
  if (request && state) retireSupersededDraftMirror(request);
  if (!request || !state || state.dirty || state.currentRevision !== request.revision || noteConflictStates.has(request.noteId)) return;
  confirmedSaveRevisions.set(request.noteId, request.revision);
  if (request.noteId === currentId) {
    setSaveStatus("saved", noteForSave(request.noteId)?.updatedAt);
  }
}

function handleNoteSaveSuccess(request, state, context = {}) {
  confirmBrowserSave(request, state);
  if (context.batch) return;
  console.log("Memo saved", { id: request.noteId, revision: request.revision, saveRequestId: request.saveRequestId });
  const savedCurrentRevision = state.currentRevision === request.revision;
  if (savedCurrentRevision && noteConflictResolutions.has(request.noteId)) {
    noteConflictResolutions.delete(request.noteId);
    noteConflictStates.delete(request.noteId);
    refreshNoteConflictUi();
  }
  const uiChanges = savedCurrentRevision ? noteSaveUiChanges.get(request.noteId) : null;
  const titleChanged = Boolean(uiChanges && request.snapshot.title !== uiChanges.titleBefore);
  if (savedCurrentRevision) {
    const savedNote = cloneNoteSnapshot(mergeStoredCodexThread(noteSaveBases.get(request.noteId) || request.snapshot, noteForSave(request.noteId)));
    const index = notes.findIndex((note) => note.id === request.noteId);
    if (index === -1) notes.unshift(savedNote); else notes[index] = savedNote;
    const liveDraft = noteLiveDrafts.get(request.noteId);
    if (!liveDraft || normalizeNoteRevision(liveDraft.revision) === request.revision) {
      noteLiveDrafts.delete(request.noteId);
    }
    const beforeBody = noteSaveBeforeBodies.get(request.noteId);
    if (typeof beforeBody === "string" && extractExplicitTerms(savedNote.body).length > extractExplicitTerms(beforeBody).length) {
      lastDiscovery = buildDiscoveryMessage(savedNote);
    }
    noteSaveBeforeBodies.delete(request.noteId);
    noteSaveUiChanges.delete(request.noteId);
  }
  const isCurrentSave = request.noteId === currentId;
  if (pendingMemoSync?.memoId === request.noteId && !state.dirty) {
    pendingMemoSync = null;
    renderMemoSyncNotice();
  }
  if (!isCurrentSave) {
    invalidateTermRelationIndex();
    if (!isPopoutWindow) renderList();
    return;
  }
  syncLegacyDirtyState(request.noteId);
  if (isPopoutWindow) {
    renderNoteMeta();
    document.title = `${currentNote()?.title || request.snapshot.title} — Memo Nexus`;
  } else {
    const scheduler = globalThis.MemoNexusTypingDerivedUiScheduler;
    const requiredType = scheduler
      ? scheduler.requiredDerivedUiAfterSave(request.noteId, request.revision)
      : "full";
    if (requiredType === "full") {
      if (renderTypingDerivedUi(request.noteId, request.revision, requiredType)) {
        globalThis.MemoNexusTypingDerivedUiScheduler?.markRendered(request.noteId, request.revision, requiredType);
      }
    } else if (requiredType === "auxiliary") {
      if (renderTypingDerivedUiAfterStructuredEdit(request.noteId, request.revision)) {
        globalThis.MemoNexusTypingDerivedUiScheduler?.markRendered(request.noteId, request.revision, requiredType);
      }
    }
    renderCurrentNoteSaveSuccessUi({ titleChanged });
  }
}

function handleNoteBatchSaveSuccess(results, { invalidateTermRelations = true, render = "auto", syncCurrentEditorAfterBatch = false, memoLinkRename = null } = {}) {
  console.log("Memo batch saved", { notes: results.length });
  results.forEach(({ request, state }) => {
    if (pendingMemoSync?.memoId === request.noteId && !state.dirty) {
      pendingMemoSync = null;
      renderMemoSyncNotice();
    }
  });
  if (syncCurrentEditorAfterBatch && memoLinkRename) {
    for (const { request } of results) {
      const noteId = request.noteId;
      if (compositionUndoSnapshot?.noteId === noteId) {
        compositionUndoSnapshot.committedRenames.push(memoLinkRename);
      }
      rebaseMemoLinkRenameHistory(noteId, memoLinkRename);
    }
  }
  if (invalidateTermRelations) invalidateTermRelationIndex();
  if (render === "none") return;

  const includesCurrent = results.some(({ request }) => request.noteId === currentId);
  if (render === "list" || !includesCurrent) {
    if (!isPopoutWindow) renderList();
    return;
  }
  syncLegacyDirtyState(currentId);
  const currentResult = results.find(({ request }) => request.noteId === currentId);
  const shouldSyncCurrentEditor = syncCurrentEditorAfterBatch && currentResult && !currentResult.state.dirty
    && !isNoteEditorComposing() && !noteConflictStates.get(currentId)?.compositionConflict;
  if (shouldSyncCurrentEditor) {
    const note = currentResult.savedSnapshot || currentResult.request.snapshot;
    if (note) {
      titleInput.value = note.title;
      editor.value = note.body;
      removeDraftMirrorForNote(note.id);
      renderTableBlockEditors();
      globalThis.renderChartBlockEditors?.();
      globalThis.renderGeometryBlockEditors?.();
    }
  }
  if (isPopoutWindow) {
    renderNoteMeta();
    document.title = `${currentNote()?.title || "メモ"} — Memo Nexus`;
  } else {
    renderAll();
  }
  if (shouldSyncCurrentEditor) renderPreview();
}

function handleNoteSaveError(request, error) {
  if (error?.recoveries?.has(request.noteId)) error = { ...error, recovery: error.recoveries.get(request.noteId) };
  if (error?.recovery?.draft.webClipRetry) {
    if (request.noteId === currentId) {
      webClipDraftSelection = { recovery: error.recovery, preserved: error.preserved };
      setSaveStatus(error.preserved ? "conflict" : "preservation-error");
      ensureNoteConflictUi()?.render({ noteId: request.noteId, state: webClipDraftSelection,
        drafts: error.preserved ? [error.recovery.draft] : [], committed: error.recovery.receipt.committedSnapshot });
    }
    return;
  }
  if (error?.conflictDetected && error.recovery) {
    const previous = noteConflictStates.get(request.noteId);
    const previousRevision = previous?.recovery.draft.snapshot.revision ?? -1;
    if (request.revision >= previousRevision) noteConflictStates.set(request.noteId, { recovery: error.recovery, preserved: error.preserved });
    if (request.noteId === currentId) {
      applyCurrentEditorDraft(currentNote());
      editor.readOnly = true;
      titleInput.readOnly = true;
      const conflict = noteConflictStates.get(request.noteId);
      setSaveStatus(conflict.preserved ? "conflict" : "preservation-error");
      // The error contains committed transaction evidence. Show it immediately;
      // a fresh readonly query may update the comparison afterwards.
      ensureNoteConflictUi()?.render({ noteId: request.noteId, state: conflict,
        drafts: conflict.preserved ? [conflict.recovery.draft] : [],
        committed: conflict.recovery.receipt.committedSnapshot });
      refreshNoteConflictUi();
    }
    // Preserve edits made while the rejected request was in flight as well.
    const live = noteForSave(request.noteId);
    if (live && live.revision > request.revision) void enqueueNoteSaveSnapshot(request.noteId).catch(() => {});
    return;
  }
  if (error?.code === "NOTE_PERMANENTLY_DELETED") {
    void cleanupPermanentlyDeletedMemos([error.noteId || request.noteId], error.tombstone)
      .catch((cleanupError) => console.warn("Permanently deleted memo cleanup failed", cleanupError));
    return;
  }
  console.error("Memo save failed", {
    id: request.noteId,
    revision: request.revision,
    saveRequestId: request.saveRequestId,
    error
  });
}

function handleCodexThreadSaveSuccess(request, state) {
  console.log("Codex thread saved", {
    resourceKey: request.resourceKey,
    revision: request.revision,
    dirty: state.dirty,
    saveRequestId: request.saveRequestId
  });
}

function handleCodexThreadSaveError(request, error, state) {
  console.error("Codex thread save failed", {
    resourceKey: request.resourceKey,
    revision: request.revision,
    dirty: state.dirty,
    saveRequestId: request.saveRequestId,
    error
  });
}

function popoutUrlForMemo(memoId) {
  const url = new URL(location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("popout", memoId);
  return url.href;
}

function readPopoutWindowOptions() {
  const fallback = { width: 540, height: 720 };
  try {
    const saved = JSON.parse(localStorage.getItem(POPOUT_WINDOW_STORAGE_KEY) || "null");
    if (!saved || typeof saved !== "object") return fallback;
    return {
      width: Math.max(360, Number(saved.width) || fallback.width),
      height: Math.max(480, Number(saved.height) || fallback.height),
      left: Number.isFinite(Number(saved.left)) ? Number(saved.left) : undefined,
      top: Number.isFinite(Number(saved.top)) ? Number(saved.top) : undefined
    };
  } catch (error) {
    console.warn("Popout window options read failed", error);
    return fallback;
  }
}

function popoutWindowFeatures(options = readPopoutWindowOptions()) {
  const width = Math.min(options.width, Math.max(360, screen.availWidth - 24));
  const height = Math.min(options.height, Math.max(480, screen.availHeight - 24));
  const features = [`width=${width}`, `height=${height}`, "resizable=yes", "scrollbars=yes"];
  if (Number.isFinite(options.left)) features.push(`left=${options.left}`);
  if (Number.isFinite(options.top)) features.push(`top=${options.top}`);
  return features.join(",");
}

function openMemoPopout() {
  const note = currentNote();
  if (!note) return;

  const opened = window.open("", `memo-nexus-popout-${note.id}`, popoutWindowFeatures());
  if (!opened) {
    setSaveStatus("error");
    setSaveStatusNotice("別ウィンドウを開けませんでした");
    return;
  }
  writePopoutInitialShell(opened);
  const ghost = createPopoutGhost(
    editorCard.ownerDocument,
    editorCard.getBoundingClientRect(),
    titleInput.value,
    editor.value,
    getPopoutGhostVisualStyle(editorCard)
  );
  const navigate = () => {
    if (!opened.closed) opened.location.href = popoutUrlForMemo(note.id);
    opened.focus();
  };
  if (!isLocalMemoDirty || localDirtyMemoId !== note.id) {
    navigate();
    return;
  }
  flushSave().then(navigate).catch((error) => {
    ghost.remove();
    opened.close();
    setSaveStatus("error");
    console.warn("Save before popout failed", error);
  });
}

function getPopoutGhostVisualStyle(source) {
  const style = getComputedStyle(source);
  return {
    backgroundColor: style.backgroundColor,
    color: style.color,
    borderColor: style.borderColor,
    borderRadius: style.borderRadius,
    boxShadow: style.boxShadow === "none" ? "0 10px 22px rgba(0, 0, 0, 0.16)" : style.boxShadow
  };
}

function writePopoutInitialShell(opened) {
  try {
    const style = getComputedStyle(document.body);
    const background = style.backgroundColor;
    const color = style.color;
    const scheme = currentTheme();
    opened.document.open();
    opened.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Memo Nexus</title><style>html,body{margin:0;width:100%;height:100%;background:${background};color:${color};color-scheme:${scheme};font-family:system-ui,sans-serif}</style></head><body></body></html>`);
    opened.document.close();
  } catch (error) {
    console.warn("Popout initial shell failed", error);
  }
}

function savePopoutWindowOptions() {
  if (!isPopoutWindow) return;
  try {
    localStorage.setItem(POPOUT_WINDOW_STORAGE_KEY, JSON.stringify({
      width: window.outerWidth,
      height: window.outerHeight,
      left: window.screenX,
      top: window.screenY
    }));
  } catch (error) {
    console.warn("Popout window options save failed", error);
  }
}

function returnFromPopout() {
  if (window.opener && !window.opener.closed) {
    window.opener.focus();
    window.close();
    return;
  }
  const url = new URL(location.href);
  url.search = "";
  location.href = url.href;
}

function showPopoutUnavailable() {
  if (!isPopoutWindow || !popoutUnavailable) return;
  editorCard.hidden = true;
  popoutUnavailable.hidden = false;
}

function notifyMemoChanged(note) {
  if (!note?.id) return;
  memoSyncChannel?.postMessage({
    type: "memo-changed",
    memoId: note.id,
    updatedAt: note.updatedAt || Date.now(),
    deletedAt: note.deletedAt || null
  });
}

function notifyMemoLinkRenamed({ renameId, targetNoteId, oldTitle, newTitle, resolvedSourceNoteIds, results } = {}) {
  if (!renameId || !targetNoteId || !oldTitle || !newTitle) return;
  const revisions = Object.fromEntries((results || []).map(({ request, savedSnapshot }) => [
    request.noteId,
    normalizeNoteRevision(savedSnapshot?.revision ?? request.revision)
  ]));
  const updatedAt = Math.max(Date.now(), ...(results || []).map(({ request, savedSnapshot }) => (
    timestampValue(savedSnapshot?.updatedAt ?? request.snapshot?.updatedAt) ?? 0
  )));
  memoSyncChannel?.postMessage({
    type: "memo-link-renamed",
    renameId,
    targetNoteId,
    oldTitle,
    newTitle,
    resolvedSourceNoteIds: [...new Set(resolvedSourceNoteIds || [])].filter(Boolean),
    revisions,
    updatedAt
  });
}

function rememberProcessedMemoLinkRenameSync(renameId) {
  processedMemoLinkRenameSyncIds.add(renameId);
  while (processedMemoLinkRenameSyncIds.size > 256) {
    processedMemoLinkRenameSyncIds.delete(processedMemoLinkRenameSyncIds.values().next().value);
  }
}

function memoLinkRenameSyncNoteIds(message) {
  return [...new Set([message?.targetNoteId, ...(message?.resolvedSourceNoteIds || [])])].filter(Boolean);
}

function memoLinkRenameSyncTouchesComposition(message) {
  // Both fields are replaced by the clean snapshot path, regardless of which
  // field actually changed in the incoming rename.
  return isNoteEditorComposing() && memoLinkRenameSyncNoteIds(message).includes(currentId);
}

function hasMemoLinkRenameLiveWork(noteId) {
  const state = noteSaveFoundation.getState(noteId);
  return Boolean(state?.dirty)
    || state?.status === "saving"
    || state?.activeRevision != null
    || state?.pendingRevision != null;
}

function advanceMemoLinkRenameLiveRevision(noteId, storedRevision) {
  const state = noteSaveFoundation.getState(noteId);
  const note = noteForSave(noteId);
  if (!state?.dirty || !note || normalizeNoteRevision(note.revision) > normalizeNoteRevision(storedRevision)) return false;
  note.revision = Math.max(normalizeNoteRevision(note.revision), normalizeNoteRevision(storedRevision));
  markLocalMemoDirty(note);
  if (noteId === currentId) scheduleSave();
  return true;
}

function syncCleanMemoLinkRenameSnapshot(noteId, savedNote) {
  if (!savedNote || savedNote.deletedAt || hasMemoLinkRenameLiveWork(noteId) || noteConflictStates.get(noteId)?.compositionConflict) return false;
  const snapshot = cloneNoteSnapshot(savedNote);
  const index = notes.findIndex((note) => note.id === noteId);
  if (index === -1) notes.unshift(snapshot); else notes[index] = snapshot;
  noteLiveDrafts.delete(noteId);
  noteStoredSnapshots.set(snapshot, cloneNoteSnapshot(savedNote));
  noteSaveBases.set(noteId, cloneNoteSnapshot(savedNote));
  noteSaveFoundation.registerNote(noteId, snapshot.revision);
  if (pendingMemoSync?.memoId === noteId) {
    pendingMemoSync = null;
    renderMemoSyncNotice();
  }
  invalidateTermRelationIndex();
  if (noteId === currentId) {
    titleInput.value = snapshot.title;
    editor.value = snapshot.body;
    removeDraftMirrorForNote(noteId);
    syncLegacyDirtyState(noteId);
    if (isPopoutWindow) renderNoteMeta(); else renderAll();
    renderPreview();
  } else if (!isPopoutWindow) {
    renderList();
  }
  return true;
}

async function drainMemoLinkRenameLiveWork(noteId, message) {
  while (hasMemoLinkRenameLiveWork(noteId)) {
    if (noteConflictStates.get(noteId)?.compositionConflict) throw new Error("IME競合原稿を保全中です");
    if (isNoteEditorComposing(noteId)) {
      await waitForNoteEditorComposition(noteId);
      continue;
    }
    mergeMemoLinkRenameIntoLiveDraft(noteId, message, message.updatedAt);
    const state = noteSaveFoundation.getState(noteId);
    if (state?.dirty && noteForSave(noteId)) await enqueueNoteSaveSnapshot(noteId);
    await noteSaveFoundation.whenIdle(noteId);
  }
}

async function reconcileMemoLinkRenameSyncNote(noteId, message) {
  while (true) {
    if (noteConflictStates.get(noteId)?.compositionConflict) throw new Error("IME競合原稿を保全中です");
    await drainMemoLinkRenameLiveWork(noteId, message);
    if (noteConflictStates.get(noteId)?.compositionConflict) throw new Error("IME競合原稿を保全中です");
    if (isNoteEditorComposing(noteId)) {
      await waitForNoteEditorComposition(noteId);
      continue;
    }
    const stateBeforeRepair = noteSaveFoundation.getState(noteId);
    const repairMessage = {
      ...message,
      revisions: {
        ...(message.revisions || {}),
        [noteId]: Math.max(
          normalizeNoteRevision(message.revisions?.[noteId]),
          normalizeNoteRevision(stateBeforeRepair?.currentRevision),
          normalizeNoteRevision(stateBeforeRepair?.lastSavedRevision)
        )
      }
    };
    const result = await noteSaveFoundation.runExclusive([noteId], () => (
      reconcileMemoLinkRenameStoredNote(noteId, repairMessage)
    ));
    if (!result.savedNote) return;
    if (noteConflictStates.get(noteId)?.compositionConflict) throw new Error("IME競合原稿を保全中です");
    // Composition can start while the IndexedDB transaction is in flight.
    // Wait outside the transaction and obtain a fresh snapshot afterwards.
    if (isNoteEditorComposing(noteId)) {
      await waitForNoteEditorComposition(noteId);
      continue;
    }

    if (hasMemoLinkRenameLiveWork(noteId)) {
      const revisions = { ...(message.revisions || {}), [noteId]: result.savedNote.revision };
      mergeMemoLinkRenameIntoLiveDraft(noteId, { ...message, revisions }, message.updatedAt);
      advanceMemoLinkRenameLiveRevision(noteId, result.savedNote.revision);
      continue;
    }
    if (syncCleanMemoLinkRenameSnapshot(noteId, result.savedNote)) rebaseMemoLinkRenameHistory(noteId, message);
    return;
  }
}

function queueMemoLinkRenameSyncNote(noteId, message) {
  const previous = memoLinkRenameSyncNoteTails.get(noteId) || Promise.resolve();
  const task = previous.catch(() => undefined).then(() => reconcileMemoLinkRenameSyncNote(noteId, message));
  memoLinkRenameSyncNoteTails.set(noteId, task);
  void task.finally(() => {
    if (memoLinkRenameSyncNoteTails.get(noteId) === task) memoLinkRenameSyncNoteTails.delete(noteId);
  }).catch(() => undefined);
  return task;
}

function applyMemoLinkRenameSync(message) {
  if (message?.type !== "memo-link-renamed" || !message.renameId) return Promise.resolve();
  if (processedMemoLinkRenameSyncIds.has(message.renameId)) return Promise.resolve();
  const existingIntent = memoLinkRenameSyncIntents.get(message.renameId);
  if (existingIntent) return existingIntent.promise;
  const resolvedSourceNoteIds = [...new Set(message.resolvedSourceNoteIds || [])].filter(Boolean);
  const normalizedMessage = { ...message, resolvedSourceNoteIds };
  if (memoLinkRenameSyncTouchesComposition(normalizedMessage)) {
    pendingMemoLinkRenameSyncs.set(message.renameId, message);
    return Promise.resolve();
  }

  if (resolvedSourceNoteIds.includes(currentId)) {
    const incomingUpdatedAt = timestampValue(message.updatedAt) ?? Date.now();
    pendingMemoSync = {
      memoId: currentId,
      updatedAt: Math.max(timestampValue(pendingMemoSync?.updatedAt) ?? 0, incomingUpdatedAt)
    };
    renderMemoSyncNotice();
  }
  const pendingNoteIds = new Set(memoLinkRenameSyncNoteIds(normalizedMessage));
  const intent = { message: normalizedMessage, pendingNoteIds, promise: null };
  intent.promise = Promise.all([...pendingNoteIds].map((noteId) => (
    queueMemoLinkRenameSyncNote(noteId, normalizedMessage).then(() => pendingNoteIds.delete(noteId))
  ))).then(() => {
    if (pendingNoteIds.size) return;
    rememberProcessedMemoLinkRenameSync(message.renameId);
    memoLinkRenameSyncIntents.delete(message.renameId);
  }).catch((error) => {
    memoLinkRenameSyncIntents.delete(message.renameId);
    throw error;
  });
  memoLinkRenameSyncIntents.set(message.renameId, intent);
  return intent.promise;
}

async function flushPendingMemoLinkRenameSyncs(noteId) {
  const messages = [];
  [...pendingMemoLinkRenameSyncs].forEach(([renameId, message]) => {
    if (!memoLinkRenameSyncNoteIds(message).includes(noteId)) return;
    pendingMemoLinkRenameSyncs.delete(renameId);
    messages.push(message);
  });
  for (const message of messages) await applyMemoLinkRenameSync(message);
}

async function refreshMemoFromOtherWindow(message) {
  if (!db || message?.type !== "memo-changed" || !message.memoId) return;
  if (noteSaveFoundation.isTerminal(message.memoId)) return;
  const knownNote = notes.find((item) => item.id === message.memoId);
  const refreshedNotes = await getAllNotes();
  if (noteSaveFoundation.isTerminal(message.memoId)) return;
  notes = refreshedNotes;
  invalidateTermRelationIndex();
  const note = notes.find((item) => item.id === message.memoId);
  const memoLinkResolutionMayHaveChanged = !knownNote
    || !note
    || knownNote.title !== note.title
    || Boolean(knownNote.deletedAt) !== Boolean(note.deletedAt);
  const decision = getMemoSyncDecision({
    message,
    knownUpdatedAt: knownNote?.updatedAt,
    pendingUpdatedAt: pendingMemoSync?.updatedAt,
    note,
    currentId,
    isLocalMemoDirty,
    localDirtyMemoId
  });

  if (decision === "ignore") return;
  if (decision === "unavailable" && isPopoutWindow && message.memoId === popoutMemoId) {
    showPopoutUnavailable();
    return;
  }
  if (decision === "pending" || (decision === "apply" && (isNoteEditorComposing()
      || noteConflictStates.get(currentId)?.compositionConflict))) {
    pendingMemoSync = { memoId: message.memoId, updatedAt: timestampValue(message.updatedAt) ?? Date.now() };
    renderMemoSyncNotice();
    return;
  }
  if (decision === "refresh-list" || !note || note.deletedAt) {
    renderAll();
    if (memoLinkResolutionMayHaveChanged) renderPreview();
    return;
  }

  applyMemoSync(note);
}

function applyMemoSync(note) {
  noteLiveDrafts.delete(note.id);
  registerNoteSaveState(note, { adoptStoredBase: true });
  titleInput.value = note.title;
  editor.value = note.body;
  renderNoteFlagButton(note);
  renderNoteTags(note);
  clearLocalMemoDirty(note.id);
  pendingMemoSync = null;
  renderMemoSyncNotice();
  confirmedSaveRevisions.delete(note.id);
  setSaveStatus("unknown");
  if (normalizeEditorFigureIds()) scheduleSave({ render: false });
  if (isPopoutWindow) {
    renderNoteMeta();
    renderTableBlockEditors();
    globalThis.renderChartBlockEditors?.();
    globalThis.renderGeometryBlockEditors?.();
    document.title = `${note.title} — Memo Nexus`;
    return;
  }
  renderAll();
  renderTableBlockEditors();
  globalThis.renderChartBlockEditors?.();
  globalThis.renderGeometryBlockEditors?.();
  renderPreview();
  if (isPopoutWindow) document.title = `${note.title} — Memo Nexus`;
}

function renderNoteFlagButton(note = currentNote()) {
  if (!noteFlagBtn) return;
  const isFlagged = Boolean(note?.isFlagged);
  const label = isFlagged ? "フラグを外す" : "フラグを付ける";
  noteFlagBtn.classList.toggle("is-flagged", isFlagged);
  noteFlagBtn.setAttribute("aria-pressed", String(isFlagged));
  noteFlagBtn.setAttribute("aria-label", label);
  noteFlagBtn.title = label;
}

function playNoteFlagAnimation(isFlagged) {
  if (!noteFlagBtn) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const icon = noteFlagBtn.querySelector(".note-flag-icon");
  if (!icon) return;
  const nextIcon = icon.cloneNode(true);
  noteFlagAnimationToken += 1;
  nextIcon.dataset.animationToken = String(noteFlagAnimationToken);
  noteFlagBtn.replaceChild(nextIcon, icon);
  const animationClass = isFlagged ? "flag-rises" : "flag-returns";
  void nextIcon.offsetWidth;
  nextIcon.classList.add(animationClass);
  nextIcon.addEventListener("animationend", (event) => {
    if (event.target === nextIcon) nextIcon.classList.remove(animationClass);
  }, { once: true });
}

async function toggleCurrentNoteFlag() {
  const note = currentNote();
  if (!note) return;
  const noteId = note.id;
  note.isFlagged = !note.isFlagged;
  markLocalMemoDirty(note);
  await enqueueNoteSave(noteId);
  if (currentId === noteId) {
    renderNoteFlagButton(currentNote());
    if (isPopoutWindow) renderNoteMeta(); else renderAll();
  } else if (!isPopoutWindow) {
    renderList();
  }
}

function notifyPermanentDelete(phase, memoIds, tombstone) {
  memoSyncChannel?.postMessage({
    type: `memo-permanent-delete-${phase}`,
    memoIds: [...new Set(memoIds || [])].filter(Boolean),
    deletionId: tombstone.deletionId,
    deletedAt: tombstone.deletedAt
  });
}

function cleanupPermanentlyDeletedMemos(memoIds, tombstone = {}, options = {}) {
  const key = [...new Set(memoIds || [])].filter(Boolean).sort().join("\n");
  if (!key) return Promise.resolve();
  if (permanentDeletionCleanupTasks.has(key)) return permanentDeletionCleanupTasks.get(key);
  const task = performPermanentDeletionCleanup(key.split("\n"), tombstone, options)
    .finally(() => permanentDeletionCleanupTasks.delete(key));
  permanentDeletionCleanupTasks.set(key, task);
  return task;
}

async function preservePermanentlyDeletedDraft(note, base, requestId) {
  try {
    const recovery = await noteConflictStore.preserveDeletedDraft({ database: db, note: cloneNoteSnapshot(note), base,
      requestId, ownerId: noteConflictOwnerId });
    failedDeletedDraftRecoveries.delete(requestId);
    if (!deletedDraftSelection || deletedDraftSelection.preserved || deletedDraftSelection.recovery.draft.requestId === requestId) {
      deletedDraftSelection = { recovery, preserved: true };
    }
    return true;
  } catch (error) {
    const recovery = error.recovery || noteConflictStore.conflictRecords(note, base, null, requestId, noteConflictOwnerId);
    deletedDraftSelection = { recovery, preserved: false };
    failedDeletedDraftRecoveries.set(requestId, deletedDraftSelection);
    setSaveStatus("preservation-error");
    setSaveStatusNotice("完全削除されたメモの原稿を保全できませんでした。このタブを閉じず、原稿全文を書き出してください。");
    return false;
  }
}

async function preserveDeletedMirror(draft, rawDraft) {
  const mirrorId = /^[a-f0-9-]{36}$/i.test(draft.conflictRequestId) ? `deleted-${draft.conflictRequestId}` : crypto.randomUUID();
  if (!await preservePermanentlyDeletedDraft(draft, draft.conflictBase, mirrorId)) return false;
  try {
    if (localStorage.getItem(DRAFT_STORAGE_KEY) === rawDraft) localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch (error) { console.warn("Draft mirror removal failed", error); }
  return true;
}

async function performPermanentDeletionCleanup(memoIds, tombstone = {}, { showNotice = true } = {}) {
  const ids = [...new Set(memoIds || [])].filter(Boolean);
  if (!ids.length) return;
  noteSaveFoundation.beginExternalTerminalDelete(ids, tombstone);
  const activeId = currentId;
  const candidates = new Map();
  ids.forEach((noteId) => {
    clearScheduledNoteSave(noteId);
    globalThis.MemoNexusDraftMirrorScheduler?.cancelNote(noteId);
    globalThis.MemoNexusTypingDerivedUiScheduler?.cancelNote(noteId);
    if (typingPerformanceEnabled) typingPerformance.discardNote(noteId);
    const live = noteForSave(noteId);
    if (!live) return;
    const editorChanged = noteId === activeId && !isNoteEditorComposing(noteId)
      && (live.body !== editor.value || live.title !== titleInput.value);
    if (editorChanged) candidates.set(noteId, { ...live, body: editor.value, title: titleInput.value });
    else if (noteLiveDrafts.has(noteId) || noteSaveFoundation.isDirty(noteId)) candidates.set(noteId, cloneNoteSnapshot(live));
  });
  if (ids.includes(activeId)) { editor.readOnly = true; titleInput.readOnly = true; }

  let rawMirror, mirror;
  try {
    rawMirror = localStorage.getItem(DRAFT_STORAGE_KEY);
    mirror = JSON.parse(rawMirror || "null");
  } catch (error) { console.warn("Draft mirror read failed", error); }
  if (isRetiredDraftMirror(mirror)) mirror = null;

  let preservationFailed = false;
  for (const [noteId, draft] of candidates) {
    if (mirror?.id === noteId && mirror.title === draft.title && mirror.body === draft.body) continue;
    const requestId = `deleted-live-${noteConflictAttemptId(draft)}`;
    if (!await preservePermanentlyDeletedDraft(draft, noteSaveBases.get(noteId), requestId)) preservationFailed = true;
  }
  if (ids.includes(mirror?.id) && typeof mirror.body === "string" && typeof mirror.title === "string"
    && !await preserveDeletedMirror(mirror, rawMirror)) preservationFailed = true;

  noteSaveFoundation.finishPermanentDeletion(ids, tombstone);
  if (preservationFailed) {
    if (await renderNoteConflictUi() && isPopoutWindow) editorCard.hidden = false;
    return;
  }
  ids.forEach((noteId) => {
    noteLiveDrafts.delete(noteId);
    noteSaveBeforeBodies.delete(noteId);
    noteSaveUiChanges.delete(noteId);
    memoLinkRenameSaveTasks.delete(noteId);
    selectedMemoIds.delete(noteId);
  });
  notes = db ? await getAllNotes() : notes.filter((note) => !ids.includes(note.id));
  invalidateTermRelationIndex();
  if (ids.includes(currentId)) {
    if (isPopoutWindow) {
      showPopoutUnavailable();
      if (await renderNoteConflictUi()) editorCard.hidden = false;
    } else {
      let next = activeNotes()[0];
      if (!next) {
        next = await createNote("新規メモ", "");
        notes = await getAllNotes();
      }
      openNote(next.id);
    }
  }
  if (!isPopoutWindow) renderAll();
  if (showNotice) setSaveStatusNotice("完全削除済みのメモを画面から除外しました");
}

async function handleMemoSyncMessage(message) {
  if (!message || startupRecoveryActive) return;
  if (message.type === "memo-link-renamed") {
    await applyMemoLinkRenameSync(message);
    return;
  }
  if (message.type === "memo-permanent-delete-started") {
    noteSaveFoundation.beginExternalTerminalDelete(message.memoIds, message);
    message.memoIds?.forEach(clearScheduledNoteSave);
    message.memoIds?.forEach((noteId) => {
      globalThis.MemoNexusTypingDerivedUiScheduler?.cancelNote(noteId);
      if (typingPerformanceEnabled) typingPerformance.discardNote(noteId);
    });
    if (message.memoIds?.includes(currentId)) setSaveStatusNotice("別のウィンドウで完全削除中です...");
    return;
  }
  if (message.type === "memo-permanent-delete-completed") {
    await cleanupPermanentlyDeletedMemos(message.memoIds, message);
    return;
  }
  if (message.type === "memo-permanent-delete-aborted") {
    noteSaveFoundation.abortExternalTerminalDelete(message.memoIds, message.deletionId);
    if (message.memoIds?.includes(currentId)) setSaveStatusNotice("完全削除は中止されました");
    return;
  }
  await refreshMemoFromOtherWindow(message);
}

function renderMemoSyncNotice() {
  // 同期の保留状態は従来どおり維持し、タイトル上の補足表示は行わない。
  refreshNoteConflictUi();
}

function loadPendingMemoSync() {
  if (!pendingMemoSync || pendingMemoSync.memoId !== currentId || isNoteEditorComposing()) return;
  const note = notes.find((item) => item.id === currentId);
  if (!note || note.deletedAt) {
    if (isPopoutWindow) showPopoutUnavailable();
    return;
  }
  applyMemoSync(note);
}

// 入力のたびに即保存すると重いので、少し待ってから保存する予約をします。
function scheduleSave({ render = true, typingPerformanceMeasurement: performanceMeasurement = null } = {}) {
  if (startupRecoveryActive) return;
  const note = currentNote();
  if (!note || isNoteEditorComposing(note.id) || noteConflictStates.get(note.id)?.compositionConflict) return;
  if (pendingAiTextSelection || aiAssistantState.selectedTextSnapshot) invalidateAiTextSelectionOnEdit();
  if (noteSaveFoundation.isTerminal(note.id)) return;
  const performanceDurations = performanceMeasurement?.durations || null;
  measureTypingPerformanceOperation(performanceDurations, "applyCurrentEditorDraft", () => applyCurrentEditorDraft(note));
  measureTypingPerformanceOperation(performanceDurations, "scheduleDraftMirror", () => scheduleDraftMirror(note));
  measureTypingPerformanceOperation(performanceDurations, "scheduleSaveTimer", () => {
    clearTimeout(saveTimer);
    scheduledSaveNoteId = note.id;
  });
  measureTypingPerformanceOperation(performanceDurations, "setSaveStatus", () => setSaveStatus("editing"));
  const noteId = note.id;
  measureTypingPerformanceOperation(performanceDurations, "scheduleSaveTimer", () => {
    saveTimer = setTimeout(() => {
      saveTimer = null;
      scheduledSaveNoteId = null;
      enqueueNoteSave(noteId).catch((error) => { if (!error?.conflictDetected) console.error("Scheduled save failed", error); });
    }, 280);
  });
  measureTypingPerformanceOperation(performanceDurations, "scheduleDerivedUi", () => {
    if (render) {
      globalThis.MemoNexusTypingDerivedUiScheduler?.schedule(note.id, note.revision);
    } else {
      // 構造化編集UIは同期維持し、Markdownカードを含む派生UIは最新revisionの末尾1回へ集約します。
      const scheduler = globalThis.MemoNexusTypingDerivedUiScheduler;
      if (scheduler) scheduler.scheduleAuxiliary(note.id, note.revision);
      else renderTypingDerivedUiAfterStructuredEdit(note.id, note.revision);
    }
  });
  measureTypingPerformanceOperation(performanceDurations, "updateUndoButton", updateUndoButton);
  if (performanceMeasurement) {
    performanceMeasurement.derived = { noteKey: note.id, revision: note.revision };
  }
}

function renderTypingDerivedUi(noteId, revision, requestType = "full") {
  if (requestType === "auxiliary") {
    return renderTypingDerivedUiAfterStructuredEdit(noteId, revision);
  }
  const note = currentNote();
  if (noteId !== currentId || noteSaveFoundation.isTerminal(noteId)) return false;
  if (!note || normalizeNoteRevision(note.revision) !== normalizeNoteRevision(revision)) return false;
  const shouldMeasure = typingPerformanceEnabled
    && typingPerformance.shouldMeasureDerived(noteId, revision, "full");
  const performanceDurations = shouldMeasure ? {} : null;
  const totalStartedAt = shouldMeasure ? typingPerformance.start() : null;
  measureTypingPerformanceOperation(performanceDurations, "invalidateTermRelationIndex", invalidateTermRelationIndex);
  measureTypingPerformanceOperation(performanceDurations, "renderMemoListPanel", renderMemoListPanel);
  measureTypingPerformanceOperation(performanceDurations, "renderPreview", renderPreview);
  measureTypingPerformanceOperation(performanceDurations, "renderRelated", renderRelated);
  measureTypingPerformanceOperation(performanceDurations, "renderTextStats", renderTextStats);
  measureTypingPerformanceOperation(performanceDurations, "renderTableBlockEditors", renderTableBlockEditors);
  measureTypingPerformanceOperation(performanceDurations, "renderChartBlockEditors", () => globalThis.renderChartBlockEditors?.());
  measureTypingPerformanceOperation(performanceDurations, "renderGeometryBlockEditors", renderGeometryBlockEditors);
  measureTypingPerformanceOperation(performanceDurations, "updateAiTargetPreview", updateAiTargetPreview);
  if (shouldMeasure) {
    const totalDuration = typingPerformance.elapsed(totalStartedAt);
    typingPerformance.recordDerivedSample({
      noteKey: noteId,
      revision,
      renderType: "full",
      durations: performanceDurations,
      totalDuration,
      attributesFactory: typingPerformanceAttributes
    });
  }
  return true;
}

function renderTypingDerivedUiAfterStructuredEdit(noteId, revision) {
  const note = currentNote();
  if (noteId !== currentId || noteSaveFoundation.isTerminal(noteId)) return false;
  if (!note || normalizeNoteRevision(note.revision) !== normalizeNoteRevision(revision)) return false;
  const shouldMeasure = typingPerformanceEnabled
    && typingPerformance.shouldMeasureDerived(noteId, revision, "auxiliary");
  const performanceDurations = shouldMeasure ? {} : null;
  const totalStartedAt = shouldMeasure ? typingPerformance.start() : null;
  measureTypingPerformanceOperation(performanceDurations, "invalidateTermRelationIndex", invalidateTermRelationIndex);
  measureTypingPerformanceOperation(performanceDurations, "renderMemoListPanel", renderMemoListPanel);
  measureTypingPerformanceOperation(performanceDurations, "renderPreview", renderPreview);
  measureTypingPerformanceOperation(performanceDurations, "renderRelated", renderRelated);
  measureTypingPerformanceOperation(performanceDurations, "renderTextStats", renderTextStats);
  measureTypingPerformanceOperation(performanceDurations, "updateAiTargetPreview", updateAiTargetPreview);
  if (shouldMeasure) {
    const totalDuration = typingPerformance.elapsed(totalStartedAt);
    typingPerformance.recordDerivedSample({
      noteKey: noteId,
      revision,
      renderType: "auxiliary",
      durations: performanceDurations,
      totalDuration,
      attributesFactory: typingPerformanceAttributes
    });
  }
  return true;
}

function captureUndoSnapshot(event) {
  // An IME update is not an undoable document edit. The pre-composition
  // snapshot is published to history only when the final value changes.
  if (event?.isComposing || isNoteEditorComposing()) return;
  if (completedComposition) {
    if (completedComposition.noteId === currentId && isExplicitCompositionCompletionInput(event)) return;
    const field = event?.target === titleInput ? "title" : event?.target === editor ? "body" : null;
    if (event?.inputType === "insertText" && completedComposition.noteId === currentId
        && completedComposition.fields.includes(field)) {
      const input = field === "title" ? titleInput : editor;
      completedComposition.genericBefore = {
        field, value: input.value, start: input.selectionStart, end: input.selectionEnd, data: event.data
      };
    } else {
      completedComposition = null;
    }
  }
  const performanceContext = typingPerformanceEnabled ? typingPerformanceContextFromEvent(event) : null;
  const performanceToken = typingPerformanceEnabled
    ? (event?.typingPerformanceToken ?? (performanceContext ? typingPerformance.beginInput(performanceContext) : null))
    : null;
  const performanceStartedAt = performanceToken !== null ? typingPerformance.start() : null;
  try {
    if (!currentId) return;
    redoStack = redoStack.filter((snapshot) => snapshot.noteId !== currentId);
    updateUndoButton();

    const now = Date.now();
    const force = shouldForceUndoSnapshot(event && event.inputType);
    if (!force && now - lastUndoSnapshotAt < UNDO_INPUT_INTERVAL_MS) return;

    pushUndoSnapshot({
      noteId: currentId,
      title: titleInput.value,
      body: editor.value,
      savedAt: now
    });
  } finally {
    if (performanceToken !== null) {
      typingPerformance.addInputDuration(
        performanceToken,
        "captureUndoSnapshot",
        typingPerformance.elapsed(performanceStartedAt)
      );
    }
  }
}

function handleTitleTypingInput(event) {
  if (event?.isComposing || isNoteEditorComposing()) return;
  if (handleCompletedCompositionInput("title", event)) return;
  const performanceMeasurement = createTypingPerformanceMeasurement("title", event);
  const performanceStartedAt = performanceMeasurement ? typingPerformance.start() : null;
  scheduleSave({ typingPerformanceMeasurement: performanceMeasurement });
  if (performanceMeasurement) {
    const totalDuration = typingPerformance.elapsed(performanceStartedAt);
    completeTypingPerformanceMeasurement(performanceMeasurement, totalDuration, "full");
  }
}

function handleEditorTypingInput(event) {
  if (event?.isComposing || isNoteEditorComposing()) return;
  if (handleCompletedCompositionInput("body", event)) return;
  const performanceMeasurement = createTypingPerformanceMeasurement("body", event);
  const performanceStartedAt = performanceMeasurement ? typingPerformance.start() : null;
  resetEditorCaretIdle();
  // The input event runs after the browser inserts pasted/dropped text.
  if (event?.inputType === "insertFromPaste" || event?.inputType === "insertFromDrop") normalizeEditorFigureIds();
  scheduleSave({ typingPerformanceMeasurement: performanceMeasurement });
  if (performanceMeasurement) {
    const totalDuration = typingPerformance.elapsed(performanceStartedAt);
    completeTypingPerformanceMeasurement(performanceMeasurement, totalDuration, "full");
  }
}

function shouldForceUndoSnapshot(inputType) {
  return [
    "deleteContentBackward",
    "deleteContentForward",
    "deleteByCut",
    "insertFromPaste",
    "insertFromDrop"
  ].includes(inputType);
}

function pushUndoSnapshot(snapshot) {
  const previous = undoStack[undoStack.length - 1];
  if (
    previous &&
    previous.noteId === snapshot.noteId &&
    previous.title === snapshot.title &&
    previous.body === snapshot.body
  ) {
    lastUndoSnapshotAt = snapshot.savedAt;
    return;
  }

  undoStack.push(snapshot);
  if (undoStack.length > UNDO_LIMIT) {
    undoStack = undoStack.slice(undoStack.length - UNDO_LIMIT);
  }
  lastUndoSnapshotAt = snapshot.savedAt;
  updateUndoButton();
}

function undoLastEdit() {
  if (editor.readOnly || isNoteEditorComposing()) return false;
  completedComposition = null;
  if (!currentId) return;

  const index = undoStack.map((snapshot) => snapshot.noteId).lastIndexOf(currentId);
  if (index === -1) {
    updateUndoButton();
    return;
  }

  redoStack.push({ noteId: currentId, title: titleInput.value, body: editor.value, savedAt: Date.now() });
  if (redoStack.length > UNDO_LIMIT) redoStack = redoStack.slice(-UNDO_LIMIT);
  const [snapshot] = undoStack.splice(index, 1);
  titleInput.value = snapshot.title;
  editor.value = snapshot.body;
  normalizeEditorFigureIds();
  lastUndoSnapshotAt = 0;
  renderTableBlockEditors();
  globalThis.renderGeometryBlockEditors?.();
  scheduleSave();
  renderNoteMeta();
  updateUndoButton();
}

function redoLastEdit() {
  if (editor.readOnly || isNoteEditorComposing()) return false;
  completedComposition = null;
  if (!currentId) return;
  const index = redoStack.map((snapshot) => snapshot.noteId).lastIndexOf(currentId);
  if (index === -1) return;
  const [snapshot] = redoStack.splice(index, 1);
  pushUndoSnapshot({ noteId: currentId, title: titleInput.value, body: editor.value, savedAt: Date.now() });
  titleInput.value = snapshot.title;
  editor.value = snapshot.body;
  normalizeEditorFigureIds();
  lastUndoSnapshotAt = 0;
  renderTableBlockEditors();
  globalThis.renderChartBlockEditors?.();
  globalThis.renderGeometryBlockEditors?.();
  scheduleSave();
  renderNoteMeta();
  updateUndoButton();
}

function updateUndoButton() {
  if (redoBtn) redoBtn.disabled = !currentId || !redoStack.some((snapshot) => snapshot.noteId === currentId);
  if (!undoBtn) return;
  undoBtn.disabled = !currentId || !undoStack.some((snapshot) => snapshot.noteId === currentId);
}

// 遅延保存の予約を解除し、現在の入力内容をすぐに保存します。
async function flushSave() {
  const note = currentNote();
  if (!note) return;
  applyCurrentEditorDraft(note);
  await flushScheduledNoteSave(note.id);
}

// 現在のDOMから同期的にsnapshotを確定し、共通保存基盤へ渡す薄い入口です。
async function saveCurrentNote() {
  if (startupRecoveryActive) return;
  const note = currentNote();
  if (!note) return;
  applyCurrentEditorDraft(note);
  return flushScheduledNoteSave(note.id);
}

async function deleteCurrentNote() {
  const note = currentNote();
  if (!note) return;

  if (note.deletedAt) {
    await permanentlyDeleteMemos([note.id]);
    return;
  }

  const confirmed = confirm(`「${note.title}」をゴミ箱へ移動しますか？`);
  if (!confirmed) return;
  if (typeof setMobileWritingMode === "function") setMobileWritingMode(false);
  globalThis.MemoNexusTypingDerivedUiScheduler?.cancelNote(note.id);
  if (typingPerformanceEnabled) typingPerformance.discardNote(note.id);

  const normalBefore = activeNotes();
  const currentIndex = normalBefore.findIndex((item) => item.id === note.id);
  deletedNoteSnapshot = { id: note.id };
  setSaveStatusNotice("削除中...");

  await mutateNotesAtomically([note.id], (target) => {
    target.deletedAt = new Date().toISOString();
    target.updatedAt = Date.now();
  }, undefined, { invalidateTermRelations: false, render: "none" });
  removeDraftMirrorForNote(note.id, { committedOnly: true });
  invalidateTermRelationIndex();

  if (!activeNotes().length) {
    const nextNote = await createNote("新規メモ", "");
    notes = await getAllNotes();
    renderAll();
    openNote(nextNote.id);
    showDeleteUndoMessage(note);
    return;
  }

  const normalAfter = activeNotes();
  const nextNote = normalAfter[Math.min(currentIndex, normalAfter.length - 1)] || normalAfter[0];
  renderAll();
  openNote(nextNote.id);
  showDeleteUndoMessage(note);
}

function showDeleteUndoMessage(note) {
  if (!deleteUndoNotice || !note) return;

  deleteUndoNotice.hidden = false;
  deleteUndoNotice.innerHTML = `
    <span>削除しました。</span>
    <button id="restoreDeletedNoteBtn" type="button">元に戻す</button>
    <button id="closeDeleteUndoNoticeBtn" class="delete-undo-close" type="button" title="閉じる">×</button>
  `;

  const restoreButton = $("restoreDeletedNoteBtn");
  if (restoreButton) {
    restoreButton.addEventListener("click", () => {
      restoreDeletedNote().catch((error) => {
        console.error("Delete undo failed", error);
        setSaveStatus("error");
      });
    });
  }

  const closeButton = $("closeDeleteUndoNoticeBtn");
  if (closeButton) {
    closeButton.addEventListener("click", clearDeleteUndoMessage);
  }
}

async function restoreDeletedNote() {
  if (!deletedNoteSnapshot) return;

  const id = deletedNoteSnapshot.id;
  const existing = notes.find((note) => note.id === id);
  if (!existing) return;
  await mutateNotesAtomically([id], (note) => {
    note.collectionId = collectionExists(note.collectionId) ? note.collectionId : UNCLASSIFIED_COLLECTION_ID;
    note.deletedAt = null;
    note.updatedAt = Date.now();
  }, undefined, { invalidateTermRelations: false, render: "none" });
  invalidateTermRelationIndex();

  clearDeleteUndoMessage();
  renderAll();
  openNote(existing.id);
}

function clearDeleteUndoMessage() {
  deletedNoteSnapshot = null;
  if (!deleteUndoNotice) return;
  deleteUndoNotice.hidden = true;
  deleteUndoNotice.innerHTML = "";
}

// タイトル欄が空のとき、本文の最初の空でない行をタイトル候補にします。
// 先頭のMarkdown見出し記号やWikiリンク記号は、タイトルとして読みやすい形に整えます。
function titleFromBody(body) {
  const firstLine = String(body).replace(/^<!-- memo-nexus:sources-v1:[0-9a-f]+ -->\r?\n?/gmi, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);

  if (!firstLine) return "";

  return firstLine
    .replace(/^#+\s*/, "")
    .replace(/\[\[\* +([^\]]+)\]\]/g, (_, title) => title.trim())
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .slice(0, 60)
    .trim();
}

function stripLinkMarkupForText(text) {
  return String(text || "")
    .replace(/\[\[\* +([^\]]+)\]\]/g, (_, title) => title.trim())
    .replace(/\[\[([^\]]+)\]\]/g, "$1");
}

// 右側のカード表示を更新します。本文中の[[名前]]はクリック可能なリンクに変換します。
function renderPreview() {
  closeChartTooltip();
  const renderGeneration = ++mermaidRenderGeneration;
  const note = currentNote();
  if (!note) {
    preview.innerHTML = "";
    renderLinkList();
    renderLinkStats();
    return;
  }

  const body = (note.id === currentId ? editor.value : note.body);
  previewAutomaticTerms = currentTermRelationIndex().byNoteId.get(note.id)?.automaticTerms || [];
  checklistRenderIndex = 0;
  preview.innerHTML = renderPreviewHtml(body, note.id, renderGeneration);
  if (document.body.classList.contains("report-preview-mode")) applyReportNumbering(preview);
  hydrateGeometryPreviews();
  hydrateMathExpressions();
  hydrateInlineAttachmentImages();
  bindImageBlockControls();
  bindTimelineControls();
  bindChartBlockControls();
  hydrateExplanationCards(note, body);
  bindChecklistControls(note);

  preview.querySelectorAll(".term-wiki-link").forEach((button) => {
    button.addEventListener("click", () => openOrCreateLinkedNote(button.dataset.title));
  });
  preview.querySelectorAll(".memo-link").forEach((button) => {
    button.addEventListener("click", () => openResolvedMemoLink(button.dataset.noteId, button.dataset.memoLinkStatus, button.dataset.title));
  });
  highlightCodeBlocks();
  void renderMermaidDiagrams(preview, renderGeneration);
  renderLinkList();
  renderLinkStats();
  if (document.body.classList.contains("report-preview-mode")) setReportPreviewControlsReadOnly(true);
}

function commitSourceBody(nextBody) {
  if (editor.readOnly) return false;
  if (!currentNote() || nextBody === editor.value) return;
  pushUndoSnapshot({ noteId: currentId, title: titleInput.value, body: editor.value, savedAt: Date.now() });
  redoStack = [];
  editor.value = nextBody;
  normalizeEditorFigureIds();
  scheduleSave();
  renderPreview();
  updateUndoButton();
}

function commitSourceCitation(sourceId, body = editor.value) {
  if (sourceStorageEditingBlocked()) return;
  const result = insertSourceCitation(body, sourceId, sourceInsertRange);
  if (!result) return;
  commitSourceBody(result.body);
  editor.setSelectionRange(result.caret, result.caret);
  sourceDialog.close();
  editor.focus();
}

function sourceStorageEditingBlocked() {
  if (!parseSourceDocument(editor.value).sourceStorageConflict) return false;
  sourceStatus.textContent = "未完のコード囲み内のSourceマーカーは、コード例か旧保存情報か判別できません。本文と保存情報を保護するため出典の変更を停止しました。旧保存情報と確認できる場合はマーカーをコード囲みの前へ移してください。";
  return true;
}

function renderSourceList() {
  sourceList.replaceChildren();
  const sources = parseSourceDocument(editor.value).sources;
  sourceStorageEditingBlocked();
  if (!sources.length) {
    const empty = document.createElement("p");
    empty.textContent = "登録された出典はありません。";
    sourceList.append(empty);
  }
  sources.forEach((source) => {
    const row = document.createElement("div");
    row.className = "source-list-item";
    const label = document.createElement("span");
    label.textContent = sourceDisplayLabel(source);
    const insert = document.createElement("button");
    insert.type = "button";
    insert.textContent = "引用を挿入";
    insert.addEventListener("click", () => {
      if (sourceDialog.dataset.noteId !== currentId) return;
      commitSourceCitation(source.id);
    });
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = "編集";
    edit.addEventListener("click", () => {
      editingSourceId = source.id;
      for (const key of ["title", "author", "publisher", "date", "url", "accessedAt", "page", "sourceType"]) sourceForm.elements.namedItem(key).value = source[key];
      $("sourceFormTitle").textContent = "出典を編集";
      sourceForm.elements.namedItem("title").focus();
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "削除";
    remove.addEventListener("click", () => {
      if (sourceDialog.dataset.noteId !== currentId || currentNote()?.deletedAt) return;
      if (sourceStorageEditingBlocked()) return;
      if (extractCitations(editor.value).includes(source.id)) {
        sourceStatus.textContent = "このSourceは本文・Figure／Comparison・Table・Chart・Timeline・Diagramのいずれかから参照されています。引用を解除してから出典を削除してください。";
        return;
      }
      commitSourceBody(withSources(editor.value, parseSourceDocument(editor.value).sources.filter((item) => item.id !== source.id)));
      resetSourceForm();
      renderSourceList();
      sourceStatus.textContent = "出典を削除しました。";
    });
    row.append(label, insert, edit, remove);
    sourceList.append(row);
  });
}

function resetSourceForm() {
  editingSourceId = null;
  sourceForm.reset();
  $("sourceFormTitle").textContent = "出典を追加";
}

function openSourceDialog() {
  if (!currentNote()) return;
  sourceInsertRange = sourceSelectionFromRaw(editor.value, editor.selectionStart, editor.selectionEnd);
  sourceDialog.dataset.noteId = currentId;
  resetSourceForm();
  sourceStatus.textContent = "";
  renderSourceList();
  sourceDialog.showModal();
}

function saveSourceFromForm(event) {
  event.preventDefault();
  if (rejectConflictEditing()) return;
  if (sourceDialog.dataset.noteId !== currentId) return;
  if (sourceStorageEditingBlocked()) return;
  const sources = parseSourceDocument(editor.value).sources;
  const values = Object.fromEntries(["title", "author", "publisher", "date", "url", "accessedAt", "page", "sourceType"]
    .map((key) => [key, sourceForm.elements.namedItem(key).value]));
  if (!Object.values(values).some((value) => value.trim())) {
    sourceStatus.textContent = "少なくとも1項目を入力してください。";
    return;
  }
  const id = editingSourceId || `source-${crypto.randomUUID()}`;
  const next = editingSourceId
    ? sources.map((source) => source.id === id ? { id, ...values } : source)
    : [...sources, { id, ...values }];
  const nextBody = withSources(editor.value, next);
  if (event.submitter?.id === "saveAndInsertSourceBtn") {
    commitSourceCitation(id, nextBody);
    return;
  }
  commitSourceBody(nextBody);
  resetSourceForm();
  renderSourceList();
  sourceStatus.textContent = "出典を保存しました。本文に表示するには、登録した出典の「引用を挿入」を選択してください。";
}

// Display projection only: numbering follows rendered order, never canonical storage.
function applyReportNumbering(root) {
  const numbers = new Map();
  const counts = { figure: 0, table: 0 };
  root.querySelectorAll("[data-report-kind]").forEach(element => {
    if (element.parentElement.closest("[data-report-kind]")) return;
    const kind = element.dataset.reportKind;
    const key = kind + ":" + element.dataset.reportKey;
    if (!numbers.has(key)) numbers.set(key, ++counts[kind]);
    const label = (kind === "table" ? "表" : "図") + numbers.get(key);
    element.dataset.reportNumber = label;
    let caption = element.querySelector(":scope > figcaption");
    if (!caption) caption = document.createElement("figcaption");
    caption.classList.add("report-caption");
    if (element.dataset.reportEmptyCaption === "true") caption.textContent = element.dataset.reportSeriesCaption || "";
    const number = document.createElement("span");
    number.className = "report-number";
    number.textContent = label;
    caption.prepend(number, ...(caption.textContent.trim() ? [document.createTextNode(" ")] : []));
    if (kind === "table") element.prepend(caption);
    else if (element.classList.contains("image-block")) {
      element.querySelector(".image-block-media").after(caption);
      let after = caption;
      element.querySelectorAll(".image-block-item").forEach((item, index) => {
        const source = document.createElement("div");
        source.className = "report-image-source";
        source.append(...item.querySelectorAll(":scope > .figure-metadata, :scope > .content-citations"));
        if (!source.childElementCount) return;
        if (element.classList.contains("image-comparison")) {
          const sublabel = document.createElement("span");
          sublabel.className = "report-number";
          sublabel.textContent = label + "(" + String.fromCharCode(97 + index) + ")";
          source.prepend(sublabel);
        }
        after.after(source);
        after = source;
      });
    } else if (element.classList.contains("geometry-preview")) element.querySelector("svg").after(caption);
    else element.insertBefore(caption, element.querySelector(":scope > .content-citations"));
    element.querySelectorAll(".image-block-item").forEach((item, index) => {
      const child = item.querySelector(".image-comparison-label");
      if (!child) return;
      const subnumber = document.createElement("span");
      subnumber.className = "report-number";
      subnumber.textContent = label + "(" + String.fromCharCode(97 + index) + ") ";
      child.prepend(subnumber);
    });
  });
}

function setReportPreviewControlsReadOnly(readOnly) {
  preview.querySelectorAll("button:not(.image-block-open), input, select, textarea").forEach((control) => {
    if (readOnly && !control.disabled) {
      control.dataset.reportPreviewDisabled = "";
      control.disabled = true;
    } else if (!readOnly && Object.hasOwn(control.dataset, "reportPreviewDisabled")) {
      control.disabled = false;
      delete control.dataset.reportPreviewDisabled;
    }
  });
}

function openReportPreview(event) {
  if (!currentNote() || document.body.classList.contains("report-preview-mode")) return;
  reportPreviewOrigin = event.currentTarget;
  reportPreviewTitle.textContent = titleInput.value.trim() || "無題メモ";
  reportPreviewHeading.hidden = false;
  document.body.classList.add("report-preview-mode");
  renderPreview();
  previewCard.setAttribute("aria-labelledby", "reportPreviewTitle");
  updateResponsiveLayoutUi();
  setReportPreviewControlsReadOnly(true);
  previewCard.scrollTop = 0;
  preview.scrollTop = 0;
  reportPreviewTitle.focus();
}

function closeReportPreview() {
  if (reportPrintState) return;
  if (!document.body.classList.contains("report-preview-mode")) return;
  document.body.classList.remove("report-preview-mode");
  reportPreviewHeading.hidden = true;
  previewCard.removeAttribute("aria-labelledby");
  setReportPreviewControlsReadOnly(false);
  renderPreview();
  updateResponsiveLayoutUi();
  const origin = reportPreviewOrigin;
  reportPreviewOrigin = null;
  if (origin === reportPreviewMobileBtn && mobileAppMenu) mobileAppMenu.open = true;
  if (origin?.isConnected && origin.getClientRects().length) origin.focus();
  else titleInput.focus();
}

// Print the current shared Preview DOM; never save or construct another document.
function restoreReportPrint() {
  const state = reportPrintState;
  if (!state) return;
  reportPrintState = null;
  document.title = state.title;
  $("reportPrintStyles").media = "print";
  state.styles.forEach(([element, style]) => {
    if (style === null) {
      element.style.cssText = "";
      // Flush Chromium's lazy CSSOM serialization before removing a missing attribute.
      element.getAttribute("style");
      element.removeAttribute("style");
    }
    else element.setAttribute("style", style);
  });
  state.details.forEach(([element, open]) => { element.open = open; });
  state.images.forEach(([element, loading]) => {
    if (loading === null) element.removeAttribute("loading");
    else element.setAttribute("loading", loading);
  });
  previewCard.scrollTop = state.scroll;
  $("reportPrintBtn").disabled = false;
  $("reportPreviewBackBtn").disabled = false;
  $("reportPrintBtn").focus({ preventScroll: true });
}

async function prepareReportPrint() {
  if (reportPrintState || !document.body.classList.contains("report-preview-mode")) return false;
  const state = reportPrintState = { title: document.title, scroll: previewCard.scrollTop,
    styles: [], details: [], images: [] };
  $("reportPrintBtn").disabled = true;
  $("reportPreviewBackBtn").disabled = true;
  $("reportPrintStatus").textContent = "画像・図の描画を確認しています…";
  try {
    const generation = mermaidRenderGeneration;
    await Promise.all([attachmentRenderPromise, mermaidRenderQueue, document.fonts.ready]);
    if (reportPrintState !== state) return false;
    if (document.readyState !== "complete") await new Promise(resolve => window.addEventListener("load", resolve, { once: true }));
    if (reportPrintState !== state) return false;
    if (!$("reportPrintStyles").sheet) throw new Error("印刷用スタイルを読み込めませんでした。ページを再読み込みしてください。");
    if (generation !== mermaidRenderGeneration) throw new Error("表示が更新されました。もう一度実行してください。");
    state.details = [...preview.querySelectorAll("details")].map(element => [element, element.open]);
    state.details.forEach(([element]) => { element.open = true; });
    state.images = [...preview.querySelectorAll("img")].map(element => [element, element.getAttribute("loading")]);
    await Promise.all(state.images.map(async ([element]) => {
      element.loading = "eager";
      await element.decode();
      if (!element.naturalWidth) throw new Error("画像を読み込めませんでした。");
    }));
    if (reportPrintState !== state) return false;
    if (generation !== mermaidRenderGeneration) throw new Error("表示が更新されました。もう一度実行してください。");
    $("reportPrintStyles").media = "all";
    await new Promise(resolve => requestAnimationFrame(resolve));
    await document.fonts.ready;
    if (reportPrintState !== state) return false;
    if (generation !== mermaidRenderGeneration) throw new Error("表示が更新されました。もう一度実行してください。");
    // A4 minus 20 mm on each edge. Leave a little space for rounding/margins.
    const pageHeight = 257 * 96 / 25.4;
    // Chromium can split short metadata despite break-inside on nested blocks.
    // Only page-sized Source panels become atomic; oversized notes still flow.
    preview.querySelectorAll(".report-image-source").forEach(element => {
      if (element.getBoundingClientRect().height + 4 <= pageHeight) {
        state.styles.push([element, element.getAttribute("style")]);
        element.style.display = "inline-block";
        element.style.width = "100%";
      }
    });
    const atomic = ".image-block, .chart-block, .geometry-preview, .timeline-item, .mermaid-block, img";
    const blocks = [...preview.querySelectorAll(atomic)].filter(element => !element.parentElement.closest(atomic));
    const fitMedia = (visual, scale) => {
      const box = visual.getBoundingClientRect();
      const owner = visual.closest("figure");
      const alignment = owner?.classList.contains("image-align-left") ? 0
        : owner?.classList.contains("image-align-right") ? 1 : 0.5;
      state.styles.push([visual, visual.getAttribute("style")]);
      visual.style.width = `${box.width}px`;
      visual.style.maxWidth = "none";
      visual.style.zoom = String(scale);
      visual.style.marginLeft = `${box.width * (1 - scale) * alignment / scale}px`;
    };
    blocks.forEach(element => {
      const rect = element.getBoundingClientRect();
      const css = getComputedStyle(element);
      const height = rect.height + parseFloat(css.marginTop) + parseFloat(css.marginBottom);
      let heading = element.previousElementSibling;
      const leading = [];
      // The first Timeline item shares its page with the section's heading/description.
      if (!heading && element.classList.contains("timeline-item")) {
        heading = element.parentElement.previousElementSibling;
        if (heading?.matches(".timeline-description")) {
          leading.push(heading);
          heading = heading.previousElementSibling;
        }
      }
      if (heading?.matches("h1,h2,h3,h4,h5,h6")) leading.push(heading);
      const headingHeight = leading.reduce((total, entry) => {
        const style = getComputedStyle(entry);
        return total + entry.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
      }, 0);
      const available = Math.max(1, pageHeight - headingHeight - 4);
      const media = element.querySelector?.(".image-block-media, .chart-block-scroll, svg");
      // Near-page-size groups or large media with short text can fit without shrinking prose.
      if (media && height > available) {
        const mediaHeight = media.getBoundingClientRect().height;
        const textHeight = height - mediaHeight;
        const scale = (available - textHeight) / mediaHeight;
        if (scale > 0 && scale < 1 && (scale >= 2 / 3
            || (mediaHeight >= available * 2 / 3 && textHeight <= available / 3))) {
          fitMedia(media, scale);
          return;
        }
      }
      // Fit large media as before, but let long text flow at its original size.
      // Reserve at least a third of a page for text before considering whole-group zoom.
      if (height > available && ((media && (media.getBoundingClientRect().height < available * 2 / 3
          || height - media.getBoundingClientRect().height > available / 3))
          || (!media && element.classList.contains("timeline-item")))) {
        state.styles.push([element, element.getAttribute("style")]);
        element.style.breakInside = "auto";
        element.style.display = "block";
        // A long Timeline may contain a Figure; fit only its media, never its prose.
        const visuals = [...element.querySelectorAll(".image-block-media, .chart-block-scroll, .geometry-preview > svg, .mermaid-diagram > svg")];
        visuals.forEach(visual => {
          const box = visual.getBoundingClientRect();
          const owner = visual.closest("figure");
          const caption = owner?.querySelector(":scope > .report-caption");
          const captionHeight = caption ? caption.getBoundingClientRect().height : 0;
          const mediaScale = Math.min(1, Math.max(1, pageHeight - Math.min(captionHeight, pageHeight / 3) - 4) / box.height);
          if (mediaScale < 1) {
            fitMedia(visual, mediaScale);
          }
        });
        // A referenced Figure can itself exceed a page inside a long Timeline.
        // Its grid must also fragment as blocks, retaining atomic media/short Sources.
        element.querySelectorAll(".image-block").forEach(figure => {
          if (figure.getBoundingClientRect().height > pageHeight) {
            state.styles.push([figure, figure.getAttribute("style")]);
            figure.style.breakInside = "auto";
            figure.style.display = "block";
          }
        });
        return;
      }
      const scale = Math.min(1, available / height);
      if (scale < 1) {
        state.styles.push([element, element.getAttribute("style")]);
        element.style.width = `${rect.width}px`;
        element.style.maxWidth = "none";
        element.style.zoom = String(scale);
        const alignment = element.classList.contains("image-align-right") ? 1
          : element.classList.contains("image-align-center") ? 0.5 : 0;
        if (alignment) element.style.marginLeft = `${rect.width * (1 - scale) * alignment / scale}px`;
      }
    });
    preview.querySelectorAll(".table-block").forEach(element => {
      const css = getComputedStyle(element);
      if (element.getBoundingClientRect().height + parseFloat(css.marginTop) + parseFloat(css.marginBottom) + 4 <= pageHeight) {
        state.styles.push([element, element.getAttribute("style")]);
        element.style.breakInside = "avoid-page";
      }
    });
    document.title = safeFileName(titleInput.value.trim() || "無題レポート");
    $("reportPrintStatus").textContent = "印刷画面で「PDFとして保存」を選び、プレビューを確認してください。";
    return true;
  } catch (error) {
    restoreReportPrint();
    $("reportPrintStatus").textContent = `印刷を開始できません: ${error.message || error}`;
    return false;
  }
}

async function printReportPreview() {
  if (!await prepareReportPrint()) return;
  try { window.print(); }
  catch (error) {
    restoreReportPrint();
    $("reportPrintStatus").textContent = `印刷画面を開けません: ${error.message || error}`;
  }
}

// Selection state stays outside the canonical body until the user saves.
function createContentSourceSelector(citationIds, onManage) {
  let selected = window.MemoNexusSourceUtils.normalizeCitationIds(citationIds);
  const fieldset = document.createElement("fieldset");
  fieldset.className = "content-source-selector";
  const legend = document.createElement("legend");
  legend.textContent = "共通Source（複数選択可）";
  fieldset.append(legend);
  const sources = parseSourceDocument(editor.value).sources;
  const byId = new Map(sources.map((source) => [source.id, source]));
  selected.forEach((id) => { if (!byId.has(id)) byId.set(id, { id, title: "未登録Source: " + id }); });
  byId.forEach((source) => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = source.id;
    input.checked = selected.includes(source.id);
    input.addEventListener("change", () => {
      selected = input.checked ? [...selected, source.id] : selected.filter((id) => id !== source.id);
    });
    label.append(input, document.createTextNode(sourceDisplayLabel(source)));
    fieldset.append(label);
  });
  if (!sources.length) {
    const reason = document.createElement("p");
    reason.textContent = "このメモに選択できるSourceがありません。「出典」で登録してから開き直してください。";
    fieldset.append(reason);
  }
  const manage = document.createElement("button");
  manage.type = "button";
  manage.textContent = "編集を取消して出典を管理";
  manage.addEventListener("click", () => { onManage(); openSourceDialog(); });
  fieldset.append(manage);
  return { element: fieldset, values: () => [...selected] };
}

let contentSourceEditState = null;
function openContentSourceEditor(kind, block, snapshotKey = null) {
  if (!block || !currentNote() || currentNote().deletedAt || document.body.classList.contains("report-preview-mode")) return;
  const value = block[kind];
  const selector = createContentSourceSelector(value.citationIds, () => $("contentSourceDialog").close());
  contentSourceEditState = { kind, block, snapshotKey, selector, noteId: currentId, originalBody: editor.value,
    signature: JSON.stringify(value) };
  $("contentSourceDialogTitle").textContent = (kind === "table" ? "Table" : "Chart") + "の共通Source";
  $("contentSourceOptions").replaceChildren(selector.element);
  $("contentSourceStatus").textContent = snapshotKey && chartEditorOriginalCharts.get(snapshotKey)?.deferSave
    ? "未確定のグラフには選択を一時反映します。「入力を確定」で本文へ保存します。" : "保存するまで本文は変更しません。";
  $("contentSourceDialog").showModal();
}
function saveContentSourceEditor() {
  if (rejectConflictEditing()) return;
  const state = contentSourceEditState;
  if (!state || state.noteId !== currentId || state.originalBody !== editor.value || currentNote()?.deletedAt
    || (state.kind === "chart" && JSON.stringify(currentChartBlock(state.block.index, state.block.chart.id, state.snapshotKey)?.chart) !== state.signature)) {
    $("contentSourceStatus").textContent = "メモが更新されました。キャンセルしてSource選択を開き直してください。";
    return;
  }
  const value = { ...state.block[state.kind] };
  const ids = state.selector.values();
  if (JSON.stringify(ids) === JSON.stringify(value.citationIds || [])) { $("contentSourceDialog").close(); return; }
  if (ids.length) value.citationIds = ids;
  else delete value.citationIds;
  if (state.kind === "chart" && chartEditorOriginalCharts.get(state.snapshotKey)?.deferSave) {
    commitChartBlockChange(state.block.index, value.id, value, { snapshotKey: state.snapshotKey, rerenderEditors: true });
  } else {
    const body = state.kind === "table" ? replaceTableBlock(editor.value, state.block, value)
      : replaceChartBlock(editor.value, state.block, value);
    commitSourceBody(body);
    if (state.kind === "chart") {
      updateChartEditorSnapshotCurrent(state.snapshotKey, value, value.id);
      renderChartBlockEditors();
    } else renderTableBlockEditors();
  }
  $("contentSourceDialog").close();
}
$("contentSourceForm").addEventListener("submit", (event) => { event.preventDefault(); saveContentSourceEditor(); });
$("cancelContentSourceBtn").addEventListener("click", () => $("contentSourceDialog").close());
$("closeContentSourceDialogBtn").addEventListener("click", () => $("contentSourceDialog").close());
$("contentSourceDialog").addEventListener("close", () => { contentSourceEditState = null; });

function currentTableBlock(blockIndex, tableId) {
  const blocks = splitTableBlocks(editor.value).filter((segment) => segment.type === "table");
  const block = blocks[Number(blockIndex)];
  return block && block.table.id === tableId ? block : null;
}

function currentGeometryBlock(blockIndex, geometryId) {
  const blocks = splitGeometryBlocks(editor.value).filter((segment) => segment.type === "geometry");
  const block = blocks[Number(blockIndex)];
  return block && block.geometry.id === geometryId ? block : null;
}

function renderGeometryBlockEditors() {
  if (!geometryBlockEditors) return;
  const blocks = splitGeometryBlocks(editor.value).filter((segment) => segment.type === "geometry");
  geometryBlockEditors.replaceChildren();
  geometryBlockEditors.hidden = blocks.length === 0;
  if (!blocks.length) return;
  const heading = document.createElement("div");
  heading.className = "geometry-block-editors-heading";
  heading.textContent = `本文内の図形（${blocks.length}件）`;
  geometryBlockEditors.append(heading);
  blocks.forEach((block, blockIndex) => {
    geometryBlockEditors.append(createGeometryBlockEditor(block.geometry, {
      blockIndex,
      onChange: (nextGeometry) => commitGeometryBlockChange(blockIndex, block.geometry.id, nextGeometry),
      onDelete: () => removeGeometryBlock(blockIndex, block.geometry.id),
      onEditDiagram: () => openDiagramEditor(currentGeometryBlock(blockIndex, block.geometry.id))
    }));
  });
}

function commitGeometryBlockChange(blockIndex, geometryId, nextGeometry) {
  if (editor.readOnly) return false;
  const block = currentGeometryBlock(blockIndex, geometryId);
  if (!block) {
    renderGeometryBlockEditors();
    return false;
  }
  try {
    captureUndoSnapshot({ inputType: "insertText" });
    editor.value = replaceGeometryBlock(editor.value, block, nextGeometry);
    scheduleSave({ render: false });
    return true;
  } catch (error) {
    alert(error.message || String(error));
    renderGeometryBlockEditors();
    return false;
  }
}

function removeGeometryBlock(blockIndex, geometryId) {
  if (editor.readOnly) return false;
  const block = currentGeometryBlock(blockIndex, geometryId);
  if (!block) return;
  captureUndoSnapshot({ inputType: "deleteContentForward" });
  editor.value = replaceGeometryBlock(editor.value, block, null);
  renderGeometryBlockEditors();
  scheduleSave({ render: false });
}

function insertGeometryAtSelection() {
  if (!currentNote() || currentNote().deletedAt) return;
  const geometry = createGeometryBlock();
  const result = insertGeometryBlock(editor.value, editor.selectionStart, editor.selectionEnd, geometry);
  captureUndoSnapshot({ inputType: "insertText" });
  editor.value = result.value;
  editor.setSelectionRange(result.selectionStart, result.selectionEnd);
  renderGeometryBlockEditors();
  scheduleSave({ render: false });
  requestAnimationFrame(() => geometryBlockEditors?.querySelector(`.geometry-block-editor[data-geometry-id="${CSS.escape(geometry.id)}"]`)?.focus({ preventScroll: true }));
}

function tableEditorButton(label, action, danger = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.dataset.tableAction = action;
  if (danger) button.classList.add("danger-button");
  return button;
}

function tableAxisSelection(tableId) {
  return tableAxisSelections.get(tableId) || null;
}

function tableColumnAlignment(table, columnIndex) {
  const alignment = Array.isArray(table.alignments) ? table.alignments[columnIndex] : null;
  return ["left", "center", "right"].includes(alignment) ? alignment : "";
}

function tableAxisSelector(type, index, label, selected) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "table-axis-selector";
  button.textContent = label;
  button.dataset.tableAxis = type;
  button.dataset.tableAxisIndex = String(index);
  button.setAttribute("aria-pressed", String(selected));
  button.setAttribute("aria-label", type === "row" ? `${label}行目を選択` : `${label}列を選択`);
  return button;
}

function setTableEditorStatus(editorBlock, message) {
  const status = editorBlock && editorBlock.querySelector(".table-block-operation-status");
  if (status) status.textContent = message;
}

function tableSnapshotForCopy(editorBlock, tableValue) {
  const table = normalizeTableBlock(tableValue, tableValue && tableValue.id);
  const rows = table.rows.map((row) => [...row]);
  editorBlock.querySelectorAll(".table-block-cell-input").forEach((input) => {
    const rowIndex = Number(input.dataset.rowIndex);
    const columnIndex = Number(input.dataset.columnIndex);
    if (rows[rowIndex] && columnIndex >= 0 && columnIndex < rows[rowIndex].length) {
      const wasEdited = input.dataset.tableCellEdited === "true";
      if (wasEdited || input.value !== input.dataset.tableInitialValue) {
        rows[rowIndex][columnIndex] = input.value;
      }
    }
  });
  return normalizeTableBlock({ ...table, rows }, table.id);
}

function showTableCopyStatus(editorBlock, message, success) {
  const status = editorBlock && editorBlock.querySelector(".table-block-operation-status");
  if (!status) return;
  const previousTimer = tableCopyStatusTimers.get(status);
  if (previousTimer) clearTimeout(previousTimer);
  status.textContent = message;
  status.classList.toggle("success", success);
  const timer = setTimeout(() => {
    if (status.textContent === message) status.textContent = "";
    status.classList.remove("success");
    tableCopyStatusTimers.delete(status);
  }, 2200);
  tableCopyStatusTimers.set(status, timer);
}

async function copyTableBlock(editorBlock, tableValue, format) {
  const table = tableSnapshotForCopy(editorBlock, tableValue);
  try {
    if (format === "markdown") {
      await writeTextToClipboard(tableBlockToMarkdown(table), { fallbackCopyText });
      showTableCopyStatus(editorBlock, "Markdown表をコピーしました", true);
      return;
    }
    await writeTableToClipboard(table, {
      fallbackCopyText,
      onRichCopyError: (error) => console.warn("Rich table copy failed; trying text fallback", error)
    });
    showTableCopyStatus(editorBlock, "表をコピーしました", true);
  } catch (error) {
    console.error("Table copy failed", error);
    showTableCopyStatus(editorBlock, "表をコピーできませんでした", false);
  }
}

async function exportTableBlock(editorBlock, tableValue, format, button) {
  const formats = {
    csv: { delimiter: ",", extension: "csv", mimeType: "text/csv;charset=utf-8", label: "CSV" },
    tsv: { delimiter: "\t", extension: "tsv", mimeType: "text/tab-separated-values;charset=utf-8", label: "TSV" }
  };
  const selectedFormat = formats[format];
  if (!selectedFormat || tableFileExportButtons.has(button)) return;
  tableFileExportButtons.add(button);
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    const table = tableSnapshotForCopy(editorBlock, tableValue);
    const file = serializeTableFile(table.rows, selectedFormat.delimiter);
    const fileName = tableFileExportName(currentNote()?.title, editorBlock.dataset.tableIndex, selectedFormat.extension);
    await downloadTableFile(new Blob([file.text], { type: selectedFormat.mimeType }), fileName, document);
    showTableCopyStatus(editorBlock, `${selectedFormat.label}ファイルを保存しました`, true);
  } catch (error) {
    if (error?.name !== "TableFileImportError") console.error("Table file export failed", error);
    const detail = error && error.message;
    const message = detail === "実データがありません。"
      ? "実データがないため書き出せません"
      : detail || "ファイルを書き出せませんでした";
    showTableCopyStatus(editorBlock, message, false);
  } finally {
    tableFileExportButtons.delete(button);
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

function focusTableAxisHeader(tableId, type, index) {
  requestAnimationFrame(() => {
    const selector = `.table-block-editor[data-table-id="${CSS.escape(tableId)}"] .table-axis-selector[data-table-axis="${type}"][data-table-axis-index="${index}"]`;
    tableBlockEditors?.querySelector(selector)?.focus({ preventScroll: true });
  });
}

function createTableEditor(tableValue, blockIndex) {
  const table = normalizeTableBlock(tableValue, `table-${blockIndex + 1}`);
  const selection = tableAxisSelection(table.id);
  const article = document.createElement("article");
  article.className = "table-block-editor";
  article.dataset.tableId = table.id;
  article.dataset.tableIndex = String(blockIndex);

  const header = document.createElement("div");
  header.className = "table-block-editor-head";
  const title = document.createElement("strong");
  title.textContent = `表 ${blockIndex + 1}`;
  const menu = document.createElement("details");
  menu.className = "table-block-editor-menu";
  const summary = document.createElement("summary");
  summary.setAttribute("aria-label", `表${blockIndex + 1}の操作メニュー`);
  summary.textContent = "操作";
  const actions = document.createElement("div");
  actions.className = "table-block-editor-actions";
  actions.append(
    tableEditorButton("行を追加", "add-row"),
    tableEditorButton("行を削除", "delete-row"),
    tableEditorButton("列を追加", "add-column"),
    tableEditorButton("列を削除", "delete-column"),
    tableEditorButton("グラフを作成", "create-chart"),
    tableEditorButton("共通Sourceを選択", "sources"),
    tableEditorButton("表をコピー", "copy-table"),
    tableEditorButton("Markdown表としてコピー", "copy-markdown"),
    tableEditorButton("CSVで保存", "save-csv"),
    tableEditorButton("TSVで保存", "save-tsv"),
    tableEditorButton(table.hasHeader ? "見出し行をオフ" : "見出し行をオン", "toggle-header"),
    tableEditorButton("表を削除", "delete-table", true)
  );
  actions.querySelector('[data-table-action="delete-row"]').title = selection?.type === "row"
    ? `${selection.index + 1}行目を削除`
    : "削除する行を選択してください";
  actions.querySelector('[data-table-action="delete-column"]').title = selection?.type === "column"
    ? `${tableColumnLabel(selection.index)}列を削除`
    : "削除する列を選択してください";
  menu.append(summary, actions);
  header.append(title, menu);

  const caption = document.createElement("input");
  caption.type = "text";
  caption.className = "table-block-comment table-block-caption-input";
  caption.dataset.tableField = "caption";
  caption.value = table.caption;
  caption.placeholder = "表の説明を入力";
  caption.setAttribute("aria-label", `表${blockIndex + 1}の説明`);

  const scroll = document.createElement("div");
  scroll.className = "table-block-editor-scroll";
  const tableElement = document.createElement("table");
  tableElement.setAttribute("aria-label", `表${blockIndex + 1}のセル編集`);
  const tableHead = document.createElement("thead");
  const columnHeaderRow = document.createElement("tr");
  const corner = document.createElement("th");
  corner.className = "table-axis-corner";
  corner.setAttribute("aria-hidden", "true");
  columnHeaderRow.append(corner);
  table.rows[0].forEach((_, columnIndex) => {
    const selected = selection?.type === "column" && selection.index === columnIndex;
    const headerCell = document.createElement("th");
    headerCell.className = "table-axis-header table-column-header";
    if (selected) headerCell.classList.add("is-selected");
    headerCell.append(tableAxisSelector("column", columnIndex, tableColumnLabel(columnIndex), selected));
    columnHeaderRow.append(headerCell);
  });
  tableHead.append(columnHeaderRow);
  const tableBody = document.createElement("tbody");
  table.rows.forEach((row, rowIndex) => {
    const rowElement = document.createElement("tr");
    const rowSelected = selection?.type === "row" && selection.index === rowIndex;
    const rowHeader = document.createElement("th");
    rowHeader.className = "table-axis-header table-row-header";
    if (rowSelected) rowHeader.classList.add("is-selected");
    rowHeader.append(tableAxisSelector("row", rowIndex, String(rowIndex + 1), rowSelected));
    rowElement.append(rowHeader);
    row.forEach((cell, columnIndex) => {
      const cellElement = document.createElement(table.hasHeader && rowIndex === 0 ? "th" : "td");
      if (rowSelected || (selection?.type === "column" && selection.index === columnIndex)) {
        cellElement.classList.add("is-axis-selected");
      }
      const input = document.createElement("input");
      input.type = "text";
      input.className = "table-block-cell-input";
      input.value = cell;
      input.dataset.tableInitialValue = input.value;
      input.dataset.rowIndex = String(rowIndex);
      input.dataset.columnIndex = String(columnIndex);
      input.setAttribute("aria-label", `表${blockIndex + 1} ${rowIndex + 1}行${columnIndex + 1}列`);
      input.style.textAlign = tableColumnAlignment(table, columnIndex);
      cellElement.append(input);
      rowElement.append(cellElement);
    });
    tableBody.append(rowElement);
  });
  tableElement.append(tableHead, tableBody);
  scroll.append(tableElement);

  const operationStatus = document.createElement("p");
  operationStatus.className = "table-block-operation-status";
  operationStatus.setAttribute("role", "status");
  operationStatus.setAttribute("aria-live", "polite");

  const note = document.createElement("input");
  note.type = "text";
  note.className = "table-block-comment table-block-note-input";
  note.dataset.tableField = "note";
  note.value = table.note;
  note.placeholder = "出典や補足を入力";
  note.setAttribute("aria-label", `表${blockIndex + 1}の出典や補足`);
  article.append(header, caption, scroll, operationStatus, note);
  return article;
}

function renderTableBlockEditors() {
  if (!tableBlockEditors) return;
  const blocks = splitTableBlocks(editor.value).filter((segment) => segment.type === "table");
  tableBlockEditors.replaceChildren();
  tableBlockEditors.hidden = blocks.length === 0;
  if (!blocks.length) {
    activeTableCell = null;
    return;
  }
  const heading = document.createElement("div");
  heading.className = "table-block-editors-heading";
  heading.textContent = `本文内の表（${blocks.length}件）`;
  tableBlockEditors.append(heading);
  blocks.forEach((block, blockIndex) => tableBlockEditors.append(createTableEditor(block.table, blockIndex)));
}

function commitTableBlockChange(blockIndex, tableId, nextTable, {
  rerenderEditors = false,
  typingPerformanceMeasurement: performanceMeasurement = null
} = {}) {
  if (editor.readOnly) return false;
  const block = currentTableBlock(blockIndex, tableId);
  if (!block) return false;
  try {
    captureUndoSnapshot({
      inputType: "insertText",
      typingInputKind: performanceMeasurement?.context.inputKind,
      typingPerformanceToken: performanceMeasurement?.token,
      isComposing: performanceMeasurement?.context.isComposing
    });
    editor.value = replaceTableBlock(editor.value, block, nextTable);
    if (rerenderEditors) renderTableBlockEditors();
    scheduleSave({ render: false, typingPerformanceMeasurement: performanceMeasurement });
    return true;
  } catch (error) {
    alert(error.message || String(error));
    renderTableBlockEditors();
    return false;
  }
}

function focusTableCell(tableId, rowIndex, columnIndex) {
  requestAnimationFrame(() => {
    const selector = `.table-block-editor[data-table-id="${CSS.escape(tableId)}"] .table-block-cell-input[data-row-index="${rowIndex}"][data-column-index="${columnIndex}"]`;
    const input = tableBlockEditors && tableBlockEditors.querySelector(selector);
    if (input) input.focus();
  });
}

function insertTableAtSelection() {
  if (rejectConflictEditing()) return;
  if (!currentNote() || currentNote().deletedAt) return;
  const table = createTableBlock(crypto.randomUUID());
  const result = insertTableBlock(editor.value, editor.selectionStart, editor.selectionEnd, table);
  captureUndoSnapshot({ inputType: "insertText" });
  editor.value = result.value;
  editor.setSelectionRange(result.selectionStart, result.selectionEnd);
  renderTableBlockEditors();
  scheduleSave({ render: false });
  focusTableCell(table.id, 0, 0);
}

function handleTableEditorInput(event) {
  const editorBlock = event.target.closest(".table-block-editor");
  if (!editorBlock) return;
  const blockIndex = Number(editorBlock.dataset.tableIndex);
  const tableId = editorBlock.dataset.tableId;
  const block = currentTableBlock(blockIndex, tableId);
  if (!block) return;
  const editsCell = event.target.matches(".table-block-cell-input");
  const tableField = event.target.dataset.tableField;
  if (!editsCell && !tableField) return;
  const performanceMeasurement = createTypingPerformanceMeasurement("table", event);
  const performanceStartedAt = performanceMeasurement ? typingPerformance.start() : null;
  let next = block.table;
  if (editsCell) {
    event.target.dataset.tableCellEdited = "true";
    next = updateTableCell(next, Number(event.target.dataset.rowIndex), Number(event.target.dataset.columnIndex), event.target.value);
  } else {
    next = normalizeTableBlock({ ...next, [tableField]: event.target.value }, tableId);
  }
  commitTableBlockChange(blockIndex, tableId, next, { typingPerformanceMeasurement: performanceMeasurement });
  if (performanceMeasurement) {
    const totalDuration = typingPerformance.elapsed(performanceStartedAt);
    completeTypingPerformanceMeasurement(performanceMeasurement, totalDuration, "auxiliary");
  }
}

function handleTableEditorCompositionStart(event) {
  if (!event.target.closest(".table-block-editor")) return;
  tableEditorCompositionNoteId = currentId;
  globalThis.MemoNexusTypingDerivedUiScheduler?.beginComposition(tableEditorCompositionNoteId);
}

function handleTableEditorCompositionEnd(event) {
  if (!event.target.closest(".table-block-editor")) return;
  const noteId = tableEditorCompositionNoteId;
  tableEditorCompositionNoteId = null;
  globalThis.MemoNexusTypingDerivedUiScheduler?.endComposition(noteId);
}

function handleTableEditorFocus(event) {
  if (!event.target.matches(".table-block-cell-input")) return;
  const editorBlock = event.target.closest(".table-block-editor");
  activeTableCell = {
    blockIndex: Number(editorBlock.dataset.tableIndex),
    tableId: editorBlock.dataset.tableId,
    rowIndex: Number(event.target.dataset.rowIndex),
    columnIndex: Number(event.target.dataset.columnIndex)
  };
}

function handleTableEditorKeydown(event) {
  if (event.key !== "Tab" || !event.target.matches(".table-block-cell-input")) return;
  const editorBlock = event.target.closest(".table-block-editor");
  const blockIndex = Number(editorBlock.dataset.tableIndex);
  const tableId = editorBlock.dataset.tableId;
  const block = currentTableBlock(blockIndex, tableId);
  if (!block) return;
  event.preventDefault();
  const movement = moveTableCell(
    block.table,
    Number(event.target.dataset.rowIndex),
    Number(event.target.dataset.columnIndex),
    event.shiftKey
  );
  if (movement.rowAdded) {
    commitTableBlockChange(blockIndex, tableId, movement.table, { rerenderEditors: true });
  }
  focusTableCell(tableId, movement.rowIndex, movement.columnIndex);
}

function handleTableAxisSelection(event) {
  const button = event.target.closest(".table-axis-selector");
  if (!button) return;
  const editorBlock = button.closest(".table-block-editor");
  const tableId = editorBlock.dataset.tableId;
  const type = button.dataset.tableAxis;
  const index = Number(button.dataset.tableAxisIndex);
  const current = tableAxisSelection(tableId);
  if (current?.type === type && current.index === index) {
    tableAxisSelections.delete(tableId);
  } else {
    tableAxisSelections.set(tableId, { type, index });
  }
  renderTableBlockEditors();
  focusTableAxisHeader(tableId, type, index);
}

function closeTableAxisDeleteDialog() {
  if (tableAxisDeleteDialog?.open) tableAxisDeleteDialog.close();
}

function requestTableAxisDeletion(editorBlock, type, index) {
  const label = type === "row" ? `${index + 1}行目` : `${tableColumnLabel(index)}列`;
  pendingTableAxisDeletion = {
    blockIndex: Number(editorBlock.dataset.tableIndex),
    tableId: editorBlock.dataset.tableId,
    type,
    index,
    restoreFocus: true,
    trigger: editorBlock.querySelector(`[data-table-action="delete-${type}"]`)
  };
  tableAxisDeleteTitle.textContent = type === "row" ? "行を削除" : "列を削除";
  tableAxisDeleteMessage.textContent = `${label}を削除しますか？`;
  tableAxisDeleteDialog.showModal();
  cancelTableAxisDeleteBtn.focus();
}

function confirmTableAxisDeletion() {
  const pending = pendingTableAxisDeletion;
  if (!pending) return;
  const block = currentTableBlock(pending.blockIndex, pending.tableId);
  const editorBlock = tableBlockEditors?.querySelector(`.table-block-editor[data-table-index="${pending.blockIndex}"]`);
  if (!block) {
    pending.restoreFocus = false;
    closeTableAxisDeleteDialog();
    return;
  }
  const selection = tableAxisSelection(pending.tableId);
  if (selection?.type !== pending.type || selection.index !== pending.index) {
    pending.restoreFocus = false;
    closeTableAxisDeleteDialog();
    setTableEditorStatus(editorBlock, "選択対象が変わりました。もう一度選択してください");
    return;
  }
  const isRow = pending.type === "row";
  const count = isRow ? block.table.rows.length : block.table.rows[0].length;
  if (count <= 1) {
    pending.restoreFocus = false;
    closeTableAxisDeleteDialog();
    setTableEditorStatus(editorBlock, isRow
      ? "表には最低1行必要なため削除できません"
      : "表には最低1列必要なため削除できません");
    return;
  }
  const next = isRow
    ? deleteTableRow(block.table, pending.index)
    : deleteTableColumn(block.table, pending.index);
  const nextIndex = Math.min(pending.index, count - 2);
  tableAxisSelections.set(pending.tableId, { type: pending.type, index: nextIndex });
  pending.restoreFocus = false;
  closeTableAxisDeleteDialog();
  if (commitTableBlockChange(pending.blockIndex, pending.tableId, next, { rerenderEditors: true })) {
    focusTableAxisHeader(pending.tableId, pending.type, nextIndex);
  }
}

function handleTableEditorAction(event) {
  const button = event.target.closest("[data-table-action]");
  if (!button) return;
  const editorBlock = button.closest(".table-block-editor");
  const blockIndex = Number(editorBlock.dataset.tableIndex);
  const tableId = editorBlock.dataset.tableId;
  const block = currentTableBlock(blockIndex, tableId);
  if (!block) return;
  const selection = tableAxisSelection(tableId);
  let next = block.table;
  let focusCell = null;
  switch (button.dataset.tableAction) {
    case "sources":
      openContentSourceEditor("table", block);
      return;
    case "create-chart":
      startTableChartDraft(block, button, editorBlock);
      return;
    case "copy-table":
      void copyTableBlock(editorBlock, block.table, "table");
      return;
    case "copy-markdown":
      void copyTableBlock(editorBlock, block.table, "markdown");
      return;
    case "save-csv":
      void exportTableBlock(editorBlock, block.table, "csv", button);
      return;
    case "save-tsv":
      void exportTableBlock(editorBlock, block.table, "tsv", button);
      return;
    case "add-row": {
      const afterIndex = selection?.type === "row" ? selection.index : next.rows.length - 1;
      next = addTableRow(next, afterIndex);
      focusCell = { rowIndex: Math.min(afterIndex + 1, next.rows.length - 1), columnIndex: 0 };
      break;
    }
    case "delete-row":
      if (selection?.type !== "row") {
        setTableEditorStatus(editorBlock, "削除する行を選択してください");
        return;
      }
      if (next.rows.length <= 1) {
        setTableEditorStatus(editorBlock, "表には最低1行必要なため削除できません");
        return;
      }
      requestTableAxisDeletion(editorBlock, "row", selection.index);
      return;
    case "add-column": {
      const afterIndex = selection?.type === "column" ? selection.index : next.rows[0].length - 1;
      next = addTableColumn(next, afterIndex);
      focusCell = { rowIndex: 0, columnIndex: Math.min(afterIndex + 1, next.rows[0].length - 1) };
      break;
    }
    case "delete-column":
      if (selection?.type !== "column") {
        setTableEditorStatus(editorBlock, "削除する列を選択してください");
        return;
      }
      if (next.rows[0].length <= 1) {
        setTableEditorStatus(editorBlock, "表には最低1列必要なため削除できません");
        return;
      }
      requestTableAxisDeletion(editorBlock, "column", selection.index);
      return;
    case "toggle-header":
      next = normalizeTableBlock({ ...next, hasHeader: !next.hasHeader }, tableId);
      break;
    case "delete-table":
      if (editor.readOnly) return;
      if (!confirm("この表ブロックを削除しますか？")) return;
      captureUndoSnapshot({ inputType: "deleteContentForward" });
      editor.value = replaceTableBlock(editor.value, block, null);
      activeTableCell = null;
      tableAxisSelections.delete(tableId);
      renderTableBlockEditors();
      scheduleSave({ render: false });
      editor.focus();
      return;
    default:
      return;
  }
  if (focusCell) tableAxisSelections.delete(tableId);
  if (commitTableBlockChange(blockIndex, tableId, next, { rerenderEditors: true })) {
    if (focusCell) focusTableCell(tableId, focusCell.rowIndex, focusCell.columnIndex);
  }
}

// Transient conversion state belongs to the editor session, never the chart schema.
let pendingTableChart = null;

function startTableChartDraft(block, trigger, tableEditor) {
  if (!currentNote() || currentNote().deletedAt) return;
  if (pendingTableChart) {
    chartBlockEditors?.querySelector('[data-chart-pending-table] input')?.focus();
    return;
  }
  const sameId = splitTableBlocks(editor.value).filter((entry) => entry.type === "table" && entry.table.id === block.table.id);
  if (sameId.length !== 1) {
    setTableEditorStatus(tableEditor, "同じIDの表が複数あるため特定できません。表を作り直してから変換してください。");
    return;
  }
  const table = normalizeTableBlock(block.table, block.table.id);
  const result = tableToChartDraft(table, crypto.randomUUID(), {
    items: table.rows.slice(1).map(() => crypto.randomUUID()),
    series: table.rows[0].slice(1).map(() => crypto.randomUUID())
  });
  if (!result.ok) {
    const { row, column, value, reason } = result.error;
    setTableEditorStatus(tableEditor, row + "行 " + column + "列「" + value + "」: " + reason);
    return;
  }
  // Establish the note baseline before adding a draft with no body marker.
  renderChartBlockEditors();
  const key = createChartEditorSnapshot(result.chart, result.chart.id, null);
  Object.assign(chartEditorOriginalCharts.get(key), { draft: result.chart, deferSave: true });
  const menu = trigger.closest("details");
  if (menu) menu.open = false;
  pendingTableChart = { key, chartId: result.chart.id, noteId: currentNote().id,
    tableId: table.id, raw: block.raw, trigger };
  renderChartBlockEditors();
  setTableEditorStatus(tableEditor, "表の内容をグラフ編集へ取り込みました。入力を確定すると表の直後へ追加します。");
  chartBlockEditors.querySelector('[data-chart-pending-table] input')?.focus();
}

function cancelTableChartDraft() {
  if (!pendingTableChart) return;
  const { key, trigger, tableId } = pendingTableChart;
  pendingTableChart = null;
  chartEditorOriginalCharts.delete(key);
  renderChartBlockEditors();
  const tableEditor = tableBlockEditors?.querySelector('[data-table-id="' + CSS.escape(tableId) + '"]');
  const target = trigger.isConnected ? trigger : tableEditor?.querySelector('[data-table-action="create-chart"]');
  if (target) {
    const menu = target.closest("details");
    if (menu) menu.open = true;
    target.focus({ preventScroll: true });
  } else editor.focus({ preventScroll: true });
  setTableEditorStatus(tableEditor, "グラフの作成を取り消しました。");
}

function insertPendingTableChart(chart, snapshotKey) {
  if (editor.readOnly) return false;
  const pending = pendingTableChart;
  const matches = splitTableBlocks(editor.value).filter((entry) => entry.type === "table" && entry.table.id === pending?.tableId);
  if (!pending || pending.key !== snapshotKey || currentNote()?.id !== pending.noteId || currentNote()?.deletedAt
    || matches.length !== 1 || matches[0].raw !== pending.raw) {
    const target = chartBlockEditors?.querySelector('[data-chart-pending-table]');
    chartEditorStatus(target, "変換元の表が変更または削除され、挿入位置を安全に特定できません。取り消して変換をやり直してください。");
    return false;
  }
  const position = matches[0].start + matches[0].raw.length;
  const result = insertChartBlock(editor.value, position, position, chart);
  captureUndoSnapshot({ inputType: "insertFromPaste" });
  editor.value = result.value;
  editor.setSelectionRange(result.selectionStart, result.selectionEnd);
  pendingTableChart = null;
  const snapshot = chartEditorOriginalCharts.get(snapshotKey);
  delete snapshot.draft;
  delete snapshot.deferSave;
  updateChartEditorSnapshotCurrent(snapshotKey, chart, chart.id);
  chartEditorSnapshotKeys.push(snapshotKey);
  scheduleSave({ render: false });
  renderChartBlockEditors();
  return true;
}

function currentChartBlock(blockIndex, chartId, snapshotKey = null) {
  if (pendingTableChart?.key === snapshotKey && pendingTableChart.chartId === chartId
    && pendingTableChart.noteId === currentNote()?.id) {
    return { type: "chart", chart: chartEditorOriginalCharts.get(snapshotKey)?.draft };
  }
  const blocks = splitChartBlocks(editor.value).filter((segment) => segment.type === "chart");
  const block = blocks[Number(blockIndex)];
  if (!block || block.chart.id !== chartId) return null;
  const snapshot = snapshotKey ? chartEditorOriginalCharts.get(snapshotKey) : null;
  if (snapshotKey && (!snapshot || snapshot.currentSignature !== chartEditorSignature(block.chart, chartId))) return null;
  return snapshot?.draft ? { ...block, chart: snapshot.draft } : block;
}

const chartEditorOriginalCharts = new Map();
let chartEditorSnapshotKeys = [];
let chartEditorSnapshotSequence = 0;
let chartEditorOriginalNoteId = null;

function chartEditorSignature(chartValue, fallbackId) {
  return JSON.stringify(normalizeChartBlock(chartValue, fallbackId));
}

function createChartEditorSnapshot(chartValue, fallbackId, raw) {
  const chart = normalizeChartBlock(chartValue, fallbackId);
  const key = `chart-editor-${++chartEditorSnapshotSequence}`;
  chartEditorOriginalCharts.set(key, { original: chart, originalRaw: raw, currentSignature: chartEditorSignature(chart, chart.id) });
  return key;
}

function syncChartEditorSnapshots(blocks) {
  const unmatched = chartEditorSnapshotKeys
    .map((key) => ({ key, snapshot: chartEditorOriginalCharts.get(key) }))
    .filter(({ snapshot }) => snapshot);
  const nextKeys = blocks.map((block) => {
    const signature = chartEditorSignature(block.chart, block.chart.id);
    const index = unmatched.findIndex(({ snapshot }) => snapshot.currentSignature === signature);
    if (index >= 0) return unmatched.splice(index, 1)[0].key;
    return createChartEditorSnapshot(block.chart, block.chart.id, block.raw);
  });
  unmatched.forEach(({ key }) => chartEditorOriginalCharts.delete(key));
  chartEditorSnapshotKeys = nextKeys;
  return nextKeys;
}

function chartEditorOriginalChart(snapshotKey, chartId) {
  const snapshot = chartEditorOriginalCharts.get(snapshotKey);
  return snapshot ? normalizeChartBlock(snapshot.original, chartId) : null;
}

function updateChartEditorSnapshotCurrent(snapshotKey, chartValue, chartId) {
  const snapshot = chartEditorOriginalCharts.get(snapshotKey);
  if (!snapshot) return;
  snapshot.currentSignature = chartEditorSignature(chartValue, chartId);
}

function confirmChartEditorSnapshot(snapshotKey, chartValue, chartId) {
  const snapshot = chartEditorOriginalCharts.get(snapshotKey);
  if (!snapshot) return;
  const chart = normalizeChartBlock(chartValue, chartId);
  snapshot.original = chart;
  snapshot.originalRaw = serializeChartBlock(chart);
  snapshot.currentSignature = chartEditorSignature(chart, chart.id);
}

function chartDisplayItems(chart, series = chart.series[0]) {
  return chart.items.map((item, index) => ({ ...item, value: series?.values[index] }))
    .filter((item) => item.label && Number.isFinite(item.value));
}

function resolvedPieItemColors(chart, series = resolvePieSeries(chart)) {
  const items = chartDisplayItems(chart, series);
  return new Map(items.map((item) => [
    item.id,
    pieItemColor({ ...item, color: chart.appearance.pieItemColors?.[item.id] }, items)
  ]));
}

function syncPieItemColorInputs(editorBlock, chart) {
  if (chart.chartType !== "pie") return;
  const colors = resolvedPieItemColors(chart);
  editorBlock.querySelectorAll(".chart-block-item-row[data-chart-item-id] input[data-chart-pie-item-color]").forEach((input) => {
    const itemId = input.closest(".chart-block-item-row")?.dataset.chartItemId;
    if (!itemId || Object.hasOwn(chart.appearance.pieItemColors || {}, itemId)) return;
    const color = colors.get(itemId);
    if (color) input.value = color;
  });
}

function chartStackTotalDisplay(total) {
  return formatChartStackTotal(total);
}

function chartStackTotalDetail(total) {
  return formatChartStackTotalDetail(total);
}

function chartStackTotalDescription(total, unit) {
  const detail = chartStackTotalDetail(total);
  return detail === "上限超過" ? `${total.labelPrefix || "合計"}: 上限超過` : `${total.labelPrefix || "合計"}: ${detail}${unit}`;
}

function chartComboSeriesLabel(chart, kind) {
  const label = kind === "line" ? "折れ線" : "棒";
  return chart.appearance.comboAxisMode === "dual" ? label + (kind === "line" ? "・右軸" : "・左軸") : label;
}

function chartDataDescription(chart, item, series, value, percentage = null) {
  const kind = chart.chartType === "combo" ? comboSeriesKinds(chart).find((entry) => entry.series.id === series.id)?.kind : null;
  return chartDatumDescription({ item, series, value, unit: chartSeriesUnit(chart, series),
    assignment: kind ? chartComboSeriesLabel(chart, kind) : "", percentage });
}

function chartDatumAttributes(item, series, description) {
  return `data-chart-datum data-chart-item-id="${escapeAttr(item.id)}" data-chart-series-id="${escapeAttr(series.id)}" data-chart-description="${escapeAttr(description)}" tabindex="-1" role="button" aria-label="${escapeAttr(description)}"`;
}

function chartAccessibleItems(chart, percentStackedLayout = null, stackedTotals = null) {
  if (percentStackedLayout) {
    return percentStackedLayout.segments.map((segment) => `<li>${escapeHtml(chartPercentSegmentDescription(segment, chart.unit))}</li>`).join("");
  }
  const accessibleSeries = chartDisplaySeries(chart);
  const totalsByItemIndex = new Map((Array.isArray(stackedTotals) ? stackedTotals : []).map((entry) => [entry.itemIndex, entry]));
  return chart.items.flatMap((item, itemIndex) => {
    if (!item.label) return [];
    const entries = accessibleSeries.map((series) =>
      `<li>${escapeHtml(chartDataDescription(chart, item, series, series.values[itemIndex]))}</li>`
    );
    const total = totalsByItemIndex.get(itemIndex);
    if (total) (total.totals || [total]).forEach((side) => entries.push(`<li>${escapeHtml(`${item.label}、${chartStackTotalDescription(side, chart.unit)}`)}</li>`));
    return entries;
  }).join("");
}

function chartDisplayNumber(value) {
  return Number.isFinite(value) ? String(value === 0 ? 0 : value) : "0";
}

function chartValueLabel(value) {
  return formatChartStackTotal({ total: value });
}

function chartVerticalValueMarkup(value, x, tip, options) {
  const label = chartValueLabelLayout(value, { ...options, x, tip });
  if (!label) return "";
  options.occupied.push(label.box);
  return `<text class="chart-block-value" x="${label.x}" y="${label.y}" text-anchor="middle" aria-label="${escapeAttr(chartDisplayNumber(value))}">${escapeHtml(label.text)}</text>`;
}

function chartZeroLine(range, { left, right, top, bottom, horizontal = false }) {
  const ratio = chartValueRatio(0, range);
  const position = horizontal ? left + ratio * (right - left) : bottom - ratio * (bottom - top);
  return horizontal
    ? `<line class="chart-block-axis chart-block-zero-line" aria-hidden="true" x1="${position}" x2="${position}" y1="${top}" y2="${bottom}"/>`
    : `<line class="chart-block-axis chart-block-zero-line" aria-hidden="true" x1="${left}" x2="${right}" y1="${position}" y2="${position}"/>`;
}

function chartPercentDisplay(value) {
  const percentage = Number.isFinite(value) ? Math.abs(value) : 0;
  const rounded = Math.round(percentage);
  const sign = value < 0 ? "-" : "";
  return percentage > 0 && rounded === 0 ? `${sign}${percentage.toFixed(1)}%` : `${sign}${rounded}%`;
}

function chartPercentSegmentDescription(segment, unit) {
  const total = Number.isFinite(segment.total) ? `${chartDisplayNumber(segment.total)}${unit}` : "非常に大きいため表示できません";
  const percentage = chartDisplayNumber(segment.percentage);
  return `${chartDatumDescription({ item: segment.item, series: segment.series, value: segment.value, unit })}（${chartPercentDisplay(segment.percentage)}、割合: ${percentage}%、${segment.totalLabel}: ${total}）`;
}

function setChartNumberValidity(input) {
  const valid = isValidChartNumber(input.value);
  if (valid) input.removeAttribute("aria-invalid");
  else input.setAttribute("aria-invalid", "true");
  return valid;
}

function chartLabel(value, maxLength = 14) {
  const text = String(value || "");
  return text.length > maxLength ? `${text.slice(0, Math.max(1, maxLength - 1))}…` : text;
}

function chartCategoryLabelMarkup(entry, x, y) {
  if (!entry?.visible) return "";
  const label = entry.layout;
  return `<text class="chart-block-label" x="${x}" y="${y}" text-anchor="middle" aria-label="${escapeAttr(label.fullText)}"><title>${escapeHtml(label.fullText)}</title>${label.lines.map((line, index) => `<tspan x="${x}" dy="${index === 0 ? 0 : 14}">${escapeHtml(line)}</tspan>`).join("")}</text>`;
}

function chartUnitMarkup(unit, x, y, maximumWidth) {
  if (!unit) return "";
  const label = chartLabelLayout(unit, { maximumWidth, maximumLines: 1 });
  return `<text class="chart-block-unit" x="${x}" y="${y}" aria-label="${escapeAttr(label.fullText)}"><title>${escapeHtml(label.fullText)}</title>${escapeHtml(label.text)}</text>`;
}

function chartVerticalTickMarkup(axis, maximum, { x, top, baseline, suffix = "", className = "", anchor = "end", axisSide = "", unit = "" } = {}) {
  const span = Math.max(0, baseline - top);
  return axis.ticks.map((tick, index) => {
    const ratio = chartValueRatio(tick.value, maximum);
    const y = baseline - Math.max(0, Math.min(1, ratio)) * span;
    const endpointClass = `${tick.value === 0 ? " chart-block-axis-zero" : ""}${index === axis.ticks.length - 1 ? " chart-block-axis-maximum" : ""}`;
    const detail = axisSide ? `${axisSide}: ${tick.fullLabel ?? tick.label}${unit}` : "";
    return `<text class="chart-block-axis-value${className ? ` ${className}` : ""}${endpointClass}" x="${x}" y="${y + 4}" text-anchor="${anchor}"${detail ? ` aria-label="${escapeAttr(detail)}"` : ""}>${detail ? `<title>${escapeHtml(detail)}</title><tspan>${escapeHtml(tick.label)}</tspan>` : escapeHtml(`${tick.label}${suffix}`)}</text>`;
  }).join("");
}

function chartHorizontalTickMarkup(axis, maximum, { left, plotWidth, y, suffix = "", className = "" } = {}) {
  return axis.ticks.map((tick, index) => {
    const ratio = chartValueRatio(tick.value, maximum);
    const x = left + Math.max(0, Math.min(1, ratio)) * plotWidth;
    const anchor = index === 0 ? "start" : index === axis.ticks.length - 1 ? "end" : "middle";
    return `<text class="chart-block-axis-value${className ? ` ${className}` : ""}" x="${x}" y="${y}" text-anchor="${anchor}">${escapeHtml(`${tick.label}${suffix}`)}</text>`;
  }).join("");
}

function chartBarAxisMaximum(chart, barItems, { stacked = false, percentStacked = false } = {}) {
  if (percentStacked) return chartDivergingStacks(chart.items, chart.series, { percent: true }).range;
  if (stacked) return chartDivergingStacks(chart.items, chart.series).range;
  return Math.max(0, ...chart.series.flatMap((series) => barItems.map((item) => series.values[chart.items.indexOf(item)])));
}

function renderHorizontalBarChart(chart, { title, controls, accessibleItems, blockIndex }) {
  const barItems = chart.items.filter((item) => item.label);
  const percentStacked = chart.appearance.barMode === "percent-stacked";
  const stacked = chart.appearance.barMode === "stacked" || percentStacked;
  const showStackTotals = shouldShowStackTotals(chart);
  const labelWidth = horizontalBarLabelWidth(barItems);
  const maximum = stacked ? chartBarAxisMaximum(chart, barItems, { stacked, percentStacked })
    : chartValueRange(chart.series.flatMap((series) => chartDisplayItems(chart, series)));
  const provisionalAxis = chartValueAxisLayout(maximum, { availableSpace: 300, minimumSpacing: 72 });
  const axisRight = Math.ceil(provisionalAxis.labelWidth / 2 + 8);
  const stackTotals = showStackTotals ? chartDivergingStacks(chart.items, chart.series).groups.flatMap((group) => group.totals) : [];
  const totalWidth = Math.max(0, ...stackTotals.map((total) => chartTextWidth(chartStackTotalDisplay(total)) + 12));
  const negativeMargin = stackTotals.some((total) => total.side === "negative") ? totalWidth : 0;
  const right = Math.max(showStackTotals ? Math.max(66, totalWidth) : 28, axisRight);
  const width = Math.max(520, labelWidth + negativeMargin + right + 340);
  const layout = horizontalBarSegments(chart.items, chart.series, {
    left: labelWidth + 18 + negativeMargin,
    right,
    top: 34,
    rowHeight: chart.series.length === 3 && !stacked ? 58 : 44,
    width,
    mode: chart.appearance.barMode
  });
  const height = Math.max(120, layout.height);
  const axis = chartValueAxisLayout(maximum, { availableSpace: layout.plotWidth, minimumSpacing: Math.max(48, provisionalAxis.labelWidth + 16) });
  const accessible = percentStacked ? chartAccessibleItems(chart, layout) : showStackTotals ? chartAccessibleItems(chart, null, layout.groups) : accessibleItems;
  const bars = layout.groups.map((group) => {
    const groupSegments = layout.segments.filter((segment) => segment.itemIndex === group.itemIndex);
    const label = horizontalBarLabel(group.item.label, { maximumWidth: labelWidth - 12 });
    const labelY = group.y + group.height / 2 - ((label.lines.length - 1) * 7);
    const labelText = `<text class="chart-block-label chart-block-horizontal-label" x="${labelWidth + 10}" y="${labelY}" text-anchor="end" dominant-baseline="middle" aria-label="${escapeAttr(label.fullText)}"><title>${escapeHtml(label.fullText)}</title>${label.lines.map((line, index) => `<tspan x="${labelWidth + 10}" dy="${index === 0 ? 0 : 14}">${escapeHtml(line)}</tspan>`).join("")}</text>`;
    const segments = groupSegments.map((segment) => {
      const visual = percentStacked ? chartPercentDisplay(segment.percentage) : chartValueLabel(segment.value);
      const description = percentStacked ? chartPercentSegmentDescription(segment, chart.unit) : chartDataDescription(chart, segment.item, segment.series, segment.value);
      const rect = segment.width > 0 || !stacked
        ? `<rect ${chartDatumAttributes(segment.item, segment.series, description)} x="${segment.x}" y="${segment.y}" width="${segment.width}" height="${segment.height}" rx="4" fill="${escapeAttr(segment.series.color)}"></rect>`
        : `<path ${chartDatumAttributes(segment.item, segment.series, description)} d="M ${segment.x} ${segment.y} L ${segment.x} ${segment.y + segment.height}" fill="none" stroke="none"/>`;
      const inside = segment.width >= visual.length * 8 + 8;
      const negative = segment.value < 0;
      const labelAnchor = negative ? (inside ? "start" : "end") : (inside ? "end" : "start");
      const labelTip = negative ? segment.x : segment.x + segment.width;
      const requestedX = labelTip + (negative ? (inside ? 4 : -4) : (inside ? -4 : 4));
      const labelWidth = chartTextWidth(visual);
      const labelX = Math.max(layout.left + (labelAnchor === "end" ? labelWidth : 0), Math.min(width - layout.right - (labelAnchor === "start" ? labelWidth : 0), requestedX));
      const value = chart.appearance.showValues && (!stacked || (segment.height >= 16 && inside))
        ? `<text class="chart-block-value${inside ? " chart-block-horizontal-value" : ""}${percentStacked ? " chart-block-percent-stacked-value" : ""}" x="${labelX}" y="${segment.y + segment.height / 2}" text-anchor="${labelAnchor}" dominant-baseline="middle" aria-label="${escapeAttr(percentStacked ? chartPercentSegmentDescription(segment, chart.unit) : chartDisplayNumber(segment.value))}">${escapeHtml(visual)}</text>`
        : "";
      return `<g class="chart-block-bar${stacked ? " chart-block-stacked-bar" : ""}${percentStacked ? " chart-block-percent-stacked-bar" : ""}" data-chart-item-id="${escapeAttr(segment.item.id)}" data-chart-series-id="${escapeAttr(segment.series.id)}"><title>${escapeHtml(description)}</title>${rect}${value}</g>`;
    }).join("");
    const totalLabel = showStackTotals ? group.totals.map((total) => {
      const negative = total.side === "negative";
      const tip = layout.left + total.ratio * layout.plotWidth;
      const description = `${group.item.label}、${chartStackTotalDescription(total, chart.unit)}`;
      return `<text class="chart-block-stacked-total-value chart-block-horizontal-total-value" data-chart-total-side="${total.side}" data-chart-total-overflow="${total.overflow}" x="${tip + (negative ? -5 : 5)}" y="${group.y + group.height / 2}" text-anchor="${negative ? "end" : "start"}" dominant-baseline="middle" aria-label="${escapeAttr(description)}"><title>${escapeHtml(description)}</title>${escapeHtml(chartStackTotalDisplay(total))}</text>`;
    }).join("") : "";
    return `<g class="chart-block-bar-group" data-chart-item-id="${escapeAttr(group.item.id)}">${segments}${totalLabel}${labelText}</g>`;
  }).join("");
  const empty = barItems.length ? "" : `<text class="chart-block-empty" x="${width / 2}" y="${height / 2}" text-anchor="middle">項目名と有限な数値を入力してください</text>`;
  const legend = chart.appearance.showLegend ? `<ul class="chart-block-legend" aria-label="${escapeAttr(`${title}の凡例`)}">${chart.series.map((series) => `<li><span class="chart-block-legend-swatch" style="background:${escapeAttr(series.color)}"></span><span>${escapeHtml(series.name)}</span></li>`).join("")}</ul>` : "";
  const zeroLine = chartZeroLine(maximum, { left: layout.left, right: width - layout.right, top: layout.top - 6, bottom: height - 24, horizontal: true });
  const numericAxis = chartHorizontalTickMarkup(axis, maximum, { left: layout.left, plotWidth: layout.plotWidth, y: height - 10, suffix: percentStacked ? "%" : "", className: percentStacked ? "chart-block-percent-axis-value" : "" });
  const unit = chartUnitMarkup(percentStacked ? "構成比（%）" : chart.unit, layout.left, 18, layout.plotWidth);
  const ariaLabel = percentStacked ? `${title}（横棒、100%積み上げ、元データの単位: ${chart.unit || "なし"}）` : `${title}（横棒${chart.unit ? `、単位: ${chart.unit}` : ""}）`;
  return `<figure class="chart-block chart-block-bar-chart chart-block-horizontal-bar-chart" data-chart-id="${escapeAttr(chart.id)}" data-chart-bar-mode="${escapeAttr(chart.appearance.barMode)}" data-chart-bar-orientation="horizontal"><figcaption>${escapeHtml(title)}</figcaption>${controls}<div class="chart-block-bar-layout"><div class="chart-block-scroll" role="region" tabindex="0" aria-label="${escapeAttr(title)}"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeAttr(ariaLabel)}">${zeroLine}<line class="chart-block-axis" x1="${layout.left}" y1="${height - 24}" x2="${width - layout.right}" y2="${height - 24}"/>${unit}${numericAxis}${bars}${empty}</svg></div>${legend}</div><ul class="sr-only">${accessible || "<li>有効な項目はありません</li>"}</ul>${chartPngControls(blockIndex, Boolean(controls))}${renderChartDataTable(chart, blockIndex, Boolean(controls))}</figure>`;
}

function chartPieLabel(segment, unit, mode) {
  if (mode === "none") return "";
  if (mode === "value") return `${chartDisplayNumber(segment.value)}${unit}`;
  return `${segment.percentage.toFixed(1)}%`;
}

function chartPiePath(segment, centerX, centerY, radius, attributes = "") {
  if (Math.abs(segment.endAngle - segment.startAngle) >= (Math.PI * 2) - 1e-9) {
    return `<circle ${attributes} class="chart-block-pie-slice" cx="${centerX}" cy="${centerY}" r="${radius}" fill="${escapeAttr(segment.color)}"></circle>`;
  }
  const startX = centerX + Math.cos(segment.startAngle) * radius;
  const startY = centerY + Math.sin(segment.startAngle) * radius;
  const endX = centerX + Math.cos(segment.endAngle) * radius;
  const endY = centerY + Math.sin(segment.endAngle) * radius;
  const largeArc = segment.endAngle - segment.startAngle > Math.PI ? 1 : 0;
  return `<path ${attributes} class="chart-block-pie-slice" d="M ${centerX} ${centerY} L ${startX} ${startY} A ${radius} ${radius} 0 ${largeArc} 1 ${endX} ${endY} Z" fill="${escapeAttr(segment.color)}"></path>`;
}

function chartLineSeriesMarkup(chart, series, points, { valueLabelOptions, categoryById = null, categoryY = 214 }) {
  const path = points.length > 1
    ? `<polyline class="chart-block-line-path" data-chart-series-id="${escapeAttr(series.id)}" points="${points.map((point) => `${point.x},${point.y}`).join(" ")}" fill="none" stroke="${escapeAttr(series.color)}"></polyline>`
    : "";
  const pointItems = points.map((point) => {
    const value = chart.appearance.showValues
      ? chartVerticalValueMarkup(point.value, point.x, point.y, valueLabelOptions)
      : "";
    const description = chartDataDescription(chart, point, series, point.value);
    const marker = `<circle ${chartDatumAttributes(point, series, description)} class="${chart.appearance.showPoints ? "chart-block-line-point" : "chart-block-line-hit-target"}" cx="${point.x}" cy="${point.y}" r="${chart.appearance.showPoints ? 4.5 : 8}" fill="${chart.appearance.showPoints ? "var(--section-bg)" : "transparent"}" stroke="${chart.appearance.showPoints ? escapeAttr(series.color) : "none"}"></circle>`;
    const label = chartCategoryLabelMarkup(categoryById?.get(point.id), point.x, categoryY);
    return `<g class="chart-block-line-item" data-chart-item-id="${escapeAttr(point.id)}" data-chart-series-id="${escapeAttr(series.id)}"><title>${escapeHtml(description)}</title>${value}${marker}${label}</g>`;
  }).join("");
  return `<g class="chart-block-line-series" data-chart-series-id="${escapeAttr(series.id)}">${path}${pointItems}</g>`;
}

function chartPngControls(blockIndex, enabled) {
  return enabled ? `<div class="chart-png-controls"><button type="button" data-chart-png-index="${blockIndex}">PNG画像として保存</button><button type="button" data-chart-png-copy-index="${blockIndex}">画像をクリップボードへコピー</button><button type="button" data-chart-svg-index="${blockIndex}">SVG画像として保存</button><p class="chart-block-status" role="status" aria-live="polite"></p></div>` : "";
}

async function runChartPngFromButton(button) {
  const controls = button.closest(".chart-png-controls");
  if (!controls || controls.getAttribute("aria-busy") === "true") return;
  const card = button.closest(".chart-block");
  const status = controls.querySelector('[role="status"]');
  const buttons = controls.querySelectorAll("button");
  const copy = button.hasAttribute("data-chart-png-copy-index");
  const svg = button.hasAttribute("data-chart-svg-index");
  const api = window.MemoNexusChartPngExport;
  controls.setAttribute("aria-busy", "true");
  button.setAttribute("aria-busy", "true");
  buttons.forEach(element => element.setAttribute("aria-disabled", "true"));
  status.textContent = svg ? "SVG画像を生成しています…" : copy ? "グラフ画像をコピーしています…" : "PNG画像を生成しています…";
  try {
    const index = Number(svg ? button.dataset.chartSvgIndex : copy ? button.dataset.chartPngCopyIndex : button.dataset.chartPngIndex);
    const block = splitChartBlocks(editor.value).filter(segment => segment.type === "chart")[index];
    if (!block || block.chart.id !== card.dataset.chartId || !card.isConnected) {
      const error = new Error("対象のグラフが変更されています");
      error.code = "target-changed";
      throw error;
    }
    if (svg) await api.saveChartSvg(card, block.chart.title);
    else if (copy) await api.copyChartPng(card);
    else await api.saveChartPng(card, block.chart.title);
    status.textContent = svg ? "グラフをSVG画像として保存しました" : copy ? "グラフ画像をクリップボードへコピーしました" : "PNG画像の保存を開始しました";
  } catch (error) {
    status.textContent = svg ? "SVG画像を保存できませんでした。表示中のグラフで再試行するか、『PNG画像として保存』を利用してください。" : copy ? api.chartPngCopyMessage(error)
      : error.message?.startsWith("PNG画像を保存できませんでした") ? error.message : "PNG画像を保存できませんでした: " + (error.message || "画像を生成できません");
  } finally {
    controls.removeAttribute("aria-busy");
    button.removeAttribute("aria-busy");
    buttons.forEach(element => element.removeAttribute("aria-disabled"));
  }
}

function chartTsvCopyControls(blockIndex) {
  return `<div class="chart-tsv-copy-controls"><button type="button" data-chart-copy-index="${blockIndex}">全データをTSVでコピー</button><button type="button" data-chart-file-format="csv" data-chart-file-index="${blockIndex}">CSVで保存</button><button type="button" data-chart-file-format="tsv" data-chart-file-index="${blockIndex}">TSVで保存</button><span>項目名・全系列名・元の入力値を対象にします</span><p class="chart-block-status" role="status"></p></div>`;
}

function chartTransferSource(button, editorBlock = null) {
  if (editorBlock) {
    const { chartIndex, chartId, chartSnapshotKey } = editorBlock.dataset;
    const current = currentChartBlock(Number(chartIndex), chartId, chartSnapshotKey);
    if (!current) throw new Error("対象のグラフが変更されています");
    const draft = chartEditorOriginalCharts.get(chartSnapshotKey)?.draft;
    if (!draft) chartFileRows(parseChartBlockLine(current.raw, { normalize: false }));
    const rows = [...editorBlock.querySelectorAll(".chart-block-item-row[data-chart-item-index]")];
    return {
      chart: {
        ...current.chart,
        items: rows.map((row, index) => ({ ...current.chart.items[index], label: row.querySelector('[data-chart-item-field="label"]').value })),
        series: [...editorBlock.querySelectorAll(".chart-block-series-row")].map((row, index) => ({
          ...current.chart.series[index],
          name: row.querySelector('[data-chart-series-field="name"]').value,
          values: rows.map((itemRow) => itemRow.querySelector(`[data-chart-series-value][data-chart-series-index="${index}"]`).value)
        }))
      },
      index: Number(chartIndex)
    };
  }
  const blockIndex = Number(button.dataset.chartCopyIndex ?? button.dataset.chartFileIndex);
  const block = splitChartBlocks(editor.value).filter((segment) => segment.type === "chart")[blockIndex];
  if (!block) throw new Error("対象のグラフが見つかりません");
  return { chart: parseChartBlockLine(block.raw, { normalize: false }), index: blockIndex };
}

function chartTransferStatus(host, editorBlock, message) {
  const status = editorBlock?.querySelector(".chart-block-status") || host?.querySelector(":scope > .chart-block-status");
  if (status) status.textContent = message;
}

async function copyChartTsv(button, editorBlock = null) {
  const host = editorBlock || button.closest(".chart-tsv-copy-controls");
  chartTransferStatus(host, editorBlock, "");
  try {
    const { chart } = chartTransferSource(button, editorBlock);
    const text = chartToTsv(chart);
    try {
      await writeSyntaxGuideText(text);
    } catch {
      throw new Error("ブラウザがクリップボードへの書き込みを許可しませんでした。コピー操作を利用できる環境で再試行してください");
    }
    chartTransferStatus(host, editorBlock, `TSVをコピーしました（${chart.items.length}項目・${chart.series?.length || 1}系列）`);
  } catch (error) {
    chartTransferStatus(host, editorBlock, `コピーできませんでした: ${error.message || "クリップボードを利用できません"}`);
  }
}

async function exportChartFile(button, editorBlock = null) {
  const host = editorBlock || button.closest(".chart-tsv-copy-controls");
  const formats = {
    csv: { delimiter: ",", extension: "csv", mimeType: "text/csv;charset=utf-8", label: "CSV" },
    tsv: { delimiter: "\t", extension: "tsv", mimeType: "text/tab-separated-values;charset=utf-8", label: "TSV" }
  };
  const selectedFormat = formats[button.dataset.chartFileFormat];
  if (!selectedFormat || chartFileExportButtons.has(button)) return;
  const restoreFocus = document.activeElement === button;
  chartFileExportButtons.add(button);
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  chartTransferStatus(host, editorBlock, `${selectedFormat.label}ファイルを準備しています…`);
  try {
    const { chart, index } = chartTransferSource(button, editorBlock);
    const rows = chartFileRows(chart);
    const file = serializeDelimitedFile(rows, selectedFormat.delimiter, {
      byteLimit: 5 * 1024 * 1024,
      nulMessage: "NUL文字を含むグラフは書き出せません。"
    });
    const fileName = chartFileExportName(currentNote()?.title, index, selectedFormat.extension);
    await downloadDelimitedFile(new Blob([file.text], { type: selectedFormat.mimeType }), fileName, document);
    chartTransferStatus(host, editorBlock, `${selectedFormat.label}ファイルを保存しました（${chart.items.length}項目・${chart.series?.length || 1}系列）`);
  } catch (error) {
    const expectedInputError = error?.name === "TableFileImportError"
      || /(?:有限|NUL|名前が空欄|1〜50項目)/.test(String(error?.message || ""));
    if (!expectedInputError) console.error("Chart file export failed", error);
    chartTransferStatus(host, editorBlock, error?.message || "ファイルを書き出せませんでした");
  } finally {
    chartFileExportButtons.delete(button);
    button.disabled = false;
    button.removeAttribute("aria-busy");
    if (restoreFocus && button.isConnected && document.activeElement === document.body) {
      button.focus({ preventScroll: true });
    }
  }
}

function renderChartDataTable(chart, blockIndex, copyEnabled) {
  const transfer = copyEnabled ? chartTsvCopyControls(blockIndex) : "";
  if (!chart.appearance.showDataTable) return transfer;
  const table = chartDataTable(chart);
  if (!table) return "";
  const pieColors = chart.chartType === "pie" ? resolvedPieItemColors(chart) : null;
  const swatch = (color) => color ? `<span class="chart-data-table-swatch" aria-hidden="true" style="background:${escapeAttr(color)}"></span>` : "";
  const columns = table.columns.map((column) => {
    const detail = [column.kind, column.axis, column.unit ? `単位: ${column.unit}` : ""].filter(Boolean).join("・");
    return `<th scope="col">${pieColors ? "" : swatch(column.color)}${escapeHtml(column.name)}${detail ? `<span class="chart-data-table-detail">${escapeHtml(detail)}</span>` : ""}</th>`;
  }).join("");
  const rows = table.rows.map((row) => `<tr><th scope="row">${swatch(pieColors?.get(row.id))}${escapeHtml(row.label)}</th>${row.values.map((value) => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`).join("");
  return `${transfer}<div class="chart-data-table-scroll" role="region" tabindex="0" aria-label="${escapeAttr(table.caption)}"><table class="chart-data-table"><caption>${escapeHtml(table.caption)}</caption><thead><tr><th scope="col">項目</th>${columns}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderChartBlock(chartValue, blockIndex, options = {}) {
  const html = renderChartBlockContent(chartValue, blockIndex, options);
  const seriesCaption = !chartValue.title?.trim() && chartValue.chartType === "pie" && chartValue.series?.length > 1
    ? resolvePieSeries(chartValue).name : "";
  const reportHtml = html.replace("<figure ", `<figure data-report-kind="figure" data-report-key="chart-${blockIndex}" data-report-empty-caption="${!chartValue.title?.trim()}" data-report-series-caption="${escapeAttr(seriesCaption)}" `);
  return reportHtml.replace(/<\/figure>$/, () => (citationRenderContext ? renderContentCitations(chartValue.citationIds) : "") + "</figure>");
}

function renderChartBlockContent(chartValue, blockIndex, { editable = true } = {}) {
  const chart = normalizeChartBlock(chartValue, `chart-${blockIndex + 1}`);
  const pieSeries = chart.chartType === "pie" ? resolvePieSeries(chart) : null;
  const items = chartDisplayItems(chart, pieSeries || chart.series[0]);
  const title = chart.title || `グラフ${blockIndex + 1}`;
  const controls = editable
    ? `<button class="chart-block-edit" type="button" data-chart-id="${escapeAttr(chart.id)}" data-chart-index="${blockIndex}" aria-label="${escapeAttr(`${title}を編集`)}">編集</button>`
    : "";
  let accessibleItems = chartAccessibleItems(chart);
  const validationError = chartValidationError(chart);
  if (validationError) return `<figure class="chart-block" data-chart-id="${escapeAttr(chart.id)}"><figcaption>${escapeHtml(title)}</figcaption>${controls}<p class="chart-block-status" role="status">${escapeHtml(validationError)}</p></figure>`;
  if (chart.chartType === "pie") {
    const pieColors = resolvedPieItemColors(chart, pieSeries);
    const pie = pieChartSegments(items.map((item) => ({
      ...item,
      color: pieColors.get(item.id)
    })));
    const centerX = 140;
    const centerY = 130;
    const radius = 92;
    const segmentsById = new Map(pie.segments.map((segment) => [segment.id, segment]));
    const reportPieLabels = document.body.classList.contains("report-preview-mode");
    const occupiedPieLabels = [];
    const slices = items.map((item) => {
      const segment = segmentsById.get(item.id);
      if (!segment) {
        // Zero values have no sector; retain their original item order for keyboard access.
        const description = chartDataDescription(chart, item, pieSeries, item.value, 0);
        return `<circle ${chartDatumAttributes(item, pieSeries, description)} cx="${centerX}" cy="${centerY}" r="0" fill="none"><title>${escapeHtml(description)}</title></circle>`;
      }
      const label = chartPieLabel(segment, chart.unit, chart.appearance.pieLabelMode);
      const middle = (segment.startAngle + segment.endAngle) / 2;
      const labelX = centerX + Math.cos(middle) * (radius * 0.61);
      const originalLabelY = centerY + Math.sin(middle) * (radius * 0.61);
      let labelY = originalLabelY;
      let leader = "";
      if (reportPieLabels && label) {
        // Keep every value visible in a static report, including narrow slices.
        // The connector retains the association when nearby labels are moved.
        const halfWidth = Array.from(label).length * 4;
        const overlaps = () => occupiedPieLabels.some(box =>
          Math.abs(box.x - labelX) < box.halfWidth + halfWidth + 2
          && Math.abs(box.y - labelY) < 16);
        while (overlaps() && labelY >= 28) labelY -= 16;
        occupiedPieLabels.push({ x: labelX, y: labelY, halfWidth });
        if (labelY !== originalLabelY) leader = `<line class="chart-block-axis" x1="${labelX}" y1="${originalLabelY}" x2="${labelX}" y2="${labelY}"/>`;
      }
      const description = chartDataDescription(chart, segment, pieSeries, segment.value, segment.percentage);
      return `<g><title>${escapeHtml(description)}</title>${chartPiePath(segment, centerX, centerY, radius, chartDatumAttributes(segment, pieSeries, description))}${leader}${label ? `<text class="chart-block-pie-label" x="${labelX}" y="${labelY}" text-anchor="middle" dominant-baseline="middle">${escapeHtml(label)}</text>` : ""}</g>`;
    }).join("");
    const percentages = new Map(pie.segments.map((segment) => [segment.id, segment.percentage]));
    accessibleItems = items.map((item) => `<li>${escapeHtml(chartDataDescription(chart, item, pieSeries, item.value, percentages.get(item.id) || 0))}</li>`).join("");
    const empty = pie.total > 0 ? "" : `<text class="chart-block-empty" x="180" y="130" text-anchor="middle">円グラフを表示できる有効な数値がありません</text>`;
    const legend = chart.appearance.showLegend
      ? `<ul class="chart-block-legend" aria-label="${escapeAttr(`${title}の凡例`)}">${items.map((item) => `<li><span class="chart-block-legend-swatch" style="background:${escapeAttr(pieColors.get(item.id) || PIE_CHART_COLORS[0])}"></span><span>${escapeHtml(`${chartLabel(item.label, 20)}: ${chartDisplayNumber(item.value)}${chart.unit}`)}</span></li>`).join("")}</ul>`
      : "";
    const pieTitle = chart.series.length > 1 ? `${title}（${pieSeries.name}）` : title;
    const pieAriaLabel = `${title}${chart.unit ? `（単位: ${chart.unit}）` : ""}（表示系列: ${pieSeries.name}）`;
    return `<figure class="chart-block chart-block-pie" data-chart-id="${escapeAttr(chart.id)}" data-chart-series-id="${escapeAttr(pieSeries.id)}"><figcaption>${escapeHtml(pieTitle)}</figcaption>${controls}<div class="chart-block-pie-layout"><div class="chart-block-scroll" role="region" tabindex="0" aria-label="${escapeAttr(pieTitle)}"><svg viewBox="0 0 360 260" role="img" aria-label="${escapeAttr(pieAriaLabel)}">${slices}${empty}</svg></div>${legend}</div><ul class="sr-only">${accessibleItems || "<li>有効な項目はありません</li>"}</ul>${chartPngControls(blockIndex, Boolean(controls))}${renderChartDataTable(chart, blockIndex, Boolean(controls))}</figure>`;
  }
  const combo = chart.chartType === "combo";
  const visibleSeriesCount = chartDisplaySeries(chart).length;
  const valueSlotWidth = Math.max(32, ...chart.series.flatMap((series) => series.values.map((value) => chartTextWidth(chartValueLabel(value)) + 8)));
  const baseWidth = Math.max(420, chart.items.filter((item) => item.label).length * Math.max(74, visibleSeriesCount * (chart.chartType === "line" || combo || chart.appearance.barMode === "grouped" ? valueSlotWidth : 32) + 34) + 76);
  const height = 260;
  const baseline = 196;
  if (chart.chartType === "line") {
    const reportLine = document.body.classList.contains("report-preview-mode");
    const lineSeries = chartDisplaySeries(chart).map((series) => ({ series, items: chartDisplayItems(chart, series) }));
    const maximum = chartValueRange(lineSeries.flatMap(({ items: seriesItems }) => seriesItems));
    const axis = chartValueAxisLayout(maximum, { availableSpace: 154 });
    const lineLayout = {
      axisX: axis.margin + 6,
      axisTop: 40,
      axisLabelX: axis.margin,
      plotLeft: axis.margin + 50,
      plotRight: Math.max(document.body.classList.contains("report-preview-mode") ? 64 : 18, valueSlotWidth / 2),
      plotTop: 42,
      baseline,
      valueOffset: 8,
      valueMinimumY: 34
    };
    const naturalLineWidth = Math.max(baseWidth, lineChartWidth(chart.items), lineLayout.plotLeft + lineLayout.plotRight + lineSeries[0]?.items.length * 74 + 6);
    // Reuse responsive label selection instead of shrinking a wide SVG's text
    // below readable print sizes. The full item/value list remains in Report.
    const lineWidth = document.body.classList.contains("report-preview-mode") ? Math.min(540, naturalLineWidth) : naturalLineWidth;
    const categoryEntries = chartCategoryLabels(lineSeries[0]?.items, { plotWidth: lineWidth - lineLayout.plotLeft - lineLayout.plotRight });
    const categoryById = new Map(categoryEntries.map((entry) => [entry.item.id, entry]));
    const lineZero = baseline - chartValueRatio(0, maximum) * (baseline - lineLayout.plotTop);
    const valueLabelOptions = { left: lineLayout.plotLeft - 40, right: lineWidth - 4, hideOnCollision: reportLine, bottom: reportLine ? baseline - 8 : 212, occupied: [{ x: lineLayout.axisX, y: lineZero - 2, width: lineWidth - lineLayout.axisX, height: 4 }] };
    const categoryY = maximum.minimum < 0 ? baseline + 36 : baseline + 18;
    const lines = lineSeries.map(({ series, items: seriesItems }, seriesIndex) => {
      const points = lineChartPoints(seriesItems, lineWidth, {
        left: lineLayout.plotLeft,
        right: lineLayout.plotRight,
        top: lineLayout.plotTop,
        baseline: lineLayout.baseline,
        range: maximum
      });
      return chartLineSeriesMarkup(chart, series, points, { valueLabelOptions, categoryById: seriesIndex === 0 ? categoryById : null, categoryY });
    }).join("");
    const omittedValues = reportLine && chart.appearance.showValues && (lines.match(/class="chart-block-value"/g) || []).length < lineSeries.reduce((count, { items }) => count + items.length, 0);
    const valueNotice = omittedValues ? '<p class="chart-block-series-notice">重なりを避けるため、一部の数値ラベルを省略しています。全項目・全系列の数値は下の一覧で確認できます。</p>' : "";
    const empty = lineSeries.some(({ items: seriesItems }) => seriesItems.length) ? "" : `<text class="chart-block-empty" x="${lineWidth / 2}" y="${height / 2}" text-anchor="middle">項目名と有限な数値を入力してください</text>`;
    const legend = chart.appearance.showLegend
      ? `<ul class="chart-block-legend" aria-label="${escapeAttr(`${title}の凡例`)}">${chartDisplaySeries(chart).map((series) => `<li><span class="chart-block-line-legend-swatch" style="color:${escapeAttr(series.color)}"></span><span>${escapeHtml(series.name)}</span></li>`).join("")}</ul>`
      : "";
    const zeroLine = chartZeroLine(maximum, { left: lineLayout.axisX, right: lineWidth - lineLayout.plotRight, top: lineLayout.plotTop, bottom: baseline });
    const numericAxis = chartVerticalTickMarkup(axis, maximum, { x: lineLayout.axisLabelX, top: lineLayout.plotTop, baseline: lineLayout.baseline });
    return `<figure class="chart-block chart-block-line" data-chart-id="${escapeAttr(chart.id)}"><figcaption>${escapeHtml(title)}</figcaption>${controls}<div class="chart-block-line-layout"><div class="chart-block-scroll" role="region" tabindex="0" aria-label="${escapeAttr(title)}"><svg viewBox="0 0 ${lineWidth} ${height}" role="img" aria-label="${escapeAttr(`${title}${chart.unit ? `（単位: ${chart.unit}）` : ""}`)}"><line class="chart-block-axis" x1="${lineLayout.axisX}" y1="${lineLayout.axisTop}" x2="${lineLayout.axisX}" y2="${lineLayout.baseline}"/>${zeroLine}${numericAxis}${chartUnitMarkup(chart.unit, lineLayout.axisX + 6, 18, lineWidth - lineLayout.axisX - lineLayout.plotRight)}${lines}${empty}</svg></div>${legend}</div>${valueNotice}<ul class="sr-only">${accessibleItems || "<li>有効な項目はありません</li>"}</ul>${chartPngControls(blockIndex, Boolean(controls))}${renderChartDataTable(chart, blockIndex, Boolean(controls))}</figure>`;
  }
  if (!combo && chart.appearance.barOrientation === "horizontal") return renderHorizontalBarChart(chart, { title, controls, accessibleItems, blockIndex });
  const barItems = chart.items.filter((item) => item.label);
  const percentStacked = !combo && chart.appearance.barMode === "percent-stacked";
  const stacked = !combo && (chart.appearance.barMode === "stacked" || percentStacked);
  const showStackTotals = shouldShowStackTotals(chart);
  const dual = combo && chart.appearance.comboAxisMode === "dual";
  const comboAxes = dual ? comboAxisRanges(chart) : null;
  const maximum = dual ? comboAxes.leftRange : stacked ? chartBarAxisMaximum(chart, barItems, { stacked, percentStacked })
    : chartValueRange(chart.series.flatMap((series) => chartDisplayItems(chart, series)));
  const stackTotals = showStackTotals ? chartDivergingStacks(chart.items, chart.series).groups.flatMap((group) => group.totals) : [];
  const hasNegativeTotals = stackTotals.some((total) => total.side === "negative");
  const barBaseline = baseline - (hasNegativeTotals ? 24 : 0);
  const axisOptions = { availableSpace: barBaseline - (showStackTotals ? 64 : 54) };
  const axis = dual ? comboValueAxisLayout(maximum, axisOptions) : chartValueAxisLayout(maximum, axisOptions);
  const rightAxis = dual ? comboValueAxisLayout(comboAxes.rightRange, axisOptions) : null;
  const axisX = axis.margin + 6;
  const plotLeft = axisX + 10;
  const plotRight = dual ? rightAxis.margin + 16 : 18;
  const totalSlotWidth = hasNegativeTotals ? Math.max(0, ...stackTotals.map((total) => chartTextWidth(chartStackTotalDisplay(total)) + 16)) : 0;
  const width = Math.max(baseWidth, barItems.length * Math.max(74, totalSlotWidth, visibleSeriesCount * 32 + 34) + plotLeft + plotRight + 6);
  const categoryEntries = chartCategoryLabels(barItems, { plotWidth: width - plotLeft - plotRight });
  const categoryById = new Map(categoryEntries.map((entry) => [entry.item.id, entry]));
  const stackedPlotTop = showStackTotals ? 64 : 54;
  const stackedLayout = stacked
    ? stackedBarSegments(chart.items, chart.series, { left: plotLeft, right: plotRight, width, top: stackedPlotTop, baseline: barBaseline, mode: percentStacked ? "percent-stacked" : "stacked" })
    : null;
  if (percentStacked) accessibleItems = chartAccessibleItems(chart, stackedLayout);
  else if (showStackTotals) accessibleItems = chartAccessibleItems(chart, null, stackedLayout?.groups);
  const groupedLayout = stacked ? null : combo
    ? comboChartLayout(chart, { left: plotLeft, right: plotRight, width, top: stackedPlotTop, baseline: barBaseline })
    : groupedBarLayout(chart.items, chart.series, { left: plotLeft, right: plotRight, width, top: stackedPlotTop, baseline: barBaseline, range: maximum });
  const barZero = baseline - chartValueRatio(0, maximum) * (baseline - stackedPlotTop);
  const valueLabelOptions = { left: plotLeft, right: dual ? width - plotRight - 8 : width - 4, top: dual || (combo && chart.appearance.leftAxisTitle) ? 46 : 24, hideOnCollision: combo,
    bottom: combo && maximum.minimum >= 0 ? 194 : 212,
    occupied: [{ x: axisX, y: barZero - 2, width: width - axisX, height: 4 }] };
  if (combo) {
    // Reserve marks before labels; omit a label if no free position remains.
    valueLabelOptions.occupied.push(...groupedLayout.segments.map(({ x, y, width, height }) => ({ x, y, width, height })));
    groupedLayout.points.forEach((point, index, points) => {
      valueLabelOptions.occupied.push({ x: point.x - 6, y: point.y - 6, width: 12, height: 12 });
      if (!index) return;
      const previous = points[index - 1];
      valueLabelOptions.occupied.push({ x: previous.x - 2, y: Math.min(previous.y, point.y) - 2,
        width: point.x - previous.x + 4, height: Math.abs(point.y - previous.y) + 4 });
    });
  }
  const bars = stacked
    ? (() => {
      const layout = stackedLayout;
      return layout.groups.map((group) => {
        const groupSegments = layout.segments.filter((segment) => segment.itemIndex === group.itemIndex);
        const segments = groupSegments.map((segment) => {
          const description = percentStacked ? chartPercentSegmentDescription(segment, chart.unit) : chartDataDescription(chart, segment.item, segment.series, segment.value);
          const rect = segment.height > 0
            ? `<rect ${chartDatumAttributes(segment.item, segment.series, description)} x="${segment.x}" y="${segment.y}" width="${segment.width}" height="${segment.height}" fill="${escapeAttr(segment.series.color)}"></rect>`
            : `<path ${chartDatumAttributes(segment.item, segment.series, description)} d="M ${segment.x} ${segment.y} L ${segment.x + segment.width} ${segment.y}" fill="none" stroke="none"/>`;
          const visual = percentStacked ? chartPercentDisplay(segment.percentage) : chartValueLabel(segment.value);
          const value = chart.appearance.showValues && segment.height >= 20 && segment.width >= Math.max(28, chartTextWidth(visual) + 4)
            ? `<text class="chart-block-value chart-block-stacked-value${percentStacked ? " chart-block-percent-stacked-value" : ""}" x="${segment.x + segment.width / 2}" y="${segment.y + segment.height / 2}" text-anchor="middle" dominant-baseline="middle">${escapeHtml(visual)}</text>`
            : "";
          const title = description;
          return `<g class="chart-block-bar chart-block-stacked-bar${percentStacked ? " chart-block-percent-stacked-bar" : ""}" data-chart-item-id="${escapeAttr(segment.item.id)}" data-chart-series-id="${escapeAttr(segment.series.id)}"><title>${escapeHtml(title)}</title>${rect}${value}</g>`;
        }).join("");
        const firstSegment = groupSegments[0];
        const labelX = firstSegment.x + firstSegment.width / 2;
        const totalLabel = showStackTotals ? group.totals.map((total) => {
          const tip = barBaseline - total.ratio * (barBaseline - stackedPlotTop);
          const y = total.side === "negative" ? tip + 14 : Math.max(34, tip - 8);
          const description = `${group.item.label}、${chartStackTotalDescription(total, chart.unit)}`;
          return `<title class="chart-block-stacked-total-title">${escapeHtml(description)}</title><text class="chart-block-stacked-total-value" data-chart-total-side="${total.side}" data-chart-total-overflow="${total.overflow}" x="${labelX}" y="${y}" text-anchor="middle" aria-label="${escapeAttr(description)}">${escapeHtml(chartStackTotalDisplay(total))}</text>`;
        }).join("") : "";
        return `<g class="chart-block-bar-group" data-chart-item-id="${escapeAttr(group.item.id)}">${segments}${totalLabel}${chartCategoryLabelMarkup(categoryById.get(group.item.id), labelX, baseline + 18)}</g>`;
      }).join("");
    })()
    : (() => {
      const categoryY = maximum.minimum < 0 ? baseline + 36 : baseline + 18;
      return groupedLayout.groups.map((group) => {
        const seriesBars = group.segments.map((segment) => {
          const { item, series, value: valueNumber, x, y, width: barWidth, height: barHeight, tip } = segment;
          const value = chart.appearance.showValues
            ? chartVerticalValueMarkup(valueNumber, x + barWidth / 2, tip, valueLabelOptions)
            : "";
          const description = chartDataDescription(chart, item, series, valueNumber);
          return `<g class="chart-block-bar" data-chart-item-id="${escapeAttr(item.id)}" data-chart-series-id="${escapeAttr(series.id)}"><title>${escapeHtml(description)}</title><rect ${chartDatumAttributes(item, series, description)} x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" rx="4" fill="${escapeAttr(series.color)}"></rect>${value}</g>`;
        }).join("");
        return `<g class="chart-block-bar-group" data-chart-item-id="${escapeAttr(group.item.id)}">${seriesBars}${chartCategoryLabelMarkup(categoryById.get(group.item.id), group.center, categoryY)}</g>`;
      }).join("");
    })();
  const comboLine = combo ? chartLineSeriesMarkup(chart, groupedLayout.lineSeries, groupedLayout.points, { valueLabelOptions }) : "";
  const empty = barItems.length ? "" : `<text class="chart-block-empty" x="${width / 2}" y="${height / 2}" text-anchor="middle">項目名と有限な数値を入力してください</text>`;
  const legend = chart.appearance.showLegend ? `<ul class="chart-block-legend" aria-label="${escapeAttr(`${title}の凡例`)}">${(combo ? groupedLayout.kinds : chart.series.map((series) => ({ series, kind: "bar" }))).map(({ series, kind }) => `<li><span class="${kind === "line" ? "chart-block-line-legend-swatch" : "chart-block-legend-swatch"}" style="${kind === "line" ? "color" : "background"}:${escapeAttr(series.color)}"></span><span>${escapeHtml(`${series.name}${combo ? `（${chartComboSeriesLabel(chart, kind)}）` : ""}`)}</span></li>`).join("")}</ul>` : "";

  const zeroLine = chartZeroLine(maximum, { left: axisX, right: width - plotRight + (dual ? 10 : 0), top: stackedPlotTop, bottom: barBaseline });
  const numericAxis = chartVerticalTickMarkup(axis, maximum, { x: axis.margin, top: stackedPlotTop, baseline: barBaseline, suffix: percentStacked ? "%" : "", className: dual ? "chart-block-left-axis-value" : percentStacked ? "chart-block-percent-axis-value" : "", axisSide: dual ? "左軸" : "", unit: chart.unit });
  const rightAxisX = width - plotRight + 10;
  const secondaryAxis = dual ? `<line class="chart-block-axis chart-block-right-axis" aria-hidden="true" x1="${rightAxisX}" x2="${rightAxisX}" y1="${stackedPlotTop}" y2="${barBaseline}"/>${chartVerticalTickMarkup(rightAxis, comboAxes.rightRange, { x: rightAxisX + 6, top: stackedPlotTop, baseline: barBaseline, anchor: "start", className: "chart-block-right-axis-value", axisSide: "右軸", unit: chart.appearance.comboSecondaryUnit })}` : "";
  const leftAxisTitle = combo ? formatChartAxisTitle(chart.appearance.leftAxisTitle, chart.unit) : chart.unit;
  const rightAxisTitle = dual ? formatChartAxisTitle(chart.appearance.rightAxisTitle, chart.appearance.comboSecondaryUnit) : "";
  const unit = dual
    ? chartUnitMarkup(`左軸・棒: ${leftAxisTitle || "単位なし"}`, 8, 18, width / 2 - 20)
      + chartUnitMarkup(`右軸・折れ線: ${rightAxisTitle || "単位なし"}`, width / 2 + 8, 18, width / 2 - 20)
    : chartUnitMarkup(percentStacked ? "構成比（%）" : leftAxisTitle, axisX + 6, 18, width - axisX - plotRight);
  const ariaLabel = percentStacked
    ? `${title}（100%積み上げ、元データの単位: ${chart.unit || "なし"}）`
    : dual ? `${title}（複合グラフ、左右2軸。棒・左軸: ${leftAxisTitle || "単位なし"}、折れ線・右軸: ${rightAxisTitle || "単位なし"}。左右で尺度が異なります）`
    : `${title}${combo ? "（複合グラフ、単一Y軸）" : ""}${combo && chart.appearance.leftAxisTitle ? `（左軸: ${leftAxisTitle}）` : chart.unit ? `（単位: ${chart.unit}）` : ""}`;
  return `<figure class="chart-block chart-block-bar-chart${combo ? " chart-block-combo" : ""}${dual ? " chart-block-combo-dual" : ""}" data-chart-id="${escapeAttr(chart.id)}" data-chart-bar-mode="${combo ? "grouped" : escapeAttr(chart.appearance.barMode)}"><figcaption>${escapeHtml(title)}</figcaption>${controls}<div class="chart-block-bar-layout"><div class="chart-block-scroll" role="region" tabindex="0" aria-label="${escapeAttr(title)}"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeAttr(ariaLabel)}"><line class="chart-block-axis"${dual ? ' aria-hidden="true"' : ""} x1="${axisX}" y1="${stackedPlotTop}" x2="${axisX}" y2="${barBaseline}"/>${zeroLine}${unit}${numericAxis}${secondaryAxis}${bars}${comboLine}${empty}</svg></div>${legend}</div>${dual ? `<p class="chart-block-series-notice">左右で尺度が異なります。高さや傾きだけで値を比較しないでください。</p>` : ""}<ul class="sr-only">${accessibleItems || "<li>有効な項目はありません</li>"}</ul>${chartPngControls(blockIndex, Boolean(controls))}${renderChartDataTable(chart, blockIndex, Boolean(controls))}</figure>`;
}

function renderChartEditorPreview(host, chart, blockIndex) {
  closeChartTooltip();
  if (host) {
    host.innerHTML = renderChartBlock(chart, blockIndex, { editable: false });
    bindChartDataTooltips(host);
  }
}

function chartSeriesValueAriaLabel(itemIndex, seriesName, seriesCount) {
  return seriesCount === 1
    ? `${itemIndex + 1}件目の数値`
    : `${itemIndex + 1}件目の${seriesName}の数値`;
}

function chartItemAccessibleName(item, itemIndex) {
  return String(item?.label || "").trim() || `${itemIndex + 1}件目の項目`;
}

function chartSeriesAccessibleName(series, seriesIndex) {
  return String(series?.name || "").trim() || `${seriesIndex + 1}件目の系列`;
}

function syncChartItemMoveActionLabels(itemRow, item, itemIndex) {
  const itemName = chartItemAccessibleName(item, itemIndex);
  itemRow?.querySelector('button[data-chart-action="move-item-up"]')?.setAttribute("aria-label", `${itemName}を上へ移動`);
  itemRow?.querySelector('button[data-chart-action="move-item-down"]')?.setAttribute("aria-label", `${itemName}を下へ移動`);
}

function syncChartSeriesMoveActionLabels(seriesRow, series, seriesIndex) {
  const seriesName = chartSeriesAccessibleName(series, seriesIndex);
  seriesRow?.querySelector('button[data-chart-action="move-series-up"]')?.setAttribute("aria-label", `${seriesName}を上へ移動`);
  seriesRow?.querySelector('button[data-chart-action="move-series-down"]')?.setAttribute("aria-label", `${seriesName}を下へ移動`);
}

function firstInvalidChartNumberInput(editorBlock) {
  return [...editorBlock.querySelectorAll('input[data-chart-series-value]')]
    .find((input) => !setChartNumberValidity(input));
}

let activeChartTsvDialog = null;

function closeChartTsvDialog() {
  if (!activeChartTsvDialog) return;
  const { dialog, trigger } = activeChartTsvDialog;
  activeChartTsvDialog = null;
  dialog.close();
  dialog.remove();
  if (trigger.isConnected) trigger.focus({ preventScroll: true });
}

function openChartTsvDialog(editorBlock, trigger) {
  closeChartTsvDialog();
  const blockIndex = Number(editorBlock.dataset.chartIndex);
  const chartId = editorBlock.dataset.chartId;
  const snapshotKey = editorBlock.dataset.chartSnapshotKey;
  const noteId = currentNote()?.id;
  const dialog = document.createElement("dialog");
  dialog.className = "chart-tsv-dialog";
  dialog.setAttribute("aria-labelledby", "chart-tsv-title");
  const heading = document.createElement("h2");
  heading.id = "chart-tsv-title";
  heading.textContent = "表データを貼り付け";
  const help = document.createElement("p");
  help.id = "chart-tsv-help";
  help.textContent = "Excel・Googleスプレッドシートの表をTSV（タブ区切り）で貼り付けます。1行目は系列名、1列目は項目名です（最大50項目・3系列）。表全体を置き換えます。反映後に「入力を確定」で保存してください。";
  const example = document.createElement("pre");
  example.textContent = "項目\t売上\t利益\n1月\t100\t20\n2月\t120\t25";
  const label = document.createElement("label");
  label.textContent = "TSV表データ";
  const input = document.createElement("textarea");
  input.rows = 6;
  input.setAttribute("aria-label", "TSV表データ");
  input.setAttribute("aria-describedby", "chart-tsv-help chart-tsv-error");
  input.spellcheck = false;
  label.append(input);
  const error = document.createElement("p");
  error.id = "chart-tsv-error";
  error.setAttribute("role", "status");
  const summary = document.createElement("p");
  summary.className = "chart-tsv-summary";
  summary.setAttribute("aria-live", "polite");
  const preview = document.createElement("div");
  preview.className = "chart-tsv-preview";
  preview.tabIndex = 0;
  preview.setAttribute("role", "region");
  preview.setAttribute("aria-label", "貼り付け内容のプレビュー");
  const actions = document.createElement("div");
  actions.className = "chart-tsv-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "キャンセル";
  cancel.addEventListener("click", closeChartTsvDialog);
  const apply = document.createElement("button");
  apply.type = "button";
  apply.textContent = "貼り付け内容を反映";
  apply.disabled = true;
  actions.append(cancel, apply);
  dialog.append(heading, help, example, label, error, summary, preview, actions);
  let parsed = null;
  input.addEventListener("input", () => {
    parsed = parseChartTsv(input.value);
    preview.replaceChildren();
    summary.textContent = "";
    apply.disabled = !parsed.ok;
    input.setAttribute("aria-invalid", String(!parsed.ok));
    if (!parsed.ok) {
      const detail = parsed.error;
      error.textContent = detail.row + "行 " + detail.column + "列「" + detail.value + "」: " + detail.reason;
      return;
    }
    error.textContent = "";
    summary.textContent = "項目数: " + parsed.table.items.length + "、系列数: " + parsed.table.series.length;
    const table = document.createElement("table");
    const head = table.createTHead().insertRow();
    ["項目", ...parsed.table.series.map((series) => series.name)].forEach((name) => {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = name;
      head.append(cell);
    });
    const body = table.createTBody();
    parsed.table.items.forEach((item, index) => {
      const row = body.insertRow();
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = item.label;
      row.append(name);
      parsed.table.series.forEach((series) => { row.insertCell().textContent = String(series.values[index]); });
    });
    preview.append(table);
  });
  apply.addEventListener("click", () => {
    if (!parsed?.ok || currentNote()?.id !== noteId) return;
    const block = currentChartBlock(blockIndex, chartId, snapshotKey);
    const snapshot = chartEditorOriginalCharts.get(snapshotKey);
    if (!block || !snapshot) { closeChartTsvDialog(); return; }
    const next = replaceChartTable(block.chart, parsed.table, {
      items: parsed.table.items.map((_, index) => block.chart.items[index]?.id || crypto.randomUUID()),
      series: parsed.table.series.map((_, index) => block.chart.series[index]?.id || crypto.randomUUID())
    });
    // Keep even a type-invalid table in the edit session, never in the note/save queue.
    snapshot.draft = next;
    snapshot.deferSave = true;
    closeChartTsvDialog();
    renderChartBlockEditors();
    const restored = chartBlockEditors.querySelector('[data-chart-snapshot-key="' + CSS.escape(snapshotKey) + '"]');
    restored?.focus({ preventScroll: true });
    chartEditorStatus(restored, chartValidationError(next) || "表データを反映しました。「入力を確定」で保存してください。");
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const targets = [...dialog.querySelectorAll('textarea, button:not(:disabled), [tabindex="0"]')];
    const first = targets[0];
    const last = targets.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeChartTsvDialog(); });
  document.body.append(dialog);
  activeChartTsvDialog = { dialog, trigger };
  dialog.showModal();
  input.focus();
}

function createChartEditor(chartValue, blockIndex, snapshotKey) {
  const chart = normalizeChartBlock(chartValue, `chart-${blockIndex + 1}`);
  const pieColors = chart.chartType === "pie" ? resolvedPieItemColors(chart) : null;
  const article = document.createElement("article");
  article.className = "chart-block-editor";
  article.dataset.chartId = chart.id;
  article.dataset.chartIndex = String(blockIndex);
  article.dataset.chartSnapshotKey = snapshotKey;
  article.tabIndex = -1;
  const header = document.createElement("div");
  header.className = "chart-block-editor-head";
  const title = document.createElement("strong");
  title.textContent = `グラフ ${blockIndex + 1}`;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "danger-button";
  remove.dataset.chartAction = "delete-chart";
  remove.textContent = "グラフを削除";
  const sources = document.createElement("button");
  sources.type = "button";
  sources.textContent = "共通Sourceを選択";
  sources.addEventListener("click", () => {
    const block = currentChartBlock(blockIndex, chart.id, snapshotKey);
    if (block) openContentSourceEditor("chart", { ...block, index: blockIndex }, snapshotKey);
  });
  header.append(title, sources, remove);
  const fields = document.createElement("div");
  fields.className = "chart-block-fields";
  [["title", "タイトル", "例: テスト得点"], ["unit", "単位", "例: 点"]].forEach(([field, label, placeholder]) => {
    const wrapper = document.createElement("label");
    wrapper.textContent = label;
    const input = document.createElement("input");
    input.type = "text";
    input.dataset.chartField = field;
    input.value = chart[field];
    input.placeholder = placeholder;
    input.setAttribute("aria-label", `グラフ${blockIndex + 1}の${label}`);
    wrapper.append(input);
    fields.append(wrapper);
  });
  const chartTypeLabel = document.createElement("label");
  chartTypeLabel.textContent = "グラフの種類";
  const chartType = document.createElement("select");
  chartType.dataset.chartField = "chartType";
  chartType.setAttribute("aria-label", `グラフ${blockIndex + 1}の種類`);
  [["bar", "棒グラフ"], ["line", "折れ線グラフ"], ["combo", "複合"], ["pie", "円グラフ"]].forEach(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    option.selected = chart.chartType === value;
    chartType.append(option);
  });
  chartTypeLabel.append(chartType);
  fields.append(chartTypeLabel);
  const appearance = document.createElement("div");
  appearance.className = "chart-block-appearance";
  const dataTableLabel = document.createElement("label");
  dataTableLabel.className = "chart-block-appearance-checkbox";
  const dataTable = document.createElement("input");
  dataTable.type = "checkbox";
  dataTable.dataset.chartField = "showDataTable";
  dataTable.checked = chart.appearance.showDataTable;
  dataTable.setAttribute("aria-label", `グラフ${blockIndex + 1}のデータ表を表示`);
  dataTableLabel.append(dataTable, document.createTextNode("データ表を表示"));
  appearance.append(dataTableLabel);
  if (chart.chartType !== "pie") {
    const valuesLabel = document.createElement("label");
    valuesLabel.className = "chart-block-appearance-checkbox";
    const values = document.createElement("input");
    values.type = "checkbox";
    values.dataset.chartField = "showValues";
    values.checked = chart.appearance.showValues;
    const valuesText = chart.chartType === "combo" ? "数値を表示" : chart.chartType === "line" ? "データ点の数値を表示" : "棒の上に数値を表示";
    values.setAttribute("aria-label", `グラフ${blockIndex + 1}の${valuesText}`);
    valuesLabel.append(values, document.createTextNode(valuesText));
    appearance.append(valuesLabel);
    if (chart.chartType === "bar") {
      const barModeLabel = document.createElement("label");
      barModeLabel.textContent = "棒の表示方法";
      const barMode = document.createElement("select");
      barMode.dataset.chartField = "barMode";
      barMode.setAttribute("aria-label", `グラフ${blockIndex + 1}の棒の表示方法`);
      [["grouped", "集合"], ["stacked", "積み上げ"], ["percent-stacked", "100%積み上げ"]].forEach(([value, label]) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        option.selected = chart.appearance.barMode === value;
        barMode.append(option);
      });
      barModeLabel.append(barMode);
      appearance.append(barModeLabel);
      const orientationLabel = document.createElement("label");
      orientationLabel.textContent = "向き";
      const orientation = document.createElement("select");
      orientation.dataset.chartField = "barOrientation";
      orientation.setAttribute("aria-label", `グラフ${blockIndex + 1}の棒の向き`);
      [["vertical", "縦"], ["horizontal", "横"]].forEach(([value, label]) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        option.selected = chart.appearance.barOrientation === value;
        orientation.append(option);
      });
      orientationLabel.append(orientation);
      appearance.append(orientationLabel);
      if (chart.appearance.barMode === "stacked") {
        const totalsLabel = document.createElement("label");
        totalsLabel.className = "chart-block-appearance-checkbox";
        const totals = document.createElement("input");
        totals.type = "checkbox";
        totals.dataset.chartField = "showStackTotals";
        totals.checked = chart.appearance.showStackTotals;
        totals.setAttribute("aria-label", `グラフ${blockIndex + 1}の合計値を表示`);
        totalsLabel.append(totals, document.createTextNode("合計値を表示"));
        appearance.append(totalsLabel);
      }
      const legendLabel = document.createElement("label");
      legendLabel.className = "chart-block-appearance-checkbox";
      const legend = document.createElement("input");
      legend.type = "checkbox";
      legend.dataset.chartField = "showLegend";
      legend.checked = chart.appearance.showLegend;
      legend.setAttribute("aria-label", `グラフ${blockIndex + 1}の凡例を表示`);
      legendLabel.append(legend, document.createTextNode("凡例を表示"));
      appearance.append(legendLabel);
    }
    if (chart.chartType === "line" || chart.chartType === "combo") {
      const pointsLabel = document.createElement("label");
      pointsLabel.className = "chart-block-appearance-checkbox";
      const points = document.createElement("input");
      points.type = "checkbox";
      points.dataset.chartField = "showPoints";
      points.checked = chart.appearance.showPoints;
      points.setAttribute("aria-label", `グラフ${blockIndex + 1}のデータ点を表示`);
      pointsLabel.append(points, document.createTextNode("データ点を表示"));
      const legendLabel = document.createElement("label");
      legendLabel.className = "chart-block-appearance-checkbox";
      const legend = document.createElement("input");
      legend.type = "checkbox";
      legend.dataset.chartField = "showLegend";
      legend.checked = chart.appearance.showLegend;
      legend.setAttribute("aria-label", `グラフ${blockIndex + 1}の凡例を表示`);
      legendLabel.append(legend, document.createTextNode("凡例を表示"));
      appearance.append(pointsLabel, legendLabel);
    }
  } else {
    const pieSeriesLabel = document.createElement("label");
    pieSeriesLabel.textContent = "表示する系列";
    const pieSeries = document.createElement("select");
    pieSeries.dataset.chartField = "pieSeriesId";
    pieSeries.disabled = chart.series.length <= 1;
    pieSeries.setAttribute("aria-label", `グラフ${blockIndex + 1}の表示する系列`);
    chart.series.forEach((series) => {
      const option = document.createElement("option");
      option.value = series.id;
      option.textContent = series.name;
      option.selected = chart.appearance.pieSeriesId === series.id;
      pieSeries.append(option);
    });
    pieSeriesLabel.append(pieSeries);
    const legendLabel = document.createElement("label");
    legendLabel.className = "chart-block-appearance-checkbox";
    const legend = document.createElement("input");
    legend.type = "checkbox";
    legend.dataset.chartField = "showLegend";
    legend.checked = chart.appearance.showLegend;
    legend.setAttribute("aria-label", `グラフ${blockIndex + 1}の凡例を表示`);
    legendLabel.append(legend, document.createTextNode("凡例を表示"));
    const labelModeLabel = document.createElement("label");
    labelModeLabel.textContent = "円グラフのラベル";
    const labelMode = document.createElement("select");
    labelMode.dataset.chartField = "pieLabelMode";
    labelMode.setAttribute("aria-label", `グラフ${blockIndex + 1}の円グラフのラベル`);
    [["percentage", "割合"], ["value", "数値"], ["none", "表示しない"]].forEach(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.selected = chart.appearance.pieLabelMode === value;
      labelMode.append(option);
    });
    labelModeLabel.append(labelMode);
    appearance.append(pieSeriesLabel, legendLabel, labelModeLabel);
  }
  if (chart.chartType === "combo") {
    const label = document.createElement("label");
    label.textContent = "折れ線にする系列";
    const select = document.createElement("select");
    select.dataset.chartField = "comboLineSeriesId";
    select.setAttribute("aria-label", `グラフ${blockIndex + 1}の折れ線にする系列`);
    chart.series.forEach((series) => {
      const option = document.createElement("option");
      option.value = series.id;
      option.textContent = series.name;
      option.selected = chart.appearance.comboLineSeriesId === series.id;
      select.append(option);
    });
    label.append(select);
    appearance.append(label);
    const axisLabel = document.createElement("label");
    axisLabel.textContent = "軸モード";
    const axisMode = document.createElement("select");
    axisMode.dataset.chartField = "comboAxisMode";
    axisMode.setAttribute("aria-label", `グラフ${blockIndex + 1}の軸モード`);
    [["single", "単一軸"], ["dual", "左右2軸"]].forEach(([value, text]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      option.selected = chart.appearance.comboAxisMode === value;
      axisMode.append(option);
    });
    axisLabel.append(axisMode);
    appearance.append(axisLabel);
    const unitInput = fields.querySelector('[data-chart-field="unit"]');
    unitInput.previousSibling.textContent = "左軸の単位";
    unitInput.placeholder = "例: 万円";
    unitInput.setAttribute("aria-label", `グラフ${blockIndex + 1}の左軸の単位`);
    const axisFields = [["leftAxisTitle", "左軸のタイトル", "例: 売上"]];
    if (chart.appearance.comboAxisMode === "dual") axisFields.push(
      ["rightAxisTitle", "右軸のタイトル", "例: 成長率"], ["comboSecondaryUnit", "右軸の単位", "例: %"]
    );
    axisFields.forEach(([field, label, placeholder]) => {
      const wrapper = document.createElement("label");
      wrapper.textContent = label;
      const input = document.createElement("input");
      input.type = "text";
      input.dataset.chartField = field;
      input.value = chart.appearance[field] || "";
      input.placeholder = placeholder;
      input.setAttribute("aria-label", `グラフ${blockIndex + 1}の${label}`);
      wrapper.append(input);
      fields.append(wrapper);
    });
  }
  const unsupportedNotice = document.createElement("p");
  unsupportedNotice.className = "chart-block-series-notice";
  unsupportedNotice.hidden = !["pie", "combo"].includes(chart.chartType);
  unsupportedNotice.textContent = chart.chartType === "combo" ? (chart.appearance.comboAxisMode === "dual" ? "棒は左軸、選択した折れ線は右軸を使います。0位置は共通ですが、左右で単位と尺度が異なります。" : "複合は2〜3系列の縦の集合棒＋折れ線です。全系列で同じ単位・単一Y軸を使います。") : "円グラフでは選択した1系列を表示します。ほかの系列は保持され、棒グラフまたは折れ線グラフへ戻すと再表示されます。";
  const seriesPanel = document.createElement("section");
  seriesPanel.className = "chart-block-series-panel";
  seriesPanel.setAttribute("aria-label", "系列の設定");
  const seriesHeading = document.createElement("p");
  seriesHeading.textContent = `系列（最大3件、現在${chart.series.length}件）`;
  seriesPanel.append(seriesHeading);
  chart.series.forEach((series, seriesIndex) => {
    const row = document.createElement("div");
    row.className = "chart-block-series-row";
    row.dataset.chartSeriesIndex = String(seriesIndex);
    row.dataset.chartSeriesId = series.id;
    const nameLabel = document.createElement("label");
    nameLabel.textContent = `系列${seriesIndex + 1}の名前`;
    const name = document.createElement("input");
    name.type = "text";
    name.dataset.chartSeriesField = "name";
    name.value = series.name;
    name.setAttribute("aria-label", `系列${seriesIndex + 1}の名前`);
    nameLabel.append(name);
    const colorLabel = document.createElement("label");
    colorLabel.textContent = `系列${seriesIndex + 1}の色`;
    const color = document.createElement("input");
    color.type = "color";
    color.dataset.chartSeriesField = "color";
    color.value = series.color;
    const legacyColorLabel = seriesIndex === 0 && chart.chartType !== "pie"
      ? `グラフ${blockIndex + 1}の${chart.chartType === "line" ? "線" : "棒"}の色`
      : `系列${seriesIndex + 1}の色`;
    color.setAttribute("aria-label", legacyColorLabel);
    colorLabel.append(color);
    const seriesActions = document.createElement("div");
    seriesActions.className = "chart-block-series-actions";
    const moveUpButton = document.createElement("button");
    moveUpButton.type = "button";
    moveUpButton.dataset.chartAction = "move-series-up";
    moveUpButton.textContent = "上へ";
    moveUpButton.disabled = seriesIndex === 0;
    const moveDownButton = document.createElement("button");
    moveDownButton.type = "button";
    moveDownButton.dataset.chartAction = "move-series-down";
    moveDownButton.textContent = "下へ";
    moveDownButton.disabled = seriesIndex === chart.series.length - 1;
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.dataset.chartAction = "delete-series";
    deleteButton.setAttribute("aria-label", `系列${seriesIndex + 1}を削除`);
    deleteButton.textContent = "系列を削除";
    deleteButton.disabled = chart.series.length <= 1;
    seriesActions.append(moveUpButton, moveDownButton, deleteButton);
    row.append(nameLabel, colorLabel, seriesActions);
    syncChartSeriesMoveActionLabels(row, series, seriesIndex);
    seriesPanel.append(row);
  });
  const addSeries = document.createElement("button");
  addSeries.type = "button";
  addSeries.dataset.chartAction = "add-series";
  addSeries.textContent = "系列を追加";
  addSeries.disabled = chart.series.length >= 3;
  if (addSeries.disabled) addSeries.setAttribute("aria-describedby", `chart-series-limit-${snapshotKey}`);
  seriesPanel.append(addSeries);
  const seriesLimit = document.createElement("p");
  seriesLimit.className = "chart-block-series-limit";
  seriesLimit.id = `chart-series-limit-${snapshotKey}`;
  seriesLimit.setAttribute("role", "status");
  seriesLimit.textContent = chart.series.length >= 3 ? "系列は最大3つまでです。" : "";
  seriesPanel.append(seriesLimit);
  const table = document.createElement("div");
  table.className = "chart-block-item-table";
  const tableTitle = document.createElement("p");
  tableTitle.textContent = "項目データ（最大50件）";
  table.append(tableTitle);
  const tableHeader = document.createElement("div");
  tableHeader.className = "chart-block-item-row chart-block-item-header";
  const pieItemColors = chart.chartType === "pie";
  const itemRowColumns = `minmax(150px, 1fr)${pieItemColors ? " minmax(104px, 0.45fr)" : ""} repeat(${chart.series.length}, minmax(110px, 0.55fr)) minmax(166px, auto)`;
  tableHeader.style.gridTemplateColumns = itemRowColumns;
  tableHeader.append(Object.assign(document.createElement("span"), { textContent: "項目名" }));
  if (pieItemColors) tableHeader.append(Object.assign(document.createElement("span"), { textContent: "円の色" }));
  chart.series.forEach((series, seriesIndex) => {
    const seriesHeader = document.createElement("span");
    seriesHeader.dataset.chartSeriesHeaderIndex = String(seriesIndex);
    seriesHeader.textContent = series.name;
    tableHeader.append(seriesHeader);
  });
  tableHeader.append(Object.assign(document.createElement("span"), { textContent: "操作" }));
  table.append(tableHeader);
  chart.items.forEach((item, itemIndex) => {
    const row = document.createElement("div");
    row.className = "chart-block-item-row";
    row.dataset.chartItemIndex = String(itemIndex);
    row.dataset.chartItemId = item.id;
    row.style.gridTemplateColumns = itemRowColumns;
    const label = document.createElement("input");
    label.type = "text";
    label.dataset.chartItemField = "label";
    label.value = item.label;
    label.placeholder = "項目名";
    label.setAttribute("aria-label", `${itemIndex + 1}件目の項目名`);
    row.append(label);
    if (pieItemColors) {
      const colorLabel = document.createElement("label");
      colorLabel.className = "chart-block-item-color";
      colorLabel.textContent = "色";
      const color = document.createElement("input");
      color.type = "color";
      color.dataset.chartPieItemColor = "true";
      const paletteIndex = chart.items.slice(0, itemIndex).filter((entry) => entry.label).length;
      color.value = pieColors.get(item.id) || PIE_CHART_COLORS[paletteIndex % PIE_CHART_COLORS.length];
      color.setAttribute("aria-label", `${itemIndex + 1}件目の項目の色`);
      colorLabel.append(color);
      const resetColor = document.createElement("button");
      resetColor.type = "button";
      resetColor.dataset.chartAction = "reset-pie-item-color";
      resetColor.textContent = "既定色へ戻す";
      resetColor.setAttribute("aria-label", `${itemIndex + 1}件目の項目の色を既定色へ戻す`);
      colorLabel.append(resetColor);
      row.append(colorLabel);
    }
    chart.series.forEach((series, seriesIndex) => {
      const value = document.createElement("input");
      value.type = "text";
      value.inputMode = "decimal";
      value.dataset.chartSeriesValue = "true";
      value.dataset.chartSeriesIndex = String(seriesIndex);
      value.value = chartDisplayNumber(series.values[itemIndex]);
      value.placeholder = "数値";
      value.setAttribute("aria-label", chartSeriesValueAriaLabel(itemIndex, series.name, chart.series.length));
      row.append(value);
    });
    const itemActions = document.createElement("div");
    itemActions.className = "chart-block-item-actions";
    const moveUpButton = document.createElement("button");
    moveUpButton.type = "button";
    moveUpButton.dataset.chartAction = "move-item-up";
    moveUpButton.textContent = "上へ";
    moveUpButton.disabled = itemIndex === 0;
    const moveDownButton = document.createElement("button");
    moveDownButton.type = "button";
    moveDownButton.dataset.chartAction = "move-item-down";
    moveDownButton.textContent = "下へ";
    moveDownButton.disabled = itemIndex === chart.items.length - 1;
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.dataset.chartAction = "delete-item";
    deleteButton.setAttribute("aria-label", `${itemIndex + 1}件目の項目を削除`);
    deleteButton.textContent = "削除";
    deleteButton.disabled = chart.items.length <= 1;
    itemActions.append(moveUpButton, moveDownButton, deleteButton);
    row.append(itemActions);
    syncChartItemMoveActionLabels(row, item, itemIndex);
    table.append(row);
  });
  const actions = document.createElement("div");
  actions.className = "chart-block-editor-actions";
  const add = document.createElement("button");
  add.type = "button";
  add.dataset.chartAction = "add-item";
  add.textContent = "項目を追加";
  add.disabled = chart.items.length >= 50;
  const save = document.createElement("button");
  save.type = "button";
  save.dataset.chartAction = "confirm";
  save.textContent = "入力を確定";
  save.disabled = Boolean(chartValidationError(chart));
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.dataset.chartAction = "cancel";
  cancel.textContent = "編集を取り消す";
  actions.append(add, cancel, save);
  const status = document.createElement("p");
  status.className = "chart-block-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.textContent = chartValidationError(chart);
  const previewHost = document.createElement("div");
  previewHost.className = "chart-block-editor-preview";
  previewHost.setAttribute("aria-label", "グラフのプレビュー");
  renderChartEditorPreview(previewHost, chart, blockIndex);
  const paste = document.createElement("button");
  paste.type = "button";
  paste.dataset.chartAction = "paste-table";
  paste.textContent = "表データを貼り付け";
  const transfer = document.createElement("div");
  transfer.innerHTML = chartTsvCopyControls(blockIndex);
  const copyControls = transfer.firstElementChild;
  copyControls.querySelector("button").dataset.chartAction = "copy-tsv";
  copyControls.querySelectorAll("[data-chart-file-format]").forEach((button) => { button.dataset.chartAction = "save-file"; });
  copyControls.querySelector(".chart-block-status").remove();
  copyControls.prepend(paste);
  article.append(header, fields, appearance, unsupportedNotice, seriesPanel, copyControls, table, actions, status, previewHost);
  return article;
}

function renderChartBlockEditors() {
  closeChartTsvDialog();
  closeChartTooltip();
  if (!chartBlockEditors) return;
  const noteId = currentNote()?.id || null;
  if (chartEditorOriginalNoteId !== noteId) {
    pendingTableChart = null;
    chartEditorOriginalCharts.clear();
    chartEditorSnapshotKeys = [];
    chartEditorOriginalNoteId = noteId;
  }
  const blocks = splitChartBlocks(editor.value).filter((segment) => segment.type === "chart");
  const snapshotKeys = syncChartEditorSnapshots(blocks);
  chartBlockEditors.replaceChildren();
  chartBlockEditors.hidden = blocks.length === 0 && !pendingTableChart;
  if (!blocks.length && !pendingTableChart) return;
  const heading = document.createElement("div");
  heading.className = "chart-block-editors-heading";
  heading.textContent = `本文内のグラフ（${blocks.length}件）`;
  chartBlockEditors.append(heading);
  blocks.forEach((block, blockIndex) => chartBlockEditors.append(createChartEditor(chartEditorOriginalCharts.get(snapshotKeys[blockIndex])?.draft || block.chart, blockIndex, snapshotKeys[blockIndex])));
  if (pendingTableChart) {
    const pendingEditor = createChartEditor(chartEditorOriginalCharts.get(pendingTableChart.key).draft, blocks.length, pendingTableChart.key);
    pendingEditor.dataset.chartPendingTable = "true";
    pendingEditor.querySelector(".chart-block-editor-head strong").textContent = "表からグラフを作成（未確定）";
    pendingEditor.querySelector('[data-chart-action="delete-chart"]').hidden = true;
    chartBlockEditors.append(pendingEditor);
  }
}

globalThis.renderChartBlockEditors = renderChartBlockEditors;

function commitChartBlockChange(blockIndex, chartId, nextChart, { rerenderEditors = false, snapshotKey = null, restoreRaw = null, confirmDraft = false } = {}) {
  if (editor.readOnly) return false;
  const block = currentChartBlock(blockIndex, chartId, snapshotKey);
  if (!block) return false;
  const snapshot = chartEditorOriginalCharts.get(snapshotKey);
  const validationError = chartValidationError(nextChart);
  if (validationError || (snapshot?.deferSave && !confirmDraft && restoreRaw === null)) {
    if (!snapshot) return false;
    snapshot.draft = nextChart;
    if (rerenderEditors) renderChartBlockEditors();
    const target = chartBlockEditors?.querySelector(`[data-chart-snapshot-key="${CSS.escape(snapshotKey)}"]`);
    chartEditorStatus(target, validationError);
    const confirm = target?.querySelector('[data-chart-action="confirm"]');
    if (confirm) confirm.disabled = Boolean(validationError);
    return true;
  }
  if (pendingTableChart?.key === snapshotKey && confirmDraft) return insertPendingTableChart(nextChart, snapshotKey);
  const importedTable = snapshot?.deferSave && confirmDraft;
  if (snapshot) {
    delete snapshot.draft;
    delete snapshot.deferSave;
  }
  const target = chartBlockEditors?.querySelector(`[data-chart-snapshot-key="${CSS.escape(snapshotKey)}"]`);
  const confirm = target?.querySelector('[data-chart-action="confirm"]');
  if (confirm) confirm.disabled = false;
  try {
    captureUndoSnapshot({ inputType: importedTable ? "insertFromPaste" : "insertText" });
    editor.value = restoreRaw === null ? replaceChartBlock(editor.value, block, nextChart)
      : editor.value.slice(0, block.start) + restoreRaw + editor.value.slice(block.start + block.raw.length);
    if (snapshotKey) updateChartEditorSnapshotCurrent(snapshotKey, nextChart, chartId);
    if (rerenderEditors) renderChartBlockEditors();
    scheduleSave({ render: false });
    return true;
  } catch (error) {
    alert(error.message || String(error));
    renderChartBlockEditors();
    return false;
  }
}

function insertChartAtSelection() {
  if (!currentNote() || currentNote().deletedAt) return;
  const chart = createChartBlock(crypto.randomUUID());
  const result = insertChartBlock(editor.value, editor.selectionStart, editor.selectionEnd, chart);
  captureUndoSnapshot({ inputType: "insertText" });
  editor.value = result.value;
  editor.setSelectionRange(result.selectionStart, result.selectionEnd);
  renderChartBlockEditors();
  scheduleSave({ render: false });
  requestAnimationFrame(() => chartBlockEditors?.querySelector(`.chart-block-editor[data-chart-id="${CSS.escape(chart.id)}"] input`)?.focus());
}

function chartEditorStatus(editorBlock, message) {
  const status = editorBlock?.querySelector(".chart-block-status");
  if (status) status.textContent = message;
}

function syncChartSeriesNameInItemTable(editorBlock, seriesIndex, seriesId, seriesName, seriesCount) {
  const header = editorBlock.querySelector(`[data-chart-series-header-index="${seriesIndex}"]`);
  if (header) header.textContent = seriesName;
  editorBlock.querySelectorAll(`input[data-chart-series-value][data-chart-series-index="${seriesIndex}"]`).forEach((input) => {
    const itemIndex = Number(input.closest(".chart-block-item-row")?.dataset.chartItemIndex);
    if (!Number.isInteger(itemIndex) || itemIndex < 0) return;
    input.setAttribute("aria-label", chartSeriesValueAriaLabel(itemIndex, seriesName, seriesCount));
  });
  const pieSeriesOption = [...editorBlock.querySelectorAll('select[data-chart-field="pieSeriesId"] option, select[data-chart-field="comboLineSeriesId"] option')]
    .find((option) => option.value === seriesId);
  if (pieSeriesOption) pieSeriesOption.textContent = seriesName;
}

function handleChartEditorInput(event) {
  const editorBlock = event.target.closest(".chart-block-editor");
  if (!editorBlock) return;
  const blockIndex = Number(editorBlock.dataset.chartIndex);
  const chartId = editorBlock.dataset.chartId;
  const snapshotKey = editorBlock.dataset.chartSnapshotKey;
  const block = currentChartBlock(blockIndex, chartId, snapshotKey);
  if (!block) return;
  let next = normalizeChartBlock(block.chart, chartId);
  if (["chartType", "barMode", "barOrientation", "comboAxisMode", "showDataTable"].includes(event.target.dataset.chartField)) {
    const invalidInput = firstInvalidChartNumberInput(editorBlock);
    if (invalidInput) {
      if (event.target.dataset.chartField === "showDataTable") event.target.checked = next.appearance.showDataTable;
      else event.target.value = event.target.dataset.chartField === "chartType" ? next.chartType : next.appearance[event.target.dataset.chartField];
      chartEditorStatus(editorBlock, "数値は有限な数値を入力してください");
      invalidInput.focus({ preventScroll: true });
      return;
    }
  }
  let renamedSeriesIndex = null;
  let renamedItemIndex = null;
  if (event.target.dataset.chartSeriesValue) {
    const itemIndex = Number(event.target.closest(".chart-block-item-row")?.dataset.chartItemIndex);
    const seriesIndex = Number(event.target.dataset.chartSeriesIndex);
    if (!next.items[itemIndex] || !next.series[seriesIndex]) return;
    if (!setChartNumberValidity(event.target)) {
      chartEditorStatus(editorBlock, "数値は有限な数値を入力してください");
      return;
    }
    next.series = next.series.map((series, index) => index === seriesIndex
      ? { ...series, values: series.values.map((value, valueIndex) => valueIndex === itemIndex ? finiteChartNumber(event.target.value) : value) }
      : series);
  } else if (event.target.dataset.chartPieItemColor) {
    const itemIndex = Number(event.target.closest(".chart-block-item-row")?.dataset.chartItemIndex);
    const item = next.items[itemIndex];
    if (!item) return;
    next.appearance = {
      ...next.appearance,
      pieItemColors: { ...next.appearance.pieItemColors, [item.id]: event.target.value }
    };
  } else if (event.target.dataset.chartSeriesField) {
    const seriesIndex = Number(event.target.closest(".chart-block-series-row")?.dataset.chartSeriesIndex);
    if (!next.series[seriesIndex]) return;
    const field = event.target.dataset.chartSeriesField;
    next.series = next.series.map((series, index) => index === seriesIndex ? { ...series, [field]: event.target.value } : series);
    if (field === "name") renamedSeriesIndex = seriesIndex;
  } else if (event.target.dataset.chartItemField) {
    const itemIndex = Number(event.target.closest(".chart-block-item-row")?.dataset.chartItemIndex);
    if (!next.items[itemIndex]) return;
    const field = event.target.dataset.chartItemField;
    if (field === "value" && !setChartNumberValidity(event.target)) {
      chartEditorStatus(editorBlock, "数値は有限な数値を入力してください");
      return;
    }
    next.items = next.items.map((item, index) => index === itemIndex ? { ...item, [field]: field === "value" ? finiteChartNumber(event.target.value) : event.target.value } : item);
    if (field === "label") renamedItemIndex = itemIndex;
  } else if (event.target.dataset.chartField === "color") {
    next.appearance = { ...next.appearance, color: event.target.value };
  } else if (["showDataTable", "showStackTotals", "showValues", "showPoints", "showLegend"].includes(event.target.dataset.chartField)) {
    if (next.appearance[event.target.dataset.chartField] === event.target.checked) return;
    // Reuse the TSV draft boundary; later edits remain deferred until confirmation.
    if (event.target.dataset.chartField === "showDataTable") {
      const snapshot = chartEditorOriginalCharts.get(snapshotKey);
      if (snapshot) snapshot.deferSave = true;
    }
    next.appearance = { ...next.appearance, [event.target.dataset.chartField]: event.target.checked };
  } else if (event.target.dataset.chartField === "barMode") {
    next.appearance = { ...next.appearance, barMode: event.target.value };
  } else if (event.target.dataset.chartField === "barOrientation") {
    next.appearance = { ...next.appearance, barOrientation: event.target.value };
  } else if (event.target.dataset.chartField === "pieLabelMode") {
    next.appearance = { ...next.appearance, pieLabelMode: event.target.value };
  } else if (["pieSeriesId", "comboLineSeriesId", "comboAxisMode", "comboSecondaryUnit", "leftAxisTitle", "rightAxisTitle"].includes(event.target.dataset.chartField)) {
    next.appearance = { ...next.appearance, [event.target.dataset.chartField]: event.target.value };
  } else if (event.target.dataset.chartField) {
    next[event.target.dataset.chartField] = event.target.value;
  } else return;
  next = normalizeChartBlock(next, chartId);
  if (renamedSeriesIndex !== null) {
    syncChartSeriesNameInItemTable(editorBlock, renamedSeriesIndex, next.series[renamedSeriesIndex].id, next.series[renamedSeriesIndex].name, next.series.length);
    syncChartSeriesMoveActionLabels(
      editorBlock.querySelector(`.chart-block-series-row[data-chart-series-index="${renamedSeriesIndex}"]`),
      { ...next.series[renamedSeriesIndex], name: event.target.value },
      renamedSeriesIndex
    );
  }
  if (renamedItemIndex !== null) {
    syncChartItemMoveActionLabels(
      editorBlock.querySelector(`.chart-block-item-row[data-chart-item-index="${renamedItemIndex}"]`),
      next.items[renamedItemIndex],
      renamedItemIndex
    );
  }
  if (event.target.dataset.chartItemField === "label") syncPieItemColorInputs(editorBlock, next);
  chartEditorStatus(editorBlock, "");
  renderChartEditorPreview(editorBlock.querySelector(".chart-block-editor-preview"), next, blockIndex);
  commitChartBlockChange(blockIndex, chartId, next, { rerenderEditors: ["chartType", "barMode", "barOrientation", "comboAxisMode"].includes(event.target.dataset.chartField), snapshotKey });
}

function handleChartEditorChange(event) {
  const target = event.target;
  if (target?.matches?.('input[type="checkbox"][data-chart-field]') && ["showDataTable", "showStackTotals", "showValues", "showPoints", "showLegend"].includes(target.dataset.chartField)) {
    handleChartEditorInput(event);
  }
}

async function confirmChartEditor(editorBlock, blockIndex, chartId, snapshotKey) {
  const invalidInput = firstInvalidChartNumberInput(editorBlock);
  if (invalidInput) {
    chartEditorStatus(editorBlock, "数値は有限な数値を入力してください");
    invalidInput.focus({ preventScroll: true });
    return;
  }

  const block = currentChartBlock(blockIndex, chartId, snapshotKey);
  if (!block) return;
  const validationError = chartValidationError(block.chart);
  if (validationError) {
    chartEditorStatus(editorBlock, validationError);
    return;
  }
  const fromTable = pendingTableChart?.key === snapshotKey;
  if (!commitChartBlockChange(blockIndex, chartId, normalizeChartBlock(block.chart, chartId), { snapshotKey, confirmDraft: true })) {
    if (fromTable) return;
    chartEditorStatus(editorBlock, "入力内容を保存できませんでした");
    return;
  }

  if (fromTable) {
    editorBlock = chartBlockEditors.querySelector('[data-chart-snapshot-key="' + CSS.escape(snapshotKey) + '"]');
    editorBlock?.focus({ preventScroll: true });
  }
  chartEditorStatus(editorBlock, "保存中...");
  try {
    await flushSave();
    confirmChartEditorSnapshot(snapshotKey, block.chart, chartId);
    chartEditorStatus(editorBlock, "入力内容を保存しました");
  } catch (error) {
    console.error("Chart block save failed", error);
    chartEditorStatus(editorBlock, `入力内容を保存できませんでした: ${error.message || error}`);
  }
}

function handleChartEditorAction(event) {
  const button = event.target.closest("[data-chart-action]");
  if (!button) return;
  const editorBlock = button.closest(".chart-block-editor");
  const blockIndex = Number(editorBlock.dataset.chartIndex);
  const chartId = editorBlock.dataset.chartId;
  const snapshotKey = editorBlock.dataset.chartSnapshotKey;
  const block = currentChartBlock(blockIndex, chartId, snapshotKey);
  if (!block) return;
  if (button.dataset.chartAction === "copy-tsv") {
    copyChartTsv(button, editorBlock);
    return;
  }
  if (button.dataset.chartAction === "save-file") {
    exportChartFile(button, editorBlock);
    return;
  }
  if (pendingTableChart?.key === snapshotKey && ["cancel", "delete-chart"].includes(button.dataset.chartAction)) {
    cancelTableChartDraft();
    return;
  }
  let next = normalizeChartBlock(block.chart, chartId);
  switch (button.dataset.chartAction) {
    case "paste-table":
      openChartTsvDialog(editorBlock, button);
      return;
    case "add-item":
      if (next.items.length >= 50) return;
      next.items = [...next.items, { id: crypto.randomUUID(), label: "" }];
      next.series = next.series.map((series) => ({ ...series, values: [...series.values, 0] }));
      if (commitChartBlockChange(blockIndex, chartId, next, { rerenderEditors: true, snapshotKey })) {
        requestAnimationFrame(() => chartBlockEditors?.querySelector(`.chart-block-editor[data-chart-snapshot-key="${CSS.escape(snapshotKey)}"] .chart-block-item-row:last-of-type input`)?.focus());
      }
      return;
    case "delete-item": {
      const itemIndex = Number(button.closest(".chart-block-item-row")?.dataset.chartItemIndex);
      if (next.items.length <= 1 || !next.items[itemIndex]) return;
      next.items = next.items.filter((_, index) => index !== itemIndex);
      next.series = next.series.map((series) => ({ ...series, values: series.values.filter((_, index) => index !== itemIndex) }));
      commitChartBlockChange(blockIndex, chartId, next, { rerenderEditors: true, snapshotKey });
      return;
    }
    case "reset-pie-item-color": {
      const itemId = button.closest(".chart-block-item-row")?.dataset.chartItemId;
      if (!itemId || !next.appearance.pieItemColors?.[itemId]) return;
      const pieItemColors = { ...next.appearance.pieItemColors };
      delete pieItemColors[itemId];
      next.appearance = { ...next.appearance, pieItemColors };
      if (commitChartBlockChange(blockIndex, chartId, next, { rerenderEditors: true, snapshotKey })) {
        requestAnimationFrame(() => chartBlockEditors?.querySelector(`.chart-block-editor[data-chart-snapshot-key="${CSS.escape(snapshotKey)}"] .chart-block-item-row[data-chart-item-id="${CSS.escape(itemId)}"] input[data-chart-pie-item-color]`)?.focus({ preventScroll: true }));
      }
      return;
    }
    case "move-item-up":
    case "move-item-down": {
      const itemIndex = Number(button.closest(".chart-block-item-row")?.dataset.chartItemIndex);
      const direction = button.dataset.chartAction === "move-item-up" ? -1 : 1;
      const destinationIndex = itemIndex + direction;
      if (!Number.isInteger(itemIndex) || destinationIndex < 0 || destinationIndex >= next.items.length) return;
      const invalidInput = firstInvalidChartNumberInput(editorBlock);
      if (invalidInput) {
        chartEditorStatus(editorBlock, "数値は有限な数値を入力してください");
        invalidInput.focus({ preventScroll: true });
        return;
      }
      const itemName = chartItemAccessibleName(next.items[itemIndex], itemIndex);
      next = moveChartItem(next, itemIndex, direction);
      if (commitChartBlockChange(blockIndex, chartId, next, { rerenderEditors: true, snapshotKey })) {
        requestAnimationFrame(() => {
          const restoredEditor = chartBlockEditors?.querySelector(`.chart-block-editor[data-chart-snapshot-key="${CSS.escape(snapshotKey)}"]`);
          const movedRow = restoredEditor?.querySelector(`.chart-block-item-row[data-chart-item-index="${destinationIndex}"]`);
          const sameAction = movedRow?.querySelector(`button[data-chart-action="${button.dataset.chartAction}"]:not(:disabled)`);
          const fallbackAction = movedRow?.querySelector('button[data-chart-action^="move-item-"]:not(:disabled)');
          (sameAction || fallbackAction)?.focus({ preventScroll: true });
          chartEditorStatus(restoredEditor, `「${itemName}」を${destinationIndex + 1}件目へ移動しました`);
        });
      }
      return;
    }
    case "add-series":
      if (next.series.length >= 3) return;
      next.series = [...next.series, {
        id: crypto.randomUUID(),
        name: `系列 ${next.series.length + 1}`,
        color: CHART_SERIES_COLORS[next.series.length],
        values: next.items.map(() => 0)
      }];
      next.appearance = { ...next.appearance, showLegend: true };
      commitChartBlockChange(blockIndex, chartId, next, { rerenderEditors: true, snapshotKey });
      return;
    case "delete-series": {
      const seriesIndex = Number(button.closest(".chart-block-series-row")?.dataset.chartSeriesIndex);
      if (next.series.length <= 1 || !next.series[seriesIndex]) return;
      next.series = next.series.filter((_, index) => index !== seriesIndex);
      commitChartBlockChange(blockIndex, chartId, next, { rerenderEditors: true, snapshotKey });
      return;
    }
    case "move-series-up":
    case "move-series-down": {
      const seriesRow = button.closest(".chart-block-series-row");
      const seriesIndex = Number(seriesRow?.dataset.chartSeriesIndex);
      const direction = button.dataset.chartAction === "move-series-up" ? -1 : 1;
      const destinationIndex = seriesIndex + direction;
      if (!Number.isInteger(seriesIndex) || destinationIndex < 0 || destinationIndex >= next.series.length) return;
      const invalidInput = firstInvalidChartNumberInput(editorBlock);
      if (invalidInput) {
        chartEditorStatus(editorBlock, "数値は有限な数値を入力してください");
        invalidInput.focus({ preventScroll: true });
        return;
      }
      const series = next.series[seriesIndex];
      const seriesName = chartSeriesAccessibleName(
        { ...series, name: seriesRow?.querySelector('input[data-chart-series-field="name"]')?.value },
        seriesIndex
      );
      next = moveChartSeries(next, seriesIndex, direction);
      if (commitChartBlockChange(blockIndex, chartId, next, { rerenderEditors: true, snapshotKey })) {
        requestAnimationFrame(() => {
          const restoredEditor = chartBlockEditors?.querySelector(`.chart-block-editor[data-chart-snapshot-key="${CSS.escape(snapshotKey)}"]`);
          const movedRow = restoredEditor?.querySelector(`.chart-block-series-row[data-chart-series-id="${CSS.escape(series.id)}"]`);
          const sameAction = movedRow?.querySelector(`button[data-chart-action="${button.dataset.chartAction}"]:not(:disabled)`);
          const fallbackAction = movedRow?.querySelector('button[data-chart-action^="move-series-"]:not(:disabled)');
          (sameAction || fallbackAction)?.focus({ preventScroll: true });
          chartEditorStatus(restoredEditor, `${seriesName}を${destinationIndex + 1}番目へ移動しました`);
        });
      }
      return;
    }
    case "delete-chart":
      if (editor.readOnly) return;
      if (!confirm("このグラフブロックを削除しますか？")) return;
      captureUndoSnapshot({ inputType: "deleteContentForward" });
      editor.value = replaceChartBlock(editor.value, block, null);
      chartEditorOriginalCharts.delete(snapshotKey);
      chartEditorSnapshotKeys = chartEditorSnapshotKeys.filter((key) => key !== snapshotKey);
      renderChartBlockEditors();
      scheduleSave({ render: false });
      editor.focus();
      return;
    case "cancel": {
      const original = chartEditorOriginalChart(snapshotKey, chartId);
      if (!original || !commitChartBlockChange(blockIndex, chartId, original, { rerenderEditors: true, snapshotKey, restoreRaw: chartEditorOriginalCharts.get(snapshotKey)?.originalRaw ?? null })) return;
      requestAnimationFrame(() => {
        const restoredEditor = chartBlockEditors?.querySelector(`.chart-block-editor[data-chart-snapshot-key="${CSS.escape(snapshotKey)}"]`);
        chartEditorStatus(restoredEditor, "編集内容を取り消しました");
        restoredEditor?.focus({ preventScroll: true });
      });
      return;
    }
    case "confirm":
      confirmChartEditor(editorBlock, blockIndex, chartId, snapshotKey);
      return;
    default:
      return;
  }
}

// Ephemeral DOM state only: never enters a chart, note, draft, or save scheduler.
let activeChartTooltip = null;
let chartTooltipSequence = 0;
let chartTooltipEventsBound = false;
let chartPointerTarget = null;
let chartTooltipResizeObserver = null;

function closeChartTooltip() {
  if (!activeChartTooltip) return;
  const { target, tooltip, focusMark } = activeChartTooltip;
  chartTooltipResizeObserver?.unobserve(activeChartTooltip.card);
  target.removeAttribute("aria-describedby");
  target.setAttribute("aria-label", target.dataset.chartDescription);
  target.classList.remove("chart-datum-selected");
  tooltip.remove();
  focusMark.remove();
  activeChartTooltip = null;
}

function positionChartTooltip() {
  if (!activeChartTooltip) return;
  const { target, card, tooltip, focusMark } = activeChartTooltip;
  if (!target.isConnected) return closeChartTooltip();
  const rect = target.getBoundingClientRect();
  const bounds = card.getBoundingClientRect();
  const scroll = target.closest(".chart-block-scroll").getBoundingClientRect();
  const viewport = window.visualViewport;
  const viewLeft = viewport?.offsetLeft || 0;
  const viewTop = viewport?.offsetTop || 0;
  const viewRight = viewLeft + (viewport?.width || document.documentElement.clientWidth);
  const viewBottom = viewTop + (viewport?.height || window.innerHeight);
  const left = Math.max(bounds.left + 8, viewLeft + 8);
  const right = Math.min(bounds.right - 8, viewRight - 8);
  const top = Math.max(bounds.top + 8, viewTop + 8);
  const bottom = Math.min(bounds.bottom - 8, viewBottom - 8);
  const visibleLeft = Math.max(rect.left, scroll.left, left);
  const visibleRight = Math.min(rect.right, scroll.right, right);
  const visibleTop = Math.max(rect.top, scroll.top, top);
  const visibleBottom = Math.min(rect.bottom, scroll.bottom, bottom);
  if (right <= left || bottom <= top || visibleRight < visibleLeft || visibleBottom < visibleTop) return closeChartTooltip();
  const originX = bounds.left + card.clientLeft;
  const originY = bounds.top + card.clientTop;
  tooltip.style.maxWidth = `${Math.min(320, right - left)}px`;
  tooltip.style.maxHeight = `${bottom - top}px`;
  const size = tooltip.getBoundingClientRect();
  const x = Math.max(left, Math.min(right - size.width, (visibleLeft + visibleRight - size.width) / 2));
  const above = visibleTop - size.height - 8;
  const y = Math.max(top, Math.min(bottom - size.height, above >= top ? above : visibleBottom + 8));
  tooltip.style.left = `${x - originX}px`;
  tooltip.style.top = `${y - originY}px`;
  // A small ring also marks zero-size bars/points without changing SVG geometry.
  const markWidth = Math.min(right - left, Math.max(10, visibleRight - visibleLeft));
  const markHeight = Math.min(bottom - top, Math.max(10, visibleBottom - visibleTop));
  focusMark.style.width = `${markWidth}px`;
  focusMark.style.height = `${markHeight}px`;
  focusMark.style.left = `${Math.max(left, Math.min(right - markWidth, (visibleLeft + visibleRight - markWidth) / 2)) - originX}px`;
  focusMark.style.top = `${Math.max(top, Math.min(bottom - markHeight, (visibleTop + visibleBottom - markHeight) / 2)) - originY}px`;
}

function showChartTooltip(target) {
  if (activeChartTooltip?.target === target) return positionChartTooltip();
  const previous = activeChartTooltip;
  closeChartTooltip();
  const card = target.closest(".chart-block");
  card.querySelectorAll("[data-chart-datum]").forEach((datum) => { datum.tabIndex = datum === target ? 0 : -1; });
  const tooltip = previous?.tooltip || document.createElement("div");
  tooltip.className = "chart-data-tooltip";
  if (!tooltip.id) tooltip.id = `chart-data-tooltip-${++chartTooltipSequence}`;
  tooltip.setAttribute("role", "tooltip");
  tooltip.textContent = target.dataset.chartDescription;
  const focusMark = previous?.focusMark || document.createElement("span");
  focusMark.className = "chart-data-focus";
  focusMark.setAttribute("aria-hidden", "true");
  card.append(focusMark, tooltip);
  // The description is announced once, without an additional live region.
  target.setAttribute("aria-label", "グラフのデータ");
  target.setAttribute("aria-describedby", tooltip.id);
  target.classList.add("chart-datum-selected");
  activeChartTooltip = { target, card, tooltip, focusMark };
  chartTooltipResizeObserver?.observe(card);
  positionChartTooltip();
}

function chartDatumFromEvent(event) {
  const target = event.target.closest?.("[data-chart-datum]");
  return target && (preview.contains(target) || chartBlockEditors?.contains(target)) ? target : null;
}

function bindChartDataTooltips(host) {
  host.querySelectorAll(".chart-block").forEach((card) => {
    const first = card.querySelector("[data-chart-datum]");
    if (first) {
      first.tabIndex = 0;
      // Preserve the named scrolling region, using its data as the single Tab entrance.
      card.querySelector(".chart-block-scroll").tabIndex = -1;
    }
  });
  if (chartTooltipEventsBound) return;
  chartTooltipEventsBound = true;
  chartTooltipResizeObserver = new ResizeObserver(positionChartTooltip);
  document.addEventListener("pointerdown", (event) => {
    chartPointerTarget = chartDatumFromEvent(event);
    if (activeChartTooltip && !activeChartTooltip.card.contains(event.target)) closeChartTooltip();
  }, { passive: true });
  document.addEventListener("pointercancel", () => { chartPointerTarget = null; }, { passive: true });
  document.addEventListener("click", (event) => {
    const target = chartDatumFromEvent(event);
    chartPointerTarget = null;
    if (!target) return;
    if (activeChartTooltip?.target === target) closeChartTooltip();
    else showChartTooltip(target);
  });
  document.addEventListener("focusin", (event) => {
    const target = chartDatumFromEvent(event);
    if (target) {
      if (chartPointerTarget !== target) showChartTooltip(target);
    } else if (!event.target.closest?.("[data-chart-png-index], [data-chart-png-copy-index], [data-chart-svg-index]")) closeChartTooltip();
  });
  document.addEventListener("focusout", (event) => {
    if (activeChartTooltip?.target === event.target && !event.relatedTarget?.matches?.("[data-chart-datum], [data-chart-png-index], [data-chart-png-copy-index], [data-chart-svg-index]")) closeChartTooltip();
  });
  document.addEventListener("keydown", (event) => {
    chartPointerTarget = null;
    if (event.key === "Escape" && activeChartTooltip) {
      event.preventDefault();
      event.stopPropagation();
      closeChartTooltip();
      return;
    }
    const target = chartDatumFromEvent(event);
    if (!target) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (activeChartTooltip?.target === target) closeChartTooltip();
      else showChartTooltip(target);
      return;
    }
    const keys = ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const targets = [...target.closest(".chart-block").querySelectorAll("[data-chart-datum]")];
    const index = targets.indexOf(target);
    const next = event.key === "Home" ? 0 : event.key === "End" ? targets.length - 1
      : (index + (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1) + targets.length) % targets.length;
    targets[next].scrollIntoView({ block: "nearest", inline: "nearest" });
    targets[next].focus({ preventScroll: true });
    showChartTooltip(targets[next]);
  }, true);
  document.addEventListener("scroll", positionChartTooltip, { capture: true, passive: true });
  window.addEventListener("resize", positionChartTooltip, { passive: true });
  window.visualViewport?.addEventListener("resize", positionChartTooltip, { passive: true });
  window.visualViewport?.addEventListener("scroll", positionChartTooltip, { passive: true });
  const observer = new MutationObserver(() => {
    if (activeChartTooltip && !activeChartTooltip.target.isConnected) closeChartTooltip();
  });
  observer.observe(preview, { childList: true, subtree: true });
  if (chartBlockEditors) observer.observe(chartBlockEditors, { childList: true, subtree: true });
}

function bindChartBlockControls() {
  bindChartDataTooltips(preview);
  preview.querySelectorAll("[data-chart-png-index], [data-chart-png-copy-index], [data-chart-svg-index]").forEach((button) => {
    button.addEventListener("mousedown", (event) => { if (event.button === 0) event.preventDefault(); });
    button.addEventListener("click", () => runChartPngFromButton(button));
  });
  preview.querySelectorAll("[data-chart-copy-index]").forEach((button) => button.addEventListener("click", () => copyChartTsv(button)));
  preview.querySelectorAll("[data-chart-file-format]").forEach((button) => button.addEventListener("click", () => exportChartFile(button)));
  preview.querySelectorAll(".chart-block-edit").forEach((button) => button.addEventListener("click", () => {
    const target = chartBlockEditors?.querySelector(`.chart-block-editor[data-chart-index="${CSS.escape(button.dataset.chartIndex)}"][data-chart-id="${CSS.escape(button.dataset.chartId)}"]`);
    if (target) {
      target.scrollIntoView({ block: "nearest" });
      target.focus({ preventScroll: true });
    }
  }));
}

function attachmentTotalSize(items = currentAttachments) {
  return items.reduce((sum, attachment) => sum + (Number(attachment.size) || 0), 0);
}

function setAttachmentStatus(message = "", isError = false) {
  attachmentStatus.textContent = message;
  attachmentStatus.classList.toggle("error", isError);
}

function updateAttachmentAdditionCount(memoId, difference) {
  const next = Math.max(0, (pendingAttachmentAdditions.get(memoId) || 0) + difference);
  if (next) pendingAttachmentAdditions.set(memoId, next);
  else pendingAttachmentAdditions.delete(memoId);
}

function syncAttachmentAddControls(note = currentNote()) {
  const disabled = !note || Boolean(note.deletedAt) || pendingAttachmentAdditions.has(note.id);
  addAttachmentBtn.disabled = disabled;
  attachmentInput.disabled = disabled;
  attachmentDropZone.classList.toggle("disabled", disabled);
}

function revokeAttachmentObjectUrl(id) {
  const imageUrl = attachmentObjectUrls.get(id);
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  attachmentObjectUrls.delete(id);
  const pdfUrl = pdfObjectUrls.get(id);
  if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  pdfObjectUrls.delete(id);
  const timer = pdfObjectUrlTimers.get(id);
  if (timer) clearTimeout(timer);
  pdfObjectUrlTimers.delete(id);
}

function getOrCreateAttachmentObjectUrl(attachment) {
  let objectUrl = attachmentObjectUrls.get(attachment.id);
  if (!objectUrl) {
    objectUrl = URL.createObjectURL(attachment.blob);
    attachmentObjectUrls.set(attachment.id, objectUrl);
  }
  return objectUrl;
}

function hydrateInlineAttachmentImages() {
  preview.querySelectorAll(".inline-attachment-image").forEach((container) => {
    const attachment = currentAttachments.find((item) => item.id === container.dataset.attachmentId && item.kind === "image");
    if (!attachment) {
      container.classList.add("missing");
      container.textContent = container.dataset.alt
        ? `画像を表示できません: ${container.dataset.alt}`
        : "画像を表示できません";
      return;
    }

    try {
      const image = document.createElement("img");
      image.src = getOrCreateAttachmentObjectUrl(attachment);
      image.alt = container.dataset.alt || attachment.fileName || "添付画像";
      image.loading = "lazy";
      container.classList.remove("missing");
      container.replaceChildren(image);
    } catch (error) {
      console.error("Inline attachment image failed", error);
      container.classList.add("missing");
      container.textContent = "画像を表示できません";
    }
  });
}

function currentImageBlock(element) {
  const figure = element.closest(".image-block");
  const index = Number(figure && figure.dataset.imageBlockIndex);
  const displayed = splitImageBlocks(stripExplanationAnchorComments(parseSourceDocument(editor.value).body));
  if (displayed[index]?.type !== "image") return null;
  const ordinal = displayed.slice(0, index).filter((segment) => segment.type === "image").length;
  const segment = splitImageBlocks(editor.value).filter((segment) => segment.type === "image")[ordinal];
  return segment && segment.type === "image" ? segment : null;
}

function commitImageBlockChange(block, images, caption, { alignment = block && block.alignment, displayMode = block && block.displayMode, throwOnError = false, undoBoundary = false } = {}) {
  if (editor.readOnly) {
    if (throwOnError) throw new Error("競合中のため画像変更を中止しました。");
    return false;
  }
  if (!block) return false;
  try {
    const nextBody = replaceImageBlock(editor.value, block, images, caption, alignment, displayMode);
    if (nextBody === editor.value) {
      renderPreview();
      return true;
    }
    if (undoBoundary) {
      pushUndoSnapshot({ noteId: currentId, title: titleInput.value, body: editor.value, savedAt: Date.now() });
      redoStack = [];
    } else captureUndoSnapshot({ inputType: "insertFromPaste" });
    editor.value = nextBody;
    scheduleSave({ render: false });
    return true;
  } catch (error) {
    if (throwOnError) throw error;
    alert(error.message || String(error));
    renderPreview();
    return false;
  }
}

function setImageBlockMenuOpen(figure, open) {
  const toggle = figure && figure.querySelector(".image-block-menu-toggle");
  const menu = figure && figure.querySelector(".image-block-actions");
  if (!toggle || !menu) return;
  toggle.setAttribute("aria-expanded", String(Boolean(open)));
  menu.hidden = !open;
  figure.classList.toggle("menu-open", Boolean(open));
}

function setImageCaptionEditing(figure, editorPanel, editing) {
  const menuShell = figure && figure.querySelector(".image-block-menu-shell");
  if (!figure || !menuShell) return;
  figure.classList.toggle("editing", Boolean(editing));
  menuShell.hidden = Boolean(editing);
  if (!editing && editorPanel) editorPanel.remove();
}

function bindImageBlockControls() {
  preview.querySelectorAll(".image-block").forEach((figure) => {
    figure.addEventListener("click", () => figure.classList.add("menu-visible"));
    figure.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        setImageBlockMenuOpen(figure, false);
        figure.classList.remove("menu-visible");
        return;
      }
      if (event.target === figure && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        figure.classList.add("menu-visible");
        setImageBlockMenuOpen(figure, true);
      }
    });
  });

  preview.querySelectorAll(".image-block-menu-toggle").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const figure = button.closest(".image-block");
      setImageBlockMenuOpen(figure, button.getAttribute("aria-expanded") !== "true");
    });
  });

  preview.querySelectorAll(".image-block-open").forEach((button) => {
    button.addEventListener("click", () => {
      const attachment = currentAttachments.find((item) => item.id === button.dataset.imageId && item.kind === "image");
      if (attachment) openImagePreview(attachment);
    });
  });

  preview.querySelectorAll(".image-block-add").forEach((button) => {
    button.addEventListener("click", () => {
      const block = currentImageBlock(button);
      if (!block || block.images.length >= 2 || !imageBlockInput) return;
      pendingImageBlockTarget = {
        memoId: currentId,
        start: block.start,
        raw: block.raw,
        imageIds: block.images.map((image) => image.id)
      };
      imageBlockInput.click();
    });
  });

  preview.querySelectorAll(".image-block-swap").forEach((button) => {
    button.addEventListener("click", () => {
      const block = currentImageBlock(button);
      if (!block || block.images.length !== 2) return;
      commitImageBlockChange(block, [...block.images].reverse(), block.caption);
    });
  });

  preview.querySelectorAll(".image-block-alignment-button").forEach((button) => {
    button.addEventListener("click", () => {
      const block = currentImageBlock(button);
      const alignment = normalizeImageBlockAlignment(button.dataset.imageAlignment);
      if (!block || alignment === block.alignment) return;
      commitImageBlockChange(block, block.images, block.caption, { alignment });
    });
  });

  preview.querySelectorAll(".image-block-remove").forEach((button) => {
    button.addEventListener("click", () => {
      const block = currentImageBlock(button);
      const imageIndex = Number(button.dataset.imageIndex);
      if (!block || !block.images[imageIndex]) return;
      if (!confirm(`画像${imageIndex + 1}を本文の画像ブロックから外しますか？\n添付ファイル欄の元データは削除されません。`)) return;
      if (commitImageBlockChange(block, block.images.filter((_, index) => index !== imageIndex), block.caption)
          && block.displayMode === "comparison") {
        setAttachmentStatus("画像が1枚になったため通常表示に戻しました。説明文と残った画像の比較ラベルは保持しています。");
      }
    });
  });

  preview.querySelectorAll(".image-block-edit-caption").forEach((button) => {
    button.addEventListener("click", () => openImageCaptionEditor(button));
  });
  preview.querySelectorAll(".image-block-edit-figure").forEach((button) => {
    button.addEventListener("click", () => openImageFigureEditor(button));
  });
  preview.querySelectorAll(".image-block-edit-comparison").forEach((button) => {
    button.addEventListener("click", () => openImageComparisonEditor(button));
  });
}

function openImageComparisonEditor(button) {
  const block = currentImageBlock(button);
  const figure = button.closest(".image-block");
  if (!block || !figure || document.body.classList.contains("report-preview-mode")
      || figure.querySelector(".image-caption-editor, .figure-metadata-editor, .image-comparison-editor")) return;
  const panel = document.createElement("div");
  panel.className = "image-comparison-editor";
  const addField = (text, input) => {
    const label = document.createElement("label");
    label.textContent = text;
    label.append(input);
    panel.append(label);
    return input;
  };
  const mode = document.createElement("select");
  mode.add(new Option("通常表示", "normal"));
  const comparisonOption = new Option("比較表示", "comparison");
  comparisonOption.disabled = block.images.length !== 2;
  mode.add(comparisonOption);
  mode.value = block.displayMode;
  addField("表示モード", mode);
  if (block.images.length !== 2) {
    const reason = document.createElement("p");
    reason.className = "image-comparison-hint";
    reason.textContent = "比較表示には2枚の画像が必要です。画像を追加してから選択してください。";
    panel.append(reason);
  }
  const labels = block.images.map((image, index) => {
    const input = document.createElement("input");
    input.type = "text";
    input.value = image.comparisonLabel || "";
    return addField(`画像${index + 1}の比較ラベル`, input);
  });
  const caption = document.createElement("textarea");
  caption.rows = 5;
  caption.value = block.caption;
  addField("比較全体の説明（画像ブロックの説明文）", caption);
  const actions = document.createElement("div");
  actions.className = "image-caption-editor-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "キャンセル";
  cancel.addEventListener("click", () => {
    setImageCaptionEditing(figure, panel, false);
    figure.querySelector(".image-block-menu-toggle")?.focus();
  });
  const save = document.createElement("button");
  save.type = "button";
  save.textContent = "比較設定を保存";
  save.addEventListener("click", () => {
    const images = block.images.map((image, index) => ({ ...image, comparisonLabel: labels[index].value }));
    commitImageBlockChange(block, images, caption.value, { displayMode: mode.value });
  });
  actions.append(cancel, save);
  panel.append(actions);
  figure.append(panel);
  setImageBlockMenuOpen(figure, false);
  setImageCaptionEditing(figure, panel, true);
  mode.focus();
}

function openImageCaptionEditor(button) {
  const block = currentImageBlock(button);
  const figure = button.closest(".image-block");
  if (!block || !figure || figure.querySelector(".image-caption-editor, .figure-metadata-editor, .image-comparison-editor")) return;
  const editorPanel = document.createElement("div");
  editorPanel.className = "image-caption-editor";
  const textarea = document.createElement("textarea");
  textarea.value = block.caption;
  textarea.rows = 5;
  textarea.placeholder = "画像ブロック全体の説明文（改行、太字、斜体、インラインコード、リンク、箇条書きに対応）";
  textarea.setAttribute("aria-label", "画像ブロックの説明文");
  const actions = document.createElement("div");
  actions.className = "image-caption-editor-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "キャンセル";
  const save = document.createElement("button");
  save.type = "button";
  save.textContent = "説明文を保存";
  cancel.addEventListener("click", () => {
    setImageCaptionEditing(figure, editorPanel, false);
    const toggle = figure.querySelector(".image-block-menu-toggle");
    if (toggle) toggle.focus();
  });
  save.addEventListener("click", () => commitImageBlockChange(block, block.images, textarea.value));
  actions.append(cancel, save);
  editorPanel.append(textarea, actions);
  figure.appendChild(editorPanel);
  setImageBlockMenuOpen(figure, false);
  setImageCaptionEditing(figure, editorPanel, true);
  textarea.focus();
}

function openImageFigureEditor(button) {
  const block = currentImageBlock(button);
  const figure = button.closest(".image-block");
  const imageIndex = Number(button.dataset.imageIndex);
  if (!block || !figure || !block.images[imageIndex] || figure.querySelector(".image-caption-editor, .figure-metadata-editor, .image-comparison-editor")) return;
  if (document.body.classList.contains("report-preview-mode")) return;
  if (block.images[imageIndex].figureMetadataRaw) {
    alert("この画像の資料情報は未対応または不正な形式です。元の情報を保護するため編集できません。");
    return;
  }
  const noteId = currentId;
  const originalBody = editor.value;
  const current = normalizeFigureMetadata(block.images[imageIndex].figureMetadata) || {};
  const editorPanel = document.createElement("div");
  editorPanel.className = "figure-metadata-editor";
  const title = document.createElement("strong");
  title.textContent = block.images.length === 1 ? "資料情報" : `画像${imageIndex + 1}の資料情報`;
  editorPanel.append(title);
  const fields = [
    ["caption", "キャプション"], ["dateLabel", "年代・時期"], ["sourceName", "資料名"],
    ["sourceUrl", "出典URL"], ["sourceType", "資料種別"], ["license", "権利・ライセンス"], ["note", "補足"]
  ];
  const inputs = {};
  fields.forEach(([key, label]) => {
    const row = document.createElement("label");
    row.textContent = label;
    const input = key === "note" ? document.createElement("textarea")
      : key === "sourceType" ? document.createElement("select") : document.createElement("input");
    if (key === "sourceType") {
      [["", "未選択"], ["primary", "一次資料"], ["secondary", "二次資料"], ["report-created", "本レポート作成図"]]
        .forEach(([value, text]) => input.add(new Option(text, value)));
    } else if (key === "note") input.rows = 4;
    else input.type = key === "sourceUrl" ? "url" : "text";
    input.value = current[key] || "";
    row.append(input);
    editorPanel.append(row);
    inputs[key] = input;
  });
  const actions = document.createElement("div");
  actions.className = "image-caption-editor-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "キャンセル";
  cancel.addEventListener("click", () => {
    setImageCaptionEditing(figure, editorPanel, false);
    figure.querySelector(".image-block-menu-toggle")?.focus();
  });
  const save = document.createElement("button");
  save.type = "button";
  const selector = createContentSourceSelector(current.citationIds, () => setImageCaptionEditing(figure, editorPanel, false));
  editorPanel.append(selector.element);
  save.textContent = "資料情報を保存";
  save.addEventListener("click", () => {
    if (noteId !== currentId || originalBody !== editor.value || currentNote()?.deletedAt) {
      alert("メモが更新されました。キャンセルして資料情報を開き直してください。");
      return;
    }
    const metadata = Object.fromEntries(fields.map(([key]) => [key, inputs[key].value]));
    const citationIds = selector.values();
    if (citationIds.length) metadata.citationIds = citationIds;
    const images = block.images.map((image, index) => index === imageIndex ? { ...image, figureMetadata: metadata } : image);
    if (JSON.stringify(normalizeFigureMetadata(metadata)) === JSON.stringify(normalizeFigureMetadata(block.images[imageIndex].figureMetadata))) {
      setImageCaptionEditing(figure, editorPanel, false);
      return;
    }
    commitImageBlockChange(block, images, block.caption, { undoBoundary: true });
  });
  actions.append(cancel, save);
  editorPanel.append(actions);
  figure.append(editorPanel);
  setImageBlockMenuOpen(figure, false);
  setImageCaptionEditing(figure, editorPanel, true);
  inputs.caption.focus();
}

function findPendingImageBlock(target) {
  if (!target || target.memoId !== currentId) return null;
  return splitImageBlocks(editor.value).find((segment) => segment.type === "image"
    && segment.start === target.start
    && segment.raw === target.raw
    && segment.images.map((image) => image.id).join("\n") === target.imageIds.join("\n"));
}

function validatePendingImageBlock(target) {
  if (noteConflictEditingBlocked(target?.memoId)) throw new Error("競合中のため画像の挿入を中止しました。再編集後にやり直してください。");
  const block = findPendingImageBlock(target);
  if (!block || block.images.length >= 2) {
    throw new Error("画像ブロックが変更されたため2枚目を追加できませんでした");
  }
  return block;
}

function insertStoredImageIntoBlock(attachments, target) {
  const block = validatePendingImageBlock(target);
  const image = attachments.find((attachment) => attachment.kind === "image");
  if (!image) throw new Error("追加する画像を確認できませんでした");
  commitImageBlockChange(
    block,
    [...block.images, { id: image.id, alt: image.fileName }],
    block.caption,
    { throwOnError: true }
  );
}

async function rollbackImageBlockAttachments(attachments) {
  const ids = attachments.map((attachment) => attachment.id);
  await deleteAttachmentRecords(ids);
  ids.forEach(revokeAttachmentObjectUrl);
  currentAttachments = currentAttachments.filter((attachment) => !ids.includes(attachment.id));
  if (currentNote()) {
    renderAttachmentList();
    renderPreview();
  }
}

function assertAttachmentNoteActive(noteId) {
  const error = noteSaveFoundation.terminalError(noteId);
  if (error) throw error;
}

async function handleAttachmentTerminalError(noteId, error) {
  if (error?.code === "NOTE_PERMANENTLY_DELETED") {
    await cleanupPermanentlyDeletedMemos([error.noteId || noteId], error.tombstone)
      .catch((cleanupError) => console.warn("Permanently deleted memo cleanup failed", cleanupError));
    return true;
  }
  if (error?.code === "NOTE_DELETING") {
    if (currentId === noteId) setAttachmentStatus("完全削除中のため添付ファイルを追加できません。", true);
    return true;
  }
  return false;
}

async function rollbackStoredAttachments(attachments) {
  await deleteAttachmentRecords(attachments.map((attachment) => attachment.id));
}

function cleanupAttachmentObjectUrls() {
  [...attachmentObjectUrls.keys(), ...pdfObjectUrls.keys()].forEach(revokeAttachmentObjectUrl);
  if (imagePreviewDialog.open) imagePreviewDialog.close();
  imagePreview.removeAttribute("src");
}

async function renderAttachmentsForCurrentNote() {
  const note = currentNote();
  const token = ++attachmentRenderToken;
  cleanupAttachmentObjectUrls();
  currentAttachments = [];
  attachmentList.innerHTML = "";
  attachmentCount.textContent = "0件";
  attachmentUsage.textContent = `使用容量 0 B / ${formatAttachmentBytes(MAX_ATTACHMENT_TOTAL_BYTES)}`;
  syncAttachmentAddControls(note);
  if (!note) return;

  setAttachmentStatus("添付ファイルを読み込み中...");
  try {
    const items = await getAttachmentsForMemo(note.id);
    if (token !== attachmentRenderToken || currentId !== note.id) return;
    currentAttachments = items;
    renderAttachmentList();
    hydrateInlineAttachmentImages();
    setAttachmentStatus(note.deletedAt
      ? "ゴミ箱内のメモには添付を追加できません。復元後に追加してください。"
      : pendingAttachmentAdditions.has(note.id) ? "添付ファイルを処理しています..." : "");
  } catch (error) {
    console.error("Attachment load failed", error);
    if (token === attachmentRenderToken) setAttachmentStatus(`添付ファイルを読み込めませんでした: ${error.message || error}`, true);
  }
}

function renderAttachmentList() {
  attachmentList.innerHTML = "";
  attachmentCount.textContent = `${currentAttachments.length}件`;
  attachmentUsage.textContent = `使用容量 ${formatAttachmentBytes(attachmentTotalSize())} / ${formatAttachmentBytes(MAX_ATTACHMENT_TOTAL_BYTES)}`;
  if (!currentAttachments.length) {
    const empty = document.createElement("p");
    empty.className = "attachment-empty";
    empty.textContent = "添付ファイルはありません。";
    attachmentList.appendChild(empty);
    return;
  }

  currentAttachments.forEach((attachment) => {
    const card = document.createElement("article");
    card.className = `attachment-card attachment-${attachment.kind}`;
    card.dataset.attachmentId = attachment.id;
    const details = document.createElement("div");
    details.className = "attachment-details";
    const name = document.createElement("div");
    name.className = "attachment-file-name";
    name.textContent = attachment.fileName;
    name.title = attachment.fileName;
    const size = document.createElement("div");
    size.className = "attachment-file-size";
    size.textContent = formatAttachmentBytes(attachment.size);
    details.append(name, size);

    if (attachment.kind === "image") {
      try {
        const objectUrl = getOrCreateAttachmentObjectUrl(attachment);
        const openButton = document.createElement("button");
        openButton.type = "button";
        openButton.className = "attachment-thumbnail-button";
        openButton.setAttribute("aria-label", `${attachment.fileName}を拡大表示`);
        const image = document.createElement("img");
        image.src = objectUrl;
        image.alt = `${attachment.fileName}のサムネイル`;
        image.loading = "lazy";
        openButton.appendChild(image);
        openButton.addEventListener("click", () => openImagePreview(attachment));
        card.appendChild(openButton);
      } catch (error) {
        console.error("Image URL creation failed", error);
        card.appendChild(document.createTextNode("画像を表示できません"));
      }
    } else {
      const icon = document.createElement("div");
      icon.className = "attachment-pdf-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = attachment.kind === "pdf" ? "PDF" : "FILE";
      card.appendChild(icon);
    }

    const actions = document.createElement("div");
    actions.className = "attachment-actions";
    const openButton = document.createElement("button");
    openButton.type = "button";
    const actionLabel = attachment.kind === "file" ? "ダウンロード" : "開く";
    openButton.textContent = actionLabel;
    openButton.setAttribute("aria-label", `${attachment.fileName}を${actionLabel}`);
    openButton.addEventListener("click", () => {
      if (attachment.kind === "image") openImagePreview(attachment);
      else if (attachment.kind === "pdf") openPdfAttachment(attachment);
      else downloadBlob(attachment.blob, attachment.fileName);
    });
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "danger-button";
    deleteButton.textContent = "削除";
    deleteButton.setAttribute("aria-label", `${attachment.fileName}を削除`);
    deleteButton.addEventListener("click", () => deleteAttachment(attachment));
    actions.append(openButton, deleteButton);
    card.append(details, actions);
    attachmentList.appendChild(card);
  });
}

function openImagePreview(attachment) {
  const objectUrl = attachmentObjectUrls.get(attachment.id);
  if (!objectUrl) {
    setAttachmentStatus(`「${attachment.fileName}」を表示できませんでした。`, true);
    return;
  }
  imagePreviewTitle.textContent = attachment.fileName;
  imagePreview.alt = attachment.fileName;
  imagePreview.src = objectUrl;
  imagePreviewDialog.showModal();
  closeImagePreviewBtn.focus();
}

function openPdfAttachment(attachment) {
  try {
    revokeAttachmentObjectUrl(attachment.id);
    const objectUrl = URL.createObjectURL(attachment.blob);
    pdfObjectUrls.set(attachment.id, objectUrl);
    const opened = window.open(objectUrl, "_blank");
    if (!opened) {
      revokeAttachmentObjectUrl(attachment.id);
      throw new Error("ポップアップがブロックされました");
    }
    opened.opener = null;
    pdfObjectUrlTimers.set(attachment.id, setTimeout(() => revokeAttachmentObjectUrl(attachment.id), 5 * 60 * 1000));
  } catch (error) {
    console.error("PDF open failed", error);
    setAttachmentStatus(`PDFを開けませんでした: ${error.message || error}`, true);
  }
}

async function deleteAttachment(attachment) {
  const note = currentNote();
  const isReferenced = attachment.kind === "image"
    && extractAttachmentReferenceIds(note && note.id === currentId ? editor.value : note?.body).has(attachment.id);
  const message = isReferenced
    ? `「${attachment.fileName}」は本文で参照されています。\n本文中の画像は表示できなくなります。\n添付画像も完全に削除されます。\n削除してよろしいですか？`
    : `「${attachment.fileName}」を削除しますか？`;
  if (!confirm(message)) return;
  try {
    await deleteAttachmentRecord(attachment.id);
    revokeAttachmentObjectUrl(attachment.id);
    currentAttachments = currentAttachments.filter((item) => item.id !== attachment.id);
    renderAttachmentList();
    renderPreview();
    setAttachmentStatus(`「${attachment.fileName}」を削除しました。`);
  } catch (error) {
    console.error("Attachment delete failed", error);
    setAttachmentStatus(`添付ファイルを削除できませんでした: ${error.message || error}`, true);
  }
}

async function handleAttachmentFiles(fileList, options = {}) {
  const note = currentNote();
  const files = Array.from(fileList || []);
  if (!note || note.deletedAt || !files.length) return [];
  try {
    assertAttachmentNoteActive(note.id);
  } catch (error) {
    await handleAttachmentTerminalError(note.id, error);
    return [];
  }
  updateAttachmentAdditionCount(note.id, 1);
  syncAttachmentAddControls();
  if (currentId === note.id) setAttachmentStatus(`${files.length}件の添付ファイルを確認しています...`);
  return enqueueAttachmentAddition(note.id, () => {
    assertAttachmentNoteActive(note.id);
    return addAttachmentFilesForNote(note, files, options);
  })
    .catch(async (error) => {
      if (await handleAttachmentTerminalError(note.id, error)) return [];
      throw error;
    })
    .finally(() => {
      updateAttachmentAdditionCount(note.id, -1);
      syncAttachmentAddControls();
    });
}

async function addAttachmentFilesForNote(note, files, options) {
  try {
    assertAttachmentNoteActive(note.id);
    if (options.imageBlockTarget) validatePendingImageBlock(options.imageBlockTarget);
    const prepared = await prepareAttachmentItems({
      files,
      noteId: note.id,
      assertActive: assertAttachmentNoteActive,
      onProgress: (_file, index, total) => {
        if (currentId === note.id) setAttachmentStatus(`${total}件中${index + 1}件を処理しています...`);
      },
      prepare: (file) => prepareAttachmentFile(file, classifyAttachment(file), note.id)
    });

    const existing = await getAttachmentsForMemo(note.id);
    assertAttachmentNoteActive(note.id);
    const currentBytes = attachmentTotalSize(existing);
    const additionalBytes = attachmentTotalSize(prepared);
    const capacity = attachmentCapacity(currentBytes, additionalBytes);
    if (!capacity.allowed) {
      throw new Error([
        "添付できません。",
        `添付後の合計容量が${formatAttachmentBytes(capacity.total)}となり、上限${formatAttachmentBytes(capacity.limit)}を超えます。`,
        `現在の使用量: ${formatAttachmentBytes(capacity.current)}`,
        `追加ファイル: ${formatAttachmentBytes(capacity.additional)}`,
        `超過容量: ${formatAttachmentBytes(capacity.exceededBy)}`
      ].join("\n"));
    }

    if (options.imageBlockTarget) {
      await saveAttachmentAdditionWithRollback({
        attachments: prepared,
        validate: () => {
          assertAttachmentNoteActive(note.id);
          validatePendingImageBlock(options.imageBlockTarget);
        },
        save: putAttachments,
        apply: async (items) => {
          const stored = await getAttachmentsForMemo(note.id);
          assertAttachmentNoteActive(note.id);
          validatePendingImageBlock(options.imageBlockTarget);
          currentAttachments = stored;
          renderAttachmentList();
          insertStoredImageIntoBlock(items, options.imageBlockTarget);
        },
        rollback: rollbackImageBlockAttachments
      });
    } else {
      await saveAttachmentAdditionWithRollback({
        attachments: prepared,
        validate: () => assertAttachmentNoteActive(note.id),
        save: putAttachments,
        apply: async (items) => {
          const stored = await getAttachmentsForMemo(note.id);
          assertAttachmentNoteActive(note.id);
          if (currentId !== note.id) return;
          currentAttachments = stored;
          renderAttachmentList();
          hydrateInlineAttachmentImages();
          if (options.insertIntoEditor) await insertStoredImageReferences(items, options, note.id);
        },
        rollback: rollbackStoredAttachments
      });
    }
    assertAttachmentNoteActive(note.id);
    if (currentId === note.id) setAttachmentStatus(`${prepared.length}件の添付ファイルを追加しました。`);
    return prepared;
  } catch (error) {
    if (await handleAttachmentTerminalError(note.id, error)) return [];
    console.error("Attachment add failed", error);
    const rollbackMessage = error.rollbackError ? "（追加画像のロールバックにも失敗しました）" : "";
    if (currentId === note.id) setAttachmentStatus(`${error.message || String(error)}${rollbackMessage}`, true);
    return [];
  }
}

async function insertStoredImageReferences(attachments, options, noteId) {
  if (noteConflictEditingBlocked(noteId)) throw new Error("競合中のため画像の挿入を中止しました。再編集後にやり直してください。");
  assertAttachmentNoteActive(noteId);
  if (currentId !== noteId) return;
  const result = insertAttachmentReferences(
    editor.value,
    options.selectionStart,
    options.selectionEnd,
    attachments
  );
  if (!result.insertedText) return;
  captureUndoSnapshot({ inputType: options.inputType || "insertFromPaste" });
  editor.value = result.value;
  editor.setSelectionRange(result.selectionStart, result.selectionEnd);
  scheduleSave();
  await flushSave();
  assertAttachmentNoteActive(noteId);
}

async function prepareAttachmentFile(file, kind, memoId) {
  const now = new Date().toISOString();
  if (kind === "pdf") {
    await validatePdfBlob(file);
    return {
      id: crypto.randomUUID(),
      memoId,
      kind,
      fileName: file.name,
      mimeType: "application/pdf",
      size: file.size,
      blob: file.slice(0, file.size, "application/pdf"),
      createdAt: now
    };
  }

  if (file.type === "image/gif") {
    const header = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    const signature = String.fromCharCode(...header.subarray(0, 6));
    const headerWidth = header[6] | (header[7] << 8);
    const headerHeight = header[8] | (header[9] << 8);
    if (!/^(?:GIF87a|GIF89a)$/.test(signature) || !headerWidth || !headerHeight) throw new Error(`「${file.name}」は有効なGIFとして認識できません`);
    let decoded;
    try {
      decoded = await decodeAttachmentImage(file);
    } catch (_) {
      throw new Error(`「${file.name}」はGIF画像としてデコードできません`);
    } finally {
      decoded?.close?.();
    }
    const width = decoded?.width || headerWidth;
    const height = decoded?.height || headerHeight;
    return {
      id: crypto.randomUUID(), memoId, kind, fileName: file.name, mimeType: "image/gif",
      size: file.size, originalSize: file.size, blob: file.slice(0, file.size, "image/gif"), width, height, createdAt: now
    };
  }

  const compressed = await compressAttachmentImage(file);
  return {
    id: crypto.randomUUID(),
    memoId,
    kind,
    fileName: file.name,
    mimeType: compressed.blob.type || file.type,
    size: compressed.blob.size,
    originalSize: file.size,
    blob: compressed.blob,
    width: compressed.width,
    height: compressed.height,
    createdAt: now
  };
}

async function validatePdfBlob(file) {
  const headerBytes = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const header = new TextDecoder("latin1").decode(headerBytes);
  if (!header.includes("%PDF-")) throw new Error(`「${file.name}」は有効なPDFとして認識できません`);
}

async function compressAttachmentImage(file) {
  let decoded;
  try {
    decoded = await decodeAttachmentImage(file);
    const scale = Math.min(1, MAX_ATTACHMENT_IMAGE_DIMENSION / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: file.type !== "image/jpeg" });
    if (!context) throw new Error("画像処理用Canvasを利用できません");
    context.drawImage(decoded.source, 0, 0, width, height);
    const candidate = await canvasToBlob(canvas, file.type, file.type === "image/png" ? undefined : ATTACHMENT_IMAGE_QUALITY);
    if (!candidate || !candidate.size) throw new Error("画像の圧縮結果を生成できません");
    if (candidate.type !== file.type) throw new Error(`${file.type}形式で圧縮できません`);
    const blob = scale < 1 || candidate.size < file.size
      ? candidate
      : file.slice(0, file.size, file.type);
    return { blob, width, height };
  } catch (error) {
    throw new Error(`「${file.name}」の画像圧縮に失敗しました: ${error.message || error}`);
  } finally {
    if (decoded && typeof decoded.close === "function") decoded.close();
  }
}

async function decodeAttachmentImage(file) {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    if (!bitmap.width || !bitmap.height) {
      bitmap.close();
      throw new Error("画像サイズを取得できません");
    }
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("画像を読み込めません"));
      image.src = objectUrl;
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("画像サイズを取得できません");
    return { source: image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("画像をBlobへ変換できません")), type, quality);
  });
}

const CLIPBOARD_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];

function extractClipboardImageFiles(clipboardData) {
  const imageItems = Array.from(clipboardData && clipboardData.items || [])
    .filter((item) => item.kind === "file" && CLIPBOARD_IMAGE_MIME_TYPES.includes(item.type));
  const itemFiles = imageItems.map((item, index) => {
    const blob = item.getAsFile();
    if (!blob) return null;
    const extension = item.type === "image/jpeg" ? "jpg" : item.type.split("/")[1];
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    return new File([blob], `clipboard-${stamp}-${index + 1}.${extension}`, { type: item.type });
  }).filter(Boolean);
  if (itemFiles.length) return itemFiles;
  return Array.from(clipboardData && clipboardData.files || [])
    .filter((file) => CLIPBOARD_IMAGE_MIME_TYPES.includes(file.type));
}

function handleClipboardAttachmentPaste(event, imageFiles = extractClipboardImageFiles(event.clipboardData)) {
  const clipboardData = event.clipboardData;
  const plainText = clipboardData ? clipboardData.getData("text/plain").trim() : "";
  if (!imageFiles.length) {
    if (plainText.startsWith("blob:")) {
      event.preventDefault();
      setAttachmentStatus("一時的なblob URLは本文へ貼り付けられません。画像データをコピーし直してください。", true);
      return true;
    }
    return false;
  }
  const note = currentNote();
  if (!note || note.deletedAt) return false;
  event.preventDefault();
  const selectionStart = editor.selectionStart;
  const selectionEnd = editor.selectionEnd;
  handleAttachmentFiles(imageFiles, {
    insertIntoEditor: true,
    inputType: "insertFromPaste",
    selectionStart,
    selectionEnd
  });
  return true;
}

function restoreTablePasteEditorContext(pending) {
  if (!pending || currentId !== pending.noteId || editor.value !== pending.editorValue) return;
  editor.focus({ preventScroll: true });
  editor.setSelectionRange(pending.selectionStart, pending.selectionEnd);
}

function setTableFileImportStatus(message = "", isError = false) {
  if (!tableFileImportStatus) return;
  tableFileImportStatus.textContent = message;
  tableFileImportStatus.classList.toggle("error", isError);
}

function tableFileImportContext() {
  const note = currentNote();
  if (!note || note.deletedAt || !editor) return null;
  return {
    requestId: ++tableFileImportRequestId,
    noteId: note.id,
    editorValue: editor.value,
    selectionStart: editor.selectionStart,
    selectionEnd: editor.selectionEnd
  };
}

function tableFileImportContextIsCurrent(context) {
  return Boolean(context)
    && context.requestId === tableFileImportRequestId
    && currentId === context.noteId
    && !noteConflictEditingBlocked(context.noteId)
    // Chromium's native file chooser can change the textarea selection.
    // Keep the captured range, and reject an altered note ID or body.
    && editor.value === context.editorValue
    && currentNote()
    && !currentNote().deletedAt;
}

function prepareTableFileImport() {
  preparedTableFileImport = tableFileImportContext();
}

function openTableFileImportPicker() {
  const context = preparedTableFileImport || tableFileImportContext();
  preparedTableFileImport = null;
  if (!context || tableFileImportReading || !tableFileImportInput) return;
  preparedTableFileImport = context;
  tableFileImportInput.value = "";
  tableFileImportInput.dataset.requestId = String(context.requestId);
  tableFileImportInput.click();
}

function tableFileFormat(fileName) {
  const match = /\.([^.]+)$/.exec(String(fileName || ""));
  const extension = match && match[1].toLowerCase();
  if (extension === "csv") return { extension, label: "CSV", formatLabel: "CSV（カンマ区切り）", parse: parseCsvTable };
  if (extension === "tsv") return { extension, label: "TSV", formatLabel: "TSV（タブ区切り）", parse: parseTsvTable };
  return null;
}

async function readTableFileImport() {
  const context = preparedTableFileImport;
  const file = tableFileImportInput?.files?.[0];
  preparedTableFileImport = null;
  if (tableFileImportInput) tableFileImportInput.value = "";
  if (!context || !file) return;
  const format = tableFileFormat(file.name);
  if (!format) {
    setTableFileImportStatus("CSVまたはTSVファイルを選択してください。", true);
    return;
  }
  if (!file.size) {
    setTableFileImportStatus("空のファイルは読み込めません。", true);
    return;
  }
  if (file.size > TABLE_FILE_IMPORT_LIMITS.bytes) {
    setTableFileImportStatus("ファイルサイズが上限の5MiBを超えています。", true);
    return;
  }
  tableFileImportReading = true;
  importTableFileBtn?.setAttribute("aria-busy", "true");
  setTableFileImportStatus("ファイルを読み込んでいます。");
  try {
    const bytes = await file.arrayBuffer();
    if (!tableFileImportContextIsCurrent(context)) {
      setTableFileImportStatus("読み込み中に本文または選択範囲が変更されたため、読込を中止しました。", true);
      return;
    }
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (_) {
      setTableFileImportStatus("UTF-8として読み込めません。UTF-8形式で保存し直してください。", true);
      return;
    }
    const parsed = format.parse(text);
    if (!tableFileImportContextIsCurrent(context)) {
      setTableFileImportStatus("読み込み中に本文または選択範囲が変更されたため、読込を中止しました。", true);
      return;
    }
    // Restore the exact range captured before the native chooser.
    // This keeps the strict paste confirmation contract intact after focus drift.
    editor.setSelectionRange(context.selectionStart, context.selectionEnd);
    openTablePasteDialog({
      format: "file-" + format.extension,
      formatLabel: format.formatLabel,
      rows: parsed.rows,
      hasHeader: true,
      alignments: [],
      hasMergedCells: false
    }, context.selectionStart, context.selectionEnd, [], {
      fileName: file.name,
      label: format.label,
      size: parsed,
      requestId: context.requestId
    });
    setTableFileImportStatus("内容を確認してから表として読み込めます。");
  } catch (error) {
    const message = error && error.name === "TableFileImportError"
      ? error.message
      : "ファイルを読み込めませんでした。UTF-8形式で保存し直してください。";
    setTableFileImportStatus(message, true);
  } finally {
    tableFileImportReading = false;
    importTableFileBtn?.removeAttribute("aria-busy");
  }
}

function closeTablePasteDialog({ restoreFocus = true } = {}) {
  const pending = pendingTablePaste;
  pendingTablePaste = null;
  if (tablePasteDialog?.open) tablePasteDialog.close();
  if (restoreFocus) requestAnimationFrame(() => restoreTablePasteEditorContext(pending));
}

function openTablePasteDialog(detected, selectionStart, selectionEnd, imageFiles = [], fileImport = null) {
  const note = currentNote();
  if (!note || note.deletedAt || !tablePasteDialog) return;
  const mixed = detected.format === "html-mixed";
  const size = fileImport?.size || (mixed ? validateMixedTablePaste(detected) : validatePastedTableSize(detected.rows));
  pendingTablePaste = {
    noteId: note.id,
    editorValue: editor.value,
    selectionStart,
    selectionEnd,
    detected,
    size,
    imageFiles,
    fileImport
  };
  const exceedsLimit = !size.allowed;
  tablePasteTables.replaceChildren();
  tablePasteTables.hidden = !mixed;
  const fileMode = Boolean(fileImport);
  tablePasteDialog.dataset.mode = fileMode ? "file" : "paste";
  tablePasteFileName.hidden = !fileMode;
  tablePasteFileName.textContent = fileMode ? `ファイル名：${fileImport.fileName}` : "";
  confirmTablePasteBtn.textContent = fileMode ? "表として読み込む" : (mixed ? "文章と表を分けて貼り付け" : "表として貼り付け");
  tablePasteTitle.textContent = exceedsLimit ? "貼り付ける表が上限を超えています" : "表として貼り付けますか？";
  tablePasteSummary.textContent = exceedsLimit
    ? `検出したサイズ：${size.rowCount}行 × ${size.columnCount}列（${size.cellCount}セル）`
    : `${size.rowCount}行 × ${size.columnCount}列のデータを検出しました。`;
  tablePasteFormat.textContent = `検出形式：${detected.formatLabel}`;
  if (fileMode) {
    tablePasteTitle.textContent = `${fileImport.label}ファイルを表として読み込みますか？`;
    tablePasteSummary.textContent = `${size.rowCount}行 × ${size.columnCount}列（${size.cellCount}セル）`;
  }
  if (mixed) {
    tablePasteTitle.textContent = "文章と表を分けて貼り付けますか？";
    tablePasteSummary.textContent = "文章" + size.textCount + "区間・表" + size.tableCount + "件（合計" + size.cellCount + "セル）";
    detected.segments.filter(segment => segment.type === "table").forEach((segment, index) => {
      const entry = document.createElement("div");
      entry.className = "table-paste-entry";
      const summary = document.createElement("p");
      const itemSize = size.sizes[index];
      summary.textContent = "表" + (index + 1) + "：" + itemSize.rowCount + "行 × " + itemSize.columnCount + "列（" + itemSize.cellCount + "セル）";
      entry.append(summary);
      if (segment.table) {
        const label = document.createElement("label");
        label.className = "table-paste-header-option";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = segment.table.hasHeader;
        checkbox.disabled = exceedsLimit;
        checkbox.dataset.tablePasteIndex = String(index);
        label.append(checkbox, document.createTextNode("表" + (index + 1) + "：1行目を見出しにする"));
        entry.append(label);
      }
      if (!segment.table || segment.table.hasMergedCells) {
        const warning = document.createElement("p");
        warning.className = "table-paste-warning";
        warning.textContent = !segment.table ? "表" + (index + 1) + "を解析できませんでした。全体の変換を中止します。"
          : "表" + (index + 1) + "：結合セルは左上セルへ値を置き、残りを空セルとして変換します。";
        entry.append(warning);
      }
      tablePasteTables.append(entry);
    });
  }
  const warnings = [];
  if (exceedsLimit) {
    warnings.push(
      `貼り付け可能な上限：${TABLE_PASTE_LIMITS.rows}行 × ${TABLE_PASTE_LIMITS.columns}列（${TABLE_PASTE_LIMITS.cells}セル）`,
      "データは変更されていません。"
    );
  } else if (detected.hasMergedCells) {
    warnings.push("結合セルは左上セルへ値を置き、残りを空セルとして変換します。元の結合表示は完全には再現されません。");
  }
  if (mixed && exceedsLimit) warnings.push("全体の上限：表" + TABLE_PASTE_LIMITS.tables + "件・合計" + TABLE_PASTE_LIMITS.cells + "セル。解析失敗または上限超過があるため、一部だけの挿入は行いません。");
  tablePasteWarning.textContent = warnings.join("\n");
  tablePasteWarning.hidden = warnings.length === 0;
  tablePasteHeaderOption.hidden = mixed || exceedsLimit;
  tablePasteHeaderCheckbox.checked = detected.hasHeader !== false;
  confirmTablePasteBtn.hidden = exceedsLimit;
  if (fileMode) {
    pasteTableAsImageBtn.hidden = true;
    pasteTableAsTextBtn.hidden = true;
  } else {
    pasteTableAsImageBtn.hidden = imageFiles.length === 0;
    pasteTableAsTextBtn.hidden = false;
  }
  tablePasteDialog.showModal();
  (exceedsLimit ? pasteTableAsTextBtn : confirmTablePasteBtn).focus();
}

function pendingTablePasteIsCurrent(pending) {
  return Boolean(pending)
    && (!pending.fileImport || pending.fileImport.requestId === tableFileImportRequestId)
    && currentId === pending.noteId
    && !noteConflictEditingBlocked(pending.noteId)
    && editor.value === pending.editorValue
    && editor.selectionStart === pending.selectionStart
    && editor.selectionEnd === pending.selectionEnd
    && currentNote()
    && !currentNote().deletedAt;
}

function insertPastedPlainText() {
  const pending = pendingTablePaste;
  if (!pendingTablePasteIsCurrent(pending)) {
    closeTablePasteDialog({ restoreFocus: false });
    alert("貼り付け先のメモが変更されたため、貼り付けをキャンセルしました。");
    return;
  }
  const text = pending.detected.plainText;
  captureUndoSnapshot({ inputType: "insertFromPaste" });
  editor.value = `${editor.value.slice(0, pending.selectionStart)}${text}${editor.value.slice(pending.selectionEnd)}`;
  const nextPosition = pending.selectionStart + text.length;
  closeTablePasteDialog({ restoreFocus: false });
  renderTableBlockEditors();
  scheduleSave({ render: false });
  editor.focus();
  editor.setSelectionRange(nextPosition, nextPosition);
}

function insertPastedImage() {
  const pending = pendingTablePaste;
  if (!pendingTablePasteIsCurrent(pending) || !pending.imageFiles.length || pending.submittingImage) {
    closeTablePasteDialog({ restoreFocus: false });
    alert("貼り付け先のメモが変更されたため、貼り付けをキャンセルしました。");
    return;
  }
  pending.submittingImage = true;
  const imageFiles = pending.imageFiles;
  closeTablePasteDialog({ restoreFocus: false });
  handleAttachmentFiles(imageFiles, {
    insertIntoEditor: true,
    inputType: "insertFromPaste",
    selectionStart: pending.selectionStart,
    selectionEnd: pending.selectionEnd
  });
}

function insertPastedTable() {
  const pending = pendingTablePaste;
  if (!pendingTablePasteIsCurrent(pending) || !pending.size.allowed || pending.submitting) {
    closeTablePasteDialog({ restoreFocus: false });
    alert("貼り付け先のメモが変更されたため、貼り付けをキャンセルしました。");
    return;
  }
  pending.submitting = true;
  const mixed = pending.detected.format === "html-mixed";
  let result;
  let table;
  try {
    if (mixed) {
      const headers = Array.from(tablePasteTables.querySelectorAll("input[data-table-paste-index]"), input => input.checked);
      const content = serializeMixedTablePaste(pending.detected, () => crypto.randomUUID(), headers);
      result = insertTablePasteContent(editor.value, pending.selectionStart, pending.selectionEnd, content);
    } else {
      const tableId = crypto.randomUUID();
      table = normalizeTableBlock({
        ...createTableBlock(tableId), rows: pending.detected.rows,
        hasHeader: tablePasteHeaderCheckbox.checked, alignments: pending.detected.alignments
      }, tableId);
      result = insertTableBlock(editor.value, pending.selectionStart, pending.selectionEnd, table);
    }
  } catch (error) {
    pending.submitting = false;
    const fileMode = Boolean(pending.fileImport);
    tablePasteWarning.textContent = fileMode
      ? "表を作成できませんでした。ファイルを選び直すか、キャンセルしてください。"
      : "貼り付け内容を作成できませんでした。テキストとして貼り付けるか、キャンセルしてください。";
    tablePasteWarning.hidden = false;
    confirmTablePasteBtn.hidden = true;
    (fileMode ? cancelTablePasteBtn : pasteTableAsTextBtn).focus();
    return;
  }
  if (pending.fileImport) captureUndoSnapshot({ inputType: "insertFromFile" });
  else captureUndoSnapshot({ inputType: "insertFromPaste" });
  editor.value = result.value;
  editor.setSelectionRange(result.selectionStart, result.selectionEnd);
  if (table) tableAxisSelections.delete(table.id);
  closeTablePasteDialog({ restoreFocus: false });
  renderTableBlockEditors();
  scheduleSave({ render: false });
  if (mixed) {
    editor.focus();
    editor.setSelectionRange(result.selectionStart, result.selectionEnd);
  } else {
    focusTableCell(table.id, 0, 0);
  }
}

function editorSelectionIsInsideCodeFence() {
  const lines = editor.value.slice(0, editor.selectionStart).replace(/\r\n?/g, "\n").split("\n");
  let inCodeFence = false;
  lines.forEach((line) => {
    if (/^\s*```/.test(line)) inCodeFence = !inCodeFence;
  });
  return inCodeFence;
}

function handleEditorPaste(event) {
  const clipboardData = event.clipboardData;
  const imageFiles = extractClipboardImageFiles(clipboardData);
  if (!clipboardData || editorSelectionIsInsideCodeFence()) {
    handleClipboardAttachmentPaste(event, imageFiles);
    return;
  }
  const detected = detectPastedTable({
    html: clipboardData.getData("text/html"),
    text: clipboardData.getData("text/plain")
  });
  if (!detected) {
    handleClipboardAttachmentPaste(event, imageFiles);
    return;
  }
  const note = currentNote();
  if (!note || note.deletedAt) return;
  event.preventDefault();
  openTablePasteDialog(detected, editor.selectionStart, editor.selectionEnd, imageFiles);
}

function editorDropHasFiles(event) {
  const dataTransfer = event.dataTransfer;
  return Boolean(dataTransfer) && (
    Array.from(dataTransfer.files || []).length > 0
    || Array.from(dataTransfer.types || []).includes("Files")
  );
}

function handleEditorAttachmentDrop(event) {
  if (!editorDropHasFiles(event)) return;
  const note = currentNote();
  if (!note || note.deletedAt) return;
  event.preventDefault();
  event.stopPropagation();
  const files = Array.from(event.dataTransfer.files || []);
  if (!files.length) return;
  handleAttachmentFiles(files, {
    insertIntoEditor: true,
    inputType: "insertFromDrop",
    selectionStart: editor.selectionStart,
    selectionEnd: editor.selectionEnd
  });
}

function renderPreviewHtml(body, noteId = "preview", renderGeneration = 0) {
  const documentSources = parseSourceDocument(body);
  const cleanedBody = stripExplanationAnchorComments(documentSources.body);
  citationRenderContext = { byId: new Map(documentSources.sources.map((source) => [source.id, source])), numbers: new Map(), ordered: [] };
  let codeBlockIndex = 0;
  let tableBlockIndex = 0;
  let geometryBlockIndex = 0;
  let chartBlockIndex = 0;
  const imageSegments = splitImageBlocks(cleanedBody);
  const renderContent = (content, offset) => splitImageBlocks(content)
    .map((segment) => {
      if (segment.type === "image") return renderImageBlock(segment, imageSegments.findIndex((original) => original.type === "image" && original.start === segment.start + offset));
      return splitGeometryBlocks(segment.text).map((geometrySegment) => {
        if (geometrySegment.type === "geometry") {
          const rendered = renderGeometryBlock(geometrySegment.geometry, geometryBlockIndex);
          geometryBlockIndex += 1;
          return rendered;
        }
        return splitChartBlocks(geometrySegment.text).map((chartSegment) => {
        if (chartSegment.type === "chart") {
          const rendered = renderChartBlock(chartSegment.chart, chartBlockIndex);
          chartBlockIndex += 1;
          return rendered;
        }
        return splitTableBlocks(chartSegment.text).map((tableSegment) => {
        if (tableSegment.type === "table") {
          const rendered = renderTableBlock(tableSegment.table, tableBlockIndex);
          tableBlockIndex += 1;
          return rendered;
        }
        return splitFencedBlocks(tableSegment.text).map((block) => {
          if (block.type !== "code") {
            return splitMathAndCalculationBlocks(block.text).map((richBlock) => {
              if (richBlock.type === "math") return renderMathBlock(richBlock.source);
              if (richBlock.type === "calculation") return renderCalculationBlock(richBlock.source);
              return renderTextBlock(richBlock.text);
            }).join("");
          }
          const rendered = block.language.toLowerCase() === "mermaid"
            ? renderMermaidBlock(block.code, noteId, renderGeneration, codeBlockIndex)
            : renderCodeBlock(block.code, block.language);
          codeBlockIndex += 1;
          return rendered;
        }).join("");
        }).join("");
        }).join("");
      }).join("");
    })
    .filter(Boolean)
    .join("");

  const html = splitTimelineBlocks(cleanedBody).map((segment, index) => segment.type === "timeline"
    ? renderTimelineBlock(segment.timeline, index, imageSegments)
    : renderContent(segment.text, segment.start)).join("");
  const sourcesHtml = renderReferencedSources(citationRenderContext.ordered);
  citationRenderContext = null;
  return (html || `<p class="empty">本文を書くとカード表示されます。</p>`) + sourcesHtml;
}


// Timeline keeps references to canonical Image Blocks and common Source records.
function renderTimelineItemBody(body) {
  const originalChecklistIndex = checklistRenderIndex;
  try {
    return splitFencedBlocks(body).map((block) => block.type === "code"
      ? renderCodeBlock(block.code, block.language) : renderTextBlock(block.text)).join("")
      .replace(/class="task-list-checkbox" type="checkbox" data-task-index="\d+"/g, 'type="checkbox" disabled');
  } finally {
    checklistRenderIndex = originalChecklistIndex;
  }
}

function renderTimelineBlock(timeline, blockIndex, imageSegments) {
  const figures = new Map();
  imageSegments.filter((block) => block.type === "image" && block.figureId).forEach((block) => {
    // Defensive read-only rendering of unnormalized imported/legacy bodies.
    figures.set(block.figureId, figures.has(block.figureId) ? null : block);
  });
  const items = timeline.items.map((item, index) => {
    const bodyHtml = renderTimelineItemBody(item.body);
    const figure = figures.get(item.figureId);
    const media = item.figureId ? (figure
      ? renderImageBlock(figure, "timeline-" + blockIndex + "-" + index, false, imageSegments.indexOf(figure))
      : '<p class="timeline-missing">参照先のFigureがありません。</p>') : "";
    const citations = item.citationIds.length ? '<p class="timeline-citations">' +
      item.citationIds.map((id) => renderMarkdownInline("[@" + id + "]")).join(" ") + "</p>" : "";
    return '<li class="timeline-item"><div class="timeline-date">' + escapeHtml(item.dateLabel) +
      '</div><div class="timeline-content">' + (item.title ? '<h3>' + escapeHtml(item.title) + '</h3>' : "") +
      '<div class="timeline-body">' + bodyHtml + '</div>' + media + citations + '</div></li>';
  }).join("");
  return '<section class="timeline-block" data-timeline-index="' + blockIndex + '">' +
    (timeline.title ? '<h2>' + escapeHtml(timeline.title) + '</h2>' : "") +
    (timeline.description ? '<p class="timeline-description">' + escapeHtml(timeline.description).replace(/\n/g, "<br>") + '</p>' : "") +
    '<ol class="timeline-items">' + items + '</ol><button class="timeline-edit" type="button">Timelineを編集</button></section>';
}

function bindTimelineControls() {
  preview.querySelectorAll(".timeline-edit").forEach((button) => button.addEventListener("click", () => {
    if (document.body.classList.contains("report-preview-mode")) return;
    const index = Number(button.closest(".timeline-block").dataset.timelineIndex);
    const displayed = splitTimelineBlocks(stripExplanationAnchorComments(parseSourceDocument(editor.value).body));
    const segment = displayed[index];
    if (!segment || segment.type !== "timeline") return;
    // Source/anchor removal changes offsets and segment indices, but not Timeline
    // occurrence order. IDs/raw may be identical after copying the entire marker.
    const ordinal = displayed.slice(0, index).filter((entry) => entry.type === "timeline").length;
    const block = splitTimelineBlocks(editor.value).filter((entry) => entry.type === "timeline")[ordinal];
    if (block) openTimelineEditor(block);
  }));
  // Item body checklists are display-only; their offsets are not editor body offsets.
  preview.querySelectorAll(".timeline-body input").forEach((input) => { input.disabled = true; });
}

let timelineEditState = null;
function openTimelineEditor(block = null) {
  if (!currentNote() || currentNote().deletedAt || document.body.classList.contains("report-preview-mode")) return;
  // Retire legacy/imported conflicts before constructing the Figure selector.
  const ordinal = block ? splitTimelineBlocks(editor.value).filter((entry) => entry.type === "timeline").findIndex((entry) => entry.start === block.start) : -1;
  if (normalizeEditorFigureIds()) {
    scheduleSave();
    renderPreview();
    if (block) block = splitTimelineBlocks(editor.value).filter((entry) => entry.type === "timeline")[ordinal];
  }
  const timeline = block ? normalizeTimeline(block.timeline) : {
    id: "timeline-" + crypto.randomUUID(), title: "", description: "", items: []
  };
  timelineEditState = { noteId: currentId, originalBody: editor.value, block, timeline,
    figures: new Map() };
  splitImageBlocks(editor.value).filter((entry) => entry.type === "image").forEach((entry) => {
    const key = entry.figureId || "figure-" + crypto.randomUUID();
    if (!timelineEditState.figures.has(key)) timelineEditState.figures.set(key, entry);
  });
  $("timelineTitleInput").value = timeline.title;
  $("timelineDescriptionInput").value = timeline.description;
  $("timelineStatus").textContent = "";
  $("deleteTimelineBtn").hidden = !block;
  renderTimelineItemEditors();
  $("timelineDialog").showModal();
  $("timelineTitleInput").focus();
}

function timelineField(parent, labelText, control, value) {
  const label = document.createElement("label");
  label.textContent = labelText;
  control.value = value;
  label.append(control);
  parent.append(label);
  return control;
}

function renderTimelineItemEditors() {
  const state = timelineEditState;
  const container = $("timelineItemEditors");
  container.replaceChildren();
  const sources = parseSourceDocument(state.originalBody).sources;
  state.timeline.items.forEach((item, index) => {
    const details = document.createElement("details");
    details.className = "timeline-item-editor";
    details.open = index === state.timeline.items.length - 1;
    const summary = document.createElement("summary");
    summary.textContent = (index + 1) + ". " + (item.title || item.dateLabel || "出来事");
    details.append(summary);
    for (const [key, label] of [["dateLabel", "日付・期間"], ["title", "出来事のタイトル"], ["body", "本文"]]) {
      const input = document.createElement(key === "body" ? "textarea" : "input");
      if (key === "body") input.rows = 4;
      timelineField(details, label, input, item[key]);
      input.addEventListener("input", () => { item[key] = input.value; });
    }
    const figureSelect = document.createElement("select");
    figureSelect.add(new Option("Figureなし", ""));
    state.figures.forEach((figure, id) => figureSelect.add(new Option(
      figure.images.map((image) => image.figureMetadata?.caption || image.alt || "画像").join(" / "), id)));
    if (item.figureId && !state.figures.has(item.figureId)) figureSelect.add(new Option("参照先のFigureがありません", item.figureId));
    timelineField(details, "Figureを選択", figureSelect, item.figureId);
    figureSelect.addEventListener("change", () => { item.figureId = figureSelect.value; });
    const fieldset = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "出典・引用を選択（複数選択可）";
    fieldset.append(legend);
    const byId = new Map(sources.map((source) => [source.id, source]));
    item.citationIds.forEach((id) => { if (!byId.has(id)) byId.set(id, { id, title: "未登録の出典: " + id }); });
    byId.forEach((source) => {
      const label = document.createElement("label");
      label.className = "timeline-source-option";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = item.citationIds.includes(source.id);
      checkbox.addEventListener("change", () => {
        item.citationIds = checkbox.checked ? [...item.citationIds, source.id] : item.citationIds.filter((id) => id !== source.id);
      });
      label.append(checkbox, sourceDisplayLabel(source));
      fieldset.append(label);
    });
    details.append(fieldset);
    const actions = document.createElement("div");
    actions.className = "timeline-editor-actions";
    for (const [label, delta] of [["上へ", -1], ["下へ", 1], ["項目を削除", 0]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.disabled = delta !== 0 && (index + delta < 0 || index + delta >= state.timeline.items.length);
      button.addEventListener("click", () => {
        if (delta === 0) state.timeline.items.splice(index, 1);
        else [state.timeline.items[index], state.timeline.items[index + delta]] = [state.timeline.items[index + delta], state.timeline.items[index]];
        renderTimelineItemEditors();
      });
      actions.append(button);
    }
    details.append(actions);
    container.append(details);
  });
}

function saveTimelineEditor(remove = false) {
  if (rejectConflictEditing()) return;
  const state = timelineEditState;
  if (!state || state.noteId !== currentId || state.originalBody !== editor.value) {
    $("timelineStatus").textContent = "メモが更新されました。キャンセルしてTimelineを開き直してください。";
    return;
  }
  state.timeline.title = $("timelineTitleInput").value;
  state.timeline.description = $("timelineDescriptionInput").value;
  let body = state.block ? replaceTimelineBlock(editor.value, state.block, remove ? null : state.timeline)
    : withSources(parseSourceDocument(editor.value).body + "\n" + serializeTimelineBlock(state.timeline) + "\n", parseSourceDocument(editor.value).sources);
  if (!remove) {
    const selected = new Set(state.timeline.items.map((item) => item.figureId).filter(Boolean));
    // Reverse offsets so adding stable IDs does not shift the remaining canonical blocks.
    for (const [id, original] of [...state.figures].sort((a, b) => b[1].start - a[1].start)) {
      if (!selected.has(id) || original.figureId) continue;
      const originalImages = splitImageBlocks(state.originalBody).filter((entry) => entry.type === "image");
      const ordinal = originalImages.findIndex((entry) => entry.start === original.start);
      const target = splitImageBlocks(body).filter((entry) => entry.type === "image")[ordinal];
      if (!target) continue;
      body = replaceImageBlock(body, target, target.images, target.caption, target.alignment, target.displayMode, id);
    }
  }
  commitSourceBody(body);
  $("timelineDialog").close();
  timelineEditState = null;
}

$("insertTimelineBtn").addEventListener("click", () => openTimelineEditor());
$("addTimelineItemBtn").addEventListener("click", () => {
  if (!timelineEditState) return;
  timelineEditState.timeline.items.push({ id: "item-" + crypto.randomUUID(), dateLabel: "", title: "", body: "", figureId: "", citationIds: [] });
  renderTimelineItemEditors();
});
$("closeTimelineDialogBtn").addEventListener("click", () => $("timelineDialog").close());
$("cancelTimelineBtn").addEventListener("click", () => $("timelineDialog").close());
$("timelineForm").addEventListener("submit", (event) => { event.preventDefault(); saveTimelineEditor(); });
$("deleteTimelineBtn").addEventListener("click", () => saveTimelineEditor(true));
$("timelineDialog").addEventListener("close", () => { timelineEditState = null; });

function renderReferencedSources(sources) {
  if (!sources.length) return "";
  const rows = sources.map((source, index) => {
    const fields = [source.author, source.title, source.publisher, source.date, source.page && `p. ${source.page}`, SOURCE_TYPE_LABELS[source.sourceType], source.accessedAt && `閲覧: ${source.accessedAt}`]
      .filter((value) => value && value.trim()).map(escapeHtml);
    const href = safeSourceUrl(source.url);
    if (source.url.trim()) fields.push(href
      ? `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.url)}</a>`
      : escapeHtml(source.url));
    return `<li id="source-${escapeAttr(source.id)}"><span class="source-number">[${index + 1}]</span> ${fields.join(" / ") || "資料情報なし"}</li>`;
  }).join("");
  return `<section class="report-sources" aria-label="出典"><h2>出典</h2><ol>${rows}</ol></section>`;
}

let diagramEditState = null;
function openDiagramEditor(block) {
  if (!block || !currentNote() || currentNote().deletedAt || document.body.classList.contains("report-preview-mode")) return;
  diagramEditState = { noteId: currentId, originalBody: editor.value, block };
  const diagram = block.geometry.diagram || {};
  $("diagramCaptionInput").value = block.geometry.caption;
  $("diagramDescriptionInput").value = diagram.description || "";
  $("diagramCreatedInput").checked = diagram.createdForReport === true;
  $("diagramStatus").textContent = "";
  const choices = $("diagramSourceOptions");
  choices.replaceChildren();
  const sources = parseSourceDocument(editor.value).sources;
  const ids = [...new Set([...sources.map((source) => source.id), ...(diagram.citationIds || [])])];
  ids.forEach((id) => {
    const label = document.createElement("label");
    label.className = "diagram-source-option";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = id;
    input.checked = (diagram.citationIds || []).includes(id);
    const source = sources.find((entry) => entry.id === id);
    label.append(input, document.createTextNode(source ? sourceDisplayLabel(source) : "未登録Source: " + id));
    choices.append(label);
  });
  if (!ids.length) choices.textContent = "このメモに出典がありません。既存の「出典」から登録できます。";
  $("diagramDialog").showModal();
  $("diagramCaptionInput").focus();
}

function saveDiagramEditor() {
  const state = diagramEditState;
  if (!state || state.noteId !== currentId || state.originalBody !== editor.value) {
    $("diagramStatus").textContent = "メモが更新されました。キャンセルして図版情報を開き直してください。";
    return;
  }
  try {
    const geometry = normalizeGeometryDiagramForSave({ ...state.block.geometry, caption: $("diagramCaptionInput").value }, {
      description: $("diagramDescriptionInput").value, createdForReport: $("diagramCreatedInput").checked,
      citationIds: [...$("diagramSourceOptions").querySelectorAll("input:checked")].map((input) => input.value)
    });
    // A no-op must also preserve legacy raw marker formatting and inferred defaults.
    if (JSON.stringify(geometry) === JSON.stringify(state.block.geometry)) {
      $("diagramDialog").close();
      return;
    }
    const body = replaceGeometryBlock(editor.value, state.block, geometry);
    if (body !== editor.value) {
      commitSourceBody(body);
      renderGeometryBlockEditors();
    }
    $("diagramDialog").close();
  } catch (error) { $("diagramStatus").textContent = error.message; }
}
$("diagramForm").addEventListener("submit", (event) => { event.preventDefault(); saveDiagramEditor(); });
$("cancelDiagramBtn").addEventListener("click", () => $("diagramDialog").close());
$("closeDiagramDialogBtn").addEventListener("click", () => $("diagramDialog").close());
$("diagramDialog").addEventListener("close", () => { diagramEditState = null; });

function renderGeometryBlock(geometry, blockIndex) {
  const title = [geometry.caption.trim(), geometry.diagram?.description.trim()].filter(Boolean).join("。") || `図形ブロック${blockIndex + 1}`;
  const payload = encodeURIComponent(JSON.stringify(geometry));
  const diagram = geometry.diagram;
  const descriptionHtml = diagram?.description.trim() ? renderTimelineItemBody(diagram.description) : "";
  const sharedCaption = document.body.classList.contains("report-preview-mode") && diagram?.description.trim() === geometry.caption.trim();
  const description = descriptionHtml && !sharedCaption ? `<div class="diagram-description">${descriptionHtml}</div>` : "";
  const captionHtml = sharedCaption ? descriptionHtml : escapeHtml(geometry.caption);
  const created = diagram?.createdForReport ? '<p class="diagram-created">本レポート作成図</p>' : "";
  const citations = diagram?.citationIds.length ? '<p class="diagram-citations">' +
    diagram.citationIds.map((id) => renderMarkdownInline("[@" + id + "]")).join(" ") + "</p>" : "";
  return `<figure data-report-kind="figure" data-report-key="geometry-${blockIndex}" class="geometry-preview" data-geometry-id="${escapeAttr(geometry.id)}"><svg data-geometry-preview="${escapeAttr(payload)}" viewBox="${geometry.viewBox.x} ${geometry.viewBox.y} ${geometry.viewBox.width} ${geometry.viewBox.height}" role="img" aria-label="${escapeAttr(title)}"></svg>${geometry.caption.trim() ? `<figcaption>${captionHtml}</figcaption>` : ""}${description}${created}${citations}</figure>`;
}

function hydrateGeometryPreviews() {
  const renderer = window.MemoNexusGeometrySvgRenderer;
  if (!renderer) return;
  preview.querySelectorAll("svg[data-geometry-preview]").forEach((svg) => {
    try {
      const geometry = JSON.parse(decodeURIComponent(svg.dataset.geometryPreview));
      renderer.renderGeometrySvg(svg, geometry, {
        vertexLabel: (value, pointId) => value.annotations.find((annotation) => annotation.type === "vertex-label" && annotation.pointId === pointId) || null
      });
    } catch (error) {
      console.warn("Geometry preview render failed", error);
    }
  });
}

function renderTableBlock(tableValue, blockIndex) {
  const table = normalizeTableBlock(tableValue, `table-${blockIndex + 1}`);
  const headerRows = table.hasHeader ? table.rows.slice(0, 1) : [];
  const bodyRows = table.hasHeader ? table.rows.slice(1) : table.rows;
  const renderRows = (rows, cellTag) => rows.map((row) => `<tr>${row
    .map((cell, columnIndex) => {
      const alignment = tableColumnAlignment(table, columnIndex);
      const style = alignment ? ` style="text-align: ${alignment}"` : "";
      return `<${cellTag}${style}>${escapeHtml(cell)}</${cellTag}>`;
    })
    .join("")}</tr>`).join("");
  const caption = table.caption
    ? `<figcaption class="table-block-caption">${escapeHtml(table.caption)}</figcaption>`
    : "";
  const note = table.note && (!document.body.classList.contains("report-preview-mode") || table.note.trim() !== table.caption.trim())
    ? `<p class="table-block-note">${escapeHtml(table.note)}</p>`
    : "";
  const thead = headerRows.length ? `<thead>${renderRows(headerRows, "th")}</thead>` : "";
  const tbody = `<tbody>${renderRows(bodyRows, "td")}</tbody>`;
  const label = table.caption.trim() || `表ブロック${blockIndex + 1}`;
  return `
    <figure data-report-kind="table" data-report-key="table-${blockIndex}" class="table-block" data-table-id="${escapeAttr(table.id)}">
      ${caption}
      <div class="table-block-scroll" tabindex="0" role="region" aria-label="${escapeAttr(label)}">
        <table aria-label="${escapeAttr(label)}">${thead}${tbody}</table>
      </div>
      ${note}
      ${renderContentCitations(table.citationIds)}
    </figure>
  `;
}

function renderContentCitations(ids) {
  const values = window.MemoNexusSourceUtils.normalizeCitationIds(ids);
  return values.length ? '<p class="content-citations">共通Source: ' + values.map((id) =>
    citationRenderContext?.byId.has(id) ? renderMarkdownInline("[@" + id + "]")
      : '<span class="citation-missing">未登録Source: ' + escapeHtml(id) + '</span>').join(" ") + '</p>' : "";
}

function renderFigureMetadata(metadata, omitCaption = false) {
  if (!metadata || !hasFigureMetadata({ ...metadata, ...(omitCaption ? { caption: "" } : {}), citationIds: [] })) return "";
  const main = [omitCaption ? "" : metadata.caption, metadata.dateLabel, figureSourceTypeLabel(metadata.sourceType), metadata.sourceName || metadata.sourceUrl]
    .filter((value) => value && value.trim())
    .map((value) => `<span>${escapeHtml(value)}</span>`).join("");
  const sourceHref = safeFigureSourceUrl(metadata.sourceUrl);
  const rows = [
    ["資料名", metadata.sourceName],
    ["出典URL", metadata.sourceUrl, sourceHref],
    ["資料種別", figureSourceTypeLabel(metadata.sourceType)],
    ["権利・ライセンス", metadata.license],
    ["補足", metadata.note]
  ].filter(([, value]) => value && value.trim()).map(([label, value, href]) =>
    `<div><dt>${label}</dt><dd>${href ? `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(value)}</a>` : escapeHtml(value)}</dd></div>`
  ).join("");
  return `<div class="figure-metadata"><div class="figure-metadata-main">${main}</div><details><summary>資料情報の詳細</summary><dl>${rows}</dl></details></div>`;
}

function renderImageBlock(block, blockIndex, editable = true, reportKey = blockIndex) {
  const count = block.images.length;
  const comparison = block.displayMode === "comparison" && count === 2;
  const alignment = normalizeImageBlockAlignment(block.alignment);
  const reportMode = document.body.classList.contains("report-preview-mode");
  const figure = comparison || Boolean(block.figureId || block.caption?.trim() || block.images.some(image => hasFigureMetadata(image.figureMetadata)));
  const metadataCaptions = [...new Set(block.images.map(image => image.figureMetadata?.caption?.trim()).filter(Boolean))];
  const reportCaption = block.caption?.trim() || (comparison ? "" : metadataCaptions.join(" / "));
  const displayCaption = reportMode && figure ? reportCaption : block.caption;
  const reportAttrs = figure ? ` data-report-kind="figure" data-report-key="image-${escapeAttr(reportKey)}"` : "";
  const images = block.images.map((image) => `
    <div class="image-block-item">
      <button class="image-block-open" type="button" data-image-id="${escapeAttr(image.id)}" aria-label="${escapeAttr(image.alt || "添付画像")}を拡大表示">
        <span class="inline-attachment-image" data-attachment-id="${escapeAttr(image.id)}" data-alt="${escapeAttr(image.alt)}" role="img" aria-label="${escapeAttr(image.alt || "添付画像")}">画像を読み込み中...</span>
      </button>
      ${comparison && image.comparisonLabel?.trim() ? `<div class="image-comparison-label">${escapeHtml(image.comparisonLabel)}</div>` : ""}
      ${renderFigureMetadata(image.figureMetadata, reportMode && figure && ((!comparison && !block.caption?.trim()) || (Boolean(block.caption?.trim()) && image.figureMetadata?.caption?.trim() === block.caption.trim())))}
      ${renderContentCitations(image.figureMetadata?.citationIds)}
    </div>
  `).join("");
  const caption = displayCaption
    ? `<figcaption class="image-block-caption">${block.caption?.trim() ? renderImageCaptionMarkdown(displayCaption) : escapeHtml(displayCaption)}</figcaption>`
    : "";
  return `
    <figure class="image-block image-count-${count} image-size-${imageBlockSize} image-align-${alignment}${comparison ? " image-comparison" : ""}${block.caption ? " has-caption" : ""}" data-image-block-index="${blockIndex}"${reportAttrs} tabindex="0">
      <div class="image-block-media">${images}</div>
      ${caption}
      ${editable ? `<div class="image-block-menu-shell">
        <button class="image-block-menu-toggle" type="button" aria-label="画像ブロック操作メニュー" aria-expanded="false" aria-controls="image-block-menu-${blockIndex}">…</button>
        <div id="image-block-menu-${blockIndex}" class="image-block-actions" aria-label="画像ブロック操作" hidden>
          ${count < 2 ? '<button class="image-block-add" type="button">画像を追加</button>' : ""}
          ${count === 2 ? '<button class="image-block-swap" type="button">左右を入れ替える</button>' : ""}
          <button class="image-block-edit-comparison" type="button">比較表示を設定</button>
          <div class="image-block-alignment" role="group" aria-label="画像ブロックの配置">
            ${["left", "center", "right"].map((alignmentValue) => {
              const label = ({ left: "左", center: "中央", right: "右" })[alignmentValue];
              return `<button class="image-block-alignment-button" type="button" data-image-alignment="${alignmentValue}" title="${label}配置" aria-label="画像ブロックを${label}配置" aria-pressed="${String(alignment === alignmentValue)}">${label}</button>`;
            }).join("")}
          </div>
          <button class="image-block-edit-caption" type="button">${block.caption ? "説明文を編集" : "説明文を追加"}</button>
          ${block.images.map((image, imageIndex) => `<button class="image-block-edit-figure" type="button" data-image-index="${imageIndex}">${count === 1 ? "資料情報" : `画像${imageIndex + 1}の資料情報`}</button>`).join("")}
          ${block.images.map((_, imageIndex) => `<button class="image-block-remove" type="button" data-image-index="${imageIndex}">画像${imageIndex + 1}を外す</button>`).join("")}
        </div>
      </div>` : ""}
    </figure>
  `;
}

function splitFencedBlocks(body) {
  const blocks = [];
  let textLines = [], codeLines = [], language = "", inCode = false;
  const flushText = () => { if (textLines.length) blocks.push({ type: "text", text: textLines.join("\n") }); textLines = []; };
  scanFencedLines(String(body).replace(/\r\n?/g, "\n")).lines.forEach((line) => {
    if (line.opening) {
      flushText(); language = line.opening.info.split(/\s+/)[0] || ""; inCode = true;
    } else if (line.closing) {
      blocks.push({ type: "code", code: codeLines.join("\n"), language }); codeLines = []; language = ""; inCode = false;
    } else if (inCode) codeLines.push(line.text);
    else textLines.push(line.text);
  });
  if (inCode) blocks.push({ type: "code", code: codeLines.join("\n"), language });
  else flushText();
  return blocks;
}

function splitMathAndCalculationBlocks(text) {
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let textLines = [];
  let index = 0;

  const flushText = () => {
    if (!textLines.length) return;
    blocks.push({ type: "text", text: textLines.join("\n") });
    textLines = [];
  };

  while (index < lines.length) {
    const marker = lines[index].trim();
    const type = marker === "$$" ? "math" : (marker === ":::calc" ? "calculation" : "");
    if (!type) {
      textLines.push(lines[index]);
      index += 1;
      continue;
    }

    const closingMarker = type === "math" ? "$$" : ":::";
    let closingIndex = index + 1;
    while (closingIndex < lines.length && lines[closingIndex].trim() !== closingMarker) {
      closingIndex += 1;
    }

    if (closingIndex >= lines.length) {
      textLines.push(lines[index]);
      index += 1;
      continue;
    }

    flushText();
    blocks.push({
      type,
      source: lines.slice(index + 1, closingIndex).join("\n").trim()
    });
    index = closingIndex + 1;
  }

  flushText();
  return blocks;
}

function renderMathBlock(source) {
  return `<div class="math-block" data-math-source="${escapeAttr(source)}" data-math-display="block">${escapeHtml(source)}</div>`;
}

function renderCalculationBlock(source) {
  const expression = String(source || "").trim();
  const nonEmptyLines = expression.split("\n").filter((line) => line.trim());
  const engine = typeof window === "object" ? window.MemoCalculationEngine : null;
  const evaluator = typeof window === "object" && window.math ? window.math.evaluate.bind(window.math) : null;

  try {
    if (nonEmptyLines.length !== 1) {
      throw new Error(nonEmptyLines.length ? "複数行計算には対応していません" : "式を入力してください");
    }
    if (!engine) throw new Error("計算エンジンを利用できません");
    const calculation = engine.evaluateExpression(nonEmptyLines[0].trim(), evaluator);
    return `
      <section class="calculation-block" aria-label="計算結果">
        <span class="calculation-label">計算</span>
        <div class="calculation-expression">${escapeHtml(calculation.displayExpression)}</div>
        <div class="calculation-result"><span aria-hidden="true">=</span> ${escapeHtml(calculation.result)}</div>
      </section>
    `;
  } catch (error) {
    console.error("Calculation block failed", { expression, error });
    return `
      <section class="calculation-block calculation-error" aria-label="計算エラー">
        <span class="calculation-label">計算</span>
        <strong>計算できません</strong>
        <code>${escapeHtml(expression)}</code>
      </section>
    `;
  }
}

function hydrateMathExpressions() {
  preview.querySelectorAll("[data-math-source]").forEach((element) => {
    const source = element.dataset.mathSource || "";
    const displayMode = element.dataset.mathDisplay === "block";
    try {
      if (!window.katex) throw new Error("KaTeXを利用できません");
      window.katex.render(source, element, {
        displayMode,
        throwOnError: true,
        strict: "warn",
        trust: false,
        output: "htmlAndMathml"
      });
    } catch (error) {
      console.error("KaTeX render failed", { source, error });
      element.textContent = "";
      element.classList.add("math-error", displayMode ? "math-error-block" : "math-error-inline");
      const message = document.createElement("strong");
      message.textContent = "数式を表示できません";
      const original = document.createElement("code");
      original.textContent = source;
      element.append(message, original);
    }
  });
}

function renderTextBlock(text) {
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  return renderMarkdownLines(lines);
}

function renderMarkdownLines(lines) {
  const html = [];
  let paragraphLines = [];
  let index = 0;

  const flushParagraph = () => {
    const paragraph = paragraphLines.join("\n").trim();
    if (paragraph) {
      html.push(`<p>${renderMarkdownInline(paragraph)}</p>`);
    }
    paragraphLines = [];
  };

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      flushParagraph();
      index += 1;
      continue;
    }

    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      const level = heading[1].length;
      html.push(`<h${level}>${renderMarkdownInline(heading[2].trim())}</h${level}>`);
      index += 1;
      continue;
    }

    if (/^-\s+/.test(trimmed)) {
      flushParagraph();
      const listLines = [];
      while (index < lines.length && /^-\s+/.test(lines[index].trim())) {
        listLines.push(lines[index].trim());
        index += 1;
      }
      html.push(renderListBlock(listLines));
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      flushParagraph();
      const listLines = [];
      while (index < lines.length && /^\d+\.\s+/.test(lines[index].trim())) {
        listLines.push(lines[index].trim());
        index += 1;
      }
      html.push(renderOrderedListBlock(listLines));
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      flushParagraph();
      const quoteLines = [];
      while (index < lines.length && /^>\s?/.test(lines[index].trim())) {
        quoteLines.push(lines[index].trim());
        index += 1;
      }
      html.push(renderQuoteOrCalloutBlock(quoteLines));
      continue;
    }

    if (/^(---+|\*\*\*+|___+)$/.test(trimmed)) {
      flushParagraph();
      html.push("<hr>");
      index += 1;
      continue;
    }

    paragraphLines.push(line.trimEnd());
    index += 1;
  }

  flushParagraph();
  return html.join("");
}

function renderListBlock(lines) {
  return `<ul>${lines.map((line) => {
    const content = line.replace(/^-\s+/, "");
    const task = content.match(/^\[([ xX])\]\s+(.*)$/);
    if (!task) return `<li>${renderMarkdownInline(content)}</li>`;
    const taskIndex = nextChecklistIndex();
    const checked = task[1].toLowerCase() === "x";
    return `<li class="task-list-item"><input class="task-list-checkbox" type="checkbox" data-task-index="${taskIndex}"${checked ? " checked" : ""} aria-label="${checked ? "完了" : "未完了"}"><span>${renderMarkdownInline(task[2])}</span></li>`;
  }).join("")}</ul>`;
}

function normalizeExplanations(note) {
  if (!Array.isArray(note.explanations)) note.explanations = [];
  return note.explanations;
}

const saveExplanationCollapsedState = createExplanationCollapsedStateSaver({
  getNote: noteForSave,
  putNote: async (note) => {
    markLocalMemoDirty(note);
    return enqueueNoteSave(note.id);
  },
  now: () => Date.now(),
  afterSave: async (noteId) => {
    if (noteId === currentId) renderPreview();
  }
});

function hydrateExplanationCards(note, body) {
  const explanations = normalizeExplanations(note);
  const reportPreview = document.body.classList.contains("report-preview-mode");
  hydrateExplanationCardsIntoDom(preview, body, explanations, {
    onMarkerActivate: (explanation) => document.getElementById(`explanation-card-${explanation.id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
    onPersistCollapsed: reportPreview
      ? null
      : (explanation, collapsed) => saveExplanationCollapsedState(note.id, explanation.id, collapsed),
    onEdit: (explanation) => openExplanationDialog(explanation),
    onDelete: (id) => deleteExplanation(id)
  });
}

function bindChecklistControls(note) {
  const entries = checklistEntries(editor.value);
  preview.querySelectorAll(".task-list-checkbox").forEach((checkbox) => checkbox.addEventListener("change", () => {
    if (editor.readOnly) { renderPreview(); return; }
    const targetIndex = Number(checkbox.dataset.taskIndex);
    const entry = entries[targetIndex];
    if (!entry) return;
    const nextBody = updateChecklistAt(editor.value, entry.markerStart, checkbox.checked);
    if (nextBody !== editor.value && note.id === currentId) {
      captureUndoSnapshot();
      editor.value = nextBody;
      scheduleSave();
    }
  }));
}

let checklistRenderIndex = 0;
function nextChecklistIndex() { const index = checklistRenderIndex; checklistRenderIndex += 1; return index; }

function renderOrderedListBlock(lines) {
  const firstItem = lines[0]?.match(/^(\d+)\.\s+/);
  const start = firstItem ? Number.parseInt(firstItem[1], 10) : 1;
  const startAttribute = start > 1 ? ` start="${start}"` : "";
  return `<ol${startAttribute}>${lines.map((line) => `<li>${renderMarkdownInline(line.replace(/^\d+\.\s+/, ""))}</li>`).join("")}</ol>`;
}

function renderQuoteOrCalloutBlock(lines) {
  const rawLines = lines.map((line) => line.replace(/^>\s?/, ""));
  const callout = rawLines[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING)\]\s*$/i);
  if (callout) {
    const type = callout[1].toUpperCase();
    const icons = { NOTE: "ℹ", TIP: "✦", IMPORTANT: "❗", WARNING: "⚠" };
    const content = rawLines.slice(1).map(renderMarkdownInline).join("<br>");
    return `<aside class="callout callout-${type.toLowerCase()}" role="note"><strong class="callout-title"><span aria-hidden="true">${icons[type]}</span> ${type}</strong><div>${content}</div></aside>`;
  }
  const content = lines
    .map((line) => renderMarkdownInline(line.replace(/^>\s?/, "")))
    .join("<br>");
  return `<blockquote>${content}</blockquote>`;
}

function renderAutomaticTermText(text, automaticTerms) {
  const matches = findAutomaticTermMatches(text, automaticTerms);
  if (!matches.length) return escapeHtml(text);

  let html = "";
  let index = 0;
  matches.forEach((match) => {
    html += escapeHtml(text.slice(index, match.start));
    html += renderWikiButton(match.term, "automatic");
    index = match.end;
  });
  return html + escapeHtml(text.slice(index));
}

function renderMarkdownInline(text, { automaticTerms = previewAutomaticTerms, automaticEnabled = true } = {}) {
  const renderPlainText = (value) => automaticEnabled ? renderAutomaticTermText(value, automaticTerms) : escapeHtml(value);
  let html = "";
  let index = 0;

  while (index < text.length) {
    const token = findNextInlineToken(text, index);
    if (!token) {
      html += renderPlainText(text.slice(index));
      break;
    }

    html += renderPlainText(text.slice(index, token.start));
    if (token.type === "code") {
      html += `<code class="inline-code">${escapeHtml(token.content)}</code>`;
    } else if (token.type === "citation") {
      const context = citationRenderContext;
      const source = context?.byId.get(token.id);
      if (!source) html += escapeHtml(token.raw);
      else {
        if (!context.numbers.has(source.id)) {
          context.ordered.push(source);
          context.numbers.set(source.id, context.ordered.length);
        }
        const number = context.numbers.get(source.id);
        html += `<a class="citation-link" href="#source-${escapeAttr(source.id)}" aria-label="出典 ${number} へ移動">[${number}]</a>`;
      }
    } else if (token.type === "term-link") {
      html += renderWikiButton(token.content);
    } else if (token.type === "memo-link") {
      html += renderMemoLinkButton(token.content);
    } else if (token.type === "memo-link-invalid") {
      html += escapeHtml(token.content);
    } else if (token.type === "bold") {
      html += `<strong>${renderMarkdownInline(token.content, { automaticTerms, automaticEnabled })}</strong>`;
    } else if (token.type === "italic") {
      html += `<em>${renderMarkdownInline(token.content, { automaticTerms, automaticEnabled })}</em>`;
    } else if (token.type === "strike") {
      html += `<del>${renderMarkdownInline(token.content, { automaticTerms, automaticEnabled })}</del>`;
    } else if (token.type === "highlight") {
      html += `<mark class="markdown-highlight">${renderMarkdownInline(token.content, { automaticTerms, automaticEnabled })}</mark>`;
    } else if (token.type === "link") {
      html += `<a class="markdown-link" href="${escapeAttr(token.href)}" target="_blank" rel="noopener noreferrer">${renderMarkdownInline(token.content, { automaticTerms, automaticEnabled: false })}</a>`;
    } else if (token.type === "image") {
      html += `<span class="markdown-image-alt" role="img" aria-label="${escapeAttr(token.alt || "画像")}">${renderMarkdownInline(token.alt || "画像", { automaticTerms, automaticEnabled: false })}</span>`;
    } else if (token.type === "attachment") {
      html += `<span class="inline-attachment-image" data-attachment-id="${escapeAttr(token.id)}" data-alt="${escapeAttr(token.alt)}" role="img" aria-label="${escapeAttr(token.alt || "添付画像")}">画像を読み込み中...</span>`;
    } else if (token.type === "math") {
      html += `<span class="math-inline" data-math-source="${escapeAttr(token.content)}">${escapeHtml(token.content)}</span>`;
    }
    index = token.end;
  }

  return html;
}

function findNextInlineToken(text, fromIndex) {
  const tokens = [];

  const citationPattern = /\[@([A-Za-z0-9_-]{1,128})\]/g;
  citationPattern.lastIndex = fromIndex;
  const citationMatch = citationPattern.exec(text);
  if (citationMatch) tokens.push({ type: "citation", start: citationMatch.index, end: citationPattern.lastIndex, id: citationMatch[1], raw: citationMatch[0] });

  const attachmentReference = findAttachmentReference(text, fromIndex);
  if (attachmentReference) {
    tokens.push({
      type: "attachment",
      start: attachmentReference.start,
      end: attachmentReference.end,
      alt: attachmentReference.alt,
      id: attachmentReference.id
    });
  }

  const codeStart = text.indexOf("`", fromIndex);
  if (codeStart !== -1) {
    const codeEnd = text.indexOf("`", codeStart + 1);
    if (codeEnd !== -1) {
      tokens.push({
        type: "code",
        start: codeStart,
        end: codeEnd + 1,
        content: text.slice(codeStart + 1, codeEnd)
      });
    }
  }

  const mathToken = findInlineMathToken(text, fromIndex);
  if (mathToken) tokens.push(mathToken);

  const wikiToken = findNextKnowledgeLinkToken(text, fromIndex);
  if (wikiToken) tokens.push(wikiToken);

  const linkPattern = /(?<!!)\[([^\]]+)\]\(([^\s)]+)\)/g;
  linkPattern.lastIndex = fromIndex;
  const linkMatch = linkPattern.exec(text);
  if (linkMatch && safeExternalUrl(linkMatch[2])) {
    tokens.push({ type: "link", start: linkMatch.index, end: linkPattern.lastIndex, content: linkMatch[1], href: linkMatch[2] });
  }

  const imagePattern = /!\[([^\]]*)\]\(([^\s)]+)\)/g;
  imagePattern.lastIndex = fromIndex;
  const imageMatch = imagePattern.exec(text);
  if (imageMatch && safeExternalUrl(imageMatch[2])) {
    tokens.push({ type: "image", start: imageMatch.index, end: imagePattern.lastIndex, alt: imageMatch[1] });
  }

  const boldStart = text.indexOf("**", fromIndex);
  if (boldStart !== -1) {
    const boldEnd = text.indexOf("**", boldStart + 2);
    if (boldEnd !== -1) {
      tokens.push({
        type: "bold",
        start: boldStart,
        end: boldEnd + 2,
        content: text.slice(boldStart + 2, boldEnd)
      });
    }
  }

  const strike = findDelimitedInlineToken(text, fromIndex, "~~", "strike");
  const highlight = findHighlightInlineToken(text, fromIndex);
  if (strike) tokens.push(strike);
  if (highlight) tokens.push(highlight);
  const italicStar = findDelimitedInlineToken(text, fromIndex, "*", "italic", { rejectDouble: true });
  const italicUnderscore = findDelimitedInlineToken(text, fromIndex, "_", "italic", { wordBoundary: true });
  if (italicStar) tokens.push(italicStar);
  if (italicUnderscore) tokens.push(italicUnderscore);

  return tokens.sort((a, b) => a.start - b.start || a.end - b.end)[0] || null;
}

function findNextKnowledgeLinkToken(text, fromIndex) {
  const pattern = /\[\[([^\]]+)\]\]/g;
  pattern.lastIndex = fromIndex;
  let match;
  while ((match = pattern.exec(text))) {
    const raw = match[1];
    const reserved = raw.trim();
    const memoMatch = raw.match(/^\* +(.*)$/);
    if (memoMatch && memoMatch[1].trim()) {
      return { type: "memo-link", start: match.index, end: pattern.lastIndex, content: memoMatch[1].trim() };
    }
    if (/^[*＊]/.test(reserved)) {
      return { type: "memo-link-invalid", start: match.index, end: pattern.lastIndex, content: match[0] };
    }
    return { type: "term-link", start: match.index, end: pattern.lastIndex, content: raw };
  }
  return null;
}

function findDelimitedInlineToken(text, fromIndex, delimiter, type, options = {}) {
  for (let start = text.indexOf(delimiter, fromIndex); start !== -1; start = text.indexOf(delimiter, start + delimiter.length)) {
    if (isEscapedMarkdownCharacter(text, start)) continue;
    if (options.rejectDouble && (text[start - 1] === "*" || text[start + 1] === "*")) continue;
    if (options.wordBoundary && /[\p{L}\p{N}]/u.test(text[start - 1] || "")) continue;
    const end = text.indexOf(delimiter, start + delimiter.length);
    if (end === -1 || isEscapedMarkdownCharacter(text, end)) continue;
    if (options.rejectDouble && (text[end - 1] === "*" || text[end + 1] === "*")) continue;
    if (options.wordBoundary && /[\p{L}\p{N}]/u.test(text[end + 1] || "")) continue;
    const content = text.slice(start + delimiter.length, end);
    if (content.trim()) return { type, start, end: end + delimiter.length, content };
  }
  return null;
}

// ==...== は通常テキストだけを対象にし、裸のURLや生HTML内の記号はそのまま表示します。
function findHighlightInlineToken(text, fromIndex) {
  const isInsideBareUrl = (token) => {
    const before = text.slice(0, token.start);
    const after = text.slice(token.end);
    const wordStart = Math.max(before.lastIndexOf(" "), before.lastIndexOf("\n"), before.lastIndexOf("\t")) + 1;
    const wordEndMatch = after.search(/[\s<>]/);
    const word = text.slice(wordStart, wordEndMatch === -1 ? text.length : token.end + wordEndMatch);
    return /^(?:https?:\/\/|www\.)/i.test(word);
  };
  const isInsideHtmlElement = (token) => {
    const elements = /<([A-Za-z][\w-]*)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/g;
    let match;
    while ((match = elements.exec(text))) {
      if (token.start >= match.index && token.end <= elements.lastIndex) return true;
    }
    const lastOpen = text.lastIndexOf("<", token.start);
    return lastOpen > text.lastIndexOf(">", token.start);
  };

  for (let cursor = fromIndex; cursor < text.length;) {
    const token = findDelimitedInlineToken(text, cursor, "==", "highlight");
    if (!token) return null;
    if (!isInsideBareUrl(token) && !isInsideHtmlElement(token)) return token;
    cursor = token.end;
  }
  return null;
}

function isEscapedMarkdownCharacter(text, index) {
  let count = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) count += 1;
  return count % 2 === 1;
}

// 選択範囲をMarkdownの==...==で囲むか、すでに囲まれていれば外します。
function toggleHighlightMarkdown(body, selectionStart, selectionEnd) {
  const text = String(body || "");
  const start = Math.max(0, Math.min(text.length, Number(selectionStart) || 0));
  const end = Math.max(start, Math.min(text.length, Number(selectionEnd) || start));
  if (start === end) return null;

  const selected = text.slice(start, end);
  const selectedHasMarkers = selected.startsWith("==") && selected.endsWith("==") && selected.length > 4;
  const surroundingMarkers = text.slice(start - 2, start) === "==" && text.slice(end, end + 2) === "==";
  if (selectedHasMarkers) {
    const value = selected.slice(2, -2);
    return { value, start, end, selectionStart: 0, selectionEnd: value.length };
  }
  if (surroundingMarkers) {
    return {
      value: selected,
      start: start - 2,
      end: end + 2,
      selectionStart: 0,
      selectionEnd: selected.length
    };
  }

  return {
    value: `==${selected}==`,
    start,
    end,
    selectionStart: 2,
    selectionEnd: selected.length + 2
  };
}

function safeExternalUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch { return false; }
}

function findInlineMathToken(text, fromIndex) {
  const isEscaped = (index) => {
    let slashCount = 0;
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) slashCount += 1;
    return slashCount % 2 === 1;
  };

  for (let start = fromIndex; start < text.length; start += 1) {
    if (text[start] !== "$" || isEscaped(start) || text[start + 1] === "$" || text[start - 1] === "$") continue;
    for (let end = start + 1; end < text.length; end += 1) {
      if (text[end] === "\n") break;
      if (text[end] !== "$" || isEscaped(end) || text[end + 1] === "$") continue;
      const content = text.slice(start + 1, end);
      if (!content.trim()) break;
      return { type: "math", start, end: end + 1, content };
    }
  }
  return null;
}

function renderCodeBlock(code, language) {
  const normalizedLanguage = normalizeHighlightLanguage(language);
  const languageClass = normalizedLanguage ? ` language-${escapeAttr(normalizedLanguage)}` : "";
  const languageLabel = language ? ` data-language="${escapeAttr(language)}"` : "";
  return `<pre class="code-block"${languageLabel}><code class="code-content${languageClass}">${escapeHtml(code)}</code></pre>`;
}

function normalizeHighlightLanguage(language) {
  const normalized = String(language || "").trim().toLowerCase();
  return HIGHLIGHT_LANGUAGE_ALIASES[normalized] || normalized;
}

function highlightCodeBlocks() {
  preview.querySelectorAll("pre.code-block > code.code-content").forEach((codeElement) => {
    highlightCodeBlock(codeElement);
  });
}

function highlightCodeBlock(codeElement) {
  const code = codeElement.textContent;
  if (!code || !window.hljs) return;

  const languageClass = [...codeElement.classList]
    .find((className) => className.startsWith("language-"));
  const language = languageClass ? languageClass.slice("language-".length) : "";

  try {
    if (language) {
      if (!window.hljs.getLanguage(language)) return;
      const result = window.hljs.highlight(code, {
        language,
        ignoreIllegals: true
      });
      applyHighlightResult(codeElement, result.value, language);
      return;
    }

    const result = window.hljs.highlightAuto(code);
    if (!result.language || result.relevance < HIGHLIGHT_AUTO_MIN_RELEVANCE) return;
    applyHighlightResult(codeElement, result.value, result.language);
  } catch (error) {
    console.warn("Code highlight failed; showing plain code", error);
    codeElement.textContent = code;
    codeElement.classList.remove("hljs");
  }
}

function applyHighlightResult(codeElement, highlightedHtml, language) {
  codeElement.innerHTML = highlightedHtml;
  codeElement.classList.add("hljs");
  codeElement.dataset.highlightedLanguage = language;
}

function renderMermaidBlock(code, noteId, renderGeneration, index) {
  const diagramId = mermaidDiagramDomId(noteId, renderGeneration, index);
  return `
    <div class="mermaid-block">
      <div class="mermaid-diagram" id="${diagramId}">${escapeHtml(code)}</div>
      <pre class="mermaid-source" hidden><code>${escapeHtml(code)}</code></pre>
    </div>
  `;
}

function mermaidDiagramDomId(noteId, renderGeneration, index) {
  return `mermaid-diagram-${stableMermaidIdPart(noteId)}-g${renderGeneration}-b${index}`;
}

function stableMermaidIdPart(value) {
  const text = String(value ?? "preview");
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function getMermaidConfig(theme = currentTheme()) {
  const isDarkMode = theme === "dark";
  const fontFamily = '"Yu Gothic UI", "Hiragino Sans", Meiryo, system-ui, sans-serif';
  return {
    startOnLoad: false,
    theme: isDarkMode ? "dark" : "default",
    darkMode: isDarkMode,
    securityLevel: "strict",
    fontFamily,
    markdownAutoWrap: true,
    flowchart: {
      htmlLabels: false,
      wrappingWidth: 200
    },
    themeVariables: {
      fontFamily,
      fontSize: "16px"
    }
  };
}

function configureMermaidForTheme(mermaid, theme, configuredTheme) {
  if (configuredTheme === theme) return configuredTheme;
  mermaid.initialize(getMermaidConfig(theme));
  return theme;
}

function prepareMermaidSource(source) {
  const text = String(source ?? "");
  if (!/^\s*(?:flowchart|graph)\b/i.test(text)) return text;

  const wrapLongLabel = (match, prefix, label, suffix) => (
    label.trim().length >= 20 ? `${prefix}\`${label}\`${suffix}` : match
  );
  const quotedLabel = /([A-Za-z0-9_-]+\s*[\[{]\s*")([^"`<>\r\n]+)("\s*[\]}])/g;
  const plainLabel = /([A-Za-z0-9_-]+\s*[\[{]\s*)(?!["`])([^"`<>\r\n]+?)(\s*[\]}])/g;
  return text
    .replace(quotedLabel, wrapLongLabel)
    .replace(plainLabel, (match, prefix, label, suffix) => (
      label.trim().length >= 20 ? `${prefix}"\`${label.trim()}\`"${suffix}` : match
    ));
}

async function renderMermaidDiagrams(previewRoot, renderGeneration) {
  const renderTask = mermaidRenderQueue.then(async () => {
    if (!isCurrentMermaidPreview(previewRoot, renderGeneration) || !window.mermaid) return;

    const diagrams = Array.from(previewRoot.querySelectorAll(".mermaid-diagram"));
    if (!diagrams.length) return;

    mermaidConfiguredTheme = configureMermaidForTheme(
      window.mermaid,
      currentTheme(),
      mermaidConfiguredTheme
    );

    await renderMermaidGeneration({
      diagrams,
      mermaid: window.mermaid,
      isCurrent: () => isCurrentMermaidPreview(previewRoot, renderGeneration),
      createRenderHost: createMermaidRenderHost,
      nextRenderId: (index) => nextMermaidSvgRenderId(renderGeneration, index),
      prepareSource: prepareMermaidSource,
      namespaceSvgIds: namespaceMermaidSvgIds,
      onError: (block, error) => {
        console.error("Mermaid render failed", error);
        showMermaidError(block);
      }
    });
  });

  try {
    mermaidRenderQueue = renderTask.catch(() => {});
    await renderTask;
  } catch (error) {
    console.error("Mermaid render failed", error);
    if (!isCurrentMermaidPreview(previewRoot, renderGeneration)) return;
    previewRoot.querySelectorAll(".mermaid-diagram").forEach((diagram) => {
      if (!diagram.querySelector("svg")) {
        showMermaidError(diagram.closest(".mermaid-block"));
      }
    });
  }
}

async function renderMermaidGeneration({
  diagrams,
  mermaid,
  isCurrent,
  createRenderHost,
  nextRenderId,
  prepareSource = (source) => source,
  namespaceSvgIds = () => {},
  onError
}) {
  for (const [index, diagram] of diagrams.entries()) {
    if (!isCurrent()) return;

    const block = diagram.closest(".mermaid-block");
    const source = prepareSource(diagram.textContent);
    const renderId = nextRenderId(index);
    const renderHost = createRenderHost(renderId);

    try {
      const { svg, bindFunctions } = await mermaid.render(renderId, source, renderHost);
      if (!isCurrent()) return;

      diagram.innerHTML = svg;
      if (diagram.querySelectorAll("svg").length !== 1) {
        diagram.innerHTML = "";
        throw new Error("Mermaid must render exactly one SVG per block");
      }
      namespaceSvgIds(diagram.querySelector("svg"), renderId);
      if (bindFunctions) bindFunctions(diagram);
    } catch (error) {
      if (isCurrent()) onError(block, error);
    } finally {
      renderHost.remove();
    }
  }
}

function namespaceMermaidSvgIds(svg, namespace) {
  if (!svg) return;

  const idMap = new Map();
  const idCounts = new Map();
  svg.querySelectorAll("[id]").forEach((element) => {
    const oldId = element.id;
    const count = (idCounts.get(oldId) || 0) + 1;
    idCounts.set(oldId, count);
    const newId = `${namespace}-${oldId}${count > 1 ? `-${count}` : ""}`;
    if (!idMap.has(oldId)) idMap.set(oldId, newId);
    element.id = newId;
  });

  const replaceReferences = (value, attributeName) => {
    let nextValue = value;
    idMap.forEach((newId, oldId) => {
      nextValue = nextValue.split(`url(#${oldId})`).join(`url(#${newId})`);
      if (nextValue === `#${oldId}`) nextValue = `#${newId}`;
    });
    if (attributeName === "aria-labelledby" || attributeName === "aria-describedby") {
      nextValue = nextValue.split(/\s+/).map((id) => idMap.get(id) || id).join(" ");
    }
    return nextValue;
  };

  [svg, ...svg.querySelectorAll("*")].forEach((element) => {
    Array.from(element.attributes || []).forEach((attribute) => {
      if (attribute.name === "id") return;
      const nextValue = replaceReferences(attribute.value, attribute.name);
      if (nextValue !== attribute.value) element.setAttribute(attribute.name, nextValue);
    });
  });

  svg.querySelectorAll("style").forEach((style) => {
    style.textContent = replaceReferences(style.textContent, "style");
  });
}

function createMermaidRenderHost(renderId) {
  const renderHost = document.createElement("div");
  renderHost.id = `mermaid-render-host-${renderId}`;
  renderHost.setAttribute("aria-hidden", "true");
  renderHost.style.cssText = "position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;";
  document.body.append(renderHost);
  return renderHost;
}

function nextMermaidSvgRenderId(renderGeneration, index) {
  mermaidSvgRenderSequence += 1;
  return `mermaid-svg-g${renderGeneration}-b${index}-r${mermaidSvgRenderSequence}`;
}

function isCurrentMermaidPreview(previewRoot, renderGeneration) {
  return previewRoot === preview && renderGeneration === mermaidRenderGeneration;
}

function showMermaidError(block) {
  if (!block) return;

  block.classList.add("mermaid-error-block");
  const diagram = block.querySelector(".mermaid-diagram");
  if (diagram) diagram.hidden = true;
  if (!block.querySelector(".mermaid-error")) {
    const message = document.createElement("div");
    message.className = "mermaid-error";
    message.textContent = "Mermaid構文エラー";
    block.prepend(message);
  }

  const source = block.querySelector(".mermaid-source");
  if (source) {
    source.hidden = false;
  }
}

function countPhraseOccurrences(text, phrase, registeredTerms) {
  return findTermCountMatches(text, phrase, registeredTerms).length;
}

function collectLinkStats() {
  const current = currentNote();
  const effectiveNotes = activeNotes().map((note) => {
    if (!current || note.id !== current.id) return note;
    return {
      ...note,
      title: titleInput.value || titleFromBody(editor.value) || "無題メモ",
      body: editor.value
    };
  });

  const titleSet = new Set(effectiveNotes.map((note) => note.title.trim()));
  const candidateTitles = new Set();
  effectiveNotes.forEach((note) => {
    extractExplicitTerms(note.body).forEach((rawTitle) => {
      const title = rawTitle.trim();
      if (title) candidateTitles.add(title);
    });
  });
  // 候補は本文中の語句リンクだけとし、メモリンクは語句統計へ混ぜません。

  const stats = new Map();
  effectiveNotes.forEach((note) => {
    const seenInNote = new Set();
    candidateTitles.forEach((title) => {
      const count = countPhraseOccurrences(note.body, title, candidateTitles);
      if (!count) return;

      const entry = stats.get(title) || { title, count: 0, noteCount: 0, missing: false };
      entry.count += count;
      if (!seenInNote.has(title)) {
        entry.noteCount += 1;
        seenInNote.add(title);
      }
      stats.set(title, entry);
    });
  });

  return [...stats.values()]
    .map((item) => ({
      ...item,
      missing: !titleSet.has(item.title)
    }))
    .sort((a, b) => b.count - a.count || b.noteCount - a.noteCount || a.title.localeCompare(b.title));
}

function renderLinkStats() {
  if (!linkStatsPanel) return;
  if (!linkStatsVisible) {
    linkStatsPanel.innerHTML = "";
    return;
  }

  const stats = collectLinkStats();
  if (!stats.length) {
    linkStatsPanel.innerHTML = `<div class="empty">[[語句]] の統計はまだありません。</div>`;
    return;
  }

  linkStatsPanel.innerHTML = `
    <div class="link-stats-header">
      <strong>語句統計</strong>
      <button id="closeLinkStatsBtn" class="link-stats-close" title="閉じる">×</button>
    </div>
    <div class="link-stats-table">
      <div class="link-stats-row link-stats-heading">
        <span>語句</span>
        <span>使用回数</span>
        <span>使用メモ数</span>
        <span>状態</span>
      </div>
      ${stats
        .map(
          (item) => `
        <div class="link-stats-row">
          <span>${escapeHtml(item.title)}</span>
          <span>${item.count}</span>
          <span>${item.noteCount}</span>
          <span>${item.missing ? "未作成" : "既存"}</span>
        </div>
      `
        )
        .join("")}
    </div>
  `;

  const closeButton = $("closeLinkStatsBtn");
  if (closeButton) {
    closeButton.addEventListener("click", () => {
      linkStatsVisible = false;
      if (linkStatsBtn) linkStatsBtn.classList.remove("active");
      renderLinkStats();
    });
  }
}

function toggleLinkStats() {
  linkStatsVisible = !linkStatsVisible;
  if (linkStatsBtn) linkStatsBtn.classList.toggle("active", linkStatsVisible);
  renderLinkStats();
}
function renderLinkList() {
  const note = currentNote();
  const linkList = $("linkList");
  if (!note) {
    linkList.innerHTML = "";
    return;
  }

  const body = (note.id === currentId ? editor.value : note.body);
  const explicitTerms = [...new Set(extractExplicitTerms(body))];
  const indexed = currentTermRelationIndex().byNoteId.get(note.id);
  const automaticTerms = indexed ? indexed.automaticTerms.filter((term) => !explicitTerms.includes(term)) : [];
  const terms = [
    ...explicitTerms.map((term) => ({ term, source: "explicit", color: termColor(term) })),
    ...automaticTerms.map((term) => ({ term, source: "automatic", color: termColor(term) }))
  ];
  linkList.innerHTML = terms.length
    ? `
      <div class="link-list-header">[[語句一覧]]</div>
      <div class="link-chip-list">
        ${terms.map(({ term, source, color }) => `<button class="link-chip term-link-chip" data-title="${escapeAttr(term)}" data-term-source="${source}" style="--term-color:${color}">${escapeHtml(term)}</button>`).join("")}
      </div>
    `
    : `<div class="empty">[[語句]]を本文に書くと、ここに一覧が表示されます。</div>`;

  linkList.querySelectorAll(".link-chip").forEach((button) => {
    button.addEventListener("click", () => openOrCreateLinkedNote(button.dataset.title));
  });
}

// 本文をHTMLに変換します。語句リンクとメモリンクは別の表示・解決処理へ渡します。
function renderRichText(text) {
  return renderMarkdownInline(String(text || ""), { automaticTerms: [], automaticEnabled: false });
}

// Wikiリンク1個分のHTMLを作ります。未作成リンクは色を変えるためmissingを付けます。
function renderWikiButton(rawTitle, source = "explicit") {
  const title = rawTitle.trim();
  const exists = activeNotes().some((note) => note.title === title);
  const className = `${exists ? "wiki-link" : "wiki-link missing"} term-wiki-link ${source === "automatic" ? "automatic-term-link" : "explicit-term-link"}`;
  return `<button class="${className}" data-title="${escapeAttr(title)}" data-term-source="${source}" style="--term-color:${escapeAttr(termColor(title))}">${escapeHtml(title)}</button>`;
}

function memoLinkResolutionForTitle(rawTitle, sourceNoteId = currentId) {
  const title = String(rawTitle || "").trim();
  const relation = currentMemoLinkRelationIndex().bySourceNoteId.get(sourceNoteId)
    ?.find((item) => item.targetTitle === title);
  if (relation) {
    return {
      status: relation.resolutionStatus,
      title,
      noteId: relation.targetNoteId,
      candidateNoteIds: relation.candidateNoteIds
    };
  }
  return resolveMemoLinkTitle(title, activeNotes());
}

function renderMemoLinkButton(rawTitle) {
  const resolution = memoLinkResolutionForTitle(rawTitle);
  const stateClass = resolution.status === "resolved" ? "" : ` memo-link-${resolution.status}`;
  const stateLabel = resolution.status === "missing"
    ? "リンク先のメモがありません"
    : resolution.status === "ambiguous"
      ? "同名のメモが複数あるため開けません"
      : `メモ「${resolution.title}」を開く`;
  return `<button class="memo-link${stateClass}" data-title="${escapeAttr(resolution.title)}" data-note-id="${escapeAttr(resolution.noteId || "")}" data-memo-link-status="${resolution.status}" title="${escapeAttr(stateLabel)}" aria-label="${escapeAttr(`${resolution.title}: ${stateLabel}`)}"${resolution.status === "resolved" ? "" : ' aria-disabled="true"'}>${escapeHtml(resolution.title)}</button>`;
}

function openResolvedMemoLink(noteId, status, title) {
  const currentResolution = memoLinkResolutionForTitle(title);
  if (status === "resolved"
    && currentResolution.status === "resolved"
    && currentResolution.noteId === noteId
    && activeNotes().some((note) => note.id === noteId)) {
    openNote(noteId);
    return;
  }
  setSaveStatusNotice(currentResolution.status === "ambiguous"
    ? `「${title}」は同名のメモが複数あるため開けません。`
    : currentResolution.status === "missing"
      ? `「${title}」のリンク先メモがありません。`
      : `「${title}」のリンク状態が更新されたため、プレビューを更新してから開いてください。`);
}

// Wikiリンクをクリックしたとき、既存メモがあれば開き、なければ新規作成します。
async function openOrCreateLinkedNote(title) {
  const existing = activeNotes().find((note) => note.title === title);
  if (existing) {
    openNote(existing.id);
    return;
  }

  const note = await createNote(title, "");
  notes = await getAllNotes();
  lastDiscovery = `新発見「${title}」がカード化`;
  renderAll();
  openNote(note.id);
}

function isRelatedDrawerOpen() {
  return document.body.classList.contains("related-open");
}

function setRelatedDrawerOpen(open, options = {}) {
  const wasOpen = isRelatedDrawerOpen();
  document.body.classList.toggle("related-open", open);
  auxiliaryPanel.setAttribute("aria-hidden", String(!open));
  auxiliaryPanel.inert = !open;
  relatedBackdrop.setAttribute("aria-hidden", String(!open));
  relatedToggleBtn.setAttribute("aria-expanded", String(open));
  relatedToggleBtn.setAttribute("aria-label", open ? "関連メモパネルを閉じる" : "関連メモパネルを開く");

  if (open) {
    closeRelatedPanelBtn.focus();
  } else if (wasOpen && options.restoreFocus !== false) {
    relatedToggleBtn.focus();
  }
}

function restoreAiSettings() {
  try {
    const stored = localStorage.getItem(AI_SETTINGS_STORAGE_KEY);
    aiSettings = normalizeAiSettings(stored ? JSON.parse(stored) : null);
  } catch (error) {
    console.warn("AI settings restore failed", error);
    aiSettings = normalizeAiSettings(null);
  }
  aiSettingsDraft = { ...aiSettings };
  aiModels = [];
  aiModelsEndpoint = "";
  aiVerifiedModelId = "";
  aiDraftConnection = AI_CONNECTION_STATES.UNCHECKED;
  aiDraftConnectionMessage = "";
  aiAssistantState.generation = aiSettings.enabled
    ? AI_GENERATION_STATES.DISCONNECTED
    : AI_GENERATION_STATES.DISABLED;
}

function readAiSettingsForm() {
  const provider = aiProviderSelect.value;
  const providerSettings = withAiProviderSettings(aiSettingsDraft, provider, {
    baseUrl: aiBaseUrlInput.value,
    apiKey: aiGeminiApiKeyInput.value,
    selectedModel: aiModelSelect.value
  });
  return normalizeAiSettings({
    ...providerSettings,
    enabled: aiEnabledInput.checked,
    provider,
    timeoutMs: Number(aiTimeoutInput.value) * 1000,
    systemInstruction: aiSystemInstructionInput.value
  });
}

function createAiAdapter(settings) {
  return settings.provider === "gemini"
    ? new GeminiAdapter({ geminiApiKey: settings.geminiApiKey, timeoutMs: settings.timeoutMs })
    : new OllamaAdapter(settings);
}

function aiProviderConnectionKey(settings) {
  return settings.provider === "gemini" ? "gemini" : settings.baseUrl;
}

function saveAiSettings() {
  const verifiedEndpoint = aiModelsEndpoint;
  const draftConnection = aiDraftConnection;
  const verifiedModels = [...aiModels];
  const draftSettings = readAiSettingsForm();
  const savedState = resolveSavedAiState({
    draftSettings,
    modelsEndpoint: verifiedEndpoint,
    draftConnection,
    models: verifiedModels,
    verifiedModelId: aiVerifiedModelId
  });
  aiSettingsDraft = draftSettings;
  aiSettings = { ...draftSettings };
  try {
    localStorage.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(aiSettings));
    aiDraftConnectionMessage = "AI設定を保存しました。";
    aiSettingsConnectionStatus.textContent = aiDraftConnectionMessage;
  } catch (error) {
    console.warn("AI settings save failed", error);
    aiDraftConnectionMessage = "設定を保存できませんでした。このタブでは現在の設定を使用します。";
    aiSettingsConnectionStatus.textContent = aiDraftConnectionMessage;
  }
  if (!aiSettings.enabled) {
    aiAssistantState.requestId += 1;
    stopAiGeneration();
  }
  aiAssistantState.connection = savedState.connection;
  aiAssistantState.generation = savedState.generation;
  if (savedState.preserveModels) {
    aiModels = verifiedModels;
    aiModelsEndpoint = verifiedEndpoint;
    aiDraftConnection = AI_CONNECTION_STATES.CONNECTED;
  } else {
    aiModels = [];
    aiModelsEndpoint = "";
    aiVerifiedModelId = "";
    aiDraftConnection = AI_CONNECTION_STATES.UNCHECKED;
  }
  renderAiSettings();
  renderAiUi();
}

function renderAiSettings() {
  aiEnabledInput.checked = aiSettingsDraft.enabled;
  aiProviderSelect.value = aiSettingsDraft.provider;
  aiBaseUrlInput.value = aiSettingsDraft.baseUrl;
  aiGeminiApiKeyInput.value = aiSettingsDraft.geminiApiKey;
  aiTimeoutInput.value = String(Math.round(aiSettingsDraft.timeoutMs / 1000));
  aiSystemInstructionInput.value = aiSettingsDraft.systemInstruction;
  const gemini = aiSettingsDraft.provider === "gemini";
  aiBaseUrlField.hidden = gemini;
  aiExternalUrlWarning.hidden = gemini || isLoopbackBaseUrl(aiBaseUrlInput.value);
  aiGeminiApiKeyField.hidden = !gemini;
  aiGeminiPrivacyNote.hidden = !gemini;
  aiProviderDescription.textContent = gemini
    ? "Gemini APIはクラウドAIです。質問・指示、選択したメモ本文・文章、AI用参照コンテキスト、会話履歴はGoogle Gemini APIへ送信されます。"
    : "初期状態は無効です。OllamaはAPIキー不要で、入力内容は設定したOllamaサーバーへ送信されます。";
  aiModelHelp.textContent = gemini
    ? "接続確認で、このAPIキーで利用できるテキスト生成モデルを取得します。"
    : "Qwen・Phi・Granite系は確認済み候補として表示します。他のモデルも選択できますが動作未確認です。";
  renderAiModelOptions();
  aiCheckConnectionBtn.disabled = aiDraftConnection === AI_CONNECTION_STATES.CHECKING;
  aiRefreshModelsBtn.disabled = aiDraftConnection === AI_CONNECTION_STATES.CHECKING;
  if (aiDraftConnectionMessage) aiSettingsConnectionStatus.textContent = aiDraftConnectionMessage;
}

function renderAiModelOptions() {
  const selected = aiSettingsDraft.selectedModel;
  const groups = groupModels(aiModels);
  aiModelSelect.innerHTML = "";
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = aiModels.length ? "モデルを選択" : "モデル一覧を更新してください";
  aiModelSelect.appendChild(placeholder);
  const appendGroup = (label, models) => {
    if (!models.length) return;
    const group = document.createElement("optgroup");
    group.label = label;
    models.forEach((model) => {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.displayName;
      group.appendChild(option);
    });
    aiModelSelect.appendChild(group);
  };
  if (aiSettingsDraft.provider === "gemini") {
    const geminiGroups = groupGeminiModels(aiModels);
    appendGroup("利用可能なGeminiモデル", geminiGroups.stable);
    appendGroup("Preview", geminiGroups.preview);
    appendGroup("Experimental", geminiGroups.experimental);
  } else {
    appendGroup("確認済みモデル系統", groups.verified);
    appendGroup("その他（動作未確認）", groups.other);
  }
  if (selected && !aiModels.some((model) => model.id === selected)) {
    const option = document.createElement("option");
    option.value = selected;
    option.textContent = aiSettingsDraft.provider === "gemini" ? `${selected.replace(/^models\//, "")}（生成未検証）` : `${selected}（未確認）`;
    aiModelSelect.appendChild(option);
  }
  aiModelSelect.value = selected;
}

async function checkAiConnection({ useForm = true } = {}) {
  const sessionId = aiSettingsSessionId;
  const requestId = ++aiConnectionRequestId;
  aiConnectionAbortController?.abort();
  const abortController = new AbortController();
  aiConnectionAbortController = abortController;
  const candidate = normalizeAiSettings(useForm ? readAiSettingsForm() : aiSettingsDraft);
  aiSettingsDraft = candidate;
  aiDraftConnection = AI_CONNECTION_STATES.CHECKING;
  aiDraftConnectionMessage = candidate.provider === "gemini" ? "Gemini APIへ接続しています…" : "Ollamaへ接続しています…";
  renderAiSettings();
  try {
    const adapter = createAiAdapter(candidate);
    const result = await adapter.checkConnection({ signal: abortController.signal, model: candidate.selectedModel });
    if (requestId !== aiConnectionRequestId || sessionId !== aiSettingsSessionId) return;
    aiModels = result.models;
    aiModelsEndpoint = aiProviderConnectionKey(candidate);
    aiDraftConnection = result.hasModels ? AI_CONNECTION_STATES.CONNECTED : AI_CONNECTION_STATES.NO_MODELS;
    aiVerifiedModelId = candidate.provider === "gemini" && result.modelVerified ? result.verifiedModelId : "";
    aiDraftConnectionMessage = result.hasModels
      ? candidate.provider === "gemini" && candidate.selectedModel ? `接続しました。${result.models.length}モデルを利用でき、選択モデルの生成を確認しました。` : `接続しました。${result.models.length}モデルを利用できます。`
      : candidate.provider === "gemini" ? "Gemini APIへ接続しましたが、利用できるモデルがありません。" : "Ollamaへ接続しましたが、利用できるモデルがありません。";
    if (candidate.selectedModel && !aiModels.some((model) => model.id === candidate.selectedModel)) {
      aiSettingsDraft = withAiProviderSettings(candidate, candidate.provider, { selectedModel: "" });
    }
    renderAiSettings();
  } catch (error) {
    if (requestId !== aiConnectionRequestId || sessionId !== aiSettingsSessionId) return;
    aiModels = error?.models || aiModels;
    aiModelsEndpoint = aiProviderConnectionKey(candidate);
    aiDraftConnection = AI_CONNECTION_STATES.UNAVAILABLE;
    aiVerifiedModelId = "";
    aiDraftConnectionMessage = friendlyAiError(error);
    renderAiSettings();
  } finally {
    if (requestId === aiConnectionRequestId) {
      aiConnectionAbortController = null;
      if (sessionId === aiSettingsSessionId && aiDraftConnection === AI_CONNECTION_STATES.CHECKING) {
        aiDraftConnection = AI_CONNECTION_STATES.UNAVAILABLE;
        aiDraftConnectionMessage = "接続確認を完了できませんでした。";
        renderAiSettings();
      }
    }
  }
}

function beginAiSettingsSession() {
  aiSettingsSessionId += 1;
  aiConnectionRequestId += 1;
  aiConnectionAbortController?.abort();
  aiConnectionAbortController = null;
  aiSettingsDraft = { ...aiSettings };
  aiModels = [];
  aiModelsEndpoint = "";
  aiDraftConnection = AI_CONNECTION_STATES.UNCHECKED;
  aiDraftConnectionMessage = "";
}

function snapshotCurrentNoteReference() {
  const note = currentNote();
  if (!note || note.deletedAt) return emptyAiReference();
  return createAiReferenceContext({
    mode: AI_REFERENCE_MODES.CURRENT_NOTE,
    noteId: note.id,
    noteTitle: titleInput.value || note.title,
    content: editor.value
  });
}

function aiSelectionSource() {
  const note = currentNote();
  return {
    noteId: note && !note.deletedAt && !noteSaveFoundation.isTerminal(note.id) ? note.id : null,
    noteTitle: titleInput.value,
    body: editor.value
  };
}

function rememberAiTextSelection() {
  if (document.activeElement !== editor) return;
  pendingAiTextSelection = window.MemoNexusAiSelectionSnapshot.captureAiSelection({
    ...aiSelectionSource(),
    start: editor.selectionStart,
    end: editor.selectionEnd
  });
}

function isCurrentAiSelection(snapshot) {
  return window.MemoNexusAiSelectionSnapshot.isAiSelectionCurrent(snapshot, aiSelectionSource());
}

function invalidateAiTextSelectionOnEdit() {
  if (!isCurrentAiSelection(pendingAiTextSelection)) pendingAiTextSelection = null;
  if (!isCurrentAiSelection(aiAssistantState.selectedTextSnapshot)) aiAssistantState.selectedTextSnapshot = null;
  updateAiTargetPreview();
}

function snapshotSelectedTextReference() {
  const snapshot = isCurrentAiSelection(pendingAiTextSelection) ? pendingAiTextSelection : null;
  aiAssistantState.selectedTextSnapshot = snapshot;
  if (!snapshot) return emptyAiReference();
  return createAiReferenceContext({
    mode: AI_REFERENCE_MODES.SELECTED_TEXT,
    noteId: snapshot.noteId,
    noteTitle: snapshot.noteTitle || "無題メモ",
    content: snapshot.selectedText
  });
}

function matchesSelectedAiReference(snapshot, reference) {
  return aiAssistantState.referenceMode === AI_REFERENCE_MODES.SELECTED_TEXT
    && aiAssistantState.selectedTextSnapshot === snapshot
    && isCurrentAiSelection(snapshot)
    && reference.mode === AI_REFERENCE_MODES.SELECTED_TEXT
    && reference.noteId === snapshot.noteId
    && reference.noteTitle === (snapshot.noteTitle || "無題メモ")
    && reference.content === snapshot.selectedText;
}

function snapshotSpecifiedNoteReference(noteId) {
  const note = activeNotes().find((item) => item.id === noteId);
  return note ? createAiReferenceContext({
    mode: AI_REFERENCE_MODES.SPECIFIED_NOTE,
    noteId: note.id,
    noteTitle: note.title,
    content: note.body
  }) : emptyAiReference();
}

function aiReferenceNoteSnapshot(note) {
  const current = note.id === currentId ? { ...note, title: titleInput.value || note.title, body: editor.value } : note;
  const collectionId = normalizedCollectionId(current);
  const collection = collections.find((item) => item.id === collectionId);
  return {
    id: current.id,
    title: current.title,
    collectionId,
    collectionName: collection?.name || "未分類",
    content: current.body || ""
  };
}

function snapshotAllNotesReference() {
  return createAiReferenceContext({
    mode: AI_REFERENCE_MODES.ALL_NOTES,
    notes: selectAllReferenceNotes(notes).map(aiReferenceNoteSnapshot)
  });
}

function snapshotCollectionReference(collectionId) {
  const collection = collections.find((item) => item.id === collectionId);
  if (!collection || collection.id === "trash") return createAiReferenceContext({ mode: AI_REFERENCE_MODES.COLLECTION, notes: [] });
  return createAiReferenceContext({
    mode: AI_REFERENCE_MODES.COLLECTION,
    collectionId: collection.id,
    collectionName: collection.name,
    notes: selectCollectionReferenceNotes(notes, collections, collection.id).map(aiReferenceNoteSnapshot)
  });
}

function setAiReferenceMode(mode) {
  aiAssistantState.referenceMode = mode;
  if (mode !== AI_REFERENCE_MODES.SELECTED_TEXT) aiAssistantState.selectedTextSnapshot = null;
  aiAssistantState.error = "";
  aiAssistantState.specifiedNoteId = mode === AI_REFERENCE_MODES.SPECIFIED_NOTE
    ? aiAssistantState.specifiedNoteId
    : null;
  aiAssistantState.collectionId = mode === AI_REFERENCE_MODES.COLLECTION
    ? aiAssistantState.collectionId
    : null;
  if (mode === AI_REFERENCE_MODES.CURRENT_NOTE) aiAssistantState.reference = snapshotCurrentNoteReference();
  else if (mode === AI_REFERENCE_MODES.SELECTED_TEXT) aiAssistantState.reference = snapshotSelectedTextReference();
  else if (mode === AI_REFERENCE_MODES.SPECIFIED_NOTE) {
    aiAssistantState.reference = snapshotSpecifiedNoteReference(aiAssistantState.specifiedNoteId);
  } else if (mode === AI_REFERENCE_MODES.ALL_NOTES) {
    aiAssistantState.reference = snapshotAllNotesReference();
  } else if (mode === AI_REFERENCE_MODES.COLLECTION) {
    aiAssistantState.reference = snapshotCollectionReference(aiAssistantState.collectionId);
  } else aiAssistantState.reference = emptyAiReference();
  if (aiAssistantState.reference.mode === AI_REFERENCE_MODES.NONE && mode !== AI_REFERENCE_MODES.NONE) {
    aiAssistantState.error = mode === AI_REFERENCE_MODES.SELECTED_TEXT
      ? "本文で文章を選択してから、もう一度選んでください。"
      : mode === AI_REFERENCE_MODES.SPECIFIED_NOTE ? "参照するメモを選択してください。"
        : mode === AI_REFERENCE_MODES.COLLECTION ? "参照するコレクションを選択してください。" : "現在のメモがありません。";
  } else if ((mode === AI_REFERENCE_MODES.ALL_NOTES || mode === AI_REFERENCE_MODES.COLLECTION)
      && aiAssistantState.reference.noteCount === 0) {
    aiAssistantState.error = mode === AI_REFERENCE_MODES.ALL_NOTES
      ? "参照できる有効なメモがありません。"
      : "選択したコレクションに対象メモがありません。";
  }
  renderAiUi();
}

function openAiAssistant(options = {}) {
  const resume = options.resume === true;
  const mode = options.mode || AI_REFERENCE_MODES.NONE;
  if (!resume) {
    aiPurposeSelect.value = options.purpose || "question";
    if (options.prompt !== undefined) aiInstructionInput.value = options.prompt;
    setAiReferenceMode(mode);
  }
  setAiPanelOpen(true, { launchMode: resume ? "resume" : options.mode ? mode : null });
}

function resetAiAssistantConversation() {
  aiAssistantState = {
    ...aiAssistantState,
    generation: aiSettings.enabled ? AI_GENERATION_STATES.DISCONNECTED : AI_GENERATION_STATES.DISABLED,
    answer: "",
    error: "",
    requestId: aiAssistantState.requestId + 1,
    requestNoteId: null,
    requestNoteTitle: "",
    requestPurpose: "question",
    referenceMode: AI_REFERENCE_MODES.NONE,
    reference: emptyAiReference(),
    selectedTextSnapshot: null,
    specifiedNoteId: null,
    collectionId: null,
    history: []
  };
  aiPurposeSelect.value = "question";
  aiInstructionInput.value = "";
}

function setAiPanelOpen(open, { restoreFocus = true, launchMode = null } = {}) {
  const wasOpen = aiAssistantState.panelOpen;
  const returnToMobileWriting = !open && isMobileWritingMode();
  if (open && !wasOpen && launchMode === null) {
    resetAiAssistantConversation();
  }
  if (open) setContextPanelTab("ai", { focus: false });
  else if (returnToMobileWriting) setContextPanelOpen(false, { restoreFocus: false, explicit: false });
  else if (contextPanelTab === "ai") setContextPanelTab("collection", { focus: false });
  else setAiAssistantPanelActive(false);
  if (aiAssistantState.panelOpen) {
    setRelatedDrawerOpen(false, { restoreFocus: false });
    if (mobileCardOpen) setCardPaneOpen(false, { restoreFocus: false });
    closeAiPanelBtn.focus();
  } else {
    updateResponsiveLayoutUi();
    if (wasOpen && restoreFocus) {
      if (returnToMobileWriting) restoreMobileEditorContext();
      else aiRobotBtn.focus();
    }
  }
  renderAiUi();
}

function aiStatusText() {
  const state = aiAssistantState.generation;
  if (state === AI_GENERATION_STATES.STREAMING) return "生成中";
  if (state === AI_GENERATION_STATES.COMPLETED) return "回答完了";
  if (state === AI_GENERATION_STATES.STOPPED) return "停止済み";
  if (state === AI_GENERATION_STATES.ERROR) return "エラー";
  if (state === AI_GENERATION_STATES.DISABLED) return "AI無効";
  if (state === AI_GENERATION_STATES.MODEL_REQUIRED) return "モデル未選択";
  if (state === AI_GENERATION_STATES.DISCONNECTED) return "未接続";
  return "待機中";
}

function connectionStatusText() {
  const state = aiAssistantState.connection;
  if (state === AI_CONNECTION_STATES.CHECKING) return "接続確認中";
  if (state === AI_CONNECTION_STATES.CONNECTED) return "接続済み";
  if (state === AI_CONNECTION_STATES.NO_MODELS) return "モデルなし";
  if (state === AI_CONNECTION_STATES.UNAVAILABLE || state === AI_CONNECTION_STATES.ERROR) return "接続エラー";
  return "未確認";
}

function aiPurposeRequiresReference(purpose) {
  const preset = AI_PROMPTS[purpose] || AI_PROMPTS.question;
  return preset.id !== "question";
}

function renderAiUi() {
  const state = aiAssistantState.generation;
  const streaming = state === AI_GENERATION_STATES.STREAMING;
  const hasAnswer = Boolean(aiAssistantState.answer.trim());
  const reference = createAiReferenceContext(aiAssistantState.reference);
  const purposeNeedsReference = aiPurposeRequiresReference(aiPurposeSelect.value);
  aiRobotBtn.dataset.state = state;
  aiRobotStatus.textContent = aiStatusText();
  aiConnectionBadge.dataset.state = aiAssistantState.connection;
  aiConnectionBadge.textContent = connectionStatusText();
  aiActiveModel.textContent = aiSettings.selectedModel || "モデル未選択";
  aiGenerationStatus.dataset.state = state;
  aiGenerationStatus.textContent = aiAssistantState.error || (purposeNeedsReference && reference.mode === AI_REFERENCE_MODES.NONE
    ? "この用途には参照範囲の選択が必要です。"
    : ({
    [AI_GENERATION_STATES.DISABLED]: "設定でAI機能を有効にしてください。",
    [AI_GENERATION_STATES.DISCONNECTED]: `設定から${aiSettings.provider === "gemini" ? "Gemini API" : "Ollama"}への接続を確認してください。`,
    [AI_GENERATION_STATES.MODEL_REQUIRED]: "設定で使用モデルを選択してください。",
    [AI_GENERATION_STATES.IDLE]: "入力待ちです。AI回答はメモへ自動反映されません。",
    [AI_GENERATION_STATES.STREAMING]: "回答を生成しています…",
    [AI_GENERATION_STATES.STOPPED]: "生成を停止しました。途中までの回答は確認できます。",
    [AI_GENERATION_STATES.COMPLETED]: "回答が完了しました。内容を確認してから利用してください。",
    [AI_GENERATION_STATES.ERROR]: "AI処理でエラーが発生しました。"
  }[state] || "入力待ちです。"));
  aiAnswer.textContent = hasAnswer ? aiAssistantState.answer : "回答はここに表示されます。";
  aiSendBtn.disabled = streaming || !aiSettings.enabled || !aiSettings.selectedModel
    || (aiSettings.provider === "gemini" && (!aiSettings.geminiApiKey || aiVerifiedModelId !== aiSettings.selectedModel));
  aiStopBtn.disabled = !streaming;
  aiCopyBtn.disabled = !hasAnswer;
  aiAppendBtn.disabled = !hasAnswer || !currentNote() || Boolean(currentNote()?.deletedAt);
  aiSaveNewBtn.disabled = !hasAnswer;
  aiTranslationRow.hidden = aiPurposeSelect.value !== "translate";
  renderAiReferenceUi();
  renderAiChatHistory();
  updateAiTargetPreview();
}

function renderAiReferenceUi() {
  const reference = createAiReferenceContext(aiAssistantState.reference);
  aiTargetSelect.value = aiAssistantState.referenceMode;
  aiChatModeTitle.textContent = reference.mode === AI_REFERENCE_MODES.NONE ? "自由チャット" : "メモアシスタント";
  aiReferenceBadge.textContent = reference.mode === AI_REFERENCE_MODES.NONE
    ? "メモは参照していません"
    : aiReferenceLabel(reference);
  aiReferenceBadge.dataset.mode = reference.mode;
  aiClearReferenceBtn.hidden = reference.mode === AI_REFERENCE_MODES.NONE;
  aiSpecifiedNotePicker.hidden = aiTargetSelect.value !== AI_REFERENCE_MODES.SPECIFIED_NOTE;
  aiCollectionPicker.hidden = aiTargetSelect.value !== AI_REFERENCE_MODES.COLLECTION;
  renderAiSpecifiedNoteList();
  renderAiCollectionList();
}

function renderAiCollectionList() {
  if (aiCollectionPicker.hidden) return;
  const query = aiCollectionSearch.value.trim().toLocaleLowerCase();
  const matches = collections
    .filter((collection) => collection.id !== "trash")
    .filter((collection) => !query || collection.name.toLocaleLowerCase().includes(query))
    .sort(compareCollections);
  aiCollectionList.replaceChildren();
  matches.forEach((collection) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ai-specified-note-option";
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(collection.id === aiAssistantState.collectionId));
    const depth = collectionDepth(collection.id);
    button.textContent = `${"　".repeat(Math.max(0, depth - 1))}${collection.name}`;
    button.addEventListener("click", () => {
      aiAssistantState.collectionId = collection.id;
      aiAssistantState.reference = snapshotCollectionReference(collection.id);
      aiAssistantState.error = aiAssistantState.reference.noteCount
        ? "" : "選択したコレクションに対象メモがありません。";
      renderAiUi();
    });
    aiCollectionList.appendChild(button);
  });
  if (!matches.length) {
    const empty = document.createElement("p");
    empty.className = "ai-chat-empty";
    empty.textContent = "一致するコレクションがありません。";
    aiCollectionList.appendChild(empty);
  }
}

function renderAiSpecifiedNoteList() {
  if (aiSpecifiedNotePicker.hidden) return;
  const query = aiSpecifiedNoteSearch.value.trim().toLocaleLowerCase();
  const matches = activeNotes().filter((note) => !query || note.title.toLocaleLowerCase().includes(query)).slice(0, 30);
  aiSpecifiedNoteList.replaceChildren();
  matches.forEach((note) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ai-specified-note-option";
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(note.id === aiAssistantState.specifiedNoteId));
    button.textContent = note.title;
    button.addEventListener("click", () => {
      aiAssistantState.specifiedNoteId = note.id;
      aiAssistantState.reference = snapshotSpecifiedNoteReference(note.id);
      aiAssistantState.error = "";
      renderAiUi();
    });
    aiSpecifiedNoteList.appendChild(button);
  });
  if (!matches.length) {
    const empty = document.createElement("p");
    empty.className = "ai-chat-empty";
    empty.textContent = "一致するメモがありません。";
    aiSpecifiedNoteList.appendChild(empty);
  }
}

function renderAiChatHistory() {
  aiChatHistory.replaceChildren();
  if (!aiAssistantState.history.length) {
    const empty = document.createElement("p");
    empty.className = "ai-chat-empty";
    empty.textContent = "質問を入力して会話を始められます。";
    aiChatHistory.appendChild(empty);
    return;
  }
  aiAssistantState.history.forEach((message) => {
    const article = document.createElement("article");
    article.className = `ai-chat-message ${message.role}`;
    const meta = document.createElement("div");
    meta.className = "ai-chat-message-meta";
    meta.textContent = message.role === "user"
      ? `あなた · ${aiReferenceLabel(message.reference)}`
      : "AI";
    const content = document.createElement("pre");
    content.textContent = message.content || (message.role === "assistant" ? "生成中…" : "");
    article.append(meta, content);
    if (message.role === "assistant" && message.content) {
      const actions = document.createElement("div");
      actions.className = "ai-chat-message-actions";
      const copy = document.createElement("button");
      copy.type = "button";
      copy.textContent = "コピー";
      copy.addEventListener("click", async () => {
        try { await writeTextToClipboard(message.content, { fallbackCopyText }); }
        catch (_error) { aiGenerationStatus.textContent = "コピーできませんでした。"; }
      });
      actions.appendChild(copy);
      article.appendChild(actions);
    }
    aiChatHistory.appendChild(article);
  });
  aiChatHistory.scrollTop = aiChatHistory.scrollHeight;
}

function updateAiTargetPreview() {
  if (pendingAiTextSelection && !isCurrentAiSelection(pendingAiTextSelection)) pendingAiTextSelection = null;
  const reference = createAiReferenceContext(aiAssistantState.reference);
  const selectedMode = aiAssistantState.referenceMode === AI_REFERENCE_MODES.SELECTED_TEXT;
  aiTargetPreview.dataset.mode = selectedMode ? AI_REFERENCE_MODES.SELECTED_TEXT : reference.mode;
  if (selectedMode) {
    const snapshot = aiAssistantState.selectedTextSnapshot;
    const valid = matchesSelectedAiReference(snapshot, reference);
    aiTargetPreview.dataset.state = valid ? "ready" : "stale";
    if (!valid) aiAssistantState.selectedTextSnapshot = null;
    aiTargetPreview.textContent = valid
      ? `AIに送信する選択文章（${snapshot.selectedText.length.toLocaleString("ja-JP")}文字）\n元メモ：${reference.noteTitle}\n\n${snapshot.selectedText}`
      : "本文で文章を選び直し、参照範囲を別の項目に切り替えてから「選択した文章」を選ぶか、機能パレットの「AIへ選択範囲」を押してください。";
    return;
  }
  delete aiTargetPreview.dataset.state;
  const noReferenceText = aiPurposeRequiresReference(aiPurposeSelect.value)
    ? "この用途には参照範囲の選択が必要です。"
    : "送信データにメモのタイトル・本文・選択文章は含まれません。";
  aiTargetPreview.textContent = reference.mode === AI_REFERENCE_MODES.NONE
    ? noReferenceText
    : `${aiReferenceLabel(reference)}を送信時の参照内容として保持しています。${(reference.mode === AI_REFERENCE_MODES.ALL_NOTES || reference.mode === AI_REFERENCE_MODES.COLLECTION) && reference.totalCharacters > AI_REFERENCE_MAX_CHARS ? ` 上限（${AI_REFERENCE_MAX_CHARS.toLocaleString("ja-JP")}文字）を超えているため送信できません。` : ""}`;
}

async function startAiGeneration() {
  if (aiAssistantState.generation === AI_GENERATION_STATES.STREAMING) return;
  if (!aiSettings.enabled) {
    aiAssistantState.generation = AI_GENERATION_STATES.DISABLED;
    renderAiUi();
    return;
  }
  if (!aiSettings.selectedModel) {
    aiAssistantState.generation = AI_GENERATION_STATES.MODEL_REQUIRED;
    renderAiUi();
    return;
  }
  const note = currentNote();
  const reference = createAiReferenceContext(aiAssistantState.reference);
  const selectedMode = aiAssistantState.referenceMode === AI_REFERENCE_MODES.SELECTED_TEXT;
  const selectedSnapshot = aiAssistantState.selectedTextSnapshot;
  const requestBeforeSave = aiAssistantState.requestId;
  const settingsBeforeSave = aiSettings;
  if (selectedMode && !matchesSelectedAiReference(selectedSnapshot, reference)) {
    aiAssistantState.error = "選択文章を取得できませんでした。本文を選び直してください。";
    aiAssistantState.generation = AI_GENERATION_STATES.ERROR;
    renderAiUi();
    return;
  }
  if (aiTargetSelect.value !== AI_REFERENCE_MODES.NONE && reference.mode === AI_REFERENCE_MODES.NONE) {
    aiAssistantState.error = aiTargetSelect.value === AI_REFERENCE_MODES.SELECTED_TEXT
      ? "選択文章を取得できませんでした。本文で文章を選択してください。"
      : "参照対象を選択してください。";
    aiAssistantState.generation = AI_GENERATION_STATES.ERROR;
    renderAiUi();
    return;
  }
  if ((reference.mode === AI_REFERENCE_MODES.CURRENT_NOTE || reference.mode === AI_REFERENCE_MODES.SPECIFIED_NOTE)
      && !activeNotes().some((item) => item.id === reference.noteId)) {
    aiAssistantState.error = "参照対象のメモが削除されたため送信できません。参照範囲を選び直してください。";
    aiAssistantState.generation = AI_GENERATION_STATES.ERROR;
    renderAiUi();
    return;
  }
  if (reference.mode === AI_REFERENCE_MODES.ALL_NOTES || reference.mode === AI_REFERENCE_MODES.COLLECTION) {
    if (!reference.noteCount) {
      aiAssistantState.error = reference.mode === AI_REFERENCE_MODES.ALL_NOTES
        ? "参照できる有効なメモがありません。"
        : "選択したコレクションに対象メモがありません。";
      aiAssistantState.generation = AI_GENERATION_STATES.ERROR;
      renderAiUi();
      return;
    }
    if (!isAiReferenceWithinLimit(reference, AI_REFERENCE_MAX_CHARS)) {
      aiAssistantState.error = `参照本文が上限を超えています（${reference.totalCharacters.toLocaleString("ja-JP")} / ${AI_REFERENCE_MAX_CHARS.toLocaleString("ja-JP")}文字）。送信を停止しました。`;
      aiAssistantState.generation = AI_GENERATION_STATES.ERROR;
      renderAiUi();
      return;
    }
  }
  const question = aiInstructionInput.value.trim();
  let messages;
  try {
    messages = buildAiMessages({
      purpose: aiPurposeSelect.value,
      reference,
      userInstruction: question,
      translationLanguage: aiTranslationSelect.value,
      systemInstruction: aiSettings.systemInstruction,
      history: aiAssistantState.history.filter((message) => message.content).map(({ role, content }) => ({ role, content }))
    });
  } catch (error) {
    aiAssistantState.error = error.message;
    aiAssistantState.generation = AI_GENERATION_STATES.ERROR;
    renderAiUi();
    return;
  }
  if (note) await flushSave();
  if (selectedMode) {
    if (aiAssistantState.requestId !== requestBeforeSave) return;
    if (aiSettings !== settingsBeforeSave
        || !matchesSelectedAiReference(selectedSnapshot, createAiReferenceContext(aiAssistantState.reference))) {
      aiAssistantState.error = "保存中に選択元またはAI設定が変わりました。内容を再確認してください。";
      aiAssistantState.generation = AI_GENERATION_STATES.ERROR;
      renderAiUi();
      return;
    }
  }
  const requestId = aiAssistantState.requestId + 1;
  const referenceSnapshot = aiReferenceSnapshot(reference);
  const userMessage = { role: "user", content: question, reference: referenceSnapshot, sentAt: Date.now() };
  const assistantMessage = { role: "assistant", content: "", reference: referenceSnapshot, sentAt: Date.now() };
  aiAbortController = new AbortController();
  aiAssistantState = {
    ...aiAssistantState,
    generation: AI_GENERATION_STATES.STREAMING,
    answer: "",
    error: "",
    requestId,
    requestNoteId: note?.id || null,
    requestNoteTitle: reference.noteTitle || note?.title || "自由チャット",
    requestPurpose: aiPurposeSelect.value,
    history: [...aiAssistantState.history, userMessage, assistantMessage]
  };
  aiInstructionInput.value = "";
  renderAiUi();
  try {
    const adapter = createAiAdapter(aiSettings);
    for await (const event of adapter.generate({
      model: aiSettings.selectedModel,
      messages,
      preserveSystemWhitespace: selectedMode,
      signal: aiAbortController.signal,
      timeoutMs: aiSettings.timeoutMs
    })) {
      if (requestId !== aiAssistantState.requestId) return;
      if (event.type === "text") {
        aiAssistantState.connection = AI_CONNECTION_STATES.CONNECTED;
        aiAssistantState.answer += event.content;
        aiAssistantState.history.at(-1).content = aiAssistantState.answer;
        renderAiUi();
      }
    }
    if (requestId === aiAssistantState.requestId) {
      aiAssistantState.connection = AI_CONNECTION_STATES.CONNECTED;
      aiAssistantState.generation = AI_GENERATION_STATES.COMPLETED;
      renderAiUi();
    }
  } catch (error) {
    if (requestId !== aiAssistantState.requestId) return;
    aiAssistantState.generation = error?.code === "aborted" ? AI_GENERATION_STATES.STOPPED : AI_GENERATION_STATES.ERROR;
    aiAssistantState.error = error?.code === "aborted" ? "" : friendlyAiError(error);
    if (error?.code === "connection") aiAssistantState.connection = AI_CONNECTION_STATES.UNAVAILABLE;
    renderAiUi();
  } finally {
    if (requestId === aiAssistantState.requestId) aiAbortController = null;
  }
}

function stopAiGeneration() {
  if (aiAbortController) aiAbortController.abort();
}

async function copyAiAnswer() {
  if (!aiAssistantState.answer.trim()) return;
  try {
    await writeTextToClipboard(aiAssistantState.answer, { fallbackCopyText });
    aiGenerationStatus.textContent = "AI回答をコピーしました。";
  } catch (error) {
    aiGenerationStatus.textContent = "コピーできませんでした。回答を選択してコピーしてください。";
  }
}

async function appendAiAnswerToCurrentNote() {
  const answer = aiAssistantState.answer.trim();
  if (!answer) return;
  const note = currentNote();
  if (!note || note.deletedAt) {
    aiAssistantState.error = "現在のメモが存在しないため挿入できません。";
    aiAssistantState.generation = AI_GENERATION_STATES.ERROR;
    renderAiUi();
    return;
  }
  const insertion = prompt(`AI回答を「${titleInput.value || "無題メモ"}」へ挿入します。\n1: カーソル位置\n2: 本文末尾`, "2");
  if (insertion !== "1" && insertion !== "2") return;
  pushUndoSnapshot({ noteId: currentId, title: titleInput.value, body: editor.value, savedAt: Date.now() });
  if (insertion === "1") {
    const position = editor.selectionStart;
    editor.value = `${editor.value.slice(0, position)}${answer}${editor.value.slice(position)}`;
    editor.setSelectionRange(position + answer.length, position + answer.length);
  } else {
    editor.value += aiAppendMarkdown(answer);
  }
  renderTableBlockEditors();
  scheduleSave();
  aiGenerationStatus.textContent = "AI回答を現在のメモへ挿入しました。";
}

async function saveAiAnswerAsNewNote() {
  const answer = aiAssistantState.answer.trim();
  if (!answer) return;
  const title = aiMemoTitle(aiAssistantState.requestPurpose, aiAssistantState.requestNoteTitle || "自由チャット");
  const note = await createNote(title, answer);
  notes = await getAllNotes();
  renderAll();
  openNote(note.id);
  aiGenerationStatus.textContent = "AI回答を新規メモとして保存しました。";
}

function updateRelatedToggle(count) {
  relatedCount.textContent = String(count);
  relatedToggleBtn.title = `関連メモ ${count}件`;
}

// 右ドロワー内の関連メモ一覧を描画します。
function renderRelated() {
  const note = currentNote();
  relatedList.innerHTML = "";
  relatedLimitNotice.hidden = true;
  relatedLimitNotice.textContent = "";

  if (!note) {
    updateRelatedToggle(0);
    relatedList.innerHTML = `<div class="empty related-empty"><strong>メモを選択すると関連メモが表示されます。</strong><span>メモを開くと、メモリンクと共通語句から関係を探します。</span></div>`;
    return;
  }

  const memoIndex = currentMemoLinkRelationIndex();
  const activeById = new Map(activeNotes().map((item) => [item.id, item]));
  const backlinks = (memoIndex.backlinksByTargetId.get(note.id) || [])
    .map((relation) => activeById.get(relation.sourceNoteId))
    .filter(Boolean);
  const backlinkIds = new Set(backlinks.map((item) => item.id));
  const allRelated = findRelated(note, memoIndex).filter(({ note: item }) => !backlinkIds.has(item.id));
  const related = allRelated.slice(0, 8);
  updateRelatedToggle(backlinks.length + allRelated.length);
  if (allRelated.length > related.length) {
    relatedLimitNotice.textContent = `${allRelated.length}件中、${related.length}件表示`;
    relatedLimitNotice.hidden = false;
  }

  const backlinkHeading = document.createElement("h3");
  backlinkHeading.className = "related-section-title";
  backlinkHeading.textContent = "このメモへのリンク";
  relatedList.appendChild(backlinkHeading);
  if (!backlinks.length) {
    const empty = document.createElement("div");
    empty.className = "empty related-section-empty";
    empty.textContent = "このメモへのリンクはありません。";
    relatedList.appendChild(empty);
  } else {
    backlinks.forEach((sourceNote) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "related-item backlink-item";
      button.innerHTML = `<strong>${escapeHtml(sourceNote.title)}</strong><span>参照元メモを開く</span>`;
      button.addEventListener("click", () => openNote(sourceNote.id));
      relatedList.appendChild(button);
    });
  }

  const relatedHeading = document.createElement("h3");
  relatedHeading.className = "related-section-title";
  relatedHeading.textContent = "関連メモ";
  relatedList.appendChild(relatedHeading);
  if (!related.length) {
    const empty = document.createElement("div");
    empty.className = "empty related-empty";
    empty.innerHTML = `<strong>関連メモはありません。</strong><span>[[* メモ名]] で既存メモを参照するか、[[語句]] で語句を登録すると関係が表示されます。</span>`;
    relatedList.appendChild(empty);
    return;
  }

  related.forEach(({ note: item, reason }) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "related-item";
    button.innerHTML = `<strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(reason)}</span>`;
    button.addEventListener("click", () => openNote(item.id));
    relatedList.appendChild(button);
  });
}

// 関連メモをスコア計算します。メモリンクは一意解決済みID、共通語句は既存仕様で比較します。
function findRelated(source, memoIndex = currentMemoLinkRelationIndex()) {
  const sourceLinks = memoIndex.targetNoteIdsBySourceId.get(source.id) || new Set();
  const sourceWords = new Set(tokenize(`${source.title} ${source.body}`));
  const activeById = new Map(activeNotes().map((note) => [note.id, note]));

  return activeNotes()
    .filter((note) => note.id !== source.id)
    .map((note) => {
      const links = memoIndex.targetNoteIdsBySourceId.get(note.id) || new Set();
      let score = 0;
      const reasons = [];

      if (sourceLinks.has(note.id)) {
        score += 6;
        reasons.push("本文リンク");
      }

      if (links.has(source.id)) {
        score += 6;
        reasons.push("逆リンク");
      }

      const sharedLinks = [...links].filter((noteId) => sourceLinks.has(noteId));
      if (sharedLinks.length) {
        score += sharedLinks.length * 3;
        reasons.push(`共通: ${sharedLinks.slice(0, 2).map((noteId) => activeById.get(noteId)?.title).filter(Boolean).join(" / ")}`);
      }

      const sharedWords = tokenize(`${note.title} ${note.body}`).filter((word) => sourceWords.has(word));
      if (sharedWords.length) {
        score += Math.min(sharedWords.length, 4);
        reasons.push(`語句: ${sharedWords.slice(0, 2).join(" / ")}`);
      }

      return { note, score, reason: reasons.join("、") || "近い語句" };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || compareDateTimes(a.note.updatedAt, b.note.updatedAt, "desc"));
}

// 日本語・英数字のまとまりを簡易的な検索語として切り出します。
function tokenize(text) {
  const matches = text.match(/[一-龥ぁ-んァ-ンA-Za-z0-9]{2,}/g) || [];
  const stop = new Set(["これ", "それ", "ため", "こと", "もの", "今日メモ", "新規メモ"]);
  return [...new Set(matches.filter((word) => !stop.has(word)))];
}

// 本文中の正式なメモリンクから対象タイトルだけを取り出します。
function extractLinks(body) {
  return parseMemoLinks(body).map((link) => link.title);
}

// グラフには正式なメモリンクだけを使い、曖昧なリンクは誤接続しません。
function collectLinks(items) {
  const itemById = new Map(items.map((note) => [note.id, note]));
  const memoIndex = currentMemoLinkRelationIndex();
  return items.flatMap((source) => (memoIndex.bySourceNoteId.get(source.id) || []).flatMap((relation) => {
    if (relation.resolutionStatus === "ambiguous") return [];
    const target = relation.resolutionStatus === "resolved" ? itemById.get(relation.targetNoteId) : null;
    if (relation.resolutionStatus === "resolved" && !target) return [];
    return [{
      from: source.title,
      to: target ? target.title : relation.targetTitle,
      fromId: source.id,
      toId: target?.id || null,
      status: relation.resolutionStatus
    }];
  }));
}

// RPG感の「新発見」欄を描画します。
function renderDiscovery() {
  discoveryPanel.innerHTML = lastDiscovery
    ? `<strong>新発見</strong><br>${escapeHtml(lastDiscovery)}`
    : `<strong>新発見</strong><br>[[太平記]] のように語句を登録すると接続が増えます。`;
}

// リンクが増えたときに表示する発見メッセージを作ります。
function buildDiscoveryMessage(note) {
  const terms = extractExplicitTerms(note.body);
  const latest = terms[terms.length - 1];
  return latest ? `「${note.title}」と「${latest}」が初接続` : "";
}

// 全メモをMarkdownファイルに変換し、ZIPとしてダウンロードします。
async function downloadMarkdownZip() {
  try {
    await flushSave();
    const files = await buildPortableBackupZipFiles();
    console.log("ZIP backup", {
      fileCount: files.length,
      fileNames: files.map((file) => file.name)
    });
    const blob = await makeZip(files);
    downloadBlob(blob, `memo-nexus-backup-${todayStamp()}.zip`);
  } catch (error) {
    console.error("ZIP backup failed", error);
    alert(`ZIPバックアップに失敗しました: ${error.message || error}`);
  }
}

async function buildPortableBackupZipFiles() {
  const exportedAt = new Date().toISOString();
  const storedNotes = await getAllNotes();
  const storedCollections = await getAllCollections();
  const storedTags = await getAllTagDefinitions();
  const assetPlans = new Map();
  const notePlans = [];
  for (const note of storedNotes) {
    const attachments = await getAttachmentsForMemo(note.id);
    const assetIds = new Set(attachments.map(item => item.id));
    if ([...extractAttachmentReferenceIds(note.body)].some(id => !assetIds.has(id))) {
      throw new Error("添付本体がないメモがあります。ZIP出力を中止しました");
    }
    const attachmentFiles = attachments.map((attachment) => {
      const fileName = `${attachment.id}.${attachmentExtension(attachment)}`;
      assetPlans.set(attachment.id, { ...attachment, fileName, updatedAt: note.updatedAt || exportedAt });
      return { id: attachment.id, fileName, originalFileName: attachment.fileName,
        mimeType: attachment.mimeType || attachment.blob?.type || "application/octet-stream", kind: attachment.kind,
        originalMimeKnown: (attachment.mimeType || attachment.blob?.type) ? attachment.originalMimeKnown : false };
    });
    notePlans.push({
      fileName: safeStableNoteFileName(note, sanitizeWindowsName),
      markdown: serializeLocalNote(note, note.body, attachmentFiles),
      updatedAt: note.bodyUpdatedAt || note.updatedAt || note.createdAt || exportedAt
    });
  }
  const manifest = buildManifest({ appVersion: APP_VERSION, savedAt: exportedAt, exportedAt, notes: storedNotes, collections: storedCollections, tags: storedTags, assetsCount: assetPlans.size });
  manifest.attachmentIdentity = 1;
  return buildPortableBackupFiles({
    manifest,
    collections: JSON.parse(serializeCollections(storedCollections)),
    tagDefinitions: storedTags,
    notePlans,
    assetPlans: [...assetPlans.values()],
    normalizeTagDefinitions
  });
}

// 追加ライブラリなしでZIPを作る処理です。各Markdownを無圧縮のZIPエントリにします。
async function makeZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = await exportFileBytes(file.content, encoder);
    const crc = crc32(data);
    const utf8Flag = 0x0800;
    const { dosTime, dosDate } = zipDosDateTime(file.updatedAt);
    const local = concatBytes([
      u32(0x04034b50), u16(20), u16(utf8Flag), u16(0), u16(dosTime), u16(dosDate),
      u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), name, data
    ]);
    const central = concatBytes([
      u32(0x02014b50), u16(20), u16(20), u16(utf8Flag), u16(0), u16(dosTime), u16(dosDate),
      u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0),
      u16(0), u16(0), u16(0), u32(0), u32(offset), name
    ]);
    localParts.push(local);
    centralParts.push(central);
    offset += local.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = concatBytes([
    u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
    u32(centralSize), u32(offset), u16(0)
  ]);

  return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
}

async function exportFileBytes(content, encoder = new TextEncoder()) {
  if (content instanceof Uint8Array) return content;
  if (content instanceof ArrayBuffer) return new Uint8Array(content);
  if (content instanceof Blob) return new Uint8Array(await content.arrayBuffer());
  return encoder.encode(String(content == null ? "" : content));
}

// 16bit整数をZIP仕様のリトルエンディアン形式にします。
function u16(value) {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff]);
}

// 32bit整数をZIP仕様のリトルエンディアン形式にします。
function u32(value) {
  return new Uint8Array([
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff
  ]);
}

// Uint8Arrayを複数つなげて、ひとつのバイナリ配列にします。
function concatBytes(parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  parts.forEach((part) => {
    result.set(part, offset);
    offset += part.length;
  });
  return result;
}

// 必要なときだけ開く簡易グラフをcanvasへ描画します。
function drawGraph() {
  const context = graphCanvas.getContext("2d");
  const width = graphCanvas.width;
  const height = graphCanvas.height;
  context.clearRect(0, 0, width, height);

  const visibleNotes = activeNotes();
  const links = collectLinks(visibleNotes);
  const names = [...new Set([...visibleNotes.map((note) => note.title), ...links.map((link) => link.to)])];
  const radius = Math.min(width, height) * 0.38;
  const centerX = width / 2;
  const centerY = height / 2;
  const points = new Map();

  names.forEach((name, index) => {
    const angle = (Math.PI * 2 * index) / Math.max(names.length, 1) - Math.PI / 2;
    points.set(name, {
      x: centerX + Math.cos(angle) * radius,
      y: centerY + Math.sin(angle) * radius
    });
  });

  context.lineWidth = 1.5;
  context.strokeStyle = "#9ab9bd";
  links.forEach((link) => {
    const from = points.get(link.from);
    const to = points.get(link.to);
    if (!from || !to) return;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
  });

  names.forEach((name) => {
    const point = points.get(name);
    const exists = visibleNotes.some((note) => note.title === name);
    context.beginPath();
    context.fillStyle = exists ? "#236c73" : "#a66b1f";
    context.arc(point.x, point.y, exists ? 8 : 6, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#222522";
    context.font = "14px sans-serif";
    context.fillText(name, point.x + 10, point.y + 5);
  });
}

// Markdownやコレクション名をWindowsでも安全な名前へ変換します。
function safeFileName(name) {
  return sanitizeWindowsName(name, "untitled");
}

// 同名タイトルや置換後に同名になるファイルへ連番を付けます。
function uniqueZipFileNames(items) {
  const usedNames = new Set();

  return items.map((item) => {
    const extensionIndex = item.name.lastIndexOf(".");
    const baseName = extensionIndex > 0 ? item.name.slice(0, extensionIndex) : item.name;
    const extension = extensionIndex > 0 ? item.name.slice(extensionIndex) : "";
    let name = item.name;
    let suffix = 2;

    while (usedNames.has(name.toLocaleLowerCase())) {
      name = `${baseName}-${suffix}${extension}`;
      suffix += 1;
    }

    usedNames.add(name.toLocaleLowerCase());
    return { ...item, name };
  });
}

// JavaScriptの日時をZIPヘッダーで使うDOS日時へ変換します。
function zipDosDateTime(value) {
  const date = new Date(value);
  const safe = value == null || Number.isNaN(date.getTime()) ? new Date() : date;
  const year = Math.max(1980, safe.getFullYear());
  const dosTime = (safe.getHours() << 11) | (safe.getMinutes() << 5) | Math.floor(safe.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | ((safe.getMonth() + 1) << 5) | safe.getDate();
  return { dosTime, dosDate };
}

// タイトルの近くに、既存仕様で決めた作成日と本文の最終変更日時を表示します。
function renderNoteMeta() {
  const note = currentNote();
  if (!note) {
    renderTimestamp(noteCreatedAt, null, formatNoteDateTime, "作成");
    renderTimestamp(noteUpdatedAt, null, formatNoteDateTime, "更新");
    return;
  }
  const createdAt = resolveDisplayedCreatedAt(note);
  const updatedAt = note.bodyUpdatedAt || note.updatedAt;
  renderTimestamp(noteCreatedAt, createdAt, formatNoteDateTime, "作成");
  renderTimestamp(noteUpdatedAt, updatedAt, formatNoteDateTime, "更新");
  renderSaveStatus();
}

function formatTextStatsNumber(value) {
  return new Intl.NumberFormat("ja-JP").format(value);
}

function renderTextStats() {
  if (!textStatsBtn || !textStatsBody || !globalThis.TextStatsUtils) return;
  const stats = globalThis.TextStatsUtils.calculateTextStats(editor.value);
  textStatsBtn.textContent = `文字数 ${formatTextStatsNumber(stats.charactersWithoutWhitespace)}字`;
  textStatsBtn.setAttribute("aria-label", `文章統計を開く。空白なし${formatTextStatsNumber(stats.charactersWithoutWhitespace)}文字`);
  textStatsBody.innerHTML = [
    ["文字数", stats.charactersWithoutWhitespace],
    ["文字数（空白込み）", stats.charactersWithWhitespace],
    ["段落数", stats.paragraphs],
    ["空白数", stats.characterTypes.whitespace],
    ["空行数", stats.emptyLines],
    ["推定読了時間", stats.label]
  ].map(([label, value]) => `<div class="text-stats-row"><span>${label}</span><span>${typeof value === "number" ? formatTextStatsNumber(value) : value}</span></div>`).join("") + `
    <div class="text-stats-section"><strong>文字種別</strong>
      ${[["漢字", "kanji"], ["ひらがな", "hiragana"], ["カタカナ", "katakana"], ["アルファベット", "alphabet"], ["アラビア数字", "digits"], ["記号", "symbols"], ["空白", "whitespace"], ["その他", "other"]]
        .map(([label, key]) => `<div class="text-stats-row"><span>${label}</span><span>${formatTextStatsNumber(stats.characterTypes[key])}</span></div>`).join("")}
    </div>`;
}

function setTextStatsOpen(open) {
  if (!textStatsBtn || !textStatsPopover) return;
  textStatsPopover.hidden = !open;
  textStatsBtn.setAttribute("aria-expanded", String(open));
  if (open) renderTextStats();
  if (open) closeTextStatsBtn?.focus();
  else textStatsBtn.focus();
}

function renderTimestamp(element, value, formatter, prefix = "") {
  if (!element) return;
  element.textContent = `${prefix ? `${prefix} ` : ""}${formatter(value)}`;
  const attribute = dateTimeAttribute(value);
  if (attribute) element.dateTime = attribute;
  else element.removeAttribute("datetime");
}

function setSaveStatus(state, savedAt) {
  // 接続を閉じる前に始まった保存の通知で、再読み込みの案内を消さない。
  if (dbConnectionClosedForUpgrade) return;
  saveStatusState = state;
  saveStatusNotice = "";
  if (state === "saved" && validLocalDate(savedAt)) saveStatusTime = savedAt;
  renderSaveStatus();
}

function setSaveStatusNotice(message) {
  saveStatusNotice = String(message || "");
  renderSaveStatus();
}

function browserSaveStatusModel() {
  const labels = { unknown: "保存状態を確認できません", composing: "変換中・未確定", editing: "編集あり", saving: "保存中", error: "保存失敗", saved: "保存済み", conflict: "競合・原稿保全済み", "preservation-error": "競合・保全失敗" };
  const baseState = Object.hasOwn(labels, saveStatusState) ? saveStatusState : "error";
  const state = isNoteEditorComposing(currentId) && ["unknown", "editing", "saving", "saved"].includes(baseState) ? "composing" : baseState;
  return { state, label: labels[state], savedAt: saveStatusTime, notice: saveStatusNotice };
}

function localSaveStatusModel() {
  return {
    state: localSaveState.status,
    label: localSaveLabel(localSaveState.status),
    savedAt: localSaveState.lastSuccessAt,
    notice: localSaveState.errorMessage,
    directoryName: localSaveState.directoryName,
    requiresUserAction: localSaveState.requiresUserAction
  };
}

function statusPopoverMarkup(title, model, description, action = "") {
  const savedAt = model.savedAt ? `最終保存日時: ${formatDateTimeWithSeconds(model.savedAt)}` : "最終保存日時: —";
  return `<div class="status-popover-row"><span>現在の状態</span><strong>${escapeHtml(model.label)}</strong></div><p>${escapeHtml(description)}</p><p>${escapeHtml(savedAt)}</p>${model.notice ? `<p class="status-popover-notice">${escapeHtml(model.notice)}</p>` : ""}${action}`;
}

function renderSaveStatusPopovers(browser, local) {
  if (browserSavePopoverBody) {
    const description = browser.state === "conflict" ? "保存内容の競合を検出し、原稿を保全しました。競合内容を確認してください。"
      : browser.state === "preservation-error" ? "保存内容の競合を検出しましたが、原稿の保全に失敗しました。内容を確認してください。"
      : browser.state === "composing" ? "変換中の入力はまだ確定していません。"
      : browser.state === "unknown" ? "このブラウザの保存状態はまだ確認できていません。"
      : browser.state === "error" ? "ブラウザ内への保存に失敗しました。内容を確認して、もう一度編集または保存操作をしてください。"
      : browser.state === "saving" ? "ブラウザ内へ保存しています。完了までこの画面を閉じないでください。"
        : browser.state === "editing" ? "変更があります。まもなくブラウザ内へ保存します。" : "このブラウザのIndexedDBへ保存済みです。";
    browserSavePopoverBody.innerHTML = statusPopoverMarkup("ブラウザ保存", browser, description);
  }
  if (localSavePopoverBody) {
    const description = local.state === "unconfigured" ? "ローカルフォルダ保存はまだ設定されていません。"
      : local.state === "unsupported" ? local.notice
        : local.state === "saved" ? `「${local.directoryName}」へ保存済みです。`
          : local.notice || `「${local.directoryName || "選択フォルダ"}」への保存状態を確認してください。`;
    localSavePopoverBody.innerHTML = statusPopoverMarkup("ローカル保存", local, description, '<button type="button" data-open-local-settings>ローカル保存設定を開く</button>');
  }
  if (combinedSavePopoverBody) combinedSavePopoverBody.innerHTML = `${statusPopoverMarkup("ローカル保存", local, `ローカル: ${local.label}`)}<hr>${statusPopoverMarkup("ブラウザ保存", browser, `ブラウザ: ${browser.label}`)}`;
}

let editorRescueReceipt = null;
let editorRescueBusy = false;
let editorRescueFileCheck = 0;

function setEditorRescueStatus(state, message) {
  const status = $("editorRescueStatus");
  status.dataset.state = state;
  status.textContent = message;
}

async function editorRescueSha256(blob) {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function downloadEditorRescue(textOnly) {
  const note = currentNote();
  if (!note || editorRescueBusy) return;
  const zipButton = $("editorRescueZipBtn"), textButton = $("editorRescueTextBtn"), verifyButton = $("editorRescueVerifyBtn");
  editorRescueBusy = true;
  editorRescueReceipt = null;
  editorRescueFileCheck += 1;
  zipButton.disabled = textButton.disabled = verifyButton.disabled = true;
  setEditorRescueStatus("processing", "救済ファイルを作成しています。");
  try {
    const capturedAt = Date.now();
    const title = titleInput.value;
    const source = { id: note.id, editorRevision: note.revision, revisionBasis: "editor-in-memory", durableRevision: null, collectionId: note.collectionId ?? null, tags: [...(note.tags ?? [])] };
    const text = new Blob([editor.value], { type: "text/plain;charset=utf-8" });
    const assets = currentAttachments.filter(row => row.memoId === note.id).map(row => ({ id: row.id, fileName: row.fileName, blob: row.blob }));
    const stem = `memo-nexus-editor-rescue-${crypto.randomUUID()}`;
    let blob = text;
    let coverage = "本文のみ";
    if (!textOnly) {
      const present = assets.filter(row => row.blob instanceof Blob);
      if (present.length >= 60000 || present.reduce((sum, row) => sum + row.blob.size, text.size) > 256 * 1024 * 1024) throw new Error("Rescue ZIP size limit");
      const files = [{ name: "body.txt", content: text, updatedAt: capturedAt }];
      const attachments = [];
      for (const [index, row] of present.entries()) {
        const path = `assets/${index + 1}`;
        files.push({ name: path, content: row.blob, updatedAt: capturedAt });
        attachments.push({ id: row.id, fileName: row.fileName, source: "displayed", path, type: row.blob.type, bytes: row.blob.size, sha256: await editorRescueSha256(row.blob) });
      }
      const manifest = { format: "memo-nexus-editor-rescue", version: 1, capturedAt: new Date(capturedAt).toISOString(), title,
        note: source,
        body: { path: "body.txt", bytes: text.size, sha256: await editorRescueSha256(text) },
        attachmentCoverage: "displayed-only", missingDisplayed: assets.length - present.length, attachments };
      files.push({ name: "rescue.json", content: JSON.stringify(manifest, null, 2), updatedAt: capturedAt });
      blob = await makeZip(files);
      coverage = `本文と取得できた表示中の添付（取得できなかった表示中の添付 ${manifest.missingDisplayed} 件）。処理中・追加失敗の添付は含まれない場合があります`;
    }
    const name = stem + (textOnly ? ".txt" : ".zip");
    const receipt = { size: blob.size, sha256: await editorRescueSha256(blob), name, coverage };
    downloadBlob(blob, name);
    editorRescueReceipt = receipt;
    setEditorRescueStatus("requested", `ダウンロードを要求しました。保存完了は未確認です。範囲: ${coverage}。保存先のファイルを選んで照合できます。`);
  } catch (error) {
    console.error("Editor rescue export failed", error);
    setEditorRescueStatus("error", "救済ファイルを出力できませんでした。このタブを開いたまま本文を確保してください。");
  } finally {
    editorRescueBusy = false;
    zipButton.disabled = textButton.disabled = false;
    verifyButton.disabled = !editorRescueReceipt;
  }
}

async function verifyEditorRescueFile(event) {
  const input = event.currentTarget;
  const file = input.files[0];
  input.value = "";
  const receipt = editorRescueReceipt;
  if (!file || !receipt || editorRescueBusy) return;
  const check = ++editorRescueFileCheck;
  setEditorRescueStatus("processing", "選択した救済ファイルを読み取っています。");
  try {
    const matches = file.size === receipt.size && await editorRescueSha256(file) === receipt.sha256;
    if (check !== editorRescueFileCheck || receipt !== editorRescueReceipt) return;
    setEditorRescueStatus(matches ? "verified" : "mismatch", matches
      ? `直前に出力を要求したファイルとサイズ・SHA-256が一致しました。範囲: ${receipt.coverage}。復元未確認・最新性不明。`
      : "直前に出力を要求したファイルと一致しません。");
  } catch {
    if (check === editorRescueFileCheck && receipt === editorRescueReceipt) setEditorRescueStatus("unknown", "選択したファイルを読み取れませんでした。照合は未確認です。");
  }
}

$("editorRescueZipBtn")?.addEventListener("click", () => void downloadEditorRescue(false));
$("editorRescueTextBtn")?.addEventListener("click", () => void downloadEditorRescue(true));
$("editorRescueVerifyBtn")?.addEventListener("click", () => {
  editorRescueFileCheck += 1;
  setEditorRescueStatus("unknown", "ファイルの選択待ちです。照合は未確認です。");
  $("editorRescueVerifyInput").click();
});
$("editorRescueVerifyInput")?.addEventListener("change", event => void verifyEditorRescueFile(event));
$("editorRescueVerifyInput")?.addEventListener("cancel", () => setEditorRescueStatus("unknown", "ファイルの選択を取り消しました。照合は未確認です。"));

function setSaveStatusPopoverOpen(target, open) {
  const entries = [
    ["browser", browserSaveStatusBtn, browserSavePopover], ["local", localSaveStatusBtn, localSavePopover], ["combined", combinedSaveStatusBtn, combinedSavePopover]
  ];
  entries.forEach(([name, button, popover]) => {
    const visible = open && name === target;
    if (popover) popover.hidden = !visible;
    button?.setAttribute("aria-expanded", String(visible));
    if (visible) {
      activeSaveStatusPopoverButton = button;
      popover?.querySelector("button")?.focus();
    }
  });
  if (!open && activeSaveStatusPopoverButton) {
    const previousButton = activeSaveStatusPopoverButton;
    activeSaveStatusPopoverButton = null;
    previousButton.focus();
  }
}

function renderSaveStatus() {
  const browser = browserSaveStatusModel();
  const local = localSaveStatusModel();
  if (saveStatus) saveStatus.textContent = `ローカル ${local.label}。ブラウザ ${browser.label}${browser.notice ? `。${browser.notice}` : ""}${local.notice ? `。${local.notice}` : ""}`;
  if (browserSaveStatusBtn) {
    browserSaveStatusBtn.dataset.state = browser.state;
    browserSaveStatusBtn.textContent = `◉ ブラウザ ${browser.label}`;
  }
  if (localSaveStatusBtn) {
    localSaveStatusBtn.dataset.state = local.state;
    localSaveStatusBtn.textContent = `▣ ローカル ${local.label}`;
  }
  renderTimestamp(localSaveSuccessTime, local.savedAt, formatSaveSuccessTime);
  renderTimestamp(browserSaveSuccessTime, browser.savedAt, formatSaveSuccessTime);
  if (combinedSaveStatusBtn) {
    const localNeedsAttention = ["error", "conflict", "permission-required", "permission-checking", "permission-timeout", "save-unknown", "pending", "saving"].includes(local.state);
    const combinedState = localNeedsAttention ? local.state : browser.state;
    const combinedLabel = localNeedsAttention ? local.label : browser.label;
    combinedSaveStatusBtn.dataset.state = combinedState;
    combinedSaveStatusBtn.textContent = ["saved", "unconfigured"].includes(combinedState) ? "保存状態" : `保存状態 ${combinedLabel}`;
  }
  renderSaveStatusPopovers(browser, local);
}

function formatSavedTime(value) {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  return `${padDatePart(date.getHours())}:${padDatePart(date.getMinutes())}:${padDatePart(date.getSeconds())}`;
}

function padDatePart(value) {
  return String(value).padStart(2, "0");
}

// バックアップZIP名に使う日付文字列を作ります。
function todayStamp(value = Date.now(), options = {}) {
  return localDateKey(value, options).replaceAll("-", "");
}

function todayStampDashed(value = Date.now(), options = {}) {
  return localDateKey(value, options);
}

async function openSettingsDialog() {
  restoreTheme();
  prepareLogoAnimationSettings();
  prepareFontSettingsDialog();
  beginAiSettingsSession();
  renderAiSettings();
  renderAiUi();
  renderWebClipperSettings();
  renderLocalFolderSettings();
  renderLocalScanResults();
  await renderStorageStatus();
  settingsDialog.showModal();
}

function restoreGlobalFontSettings() {
  try {
    const stored = localStorage.getItem(FONT_SETTINGS_STORAGE_KEY);
    globalFontSettings = normalizeFontSettings(stored ? JSON.parse(stored) : null);
  } catch (error) {
    console.warn("Font settings restore failed", error);
    globalFontSettings = normalizeFontSettings(null);
  }
}

function consumeReturnedFontSelection() {
  const hasFontReturn = new URLSearchParams(location.search).has("fontSource");
  if (!hasFontReturn) return;

  try {
    pendingFontSelection = readFontSelection(location.search);
    if (!pendingFontSelection) {
      fontSelectionMessage = "フォント選択の送信元を確認できませんでした。";
    }
  } catch (error) {
    pendingFontSelection = null;
    fontSelectionMessage = error.message || "フォント選択を読み込めませんでした。";
  } finally {
    history.replaceState(history.state, "", withoutFontSelectionParams(location.href));
  }
}

function validatePendingFontSelectionMemo() {
  if (!pendingFontSelection || pendingFontSelection.scope !== "note") return;
  const matchingNote = notes.find((note) => note.id === pendingFontSelection.memoId && !note.deletedAt);
  if (matchingNote) return;
  pendingFontSelection = null;
  fontSelectionMessage = "対象メモを確認できないため、受け取ったフォントは適用していません。";
}

function populateFontSettingOptions() {
  const fontSelects = [
    globalTitleFontSelect,
    globalBodyFontSelect,
    globalHeadingFontSelect,
    globalCodeFontSelect,
    noteTitleFontSelect,
    noteBodyFontSelect,
    noteHeadingFontSelect,
    noteCodeFontSelect
  ];
  fontSelects.forEach((select) => {
    populateFontSelectOptions(select);
  });

  [
    [globalTitleFontSizeSelect, TITLE_FONT_SIZES],
    [noteTitleFontSizeSelect, TITLE_FONT_SIZES],
    [globalBodyFontSizeSelect, BODY_FONT_SIZES],
    [noteBodyFontSizeSelect, BODY_FONT_SIZES],
    [globalCodeFontSizeSelect, CODE_FONT_SIZES],
    [noteCodeFontSizeSelect, CODE_FONT_SIZES]
  ].forEach(([select, sizes]) => {
    if (!select || select.options.length) return;
    sizes.forEach((size) => select.add(new Option(String(size), String(size))));
  });
}

function syncFontSelectDisplay(select) {
  const font = fontOption(select?.value);
  if (select) select.style.fontFamily = font?.cssFamily || "";
}

function setFontSettingFields(prefix, settings) {
  const normalized = normalizeFontSettings(settings);
  const fields = prefix === "note"
    ? {
        titleFont: noteTitleFontSelect,
        titleSize: noteTitleFontSizeSelect,
        bodyFont: noteBodyFontSelect,
        bodySize: noteBodyFontSizeSelect,
        headingFont: noteHeadingFontSelect,
        codeFont: noteCodeFontSelect,
        codeSize: noteCodeFontSizeSelect
      }
    : {
        titleFont: globalTitleFontSelect,
        titleSize: globalTitleFontSizeSelect,
        bodyFont: globalBodyFontSelect,
        bodySize: globalBodyFontSizeSelect,
        headingFont: globalHeadingFontSelect,
        codeFont: globalCodeFontSelect,
        codeSize: globalCodeFontSizeSelect
      };
  fields.titleFont.value = normalized.titleFontId;
  fields.titleSize.value = String(normalized.titleFontSize);
  fields.bodyFont.value = normalized.bodyFontId;
  fields.bodySize.value = String(normalized.bodyFontSize);
  fields.headingFont.value = normalized.headingFontId;
  fields.codeFont.value = normalized.codeFontId;
  fields.codeSize.value = String(normalized.codeFontSize);
  [fields.titleFont, fields.bodyFont, fields.headingFont, fields.codeFont].forEach(syncFontSelectDisplay);
}

function readFontSettingFields(prefix) {
  const noteFields = prefix === "note";
  return normalizeFontSettings({
    titleFontId: (noteFields ? noteTitleFontSelect : globalTitleFontSelect).value,
    titleFontSize: (noteFields ? noteTitleFontSizeSelect : globalTitleFontSizeSelect).value,
    bodyFontId: (noteFields ? noteBodyFontSelect : globalBodyFontSelect).value,
    bodyFontSize: (noteFields ? noteBodyFontSizeSelect : globalBodyFontSizeSelect).value,
    headingFontId: (noteFields ? noteHeadingFontSelect : globalHeadingFontSelect).value,
    codeFontId: (noteFields ? noteCodeFontSelect : globalCodeFontSelect).value,
    codeFontSize: (noteFields ? noteCodeFontSizeSelect : globalCodeFontSizeSelect).value
  });
}

function prepareFontSettingsDialog() {
  populateFontSettingOptions();
  const noteSettings = normalizeNoteFontSettings(currentNote()?.fontSettings);
  fontSettingsDraft = {
    global: normalizeFontSettings(globalFontSettings),
    note: normalizeFontSettings(noteSettings || globalFontSettings),
    noteEnabled: Boolean(noteSettings)
  };
  setFontSettingFields("global", fontSettingsDraft.global);
  setFontSettingFields("note", fontSettingsDraft.note);
  noteFontOverrideEnabled.checked = fontSettingsDraft.noteEnabled;
  noteFontSettingsGroup.disabled = !fontSettingsDraft.noteEnabled;
  renderPendingFontSelection();
  renderFontRecommendations();
  renderWebFontLoadStatus();
  fontSettingsStatus.textContent = fontSelectionMessage;
  updateFontSettingsPreview();
}

function currentFontDraft() {
  if (!fontSettingsDraft) prepareFontSettingsDialog();
  fontSettingsDraft.global = readFontSettingFields("global");
  fontSettingsDraft.note = readFontSettingFields("note");
  fontSettingsDraft.noteEnabled = noteFontOverrideEnabled.checked;
  return fontSettingsDraft;
}

function setFontVariables(element, settings) {
  if (!element) return;
  const normalized = normalizeFontSettings(settings);
  element.style.setProperty("--memo-title-font-family", fontOption(normalized.titleFontId).cssFamily);
  element.style.setProperty("--memo-title-font-size", `${normalized.titleFontSize}px`);
  element.style.setProperty("--memo-body-font-family", fontOption(normalized.bodyFontId).cssFamily);
  element.style.setProperty("--memo-body-font-size", `${normalized.bodyFontSize}px`);
  element.style.setProperty("--memo-heading-font-family", fontOption(normalized.headingFontId).cssFamily);
  element.style.setProperty("--memo-code-font-family", fontOption(normalized.codeFontId).cssFamily);
  element.style.setProperty("--memo-code-font-size", `${normalized.codeFontSize}px`);
}

function requestWebFontsForSettings(settings) {
  fontWeightRequestsInSettings(settings).forEach(({ fontId, weights }) => {
    if (fontOption(fontId)?.sourceType === "web") void webFontLoader.requestFont(fontId, weights);
  });
}

function renderWebFontLoadStatus() {
  if (!fontWebLoadStatus) return;
  fontWebLoadStatus.replaceChildren();
  webFontLoader.getStates().forEach(({ fontId, status, loadedWeights, loadingWeights, failedWeights }) => {
    const font = fontOption(fontId);
    if (!font || status === "idle") return;
    const row = document.createElement("div");
    row.className = "font-web-load-status-row";
    const message = document.createElement("span");
    if (failedWeights.length) {
      message.textContent = `${font.label}（${failedWeights.join("・")}）の読み込みに失敗しました。代替フォントで表示しています。`;
      const retryButton = document.createElement("button");
      retryButton.type = "button";
      retryButton.textContent = "再試行";
      retryButton.disabled = loadingWeights.length > 0;
      retryButton.addEventListener("click", () => retryFailedWebFont(fontId));
      row.append(message, retryButton);
    } else if (status === "loading") {
      message.textContent = `${font.label}（${loadingWeights.join("・")}）を読み込み中です。`;
      row.appendChild(message);
    } else {
      message.textContent = `${font.label}（${loadedWeights.join("・")}）を読み込みました。`;
      row.appendChild(message);
    }
    fontWebLoadStatus.appendChild(row);
  });
}

function retryFailedWebFont(fontId) {
  const failedWeights = new Set(webFontLoader.getState(fontId).failedWeights);
  const draft = currentFontDraft();
  const settings = [draft.global, ...(draft.noteEnabled ? [draft.note] : [])];
  const neededWeights = new Set();
  settings.forEach((fontSettings) => {
    fontWeightRequestsInSettings(fontSettings).forEach((request) => {
      if (request.fontId === fontId) request.weights.forEach((weight) => neededWeights.add(weight));
    });
  });
  const retryWeights = [...neededWeights].filter((weight) => failedWeights.has(weight));
  if (retryWeights.length) void webFontLoader.requestFont(fontId, retryWeights);
}

function applyEffectiveFontSettings() {
  const settings = effectiveFontSettings(globalFontSettings, currentNote()?.fontSettings);
  setFontVariables(editorCard, settings);
  setFontVariables(previewCard, settings);
  requestWebFontsForSettings(settings);
}

function updateFontSettingsPreview() {
  const draft = currentFontDraft();
  const settings = draft.noteEnabled ? draft.note : draft.global;
  setFontVariables(fontSettingsPreview, settings);
  requestWebFontsForSettings(settings);
}

function selectedRecommendationAnswers() {
  const checkedValue = (name) => fontRecommendationForm?.querySelector(`input[name="${name}"]:checked`)?.value || "";
  return {
    language: checkedValue("recommendationLanguage"),
    mood: checkedValue("recommendationMood"),
    purpose: checkedValue("recommendationPurpose")
  };
}

function recommendationTargetLabel(target) {
  return { body: "本文", heading: "見出し", code: "コード" }[target] || "本文";
}

function renderFontRecommendationDestination() {
  if (!fontRecommendationDestination) return;
  const target = recommendationTarget(selectedRecommendationAnswers().purpose) || "body";
  const scope = noteFontOverrideEnabled?.checked ? "このメモの個別設定" : "全体設定";
  fontRecommendationDestination.textContent = `候補の選択先: ${scope}の${recommendationTargetLabel(target)}（保存はまだ行いません）`;
}

function handleFontRecommendationAnswerChange() {
  renderFontRecommendations();
}

function applyRecommendedFont(fontId, purpose) {
  const target = recommendationTarget(purpose);
  const scope = noteFontOverrideEnabled.checked ? "note" : "global";
  const selectMap = {
    global: { body: globalBodyFontSelect, heading: globalHeadingFontSelect, code: globalCodeFontSelect },
    note: { body: noteBodyFontSelect, heading: noteHeadingFontSelect, code: noteCodeFontSelect }
  };
  const select = selectMap[scope]?.[target];
  const font = fontOption(fontId);
  if (!select || !font) return;
  select.value = font.id;
  fontSelectionMessage = `${scope === "note" ? "このメモ" : "全体設定"}の${recommendationTargetLabel(target)}へ${font.label}をプレビュー反映しました。保存すると確定します。`;
  fontSettingsStatus.textContent = fontSelectionMessage;
  updateFontSettingsPreview();
}

function renderFontRecommendations(event) {
  event?.preventDefault();
  if (!fontRecommendationResults) return;
  const answers = selectedRecommendationAnswers();
  const results = recommendFonts(FONT_OPTIONS, answers);
  fontRecommendationResults.replaceChildren();
  results.forEach(({ font, rank, reasons }) => {
    const item = document.createElement("li");
    item.className = "font-recommendation-result";
    const heading = document.createElement("div");
    heading.className = "font-recommendation-result-heading";
    const name = document.createElement("strong");
    name.textContent = `${rank}位 ${font.label}`;
    const source = document.createElement("span");
    source.className = "font-source-label";
    source.textContent = font.sourceType === "web" ? "Webフォント" : "システムフォント";
    heading.append(name, source);
    const reasonList = document.createElement("ul");
    reasonList.className = "font-recommendation-reasons";
    reasons.forEach((reason) => {
      const reasonItem = document.createElement("li");
      reasonItem.textContent = reason;
      reasonList.appendChild(reasonItem);
    });
    const selectButton = document.createElement("button");
    selectButton.type = "button";
    selectButton.className = "select-recommended-font";
    selectButton.textContent = `${recommendationTargetLabel(recommendationTarget(answers.purpose))}の候補にする`;
    selectButton.addEventListener("click", () => applyRecommendedFont(font.id, answers.purpose));
    item.append(heading, reasonList, selectButton);
    fontRecommendationResults.appendChild(item);
  });
  renderFontRecommendationDestination();
}

function renderPendingFontSelection() {
  if (!pendingFontSelection) {
    receivedFontSelection.hidden = true;
    receivedFontSelectionDetails.textContent = "";
    return;
  }
  const targetLabels = { body: "本文", heading: "見出し", code: "コード" };
  const scopeLabel = pendingFontSelection.scope === "note" ? "このメモ" : "全体設定";
  receivedFontSelectionDetails.textContent = `${scopeLabel}の${targetLabels[pendingFontSelection.target]}: ${pendingFontSelection.label}`;
  receivedFontSelection.hidden = false;
}

function applyPendingFontSelectionToDraft() {
  if (!pendingFontSelection) return;
  const selectedFontId = pendingFontSelection.fontId;
  const selectMap = {
    global: {
      body: globalBodyFontSelect,
      heading: globalHeadingFontSelect,
      code: globalCodeFontSelect
    },
    note: {
      body: noteBodyFontSelect,
      heading: noteHeadingFontSelect,
      code: noteCodeFontSelect
    }
  };
  if (pendingFontSelection.scope === "note") {
    noteFontOverrideEnabled.checked = true;
    noteFontSettingsGroup.disabled = false;
  }
  selectMap[pendingFontSelection.scope][pendingFontSelection.target].value = pendingFontSelection.fontId;
  if (fontOption(selectedFontId)?.sourceType === "web") {
    const weight = pendingFontSelection.target === "heading" ? 700 : 400;
    void webFontLoader.requestFont(selectedFontId, [weight]);
  }
  pendingFontSelection = null;
  fontSelectionMessage = "選択をプレビューへ反映しました。保存すると確定します。";
  fontSettingsStatus.textContent = fontSelectionMessage;
  renderPendingFontSelection();
  updateFontSettingsPreview();
}

function discardPendingFontSelection() {
  pendingFontSelection = null;
  fontSelectionMessage = "受け取ったフォント選択をキャンセルしました。";
  fontSettingsStatus.textContent = fontSelectionMessage;
  renderPendingFontSelection();
}

function openFontComparison(event) {
  const button = event.currentTarget;
  const target = button.dataset.fontTarget;
  const scope = button.dataset.fontScope;
  const draft = currentFontDraft();
  const settings = scope === "note" ? draft.note : draft.global;
  const currentFontId = target === "heading"
    ? settings.headingFontId
    : target === "code"
      ? settings.codeFontId
      : settings.bodyFontId;
  const returnPath = withoutFontSelectionParams(location.href);
  const url = buildFontComparisonUrl({
    target,
    scope,
    currentFontId,
    returnUrl: new URL(returnPath, location.origin).toString(),
    sample: comparisonSample(fontComparisonSample.value, editor.value, target),
    memoId: scope === "note" ? currentId : ""
  });
  const opened = window.open(url, "_blank", "noopener,noreferrer");
  if (opened) opened.opener = null;
  else fontSettingsStatus.textContent = "新しいタブを開けませんでした。ブラウザのポップアップ設定を確認してください。";
}

async function saveFontSettings() {
  const draft = currentFontDraft();
  globalFontSettings = normalizeFontSettings(draft.global);
  localStorage.setItem(FONT_SETTINGS_STORAGE_KEY, JSON.stringify(globalFontSettings));

  const note = currentNote();
  if (note) {
    const previousNoteSettings = normalizeNoteFontSettings(note.fontSettings);
    const nextNoteSettings = draft.noteEnabled
      ? { enabled: true, ...normalizeFontSettings(draft.note) }
      : null;
    if (!noteFontSettingsEqual(previousNoteSettings, nextNoteSettings)) {
      if (nextNoteSettings) note.fontSettings = nextNoteSettings;
      else delete note.fontSettings;
      markLocalMemoDirty(note);
      await enqueueNoteSave(note.id);
    }
  }
  applyEffectiveFontSettings();
  renderPreview();
  fontSelectionMessage = "フォント設定を保存しました。";
  fontSettingsStatus.textContent = fontSelectionMessage;
}

async function resetFontSettings() {
  if (!confirm("全体と各メモのフォント設定を初期設定へ戻しますか？")) return;
  localStorage.removeItem(FONT_SETTINGS_STORAGE_KEY);
  globalFontSettings = normalizeFontSettings(null);
  const targetIds = notes
    .filter((note) => Object.prototype.hasOwnProperty.call(note, "fontSettings"))
    .map((note) => note.id);
  await mutateNotesAtomically(targetIds, (note) => {
    delete note.fontSettings;
  });
  prepareFontSettingsDialog();
  applyEffectiveFontSettings();
  renderPreview();
  fontSelectionMessage = "フォント設定を初期設定へ戻しました。";
  fontSettingsStatus.textContent = fontSelectionMessage;
}

async function renderStorageStatus() {
  if (!storageStatusDetails || !storageEstimateMessage) return;

  const rows = [
    ["保存方式", "IndexedDB"],
    ["DB名", DB_NAME],
    ["ストア名", `${STORE_NAME} / ${COLLECTION_STORE_NAME} / ${ATTACHMENT_STORE_NAME}`],
    ["メモ件数", `${activeNotes().length}件`],
    ["使用容量", "取得未対応"],
    ["上限目安", "取得未対応"],
    ["使用率", "取得未対応"],
    ["アプリバージョン", `v${APP_VERSION} "${APP_LABEL}" (${APP_BUILD})`],
    ["現在のURL", location.href]
  ];

  storageEstimateMessage.textContent = "";

  if (navigator.storage && typeof navigator.storage.estimate === "function") {
    try {
      const estimate = await navigator.storage.estimate();
      const usage = estimate.usage || 0;
      const quota = estimate.quota || 0;
      rows[4][1] = `${formatMegabytes(usage)} MB`;
      rows[5][1] = quota ? `${formatMegabytes(quota)} MB` : "不明";
      rows[6][1] = quota ? `${((usage / quota) * 100).toFixed(2)}%` : "不明";
    } catch (error) {
      console.warn("Storage estimate failed", error);
      storageEstimateMessage.textContent = "保存容量を取得できませんでした";
    }
  } else {
    storageEstimateMessage.textContent = "このブラウザでは保存容量の取得に対応していません";
  }

  storageStatusDetails.innerHTML = rows.map(([label, value]) => `
    <dt>${escapeHtml(label)}</dt>
    <dd>${escapeHtml(value)}</dd>
  `).join("");
}

function formatMegabytes(bytes) {
  return (bytes / 1024 / 1024).toFixed(2);
}

function toggleCollectionExplorer(force) {
  const open = typeof force === "boolean" ? force : contextPanelTab !== "collection" || !contextPanelOpen;
  if (open) {
    closeLayoutOverlays({ restoreFocus: false });
    setContextPanelTab("collection", { focus: false });
    collectionTree.focus();
  } else {
    setContextPanelOpen(false, { restoreFocus: false });
    closeCollectionMenus();
  }
}

function renderCollectionExplorer() {
  if (!collectionTree) return;
  const countMap = buildCollectionCountMap();
  const roots = collections.filter((collection) => collection.parentId === null && !collection.isSystem).sort(compareCollections);
  collectionTree.innerHTML = "";
  roots.forEach((collection) => collectionTree.appendChild(renderCollectionNode(collection, 1, countMap)));

  const unclassified = collections.find((collection) => collection.id === UNCLASSIFIED_COLLECTION_ID);
  if (unclassified) collectionTree.appendChild(renderCollectionNode(unclassified, 1, countMap));
  collectionTree.appendChild(renderTrashNode());
  renderSelectionBar();

  if (editingCollectionId) {
    requestAnimationFrame(() => {
      const input = collectionTree.querySelector(`[data-edit-collection-id="${CSS.escape(editingCollectionId)}"]`);
      if (input) {
        input.focus();
        input.select();
      }
    });
  }
}

function buildCollectionCountMap() {
  const counts = new Map(collections.map((collection) => [collection.id, 0]));
  activeNotes().forEach((note) => {
    let id = collectionExists(note.collectionId) ? note.collectionId : UNCLASSIFIED_COLLECTION_ID;
    const seen = new Set();
    while (id && !seen.has(id)) {
      seen.add(id);
      counts.set(id, (counts.get(id) || 0) + 1);
      id = collections.find((collection) => collection.id === id)?.parentId || null;
    }
  });
  return counts;
}

function renderCollectionNode(collection, depth, countMap) {
  const node = document.createElement("div");
  node.className = "collection-node";
  node.dataset.collectionId = collection.id;
  const children = childCollections(collection.id);
  const directNotes = sortCollectionMemos(
    activeNotes().filter((note) => normalizedCollectionId(note) === collection.id)
  );
  const expanded = expandedCollectionIds.has(collection.id);
  const row = document.createElement("div");
  row.className = "collection-row";
  row.draggable = !collection.isSystem;
  row.tabIndex = 0;
  row.setAttribute("role", "treeitem");
  row.setAttribute("aria-level", String(depth));
  row.setAttribute("aria-expanded", String(expanded));
  row.setAttribute("aria-selected", String(selectedCollectionId === collection.id));
  row.style.paddingLeft = `${Math.max(4, (depth - 1) * 18 + 4)}px`;
  row.innerHTML = `
    <span class="collection-toggle" aria-hidden="true">${expanded ? "▼" : "▶"}</span>
    <span class="collection-icon" aria-hidden="true">▱</span>
    <span class="collection-label">${editingCollectionId === collection.id
      ? `<input class="collection-inline-name" data-edit-collection-id="${escapeAttr(collection.id)}" value="${escapeAttr(collection.name)}" aria-label="コレクション名">`
      : escapeHtml(collection.name)}</span>
    <span class="collection-count">(${countMap.get(collection.id) || 0})</span>
    ${collection.isSystem ? "" : `<button class="collection-more" type="button" aria-label="${escapeAttr(collection.name)}の操作">…</button>`}
  `;

  const toggle = row.querySelector(".collection-toggle");
  toggle.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleCollectionExpanded(collection.id);
  });
  row.addEventListener("click", (event) => {
    if (event.target.closest("button,input")) return;
    selectedCollectionId = collection.id;
    selectedMemoIds.clear();
    renderList();
    renderCollectionExplorer();
  });
  row.addEventListener("dblclick", () => toggleCollectionExpanded(collection.id));
  row.addEventListener("keydown", (event) => handleCollectionRowKeydown(event, collection.id));
  const more = row.querySelector(".collection-more");
  if (more) more.addEventListener("click", (event) => showCollectionMenu(event, collection.id));
  if (!collection.isSystem) row.addEventListener("contextmenu", (event) => showCollectionMenu(event, collection.id));
  wireCollectionDrag(row, collection);
  node.appendChild(row);

  const input = row.querySelector(".collection-inline-name");
  if (input) wireInlineCollectionName(input, collection);

  if (expanded) {
    directNotes.forEach((note) => node.appendChild(renderCollectionMemo(note, depth + 1)));
    children.forEach((child) => node.appendChild(renderCollectionNode(child, depth + 1, countMap)));
  }
  return node;
}

function sortCollectionMemos(memos) {
  return [...memos].sort(compareCollectionMemos);
}

function compareCollectionMemos(a, b) {
  const aCreatedAt = collectionMemoCreatedAt(a);
  const bCreatedAt = collectionMemoCreatedAt(b);

  if (aCreatedAt === null && bCreatedAt !== null) return 1;
  if (aCreatedAt !== null && bCreatedAt === null) return -1;

  if (aCreatedAt !== null && bCreatedAt !== null && aCreatedAt !== bCreatedAt) {
    return collectionSortOrder === "oldest"
      ? aCreatedAt - bCreatedAt
      : bCreatedAt - aCreatedAt;
  }

  return String(a.id).localeCompare(String(b.id));
}

function collectionMemoCreatedAt(note) {
  return timestampValue(resolveDisplayedCreatedAt(note));
}

function renderTrashNode() {
  const node = document.createElement("div");
  node.className = "collection-node collection-trash-separator";
  const deleted = notes.filter((note) => note.deletedAt);
  const expanded = expandedCollectionIds.has("trash");
  const row = document.createElement("div");
  row.className = "collection-row";
  row.tabIndex = 0;
  row.setAttribute("role", "treeitem");
  row.setAttribute("aria-level", "1");
  row.setAttribute("aria-expanded", String(expanded));
  row.setAttribute("aria-selected", String(selectedCollectionId === "trash"));
  row.innerHTML = `<span class="collection-toggle">${expanded ? "▼" : "▶"}</span><span class="collection-icon">♲</span><span class="collection-label">ゴミ箱</span><span class="collection-count">(${deleted.length})</span>`;
  row.addEventListener("click", () => {
    selectedCollectionId = "trash";
    selectedMemoIds.clear();
    renderList();
    toggleCollectionExpanded("trash", true);
  });
  row.addEventListener("keydown", (event) => handleCollectionRowKeydown(event, "trash"));
  node.appendChild(row);
  if (expanded) deleted.forEach((note) => node.appendChild(renderCollectionMemo(note, 2, true)));
  return node;
}

function renderCollectionMemo(note, depth, isDeleted = false) {
  const row = document.createElement("div");
  row.className = "collection-memo-row";
  row.dataset.memoId = note.id;
  row.draggable = !isDeleted;
  row.tabIndex = 0;
  row.setAttribute("role", "treeitem");
  row.setAttribute("aria-level", String(depth));
  row.setAttribute("aria-selected", String(selectedMemoIds.has(note.id)));
  const created = formatExplorerDate(resolveDisplayedCreatedAt(note));
  row.innerHTML = `<span class="collection-memo-main"><span class="collection-memo-title">${escapeHtml(note.title)}</span><span class="collection-memo-date">${created ? `作成 ${created}` : "作成日不明"}</span></span><button class="collection-memo-more" type="button" aria-label="${escapeAttr(note.title)}の操作">…</button>`;
  row.addEventListener("click", (event) => handleMemoSelection(event, note.id, isDeleted));
  row.addEventListener("keydown", (event) => {
    if (event.key === "Enter") openNote(note.id);
    if (event.key === " ") {
      event.preventDefault();
      handleMemoSelection(event, note.id, isDeleted);
    }
  });
  row.querySelector(".collection-memo-more").addEventListener("click", (event) => {
    event.stopPropagation();
    showMemoMenu(event, note, isDeleted);
  });
  if (!isDeleted) wireMemoDrag(row, note.id);
  return row;
}

function updateCollectionMemoTitle(noteId) {
  const note = noteForSave(noteId);
  if (!collectionTree || !note) return;
  collectionTree.querySelectorAll(`.collection-memo-row[data-memo-id="${CSS.escape(noteId)}"]`).forEach((row) => {
    const title = row.querySelector(".collection-memo-title");
    const more = row.querySelector(".collection-memo-more");
    if (title) title.textContent = note.title;
    if (more) more.setAttribute("aria-label", `${note.title}の操作`);
  });
}

function formatExplorerDate(value) {
  return formatLocalDate(value);
}

function normalizedCollectionId(note) {
  return collectionExists(note.collectionId) ? note.collectionId : UNCLASSIFIED_COLLECTION_ID;
}

function childCollections(parentId) {
  return collections.filter((collection) => collection.parentId === parentId && !collection.isSystem).sort(compareCollections);
}

function toggleCollectionExpanded(id, forceOpen = false) {
  if (forceOpen || !expandedCollectionIds.has(id)) expandedCollectionIds.add(id);
  else expandedCollectionIds.delete(id);
  renderCollectionExplorer();
}

function handleCollectionRowKeydown(event, id) {
  if (event.key === "ArrowRight") {
    event.preventDefault();
    expandedCollectionIds.add(id);
    renderCollectionExplorer();
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    expandedCollectionIds.delete(id);
    renderCollectionExplorer();
  } else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    selectedCollectionId = id;
    renderList();
    renderCollectionExplorer();
  } else if ((event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) && id !== "trash" && id !== UNCLASSIFIED_COLLECTION_ID) {
    event.preventDefault();
    showCollectionMenu(event, id);
  }
}

function handleMemoSelection(event, id, isDeleted) {
  const visibleIds = getVisibleMemoIds(isDeleted);
  if (event.shiftKey && selectionAnchorId && visibleIds.includes(selectionAnchorId)) {
    const start = visibleIds.indexOf(selectionAnchorId);
    const end = visibleIds.indexOf(id);
    const range = visibleIds.slice(Math.min(start, end), Math.max(start, end) + 1);
    if (!event.ctrlKey && !event.metaKey) selectedMemoIds.clear();
    range.forEach((memoId) => selectedMemoIds.add(memoId));
  } else if (event.ctrlKey || event.metaKey) {
    if (selectedMemoIds.has(id)) selectedMemoIds.delete(id);
    else selectedMemoIds.add(id);
    selectionAnchorId = id;
  } else {
    selectedMemoIds.clear();
    selectedMemoIds.add(id);
    selectionAnchorId = id;
    openNote(id);
  }
  renderCollectionExplorer();
}

function getVisibleMemoIds(deletedOnly = false) {
  return [...collectionTree.querySelectorAll(".collection-memo-row")]
    .map((row) => row.dataset.memoId)
    .filter((id) => Boolean(notes.find((note) => note.id === id)?.deletedAt) === deletedOnly);
}

function renderSelectionBar() {
  const selected = [...selectedMemoIds].filter((id) => notes.some((note) => note.id === id));
  selectedMemoIds = new Set(selected);
  if (!selected.length) {
    collectionSelectionBar.hidden = true;
    collectionSelectionBar.innerHTML = "";
    return;
  }
  const hasDeleted = selected.some((id) => notes.find((note) => note.id === id)?.deletedAt);
  collectionSelectionBar.hidden = false;
  collectionSelectionBar.innerHTML = `<strong>${selected.length}件選択中</strong>${hasDeleted ? "" : '<button type="button" data-action="move">移動</button><button type="button" data-action="delete">削除</button>'}<button type="button" data-action="clear">選択解除</button>`;
  collectionSelectionBar.querySelector('[data-action="move"]')?.addEventListener("click", () => openMemoMoveDialog(selected));
  collectionSelectionBar.querySelector('[data-action="delete"]')?.addEventListener("click", () => moveMemosToTrash(selected));
  collectionSelectionBar.querySelector('[data-action="clear"]').addEventListener("click", () => {
    selectedMemoIds.clear();
    renderCollectionExplorer();
  });
}

async function createCollection(parentId = defaultNewCollectionParent()) {
  if (parentId && (!collectionExists(parentId) || parentId === UNCLASSIFIED_COLLECTION_ID || collectionDepth(parentId) >= MAX_COLLECTION_DEPTH)) {
    showCollectionToast(parentId && collectionDepth(parentId) >= MAX_COLLECTION_DEPTH ? "コレクションは5階層まで作成できます" : "この場所には作成できません");
    return;
  }
  const siblings = collections.filter((collection) => collection.parentId === parentId);
  const now = new Date().toISOString();
  const collection = {
    id: crypto.randomUUID(),
    name: uniqueCollectionName("新しいコレクション", parentId),
    parentId,
    sortOrder: Math.max(0, ...siblings.map((item) => Number(item.sortOrder || 0))) + 10,
    isSystem: false,
    createdAt: now,
    updatedAt: now
  };
  await putCollection(collection);
  collections = await getAllCollections();
  if (parentId) expandedCollectionIds.add(parentId);
  editingCollectionId = collection.id;
  selectedCollectionId = collection.id;
  renderCollectionExplorer();
}

function defaultNewCollectionParent() {
  return selectedCollectionId && collectionExists(selectedCollectionId) && selectedCollectionId !== UNCLASSIFIED_COLLECTION_ID
    ? selectedCollectionId
    : null;
}

function uniqueCollectionName(base, parentId, exceptId = null) {
  const names = new Set(collections.filter((collection) => collection.parentId === parentId && collection.id !== exceptId).map((collection) => collection.name.toLocaleLowerCase()));
  if (!names.has(base.toLocaleLowerCase())) return base;
  let index = 2;
  while (names.has(`${base} ${index}`.toLocaleLowerCase())) index += 1;
  return `${base} ${index}`;
}

function wireInlineCollectionName(input, collection) {
  let committed = false;
  const commit = async () => {
    if (committed) return;
    committed = true;
    const name = input.value.trim();
    if (!name) {
      showCollectionToast("コレクション名を入力してください");
      editingCollectionId = collection.id;
      renderCollectionExplorer();
      return;
    }
    const duplicate = collections.some((item) => item.id !== collection.id && item.parentId === collection.parentId && item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (duplicate) {
      showCollectionToast("同じ場所に同名のコレクションがあります");
      editingCollectionId = collection.id;
      renderCollectionExplorer();
      return;
    }
    collection.name = name;
    collection.updatedAt = new Date().toISOString();
    await putCollection(collection);
    collections = await getAllCollections();
    editingCollectionId = null;
    renderCollectionExplorer();
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") commit().catch(showCollectionError);
    if (event.key === "Escape") {
      committed = true;
      editingCollectionId = null;
      renderCollectionExplorer();
    }
  });
  input.addEventListener("blur", () => commit().catch(showCollectionError));
}

function showCollectionMenu(event, collectionId) {
  event.preventDefault();
  event.stopPropagation();
  const collection = collections.find((item) => item.id === collectionId);
  if (!collection || collection.isSystem) return;
  selectedCollectionId = collectionId;
  collectionMenu.innerHTML = `
    <button type="button" data-action="child">子コレクションを作成</button>
    <button type="button" data-action="rename">名前を変更</button>
    <button type="button" data-action="move">移動</button>
    <button type="button" data-action="export">エクスポート</button>
    <button type="button" data-action="delete" class="danger-button">削除</button>`;
  positionPopup(collectionMenu, event);
  collectionMenu.querySelector('[data-action="child"]').disabled = collectionDepth(collectionId) >= MAX_COLLECTION_DEPTH;
  collectionMenu.querySelector('[data-action="child"]').addEventListener("click", () => runMenuAction(() => createCollection(collectionId)));
  collectionMenu.querySelector('[data-action="rename"]').addEventListener("click", () => {
    editingCollectionId = collectionId;
    closeCollectionMenus();
    renderCollectionExplorer();
  });
  collectionMenu.querySelector('[data-action="move"]').addEventListener("click", () => {
    closeCollectionMenus();
    openCollectionMoveDialog(collectionId);
  });
  collectionMenu.querySelector('[data-action="export"]').addEventListener("click", () => {
    closeCollectionMenus();
    openCollectionExportDialog(collectionId);
  });
  collectionMenu.querySelector('[data-action="delete"]').addEventListener("click", () => runMenuAction(() => deleteCollectionSafely(collectionId)));
}

function showMemoMenu(event, note, isDeleted) {
  collectionMenu.innerHTML = isDeleted
    ? '<button type="button" data-action="restore">元のコレクションへ復元</button><button type="button" data-action="permanent" class="danger-button">完全に削除</button>'
    : '<button type="button" data-action="move">コレクションへ移動</button><button type="button" data-action="trash" class="danger-button">ゴミ箱へ移動</button>';
  positionPopup(collectionMenu, event);
  if (isDeleted) {
    collectionMenu.querySelector('[data-action="restore"]').addEventListener("click", () => runMenuAction(() => restoreMemos([note.id])));
    collectionMenu.querySelector('[data-action="permanent"]').addEventListener("click", () => runMenuAction(() => permanentlyDeleteMemos([note.id])));
  } else {
    const ids = selectedMemoIds.has(note.id) ? [...selectedMemoIds] : [note.id];
    collectionMenu.querySelector('[data-action="move"]').addEventListener("click", () => {
      closeCollectionMenus();
      openMemoMoveDialog(ids);
    });
    collectionMenu.querySelector('[data-action="trash"]').addEventListener("click", () => runMenuAction(() => moveMemosToTrash(ids)));
  }
}

function positionPopup(menu, event) {
  closeCollectionMenus();
  menu.hidden = false;
  const x = Math.min(event.clientX || 20, window.innerWidth - 230);
  const y = Math.min(event.clientY || 60, window.innerHeight - 260);
  menu.style.left = `${Math.max(8, x)}px`;
  menu.style.top = `${Math.max(8, y)}px`;
}

function closeCollectionMenus() {
  collectionMenu.hidden = true;
  collectionAddMenu.hidden = true;
}

function runMenuAction(action) {
  closeCollectionMenus();
  Promise.resolve(action()).catch(showCollectionError);
}

function showCollectionError(error) {
  console.error("Collection operation failed", error);
  showCollectionToast(`操作に失敗しました: ${error.message || error}`);
}

function showCollectionToast(message) {
  clearTimeout(collectionToastTimer);
  collectionToast.textContent = message;
  collectionToast.hidden = false;
  collectionToastTimer = setTimeout(() => { collectionToast.hidden = true; }, 3500);
}

function collectionDepth(id) {
  let depth = 0;
  let current = collections.find((collection) => collection.id === id);
  const seen = new Set();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    depth += 1;
    current = collections.find((collection) => collection.id === current.parentId);
  }
  return depth;
}

function subtreeHeight(id) {
  const children = childCollections(id);
  return children.length ? 1 + Math.max(...children.map((child) => subtreeHeight(child.id))) : 1;
}

function descendantCollectionIds(id) {
  const result = [];
  const visit = (parentId) => childCollections(parentId).forEach((child) => {
    result.push(child.id);
    visit(child.id);
  });
  visit(id);
  return result;
}

function validateCollectionMove(id, parentId) {
  const collection = collections.find((item) => item.id === id);
  if (!collection || collection.isSystem) return "このコレクションは移動できません";
  if (parentId === id || descendantCollectionIds(id).includes(parentId)) return "自分自身や子孫へは移動できません";
  if (parentId === UNCLASSIFIED_COLLECTION_ID || parentId === "trash" || (parentId && !collectionExists(parentId))) return "この場所へは移動できません";
  const baseDepth = parentId ? collectionDepth(parentId) : 0;
  if (baseDepth + subtreeHeight(id) > MAX_COLLECTION_DEPTH) return "コレクションは5階層まで作成できます";
  return "";
}

async function moveCollection(id, parentId, beforeId = null, afterId = null) {
  const error = validateCollectionMove(id, parentId);
  if (error) {
    showCollectionToast(error);
    return false;
  }
  const moving = collections.find((collection) => collection.id === id);
  const siblings = collections.filter((collection) => collection.parentId === parentId && !collection.isSystem && collection.id !== id).sort(compareCollections);
  let index = siblings.length;
  if (beforeId) index = Math.max(0, siblings.findIndex((item) => item.id === beforeId));
  if (afterId) index = Math.max(0, siblings.findIndex((item) => item.id === afterId) + 1);
  siblings.splice(index, 0, moving);
  const now = new Date().toISOString();
  siblings.forEach((item, order) => {
    item.parentId = parentId;
    item.sortOrder = (order + 1) * 10;
    item.updatedAt = now;
  });
  await updateCollectionsTransaction(siblings);
  collections = await getAllCollections();
  if (parentId) expandedCollectionIds.add(parentId);
  renderCollectionExplorer();
  showCollectionToast(`「${moving.name}」を移動しました`);
  return true;
}

function updateCollectionsTransaction(items) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(COLLECTION_STORE_NAME, "readwrite");
    const store = transaction.objectStore(COLLECTION_STORE_NAME);
    items.forEach((item) => store.put(item));
    transaction.oncomplete = () => {
      markLocalWorkspacePending();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function moveMemosToCollection(memoIds, collectionId) {
  if (!collectionExists(collectionId)) throw new Error("移動先コレクションが存在しません");
  const targets = [...new Set(memoIds)].map((id) => noteForSave(id)).filter((note) => note && !note.deletedAt);
  if (!targets.length) return;
  const now = Date.now();
  const targetIds = targets.map((note) => note.id);
  const writeMove = (snapshots) => updateNotesTransaction(snapshots, {
    preserveStoredCodexThread: true,
    additionalStores: [COLLECTION_STORE_NAME],
    stageSideEffects: (transaction, abort) => {
      const destination = transaction.objectStore(COLLECTION_STORE_NAME).get(collectionId);
      destination.onsuccess = () => {
        if (!destination.result) abort(new Error("移動先コレクションが削除されました。再読み込みしてください。"));
      };
    }
  });
  const results = await mutateNotesAtomically(targetIds, (note) => {
    note.collectionId = collectionId;
    note.updatedAt = now;
  }, writeMove, { invalidateTermRelations: false, render: "none" });
  if (!results.length) return;
  selectedMemoIds = new Set(targetIds);
  expandedCollectionIds.add(collectionId);
  renderAll();
  showCollectionToast(`${targetIds.length}件を「${collections.find((item) => item.id === collectionId).name}」へ移動しました`);
}

async function moveMemosToTrash(memoIds) {
  const targets = [...new Set(memoIds)].map((id) => noteForSave(id)).filter((note) => note && !note.deletedAt);
  if (!targets.length || !confirm(`${targets.length}件をゴミ箱へ移動しますか？`)) return;
  targets.forEach((note) => {
    globalThis.MemoNexusTypingDerivedUiScheduler?.cancelNote(note.id);
    if (typingPerformanceEnabled) typingPerformance.discardNote(note.id);
  });
  const deletedAt = new Date().toISOString();
  await mutateNotesAtomically(targets.map((note) => note.id), (note) => {
    note.deletedAt = deletedAt;
    note.updatedAt = Date.now();
  }, undefined, { invalidateTermRelations: false, render: "none" });
  targets.forEach((note) => removeDraftMirrorForNote(note.id, { committedOnly: true }));
  invalidateTermRelationIndex();
  selectedMemoIds.clear();
  if (targets.some((note) => note.id === currentId)) {
    const next = activeNotes()[0] || await createNote("新規メモ", "");
    notes = await getAllNotes();
    openNote(next.id);
  }
  renderAll();
  showCollectionToast(`${targets.length}件をゴミ箱へ移動しました`);
}

async function restoreMemos(memoIds) {
  const targets = memoIds.map((id) => noteForSave(id)).filter((note) => note?.deletedAt);
  const targetIds = targets.map((note) => note.id);
  await mutateNotesAtomically(targetIds, (note) => {
    note.collectionId = collectionExists(note.collectionId) ? note.collectionId : UNCLASSIFIED_COLLECTION_ID;
    note.deletedAt = null;
    note.updatedAt = Date.now();
  }, undefined, { invalidateTermRelations: false, render: "none" });
  invalidateTermRelationIndex();
  selectedMemoIds.clear();
  renderAll();
  if (targetIds[0]) openNote(targetIds[0]);
  showCollectionToast(`${targetIds.length}件を復元しました`);
}

async function permanentlyDeleteMemos(memoIds) {
  const targets = [...new Set(memoIds)].map((id) => noteForSave(id)).filter((note) => note?.deletedAt);
  if (!targets.length || !confirm(`${targets.length}件を完全に削除しますか？\nこの操作は元に戻せません。`)) return;
  targets.forEach((note) => {
    globalThis.MemoNexusTypingDerivedUiScheduler?.cancelNote(note.id);
    if (typingPerformanceEnabled) typingPerformance.discardNote(note.id);
  });
  const targetIds = targets.map((note) => note.id);
  const tombstone = {
    deletionId: crypto.randomUUID(),
    deletedAt: new Date().toISOString(),
    source: "memo-nexus"
  };
  const expected = new Map(targets.map((note) => [note.id, {
    deletedAt: note.deletedAt, base: noteSaveBases.get(note.id)
  }]));
  if (targetIds.includes(currentId)) applyCurrentEditorDraft(currentNote());
  targetIds.forEach(clearScheduledNoteSave);
  const deletion = noteSaveFoundation.runTerminalDelete(targetIds, () => new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME, ATTACHMENT_STORE_NAME, TOMBSTONE_STORE_NAME], "readwrite");
      const noteStore = transaction.objectStore(STORE_NAME);
      const attachments = transaction.objectStore(ATTACHMENT_STORE_NAME);
      let failure;
      const abort = (error) => { failure = error; transaction.abort(); };
      prepareNoteSnapshotsInTransaction(noteStore, targets, { prepareStoredNote: (note, stored) => {
        const selection = expected.get(note.id);
        if (!stored?.deletedAt || stored.deletedAt !== selection.deletedAt
          || !noteConflictStore.matches(selection.base, stored, note.id)) {
          throw new Error("完全削除の対象が変更されました。ゴミ箱を再読み込みして確認してください。");
        }
        return stored;
      } }, () => {
        try {
          putTombstones(transaction, targetIds.map((noteId) => ({ noteId, ...tombstone })), TOMBSTONE_STORE_NAME);
          targets.forEach((note) => {
            noteStore.delete(note.id);
            const request = attachments.index("memoId").openKeyCursor(IDBKeyRange.only(note.id));
            request.onsuccess = () => {
              const cursor = request.result;
              if (!cursor) return;
              attachments.delete(cursor.primaryKey);
              cursor.continue();
            };
          });
        } catch (error) { abort(error); }
      }, abort);
      transaction.oncomplete = resolve;
      transaction.onerror = () => { failure ||= noteTransactionError(transaction, "完全削除に失敗しました"); };
      transaction.onabort = () => reject(failure || noteTransactionError(transaction, "完全削除を安全のため中止しました"));
    }), tombstone);
  notifyPermanentDelete("started", targetIds, tombstone);
  try {
    await deletion;
  } catch (error) {
    notifyPermanentDelete("aborted", targetIds, tombstone);
    throw error;
  }
  notifyPermanentDelete("completed", targetIds, tombstone);
  await cleanupPermanentlyDeletedMemos(targetIds, tombstone, { showNotice: false });
  showCollectionToast(`${targets.length}件を完全に削除しました`);
}

async function deleteCollectionSafely(id) {
  const collection = collections.find((item) => item.id === id);
  if (!collection || collection.isSystem) return;
  const subtree = new Set([id, ...descendantCollectionIds(id)]);
  const parents = new Map(collections.filter((row) => subtree.has(row.id)).map((row) => [row.id, row.parentId ?? null]));
  const affected = notes.filter((note) => subtree.has(note.collectionId));
  const memberships = new Map(affected.map((note) => [note.id, note.collectionId]));
  if (!confirm(`「${collection.name}」と子コレクションを削除しますか？\n配下のメモ ${affected.length}件は未分類へ移動します。メモ本体は削除されません。`)) return;
  const staleCollection = () => new Error("コレクションの階層または所属が変更されました。再読み込みして確認してください。");
  const writeDeletionTransaction = (snapshots) => updateNotesTransaction(snapshots, {
    preserveStoredCodexThread: true,
    additionalStores: [COLLECTION_STORE_NAME],
    stageSideEffects: (transaction, abort) => {
      const collectionStore = transaction.objectStore(COLLECTION_STORE_NAME);
      const folders = collectionStore.getAll();
      const members = transaction.objectStore(STORE_NAME).getAll();
      members.onsuccess = () => {
        try {
          const actualFolders = folders.result.filter((row) => subtree.has(row.id) || subtree.has(row.parentId));
          const actualMembers = members.result.filter((note) => subtree.has(note.collectionId));
          if (snapshots.length !== memberships.size
            || actualFolders.length !== parents.size
            || actualFolders.some((row) => row.isSystem || !parents.has(row.id) || parents.get(row.id) !== (row.parentId ?? null))
            || actualMembers.length !== memberships.size
            || actualMembers.some((note) => memberships.get(note.id) !== note.collectionId)) {
            throw staleCollection();
          }
          for (const collectionId of subtree) collectionStore.delete(collectionId);
        } catch (error) { abort(error); }
      };
    }
  });
  if (affected.length) {
    const results = await mutateNotesAtomically(affected.map((note) => note.id), (note) => {
      note.collectionId = UNCLASSIFIED_COLLECTION_ID;
      note.updatedAt = Date.now();
    }, writeDeletionTransaction, { invalidateTermRelations: false, render: "none" });
    if (!results.length) throw staleCollection();
  } else {
    await writeDeletionTransaction([]);
  }
  collections = await getAllCollections();
  selectedCollectionId = UNCLASSIFIED_COLLECTION_ID;
  expandedCollectionIds.add(UNCLASSIFIED_COLLECTION_ID);
  renderAll();
  showCollectionToast(`「${collection.name}」を削除し、メモを未分類へ移動しました`);
}

function openMemoMoveDialog(ids) {
  pendingMoveMemoIds = ids;
  pendingMoveCollectionId = null;
  collectionMoveTitle.textContent = `${ids.length}件をコレクションへ移動`;
  fillCollectionMoveSelect();
  collectionMoveDialog.showModal();
}

function openCollectionMoveDialog(id) {
  pendingMoveMemoIds = [];
  pendingMoveCollectionId = id;
  collectionMoveTitle.textContent = "コレクションを移動";
  fillCollectionMoveSelect(id, true);
  collectionMoveDialog.showModal();
}

function fillCollectionMoveSelect(excludeId = null, allowRoot = false) {
  const excluded = new Set(excludeId ? [excludeId, ...descendantCollectionIds(excludeId)] : []);
  const options = [];
  if (allowRoot) options.push('<option value="">ルート</option>');
  collectionOptions().forEach(({ collection, depth }) => {
    if (!collection.isSystem && !excluded.has(collection.id)) options.push(`<option value="${escapeAttr(collection.id)}">${escapeHtml(`${"　".repeat(depth - 1)}${collection.name}`)}</option>`);
    if (!allowRoot && collection.id === UNCLASSIFIED_COLLECTION_ID) options.push(`<option value="${escapeAttr(collection.id)}">${escapeHtml(collection.name)}</option>`);
  });
  collectionMoveSelect.innerHTML = options.join("");
}

function collectionOptions() {
  const result = [];
  const visit = (parentId, depth) => childCollections(parentId).forEach((collection) => {
    result.push({ collection, depth });
    visit(collection.id, depth + 1);
  });
  visit(null, 1);
  const unclassified = collections.find((collection) => collection.id === UNCLASSIFIED_COLLECTION_ID);
  if (unclassified) result.push({ collection: unclassified, depth: 1 });
  return result;
}

async function runPendingMove() {
  const destination = collectionMoveSelect.value || null;
  if (pendingMoveCollectionId) await moveCollection(pendingMoveCollectionId, destination);
  else await moveMemosToCollection(pendingMoveMemoIds, destination);
  collectionMoveDialog.close();
}

function wireMemoDrag(row, noteId) {
  row.addEventListener("dragstart", (event) => {
    draggedMemoIds = selectedMemoIds.has(noteId) ? [...selectedMemoIds] : [noteId];
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", draggedMemoIds.join(","));
    row.style.opacity = "0.5";
  });
  row.addEventListener("dragend", () => {
    row.style.opacity = "";
    draggedMemoIds = [];
    clearDropIndicators();
  });
}

function wireCollectionDrag(row, collection) {
  if (!collection.isSystem) {
    row.addEventListener("dragstart", (event) => {
      if (event.target.closest("button,input")) {
        event.preventDefault();
        return;
      }
      draggedCollectionId = collection.id;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", collection.id);
      row.style.opacity = "0.5";
    });
    row.addEventListener("dragend", () => {
      row.style.opacity = "";
      draggedCollectionId = null;
      clearDropIndicators();
    });
  }
  row.addEventListener("dragover", (event) => {
    if (collection.isSystem || (!draggedCollectionId && !draggedMemoIds.length)) return;
    event.preventDefault();
    clearDropIndicators();
    const rect = row.getBoundingClientRect();
    const ratio = (event.clientY - rect.top) / rect.height;
    row.classList.add(draggedMemoIds.length ? "drop-inside" : ratio < 0.25 ? "drop-before" : ratio > 0.75 ? "drop-after" : "drop-inside");
  });
  row.addEventListener("dragleave", () => row.classList.remove("drop-inside", "drop-before", "drop-after"));
  row.addEventListener("drop", (event) => {
    event.preventDefault();
    const before = row.classList.contains("drop-before");
    const after = row.classList.contains("drop-after");
    clearDropIndicators();
    if (draggedMemoIds.length) {
      moveMemosToCollection(draggedMemoIds, collection.id).catch(showCollectionError);
      return;
    }
    if (!draggedCollectionId) return;
    const parentId = before || after ? collection.parentId : collection.id;
    moveCollection(draggedCollectionId, parentId, before ? collection.id : null, after ? collection.id : null).catch(showCollectionError);
  });
}

function clearDropIndicators() {
  collectionTree.querySelectorAll(".drop-inside,.drop-before,.drop-after").forEach((row) => row.classList.remove("drop-inside", "drop-before", "drop-after"));
}

function collectionPath(id, includeSelf = true) {
  const path = [];
  let current = collections.find((collection) => collection.id === id);
  const seen = new Set();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (includeSelf || current.id !== id) path.unshift(safeFileName(current.name));
    current = collections.find((collection) => collection.id === current.parentId);
  }
  return path;
}

async function buildCollectionZipFiles(rootCollectionId = null, options = {}) {
  const allowedIds = rootCollectionId ? new Set([rootCollectionId, ...descendantCollectionIds(rootCollectionId)]) : null;
  const rootPath = rootCollectionId
    ? (options.relativeToRoot ? collectionPath(rootCollectionId) : collectionPath(rootCollectionId).slice(0, -1))
    : [];
  const items = activeNotes().filter((note) => !allowedIds || allowedIds.has(normalizedCollectionId(note))).map((note) => {
    let path = collectionPath(normalizedCollectionId(note));
    if (rootPath.length) path = path.slice(rootPath.length);
    return {
      memoId: note.id,
      name: [...path, `${safeFileName(note.title)}.md`].join("/"),
      content: serializeNoteForMarkdown(note, note.body, { includeTitle: true }),
      updatedAt: note.bodyUpdatedAt || note.updatedAt || note.createdAt || Date.now()
    };
  });
  const uniqueItems = uniqueZipFileNames(items);
  const reservedDirectoryPaths = new Set(collections.map((collection) => {
    let path = collectionPath(collection.id);
    if (rootPath.length) path = path.slice(rootPath.length);
    return path.join("/").toLocaleLowerCase();
  }).filter(Boolean));
  const files = [];
  for (const item of uniqueItems) {
    const attachments = await getAttachmentsForMemo(item.memoId);
    const bundle = buildMemoExportBundle({
      markdownPath: item.name,
      markdownContent: item.content,
      attachments,
      reservedDirectoryPaths
    });
    if (bundle.folderPath) reservedDirectoryPaths.add(bundle.folderPath.toLocaleLowerCase());
    bundle.files.forEach((file) => files.push({ ...file, updatedAt: file.updatedAt || item.updatedAt }));
  }
  return files;
}

async function buildSingleNoteExportBundle(note) {
  const attachments = await getAttachmentsForMemo(note.id);
  const bundle = buildMemoExportBundle({
    markdownPath: `${sanitizeWindowsName(note.title, "無題のメモ")}.md`,
    markdownContent: serializeNoteForMarkdown(note, note.body),
    attachments
  });
  return {
    ...bundle,
    files: bundle.files.map((file) => ({
      ...file,
      updatedAt: file.updatedAt || note.bodyUpdatedAt || note.updatedAt || note.createdAt || Date.now()
    }))
  };
}

async function downloadCollectionZip(id) {
  const collection = collections.find((item) => item.id === id);
  if (!collection) throw new Error("コレクションが存在しません");
  await flushSave();
  const files = await buildCollectionZipFiles(id);
  const blob = await makeZip(files);
  downloadBlob(blob, `Memo-Nexus_${safeFileName(collection.name)}_${todayStampDashed()}.zip`);
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function clearExportResult() {
  exportStatus.textContent = "";
  exportStatus.classList.remove("error");
  exportFailures.innerHTML = "";
  exportFailures.hidden = true;
}

function showExportResult(message, failures = [], isError = false) {
  exportStatus.textContent = message;
  exportStatus.classList.toggle("error", isError);
  exportFailures.innerHTML = "";
  failures.forEach((failure) => {
    const item = document.createElement("li");
    item.textContent = failure;
    exportFailures.appendChild(item);
  });
  exportFailures.hidden = failures.length === 0;
}

function openNoteExportDialog() {
  const note = currentNote();
  if (!note) return;
  pendingExport = { type: "note", noteId: note.id, directoryHandle: null };
  exportDialogTitle.textContent = "このメモをエクスポート";
  exportDescription.textContent = "Markdown本文を変更せず保存します。添付がある場合は、Markdownと添付ファイルをまとめたZIPをダウンロードできます。";
  exportLocalNameRow.hidden = true;
  localExportBtn.hidden = !supportsDirectoryPicker();
  clearExportResult();
  exportDialog.showModal();
}

function openCollectionExportDialog(collectionId) {
  const collection = collections.find((item) => item.id === collectionId);
  if (!collection) return;
  pendingExport = { type: "collection", collectionId, directoryHandle: null };
  exportDialogTitle.textContent = "コレクションをエクスポート";
  exportDescription.textContent = "ZIPをダウンロードするか、対応ブラウザでは階層をローカルフォルダへ書き出せます。ローカル書き出しは同期ではありません。";
  exportLocalName.value = sanitizeWindowsName(collection.name, "無題のコレクション");
  exportLocalNameRow.hidden = false;
  localExportBtn.hidden = !supportsDirectoryPicker();
  clearExportResult();
  exportDialog.showModal();
}

async function runDownloadExport() {
  if (!pendingExport) return;
  downloadExportBtn.disabled = true;
  try {
    if (pendingExport.type === "collection") {
      await downloadCollectionZip(pendingExport.collectionId);
    } else {
      await flushSave();
      const note = notes.find((item) => item.id === pendingExport.noteId);
      if (!note) throw new Error("メモが存在しません");
      const bundle = await buildSingleNoteExportBundle(note);
      const baseName = sanitizeWindowsName(note.title, "無題のメモ");
      if (!bundle.folderPath) {
        downloadBlob(new Blob([serializeNoteForMarkdown(note, note.body)], { type: "text/markdown;charset=utf-8" }), `${baseName}.md`);
      } else {
        downloadBlob(await makeZip(bundle.files), `${baseName}.zip`);
      }
    }
    exportDialog.close();
  } catch (error) {
    console.error("Export download failed", error);
    showExportResult(`ダウンロードに失敗しました: ${error.message || error}`, [], true);
  } finally {
    downloadExportBtn.disabled = false;
  }
}

function isPickerCancellation(error) {
  return error && error.name === "AbortError";
}

async function ensureDirectoryWritePermission(directoryHandle) {
  if (!directoryHandle.queryPermission || !directoryHandle.requestPermission) return true;
  const options = { mode: "readwrite" };
  if (await directoryHandle.queryPermission(options) === "granted") return true;
  return await directoryHandle.requestPermission(options) === "granted";
}

async function directoryEntryNames(directoryHandle) {
  const names = new Set();
  if (typeof directoryHandle.keys === "function") {
    for await (const name of directoryHandle.keys()) names.add(name.toLocaleLowerCase());
  }
  return names;
}

async function entryNameExists(directoryHandle, name) {
  const names = await directoryEntryNames(directoryHandle);
  if (names.size) return hasNameCollision(names, name);

  for (const getter of ["getDirectoryHandle", "getFileHandle"]) {
    try {
      await directoryHandle[getter](name);
      return true;
    } catch (error) {
      if (error.name !== "NotFoundError" && error.name !== "TypeMismatchError") throw error;
    }
  }
  return false;
}

async function availableFileName(directoryHandle, requestedName) {
  const usedNames = await directoryEntryNames(directoryHandle);
  if (usedNames.size) return uniqueFileName(requestedName, usedNames);
  if (!await entryNameExists(directoryHandle, requestedName)) return requestedName;

  const extensionIndex = requestedName.lastIndexOf(".");
  const baseName = extensionIndex > 0 ? requestedName.slice(0, extensionIndex) : requestedName;
  const extension = extensionIndex > 0 ? requestedName.slice(extensionIndex) : "";
  let suffix = 2;
  let candidate = `${baseName} (${suffix})${extension}`;
  while (await entryNameExists(directoryHandle, candidate)) {
    suffix += 1;
    candidate = `${baseName} (${suffix})${extension}`;
  }
  return candidate;
}

async function writeExportFile(directoryHandle, fileName, content) {
  const fileHandle = await directoryHandle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();
}

async function nestedDirectory(rootHandle, path) {
  let current = rootHandle;
  for (const name of path) current = await current.getDirectoryHandle(name, { create: true });
  return current;
}

async function chooseExportDirectory() {
  if (!pendingExport.directoryHandle) {
    pendingExport.directoryHandle = await window.showDirectoryPicker({ mode: "readwrite" });
  }
  const allowed = await ensureDirectoryWritePermission(pendingExport.directoryHandle);
  if (!allowed) throw new Error("保存先フォルダへの書き込み権限が許可されませんでした");
  return pendingExport.directoryHandle;
}

async function exportNoteToLocalDirectory() {
  const parentHandle = await chooseExportDirectory();
  await flushSave();
  const note = notes.find((item) => item.id === pendingExport.noteId);
  if (!note) throw new Error("メモが存在しません");
  const bundle = await buildSingleNoteExportBundle(note);
  const requestedName = `${sanitizeWindowsName(note.title, "無題のメモ")}.md`;
  if (!bundle.folderPath) {
    const fileName = await availableFileName(parentHandle, requestedName);
    await writeExportFile(parentHandle, fileName, serializeNoteForMarkdown(note, note.body));
    showExportResult(`「${fileName}」を書き出しました。`);
    return;
  }

  const folderName = await availableFileName(parentHandle, bundle.folderPath);
  const rootHandle = await parentHandle.getDirectoryHandle(folderName, { create: true });
  for (const file of bundle.files) {
    const relativeParts = file.name.split("/").slice(1);
    const fileName = relativeParts.pop();
    const directoryHandle = await nestedDirectory(rootHandle, relativeParts);
    await writeExportFile(directoryHandle, fileName, file.content);
  }
  showExportResult(`「${folderName}」へ${bundle.files.length}件を書き出しました。`);
}

async function exportCollectionToLocalDirectory() {
  const collection = collections.find((item) => item.id === pendingExport.collectionId);
  if (!collection) throw new Error("コレクションが存在しません");
  const requestedName = exportLocalName.value;
  if (!requestedName.trim()) {
    showExportResult("ローカル保存名を入力してください。", [], true);
    exportLocalName.focus();
    return;
  }

  const localName = sanitizeWindowsName(requestedName, "無題のコレクション");
  exportLocalName.value = localName;
  const parentHandle = await chooseExportDirectory();
  if (await entryNameExists(parentHandle, localName)) {
    showExportResult(`「${localName}」というフォルダは既に存在します。\n別の保存名を指定してください。`, [], true);
    exportLocalName.focus();
    exportLocalName.select();
    return;
  }

  await flushSave();
  const plan = buildCollectionLocalPlan(collections, notes, collection.id);
  const exportFiles = await buildCollectionZipFiles(collection.id, { relativeToRoot: true });
  const rootHandle = await parentHandle.getDirectoryHandle(localName, { create: true });
  const directoryFailures = [];
  for (const path of plan.directories) {
    try {
      await nestedDirectory(rootHandle, path);
    } catch (error) {
      directoryFailures.push(`${path.join("/")}: ${error.message || error}`);
    }
  }

  let savedCount = 0;
  const fileFailures = [];
  for (const file of exportFiles) {
    const parts = file.name.split("/").filter(Boolean);
    const fileName = parts.pop();
    const relativeName = [...parts, fileName].join("/");
    try {
      const directoryHandle = await nestedDirectory(rootHandle, parts);
      await writeExportFile(directoryHandle, fileName, file.content);
      savedCount += 1;
    } catch (error) {
      fileFailures.push(`${relativeName}: ${error.message || error}`);
    }
  }

  const failures = [...directoryFailures, ...fileFailures];
  const resultLines = [`${exportFiles.length}件中${savedCount}件のファイルを書き出しました。`];
  if (fileFailures.length) resultLines.push(`${fileFailures.length}件のファイル保存に失敗しました。`);
  if (directoryFailures.length) resultLines.push(`${directoryFailures.length}件のフォルダ作成に失敗しました。`);
  const message = resultLines.join("\n");
  showExportResult(message, failures, failures.length > 0);
}

async function runLocalExport() {
  if (!pendingExport || !supportsDirectoryPicker()) return;
  localExportBtn.disabled = true;
  clearExportResult();
  try {
    if (pendingExport.type === "collection") await exportCollectionToLocalDirectory();
    else await exportNoteToLocalDirectory();
  } catch (error) {
    if (isPickerCancellation(error)) {
      showExportResult("フォルダの選択をキャンセルしました。");
      return;
    }
    console.error("Local export failed", error);
    showExportResult(`ローカル保存に失敗しました: ${error.message || error}`, [], true);
  } finally {
    localExportBtn.disabled = false;
  }
}

// ユーザー入力をHTMLへ混ぜる前に無害化します。
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

// HTML属性値に入れる文字列を無害化します。
function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#96;");
}

function createSyntaxGuideCopyButton(item, statusElement = syntaxGuideStatus) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "syntax-guide-copy";
  button.textContent = "コピー";
  button.setAttribute("aria-label", `${item.name}の記法をコピー`);
  button.addEventListener("click", () => copySyntaxGuideItem(item, button, statusElement));
  return button;
}

function createMermaidTypeList() {
  const list = document.createElement("div");
  list.className = "mermaid-type-list";
  MERMAID_TEMPLATE_TYPES.forEach((templateType) => {
    const row = document.createElement("div");
    row.className = "mermaid-type-row";
    const name = document.createElement("span");
    name.textContent = templateType.name;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mermaid-detail-button";
    button.textContent = "詳細";
    button.setAttribute("aria-label", `${templateType.name}のテンプレート詳細を開く`);
    button.setAttribute("aria-controls", "mermaidTemplateDialog");
    button.addEventListener("click", () => openMermaidTemplateDetails(templateType, button));
    row.append(name, button);
    list.append(row);
  });
  return list;
}

function renderMermaidTemplateDetails(templateType) {
  if (!mermaidTemplateBody || !mermaidTemplateTitle) return;
  mermaidTemplateTitle.textContent = `${templateType.name}のテンプレート`;
  mermaidTemplateBody.replaceChildren();
  const intro = document.createElement("p");
  intro.className = "mermaid-template-intro";
  intro.textContent = "完成したコードをコピーし、Memo Nexusの本文へそのまま貼り付けられます。";
  const items = document.createElement("div");
  items.className = "mermaid-template-items";
  MERMAID_TEMPLATE_ITEMS.filter((item) => item.type === templateType.type).forEach((item) => {
    items.append(createSyntaxGuideItem(item, mermaidTemplateStatus));
  });
  mermaidTemplateBody.append(intro, items);
}

function openMermaidTemplateDetails(templateType, trigger) {
  if (!mermaidTemplateDialog) return;
  mermaidTemplateTrigger = trigger;
  renderMermaidTemplateDetails(templateType);
  if (mermaidTemplateStatus) mermaidTemplateStatus.textContent = "";
  if (!mermaidTemplateDialog.open) mermaidTemplateDialog.showModal();
}

function closeMermaidTemplateDetails() {
  if (mermaidTemplateDialog?.open) mermaidTemplateDialog.close();
}

function createSyntaxGuideItem(item, statusElement = syntaxGuideStatus) {
  const article = document.createElement("article");
  article.className = "syntax-guide-item";

  const heading = document.createElement("div");
  heading.className = "syntax-guide-item-head";
  const name = document.createElement("h3");
  name.textContent = item.name;
  heading.append(name);
  if (item.copyable !== false) heading.append(createSyntaxGuideCopyButton(item, statusElement));

  const code = document.createElement("code");
  code.textContent = item.syntax;
  const pre = document.createElement("pre");
  pre.append(code);

  const description = document.createElement("p");
  description.textContent = item.description;
  const notes = document.createElement("p");
  notes.className = "syntax-guide-notes";
  notes.textContent = item.notes;
  article.append(heading, pre, description, notes);
  return article;
}

function renderSyntaxGuide() {
  if (!syntaxGuideBody || syntaxGuideRendered) return;
  const sectionDetails = [
    { category: "markdown", title: "Markdown", intro: "Memo Nexusのプレビューが現在対応している記法です。" },
    { category: "tag", title: "タグ", intro: "本文とは別に登録・保存し、メモを一定の基準で分類・絞り込みするための登録済みラベルです。" },
    { category: "math", title: "数式", intro: "KaTeX記法を読みやすく表示します。数式の計算は行いません。" },
    { category: "calculation", title: "計算ブロック", intro: "Calculator Memoの現在のmainと同じ規則で、1つの独立した式を計算します。" },
    { category: "code", title: "コードブロック", intro: "バッククォート3個で囲んだ完成例です。" },
    { category: "table", title: "表ブロック", intro: "本文の任意位置へ、セルを直接編集できる構造化された表を挿入します。" },
    { category: "mermaid", title: "Mermaid", intro: "コードブロックの開始部分にmermaidと書くと図として表示します。" }
  ];

  sectionDetails.forEach(({ category, title, intro }) => {
    const section = document.createElement("section");
    section.className = `syntax-guide-section syntax-guide-${category}`;
    const heading = document.createElement("h2");
    heading.textContent = title;
    const lead = document.createElement("p");
    lead.className = "syntax-guide-lead";
    lead.textContent = intro;
    const items = category === "mermaid" ? createMermaidTypeList() : document.createElement("div");
    if (category !== "mermaid") {
      items.className = "syntax-guide-items";
      SYNTAX_GUIDE_ITEMS.filter((item) => item.category === category).forEach((item) => {
        items.append(createSyntaxGuideItem(item));
      });
    }
    section.append(heading, lead, items);

    if (category === "code") {
      const aliasHeading = document.createElement("h3");
      aliasHeading.className = "syntax-guide-alias-heading";
      aliasHeading.textContent = "言語の短縮名";
      const aliases = document.createElement("dl");
      aliases.className = "syntax-guide-aliases";
      Object.entries(HIGHLIGHT_LANGUAGE_ALIASES).forEach(([alias, language]) => {
        const term = document.createElement("dt");
        term.textContent = alias;
        const description = document.createElement("dd");
        description.textContent = language;
        aliases.append(term, description);
      });
      section.append(aliasHeading, aliases);
    }
    syntaxGuideBody.append(section);
  });
  syntaxGuideRendered = true;
}

function fallbackCopyText(text) {
  const previousActiveElement = document.activeElement;
  const inputSelection = typeof previousActiveElement?.selectionStart === "number"
    ? [previousActiveElement.selectionStart, previousActiveElement.selectionEnd, previousActiveElement.selectionDirection] : null;
  const selection = document.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.className = "syntax-guide-copy-fallback";
  const copyContainer = mermaidTemplateDialog?.open
    ? mermaidTemplateDialog
    : (syntaxGuideDialog?.open ? syntaxGuideDialog : document.body);
  copyContainer.append(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    if (typeof textarea.setSelectionRange === "function") textarea.setSelectionRange(0, textarea.value.length);
    if (!document.execCommand("copy")) throw new Error("コピー操作が拒否されました");
  } finally {
    textarea.remove();
    if (previousActiveElement?.isConnected && typeof previousActiveElement.focus === "function") {
      try {
        previousActiveElement.focus({ preventScroll: true });
        if (selection) {
          selection.removeAllRanges();
          ranges.forEach((range) => selection.addRange(range));
        }
        if (inputSelection) previousActiveElement.setSelectionRange(...inputSelection);
      } catch (error) {
        console.warn("Could not restore focus after fallback copy", error);
      }
    }
  }
}

async function writeSyntaxGuideText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (error) {
      console.warn("Clipboard API failed; trying fallback", error);
    }
  }
  fallbackCopyText(text);
}

async function copySyntaxGuideItem(item, button, statusElement = syntaxGuideStatus) {
  const originalLabel = "コピー";
  const previousTimer = syntaxGuideCopyTimers.get(button);
  if (previousTimer) clearTimeout(previousTimer);
  if (statusElement) statusElement.textContent = "";
  try {
    await writeSyntaxGuideText(item.syntax);
    button.textContent = "コピーしました";
    const timer = setTimeout(() => {
      button.textContent = originalLabel;
      syntaxGuideCopyTimers.delete(button);
    }, 1800);
    syntaxGuideCopyTimers.set(button, timer);
  } catch (error) {
    console.error("Syntax guide copy failed", error);
    button.textContent = originalLabel;
    if (statusElement) statusElement.textContent = "コピーできませんでした。記法を選択してコピーしてください。";
  }
}

function openSyntaxGuide() {
  if (!syntaxGuideDialog || !syntaxGuideBtn) return;
  renderSyntaxGuide();
  if (syntaxGuideStatus) syntaxGuideStatus.textContent = "";
  syntaxGuideBtn.setAttribute("aria-expanded", "true");
  if (!syntaxGuideDialog.open) syntaxGuideDialog.showModal();
}

function closeSyntaxGuide() {
  if (syntaxGuideDialog?.open) syntaxGuideDialog.close();
}

function openCalculatorMemoFromSelection() {
  try {
    openCalculatorMemo(editor);
  } catch (error) {
    alert(error instanceof Error ? error.message : "Calculator Memoを開けませんでした");
  }
}

function toggleHighlightAtSelection() {
  if (rejectConflictEditing()) return;
  const result = toggleHighlightMarkdown(editor.value, editor.selectionStart, editor.selectionEnd);
  if (!result) return;
  captureUndoSnapshot({ inputType: "insertText" });
  editor.setRangeText(result.value, result.start, result.end, "select");
  editor.setSelectionRange(result.start + result.selectionStart, result.start + result.selectionEnd);
  editor.focus();
  scheduleSave();
}

function insertCalloutAtSelection() {
  if (rejectConflictEditing()) return;
  const type = calloutTypeSelect?.value || "NOTE";
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const value = buildCalloutMarkdown(editor.value.slice(start, end), type);
  captureUndoSnapshot();
  editor.setRangeText(value, start, end, "end");
  editor.focus();
  scheduleSave();
}

function currentEditorInsertRange(range) {
  const length = editor?.value?.length || 0;
  const hasSelection = Number.isInteger(range?.start) && Number.isInteger(range?.end);
  const start = hasSelection ? range.start : (Number.isInteger(editor?.selectionStart) ? editor.selectionStart : length);
  const end = hasSelection ? range.end : (Number.isInteger(editor?.selectionEnd) ? editor.selectionEnd : start);
  const clampedStart = Math.max(0, Math.min(length, Number(start) || 0));
  const clampedEnd = Math.max(clampedStart, Math.max(0, Math.min(length, Number(end) || clampedStart)));
  return { start: clampedStart, end: clampedEnd, fallback: !hasSelection && (!Number.isInteger(editor?.selectionStart) || !Number.isInteger(editor?.selectionEnd)) };
}

function rememberEditorSelectionRange() {
  if (!editor) return null;
  const length = editor.value.length;
  const start = Number.isInteger(editor.selectionStart) ? editor.selectionStart : null;
  const end = Number.isInteger(editor.selectionEnd) ? editor.selectionEnd : null;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  const clampedStart = Math.max(0, Math.min(length, start));
  const clampedEnd = Math.max(clampedStart, Math.max(0, Math.min(length, end)));
  editorSelectionRangeSnapshot = { start: clampedStart, end: clampedEnd };
  return editorSelectionRangeSnapshot;
}

function openExplanationDialog(existing = null, selectionRange = null) {
  const note = currentNote();
  if (!note || !explanationDialog) return;
  if (selectionRange && Number.isInteger(selectionRange.start) && Number.isInteger(selectionRange.end)) {
    editorSelectionRangeSnapshot = { ...selectionRange };
  }
  if (existing) {
    pendingExplanation = { existing };
    explanationTypeSelect.value = existing.type || "補足";
    explanationBodyInput.value = existing.body || "";
    explanationTarget.textContent = `対象：${existing.target || "（対象箇所を確認してください）"}`;
  } else {
    const range = currentEditorInsertRange(selectionRange);
    const target = editor.value.slice(range.start, range.end);
    const cursorInsertion = range.start === range.end;
    const targetStart = range.fallback ? editor.value.length : range.start;
    const targetEnd = range.fallback ? editor.value.length : range.end;
    pendingExplanation = {
      id: crypto.randomUUID(),
      start: targetStart,
      end: targetEnd,
      target: cursorInsertion ? "" : target,
      before: editor.value.slice(Math.max(0, targetStart - 40), targetStart),
      after: editor.value.slice(targetEnd, targetEnd + 40),
      cursorInsertion
    };
    explanationTarget.textContent = `対象：${cursorInsertion ? "（カーソル位置）" : target}`;
    explanationTypeSelect.value = "用語解説";
    explanationBodyInput.value = "";
    if (range.fallback) setAttachmentStatus("カーソル位置を取得できないため、本文末尾へ挿入します。");
  }
  if (!explanationDialog.open) explanationDialog.showModal();
  explanationBodyInput.focus();
}

function saveExplanationFromDialog(event) {
  event.preventDefault();
  if (rejectConflictEditing()) return;
  const note = currentNote();
  if (!note || !pendingExplanation || !explanationBodyInput.value.trim()) return;
  const explanations = normalizeExplanations(note);
  const base = pendingExplanation.existing || pendingExplanation;
  if (!pendingExplanation.existing) {
    const anchorId = base.id || crypto.randomUUID();
    const selectionStart = Number.isInteger(base.start) ? base.start : editor.value.length;
    const selectionEnd = Number.isInteger(base.end) ? base.end : selectionStart;
    const insertionPoint = Math.min(editor.value.length, Math.max(0, selectionEnd));
    const insertion = insertExplanationAnchorIntoBody(editor.value, insertionPoint, anchorId);
    captureUndoSnapshot({ inputType: "insertText" });
    editor.value = insertion.body;
    note.body = insertion.body;
    base.start = insertion.markerStart;
    base.end = insertion.markerEnd;
    base.target = base.target || "";
    base.before = editor.value.slice(Math.max(0, base.start - 40), base.start);
    base.after = editor.value.slice(base.end, base.end + 40);
    base.id = anchorId;
    scheduleSave();
  }
  const explanation = {
    ...base,
    id: base.id || crypto.randomUUID(),
    type: explanationTypeSelect.value,
    body: explanationBodyInput.value.trim(),
    source: base.source || "manual",
    updatedAt: Date.now()
  };
  const index = explanations.findIndex((item) => item.id === explanation.id);
  if (index === -1) explanations.push(explanation); else explanations[index] = explanation;
  markLocalMemoDirty(note);
  void enqueueNoteSave(note.id).then(() => renderPreview()).catch((error) => console.error("Explanation save failed", error));
  explanationDialog.close();
}

function deleteExplanation(id) {
  if (editor.readOnly) return false;
  const note = currentNote();
  if (!note || !confirm("この解説カードを削除しますか？")) return;
  note.explanations = normalizeExplanations(note).filter((item) => item.id !== id);
  const beforeBody = String(note.body || editor.value || "");
  const anchorRemoval = removeExplanationAnchorFromBody(beforeBody, id);
  if (anchorRemoval.removed) {
    const safeSelectionStart = Number.isInteger(editor.selectionStart) ? Math.min(editor.selectionStart, anchorRemoval.body.length) : 0;
    captureUndoSnapshot({ inputType: "deleteContentBackward" });
    editor.value = anchorRemoval.body;
    note.body = anchorRemoval.body;
    if (editor) editor.setSelectionRange(safeSelectionStart, safeSelectionStart);
    scheduleSave();
  }
  markLocalMemoDirty(note);
  void enqueueNoteSave(note.id).then(() => renderPreview()).catch((error) => console.error("Explanation delete failed", error));
}

// ここから下は、画面操作と処理を結びつけるイベント設定です。
newBtn.addEventListener("click", async () => {
  const note = await createNote("", "", { avoidDuplicateTitle: false });
  notes = await getAllNotes();
  renderAll();
  openNote(note.id);
});

if (collectionsBtn) collectionsBtn.addEventListener("click", () => setContextPanelTab("collection"));
if (contextCollectionTab) contextCollectionTab.addEventListener("click", () => setContextPanelTab("collection"));
if (contextTagTab) contextTagTab.addEventListener("click", () => setContextPanelTab("tag"));
if (contextAiTab) contextAiTab.addEventListener("click", () => {
  if (!aiAssistantState.panelOpen) openAiAssistant();
  else setContextPanelTab("ai");
});
if (contextMemoListTab) contextMemoListTab.addEventListener("click", () => setContextPanelTab("memo-list"));
if (clearTagFilterBtn) clearTagFilterBtn.addEventListener("click", clearTagFilter);
memoTagFilterSelect?.addEventListener("change", () => applyTagFilter(memoTagFilterSelect.value));
clearMemoTagFilterBtn?.addEventListener("click", clearTagFilter);
createTagBtn?.addEventListener("click", openCreateTagDialog);
closeCreateTagDialogBtn?.addEventListener("click", closeCreateTagDialog);
cancelCreateTagBtn?.addEventListener("click", closeCreateTagDialog);
createTagNameInput?.addEventListener("input", () => {
  if (createTagColorManuallySelected) return;
  selectedCreateTagColor = tagColorFromId(createTagNameInput.value);
  setTagPaletteSelection(createTagColorPalette, selectedCreateTagColor);
});
createTagForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  void registerNewTag().catch((error) => {
    console.error("Tag registration failed", error);
    if (createTagStatus) createTagStatus.textContent = "タグを登録できませんでした。";
  });
});
createTagDialog?.addEventListener("close", () => createTagBtn?.focus());
closeEditTagColorDialogBtn?.addEventListener("click", closeEditTagColorDialog);
cancelEditTagColorBtn?.addEventListener("click", closeEditTagColorDialog);
editTagColorForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  void saveEditedTagColor().catch((error) => {
    console.error("Tag color update failed", error);
    if (editTagColorStatus) editTagColorStatus.textContent = "タグの色を変更できませんでした。";
  });
});
editTagColorDialog?.addEventListener("close", () => {
  const currentButton = editingTagColorId
    ? tagList?.querySelector(`[data-edit-tag-id="${CSS.escape(editingTagColorId)}"]`)
    : null;
  if (currentButton) currentButton.focus();
  else if (editTagColorReturnFocus?.isConnected) editTagColorReturnFocus.focus();
  editingTagColorId = null;
  selectedEditTagColor = null;
  editTagColorReturnFocus = null;
});
if (closeContextPanelBtn) closeContextPanelBtn.addEventListener("click", () => setContextPanelOpen(false));
if (closeCollectionsBtn) closeCollectionsBtn.addEventListener("click", () => setContextPanelOpen(false));
if (collectionBackdrop) collectionBackdrop.addEventListener("click", () => toggleCollectionExplorer(false));
if (memoPaneBtn) memoPaneBtn.addEventListener("click", () => setMemoListPanelOpen(!(contextPanelOpen && contextPanelTab === "memo-list")));
if (closeMemoPaneBtn) closeMemoPaneBtn.addEventListener("click", () => setMemoListPanelOpen(false));
if (cardPaneBtn) cardPaneBtn.addEventListener("click", () => {
  const open = layoutMode === "compact" ? !compactCardVisible : !mobileCardOpen;
  setCardPaneOpen(open);
});
if (closeCardPaneBtn) closeCardPaneBtn.addEventListener("click", () => setCardPaneOpen(false));
if (layoutBackdrop) layoutBackdrop.addEventListener("click", () => closeLayoutOverlays());
if (addCollectionBtn) addCollectionBtn.addEventListener("click", () => createCollection().catch(showCollectionError));
if (collectionAddMenuBtn) {
  collectionAddMenuBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    const selectedCanContain = Boolean(defaultNewCollectionParent()) && collectionDepth(defaultNewCollectionParent()) < MAX_COLLECTION_DEPTH;
    collectionAddMenu.innerHTML = `<button type="button" data-place="root">ルートにコレクションを作成</button><button type="button" data-place="selected"${selectedCanContain ? "" : " disabled"}>選択中のコレクション内に作成</button>`;
    positionPopup(collectionAddMenu, event);
    collectionAddMenu.querySelector('[data-place="root"]').addEventListener("click", () => runMenuAction(() => createCollection(null)));
    collectionAddMenu.querySelector('[data-place="selected"]').addEventListener("click", () => runMenuAction(() => createCollection(defaultNewCollectionParent())));
  });
}
if (closeCollectionMoveBtn) closeCollectionMoveBtn.addEventListener("click", () => collectionMoveDialog.close());
if (cancelCollectionMoveBtn) cancelCollectionMoveBtn.addEventListener("click", () => collectionMoveDialog.close());
if (runCollectionMoveBtn) runCollectionMoveBtn.addEventListener("click", () => runPendingMove().catch(showCollectionError));
if (webClipBtn) webClipBtn.addEventListener("click", () => openWebClipDialog());
if (closeWebClipBtn) closeWebClipBtn.addEventListener("click", () => webClipDialog.close());
if (cancelWebClipBtn) cancelWebClipBtn.addEventListener("click", () => webClipDialog.close());
webClipDialog?.addEventListener("close", () => {
  cancelWebClipImageRetry();
  cancelPendingWebClipTransfer();
});
retryWebClipTransferBtn?.addEventListener("click", retryPendingWebClipTransfer);
copyWebClipTransferDiagnosticsBtn?.addEventListener("click", copyPendingWebClipTransferDiagnostics);
if (webClipForm) webClipForm.addEventListener("submit", saveWebClipFromDialog);
saveWebClipTextOnlyBtn?.addEventListener("click", () => saveWebClip({ textOnly: true }));
retryFailedWebClipImagesBtn?.addEventListener("click", retryFailedWebClipImages);
if (webClipMode) webClipMode.addEventListener("change", () => {
  if (webClipMode.disabled) return;
  webClipUserMemoRow.hidden = webClipMode.value !== "memo";
  renderWebClipImages();
});
selectAllWebClipImagesBtn?.addEventListener("click", () => setAllWebClipImagesSelected(true));
clearAllWebClipImagesBtn?.addEventListener("click", () => setAllWebClipImagesSelected(false));
webClipImagesList?.addEventListener("change", (event) => {
  const checkbox = event.target.closest("input[data-web-clip-image-index]");
  if (!checkbox) return;
  const index = Number(checkbox.dataset.webClipImageIndex);
  if (!pendingWebClipImages[index] || pendingWebClipImages[index].status !== "ready") return;
  pendingWebClipImages[index] = { ...pendingWebClipImages[index], selected: checkbox.checked };
  renderWebClipImages();
});
window.addEventListener("message", receiveWebClipMessage);
if (noteExportBtn) noteExportBtn.addEventListener("click", openNoteExportDialog);
reportPreviewBtn?.addEventListener("click", openReportPreview);
reportPreviewMobileBtn?.addEventListener("click", openReportPreview);
reportPreviewBackBtn?.addEventListener("click", closeReportPreview);
$("reportPrintBtn")?.addEventListener("click", printReportPreview);
window.addEventListener("afterprint", restoreReportPrint);
manageSourcesBtn?.addEventListener("click", openSourceDialog);
$("manageSourcesMobileBtn")?.addEventListener("click", openSourceDialog);
$("closeSourceDialogBtn")?.addEventListener("click", () => sourceDialog.close());
$("cancelSourceEditBtn")?.addEventListener("click", resetSourceForm);
sourceForm?.addEventListener("submit", saveSourceFromForm);
if (noteFlagBtn) noteFlagBtn.addEventListener("click", () => {
  playNoteFlagAnimation(!Boolean(currentNote()?.isFlagged));
  toggleCurrentNoteFlag().catch((error) => {
    console.error("Note flag toggle failed", error);
    setSaveStatus("error");
  });
});
if (closeExportBtn) closeExportBtn.addEventListener("click", () => exportDialog.close());
if (cancelExportBtn) cancelExportBtn.addEventListener("click", () => exportDialog.close());
if (downloadExportBtn) downloadExportBtn.addEventListener("click", runDownloadExport);
if (localExportBtn) localExportBtn.addEventListener("click", runLocalExport);
if (exportDialog) exportDialog.addEventListener("close", () => { pendingExport = null; });
if (addAttachmentBtn && attachmentInput) addAttachmentBtn.addEventListener("click", () => attachmentInput.click());
if (attachmentInput) attachmentInput.addEventListener("change", () => {
  handleAttachmentFiles(attachmentInput.files).finally(() => { attachmentInput.value = ""; });
});
if (imageBlockInput) imageBlockInput.addEventListener("change", () => {
  const [file] = imageBlockInput.files || [];
  const blockTarget = pendingImageBlockTarget;
  const insertTarget = pendingImageInsertTarget;
  pendingImageBlockTarget = null;
  pendingImageInsertTarget = null;
  if (!file) {
    imageBlockInput.value = "";
    return;
  }
  if (blockTarget) {
    try {
      validatePendingImageBlock(blockTarget);
    } catch (error) {
      setAttachmentStatus(error.message || String(error), true);
      imageBlockInput.value = "";
      return;
    }
    handleAttachmentFiles([file], { imageBlockTarget: blockTarget }).finally(() => { imageBlockInput.value = ""; });
    return;
  }
  if (insertTarget) {
    if (!currentId || currentId !== insertTarget.memoId) {
      imageBlockInput.value = "";
      return;
    }
    handleAttachmentFiles([file], {
      insertIntoEditor: true,
      inputType: "insertFromImageButton",
      selectionStart: insertTarget.start,
      selectionEnd: insertTarget.end
    }).finally(() => { imageBlockInput.value = ""; });
    return;
  }
  handleAttachmentFiles([file], { imageBlockTarget: null }).finally(() => { imageBlockInput.value = ""; });
});
if (attachmentDropZone) {
  ["dragenter", "dragover"].forEach((type) => attachmentDropZone.addEventListener(type, (event) => {
    event.preventDefault();
    if (!attachmentDropZone.classList.contains("disabled")) attachmentDropZone.classList.add("drag-over");
  }));
  ["dragleave", "drop"].forEach((type) => attachmentDropZone.addEventListener(type, (event) => {
    event.preventDefault();
    attachmentDropZone.classList.remove("drag-over");
  }));
  attachmentDropZone.addEventListener("drop", (event) => {
    if (!attachmentDropZone.classList.contains("disabled")) handleAttachmentFiles(event.dataTransfer.files);
  });
  attachmentDropZone.addEventListener("keydown", (event) => {
    if ((event.key === "Enter" || event.key === " ") && !attachmentDropZone.classList.contains("disabled")) {
      event.preventDefault();
      attachmentInput.click();
    }
  });
}
if (closeImagePreviewBtn) closeImagePreviewBtn.addEventListener("click", () => imagePreviewDialog.close());
if (imagePreviewDialog) imagePreviewDialog.addEventListener("close", () => imagePreview.removeAttribute("src"));
const featurePalette = globalThis.MemoNexusFeaturePalette?.create({
  panel: $("featurePalette"),
  triggers: [$("featurePaletteToggle"), $("mobileFeaturePaletteToggle")].filter(Boolean),
  editor,
  getNoteId: () => currentId,
  beforeCommand: (controlId) => {
    if (!["syntaxGuideBtn", "calculatorLinkBtn"].includes(controlId) && rejectConflictEditing()) return false;
    if (isMobileWritingMode()) captureMobileEditorContext();
    if (controlId === "focusNoteTagBtn") {
      featurePalette.close();
      setMobileWritingMode(false);
    } else if (controlId === "aiSummarizeNoteBtn" || controlId === "aiSendSelectionBtn") {
      featurePalette.close();
    }
  }
});
if (syntaxGuideBtn && syntaxGuideDialog) syntaxGuideBtn.addEventListener("click", openSyntaxGuide);
focusNoteTagBtn?.addEventListener("click", focusNoteTagInput);
if (insertTableBtn) insertTableBtn.addEventListener("click", insertTableAtSelection);
if (importTableFileBtn) importTableFileBtn.addEventListener("pointerdown", prepareTableFileImport);
if (importTableFileBtn) importTableFileBtn.addEventListener("click", openTableFileImportPicker);
if (tableFileImportInput) tableFileImportInput.addEventListener("change", readTableFileImport);
if (tableFileImportInput) tableFileImportInput.addEventListener("cancel", () => {
  preparedTableFileImport = null;
  tableFileImportInput.value = "";
  setTableFileImportStatus("");
});
if (insertGeometryBtn) insertGeometryBtn.addEventListener("click", insertGeometryAtSelection);
if (insertChartBtn) insertChartBtn.addEventListener("click", insertChartAtSelection);
if (insertCalloutBtn) insertCalloutBtn.addEventListener("click", insertCalloutAtSelection);
if (toggleHighlightBtn) toggleHighlightBtn.addEventListener("click", toggleHighlightAtSelection);
if (insertImageBlockBtn) insertImageBlockBtn.addEventListener("click", () => {
  const note = currentNote();
  if (!note || note.deletedAt || !imageBlockInput) return;
  const range = currentEditorInsertRange();
  pendingImageInsertTarget = {
    memoId: note.id,
    start: range.start,
    end: range.end
  };
  if (range.fallback) setAttachmentStatus("カーソル位置を取得できないため、本文末尾へ挿入します。");
  imageBlockInput.click();
});
if (mobileAppMenu) {
  mobileAppMenu.addEventListener("click", (event) => {
    if (layoutMode === "mobile" && event.target.closest("button")) queueMicrotask(() => mobileAppMenu.removeAttribute("open"));
  });
}
if (mobileWritingDoneBtn) mobileWritingDoneBtn.addEventListener("click", () => setMobileWritingMode(false));
if (mobileCalloutTypeSelect && calloutTypeSelect) {
  mobileCalloutTypeSelect.addEventListener("change", () => {
    calloutTypeSelect.value = mobileCalloutTypeSelect.value;
  });
}
if (mobileWritingTools) {
  mobileWritingTools.addEventListener("pointerdown", (event) => {
    if (event.target.closest("summary,[data-mobile-editor-tool]")) captureMobileEditorContext();
  }, true);
  mobileWritingTools.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-mobile-editor-tool]");
    if (!trigger) return;
    event.preventDefault();
    runMobileEditorTool(trigger.dataset.mobileEditorTool);
  });
  mobileWritingTools.querySelectorAll("details").forEach((menu) => {
    menu.addEventListener("toggle", () => {
      if (menu.open) closeMobileWritingMenus(menu);
    });
  });
}
if (addExplanationBtn) addExplanationBtn.addEventListener("pointerdown", () => {
  pendingExplanationSelection = rememberEditorSelectionRange();
});
if (addExplanationBtn) addExplanationBtn.addEventListener("click", () => {
  openExplanationDialog(null, pendingExplanationSelection);
  pendingExplanationSelection = null;
});
if (explanationForm) explanationForm.addEventListener("submit", saveExplanationFromDialog);
if (closeExplanationDialogBtn) closeExplanationDialogBtn.addEventListener("click", () => explanationDialog.close());
if (cancelExplanationBtn) cancelExplanationBtn.addEventListener("click", () => explanationDialog.close());
if (explanationDialog) explanationDialog.addEventListener("close", () => { pendingExplanation = null; });
if (calculatorLinkBtn) calculatorLinkBtn.addEventListener("click", openCalculatorMemoFromSelection);
if (tableBlockEditors) {
  tableBlockEditors.addEventListener("compositionstart", handleTableEditorCompositionStart);
  tableBlockEditors.addEventListener("compositionend", handleTableEditorCompositionEnd);
  tableBlockEditors.addEventListener("input", handleTableEditorInput);
  tableBlockEditors.addEventListener("focusin", handleTableEditorFocus);
  tableBlockEditors.addEventListener("keydown", handleTableEditorKeydown);
  tableBlockEditors.addEventListener("click", handleTableAxisSelection);
  tableBlockEditors.addEventListener("click", handleTableEditorAction);
}
if (chartBlockEditors) {
  chartBlockEditors.addEventListener("input", handleChartEditorInput);
  chartBlockEditors.addEventListener("change", handleChartEditorChange);
  chartBlockEditors.addEventListener("click", handleChartEditorAction);
}
if (closeTableAxisDeleteBtn) closeTableAxisDeleteBtn.addEventListener("click", closeTableAxisDeleteDialog);
if (cancelTableAxisDeleteBtn) cancelTableAxisDeleteBtn.addEventListener("click", closeTableAxisDeleteDialog);
if (confirmTableAxisDeleteBtn) confirmTableAxisDeleteBtn.addEventListener("click", confirmTableAxisDeletion);
if (tableAxisDeleteDialog) tableAxisDeleteDialog.addEventListener("close", () => {
  const pending = pendingTableAxisDeletion;
  pendingTableAxisDeletion = null;
  if (pending?.restoreFocus && pending.trigger?.isConnected) pending.trigger.focus({ preventScroll: true });
});
if (closeTablePasteBtn) closeTablePasteBtn.addEventListener("click", () => closeTablePasteDialog());
if (cancelTablePasteBtn) cancelTablePasteBtn.addEventListener("click", () => closeTablePasteDialog());
if (confirmTablePasteBtn) confirmTablePasteBtn.addEventListener("click", insertPastedTable);
if (pasteTableAsImageBtn) pasteTableAsImageBtn.addEventListener("click", insertPastedImage);
if (pasteTableAsTextBtn) pasteTableAsTextBtn.addEventListener("click", insertPastedPlainText);
if (tablePasteDialog) {
  tablePasteDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeTablePasteDialog();
  });
  tablePasteDialog.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.target.closest("button") || confirmTablePasteBtn.hidden) return;
    event.preventDefault();
    if (pendingTablePaste?.detected.format === "html-mixed") return;
    insertPastedTable();
  });
  tablePasteDialog.addEventListener("close", () => {
    if (!pendingTablePaste) return;
    const pending = pendingTablePaste;
    pendingTablePaste = null;
    requestAnimationFrame(() => restoreTablePasteEditorContext(pending));
  });
}
if (closeSyntaxGuideBtn && syntaxGuideDialog) closeSyntaxGuideBtn.addEventListener("click", closeSyntaxGuide);
if (closeMermaidTemplateBtn && mermaidTemplateDialog) closeMermaidTemplateBtn.addEventListener("click", closeMermaidTemplateDetails);
if (mermaidTemplateDialog) mermaidTemplateDialog.addEventListener("close", () => {
  if (mermaidTemplateStatus) mermaidTemplateStatus.textContent = "";
  const trigger = mermaidTemplateTrigger;
  mermaidTemplateTrigger = null;
  if (trigger?.isConnected) trigger.focus({ preventScroll: true });
});
if (syntaxGuideDialog) syntaxGuideDialog.addEventListener("close", () => {
  if (syntaxGuideBtn) syntaxGuideBtn.setAttribute("aria-expanded", "false");
});

todayBtn.addEventListener("click", async () => {
  notes = await getAllNotes();
  const note = getTodayNote() || await createNote(todayTitle(), `# ${todayTitle()}\n\n`);
  openNote(note.id);
});

backupBtn.addEventListener("click", downloadMarkdownZip);
if (undoBtn) {
  undoBtn.addEventListener("click", undoLastEdit);
  redoBtn?.addEventListener("click", redoLastEdit);
}
settingsBtn.addEventListener("click", () => {
  openSettingsDialog().catch((error) => {
    console.error("Settings dialog failed", error);
    alert(`設定を開けませんでした: ${error.message}`);
  });
});
closeSettingsBtn.addEventListener("click", () => {
  aiSettingsSessionId += 1;
  aiConnectionRequestId += 1;
  aiConnectionAbortController?.abort();
  aiConnectionAbortController = null;
  settingsDialog.close();
});
settingsDialog.addEventListener("close", resetLogoAnimationSettingsPreview);
webClipperSettingsDetails?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-web-clipper-copy]");
  if (!button) return;
  copyWebClipperSetting(button.dataset.webClipperCopy, button);
});
if (themeSelect) {
  themeSelect.addEventListener("change", () => saveTheme(themeSelect.value));
}
if (imageBlockSizeSelect) {
  imageBlockSizeSelect.addEventListener("change", () => saveImageBlockSize(imageBlockSizeSelect.value));
}
logoAnimationCards?.addEventListener("change", (event) => {
  const radio = event.target.closest(".logo-animation-card-radio");
  if (radio?.checked) selectLogoAnimationSetting(radio.value);
});
logoAnimationCards?.addEventListener("click", (event) => {
  const previewButton = event.target.closest("[data-logo-animation-preview]");
  if (previewButton) previewLogoAnimation(previewButton.dataset.logoAnimationPreview);
});
resetLogoAnimationBtn?.addEventListener("click", resetLogoAnimationToDefault);
applyLogoAnimationBtn?.addEventListener("click", saveLogoAnimationSetting);
if (memoNexusLogo) {
  memoNexusLogo.addEventListener("click", () => {
    const reflectedSetting = logoAnimationController.getSetting();
    logoAnimationController.play(reflectedSetting, { scheduleAmbientAfter: reflectedSetting === logoAnimationSetting && !settingsDialog.open });
  });
  memoNexusLogo.addEventListener("animationend", (event) => {
    if (event.target === memoNexusLogo && event.animationName === "memo-nexus-logo-cycle") logoAnimationController.finish();
  });
}
[
  globalTitleFontSelect,
  globalTitleFontSizeSelect,
  globalBodyFontSelect,
  globalBodyFontSizeSelect,
  globalHeadingFontSelect,
  globalCodeFontSelect,
  globalCodeFontSizeSelect,
  noteTitleFontSelect,
  noteTitleFontSizeSelect,
  noteBodyFontSelect,
  noteBodyFontSizeSelect,
  noteHeadingFontSelect,
  noteCodeFontSelect,
  noteCodeFontSizeSelect
].forEach((select) => select?.addEventListener("change", (event) => {
  syncFontSelectDisplay(event.currentTarget);
  updateFontSettingsPreview();
}));
if (noteFontOverrideEnabled) {
  noteFontOverrideEnabled.addEventListener("change", () => {
    noteFontSettingsGroup.disabled = !noteFontOverrideEnabled.checked;
    renderFontRecommendationDestination();
    updateFontSettingsPreview();
  });
}
if (fontRecommendationForm) {
  fontRecommendationForm.addEventListener("submit", renderFontRecommendations);
  fontRecommendationForm.addEventListener("change", handleFontRecommendationAnswerChange);
}
fontCompareButtons.forEach((button) => button.addEventListener("click", openFontComparison));
if (useReceivedFontBtn) useReceivedFontBtn.addEventListener("click", applyPendingFontSelectionToDraft);
if (cancelReceivedFontBtn) cancelReceivedFontBtn.addEventListener("click", discardPendingFontSelection);
if (saveFontSettingsBtn) {
  saveFontSettingsBtn.addEventListener("click", () => {
    saveFontSettings().catch((error) => {
      console.error("Font settings save failed", error);
      fontSettingsStatus.textContent = `フォント設定を保存できませんでした: ${error.message || error}`;
    });
  });
}
if (resetFontSettingsBtn) {
  resetFontSettingsBtn.addEventListener("click", () => {
    resetFontSettings().catch((error) => {
      console.error("Font settings reset failed", error);
      fontSettingsStatus.textContent = `フォント設定を初期化できませんでした: ${error.message || error}`;
    });
  });
}
if (aiRobotBtn) aiRobotBtn.addEventListener("click", () => {
  if (aiAssistantState.panelOpen) setAiPanelOpen(false);
  else if (!contextPanelOpen && contextPanelTab === "ai") openAiAssistant({ resume: true });
  else openAiAssistant();
});
if (closeAiPanelBtn) closeAiPanelBtn.addEventListener("click", () => setAiPanelOpen(false));
if (aiBackdrop) aiBackdrop.addEventListener("click", () => setAiPanelOpen(false));
if (aiEnabledInput) aiEnabledInput.addEventListener("change", () => {
  aiSettingsDraft = { ...readAiSettingsForm(), enabled: aiEnabledInput.checked };
});
if (aiProviderSelect) aiProviderSelect.addEventListener("change", () => {
  if (aiAssistantState.generation === AI_GENERATION_STATES.STREAMING) {
    aiProviderSelect.value = aiSettingsDraft.provider;
    return;
  }
  aiSettingsDraft = withAiProviderSettings(aiSettingsDraft, aiProviderSelect.value);
  aiModels = [];
  aiModelsEndpoint = "";
  aiVerifiedModelId = "";
  aiDraftConnection = AI_CONNECTION_STATES.UNCHECKED;
  aiDraftConnectionMessage = "";
  renderAiSettings();
});
if (aiBaseUrlInput) aiBaseUrlInput.addEventListener("input", () => {
  aiExternalUrlWarning.hidden = isLoopbackBaseUrl(aiBaseUrlInput.value);
  aiSettingsDraft = readAiSettingsForm();
});
if (aiGeminiApiKeyInput) aiGeminiApiKeyInput.addEventListener("input", () => {
  aiSettingsDraft = readAiSettingsForm();
  aiConnectionRequestId += 1;
  aiConnectionAbortController?.abort();
  aiConnectionAbortController = null;
  aiModelsEndpoint = "";
  aiVerifiedModelId = "";
  aiDraftConnection = AI_CONNECTION_STATES.UNCHECKED;
  aiDraftConnectionMessage = "APIキーを変更しました。接続確認を行ってください。";
  renderAiSettings();
});
if (aiModelSelect) aiModelSelect.addEventListener("change", () => {
  aiSettingsDraft = readAiSettingsForm();
  if (aiSettingsDraft.provider === "gemini") {
    aiVerifiedModelId = "";
    aiDraftConnection = AI_CONNECTION_STATES.UNCHECKED;
    aiDraftConnectionMessage = "モデルを変更しました。選択モデルで接続確認を行ってください。";
    renderAiSettings();
  }
});
if (aiTimeoutInput) aiTimeoutInput.addEventListener("input", () => {
  aiSettingsDraft = readAiSettingsForm();
});
if (aiSystemInstructionInput) aiSystemInstructionInput.addEventListener("input", () => {
  aiSettingsDraft = readAiSettingsForm();
});
if (aiCheckConnectionBtn) aiCheckConnectionBtn.addEventListener("click", () => checkAiConnection());
if (aiRefreshModelsBtn) aiRefreshModelsBtn.addEventListener("click", () => checkAiConnection());
if (aiSaveSettingsBtn) aiSaveSettingsBtn.addEventListener("click", saveAiSettings);
if (aiPurposeSelect) aiPurposeSelect.addEventListener("change", renderAiUi);
if (aiTargetSelect) aiTargetSelect.addEventListener("change", () => setAiReferenceMode(aiTargetSelect.value));
if (aiClearReferenceBtn) aiClearReferenceBtn.addEventListener("click", () => setAiReferenceMode(AI_REFERENCE_MODES.NONE));
if (aiSpecifiedNoteSearch) aiSpecifiedNoteSearch.addEventListener("input", renderAiSpecifiedNoteList);
if (aiCollectionSearch) aiCollectionSearch.addEventListener("input", renderAiCollectionList);
if (aiSummarizeNoteBtn) aiSummarizeNoteBtn.addEventListener("click", () => {
  openAiAssistant({ mode: AI_REFERENCE_MODES.CURRENT_NOTE, purpose: "summarize", prompt: "このメモを要約してください。" });
});
if (aiSendSelectionBtn) aiSendSelectionBtn.addEventListener("click", () => {
  openAiAssistant({ mode: AI_REFERENCE_MODES.SELECTED_TEXT, purpose: "question", prompt: "選択した文章について" });
});
if (aiSendBtn) aiSendBtn.addEventListener("click", () => {
  startAiGeneration().catch((error) => {
    console.error("AI generation failed", error);
    aiAssistantState.error = "メモの保存またはAI生成を開始できませんでした。";
    aiAssistantState.generation = AI_GENERATION_STATES.ERROR;
    renderAiUi();
  });
});
if (aiStopBtn) aiStopBtn.addEventListener("click", stopAiGeneration);
if (aiCopyBtn) aiCopyBtn.addEventListener("click", copyAiAnswer);
if (aiAppendBtn) aiAppendBtn.addEventListener("click", () => appendAiAnswerToCurrentNote());
if (aiSaveNewBtn) aiSaveNewBtn.addEventListener("click", () => {
  saveAiAnswerAsNewNote().catch((error) => {
    console.error("AI answer note save failed", error);
    aiGenerationStatus.textContent = "AI回答を新規メモとして保存できませんでした。";
  });
});
if (collectionSortSelect) {
  collectionSortSelect.addEventListener("change", () => saveCollectionSortOrder(collectionSortSelect.value));
}
if (deleteBtn) {
  deleteBtn.addEventListener("click", () => {
    void deleteCurrentNote().catch(showCollectionError);
  });
}
if (popoutMemoBtn) popoutMemoBtn.addEventListener("click", openMemoPopout);
if (popoutBackBtn) popoutBackBtn.addEventListener("click", returnFromPopout);
if (popoutUnavailableBackBtn) popoutUnavailableBackBtn.addEventListener("click", returnFromPopout);
if (loadMemoSyncBtn) loadMemoSyncBtn.addEventListener("click", loadPendingMemoSync);
if (settingsImportAiBtn && importAiInput) {
  settingsImportAiBtn.addEventListener("click", () => importAiInput.click());
  importAiInput.addEventListener("change", async () => {
    const [file] = importAiInput.files || [];
    if (!file) return;

    try {
      await importAiNewsFile(file);
    } catch (error) {
      alert(`Import failed: ${error.message}`);
    } finally {
      importAiInput.value = "";
    }
  });
}
if (settingsImportMarkdownZipBtn && importMarkdownZipInput) {
  settingsImportMarkdownZipBtn.addEventListener("click", () => importMarkdownZipInput.click());
  importMarkdownZipInput.addEventListener("change", async () => {
    const [file] = importMarkdownZipInput.files || [];
    if (!file) return;
    try {
      if (activeBackupPreview) return;
      const completed = await importMarkdownZip(file);
      if (completed) settingsDialog.close();
    } catch (error) {
      if (backupImportStatus) backupImportStatus.textContent = `バックアップ／Markdown ZIPの取り込みに失敗しました: ${error.message || error}`;
      setSaveStatusNotice("ZIPの取り込みを中止しました");
    } finally {
      importMarkdownZipInput.value = "";
      cancelBackupReadBtn.hidden = true;
    }
  });
}
cancelBackupReadBtn?.addEventListener("click", () => {
  backupImportSession += 1;
  cancelBackupReadBtn.hidden = true;
  if (backupImportStatus) backupImportStatus.textContent = "ZIPの読み込みをキャンセルしました。";
});
backupPreviewDialog?.addEventListener("cancel", (event) => {
  if (activeBackupPreview?.busy) { event.preventDefault(); return; }
  activeBackupPreview = null;
  backupImportSession += 1;
});
backupPreviewDialog?.addEventListener("close", () => {
  if (activeBackupPreview?.busy) return;
  if (!backupPreviewDialog.open && activeBackupPreview) {
    activeBackupPreview = null;
    backupImportSession += 1;
  }
  settingsImportMarkdownZipBtn?.focus();
});
cancelBackupPreviewBtn?.addEventListener("click", () => {
  if (activeBackupPreview?.busy) return;
  activeBackupPreview = null;
  backupImportSession += 1;
  backupPreviewDialog.close();
});
confirmBackupPreviewBtn?.addEventListener("click", async () => {
  const preview = activeBackupPreview;
  if (!preview || preview.busy || preview.committed || !preview.plan?.hasChanges) return;
  preview.busy = true;
  confirmBackupPreviewBtn.disabled = true;
  cancelBackupPreviewBtn.disabled = true;
  backupPreviewStatus.textContent = "保存中です…";
  try {
    const report = await applyPortableBackupImport(preview.plan);
    preview.committed = true;
    preview.imported = null;
    preview.plan = null;
    confirmBackupPreviewBtn.hidden = true;
    cancelBackupPreviewBtn.textContent = "閉じる";
    const result = portableBackupResultText(report);
    backupPreviewStatus.textContent = report.refreshError
      ? `${result} 画面の更新に失敗しました。保存は完了しています。ページを再読み込みして確認してください。`
      : result;
    if (backupImportStatus) backupImportStatus.textContent = backupPreviewStatus.textContent;
    setSaveStatusNotice(report.refreshError ? "バックアップは保存済みです。画面を再読み込みしてください" : "バックアップを取り込みました");
  } catch (error) {
    if (error.code === "BACKUP_PREVIEW_STALE" || error.code === "NOTE_PERMANENTLY_DELETED") {
      backupPreviewStatus.textContent = "確認後にデータが変更されたため、取り込み内容を再確認してください。";
      try {
        preview.plan = await createPortableBackupPlan(preview.imported, preview.plan.source.fileName);
        renderPortableBackupPreview(preview.plan);
      } catch (refreshError) {
        backupPreviewStatus.textContent = `再確認できませんでした: ${refreshError.message || refreshError}`;
        preview.plan = null;
      }
    } else {
      backupPreviewStatus.textContent = `保存に失敗したため取り込みを中止しました: ${error.message || error}`;
      setSaveStatusNotice("バックアップの保存に失敗しました");
    }
  } finally {
    preview.busy = false;
    cancelBackupPreviewBtn.disabled = false;
    if (!preview.committed && preview.plan) confirmBackupPreviewBtn.disabled = !preview.plan.hasChanges;
  }
});
if (settingsPasteJsonBtn && jsonImportDialog) {
  settingsPasteJsonBtn.addEventListener("click", () => {
    settingsDialog.close();
    openJsonImportDialog();
  });
  closeJsonImportBtn.addEventListener("click", closeJsonImportDialog);
  cancelJsonImportBtn.addEventListener("click", closeJsonImportDialog);
  runJsonImportBtn.addEventListener("click", importPastedItNewsJson);
}
if (settingsBackupBtn) {
  settingsBackupBtn.addEventListener("click", downloadMarkdownZip);
}
if (reloadAppBtn) {
  reloadAppBtn.addEventListener("click", () => location.reload());
}

linkStatsBtn.addEventListener("click", () => toggleLinkStats());

graphBtn.addEventListener("click", () => {
  graphDialog.showModal();
  drawGraph();
});

closeGraphBtn.addEventListener("click", () => graphDialog.close());
relatedToggleBtn.addEventListener("click", () => setRelatedDrawerOpen(!isRelatedDrawerOpen()));
closeRelatedPanelBtn.addEventListener("click", () => setRelatedDrawerOpen(false));
relatedBackdrop.addEventListener("click", () => setRelatedDrawerOpen(false));
searchInput.addEventListener("input", renderList);
noteTagForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  submitCurrentNoteTagSelection();
});
noteTagInput?.addEventListener("input", () => {
  setNoteTagStatus("");
  renderNoteTagOptions();
});
noteTagInput?.addEventListener("focus", renderNoteTagOptions);
noteTagInput?.addEventListener("keydown", (event) => {
  if (event.key === "Escape") hideNoteTagOptions();
});
document.addEventListener("pointerdown", (event) => {
  if (noteTagEditor && !noteTagEditor.contains(event.target)) hideNoteTagOptions();
});
titleInput.addEventListener("beforeinput", captureUndoSnapshot);
editor.addEventListener("beforeinput", captureUndoSnapshot);
titleInput.addEventListener("compositionstart", () => {
  rememberCompositionUndoSnapshot(currentId, "title");
  titleCompositionNoteId = currentId;
  renderSaveStatus();
  globalThis.MemoNexusTypingDerivedUiScheduler?.beginComposition(titleCompositionNoteId);
});
titleInput.addEventListener("compositionend", () => {
  const noteId = titleCompositionNoteId;
  titleCompositionNoteId = null;
  globalThis.MemoNexusTypingDerivedUiScheduler?.endComposition(noteId);
  finishNoteEditorComposition(noteId);
});
editor.addEventListener("beforeinput", resetEditorCaretIdle);
editor.addEventListener("focus", () => {
  resetEditorCaretIdle();
  if (!suppressMobileWritingModeFocus && canStartMobileWritingMode()) setMobileWritingMode(true);
});
editor.addEventListener("blur", stopEditorCaretAnimation);
editor.addEventListener("keydown", resetEditorCaretIdle);
editor.addEventListener("pointerdown", resetEditorCaretIdle);
editor.addEventListener("touchstart", resetEditorCaretIdle, { passive: true });
editor.addEventListener("scroll", resetEditorCaretIdle, { passive: true });
editor.addEventListener("compositionstart", () => {
  rememberCompositionUndoSnapshot(currentId, "body");
  editorCompositionNoteId = currentId;
  renderSaveStatus();
  globalThis.MemoNexusTypingDerivedUiScheduler?.beginComposition(editorCompositionNoteId);
  editorCaretCompositionActive = true;
  stopEditorCaretAnimation();
});
editor.addEventListener("compositionend", () => {
  const noteId = editorCompositionNoteId;
  editorCompositionNoteId = null;
  globalThis.MemoNexusTypingDerivedUiScheduler?.endComposition(noteId);
  editorCaretCompositionActive = false;
  resetEditorCaretIdle();
  finishNoteEditorComposition(noteId);
});
editor.addEventListener("paste", resetEditorCaretIdle);
editor.addEventListener("paste", handleEditorPaste);
editor.addEventListener("dragover", (event) => {
  if (editorDropHasFiles(event)) event.preventDefault();
});
editor.addEventListener("drop", handleEditorAttachmentDrop);
titleInput.addEventListener("input", handleTitleTypingInput);
titleInput.addEventListener("input", invalidateAiTextSelectionOnEdit);
editor.addEventListener("input", handleEditorTypingInput);
editor.addEventListener("input", invalidateAiTextSelectionOnEdit);
editor.addEventListener("select", rememberEditorSelectionRange);
for (const type of ["select", "keyup", "pointerup", "touchend"]) {
  editor.addEventListener(type, rememberAiTextSelection);
}
editor.addEventListener("select", () => {
  resetEditorCaretIdle();
  updateAiTargetPreview();
});
textStatsBtn?.addEventListener("click", () => setTextStatsOpen(textStatsPopover.hidden));
closeTextStatsBtn?.addEventListener("click", () => setTextStatsOpen(false));
browserSaveStatusBtn?.addEventListener("click", () => setSaveStatusPopoverOpen("browser", browserSavePopover.hidden));
localSaveStatusBtn?.addEventListener("click", () => setSaveStatusPopoverOpen("local", localSavePopover.hidden));
combinedSaveStatusBtn?.addEventListener("click", () => setSaveStatusPopoverOpen("combined", combinedSavePopover.hidden));
document.querySelectorAll("[data-close-status-popover]").forEach((button) => button.addEventListener("click", () => setSaveStatusPopoverOpen("", false)));
document.addEventListener("pointerdown", (event) => {
  if (!textStatsPopover?.hidden && !document.querySelector(".note-meta-actions")?.contains(event.target)) setTextStatsOpen(false);
  if (![browserSavePopover, localSavePopover, combinedSavePopover].every((popover) => popover?.hidden) && !document.querySelector(".save-status-actions")?.contains(event.target)) setSaveStatusPopoverOpen("", false);
});
localSavePopover?.addEventListener("click", (event) => {
  if (!event.target.closest("[data-open-local-settings]")) return;
  setSaveStatusPopoverOpen("", false);
  openSettingsDialog().catch((error) => console.error("Local save settings failed", error));
});
if (localSaveEnabled) localSaveEnabled.addEventListener("change", () => setLocalSaveEnabled(localSaveEnabled.checked).catch((error) => setLocalSaveState("error", { errorMessage: error.message || String(error) })));
if (selectLocalFolderBtn) selectLocalFolderBtn.addEventListener("click", () => selectLocalSaveFolder());
if (reconnectLocalFolderBtn) reconnectLocalFolderBtn.addEventListener("click", () => reconnectLocalSaveFolder());
function handleManualLocalSave() {
  if (!localSaveSettings.enabled || !localDirectoryHandle) {
    void openSettingsDialog().catch((error) => console.error("Local save settings failed", error));
    return;
  }
  void saveLocalWorkspaceNow("manual").catch((error) => {
    localFolderStatus.textContent = `ローカル保存に失敗しました: ${error.message || error}`;
  });
}
if (saveLocalNowBtn) saveLocalNowBtn.addEventListener("click", handleManualLocalSave);
if (saveLocalQuickBtn) saveLocalQuickBtn.addEventListener("click", handleManualLocalSave);
if (rescanLocalMarkdownBtn) rescanLocalMarkdownBtn.addEventListener("click", () => {
  void scanExternalLocalMarkdownAfterSaves({ reason: "manual-before-scan" }).catch((error) => {
    localFolderStatus.textContent = `再スキャンに失敗しました: ${error.message || error}`;
  });
});
if (restoreFromLocalBtn) restoreFromLocalBtn.addEventListener("click", () => restoreFromLocalFolder().catch((error) => {
  localFolderStatus.textContent = `復元に失敗しました: ${error.message || error}`;
}));
if (disconnectLocalFolderBtn) disconnectLocalFolderBtn.addEventListener("click", () => disconnectLocalSaveFolder());
localScanResults?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-local-candidate][data-local-action]");
  if (!button) return;
  applyLocalCandidate(Number(button.dataset.localCandidate), button.dataset.localAction).catch((error) => {
    localFolderStatus.textContent = `処理に失敗しました: ${error.message || error}`;
  });
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && (!textStatsPopover?.hidden || ![browserSavePopover, localSavePopover, combinedSavePopover].every((popover) => popover?.hidden))) {
    event.preventDefault();
    setTextStatsOpen(false);
    setSaveStatusPopoverOpen("", false);
  }
});
editorCaretAnimationEnabled?.addEventListener("change", saveEditorCaretAnimationSettings);
editorCaretAnimationDelay?.addEventListener("change", saveEditorCaretAnimationSettings);
editorCaretAnimationReducedMotion?.addEventListener("change", saveEditorCaretAnimationSettings);
editorCaretAnimation?.addEventListener("animationend", finishEditorCaretAnimation);
window.addEventListener("resize", () => {
  stopEditorCaretAnimation();
  if (!isPopoutWindow) {
    syncLayoutMode();
    renderSaveStatus();
  }
  savePopoutWindowOptions();
});
window.addEventListener("beforeunload", () => {
  stopEditorCaretAnimation();
  savePopoutWindowOptions();
  memoSyncChannel?.close();
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".collection-popup-menu,.collection-more,.collection-memo-more,#collectionAddMenuBtn")) closeCollectionMenus();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.body.classList.contains("report-preview-mode") && !document.querySelector("dialog[open]") && !activeChartTooltip) {
    event.preventDefault();
    closeReportPreview();
    return;
  }
  if (event.key === "Escape" && pendingTableChart && !document.querySelector("dialog[open]") && !activeChartTooltip) {
    event.preventDefault();
    cancelTableChartDraft();
    return;
  }
  if (event.key === "Escape" && !document.querySelector("dialog[open]") && closeLayoutOverlays()) {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape" && aiAssistantState.panelOpen && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    setAiPanelOpen(false);
    return;
  }
  if (event.key === "Escape" && isRelatedDrawerOpen() && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    setRelatedDrawerOpen(false);
    return;
  }
  if (event.key === "Escape" && contextPanelOpen && contextPanelTab === "collection" && !collectionMoveDialog.open) {
    setContextPanelOpen(false);
    return;
  }
  if (!collectionTree.contains(document.activeElement)) return;
  const visible = getVisibleMemoIds(false);
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
    event.preventDefault();
    visible.forEach((id) => selectedMemoIds.add(id));
    renderCollectionExplorer();
  } else if (event.key === "Delete" && selectedMemoIds.size) {
    event.preventDefault();
    moveMemosToTrash([...selectedMemoIds]).catch(showCollectionError);
  }
});
window.addEventListener("pagehide", () => {
  globalThis.MemoNexusTypingDerivedUiScheduler?.cancelAll();
  if (typingPerformanceEnabled) typingPerformance.discardTransient();
  stopAiGeneration();
  cleanupAttachmentObjectUrls();
  applyCurrentEditorDraft(currentNote());
  forceFlushDraftMirror();
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    scheduledSaveNoteId = null;
    saveCurrentNote().catch((error) => console.error("Page hide save failed", error));
  }
});
document.addEventListener("visibilitychange", () => {
  logoAnimationController.handleVisibilityChange(document.visibilityState !== "hidden");
  if (document.visibilityState === "hidden") {
    logoAnimationPreviewManager.stop();
    stopEditorCaretAnimation();
    applyCurrentEditorDraft(currentNote());
    forceFlushDraftMirror();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      scheduledSaveNoteId = null;
      saveCurrentNote().catch((error) => console.error("Hidden page save failed", error));
    }
  } else if (settingsDialog.open) {
    applyLogoAnimationSetting(logoAnimationSettingsSession.getState().selected);
  }
});
document.addEventListener("selectionchange", () => {
  if (document.activeElement === editor) {
    resetEditorCaretIdle();
    rememberEditorSelectionRange();
  }
});
document.addEventListener("pointerdown", () => {
  if (document.activeElement === editor) resetEditorCaretIdle();
}, { passive: true });
window.addEventListener("scroll", () => {
  if (document.activeElement === editor) resetEditorCaretIdle();
}, { passive: true, capture: true });
