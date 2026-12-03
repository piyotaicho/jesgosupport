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
  | { type: 'result', index: number, result: processorOutput }
  | { type: 'complete', completed: number, stopped: boolean }
  | { type: 'error', index: number, message: string }

type WorkerProcessorRequest = {
  type: 'run'
  payload: compiledProcessorPayload
  documents: pulledDocument[]
  skipUnmatchedRecord: boolean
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

  constructor (payload: compiledProcessorPayload, callbacks: WorkerProcessorCallbacks = {}) {
    if (typeof Worker === 'undefined') {
      throw new Error('このブラウザー環境ではWeb Workerが利用できません.')
    }
    this.payload = payload
    this.callbacks = callbacks
    this.worker = new Worker(new URL('./processorWorker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = event => this.handleMessage(event.data as WorkerProcessorMessage)
    this.worker.onerror = event => {
      const error = new Error(event.message || 'Web Worker実行中にエラーが発生しました.')
      if (this.rejectRun) {
        this.rejectRun(error)
        this.resolveRun = undefined
        this.rejectRun = undefined
      }
    }
  }

  public async run (documents: pulledDocument[], skipUnmatchedRecord = false): Promise<processorOutput[]> {
    if (this.running) {
      throw new Error('WorkerProcessorは現在実行中です.')
    }

    this.running = true
    this.results = []
    let documentsToRun: pulledDocument[]
    try {
      documentsToRun = JSON.parse(JSON.stringify(documents)) as pulledDocument[]
    } catch (error) {
      this.running = false
      throw new Error('Workerへ送信できないドキュメントがあります: ' + ((error as Error).message || String(error)))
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
          skipUnmatchedRecord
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
    this.worker.terminate()
    this.running = false
    if (this.rejectRun) {
      this.rejectRun(new Error('WorkerProcessorを停止しました.'))
      this.resolveRun = undefined
      this.rejectRun = undefined
    }
  }

  private handleMessage (message: WorkerProcessorMessage): void {
    switch (message.type) {
      case 'progress':
        this.callbacks.onProgress?.(message.progress)
        break
      case 'result': {
        this.results.push(message.result)
        this.callbacks.onResult?.(message.index, this.documents[message.index], message.result)
        break
      }
      case 'error': {
        const error = new Error(message.message)
        this.callbacks.onError?.(message.index, error)
        break
      }
      case 'complete':
        this.running = false
        this.resolveRun?.(this.results)
        this.resolveRun = undefined
        this.rejectRun = undefined
        break
    }
  }
}
