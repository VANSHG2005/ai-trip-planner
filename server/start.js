import { createServer } from 'node:http'
import { handler } from './http.js'
const port = Number(process.env.PORT || 3001)
createServer(handler(process.env)).listen(port, '127.0.0.1', () =>
  console.info('TripCortex API listening on ' + port),
)
