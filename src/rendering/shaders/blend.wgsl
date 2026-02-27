// blend.wgsl — Media cell with blend modes (reads backdrop texture)
// Used when a media cell has blendMode != 0 (normal).
// The backdrop texture must be snapshotted (via copy.wgsl) before this draw.

struct BlendUniforms {
  rect: vec4<f32>,   // x=originX, y=originY, z=sizeW, w=sizeH  (normalized 0..1)
  params: vec4<f32>,   // x=opacity, y=blendMode(0-5), z=mediaAspect, w=cellAspect
}
@group(0) @binding(0) var<uniform> u: BlendUniforms;
@group(0) @binding(1) var mediaSampler:   sampler;
@group(0) @binding(2) var mediaTexture:   texture_2d<f32>;
@group(0) @binding(3) var backdropSampler: sampler;
@group(0) @binding(4) var backdropTexture: texture_2d<f32>;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,          // aspect-corrected media UV
  @location(1) screenUV: vec2<f32>,    // canvas UV for backdrop sample
}

// ── Blend helpers ────────────────────────────────────────────────────────────

fn blendMultiply(b: vec3<f32>, s: vec3<f32>) -> vec3<f32> { return b * s; }
fn blendScreen(b: vec3<f32>, s: vec3<f32>) -> vec3<f32> { return b + s - b * s; }
fn blendAdd(b: vec3<f32>, s: vec3<f32>) -> vec3<f32> { return clamp(b + s, vec3<f32>(0.), vec3<f32>(1.)); }
fn blendDifference(b: vec3<f32>, s: vec3<f32>) -> vec3<f32> { return abs(b - s); }
fn blendNegate(b: vec3<f32>, s: vec3<f32>) -> vec3<f32> { return 1.0 - abs(1.0 - b - s); }

fn applyBlend(mode: i32, backdrop: vec3<f32>, src: vec3<f32>) -> vec3<f32> {
  if (mode == 1) { return blendMultiply(backdrop, src); }
  if (mode == 2) { return blendScreen(backdrop, src); }
  if (mode == 3) { return blendAdd(backdrop, src); }
  if (mode == 4) { return blendDifference(backdrop, src); }
  if (mode == 5) { return blendNegate(backdrop, src); }
  return src; // 0 = normal (shouldn't hit blend.wgsl but handle gracefully)
}

// ── Vertex ────────────────────────────────────────────────────────────────────

@vertex fn vsMain(@builtin(vertex_index) vi: u32) -> VertexOut {
  var localPos = array<vec2<f32>, 4>(
    vec2<f32>(0., 0.),
    vec2<f32>(1., 0.),
    vec2<f32>(0., 1.),
    vec2<f32>(1., 1.),
  );

  let cellOrigin  = u.rect.xy;
  let cellSize    = u.rect.zw;
  let mediaAspect = u.params.z;
  let cellAspect  = u.params.w;

  var p = cellOrigin + localPos[vi] * cellSize;
  let ndcX = p.x * 2.0 - 1.0;
  let ndcY = -(p.y * 2.0 - 1.0);

  var o: VertexOut;
  o.position = vec4<f32>(ndcX, ndcY, 0., 1.);

  // Aspect-ratio-correct UV
  var scaleX = 1.0;
  var scaleY = 1.0;
  if (mediaAspect > cellAspect) {
    scaleX = cellAspect / mediaAspect;
  } else {
    scaleY = mediaAspect / cellAspect;
  }
  var uv = localPos[vi];
  uv = (uv - 0.5) * vec2<f32>(scaleX, scaleY) + 0.5;
  o.uv = uv;

  o.screenUV = vec2<f32>((ndcX + 1.0) * 0.5, (1.0 - ndcY) * 0.5);

  return o;
}

// ── Fragment ─────────────────────────────────────────────────────────────────

@fragment fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let opacity   = u.params.x;
  let blendMode = i32(round(u.params.y));

  let mediaColor   = textureSample(mediaTexture,    mediaSampler,    in.uv).rgb;
  let backdropColor = textureSample(backdropTexture, backdropSampler, in.screenUV).rgb;

  let blended = applyBlend(blendMode, backdropColor, mediaColor);
  return vec4<f32>(blended, opacity);
}
