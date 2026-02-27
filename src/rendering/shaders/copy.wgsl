// copy.wgsl — Fullscreen blit: copies the current render target → backdrop texture
// Used before any blend-mode draw to snapshot the current composited state.
// This is a simple pass-through — no uniforms needed.

@group(0) @binding(0) var srcSampler: sampler;
@group(0) @binding(1) var srcTexture: texture_2d<f32>;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

@vertex fn vsMain(@builtin(vertex_index) vi: u32) -> VertexOut {
  // Full-screen triangle strip covering NDC [-1,1] x [-1,1]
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

@fragment fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  return textureSample(srcTexture, srcSampler, in.uv);
}
