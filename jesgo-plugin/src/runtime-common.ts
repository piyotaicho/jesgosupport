// ランタイム共通部分
import { getterPluginArgument, pulledDocument, updateDocument, setterPluginArgument } from './types'
import { showModalDialog, createElementFromHtml } from './modal-dialog'
import { unparse as papaUnparse } from 'papaparse'
import { Processor, processorVersion, compiledProcessorPayload } from '../../src/utils/newProcessor'
import { LogicRuleSet, configObject, fileRuleSetV1, processorOutput } from '../../src/utils/types'
import { parseJesgo, queryDocument, userDownload } from '../../src/utils/utilities'

export const runtimeVersion = '1.2.1'
export const runtimeCredit = `Version ${runtimeVersion}(${processorVersion}) Copyright &copy; 2023-2026 by P4mohnet`
const pluginRuntimeEventName = 'jesgo-support-runtime'

type runtimeEventPayload = {
  type: 'progress' | 'result' | 'error' | 'complete'
  [key: string]: unknown
}

export type WorkerProgress = {
  completed: number
  total: number
  index: number
  hash: string
  stopped: boolean
}

type WorkerProcessorCallbacks = {
  onProgress?: (progress: WorkerProgress) => void
  onResult?: (index: number, document: pulledDocument, result: processorOutput) => void
  onError?: (index: number, error: Error) => void
}

type WorkerProcessorMessage =
  | { type: 'progress', progress: WorkerProgress }
  | {
    type: 'result'
    index?: number
    result?: processorOutput
    progress?: WorkerProgress
    results?: Array<{ index: number, result: processorOutput }>
    errors?: Array<{ index: number, message: string }>
    message?: string
  }
  | { type: 'complete', completed: number, stopped: boolean }

type WorkerProcessorRequest = {
  type: 'run'
  payload: compiledProcessorPayload
  documents: pulledDocument[]
  skipUnmatchedRecord: boolean
  verbose: boolean
}

type WorkerProcessorControlRequest = {
  type: 'throttle'
  suppressMessages: boolean
}

// Web Worker用の共通モジュールのBase64エンコードされたソースコード
// ビルド時にwebPackがこのモジュールをWorkerProcessorをビルドしてBase64エンコードして埋め込む
const runtimeCommonWorkerModuleSourceBase64 = '__JESGO_RUNTIME_COMMON_WORKER_MODULE_SOURCE_BASE64__'

function decodeBase64Source (encoded: string): string {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new TextDecoder().decode(bytes)
}

// WorkerProcessorクラスの定義 - 実体はWorkerのラッパー
class WorkerProcessor {
  private worker: Worker
  private workerBlobUrl: string
  private running = false
  private resolveRun: ((results: processorOutput[]) => void) | undefined
  private rejectRun: ((error: Error) => void) | undefined
  private results: processorOutput[] = []
  private callbacks: WorkerProcessorCallbacks
  private documents: pulledDocument[] = []
  private payload: compiledProcessorPayload
  private lifecycleBound = false
  private suppressMessages = false

  constructor (payload: compiledProcessorPayload, callbacks: WorkerProcessorCallbacks = {}) {
    if (typeof Worker === 'undefined') {
      throw new Error('このブラウザー環境はWeb Workerをサポートしないため非対応です.')
    }

    this.payload = payload
    this.callbacks = callbacks

    const source = decodeBase64Source(runtimeCommonWorkerModuleSourceBase64)
    this.workerBlobUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
    this.worker = new Worker(this.workerBlobUrl, { type: 'module' })
    this.worker.onmessage = event => this.handleMessage(event.data as WorkerProcessorMessage)
    this.worker.onerror = event => {
      this.unbindLifecycleEvents()
      this.running = false
      const error = new Error(event.message || '実行ユニットでエラーが発生しました.')
      if (this.rejectRun) {
        this.rejectRun(error)
        this.resolveRun = undefined
        this.rejectRun = undefined
      }
    }
  }

