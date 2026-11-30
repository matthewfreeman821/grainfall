// GPU port of packages/sim. Every rule here must stay bit-identical to the
// TypeScript reference; apps/web/test/parity.test.ts enforces that.

struct Params {
  width: u32,
  height: u32,
  seed: u32,
  step: u32,
  brushX: i32,
  brushY: i32,
  brushRadius: i32,
  brushMaterial: u32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> cells: array<u32>;
@group(0) @binding(2) var<storage, read_write> hashAcc: atomic<u32>;

const EMPTY: u32 = 0u;
const WATER: u32 = 1u;
const SAND: u32 = 2u;
const WALL: u32 = 3u;

fn mix32(v: u32) -> u32 {
  var x = v;
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}

fn blockRandom(bx: u32, by: u32) -> u32 {
  var h = mix32(params.seed + params.step * 0x9e3779b1u);
  h = mix32(h ^ (bx * 0x85ebca6bu));
  h = mix32(h ^ (by * 0xc2b2ae35u));
  return h;
}

// One thread per 2x2 block; blocks never overlap, so cells update in place.
@compute @workgroup_size(8, 8)
fn stepBlocks(@builtin(global_invocation_id) gid: vec3<u32>) {
  let bx = gid.x;
  let by = gid.y;
  let offset = params.step & 1u;
  let x0 = bx * 2u + offset;
  let y0 = by * 2u + offset;
  if (x0 + 1u >= params.width || y0 + 1u >= params.height) {
    return;
  }

  let w = params.width;
  let i = y0 * w + x0;
  var a = cells[i];
  var b = cells[i + 1u];
  var c = cells[i + w];
  var d = cells[i + w + 1u];
  let r = blockRandom(bx, by);
  var t: u32;

  if (a < WALL && c < WALL && a > c) { t = a; a = c; c = t; }
  if (b < WALL && d < WALL && b > d) { t = b; b = d; d = t; }

  if ((r & 1u) == 0u) {
    if (a < WALL && d < WALL && a > d && c >= a) { t = a; a = d; d = t; }
  } else if (b < WALL && c < WALL && b > c && d >= b) {
    t = b; b = c; c = t;
  }

  if ((r & 4u) != 0u) {
    if (c == WATER && d == EMPTY) { c = EMPTY; d = WATER; }
    if (c != EMPTY && d != EMPTY && a == WATER && b == EMPTY) { a = EMPTY; b = WATER; }
  } else {
    if (d == WATER && c == EMPTY) { d = EMPTY; c = WATER; }
    if (c != EMPTY && d != EMPTY && b == WATER && a == EMPTY) { b = EMPTY; a = WATER; }
  }

  cells[i] = a;
  cells[i + 1u] = b;
  cells[i + w] = c;
  cells[i + w + 1u] = d;
}

@compute @workgroup_size(8, 8)
fn paintBrush(@builtin(global_invocation_id) gid: vec3<u32>) {
  let side = u32(params.brushRadius * 2 + 1);
  if (gid.x >= side || gid.y >= side) {
    return;
  }
  let dx = i32(gid.x) - params.brushRadius;
  let dy = i32(gid.y) - params.brushRadius;
  if (dx * dx + dy * dy > params.brushRadius * params.brushRadius) {
    return;
  }
  let cx = params.brushX + dx;
  let cy = params.brushY + dy;
  if (cx < 0 || cy < 0 || cx >= i32(params.width) || cy >= i32(params.height)) {
    return;
  }
  let index = u32(cy) * params.width + u32(cx);
  if (params.brushMaterial == EMPTY || cells[index] == EMPTY) {
    cells[index] = params.brushMaterial;
  }
}

// Wrapping u32 sum of per-cell hashes: order-independent, so atomics are safe.
@compute @workgroup_size(64)
fn hashWorld(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.width * params.height) {
    return;
  }
  let m = cells[i];
  if (m != EMPTY) {
    atomicAdd(&hashAcc, mix32((i << 2u) | m));
  }
}
