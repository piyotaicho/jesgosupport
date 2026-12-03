import { Processor } from './newProcessor'
import { pulledDocument } from './types'
import { compiledProcessorPayload } from './newProcessor'

type WorkerRunMessage = {
  type: 'run'
  payload: compiledProcessorPayload
  documents: pulledDocument[]
  skipUnmatchedRecord?: boolean
}

type WorkerStopMessage = {
  type: 'stop'
}

type WorkerInputMessage = WorkerRunMessage | WorkerStopMessage

const workerState = {
  stopRequested: false
}

self.onmessage = async (event: MessageEvent<WorkerInputMessage>) => {
  const message = event.data
  if (message.type === 'stop') {
    workerState.stopRequested = true
    return
  }
  if (message.type !== 'run') return

  workerState.stopRequested = false
  const documents = Array.isArray(message.documents) ? message.documents : []
  const payload = message.payload
  const processor = new Processor(payload?.globalVariables || [], true)
  processor.importCompiledPayload(payload)

  let completed = 0
  for (let index = 0; index < documents.length; index++) {
    if (workerState.stopRequested) break
    const document = documents[index]
    if (message.skipUnmatchedRecord && (!document.documentList || document.documentList.length === 0)) {
      completed++
      self.postMessage({ type: 'progress', progress: { completed, total: documents.length, index, hash: document.hash || '', stopped: false } })
      continue
    }

    try {
      const runResult = await processor.run(document, () => workerState.stopRequested)
      completed++
      self.postMessage({ type: 'progress', progress: { completed, total: documents.length, index, hash: document.hash || '', stopped: workerState.stopRequested } })
      self.postMessage({ type: 'result', index, result: { csv: runResult?.csv || [], errors: runResult?.errors || [] } })
      if (workerState.stopRequested) break
    } catch (error) {
      completed++
      self.postMessage({ type: 'progress', progress: { completed, total: documents.length, index, hash: document.hash || '', stopped: workerState.stopRequested } })
      self.postMessage({ type: 'error', index, message: (error as Error).message || String(error) })
    }
  }

  self.postMessage({ type: 'complete', completed, stopped: workerState.stopRequested })
}
