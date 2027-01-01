import test from 'node:test'
import assert from 'node:assert/strict'
import { Game } from '../shared/game.js'
import { makeGun, weapons } from '../shared/world.js'
import { aimAngle, resolveShot, verifyShot, barrelLength, muzzle, spreadAt } from '../shared/shot.js'

test('the shooter can replay every pellet from serialized receipts, observers get visuals only', () => {
  for (const kind of Object.keys(weapons)) {
    const g = new Game(),
      p = g.join('one'),
      other = g.join('two')
    p.inventory[0] = makeGun(kind)
    g.zombies = [{ x: 580, y: 500, id: 55, health: 100, attack: 0 }]
    g.input(p, { type: 'input', seq: 1, angle: 0, fire: true, dx: 0, dy: 0 })
    g.step()
    const event = JSON.parse(JSON.stringify(g.snapshot(p))).events[0]
    assert.equal(event.receipt.seq, 1)
    assert.equal(g.snapshot(other).events[0].receipt, undefined)
    const data = { ...event, ...event.receipt }
    assert.ok(verifyShot(data))
    assert.equal(data.rays.length, weapons[kind].pellets ?? 1)
    assert.equal(data.rays[0].target, 55)
    data.rays[0].target = 99
    assert.equal(verifyShot(data), false)
    data.rays = resolveShot(data).rays
    data.rays[0].x += 0.01
    assert.equal(verifyShot(data), false)
  }
})

test('forged weapon, origin, damage, ammo, seed and target cannot dictate a hit', () => {
  const g = new Game(),
    p = g.join('one')
  const z = { x: 400, y: 500, id: 99, health: 100, attack: 0 }
  g.zombies = [z]
  g.tick = 80
  const forged = {
    type: 'input',
    seq: 1,
    dx: 0,
    dy: 0,
    angle: 0,
    fire: true,
    viewTick: -1e9,
    x: 350,
    kind: 'shotgun',
    mag: 999,
    damage: 999,
    target: 99,
    rolls: [0],
    rays: [{ target: 99 }],
  }
  assert.equal(g.input(p, forged), true)
  g.step()
  assert.equal(z.health, 100)
  const e = g.events[0]
  assert.equal(e.x, 500 + barrelLength('eagle'))
  assert.equal(e.receipt.shooter.x, 500)
  assert.equal(e.kind, 'eagle')
  assert.equal(e.rays[0].target, null)
  assert.equal(e.receipt.viewTick, 66)
  assert.equal(p.inventory[0].mag, 6)
  assert.equal(g.input(p, forged), false)
  for (let seq = 2; seq <= 12; seq++) {
    g.input(p, { ...forged, seq, fire: seq % 2 === 1 })
    g.step()
  }
  assert.equal(p.inventory[0].mag, 6)
})

test('each muzzle follows the actual sprite tip through a full turn', async () => {
  const { readFile } = await import('node:fs/promises')
  for (const [kind, gun] of Object.entries(weapons)) {
    const png = await readFile(new URL('../client/assets/' + kind + 'Top.png', import.meta.url))
    const width = png.readUInt32BE(16)
    assert.equal(gun.spriteWidth, width)
    const long = ['ak', 'm16', 'shotgun'].includes(kind)
    const reach = ((long ? 5 : 48) + width) * 0.56
    const offset = (long ? 23 : 8) * 0.56
    for (let i = 0; i < 16; i++) {
      const angle = (i * Math.PI) / 8
      const shot = resolveShot({
        shooter: { x: 500, y: 500 },
        angle,
        kind,
        targets: [],
        rolls: Array(gun.pellets ?? 1).fill(0.5),
      })
      assert.ok(Math.abs(shot.x - (500 + Math.cos(angle) * reach - Math.sin(angle) * offset)) < 1e-6)
      assert.ok(Math.abs(shot.y - (500 + Math.sin(angle) * reach + Math.cos(angle) * offset)) < 1e-6)
    }
  }
})

test('point-blank targets and crates interrupt long barrels and prevent hits behind cover', () => {
  const actor = { x: 500, y: 500, angle: 0, kind: 'shotgun' }
  const near = { x: 540, y: 500 + 23 * 0.56, id: 4 }
  const tip = muzzle(actor, [near])
  assert.equal(tip.x, 522)
  assert.equal(tip.blocked, true)
  const g = new Game(),
    p = g.join('test')
  p.inventory[0] = makeGun('shotgun')
  p.x = 750
  p.y = 704
  g.zombies = [{ x: 890, y: 704, id: 92, health: 100 }]
  const rays = g.shoot(p)
  assert.ok(rays.every((ray) => ray.x === 781 && ray.target === null))
  assert.equal(g.zombies[0].health, 100)
  const event = g.events[0]
  assert.ok(verifyShot({ ...event, ...event.receipt }))
  assert.equal(verifyShot({ ...event, ...event.receipt, x: p.x }), false)
})

test('crosshair half width matches both outer pellet paths and scales with distance', () => {
  for (const [kind, gun] of Object.entries(weapons)) {
    assert.equal(spreadAt(kind, -20), 0)
    assert.equal(spreadAt(kind, 400), 2 * spreadAt(kind, 200))
    for (const roll of [0, 1 - 1e-12]) {
      const shot = resolveShot({
        shooter: { x: 500, y: 500 },
        angle: 0,
        kind,
        targets: [],
        rolls: Array(gun.pellets ?? 1).fill(roll),
      })
      const ray = shot.rays.at(roll === 0 ? 0 : -1)
      const projected = 400 * Math.abs((ray.y - shot.y) / (ray.x - shot.x))
      assert.ok(Math.abs(projected - spreadAt(kind, 400)) < 1e-6)
    }
  }
  assert.ok(spreadAt('shotgun', 400) > spreadAt('ak', 400) * 6)
})

test('off-center guns converge on the cursor at every range beyond the muzzle', () => {
  for (const kind of Object.keys(weapons)) {
    for (const distance of [90, 300, 600])
      for (let i = 0; i < 24; i++) {
        const dx = distance * Math.cos((i * Math.PI) / 12),
          dy = distance * Math.sin((i * Math.PI) / 12)
        const angle = aimAngle(kind, dx, dy)
        assert.ok(angle >= -Math.PI && angle <= Math.PI)
        const tip = muzzle({ x: 500, y: 500, kind, angle })
        const across = (500 + dx - tip.x) * Math.sin(angle) - (500 + dy - tip.y) * Math.cos(angle)
        assert.ok(Math.abs(across) < 1e-6)
      }
  }
})
