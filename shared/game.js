import {
  HZ,
  REACH,
  RADIUS,
  weapons,
  makeGun,
  move,
  predict,
  nearby,
  blocked,
  distance,
  clamp,
} from './world.js'
import { inShotCone, resolveShot } from './shot.js'
import { circles } from './collision.js'
import { STATE, MAX_PLAYERS, validInput } from './protocol.js'

const VIEW = 1850
const REWIND = Math.floor(HZ / 4)
const equipped = (p) => p.inventory[p.slot]
const rounds = (kind) => weapons[kind].capacity

function spawn(p, players) {
  // Keep joiners apart, even when multiple tabs open on the same tick.
  for (let i = 0; i < MAX_PLAYERS; i++) {
    p.x = 500 + (i % 4) * 52
    p.y = 500 + Math.floor(i / 4) * 52
    if (!players.some((q) => q !== p && q.health > 0 && distance(p, q) < 40)) break
  }
  Object.assign(p, {
    angle: 0,
    health: 100,
    slot: 0,
    previous: 1,
    inventory: Array(10).fill(null),
    trigger: false,
    burst: 0,
    nextShot: 0,
    reload: 0,
    respawn: 0,
    protectedUntil: 0,
  })
  p.inventory[0] = makeGun('eagle')
  p.life++
}

export class Game {
  tick = 0
  nextId = 1
  players = new Map()
  zombies = []
  drops = []
  events = []
  taken = new Map()
  positions = new Map()

  join(name) {
    if (this.players.size >= MAX_PLAYERS) return null
    const id = this.nextId++
    const p = {
      id,
      name:
        name
          .trim()
          .replace(/[^a-zA-Z0-9 _-]/g, '')
          .slice(0, 16)
          .trim() || 'Player ' + id,
      kills: 0,
      life: 0,
      queue: [],
      ack: 0,
      lastSeq: 0,
      spawnAt: this.tick + HZ * 5,
    }
    spawn(p, [...this.players.values()])
    p.protectedUntil = this.tick + 3 * HZ
    this.players.set(id, p)
    return p
  }

  leave(id) {
    this.players.delete(id)
    if (!this.players.size) {
      this.zombies = []
      this.events = []
      this.drops = []
      this.taken.clear()
      this.positions.clear()
    }
  }

  input(p, m) {
    if (!validInput(m) || m.seq <= p.lastSeq) return false
    p.lastSeq = m.seq
    // Never accumulate unbounded work or let a faster client buy extra ticks.
    if (p.queue.length >= 12) p.queue.shift()
    p.queue.push(m)
    return true
  }

  loot(p, range) {
    const items = this.drops.filter((item) => distance(item, p) <= range)
    for (const c of nearby(p, range)) {
      for (const spot of c.spawns) {
        if (!this.taken.has(spot) && distance(spot, p) <= range) items.push(spot)
      }
    }
    return items
  }

  pickup(p) {
    const item = this.loot(p, REACH)
      .filter((i) => equipped(p) || i.kind !== 'ammo')
      .sort((a, b) => distance(a, p) - distance(b, p))[0]
    if (!item) return
    if (item.kind === 'ammo') {
      const gun = equipped(p)
      if (!gun) return
      gun.reserve += rounds(gun.kind)
    } else {
      const slot = p.inventory.indexOf(null)
      if (slot === -1) return
      p.inventory[slot] = item.gun ?? makeGun(item.kind)
      this.equip(p, slot)
    }
    if (item.expires) this.drops.splice(this.drops.indexOf(item), 1)
    else this.taken.set(item, this.tick + HZ * 45)
  }

  equip(p, slot) {
    if (slot !== p.slot) {
      p.previous = p.slot
      p.slot = slot
    }
    p.burst = p.reload = 0
    p.nextShot = Math.max(p.nextShot, this.tick + 18)
  }

  startReload(p) {
    const gun = equipped(p)
    if (!gun || p.reload || p.burst || !gun.reserve || gun.mag === rounds(gun.kind)) return
    p.reload = this.tick + weapons[gun.kind].reload
    this.event('reload', p)
  }

