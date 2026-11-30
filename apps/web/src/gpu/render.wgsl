struct View {
  width: u32,
  height: u32,
  canvasWidth: f32,
  canvasHeight: f32,
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> cells: array<u32>;

fn mix32(v: u32) -> u32 {
  var x = v;
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4<f32> {
  var corners = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(corners[vi], 0.0, 1.0);
}

fn cellAt(x: u32, y: u32) -> u32 {
  return cells[y * view.width + x];
}

@fragment
fn fs(@builtin(position) frag: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = frag.xy / vec2<f32>(view.canvasWidth, view.canvasHeight);
  let cx = min(u32(uv.x * f32(view.width)), view.width - 1u);
  let cy = min(u32(uv.y * f32(view.height)), view.height - 1u);
  let i = cy * view.width + cx;
  let m = cells[i];
  let grain = f32(mix32(i) & 255u) / 255.0;

  // Sky: a soft vertical gradient so empty space reads as depth, not void.
  var color = mix(vec3<f32>(0.035, 0.05, 0.10), vec3<f32>(0.075, 0.09, 0.17), uv.y);

  if (m == 2u) {
    color = vec3<f32>(0.86, 0.69, 0.35) * (0.82 + 0.26 * grain);
  } else if (m == 1u) {
    let surface = cy > 0u && cellAt(cx, cy - 1u) == 0u;
    var water = vec3<f32>(0.12, 0.38, 0.82) * (0.9 + 0.12 * grain);
    if (surface) {
      water = water + vec3<f32>(0.18, 0.2, 0.14);
    }
    color = water;
  } else if (m == 3u) {
    color = vec3<f32>(0.38, 0.40, 0.46) * (0.85 + 0.2 * grain);
  }
  return vec4<f32>(color, 1.0);
}
