// Contacts point OUT of the obstacle. Add (x,y) to the actor to separate it.
// Touching is legal. Sweeps still stop motion directed into a touching surface.
const EPS = 1e-7

function contact(nx, ny, depth) {
  if (depth <= EPS) return null
  return { nx, ny, depth, x: nx * depth, y: ny * depth }
}

export function circles(a, b, radius, otherRadius = radius) {
  const x = a.x - b.x,
    y = a.y - b.y,
    d = Math.hypot(x, y)
  return d ? contact(x / d, y / d, radius + otherRadius - d) : contact(1, 0, radius + otherRadius)
}

export function circleBox(p, b, r) {
  const x = p.x - b.x,
    y = p.y - b.y
  const dx = Math.abs(x) - b.half,
    dy = Math.abs(y) - b.half
  const sx = x < 0 ? -1 : 1,
    sy = y < 0 ? -1 : 1
  // Inside or aligned with a face, the nearest face also defines a normal
  // when the displacement from the closest point on the box is zero.
  if (dx <= 0 || dy <= 0) return dx >= dy ? contact(sx, 0, r - dx) : contact(0, sy, r - dy)
  const d = Math.hypot(dx, dy)
  return contact((sx * dx) / d, (sy * dy) / d, r - d)
}

// Cast the center along a unit vector. The expanded box has straight sides
// and four circular arcs, so a grazing corner doesn't hit an imaginary square.
function sweep(p, dx, dy, b, r, consider) {
  for (const side of [-1, 1]) {
    if (side * dx < -EPS) {
      const t = (b.x + side * (b.half + r) - p.x) / dx
      if (Math.abs(p.y + t * dy - b.y) <= b.half + EPS) consider(t, side, 0)
    }
    if (side * dy < -EPS) {
      const t = (b.y + side * (b.half + r) - p.y) / dy
      if (Math.abs(p.x + t * dx - b.x) <= b.half + EPS) consider(t, 0, side)
    }
    for (const other of [-1, 1]) {
      const corner = { x: b.x + side * b.half, y: b.y + other * b.half }
      const t = rayCircle(p, dx, dy, corner, r)
      if (!Number.isFinite(t)) continue
      const nx = (p.x + dx * t - corner.x) / r,
        ny = (p.y + dy * t - corner.y) / r
      if (side * nx >= 0 && other * ny >= 0 && nx * dx + ny * dy < -EPS) consider(t, nx, ny)
    }
  }
}

function separate(p, boxes, r, size) {
  p.x = Math.max(r, Math.min(size - r, p.x))
  p.y = Math.max(r, Math.min(size - r, p.y))
  for (let pass = 0; pass < 8; pass++) {
    let moved = false
    for (const b of boxes) {
      const c = circleBox(p, b, r)
      if (!c) continue
      p.x += c.x
      p.y += c.y
      moved = true
    }
    if (!moved) return
    p.x = Math.max(r, Math.min(size - r, p.x))
    p.y = Math.max(r, Math.min(size - r, p.y))
  }
  // An invalid spawn between touching boxes can alternate between two faces.
  // Find the nearest free exit along either axis of the cluster.
  let best = Infinity,
    exit
  for (const b of boxes) {
    for (const side of [-1, 1]) {
      for (const q of [
        { x: b.x + side * (b.half + r), y: p.y },
        { x: p.x, y: b.y + side * (b.half + r) },
      ]) {
        const d = Math.hypot(p.x - q.x, p.y - q.y)
        if (
          d < best &&
          q.x >= r &&
          q.y >= r &&
          q.x <= size - r &&
          q.y <= size - r &&
          !boxes.some((box) => circleBox(q, box, r))
        ) {
          best = d
          exit = q
        }
      }
    }
  }
  if (exit) Object.assign(p, exit)
}

export function slide(p, vx, vy, boxes, r, size) {
  separate(p, boxes, r, size)
  for (let pass = 0; pass < 5; pass++) {
    const length = Math.hypot(vx, vy)
    if (length < EPS) break
    const dx = vx / length,
      dy = vy / length
    let hit = length,
      nx = 0,
      ny = 0
    function consider(t, x, y) {
      if (t >= -EPS && t < hit) {
        hit = Math.max(0, t)
        nx = x
        ny = y
      }
    }
    if (dx) consider(((dx < 0 ? r : size - r) - p.x) / dx, -Math.sign(dx), 0)
    if (dy) consider(((dy < 0 ? r : size - r) - p.y) / dy, 0, -Math.sign(dy))
    for (const b of boxes) {
      if (Math.abs(p.x - b.x) <= b.half + r + length && Math.abs(p.y - b.y) <= b.half + r + length)
        sweep(p, dx, dy, b, r, consider)
    }
    p.x += dx * hit
    p.y += dy * hit
    if (hit === length) break
    // Remove only the component into the wall and sweep the remainder again.
    const dot = dx * nx + dy * ny
    vx = (dx - dot * nx) * (length - hit)
    vy = (dy - dot * ny) * (length - hit)
  }
}

// Slab test for a ray against an axis-aligned crate.
export function rayBox(origin, dx, dy, box) {
  let near = 0,
    far = Infinity
  for (const [offset, dir] of [
    [box.x - origin.x, dx],
    [box.y - origin.y, dy],
  ]) {
    if (Math.abs(dir) < 1e-9) {
      if (Math.abs(offset) > box.half) return Infinity
      continue
    }
    const a = (offset - box.half) / dir,
      b = (offset + box.half) / dir
    near = Math.max(near, Math.min(a, b))
    far = Math.min(far, Math.max(a, b))
  }
  return near <= far ? near : Infinity
}

export function rayCircle(origin, dx, dy, target, radius) {
  const x = target.x - origin.x,
    y = target.y - origin.y
  const along = x * dx + y * dy,
    across = x * dy - y * dx
  const disc = radius * radius - across * across
  if (disc < 0 || along + Math.sqrt(disc) < 0) return Infinity
  return Math.max(0, along - Math.sqrt(disc))
}
