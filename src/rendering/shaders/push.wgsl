// push.wgsl — Horizontal push transition for a single cell
// The "outgoing" cell slides left, the "incoming" cell slides in from the right.
// progress: 0 = start (old fully visible), 1 = end (new fully visible)

struct PushUniforms {
  rect: vec4<f32>,   // x=originX, y=originY, z=sizeW, w=sizeH  (normalized 0..1)
  params: vec4<f32>,   // x=progress, y=mediaAspect, z=cellAspect, w=isNew (0=old/1=new)
}
@group(0) @binding(0) var<uniform> u: PushUniforms;
@group(0) @binding(1) var mediaSampler: sampler;
@group(0) @binding(2) var mediaTexture: texture_2d<f32>;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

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

  let progress    = u.params.x;
  let mediaAspect = u.params.y;
  let cellAspect  = u.params.z;
  let isNew       = u.params.w;   // 1.0 = incoming frame, 0.0 = outgoing frame

  let cellOrigin  = u.rect.xy;
  let cellSize    = u.rect.zw;

  // Horizontal offset in normalized canvas units:
  //   outgoing: slides from 0 → -cellSize.x  (exits left)
  //   incoming: slides from +cellSize.x → 0  (enters from right)
  var offsetX: f32;
  if (isNew > 0.5) {
    // Ease-in-out via smoothstep for nicer feel
    let easedProgress = smoothstep(0.0, 1.0, progress);
    offsetX = cellSize.x * (1.0 - easedProgress);
  } else {
    let easedProgress = smoothstep(0.0, 1.0, progress);
    offsetX = -cellSize.x * easedProgress;
  }

  var p = cellOrigin + pos[vi] * cellSize;
  p.x += offsetX;

  var o: VertexOut;
  o.position = vec4<f32>(p.x * 2.0 - 1.0, -(p.y * 2.0 - 1.0), 0., 1.);

  // Aspect-ratio-correct UV
  var scaleX = 1.0;
  var scaleY = 1.0;
  if (mediaAspect > cellAspect) {
    scaleX = cellAspect / mediaAspect;
  } else {
    scaleY = mediaAspect / cellAspect;
  }
  var uv = uvs[vi];
  uv = (uv - 0.5) * vec2<f32>(scaleX, scaleY) + 0.5;
  o.uv = uv;

  return o;
}

@fragment fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let col = textureSample(mediaTexture, mediaSampler, in.uv);
  return col;
}
