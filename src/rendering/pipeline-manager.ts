import backgroundWGSL  from './shaders/background.wgsl?raw'
import gridLinesWGSL   from './shaders/grid-lines.wgsl?raw'
import compositeWGSL   from './shaders/composite.wgsl?raw'
import pushWGSL        from './shaders/push.wgsl?raw'
import pixelSortWGSL   from './shaders/pixel-sort.wgsl?raw'
import glitchPersistWGSL from './shaders/glitch-persist.wgsl?raw'
import accentWGSL      from './shaders/accent.wgsl?raw'
import blendWGSL       from './shaders/blend.wgsl?raw'
import copyWGSL        from './shaders/copy.wgsl?raw'

// ── Bind-group layout helpers ─────────────────────────────────────────────────

function uniformOnly(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
  })
}

function uniformPlusSampledTexture(device: GPUDevice, count: number): GPUBindGroupLayout {
  const entries: GPUBindGroupLayoutEntry[] = [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
  ]
  for (let i = 0; i < count; i++) {
    entries.push({ binding: 1 + i * 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} })
    entries.push({ binding: 2 + i * 2, visibility: GPUShaderStage.FRAGMENT, texture: {} })
  }
  return device.createBindGroupLayout({ entries })
}

function sampledTextureOnly(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    ],
  })
}

// ── Alpha blending descriptor ─────────────────────────────────────────────────

function alphaBlend(): GPUBlendState {
  return {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one',       dstFactor: 'one-minus-src-alpha', operation: 'add' },
  }
}

// ── Shader module with compile-error reporting ────────────────────────────────

async function makeShaderModule(device: GPUDevice, label: string, code: string): Promise<GPUShaderModule> {
  const module = device.createShaderModule({ label, code })
  const info   = await module.getCompilationInfo()
  const errors = info.messages.filter(m => m.type === 'error')
  if (errors.length > 0) {
    const details = errors.map(e => `  line ${e.lineNum}: ${e.message}`).join('\n')
    throw new Error(`WGSL compile error in [${label}]:\n${details}`)
  }
  // Log warnings
  info.messages.filter(m => m.type === 'warning').forEach(w =>
    console.warn(`[WGSL warn ${label}] line ${w.lineNum}: ${w.message}`)
  )
  return module
}

// ── Pipeline factory ──────────────────────────────────────────────────────────

async function makePipeline(
  device: GPUDevice,
  label: string,
  shaderSrc: string,
  layout: GPUPipelineLayout,
  format: GPUTextureFormat,
  blend?: GPUBlendState,
): Promise<GPURenderPipeline> {
  const module = await makeShaderModule(device, label, shaderSrc)
  return device.createRenderPipeline({
    label,
    layout,
    vertex:    { module, entryPoint: 'vsMain', buffers: [] },
    fragment:  { module, entryPoint: 'fsMain', targets: [{ format, blend }] },
    primitive: { topology: 'triangle-strip', stripIndexFormat: 'uint32' },
  })
}

// ── PipelineManager ───────────────────────────────────────────────────────────

export interface Pipelines {
  background:   GPURenderPipeline   // no blend (opaque)
  gridLines:    GPURenderPipeline   // alpha blend
  composite:    GPURenderPipeline   // alpha blend  (normal media)
  push:         GPURenderPipeline   // no blend (opaque, scissor handles clip)
  pixelSort:    GPURenderPipeline   // alpha blend  (pixel-sort transition)
  accent:        GPURenderPipeline   // alpha blend  (normal blend-mode accent)
  accentBlend:   GPURenderPipeline   // alpha blend  (blend-mode accent)
  blend:         GPURenderPipeline   // alpha blend  (blend-mode media)
  glitchPersist: GPURenderPipeline   // no blend     (fullscreen persistent glitch overlay)
  copy:          GPURenderPipeline   // no blend     (backdrop snapshot, rgba8unorm target)
  finalBlit:     GPURenderPipeline   // no blend     (intermediate → canvas blit, canvasFormat target)
}

export class PipelineManager {
  pipelines!: Pipelines

  // Call this after construction — throws with a descriptive error if any shader fails
  async init(device: GPUDevice, canvasFormat: GPUTextureFormat): Promise<void> {
    const bd = 'rgba8unorm' as GPUTextureFormat

    const bgLayout        = device.createPipelineLayout({ bindGroupLayouts: [uniformOnly(device)] })
    const gridLayout      = device.createPipelineLayout({ bindGroupLayouts: [uniformOnly(device)] })
    const compositeLayout = device.createPipelineLayout({ bindGroupLayouts: [uniformPlusSampledTexture(device, 1)] })
    const pushLayout      = device.createPipelineLayout({ bindGroupLayouts: [uniformPlusSampledTexture(device, 1)] })
    const accentLayout    = device.createPipelineLayout({ bindGroupLayouts: [uniformPlusSampledTexture(device, 1)] })
    const blendLayout     = device.createPipelineLayout({ bindGroupLayouts: [uniformPlusSampledTexture(device, 2)] })
    const copyLayout      = device.createPipelineLayout({ bindGroupLayouts: [sampledTextureOnly(device)] })

    const pixelSortLayout     = device.createPipelineLayout({ bindGroupLayouts: [uniformPlusSampledTexture(device, 1)] })
    const glitchPersistLayout = device.createPipelineLayout({ bindGroupLayouts: [uniformPlusSampledTexture(device, 1)] })

    const [background, gridLines, composite, push, pixelSort, accent, accentBlend, blend, glitchPersist, copy, finalBlit] =
      await Promise.all([
        makePipeline(device, 'background',     backgroundWGSL,     bgLayout,              bd),
        makePipeline(device, 'gridLines',      gridLinesWGSL,      gridLayout,            bd, alphaBlend()),
        makePipeline(device, 'composite',      compositeWGSL,      compositeLayout,       bd, alphaBlend()),
        makePipeline(device, 'push',           pushWGSL,           pushLayout,            bd),
        makePipeline(device, 'pixelSort',      pixelSortWGSL,      pixelSortLayout,       bd, alphaBlend()),
        makePipeline(device, 'accent',         accentWGSL,         accentLayout,          bd, alphaBlend()),
        makePipeline(device, 'accentBlend',    accentWGSL,         accentLayout,          bd, alphaBlend()),
        makePipeline(device, 'blend',          blendWGSL,          blendLayout,           bd, alphaBlend()),
        makePipeline(device, 'glitchPersist',  glitchPersistWGSL,  glitchPersistLayout,   bd),
        makePipeline(device, 'copy',           copyWGSL,           copyLayout,            bd),
        makePipeline(device, 'finalBlit',      copyWGSL,           copyLayout,            canvasFormat),
      ])

    this.pipelines = { background, gridLines, composite, push, pixelSort, accent, accentBlend, blend, glitchPersist, copy, finalBlit }
    console.log('[PipelineManager] all pipelines compiled OK')
  }
}
