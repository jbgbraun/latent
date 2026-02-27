// composite.wgsl — Renders a media image into a grid cell with aspect-ratio correction

struct CellUniforms {
  rect: vec4<f32>,   // x=originX, y=originY, z=sizeW, w=sizeH  (normalized 0..1)
  params: vec4<f32>,   // x=opacity,  y=mediaAspect, z=cellAspect, w=unused
}
@group(0) @binding(0) var<uniform> u: CellUniforms;
@group(0) @binding(1) var mediaSampler: sampler;
@group(0) @binding(2) var mediaTexture: texture_2d<f32>;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

@vertex fn vsMain(@builtin(vertex_index) vi: u32) -> VertexOut {
  // Unit quad in NDC space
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

  let cellOrigin = u.rect.xy;
  let cellSize   = u.rect.zw;

  // Map unit quad → cell in normalized canvas coords (top-left origin, Y down)
  var p = cellOrigin + pos[vi] * cellSize;

  // Convert to WebGPU NDC: x: [0,1]→[-1,1],  y: [0,1]→[1,-1]  (Y-flip)
  var o: VertexOut;
  o.position = vec4<f32>(p.x * 2.0 - 1.0, -(p.y * 2.0 - 1.0), 0., 1.);

  // Aspect-ratio-correct UV (letter/pillar-box so image fills cell without distortion)
  let mediaAspect = u.params.y;
  let cellAspect  = u.params.z;
  var scaleX = 1.0;
  var scaleY = 1.0;
  if (mediaAspect > cellAspect) {
    // Image is wider → scale down X to fit height
    scaleX = cellAspect / mediaAspect;
  } else {
    // Image is taller → scale down Y to fit width
    scaleY = mediaAspect / cellAspect;
  }
  var uv = uvs[vi];
  uv = (uv - 0.5) * vec2<f32>(scaleX, scaleY) + 0.5;
  o.uv = uv;

  return o;
}

@fragment fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let col = textureSample(mediaTexture, mediaSampler, in.uv);
  let opacity = u.params.x;
  return vec4<f32>(col.rgb, col.a * opacity);
}
