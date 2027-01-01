import { CONTROL, STATE, VERSION } from './protocol.js'
import { SNAPSHOT_INTERVAL, STEP } from './world.js'
import { Game } from './game.js'

// Adapter boundary. Accept a peer with send(channel,message) and close().
// The adapter delivers decoded messages and exactly one disconnect callback.
export class Session {
  game = new Game()
  peers = new Map()

  connect(peer) {
    let player
    return {
      receive: (message) => {
        if (!player) {
          if (
            message?.type !== 'join' ||
            message.version !== VERSION ||
            typeof message.name !== 'string'
          )
            return peer.close()
          player = this.game.join(message.name)
          if (!player) return peer.close()
          this.peers.set(peer, player)
          peer.send(CONTROL, { type: 'welcome', id: player.id, version: VERSION })
          peer.send(STATE, this.game.snapshot(player))
        } else this.game.input(player, message)
      },
      disconnect: () => {
        if (this.peers.delete(peer)) this.game.leave(player.id)
      },
    }
  }

  step() {
    this.game.step()
    if (this.game.tick % SNAPSHOT_INTERVAL === 0) {
      for (const [peer, p] of this.peers) peer.send(STATE, this.game.snapshot(p))
    }
  }
}

export function startClock(session) {
  let last = performance.now(),
    carry = 0
  const timer = setInterval(() => {
    const now = performance.now()
    carry += Math.min(150, now - last)
    last = now
    while (carry >= STEP) {
      session.step()
      carry -= STEP
    }
  }, STEP / 3)
  return () => clearInterval(timer)
}