  act(p, a) {
    const inv = p.inventory
    switch (a?.type) {
      case 'equip':
        if (inv[a.slot]) this.equip(p, a.slot)
        break
      case 'previous':
        if (inv[p.previous]) this.equip(p, p.previous)
        break
      case 'pickup':
        this.pickup(p)
        break
      case 'reload':
        this.startReload(p)
        break
      case 'swap':
        if (!inv[a.slot]) break
        ;[inv[a.slot], inv[a.to]] = [inv[a.to], inv[a.slot]]
        if (p.slot === a.slot || p.slot === a.to) this.equip(p, p.slot)
        break
      case 'drop': {
        const gun = inv[a.slot]
        if (!gun) break
        this.drops.push({ x: p.x, y: p.y, gun, kind: gun.kind, expires: this.tick + HZ * 90 })
        inv[a.slot] = null
        if (a.slot === p.slot) {
          this.equip(p, Math.max(0, inv.findIndex(Boolean)))
        }
        break
      }
    }
  }

  event(type, p, details = {}) {
    this.events.push({
      type,
      tick: this.tick,
      x: p.x,
      y: p.y,
      player: p.id,
      kind: equipped(p)?.kind,
      ...details,
    })
  }

  shoot(p) {
    const kind = equipped(p).kind,
      def = weapons[kind]
    const tick = clamp(Math.round(p.viewTick ?? this.tick), this.tick - REWIND, this.tick)
    const past = this.positions.get(tick)
    const origin = { x: p.x, y: p.y, angle: p.angle, kind }
    const targets = []
    for (const z of this.zombies) {
      if (z.health <= 0) continue
      const { x, y } = past?.get(z.id) ?? z
      if (inShotCone(origin, { x, y })) targets.push({ id: z.id, x, y })
    }
    // Generate spread only after the fire request has been accepted and
    // ammo deducted. A client cannot choose a seed or retry a bad roll.
    const rolls = Array.from(
      { length: def.pellets ?? 1 },
      () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32,
    )
    const shooter = { x: p.x, y: p.y }
    const { x, y, rays } = resolveShot({ shooter, angle: p.angle, kind, rolls, targets })
    for (const ray of rays) {
      if (ray.target === null) continue
      const hit = this.zombies.find((z) => z.id === ray.target)
      if (hit.health <= 0) continue
      hit.health -= def.damage
      if (hit.health <= 0) {
        p.kills++
        this.drops.push({ kind: 'ammo', x: hit.x, y: hit.y, expires: this.tick + HZ * 40 })
      }
    }
    this.event('shot', p, {
      x,
      y,
      rays,
      receipt: { shooter, seq: p.ack, viewTick: tick, angle: p.angle, rolls, targets },
    })
    return rays
  }

  weapon(p, fire) {
    const pressed = fire && !p.trigger
    p.trigger = fire
    const gun = equipped(p)
    if (!gun) return
    const def = weapons[gun.kind]
    if (p.reload && this.tick >= p.reload) {
      const count = Math.min(gun.reserve, def.pellets ? 1 : def.capacity - gun.mag)
      gun.mag += count
      gun.reserve -= count
      p.reload = 0
      if (def.pellets) this.startReload(p)
      if (!p.reload) {
        this.event('cock', p)
        p.nextShot = this.tick + 30
      }
    }
    if (pressed && def.pellets && gun.mag) p.reload = 0
    if (p.reload || p.nextShot > this.tick || !(pressed || (def.auto && fire) || p.burst)) return
    if (!gun.mag) {
      this.startReload(p)
      return
    }
    if (def.burst && !p.burst) p.burst = Math.min(def.burst, gun.mag)
    if (p.burst) p.burst--
    gun.mag--
    p.nextShot = this.tick + (def.burst && !p.burst ? 14 : def.delay)
    this.shoot(p)
    if (!gun.mag) this.startReload(p)
  }

