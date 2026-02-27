// accent.wgsl — Solid / gradient color accent cell with octree/subdiv reveal
//
// Instead of horizontal stripe bands, the cell is recursively subdivided (BSP)
// into rectangles of varying sizes.  Each sub-rect has its own staggered reveal
// timing, creating a structured, data-corruption aesthetic.
// The accent bleeds beyond the cell border with a smooth edge fade so it mixes
// with the background rather than hard-clipping at the cell boundary.

struct AccentUniforms {
  rect:   vec4<f32>,   // x=originX, y=originY, z=sizeW, w=sizeH  (normalized 0..1)
  params:   vec4<f32>,   // x=opacity, y=fillMode(0=solid/1=grad), z=blendMode(0-5), w=accentTimeOffset
  color1:   vec4<f32>,   // rgba  (used for solid and grad start)
  color2:   vec4<f32>,   // rgba  (grad end; unused for solid)
  animTime: vec4<f32>,   // x=globalTime (seconds), yzw unused
  accentScaleShift: vec4<f32>, // x=accentScale, y=shiftX, z=shiftY, w=unused
}
@group(0) @binding(0) var<uniform> u: AccentUniforms;
@group(0) @binding(1) var backdropSampler: sampler;
@group(0) @binding(2) var backdropTexture: texture_2d<f32>;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,          // 0..1 within expanded quad
  @location(1) screenUV: vec2<f32>,    // 0..1 in canvas (for blend-mode backdrop sample)
}

// How far (fraction of cell size) the accent extends beyond the cell boundary
const BLEED: f32 = 0.12;

// ── Hash ────────────────────────────────────────────────────────────────────

fn hash11(p: f32) -> f32 {
  var x = fract(p * 0.1031);
  x *= x + 33.33;
  x *= x + x;
  return fract(x);
}

