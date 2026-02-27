// Shares permutation table + noise functions — inlined here to keep shaders self-contained

const PERM = array<u32, 512>(
  151u,160u,137u,91u,90u,15u,131u,13u,201u,95u,96u,53u,194u,233u,7u,225u,
  140u,36u,103u,30u,69u,142u,8u,99u,37u,240u,21u,10u,23u,190u,6u,148u,
  247u,120u,234u,75u,0u,26u,197u,62u,94u,252u,219u,203u,117u,35u,11u,32u,
  57u,177u,33u,88u,237u,149u,56u,87u,174u,20u,125u,136u,171u,168u,68u,175u,
  74u,165u,71u,134u,139u,48u,27u,166u,77u,146u,158u,231u,83u,111u,229u,122u,
  60u,211u,133u,230u,220u,105u,92u,41u,55u,46u,245u,40u,244u,102u,143u,54u,
  65u,25u,63u,161u,1u,216u,80u,73u,209u,76u,132u,187u,208u,89u,18u,169u,
  200u,196u,135u,130u,116u,188u,159u,86u,164u,100u,109u,198u,173u,186u,3u,64u,
  52u,217u,226u,250u,124u,123u,5u,202u,38u,147u,118u,126u,255u,82u,85u,212u,
  207u,206u,59u,227u,47u,16u,58u,17u,182u,189u,28u,42u,223u,183u,170u,213u,
  119u,248u,152u,2u,44u,154u,163u,70u,221u,153u,101u,155u,167u,43u,172u,9u,
  129u,22u,39u,253u,19u,98u,108u,110u,79u,113u,224u,232u,178u,185u,112u,104u,
  218u,246u,97u,228u,251u,34u,242u,193u,238u,210u,144u,12u,191u,179u,162u,241u,
  81u,51u,145u,235u,249u,14u,239u,107u,49u,192u,214u,31u,181u,199u,106u,157u,
  184u,84u,204u,176u,115u,121u,50u,45u,127u,4u,150u,254u,138u,236u,205u,93u,
  222u,114u,67u,29u,24u,72u,243u,141u,128u,195u,78u,66u,215u,61u,156u,180u,
  151u,160u,137u,91u,90u,15u,131u,13u,201u,95u,96u,53u,194u,233u,7u,225u,
  140u,36u,103u,30u,69u,142u,8u,99u,37u,240u,21u,10u,23u,190u,6u,148u,
  247u,120u,234u,75u,0u,26u,197u,62u,94u,252u,219u,203u,117u,35u,11u,32u,
  57u,177u,33u,88u,237u,149u,56u,87u,174u,20u,125u,136u,171u,168u,68u,175u,
  74u,165u,71u,134u,139u,48u,27u,166u,77u,146u,158u,231u,83u,111u,229u,122u,
  60u,211u,133u,230u,220u,105u,92u,41u,55u,46u,245u,40u,244u,102u,143u,54u,
  65u,25u,63u,161u,1u,216u,80u,73u,209u,76u,132u,187u,208u,89u,18u,169u,
  200u,196u,135u,130u,116u,188u,159u,86u,164u,100u,109u,198u,173u,186u,3u,64u,
  52u,217u,226u,250u,124u,123u,5u,202u,38u,147u,118u,126u,255u,82u,85u,212u,
  207u,206u,59u,227u,47u,16u,58u,17u,182u,189u,28u,42u,223u,183u,170u,213u,
  119u,248u,152u,2u,44u,154u,163u,70u,221u,153u,101u,155u,167u,43u,172u,9u,
  129u,22u,39u,253u,19u,98u,108u,110u,79u,113u,224u,232u,178u,185u,112u,104u,
  218u,246u,97u,228u,251u,34u,242u,193u,238u,210u,144u,12u,191u,179u,162u,241u,
  81u,51u,145u,235u,249u,14u,239u,107u,49u,192u,214u,31u,181u,199u,106u,157u,
  184u,84u,204u,176u,115u,121u,50u,45u,127u,4u,150u,254u,138u,236u,205u,93u,
  222u,114u,67u,29u,24u,72u,243u,141u,128u,195u,78u,66u,215u,61u,156u,180u
);

