import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { createNightFall } from '../server/index.js'
import { VERSION } from '../shared/protocol.js'

test(
  'two real sockets share movement, shots and departures, with private inventory',
  { timeout: 5000 },
  async (t) => {
    const app = createNightFall()
    t.after(() => app.stop())
    app.server.listen(0, '127.0.0.1')
    await once(app.server, 'listening')
    const address = '127.0.0.1:' + app.server.address().port
    assert.equal((await fetch('http://' + address + '/server/index.js')).status, 404)
    async function join(name) {
      const ws = new WebSocket('ws://' + address + '/play')
      const send = (m) => ws.send(JSON.stringify(m))
      const wait = (match) =>
        new Promise((resolve) => {
          function read(data) {
            const m = JSON.parse(data)
            if (match(m)) {
              ws.off('message', read)
              resolve(m)
            }
          }
          ws.on('message', read)
        })
      await once(ws, 'open')
      send({ type: 'join', version: VERSION, name })
      const { id } = await wait((m) => m.type === 'welcome')
      return { ws, id, wait, send }
    }
    const a = await join('Alice'),
      b = await join('Bob')
    assert.notEqual(a.id, b.id)
    const visible = b.wait(
      (m) => m.type === 'state' && m.events.some((e) => e.player === a.id && e.type === 'shot'),
    )
    const ack = a.wait((m) => m.ack === 1)
    a.send({ type: 'input', seq: 1, dx: 1, dy: 0, angle: 0, fire: true, id: b.id, x: 9000 })
    const [state, self] = await Promise.all([visible, ack])
    const alice = state.players.find((p) => p.id === a.id)
    assert.ok(alice.x > 500 && alice.x < 505)
    assert.equal(alice.inventory, undefined)
    assert.equal(state.inventory[0].mag, 7)
    assert.equal(self.inventory[0].mag, 6)
    a.ws.close()
    const after = await b.wait((m) => m.players?.length === 1)
    assert.equal(after.players[0].id, b.id)
    b.ws.close()
  },
)
