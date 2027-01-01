import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MAX_PLAYERS } from '../shared/protocol.js'
import { Session, startClock } from '../shared/session.js'
import { attachWebSockets } from './websocket.js'

const mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
}

export function createNightFall() {
  const session = new Session()
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0]
    if (path === '/status') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(JSON.stringify({ players: session.peers.size, max: MAX_PLAYERS }))
    }
    const file = path === '/' ? '/index.html' : path
    const type = mime[extname(file)]
    if (file !== '/index.html' && (!type || !/^\/(client|shared)\/[\w/-]+\.\w+$/.test(file)))
      return res.writeHead(404).end()
    try {
      const data = await readFile(new URL('..' + file, import.meta.url))
      res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' })
      // Only the Node host offers a same-origin dedicated WebSocket game.
      res.end(file === '/index.html' ? data.toString().replace('<html ', '<html data-dedicated ') : data)
    } catch {
      res.writeHead(404).end()
    }
  })
  const detach = attachWebSockets(server, session)
  const stopClock = startClock(session)
  return {
    server,
    session,
    stop() {
      stopClock()
      detach()
      server.close()
    },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = createNightFall()
  app.server.listen(Number(process.env.PORT || 9050), process.env.HOST || '0.0.0.0', () => {
    console.log('NightFall running at http://localhost:' + app.server.address().port)
  })
}