  public async run (documents: pulledDocument[], skipUnmatchedRecord = false, verbose = false): Promise<processorOutput[]> {
    if (this.running) {
      throw new Error('実行ユニットは現在実行中です.')
    }

    this.running = true
    this.bindLifecycleEvents()
    this.updateThrottleState()
    this.results = []
    let documentsToRun: pulledDocument[]
    try {
      documentsToRun = JSON.parse(JSON.stringify(documents)) as pulledDocument[]
    } catch (error) {
      this.running = false
      throw new Error('JSONとして扱えないドキュメントがあります: ' + ((error as Error).message || String(error)))
    }
    this.documents = documentsToRun

    return await new Promise<processorOutput[]>((resolve, reject) => {
      this.resolveRun = resolve
      this.rejectRun = reject
      try {
        this.worker.postMessage({
          type: 'run',
          payload: this.payload,
          documents: documentsToRun,
          skipUnmatchedRecord,
          verbose
        } as WorkerProcessorRequest)
      } catch (error) {
        this.running = false
        this.resolveRun = undefined
        this.rejectRun = undefined
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  public stop (): void {
    if (this.running) {
      this.worker.postMessage({ type: 'stop' })
    }
  }

  public terminate (): void {
    this.unbindLifecycleEvents()
    this.worker.terminate()
    URL.revokeObjectURL(this.workerBlobUrl)
    this.running = false
    if (this.rejectRun) {
      this.rejectRun(new Error('実行ユニットを停止しました.'))
      this.resolveRun = undefined
      this.rejectRun = undefined
    }
  }

  private handleMessage (message: WorkerProcessorMessage): void {
    switch (message.type) {
      case 'progress':
        this.callbacks.onProgress?.(message.progress)
        break
      case 'result':
        this.handleResultMessage(message)
        break
      case 'complete':
        this.unbindLifecycleEvents()
        this.running = false
        this.resolveRun?.(this.results)
        this.resolveRun = undefined
        this.rejectRun = undefined
        break
    }
  }

  private handleResultMessage (
    message: Extract<WorkerProcessorMessage, { type: 'result' }>
  ): void {
    if (message.progress) {
      this.callbacks.onProgress?.(message.progress)
    }
    for (const resultItem of this.getResultItems(message)) {
      this.results.push(resultItem.result)
      this.callbacks.onResult?.(resultItem.index, this.documents[resultItem.index], resultItem.result)
    }
    for (const errorItem of this.getErrorItems(message)) {
      this.callbacks.onError?.(errorItem.index, new Error(errorItem.message))
    }
  }

  private bindLifecycleEvents (): void {
    if (this.lifecycleBound || typeof window === 'undefined' || typeof document === 'undefined') return
    window.addEventListener('freeze', this.handleWindowFreeze)
    window.addEventListener('resume', this.handleWindowResume)
    window.addEventListener('pageshow', this.handleWindowResume)
    document.addEventListener('visibilitychange', this.handleVisibilityChange)
    this.lifecycleBound = true
  }

  private unbindLifecycleEvents (): void {
    if (!this.lifecycleBound || typeof window === 'undefined' || typeof document === 'undefined') return
    window.removeEventListener('freeze', this.handleWindowFreeze)
    window.removeEventListener('resume', this.handleWindowResume)
    window.removeEventListener('pageshow', this.handleWindowResume)
    document.removeEventListener('visibilitychange', this.handleVisibilityChange)
    this.lifecycleBound = false
    this.suppressMessages = false
  }

  private readonly handleWindowFreeze = (): void => {
    this.setSuppressMessages(true)
  }

  private readonly handleWindowResume = (): void => {
    this.updateThrottleState()
  }

  private readonly handleVisibilityChange = (): void => {
    this.updateThrottleState()
  }

  private updateThrottleState (): void {
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
    this.setSuppressMessages(hidden)
  }

  private setSuppressMessages (suppressMessages: boolean): void {
    if (!this.running || this.suppressMessages === suppressMessages) return
    this.suppressMessages = suppressMessages
    this.worker.postMessage({
      type: 'throttle',
      suppressMessages
    } as WorkerProcessorControlRequest)
  }

  private getResultItems (
    message: Extract<WorkerProcessorMessage, { type: 'result' }>
  ): Array<{ index: number, result: processorOutput }> {
    const items: Array<{ index: number, result: processorOutput }> = []
    if (Array.isArray(message.results)) {
      for (const item of message.results) {
        if (typeof item?.index === 'number' && item?.result) {
          items.push(item)
        }
      }
    } else if (typeof message.index === 'number' && message.result) {
      items.push({ index: message.index, result: message.result })
    }
    return items
  }

  private getErrorItems (
    message: Extract<WorkerProcessorMessage, { type: 'result' }>
  ): Array<{ index: number, message: string }> {
    const items: Array<{ index: number, message: string }> = []
    if (Array.isArray(message.errors)) {
      for (const item of message.errors) {
        if (typeof item?.index === 'number' && typeof item?.message === 'string') {
          items.push(item)
        }
      }
    } else if (typeof message.index === 'number' && typeof message.message === 'string') {
      items.push({ index: message.index, message: message.message })
    }
    return items
  }
}

/**
 * メッセージログとデータダンプを表示
 * @param message
 * @param item
 */
export function verbose (message = '', item:unknown) {
  if (message !== '') {
    console.log(message)
  }
  console.dir(item)
}

/**
 * webWorker(processor)からの進捗や結果を通知する
 * @param payload
 */
function emitRuntimeEvent (payload: runtimeEventPayload): void {
  document.dispatchEvent(new CustomEvent(pluginRuntimeEventName, { detail: payload }))
}

/**
 * JSONファイルをInput type="FILE"とFileReaderで読み込む
 * @returns string
 */
export async function loadJSONfile (): Promise<string> {
  return await new Promise(resolve => {
    const inputFile = document.createElement('input') as HTMLInputElement
    inputFile.type = 'file'
    inputFile.accept = 'application/json'

    // FileReaderをセットアップ
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      resolve(reader.result as string)
    },
    {
      once: true
    })

    // input type="file"のセットアップ
    const changeEvent = () => {
      const files = inputFile.files
      if (files && files.length > 0) {
        reader.readAsText(files[0])
      }
    }
    const cancelEvent = () => {
      inputFile.removeEventListener('change', changeEvent)
      resolve('')
    }

    inputFile.addEventListener('change', changeEvent, { once: true })
    inputFile.addEventListener('cancel', cancelEvent, { once: true })

    // input type=file発火
    inputFile.click()
  })
}

/**
 * saveCSV dataURLを使ってファイルにダウンロードさせる(CSV専用)
 * @param data CSVテーブルの2次元配列
 * @param offset CSVの先頭に追加する空行の数
 * @param filename ダウンロードの際に使用するファイル名
 * @param csvSJIS trueの場合はShift_JISで出力、falseの場合はUTF-8で出力
 */
export function saveCSV (data:unknown[], offset = 0, filename = 'JESGO出力データ.csv', csvSJIS = true) {
  if (data && Array.isArray(data) && data.length > 0) {
    // オフセットを展開
    const offsettedData = []
    for (let count = 0; count < offset; count++) {
      offsettedData.push([])
    }
    offsettedData.push(...data)

    // offsetが設定されていたらJESGOバージョン文字列の有無を確認して1行目に追加する
    if (offset > 0) {
      if (window && (window as any)['__JESGO_VERSION__'] && typeof (window as any)['__JESGO_VERSION__'] === 'string') {
        const jesgoVersion = (window as any)['__JESGO_VERSION__'] as string
        (offsettedData[0] as any[]).unshift(`JESGO Version: ${jesgoVersion}`, `Support runtime version: ${runtimeVersion}`)
      } else {
        (offsettedData[0] as any[]).unshift('Exported from JESGO', `Support runtime version: ${runtimeVersion}`)
      }
    }

    // CSVをダウンロード
    userDownload(
      papaUnparse(
        offsettedData,
        {
          header: false,
          quotes: false
        }
      ),
      filename,
      csvSJIS
    )
  }
}

/**
 * 実行ハンドラ
 * @param APIからの返り値
 * @param ルールセットを返すasync関数
 * @param ダイアログのDIV内容
 * @param getterAPIcall 取得系API
 * @returns 更新系APIに渡す更新オブジェクトの配列
 *
 * HTML中に必要な要素：
 * DIV #plugin-settings #plugin-processing #plugin-progressbar
 * BUTTON #plugin-process-script #plugin-download
 * SPAN #plugin-statusline1 #plugin-statusline2 #plugin-statusline3
 *
 * 進捗/結果は CustomEvent('jesgo-support-runtime') でも通知される.
 */
export async function handler (
  data: setterPluginArgument[],
  scriptGetter: () => Promise<unknown>,
  dialogHTMLsource: string,
  getterAPIcall?: (arg: getterPluginArgument) => string
): Promise<updateDocument[]|undefined> {
  console.info(`# JESGO support tool plugin common interface ${runtimeCredit}`)

  // データ無し
  const dataLength = data.length
  if (dataLength === 0) {
    console.info('*** No data available ***')
    return undefined
  }

  // ダイアログの表示
  const createDialogContent = (parent:Element) => parent.appendChild(createElementFromHtml(dialogHTMLsource))

  // ダイアログ内の変数
  let rulesetConfig: configObject = {}
  let rulesetTitle = ''
  let rulesetScript: LogicRuleSet[] = []
  const csvBuffer: string[][] = []
  type typeErrorBuffer = {
    // eslint-disable-next-line camelcase
    his_id?: string
    name?: string
    hash?: string
    documentId?: number
    errors: string[]
  }
  const errorBuffer:typeErrorBuffer[] = []

  // ダイアログ内処理
  const dialogProcedure = async () => {
    // ページのセットアップ
    const dialogPage1 = document.getElementById('plugin-settings')
    const dialogPage2 = document.getElementById('plugin-processing')
    if (!dialogPage1 || !dialogPage2) {
      window.alert('DOMエラーです')
      throw new Error('DOM ERROR')
    }

    // ページ1 - スクリプトのロード
    dialogPage1.style.display = 'flex'
    dialogPage2.style.display = 'none'

    try {
      const loadedContent = (await scriptGetter()) as fileRuleSetV1

      // ルールセットファイルを分解して設定
      rulesetTitle = loadedContent.title
      rulesetConfig = loadedContent?.config || {}
      rulesetScript = loadedContent.rules
    } catch (e: unknown) {
      const message = (e as Error)?.message || 'エラーです'
      window.alert(message)

      const runButton = document.getElementById('plugin-process-script') as HTMLButtonElement
      if (runButton) {
        runButton.disabled = true
      }
      return
    }

    // 取得ドキュメントリストの作成 (抽出用スキーマ指定は1.0.4ではまだ実装無し1.1～を予定)
    const targets:getterPluginArgument[] = Array.from(new Set(data.map(item => item.case_id))).map(item => {
      return {
        caseList: [{
          case_id: item
        }],
        targetDocument: 0
      }
    })

    // ページ2 - 実行フェーズ
    dialogPage1.style.display = 'none'
    dialogPage2.style.display = 'flex'

    // 2ページ目のDOM取得と設定
    const statusline1 = document.getElementById('plugin-statusline1') as HTMLSpanElement
    const statusline2 = document.getElementById('plugin-statusline2') as HTMLSpanElement
    const downloadButton = document.getElementById('plugin-download') as HTMLButtonElement
    const statusline3 = document.getElementById('plugin-statusline3') as HTMLSpanElement

    downloadButton.addEventListener('click', () => {
      saveCSV(csvBuffer, rulesetConfig?.csvOffset || 0, 'JESGO出力データ.csv', !(rulesetConfig?.csvUnicode || false))
    })

    // 症例数ステータスの更新
    if (statusline1 && statusline2) {
      statusline1.innerText = ''
      statusline2.innerText = `${rulesetTitle} - コンパイル中です`
    }

    // プロセッサの構築 (プラグインではログを行わない)
    const processor = new Processor(rulesetConfig?.documentVariables || [], true)
    try {
      await processor.compile(rulesetScript)
    } catch (e) {
      // ダイアログ表示をエラー中断に変更
      statusline1.innerText = ''
      statusline2.innerText = 'コンパイルエラーのため処理を中止しました.'
      downloadButton.disabled = true
      downloadButton.innerText = 'CSVファイルの出力はありません'
      // コンソールにエラーを出力しておく
      console.error(e)
      return
    }

    console.log(`## ${rulesetTitle} compiled`)

    // 症例数ステータスの更新
    if (statusline1 && statusline2) {
      statusline1.innerText = `${rulesetTitle} - データーの取得中`
      statusline2.innerText = `(0/${targets.length}症例)`
    }

    // ドキュメントの取得とマスタークエリ処理
    const progressbar = document.getElementById('plugin-progressbar') as HTMLDivElement
    const queriedDocuments: pulledDocument[] = []
    const sourceCaseData: pulledDocument[] = []

    for (let index = 0; index < targets.length; index++) {
      // ダイアログのDOMが消失した = modalがcloseされた と判断して処理を中止する
      if (!document.getElementById('plugin-processing')) {
        console.warn('*** Plugin-aborted by closing the dialog. ***')
        return
      }

      // ステータス更新
      if (statusline2) {
        statusline2.innerText = `(${index + 1}/${targets.length}症例)`
      }

      // APIでドキュメントを取得
      const caseData:pulledDocument[] = getterAPIcall ? JSON.parse(await getterAPIcall(targets[index])) : []

      if (!Array.isArray(caseData)) {
        continue
      }

      try {
        // ドキュメントのクエリ処理
        const queriedDocument = queryDocument([caseData[0]], rulesetConfig?.masterQuery, rulesetConfig?.masterBasePointer)[0]
        if (rulesetConfig?.skipUnmatchedRecord === true && (queriedDocument?.documentList || []).length === 0) {
          // 空白ドキュメントのスキップ指示があったら次のドキュメントへ
          continue
        }
        sourceCaseData.push(caseData[0])
        queriedDocuments.push(queriedDocument)
      } catch (e) {
        const message = (e as Error)?.message || 'ドキュメントの取得・処理エラーが発生しました'
        if (!window.confirm(`${message}\n無視して次の症例に対して処理を継続しますか？`)) {
          continue
        } else {
          // ダイアログ表示をエラー中断に変更
          statusline2.innerText = 'ドキュメントの取得エラーのため処理を中止しました.'
          downloadButton.disabled = true

          // コンソールにエラーを出力しておく
          console.error(e)
        }
      }
    }

    console.log(`## fetched ${queriedDocuments.length} documents`)

    // 結果を登録するコールバック関数
    // @param index: 対象症例のインデックス
    // @param result: 処理結果
    const registerResult = (index: number, result: processorOutput) => {
      if (!result) return
      if (result.csv && result.csv.length > 0) {
        csvBuffer.push([...result.csv])
      }

      const caseData = sourceCaseData[index]
      if (!caseData) return

      if (!rulesetConfig?.errorTargetSchemaId) {
        const documentIds = parseJesgo(caseData.documentList || [], '$..[?(@property === "jesgo:document_id")]') as Array<number|string>
        if (documentIds.length > 0) {
          errorBuffer.push({
            hash: caseData.hash,
            his_id: caseData.his_id,
            name: caseData.name,
            documentId: documentIds[0] as number,
            errors: [...(result.errors || [])]
          })
        }
      } else {
        const matchPattern = '/^' + rulesetConfig.errorTargetSchemaId.split('/').join('\\/') + '\\/?/'
        const jsonpath = `$..[?(@["jesgo:schema_id"] && @["jesgo:schema_id"].match(${matchPattern}) )].jesgo:document_id`
        const documentIds = parseJesgo(caseData.documentList || [], jsonpath) as Array<number|string>
        if (documentIds.length > 0) {
          errorBuffer.push({
            hash: caseData.hash,
            his_id: caseData.his_id,
            name: caseData.name,
            documentId: documentIds[0] as number,
            errors: [...(result.errors || [])]
          })
        }
      }
    }

    // スクリプトの処理
    let workerProcessor: WorkerProcessor | undefined
    if (statusline1) {
      statusline1.innerText = `${rulesetTitle} - スクリプト実行中です.`
    }
    if (queriedDocuments.length === 0) {
      // 空データは処理せず完了表示へ進む
      if (statusline2) {
        statusline2.innerText = `${targets.length} 症例中に処理対象がありません.`
      }
      if (progressbar) {
        progressbar.style.width = '100%'
        progressbar.innerText = '処理対象症例なし'
        progressbar.setAttribute('aria-valuenow', '0')
        progressbar.setAttribute('aria-valuemin', '0')
        progressbar.setAttribute('aria-valuemax', '0')
      }
    } else try {
      console.log(`## running worker thread for ${queriedDocuments.length} documents`)

      // ステータス更新とプログレスバーの表示
      if (statusline2) {
        statusline1.innerText = `${rulesetTitle} - スクリプト実行中です.`
        statusline2.innerText = `対象は  ${queriedDocuments.length} / ${targets.length} 症例です.`
      }
      if (progressbar) {
        progressbar.style.width = '0%'
        progressbar.innerText = '0 / 0症例'
        progressbar.setAttribute('aria-valuenow', '0')
        progressbar.setAttribute('aria-valuemin', '0')
        progressbar.setAttribute('aria-valuemax', `${queriedDocuments.length}`)
      }

      // 実行
      workerProcessor = new WorkerProcessor(processor.exportCompiledPayload(), {
        onProgress: (progress: WorkerProgress) => {
          // プラグインの生存確認
          if (!document.getElementById('plugin-processing')) {
            workerProcessor?.stop()
          }
          // プログレスバーの更新
          if (progressbar) {
            progressbar.style.width = `${progress.completed / progress.total * 100}%`
            progressbar.innerText = `${progress.completed} / ${progress.total}症例`
            progressbar.setAttribute('aria-valuenow', `${progress.completed}`)
          }
          emitRuntimeEvent({ type: 'progress', progress })
        },
        onResult: (index, _document, result) => {
          registerResult(index, result)
          emitRuntimeEvent({ type: 'result', index, result })
        },
        onError: (index, error) => {
          console.error(error)
          emitRuntimeEvent({ type: 'error', index, message: error.message })
        }
      })
      await workerProcessor.run(queriedDocuments)
    } catch (e) {
      const message = (e as Error)?.message || 'Web Worker実行中にエラーが発生しました.'
      console.error(e)
      statusline2.innerText = '処理エラーのため処理を中止しました.'
      downloadButton.disabled = true
      downloadButton.innerText = 'CSVファイルの出力はありません'
      emitRuntimeEvent({ type: 'error', message })
      return
    } finally {
      workerProcessor?.terminate()
    }

    // ステータスの更新とダウンロードの有効化
    if (progressbar) {
      progressbar.style.width = '100%'
    }
    if (statusline1) {
      statusline1.innerText =  `${rulesetTitle} - 処理が完了しました.`
    }
    emitRuntimeEvent({ type: 'complete', csvCount: csvBuffer.length, errorCount: errorBuffer.length })

    await new Promise<void>(resolve => setTimeout(() => {
      console.log(`## ready to download CSV for ${csvBuffer.length} documents`)
      // CSVのデータがあればダウンロード関係をenable
      if (csvBuffer.length > 0) {
        statusline2.innerText = `${csvBuffer.length}症例をCSVとして出力できます.`
        downloadButton.disabled = false
        downloadButton.innerText = 'CSVファイルをダウンロードできます'
      } else {
        statusline2.innerText = 'CSVに書き出す症例はありません.'
        downloadButton.disabled = true
        downloadButton.innerText = 'CSVファイルはダウンロードできません'
      }
      // エラーがあれば閉じるでエラーが出る旨を表示
      if (errorBuffer.length > 0) {
        statusline3.style.display = ''
      }
      resolve()
    },
    800))
  }

  // ダイアログでの処理へ
  await showModalDialog(createDialogContent, dialogProcedure)

  // updateドキュメントとしてエラーバッファーを生成して返す
  const returnValue: updateDocument[] = []
  for (const errorItem of errorBuffer) {
    // エラーの出力パスを設定
    let errorPath = '/jesgo:error'
    if (rulesetConfig?.errorPointer) {
      errorPath = rulesetConfig.errorPointer
    }

    if (errorItem?.documentId) {
      returnValue.push(
        {
          document_id: Number(errorItem.documentId),
          target: {
            [errorPath]: errorItem.errors
          }
        }
      )
    }
  }
  return returnValue
}
