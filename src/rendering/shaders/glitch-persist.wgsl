// glitch-persist.wgsl — Always-on subtle pixel-sort overlay
//
// Fullscreen pass that reads the composited scene and applies gentle
// horizontal pixel-sorting distortion to random bands. Only ~25% of
// the screen area is affected at any time — the rest passes through clean.
//
// uniforms: (time, seed, intensity, 0)

struct GlitchUniforms {
  params: vec4<f32>,   // x=time, y=seed, z=intensity (0..1), w=unused
}
@group(0) @binding(0) var<uniform> u: GlitchUniforms;
@group(0) @binding(1) var srcSampler: sampler;
@group(0) @binding(2) var srcTexture: texture_2d<f32>;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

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

// ── Vertex (fullscreen quad) ────────────────────────────────────────────────

@vertex fn vsMain(@builtin(vertex_index) vi: u32) -> VertexOut {
  var pos = array<vec2<f32>, 4>(
    vec2<f32>(-1., -1.),
    vec2<f32>( 1., -1.),
    vec2<f32>(-1.,  1.),
    vec2<f32>( 1.,  1.),
  );
  var uvs = array<vec2<f32>, 4>(
    vec2<f32>(0., 1.),
    vec2<f32>(1., 1.),
    vec2<f32>(0., 0.),
    vec2<f32>(1., 0.),
  );
  var o: VertexOut;
  o.position = vec4<f32>(pos[vi], 0., 1.);
  o.uv = uvs[vi];
  return o;
}

// ── Fragment ────────────────────────────────────────────────────────────────

@fragment fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let time      = u.params.x;
  let seed      = u.params.y;
  let intensity = u.params.z;

  // All textureSample calls in uniform control flow
  let orig = textureSample(srcTexture, srcSampler, in.uv);

  if (intensity < 0.001) { return orig; }

  // ── Fine bands (~55) cycling fast (~0.6 s) ──────────────────────────────
  let bandCount = 55.0;
  let bandIdx   = floor(in.uv.y * bandCount);
  let phase     = floor(time * 1.6);
  let bandHash  = hash21(vec2<f32>(bandIdx * 7.13, seed + phase));

  // ~30% of fine bands affected (threshold 0.70 instead of 0.62)
  let isGlitched = step(0.70, bandHash);
  let sortDir    = sign(bandHash - 0.85);
  let bandStr    = (bandHash - 0.70) * (1.0 / 0.30) * isGlitched;

  // Luminance-driven horizontal shift — max ~10 px at 1080p ≈ 0.009 UV
  let lum   = dot(orig.rgb, vec3<f32>(0.299, 0.587, 0.114));
  let shift = intensity * bandStr * lum * 0.009 * sortDir;

  // ── Occasional mega-burst bands (~8%) — displacement scaled by intensity ─
  let megaBandCount = 18.0;
  let megaIdx       = floor(in.uv.y * megaBandCount);
  let megaPhase     = floor(time * 3.0);
  let megaHash      = hash21(vec2<f32>(megaIdx * 11.7, seed * 2.3 + megaPhase));
  let isMega        = step(0.92, megaHash);
  let megaShift     = (megaHash - 0.5) * 0.14 * isMega;

  let totalShift = shift + megaShift * intensity;

  var uv = in.uv;
  uv.x  += totalShift;

  // Chromatic split — 3-channel with vertical G offset too
  let chromaOff = intensity * (bandStr * 0.006 + isMega * megaHash * 0.012);
  let r = textureSample(srcTexture, srcSampler, uv + vec2<f32>( chromaOff, 0.0)).r;
  let g = textureSample(srcTexture, srcSampler, uv + vec2<f32>( 0.0, chromaOff * 0.3)).g;
  let b = textureSample(srcTexture, srcSampler, uv - vec2<f32>( chromaOff, 0.0)).b;

  // Scanline on glitched bands — halved strength
  let scanline = sin(in.uv.y * 700.0 + time * 16.0) * 0.5 + 0.5;
  let scanFade = intensity * (bandStr * 0.05 + isMega * 0.09);

  // Brightness flicker on mega bands — less dark at lower intensity
  let flickerPhase = floor(time * 24.0);
  let flicker      = 1.0 - isMega * step(0.6, hash21(vec2<f32>(megaIdx, seed + flickerPhase))) * 0.28 * intensity;

  var col = vec3<f32>(r, g, b);
  col *= (1.0 - scanFade * scanline) * flicker;

  // Occasional full-band white flash on mega bands — halved
  let whiteFlash = isMega * step(0.88, hash21(vec2<f32>(megaIdx * 5.5, seed + flickerPhase)));
  col = mix(col, vec3<f32>(1.0, 1.0, 1.0), whiteFlash * intensity * 0.35);

  return vec4<f32>(col, orig.a);
}
