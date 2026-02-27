// pixel-sort.wgsl — Octree/BSP glitch transition
//
// Each cell is subdivided into rectangles (matching the accent octree style).
// Sub-rects stagger in/out independently with chromatic aberration and subtle
// data-corruption artefacts.  The quad bleeds beyond the cell border.
//
// uniforms:
//   rect:   cell position (originX, originY, sizeW, sizeH)
//   params: (progress 0→1, mediaAspect, cellAspect, isNew 0/1)
//   extra:  (time, seed, 0, 0)

struct PixelSortUniforms {
  rect:   vec4<f32>,
  params: vec4<f32>,
  extra:  vec4<f32>,
}
@group(0) @binding(0) var<uniform> u: PixelSortUniforms;
@group(0) @binding(1) var mediaSampler: sampler;
@group(0) @binding(2) var mediaTexture: texture_2d<f32>;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) cellUV: vec2<f32>,
}

const BLEED: f32 = 0.10;

// ── Hash ────────────────────────────────────────────────────────────────────

fn hash21(p: vec2<f32>) -> f32 {
  var p3 = fract(p.xyx * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// ── Vertex ───────────────────────────────────────────────────────────────────

@vertex fn vsMain(@builtin(vertex_index) vi: u32) -> VertexOut {
  var pos = array<vec2<f32>, 4>(
    vec2<f32>(0., 0.),
    vec2<f32>(1., 0.),
    vec2<f32>(0., 1.),
    vec2<f32>(1., 1.),
  );
  var uvs = array<vec2<f32>, 4>(
    vec2<f32>(0., 0.),
    vec2<f32>(1., 0.),
    vec2<f32>(0., 1.),
    vec2<f32>(1., 1.),
  );

  let mediaAspect = u.params.y;
  let cellAspect  = u.params.z;
  let cellOrigin  = u.rect.xy;
  let cellSize    = u.rect.zw;

  // Expand quad beyond cell bounds for bleed
  var p = pos[vi];
  p = (p - 0.5) * (1.0 + BLEED * 2.0) + 0.5;
  p = cellOrigin + p * cellSize;

  var o: VertexOut;
  o.position = vec4<f32>(p.x * 2.0 - 1.0, -(p.y * 2.0 - 1.0), 0., 1.);

  // Aspect-ratio-correct UV — remap expanded quad back through cell space
  var scaleX = 1.0;
  var scaleY = 1.0;
  if (mediaAspect > cellAspect) {
    scaleX = cellAspect / mediaAspect;
  } else {
    scaleY = mediaAspect / cellAspect;
  }
  let bf = BLEED / (1.0 + BLEED * 2.0);
  let cellLocal = (uvs[vi] - bf) / (1.0 - bf * 2.0);
  o.uv = (cellLocal - 0.5) * vec2<f32>(scaleX, scaleY) + 0.5;
  o.cellUV = uvs[vi];  // raw 0..1 within expanded quad

  return o;
}

// ── BSP subdivision ─────────────────────────────────────────────────────────
// Returns vec3(revealHash, borderSoft, cellId) — same octree logic as accent.

fn bspSubdiv(rawUV: vec2<f32>, seed: f32) -> vec3<f32> {
  let bf = BLEED / (1.0 + BLEED * 2.0);
  let uv = (rawUV - bf) / (1.0 - bf * 2.0);

  var lo     = vec2<f32>(0.0);
  var hi     = vec2<f32>(1.0);
  var cellId = seed * 100.0;
  var stopped = false;

  for (var level = 0u; level < 5u; level++) {
    if (stopped) { continue; }

    let size = hi - lo;
    let subdHash = hash21(vec2<f32>(cellId + f32(level) * 17.3, seed * 5.7 + 3.1));

    let subdivProb = 0.82 - f32(level) * 0.15;
    if (subdHash > subdivProb) {
      stopped = true;
      continue;
    }

    let splitV = select(size.y > size.x, size.x >= size.y, fract(subdHash * 13.7) > 0.5);

    if (splitV) {
      let splitPos = lo.x + size.x * (0.3 + fract(subdHash * 7.3) * 0.4);
      if (uv.x < splitPos) { hi.x = splitPos; }
      else { lo.x = splitPos; cellId += 97.0; }
    } else {
      let splitPos = lo.y + size.y * (0.3 + fract(subdHash * 11.3) * 0.4);
      if (uv.y < splitPos) { hi.y = splitPos; }
      else { lo.y = splitPos; cellId += 97.0; }
    }
    cellId += 1.0;
  }

  let revealHash = hash21(vec2<f32>(cellId * 13.7, seed * 7.3));
  let borderDist = min(min(uv.x - lo.x, hi.x - uv.x), min(uv.y - lo.y, hi.y - uv.y));
  let borderSoft = smoothstep(0.0, 0.005, max(borderDist, 0.0));

  return vec3<f32>(revealHash, borderSoft, cellId);
}

// ── Fragment ────────────────────────────────────────────────────────────────

@fragment fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let progress      = u.params.x;
  let isNew         = u.params.w;
  let time          = u.extra.x;
  let seed          = u.extra.y;
  let glitchIntensity = u.extra.z;   // 0..1 from ProjectConfig.glitchIntensity

  // ── All texture samples in uniform control flow ──────────────────────────

  // Chromatic split — scaled by glitchIntensity
  let chromaAmt = 0.011 * glitchIntensity * smoothstep(0.0, 0.35, progress) * (1.0 - smoothstep(0.65, 1.0, progress));
  let orig   = textureSample(mediaTexture, mediaSampler, in.uv);
  let rShift = textureSample(mediaTexture, mediaSampler, in.uv + vec2<f32>( chromaAmt,        0.0)).r;
  let gShift = textureSample(mediaTexture, mediaSampler, in.uv + vec2<f32>( 0.0,  chromaAmt * 0.4)).g;
  let bShift = textureSample(mediaTexture, mediaSampler, in.uv + vec2<f32>(-chromaAmt,        0.0)).b;

  // Digital tears — horizontal bands that rip sideways (VHS-style)
  // 22% of bands get large horizontal displacement during mid-transition
  let tearBand    = floor(in.cellUV.y * 32.0);
  let tearSeed    = hash21(vec2<f32>(tearBand * 3.17, floor(time * 12.0 + seed * 5.0)));
  let tearShiftUV = (tearSeed - 0.5) * 0.11 * glitchIntensity;
  let origTear    = textureSample(mediaTexture, mediaSampler,
                                  in.uv + vec2<f32>(tearShiftUV, 0.0));

  // ── Edge fade ───────────────────────────────────────────────────────────
  let bf = BLEED / (1.0 + BLEED * 2.0);
  let distFromEdge = min(min(in.cellUV.x, 1.0 - in.cellUV.x),
                         min(in.cellUV.y, 1.0 - in.cellUV.y));
  let edgeFade = smoothstep(0.0, bf, distFromEdge);

  // ── BSP subdivision ─────────────────────────────────────────────────────
  let bsp        = bspSubdiv(in.cellUV, seed);
  let revealHash = bsp.x;
  let borderSoft = bsp.y;
  let cellId     = bsp.z;

  // ── Per-rect visibility — sharper edges ─────────────────────────────────
  var rectAlpha: f32;
  let edge = 0.05;

  if (isNew < 0.5) {
    let disappearAt = revealHash * 0.7 + 0.1;
    rectAlpha = 1.0 - smoothstep(disappearAt - edge, disappearAt + edge, progress);
  } else {
    let appearAt = revealHash * 0.6 + 0.15;
    rectAlpha = smoothstep(appearAt - edge, appearAt + edge, progress);
  }

  // ── Per-rect glitch zone ─────────────────────────────────────────────────
  let transitionMoment = revealHash * 0.7 + 0.1;
  let nearTransition   = 1.0 - smoothstep(0.0, 0.22, abs(progress - transitionMoment));

  // Fast flicker — scaled by intensity (less darkness drop at lower intensity)
  let flickerSeed = hash21(vec2<f32>(cellId * 7.7,  floor(time * 14.0) + seed));
  let whiteSeed   = hash21(vec2<f32>(cellId * 3.3,  floor(time * 20.0) + seed));
  let blackSeed   = hash21(vec2<f32>(cellId * 11.1, floor(time * 20.0 + 0.5) + seed));
  let flickerMin  = 1.0 - 0.75 * glitchIntensity;   // 0.25 at full, 1.0 at zero
  let flicker     = mix(1.0, flickerMin + flickerSeed * (1.0 - flickerMin), nearTransition);

  // ── Colour composition ───────────────────────────────────────────────────
  var col = orig.rgb;

  // Full 3-channel chroma split near each rect's moment
  col.r = mix(col.r, rShift, nearTransition * 1.0);
  col.g = mix(col.g, gShift, nearTransition * 0.7);
  col.b = mix(col.b, bShift, nearTransition * 1.0);

  // Global chroma throughout entire transition
  let globalPhase = smoothstep(0.0, 0.3, progress) * (1.0 - smoothstep(0.7, 1.0, progress));
  col.r = mix(col.r, rShift, globalPhase * 0.20 * glitchIntensity);
  col.b = mix(col.b, bShift, globalPhase * 0.20 * glitchIntensity);

  // Digital tear: 22% of horizontal bands rip sideways
  let isTear    = step(0.78, tearSeed);
  let tearPhase = smoothstep(0.08, 0.45, progress) * (1.0 - smoothstep(0.55, 0.92, progress));
  col = mix(col, origTear.rgb, isTear * tearPhase);

  // Scanlines — scaled by intensity
  let scanline = sin(in.cellUV.y * 550.0 + time * 25.0) * 0.5 + 0.5;
  col *= 1.0 - nearTransition * 0.22 * glitchIntensity * scanline;

  // Horizontal corruption lines (yellow) — threshold rises at lower intensity (fewer lines)
  let corruptHThresh = 0.85 + (1.0 - glitchIntensity) * 0.1;
  let corruptH = step(corruptHThresh, hash21(vec2<f32>(floor(in.cellUV.y * 280.0), time * 12.0 + seed)));
  col += vec3<f32>(1.0, 0.95, 0.1) * corruptH * nearTransition * 0.55 * glitchIntensity;

  // Vertical colour streaks (blue-magenta) — threshold rises at lower intensity
  let corruptVThresh = 0.90 + (1.0 - glitchIntensity) * 0.07;
  let corruptV = step(corruptVThresh, hash21(vec2<f32>(floor(in.cellUV.x * 110.0), time * 8.0 + seed * 2.1)));
  col += vec3<f32>(0.1, 0.2, 1.0) * corruptV * nearTransition * 0.40 * glitchIntensity;

  // White flash on individual cells — threshold & strength scale with intensity
  let whiteThresh = 0.80 + (1.0 - glitchIntensity) * 0.15;
  let whiteFlash  = step(whiteThresh, whiteSeed) * nearTransition;
  col = mix(col, vec3<f32>(1.0), whiteFlash * 0.45 * glitchIntensity);

  // Black dropout — threshold & strength scale with intensity
  let blackThresh = 0.87 + (1.0 - glitchIntensity) * 0.10;
  let blackFlash  = step(blackThresh, blackSeed) * nearTransition;
  col = mix(col, vec3<f32>(0.0), blackFlash * 0.42 * glitchIntensity);

  let alpha = rectAlpha * borderSoft * edgeFade * flicker;
  return vec4<f32>(col, alpha);
}
