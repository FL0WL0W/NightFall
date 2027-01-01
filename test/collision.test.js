import test from 'node:test'
import assert from 'node:assert/strict'
import { circles, circleBox, slide, rayBox, rayCircle } from '../shared/collision.js'

const box = { x: 100, y: 100, half: 32 }
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b)

test('distant and tangent circles are clear, coincident centers separate', () => {
  const p = { x: 0, y: 0 }
  for (const x of [20, 1000]) assert.equal(circles(p, { x, y: 0 }, 10), null)
  assert.equal(circles(p, p, 10).x, 20)
  assert.equal(circles(p, { x: 19, y: 0 }, 10).x, -1)
})

test('one vector separates every sampled inside, edge and corner overlap', () => {
  for (let x = 50; x <= 150; x++)
    for (let y = 50; y <= 150; y++) {
      const c = circleBox({ x, y }, box, 18)
      if (c) assert.equal(circleBox({ x: x + c.x, y: y + c.y }, box, 18), null)
    }
  assert.equal(circleBox({ x: 51, y: 51 }, box, 18), null)
  close(circleBox({ x: 65, y: 64 }, box, 18).depth, 13)
})

test('high speed sweep, face sliding and a flush seam', () => {
  const p = { x: 20, y: 90 }
  slide(p, 500, 70, [box, { ...box, y: 164 }], 18, 1000)
  close(p.x, 50)
  close(p.y, 160)
  slide(p, -100, -500, [box], 18, 1000)
  close(p.x, 18)
  close(p.y, 18)
})

test('corner glancing, direct diagonal and a concave corner', () => {
  const p = { x: 20, y: 20 }
  slide(p, 200, 200, [box], 18, 1000)
  close(p.x, 68 - 18 / Math.SQRT2)
  close(p.y, p.x)
  slide(p, 100, -100, [box], 18, 1000)
  assert.ok(p.x > 150)
  const q = { x: 40, y: 40 }
  slide(
    q,
    100,
    100,
    [
      { ...box, x: 164 },
      { ...box, y: 164 },
    ],
    18,
    1000,
  )
  close(q.x, 114)
  close(q.y, 114)
})

test('embedded spawn between two touching crates escapes', () => {
  const p = { x: 132, y: 100 },
    boxes = [box, { ...box, x: 164 }]
  slide(p, 0, 0, boxes, 18, 1000)
  for (const b of boxes) assert.equal(circleBox(p, b, 18), null)
})

test('shot distances never go negative and handle parallel and tangent rays', () => {
  assert.equal(rayBox(box, 0, 1, box), 0)
  assert.equal(rayBox({ x: 67, y: 0 }, 0, 1, box), Infinity)
  assert.equal(rayBox({ x: 68, y: 0 }, 0, 1, box), 68)
  assert.equal(rayCircle(box, 1, 0, box, 18), 0)
  assert.equal(rayCircle({ x: 0, y: 118 }, 1, 0, box, 18), 100)
  assert.equal(rayCircle({ x: 120, y: 100 }, 1, 0, box, 18), Infinity)
})

test('an embedded spawn cannot be pushed through the map boundary', () => {
  const p = { x: 40, y: 100 },
    crate = { ...box, x: 60 }
  slide(p, 0, 0, [crate], 18, 1000)
  assert.ok(p.x >= 18)
  assert.equal(circleBox(p, crate, 18), null)
})