fn permHash(x: i32, y: i32, z: i32) -> u32 {
  return PERM[(PERM[(PERM[u32(x) & 255u] + u32(y)) & 255u] + u32(z)) & 255u];
}
fn gradDot(h: u32, gx: f32, gy: f32, gz: f32) -> f32 {
  let hh = h & 15u;
  if (hh == 0u)  { return  gx + gy; } if (hh == 1u)  { return -gx + gy; }
  if (hh == 2u)  { return  gx - gy; } if (hh == 3u)  { return -gx - gy; }
  if (hh == 4u)  { return  gx + gz; } if (hh == 5u)  { return -gx + gz; }
  if (hh == 6u)  { return  gx - gz; } if (hh == 7u)  { return -gx - gz; }
  if (hh == 8u)  { return  gy + gz; } if (hh == 9u)  { return -gy + gz; }
  if (hh == 10u) { return  gy - gz; } if (hh == 11u) { return -gy - gz; }
  if (hh == 12u) { return  gy + gx; } if (hh == 13u) { return -gy + gz; }
  if (hh == 14u) { return  gy - gx; }
  return -gy - gz;
}
fn fade(t: f32) -> f32 { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
fn gn3D(x: f32, y: f32, z: f32) -> f32 {
  let xi = i32(floor(x)) & 255; let yi = i32(floor(y)) & 255; let zi = i32(floor(z)) & 255;
  let xf = x - floor(x); let yf = y - floor(y); let zf = z - floor(z);
  let u = fade(xf); let v = fade(yf); let w = fade(zf);
  let aaa = gradDot(permHash(xi,   yi,   zi),   xf,     yf,     zf);
  let baa = gradDot(permHash(xi+1, yi,   zi),   xf-1.0, yf,     zf);
  let aba = gradDot(permHash(xi,   yi+1, zi),   xf,     yf-1.0, zf);
  let bba = gradDot(permHash(xi+1, yi+1, zi),   xf-1.0, yf-1.0, zf);
  let aab = gradDot(permHash(xi,   yi,   zi+1), xf,     yf,     zf-1.0);
  let bab = gradDot(permHash(xi+1, yi,   zi+1), xf-1.0, yf,     zf-1.0);
  let abb = gradDot(permHash(xi,   yi+1, zi+1), xf,     yf-1.0, zf-1.0);
  let bbb = gradDot(permHash(xi+1, yi+1, zi+1), xf-1.0, yf-1.0, zf-1.0);
  return mix(mix(mix(aaa,baa,u), mix(aba,bba,u), v), mix(mix(aab,bab,u), mix(abb,bbb,u), v), w);
}
fn fbm3(x: f32, y: f32, z: f32, oct: i32) -> f32 {
  var val = 0.0; var amp = 1.0; var mx = 0.0; var freq = 1.0;
  for (var i = 0; i < oct; i++) { val += gn3D(x*freq,y*freq,z*freq)*amp; mx += amp; amp *= 0.5; freq *= 2.0; }
  return val / mx;
}

// ── Uniforms ──────────────────────────────────────────────────────────────
struct GridUniforms {
  canvasAndGrid: vec4<f32>,  // x=canvasW, y=canvasH, z=gridRows, w=gridCols
  lineParams:    vec4<f32>,  // x=lineWidth, y=opacity, z=useNoiseMask(0/1), w=time
  lineColor:     vec4<f32>,  // rgba
  noiseParams:   vec4<f32>,  // x=maskScale, y=maskSpeed, zw=unused
}
@group(0) @binding(0) var<uniform> u: GridUniforms;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

@vertex fn vsMain(@builtin(vertex_index) vi: u32) -> VertexOut {
  var pos = array<vec2<f32>,4>(vec2(-1.,-1.),vec2(1.,-1.),vec2(-1.,1.),vec2(1.,1.));
  var uvs = array<vec2<f32>,4>(vec2(0.,1.),vec2(1.,1.),vec2(0.,0.),vec2(1.,0.));
  var o: VertexOut;
  o.position = vec4<f32>(pos[vi], 0., 1.);
  o.uv = uvs[vi];
  return o;
}

@fragment fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let cw = u.canvasAndGrid.x; let ch = u.canvasAndGrid.y;
  let rows = u.canvasAndGrid.z; let cols = u.canvasAndGrid.w;
  let lineWidth = u.lineParams.x;
  let opacity   = u.lineParams.y;
  let useMask   = u.lineParams.z;
  let time      = u.lineParams.w;

  let pixelPos = in.uv * vec2<f32>(cw, ch);
  let cellW = cw / cols;
  let cellH = ch / rows;
  let halfW = lineWidth * 0.5;

  // Distance to nearest vertical line
  var distV = 1e10f;
  for (var c = 1; c < i32(cols); c++) {
    let lineX = f32(c) * cellW;
    distV = min(distV, abs(pixelPos.x - lineX));
  }
  // Distance to nearest horizontal line
  var distH = 1e10f;
  for (var r = 1; r < i32(rows); r++) {
    let lineY = f32(r) * cellH;
    distH = min(distH, abs(pixelPos.y - lineY));
  }

  let dist = min(distV, distH);
  var alpha = 1.0 - smoothstep(halfW - 0.5, halfW + 0.5, dist);
  alpha *= opacity;

  // Noise mask
  if (useMask > 0.5) {
    let maskScale = u.noiseParams.x;
    let maskSpeed = u.noiseParams.y;
    var nm = fbm3(in.uv.x * maskScale, in.uv.y * maskScale, time * maskSpeed, 3);
    nm = nm * 0.5 + 0.5;
    nm = smoothstep(0.25, 0.75, nm);
    alpha *= nm;
  }

  if (alpha < 0.001) { discard; }

  return vec4<f32>(u.lineColor.xyz, alpha);
}
