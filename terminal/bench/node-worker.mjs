import { parentPort } from 'node:worker_threads'
import { serve } from '../web/racer.js'

const port = { postMessage: (m) => parentPort.postMessage(m) }
serve(port)
parentPort.on('message', (data) => port.onmessage({ data }))