fn hash21(p: vec2<f32>) -> f32 {
  var p3 = fract(p.xyx * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// ── Blend mode helpers ──────────────────────────────────────────────────────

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
  return src; // 0 = normal
}

// ── Vertex ──────────────────────────────────────────────────────────────────

@vertex fn vsMain(@builtin(vertex_index) vi: u32) -> VertexOut {
  var localPos = array<vec2<f32>, 4>(
    vec2<f32>(0., 0.),
    vec2<f32>(1., 0.),
    vec2<f32>(0., 1.),
    vec2<f32>(1., 1.),
  );

  let cellOrigin = u.rect.xy;
  let cellSize   = u.rect.zw;
  let t          = u.animTime.x + u.params.w * 6.2831;
  let accentScale  = u.accentScaleShift.x;

  // Gentle floating drift
  let drift = vec2<f32>(
    sin(t * 0.31) * 0.005 * cellSize.x,
    cos(t * 0.23) * 0.005 * cellSize.y,
  );

  // Scale pulse — very subtle
  let scalePulse = accentScale * (1.0 + sin(t * 0.47) * 0.008);

  // Expand quad beyond cell bounds for bleed
  let totalScale = scalePulse * (1.0 + BLEED * 2.0);

  var p = localPos[vi];
  p = (p - 0.5) * totalScale + 0.5;
  p = cellOrigin + p * cellSize + drift;

  let ndcX = p.x * 2.0 - 1.0;
  let ndcY = -(p.y * 2.0 - 1.0);

  var o: VertexOut;
  o.position = vec4<f32>(ndcX, ndcY, 0., 1.);
  o.uv = localPos[vi];
  o.screenUV = vec2<f32>((ndcX + 1.0) * 0.5, (1.0 - ndcY) * 0.5);

  return o;
}

// ── BSP Subdivision mask ────────────────────────────────────────────────────
// Recursively splits the cell into rectangles of varying sizes (like a
// quadtree / BSP). Each final sub-rect has an independent reveal time,
// producing a structured, data-corruption reveal pattern.

fn subdivMask(rawUV: vec2<f32>, time: f32, phaseOffset: f32) -> f32 {
  let cycleRaw = time * 0.15 + phaseOffset;
  let cycleIdx = floor(cycleRaw);
  let cycle    = fract(cycleRaw);
  let sweep    = cycle * 1.3 - 0.15;

  // Remap expanded-quad UV → original cell space
  let bf  = BLEED / (1.0 + BLEED * 2.0);
  let uv  = (rawUV - bf) / (1.0 - bf * 2.0);

  // BSP traversal: track which sub-rect this pixel lands in
  var lo     = vec2<f32>(0.0);
  var hi     = vec2<f32>(1.0);
  var cellId = phaseOffset * 100.0;
  var stopped = false;

  for (var level = 0u; level < 5u; level++) {
    if (stopped) { continue; }

    let size = hi - lo;
    let subdHash = hash21(vec2<f32>(cellId + f32(level) * 17.3, cycleIdx * 5.7 + phaseOffset));

    // Probability of further subdivision decreases at deeper levels
    let subdivProb = 0.82 - f32(level) * 0.17;
    if (subdHash > subdivProb) {
      stopped = true;
      continue;
    }

    // Split direction: prefer longer axis, with hash-based randomness
    let splitV = select(size.y > size.x, size.x >= size.y, fract(subdHash * 13.7) > 0.5);

    if (splitV) {
      let splitPos = lo.x + size.x * (0.3 + fract(subdHash * 7.3) * 0.4);
      if (uv.x < splitPos) {
        hi.x = splitPos;
      } else {
        lo.x = splitPos;
        cellId += 97.0;
      }
    } else {
      let splitPos = lo.y + size.y * (0.3 + fract(subdHash * 11.3) * 0.4);
      if (uv.y < splitPos) {
        hi.y = splitPos;
      } else {
        lo.y = splitPos;
        cellId += 97.0;
      }
    }
    cellId += 1.0;
  }

  // Each final sub-rect reveals at its own time
  let revealHash = hash21(vec2<f32>(cellId * 13.7, cycleIdx * 7.3 + phaseOffset));
  let reveal     = revealHash * 0.8 + 0.1;

  // Subtle soft border between adjacent sub-rects
  let borderDist = min(min(uv.x - lo.x, hi.x - uv.x), min(uv.y - lo.y, hi.y - uv.y));
  let borderSoft = smoothstep(0.0, 0.004, max(borderDist, 0.0));

  // Per-element random changing opacity — each sub-rect breathes independently
  let opacitySeed  = hash21(vec2<f32>(cellId * 3.1, cycleIdx * 11.7 + phaseOffset * 2.3));
  let opacityPhase = opacitySeed * 6.2831;               // random start phase
  let opacitySpeed = 0.4 + opacitySeed * 0.6;            // each rect oscillates at its own speed
  let opacityWave  = sin(time * opacitySpeed + opacityPhase) * 0.5 + 0.5;  // 0..1
  // Also re-roll per time step for some rects to get sudden flicker
  let flickerHash  = hash21(vec2<f32>(cellId * 7.7, floor(time * 1.8) + cycleIdx));
  let flicker      = select(1.0, 0.3 + flickerHash * 0.7, flickerHash > 0.85);
  let elemOpacity  = mix(0.35, 1.0, opacityWave) * flicker;

  let edge = 0.05;
  return smoothstep(reveal - edge, reveal + edge, sweep) * borderSoft * elemOpacity;
}

// ── Gentle glitch color distortion ──────────────────────────────────────────
// Very subtle — only ~8% of blocks get a tiny chromatic shift.

fn glitchColor(srcColor: vec3<f32>, uv: vec2<f32>, time: f32, phaseOffset: f32) -> vec3<f32> {
  let cycleIdx = floor(time * 0.15 + phaseOffset);
  let blockX = floor(uv.x * 5.0);
  let blockY = floor(uv.y * 5.0);
  let blockHash = hash21(vec2<f32>(
    blockX * 7.3 + blockY * 11.0,
    floor(time * 1.2) + phaseOffset + cycleIdx
  ));

  if (blockHash < 0.92) { return srcColor; }

  let splitAmt = (blockHash - 0.92) * 0.04;
  var col = srcColor;
  let direction = sign(blockHash - 0.96);
  col.r = clamp(col.r + splitAmt * direction, 0.0, 1.0);
  col.b = clamp(col.b - splitAmt * direction, 0.0, 1.0);

  return col;
}

// ── Fragment ─────────────────────────────────────────────────────────────────

@fragment fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let opacity     = u.params.x;
  let fillMode    = i32(round(u.params.y));
  let blendMode   = i32(round(u.params.z));
  let phaseOffset = u.params.w;
  let time        = u.animTime.x;

  // ── Edge fade for bleed region ──
  let bf = BLEED / (1.0 + BLEED * 2.0);
  let distFromEdge = min(min(in.uv.x, 1.0 - in.uv.x), min(in.uv.y, 1.0 - in.uv.y));
  let edgeFade = smoothstep(0.0, bf, distFromEdge);

  // ── Remap UV to original cell space for gradient ──
  let cellUV = (in.uv - bf) / (1.0 - bf * 2.0);

  // Compute accent source colour
  var srcColor: vec3<f32>;
  if (fillMode == 0) {
    srcColor = u.color1.rgb;
  } else {
    srcColor = mix(u.color1.rgb, u.color2.rgb, clamp(cellUV.y, 0.0, 1.0));
  }

  // Gentle chromatic distortion
  srcColor = glitchColor(srcColor, cellUV, time, phaseOffset);

  // BSP subdivision mask — controls reveal pattern
  let mask = subdivMask(in.uv, time, phaseOffset);
  let maskedOpacity = opacity * mask * edgeFade;

  if (blendMode == 0) {
    return vec4<f32>(srcColor, maskedOpacity);
  }

  // Blend modes: read backdrop and blend
  let backdrop = textureSample(backdropTexture, backdropSampler, in.screenUV).rgb;
  let blended  = applyBlend(blendMode, backdrop, srcColor);
  return vec4<f32>(blended, maskedOpacity);
}
