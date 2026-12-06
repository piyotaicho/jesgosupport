import { pulledDocument, processorOutput } from './types'
import { compiledProcessorPayload } from './newProcessor'

export type WorkerProgress = {
  completed: number
  total: number
  index: number
  hash: string
  stopped: boolean
}

export type WorkerProcessorCallbacks = {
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

export class WorkerProcessor {
  private worker: Worker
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
    this.worker = new Worker(new URL('./processorWorker.ts', import.meta.url), { type: 'module' })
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
    this.running = false
    if (this.rejectRun) {
      this.rejectRun(new Error('実行ユニットを停止しました.'))
      this.resolveRun = undefined
      this.rejectRun = undefined
    }
  }

  //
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

  // スロットリング検出のためライフサイクルイベント(ウィンドウのフリーズ・リジューム、ページの表示状態変更)のバインド
  // スロットリング中はメインスレッド側へのメッセージ送信を抑制する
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
