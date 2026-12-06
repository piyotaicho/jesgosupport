# このプロジェクトについて

とある仕様のJSONデーター(```{ "type": "array", "items": { "type": "object" }}```) に対してCSVへの変換などを行うスクリプトエンジンです。

スクリプトは、ブロックを逐次実行する仕様で前方へのジャンプは無限ループ回避のために行わない仕様です。

スクリプトの機能はすべて src/components/newProcessor.ts にあります。

# 改善したい部分
## 現状

原則として ソースJSON をトランスパイルして 1ステップずつ対応する関数のjavascript文字列を生成して、実行ユニットで Function オブジェクトを生成して実行しています。

ブラウザのスロットリングとsetTimeoutを使うことによるパフォーマンスの低下が問題になっています。

このスクリプトエンジンはブラウザ上でのwebアプリケーションと、pure javascriptで記載された単一ファイルで記載され、Blobでのimportを使ってプラグインの一部としても利用されます。

## 変更の希望

- コンパイラで、webWorker のソースを生成して、実行ユニットではソースから webWorker を生成して、データを1オブジェクトずつもしくは全て渡して非同期実行して結果を取得するように構成しなおしたい。
- メインスレッドから、webWorker中の実行ループを途中で停止できるようなインスタンスを用意する。
- メインスレッド側がwebWorker側の進捗を確認できるようなインスタンスを用意する。
- 結果の受け取りはできればwebWorkerの進捗が進む間も確認したいので、メインスレッド側のfunctionをコールバックで呼ぶなどして実現しても構わない
- 最終環境では別ファイルとしての webWorker ソースを持つことができない、Blob urlが前提となる。サーバーがExpress.jsで、現状上記のimportが問題なく動作しているので動作は期待できる。

# プラグインとしての動作について

この newProcessor 部分は、jesgo-plugin/src以下の多くで利用されます。( jesgo-plugin/src/jesgo-support-runtime* )
viteではimportで動作するプラグインをうまく生成できないため、ここだけwebpackを利用しています。

実際の呼び出しは、DBからスクリプトを取得してBlob URLでimportしていますが、テストではdist/hoge.jsをロードしています。(refer: src/test/runtime-test.html )

複数のJSファイルにすることはできません。

# 重要な指定

作業に関するスクリプトの評価や、検討事項、変更の要旨を AGENTS.md の # WORK 以降に追加してください。

# WORK

## ProcessorのWorker化（要約）

- [newProcessor.ts](C:/mohyama/Documents/dev-local/jesgosupport/src/utils/newProcessor.ts) を中核に、`compile()`互換を維持したままWorker実行へ移行。
- `Processor` に `exportCompiledPayload()` / `importCompiledPayload()` と `run(content, shouldStop?)`（協調停止）を追加。
- [processorWorker.ts](C:/mohyama/Documents/dev-local/jesgosupport/src/utils/processorWorker.ts) をWorker実体として分離し、`run/stop/throttle` を受信。`progress` と `result(集約: results/errors)`、`complete` を送信。
- [workerProcessor.ts](C:/mohyama/Documents/dev-local/jesgosupport/src/utils/workerProcessor.ts) をメイン側ラッパーとして実装し、`run()/stop()/terminate()`・コールバック・ページ可視状態連動の `throttle` 制御を提供。
- スロットリング対策として、Worker側は抑止中に `progress` を最新1件保持、`results/errors` を蓄積し、復帰後に少量バッチで通知。
- `postMessage` の `DataCloneError` 回避として、実行入力は JSON正規化して送信。
- `verbose-run` も含めWebApp実行経路をWorkerへ統一し、`run(..., verbose)` 指定でWorker内ログ出力を切替。

## プラグインのWorker化対応（要約）

- 対象は [runtime-common.ts](C:/mohyama/Documents/dev-local/jesgosupport/jesgo-plugin/src/runtime-common.ts) の共通 `handler()`。
- プラグイン実行は `Processor.exportCompiledPayload()` + Workerラッパーで一括処理し、既存CSV/エラー蓄積ロジックへ合流。
- ダイアログ側の進捗表示・途中結果通知（`CustomEvent('jesgo-support-runtime')`）をWorker経路へ接続。
- WebApp側と同等に、`throttle` 制御・`progress` / `result(集約)` / `complete` 受信・`verbose` 引数転送を反映。
- 単一ファイル配布要件に合わせ、WorkerはBlob起動を継続（外部chunk化しない）。
- `import.meta.url` 再import方式は廃止し、webpackで一時Workerエントリ生成→メインバンドル埋め込み→一時アセット削除へ変更（[webpack.config.cjs](C:/mohyama/Documents/dev-local/jesgosupport/jesgo-plugin/webpack.config.cjs)）。

## その他（要約）

- メッセージ/進捗運用:
  - スロットリング対策として `throttle` 制御を導入（`visibilitychange` / `freeze` / `resume` / `pageshow` 連動）。
  - 通知は `progress`（最新進捗）・`result`（results/errors 集約）・`complete` を基本イベントとし、登録漏れ対策として受信側で型検証と正規化を実装。
- UI側実行経路:
  - [ControlBar.vue](C:/mohyama/Documents/dev-local/jesgosupport/src/components/ControlBar.vue) は通常/verbose ともWorker経路に統一。
  - 進捗表示は `progress.completed` を直接反映し、開始/終了時のカウンタ初期化を整備。
- JSONPath互換:
  - [utilities.ts](C:/mohyama/Documents/dev-local/jesgosupport/src/utils/utilities.ts) の `parseJesgo` に root 形状フォールバックを追加。
  - `$.[0]/$[0]` 指定で入力が単体オブジェクトの場合は `$.` を再試行、`$.` 指定で入力が配列の場合は `$[*].` を再試行。
- ビルド/配布:
  - [webpack.config.cjs](C:/mohyama/Documents/dev-local/jesgosupport/jesgo-plugin/webpack.config.cjs) を `mode` 条件分岐化、production最適化・minifyを有効化。
  - Worker埋め込み文字列のbase64化、`terser-webpack-plugin` 導入、[json-string-loader.cjs](C:/mohyama/Documents/dev-local/jesgosupport/jesgo-plugin/build/json-string-loader.cjs) + `lz-string` によるproduction時JSON圧縮を実施。
  - [runtime-test.html](C:/mohyama/Documents/dev-local/jesgosupport/jesgo-plugin/test/runtime-test.html) のAPI mock（ローカルJSON読込・逐次getter再現）は維持。
- 検証:
  - `yarn build` / `yarn plugin:build` / `yarn plugin:build.production` で継続的にビルド確認済み。

