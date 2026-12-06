import { Processor, compiledProcessorPayload } from './newProcessor'
import { pulledDocument } from './types'

type WorkerRunMessage = {
  type: 'run'
  payload: compiledProcessorPayload
  documents: pulledDocument[]
  skipUnmatchedRecord?: boolean
  verbose?: boolean
}

type WorkerStopMessage = {
  type: 'stop'
}

type WorkerThrottleMessage = {
  type: 'throttle'
  suppressMessages: boolean
}

type WorkerInputMessage = WorkerRunMessage | WorkerStopMessage | WorkerThrottleMessage

type WorkerResultItem = {
  index: number
  result: { csv: string[], errors: string[] }
}

type WorkerErrorItem = {
  index: number
  message: string
}

const workerState = {
  stopRequested: false,
  suppressMessages: false,
  pendingProgress: undefined as { completed: number, total: number, index: number, hash: string, stopped: boolean } | undefined,
  pendingResults: [] as WorkerResultItem[],
  pendingErrors: [] as WorkerErrorItem[]
}

// Pendingメッセージの対応
const BATCH_SIZE = 30

function flushPendingMessages (force = false): void {
  if (!force && workerState.suppressMessages) return

  if (workerState.pendingProgress) {
    self.postMessage({
      type: 'progress',
      progress: workerState.pendingProgress
    })
    workerState.pendingProgress = undefined
  }

  if (workerState.pendingResults.length > 0 || workerState.pendingErrors.length > 0) {
    self.postMessage({
      type: 'result',
      results: workerState.pendingResults.slice(0, BATCH_SIZE),
      errors: workerState.pendingErrors.slice(0, BATCH_SIZE)
    })
    workerState.pendingResults = workerState.pendingResults.slice(BATCH_SIZE)
    workerState.pendingErrors = workerState.pendingErrors.slice(BATCH_SIZE)
  }

  while (workerState.pendingResults.length > 0 || workerState.pendingErrors.length > 0) {
    self.postMessage({
      type: 'result',
      results: workerState.pendingResults.slice(0, BATCH_SIZE),
      errors: workerState.pendingErrors.slice(0, BATCH_SIZE)
    })
    workerState.pendingResults = workerState.pendingResults.slice(BATCH_SIZE)
    workerState.pendingErrors = workerState.pendingErrors.slice(BATCH_SIZE)
  }
}

function pushProgress (progress: { completed: number, total: number, index: number, hash: string, stopped: boolean }): void {
  // progressメッセージは最新のものだけ送信できればよい
  if (workerState.suppressMessages) {
    workerState.pendingProgress = progress
    return
  }
  self.postMessage({ type: 'progress', progress })
}

function pushResult (index: number, result: { csv: string[], errors: string[] }): void {
  workerState.pendingResults.push({ index, result })
  if (!workerState.suppressMessages) {
    flushPendingMessages()
  }
}

function pushError (index: number, message: string): void {
  workerState.pendingErrors.push({ index, message })
  if (!workerState.suppressMessages) {
    flushPendingMessages()
  }
}

// メインスレッドからのメッセージ受信ハンドラ
self.onmessage = async (event: MessageEvent<WorkerInputMessage>) => {
  const message = event.data
  if (message.type === 'stop') {
    workerState.stopRequested = true
    return
  }
  if (message.type === 'throttle') {
    workerState.suppressMessages = message.suppressMessages === true
    if (!workerState.suppressMessages) {
      flushPendingMessages()
    }
    return
  }
  if (message.type !== 'run') return

  workerState.stopRequested = false
  workerState.pendingProgress = undefined
  workerState.pendingResults = []
  workerState.pendingErrors = []
  const documents = Array.isArray(message.documents) ? message.documents : []
  const payload = message.payload
  const processor = new Processor(payload?.globalVariables || [], !(message.verbose === true))
  processor.importCompiledPayload(payload)

  let completed = 0
  for (let index = 0; index < documents.length; index++) {
    if (workerState.stopRequested) break
    const document = documents[index]
    if (message.skipUnmatchedRecord && (!document.documentList || document.documentList.length === 0)) {
      continue
    }

    try {
      const runResult = await processor.run(document, () => workerState.stopRequested)
      completed++
      pushProgress({ completed, total: documents.length, index, hash: document.hash || '', stopped: workerState.stopRequested })
      pushResult(index, { csv: runResult?.csv || [], errors: runResult?.errors || [] })
      if (workerState.stopRequested) break
    } catch (error) {
      completed++
      pushProgress({ completed, total: documents.length, index, hash: document.hash || '', stopped: workerState.stopRequested })
      pushError(index, (error as Error).message || String(error))
    }
  }

  flushPendingMessages(true)
  self.postMessage({ type: 'complete', completed, stopped: workerState.stopRequested })
}
