import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Game } from '../shared/game.js'
import { blocked, camps, makeGun, HZ } from '../shared/world.js'
import { Timeline, interpolate } from '../client/timeline.js'

function input(seq, props = {}) {
  return { type: 'input', seq, dx: 0, dy: 0, angle: 0, fire: false, ...props }
}
function advance(g, n) {
  for (let i = 0; i < n; i++) g.step()
}

test('server ignores positions, rejects duplicate, invalid and excessive movement', () => {
  const g = new Game(),
    p = g.join('p')
  assert.equal(g.input(p, input(1, { dx: 2 })), false)
  assert.equal(g.input(p, input(1, { angle: NaN })), false)
  assert.equal(g.input(p, input(1, { action: { type: 'swap', slot: 5, to: -1 } })), false)
  assert.equal(g.input(p, input(1, { x: 3000, dx: 1, dy: 1 })), true)
  assert.equal(g.input(p, input(1)), false)
  g.step()
  assert.ok(Math.abs(Math.hypot(p.x - 500, p.y - 500) - 250 / HZ) < 1e-6)
  const old = p.x
  for (let i = 2; i < 100; i++) g.input(p, input(i, { dx: 1 }))
  g.step()
  assert.ok(p.x - old <= 250 / HZ + 1e-6)
  assert.ok(p.queue.length <= 12)
})

test('player prediction agrees after ack, replay and reordered snapshots', () => {
  const g = new Game(),
    p = g.join('p'),
    view = new Timeline()
  const original = g.snapshot(p)
  view.accept(original, p.id)
  for (let i = 1; i <= 60; i++) {
    const m = input(i, { dx: -1, dy: -1 })
    view.apply(m)
    g.input(p, m)
    if (i % 4 === 0) view.accept(g.snapshot(p), p.id)
    g.step()
  }
  assert.equal(view.me.x, p.x)
  assert.equal(view.me.y, p.y)
  assert.equal(blocked(p.x, p.y), false)
  assert.equal(view.accept(original, p.id), false)
  view.accept(g.snapshot(p), p.id)
  assert.equal(view.pending.length, 0)
})

test('remote motion interpolates across the angle seam but never across a respawn', () => {
  const a = { id: 3, x: 0, y: 0, angle: 3.1, life: 1 }
  const b = { ...a, x: 100, y: 50, angle: -3.1 }
  const [mid] = interpolate([a], [b], 0.5)
  assert.equal(mid.x, 50)
  assert.equal(mid.y, 25)
  assert.ok(Math.abs(mid.angle - Math.PI) < 1e-8)
  assert.equal(interpolate([a], [{ ...b, life: 2 }], 0.7)[0].x, 0)
  const view = new Timeline()
  for (const tick of [100, 103, 109]) view.accept({ tick, players: [{ ...a, x: tick }], zombies: [] }, 3)
  const x = view.sample(16).players[0].x
  assert.ok(x > 103 && x < 109)
  assert.equal(view.sample(300).players[0].x, 109)
})

test('gun spots are accessible, pickup is exclusive and dropped ammo is conserved', () => {
  for (const camp of camps) for (const spot of camp.spawns) assert.ok(!blocked(spot.x, spot.y))
  const g = new Game(),
    a = g.join('a'),
    b = g.join('b')
  a.x = b.x = 387
  a.y = b.y = 644
  for (const p of [a, b]) g.input(p, input(1, { action: { type: 'pickup' } }))
  g.step()
  assert.equal(a.inventory[1].kind, 'ak')
  assert.equal(b.inventory[1], null)
  g.act(a, { type: 'swap', slot: 1, to: 3 })
  g.act(a, { type: 'equip', slot: 3 })
  a.inventory[3].mag = 13
  g.act(a, { type: 'drop', slot: 3 })
  g.pickup(b)
  assert.equal(b.inventory[1].mag, 13)
  assert.equal(g.drops.length, 0)
})

test('semi, burst, automatic and interruptible single-shell reload', () => {
  const g = new Game(),
    p = g.join('p')
  for (const [kind, used] of [
    ['eagle', 1],
    ['ak', 4],
    ['m16', 3],
  ]) {
    p.inventory[0] = makeGun(kind)
    const full = p.inventory[0].mag
    p.nextShot = 0
    for (let i = 0; i < 30; i++) {
      g.input(p, input(p.lastSeq + 1, { fire: true }))
      g.step()
    }
    assert.equal(p.inventory[0].mag, full - used)
    g.input(p, input(p.lastSeq + 1))
    g.step()
  }
  const gun = (p.inventory[0] = makeGun('shotgun'))
  gun.mag = 1
  g.startReload(p)
  advance(g, 45)
  assert.equal(gun.mag, 2)
  g.weapon(p, true)
  assert.equal(gun.mag, 1)
  assert.equal(p.reload, 0)
  assert.equal(g.events.at(-1).rays.length, 8)
})

test('hitscan selects the first walker, respects cover and bounds rewind', () => {
  const g = new Game(),
    p = g.join('p')
  const z = { x: 600, y: 500, id: 2, health: 100 }
  g.zombies = [{ x: 750, y: 500, id: 3, health: 100 }, z]
  g.shoot(p)
  assert.equal(z.health, 20)
  assert.equal(g.zombies[0].health, 100)
  g.positions.set(1, new Map([[z.id, { x: 600, y: 500 }]]))
  z.y = 560
  g.tick = 12
  p.viewTick = 1
  g.shoot(p)
  assert.equal(p.kills, 1)
  z.health = 100
  g.tick = 30
  g.shoot(p)
  assert.equal(z.health, 100)
  p.y = 704
  z.y = 704
  z.x = 1000
  assert.equal(g.shoot(p)[0].target, null)
  assert.equal(z.health, 100)
})

test('death and respawn happen on server time, disconnect clears world', () => {
  const g = new Game(),
    p = g.join('p')
  g.zombies.push({ id: 2, x: p.x + 32, y: p.y, health: 100, attack: 0 })
  p.protectedUntil = 0
  p.health = 20
  g.step()
  assert.equal(p.health, 0)
  advance(g, 4 * HZ)
  assert.equal(p.health, 100)
  assert.equal(p.life, 2)
  g.leave(p.id)
  assert.equal(g.zombies.length, 0)
})