  spawnWalker(p) {
    if (this.zombies.length >= 5 * this.players.size) return
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2
      const x = p.x + Math.cos(a) * 920,
        y = p.y + Math.sin(a) * 920
      if (blocked(x, y) || [...this.players.values()].some((q) => distance({ x, y }, q) < 540)) continue
      this.zombies.push({ id: this.nextId++, x, y, angle: a + Math.PI, health: 100, attack: 0 })
      break
    }
  }

  walk(z, players) {
    let target,
      d = Infinity
    for (const p of players) {
      if (p.health <= 0) continue
      const dist = distance(z, p)
      if (dist < d) {
        target = p
        d = dist
      }
    }
    if (!target) return
    if (d > VIEW) {
      z.health = 0
      return
    }
    if (d > 1100 && !z.chasing) return
    z.chasing = true
    z.angle = Math.atan2(target.y - z.y, target.x - z.x)
    if (d > 2 * RADIUS) {
      const x = z.x,
        y = z.y
      move(z, Math.cos(z.angle), Math.sin(z.angle), 140)
      if (x === z.x && y === z.y) move(z, -Math.sin(z.angle), Math.cos(z.angle), 140)
    }
    for (const other of this.zombies) {
      if (other === z || other.health <= 0) continue
      const push = circles(z, other, RADIUS)
      if (push) move(z, push.x, push.y, Math.min(140, (push.depth * HZ) / 2))
    }
    if (d < 2 * RADIUS + 6 && this.tick >= z.attack && this.tick >= target.protectedUntil) {
      target.health -= 20
      z.attack = this.tick + HZ
      if (!target.health) target.respawn = this.tick + HZ * 4
    }
  }

  step() {
    this.tick++
    this.events = this.events.filter((e) => this.tick - e.tick < 12)
    this.drops = this.drops.filter((item) => item.expires > this.tick)
    for (const [spot, t] of this.taken) if (t <= this.tick) this.taken.delete(spot)
    const players = [...this.players.values()]
    for (const p of players) {
      const m = p.queue.shift()
      if (m) p.ack = m.seq
      if (!p.health) {
        if (this.tick >= p.respawn) {
          spawn(p, players)
          p.protectedUntil = this.tick + HZ * 4
        }
        continue
      }
      if (m) {
        // Never allow a later command to rewind further into the past.
        p.viewTick = clamp(
          m.viewTick ?? this.tick,
          Math.max(p.viewTick ?? 0, this.tick - REWIND),
          this.tick,
        )
        predict(p, m)
        this.act(p, m.action)
      }
      // A missing packet never extends movement or automatic fire.
      if (m || p.burst || p.reload) this.weapon(p, m?.fire ?? false)
      if (this.tick >= p.spawnAt) {
        this.spawnWalker(p)
        p.spawnAt = this.tick + HZ * 7
      }
    }
    for (const z of this.zombies) if (z.health > 0) this.walk(z, players)
    this.zombies = this.zombies.filter((z) => z.health > 0)
    this.positions.set(this.tick, new Map(this.zombies.map(({ id, x, y }) => [id, { x, y }])))
    this.positions.delete(this.tick - REWIND)
  }

  snapshot(p) {
    const players = []
    for (const q of this.players.values()) {
      const { id, name, x, y, angle, health, life, kills, reload } = q
      players.push({ id, name, x, y, angle, health, life, kills, reload, kind: equipped(q)?.kind })
    }
    return {
      type: STATE,
      tick: this.tick,
      ack: p.ack,
      slot: p.slot,
      inventory: p.inventory,
      respawn: p.respawn,
      players,
      zombies: this.zombies.filter((z) => distance(z, p) < VIEW),
      items: this.loot(p, VIEW).map(({ x, y, kind }) => ({ x, y, kind })),
      events: this.events
        .filter((e) => distance(e, p) < VIEW)
        .map((e) => {
          if (!e.receipt || e.player === p.id) return e
          const { receipt, ...visual } = e
          return visual
        }),
    }
  }
}
