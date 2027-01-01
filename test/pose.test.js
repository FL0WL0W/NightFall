import test from 'node:test'
import assert from 'node:assert/strict'
import { stride, weaponPose } from '../client/pose.js'
import { muzzle } from '../shared/shot.js'
import { weapons } from '../shared/world.js'

test('arm sway advances only with travel and settles on stopping, even when aiming', () => {
  const p = { x: 0, y: 0, life: 1, angle: 0 }
  let walk = stride(null, p, 10)
  for (let i = 1; i <= 5; i++) {
    p.angle = i
    walk = stride(walk, p, 10 + i * 50)
    assert.equal(walk.sway, 0)
  }
  p.x = 5
  walk = stride(walk, p, 280)
  assert.ok(walk.sway > 0)
  const phase = walk.phase
  walk = stride(walk, p, 320)
  assert.equal(walk.sway, 0)
  assert.equal(walk.phase, phase)
})

test('resting sprite tip matches the simulation at any angle and against cover', () => {
  for (const kind of Object.keys(weapons)) {
    for (const angle of [0, 0.77, -1.23, Math.PI])
      for (const x of [500, 752]) {
        const p = { x, y: 704, kind, angle }
        const { tip } = weaponPose(p, [], Infinity)
        const shot = muzzle(p)
        assert.ok(Math.hypot(tip.x - shot.x, tip.y - shot.y) < 1e-6)
      }
  }
})
