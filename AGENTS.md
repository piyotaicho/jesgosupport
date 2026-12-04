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

- 実装は [newProcessor.ts](C:/mohyama/Documents/dev-local/jesgosupport/src/utils/newProcessor.ts) を中心に、`compile()`互換を維持したままWorker実行へ移行した。
- `Processor`へ以下を追加:
  - `exportCompiledPayload()` / `importCompiledPayload()`
  - `run(content, shouldStop?)`（協調停止フラグ対応）
- Worker実体は [processorWorker.ts](C:/mohyama/Documents/dev-local/jesgosupport/src/utils/processorWorker.ts) に分離し、`run/stop`メッセージで `progress/result/error/complete` を返す。
- メイン側制御は [workerProcessor.ts](C:/mohyama/Documents/dev-local/jesgosupport/src/utils/workerProcessor.ts) で実装し、`run()/stop()/terminate()` と callbackで進捗・結果を受け取る。
- `postMessage`送信時の `DataCloneError` 対策として、実行入力は JSON正規化（`JSON.parse(JSON.stringify(...))`）して送る。
- UI側は [ControlBar.vue](C:/mohyama/Documents/dev-local/jesgosupport/src/components/ControlBar.vue) で一括実行時にWorker経路を使う。比較用の逐次実行（verbose-run）は維持。

## プラグインのWorker化対応（要約）

- 対象は [runtime-common.ts](C:/mohyama/Documents/dev-local/jesgosupport/jesgo-plugin/src/runtime-common.ts) の共通`handler()`。
- プラグイン実行は `Processor.exportCompiledPayload()` + `WorkerProcessor` で一括実行し、結果は既存CSV/エラー蓄積へ合流。
- ダイアログ側へは進捗バー更新・途中結果通知（`CustomEvent('jesgo-support-runtime')`）を実装。
- 単一ファイル配布要件のため、Workerは外部chunkにせず Blob起動に統一。
- `import.meta.url`再import方式は廃止。webpackで一時Workerエントリを生成し、出力JSをメインバンドルへ埋め込んだ後に一時アセットを削除する方式へ変更（[webpack.config.cjs](C:/mohyama/Documents/dev-local/jesgosupport/jesgo-plugin/webpack.config.cjs)）。

## その他（要約）

- ビルド系:
  - [webpack.config.cjs](C:/mohyama/Documents/dev-local/jesgosupport/jesgo-plugin/webpack.config.cjs) を `mode` 条件分岐化し、productionで最適化・minifyを有効化。
  - Worker埋め込み文字列はbase64化し、minifierの文字列パース崩れを回避。
  - `terser-webpack-plugin` を導入し、productionで `module/toplevel` 圧縮を有効化。
- JSON圧縮:
  - [json-string-loader.cjs](C:/mohyama/Documents/dev-local/jesgosupport/jesgo-plugin/build/json-string-loader.cjs) を追加。
  - production時のみ JSON文字列を `lz-string` で圧縮同梱し、実行時に復元。
- 検証済み結果:
  - `yarn plugin:build` / `yarn plugin:build.production` 成功。
  - production成果物は主要ファイルすべて1MB未満（`jesgo-supporttool-runtime.js` 約770KB）。
- 補足:
  - [runtime-test.html](C:/mohyama/Documents/dev-local/jesgosupport/jesgo-plugin/test/runtime-test.html) のAPI mockは維持（ローカルJSON読込・逐次getter再現）。

