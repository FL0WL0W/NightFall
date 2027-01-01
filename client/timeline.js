import { predict, STEP, clamp, SNAPSHOT_INTERVAL } from '../shared/world.js'

export function interpolate(older, newer, t) {
  if (t >= 1) return newer
  const next = new Map(newer.map((o) => [o.id, o]))
  return older.map((a) => {
    const b = next.get(a.id)
    if (!b || a.life !== b.life) return a
    const d = b.angle - a.angle
    return {
      ...a,
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: a.angle + Math.atan2(Math.sin(d), Math.cos(d)) * t,
    }
  })
}

export class Timeline {
  history = []
  pending = []
  cursor = 0
  get newest() {
    return this.history.at(-1)
  }

  accept(state, id) {
    if (this.newest && state.tick <= this.newest.tick) return false
    this.history.push(state)
    if (this.history.length > 30) this.history.shift()
    this.pending = this.pending.filter((m) => m.seq > state.ack)
    this.me = { ...state.players.find((p) => p.id === id) }
    for (const m of this.pending) predict(this.me, m)
    return true
  }

  apply(m) {
    this.pending.push(m)
    if (this.pending.length > 120) this.pending.shift()
    predict(this.me, m)
  }

  sample(elapsed) {
    // A monotonic playback clock roughly two snapshots behind the arrival
    // stream absorbs jitter. Freeze on starvation, reset after a long pause.
    const newest = this.newest.tick
    const target = newest - 2 * SNAPSHOT_INTERVAL
    if (Math.abs(target - this.cursor) > 15) this.cursor = target
    const speed = clamp(1 + (target - this.cursor) * 0.025, 0.9, 1.1)
    this.cursor = Math.min(newest, this.cursor + (elapsed / STEP) * speed)
    let a = this.history[0],
      b = a
    for (const s of this.history) {
      b = s
      if (s.tick >= this.cursor) break
      a = s
    }
    const t = clamp((this.cursor - a.tick) / (b.tick - a.tick || 1), 0, 1)
    return {
      players: interpolate(a.players, b.players, t),
      zombies: interpolate(a.zombies, b.zombies, t),
    }
  }
}
