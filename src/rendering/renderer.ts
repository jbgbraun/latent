import type { ProjectConfig } from '../config'
import { TimelineEngine } from '../engine/timeline-engine'
import type { LayoutSnapshot, CellAssignment } from '../engine/layout-generator'
import type { RenderState } from '../engine/timeline-engine'
import { PipelineManager } from './pipeline-manager'
import { TextureManager } from './texture-manager'
import { VideoFrameProvider, CLIP_MANIFEST } from './video-frame-provider'
import { DataStreamLayer } from './data-stream-layer'
import { SynthEngine } from '../audio/synth-engine'

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

// ── Renderer ──────────────────────────────────────────────────────────────────

export class Renderer {
  private device!: GPUDevice
  private context!: GPUCanvasContext
  private canvasFormat!: GPUTextureFormat
  private canvas: HTMLCanvasElement

  private pipelines!: PipelineManager
  textures!: TextureManager
  videoFrames!: VideoFrameProvider
  private dataStream!: DataStreamLayer
  private synth: SynthEngine = new SynthEngine()
  private synthStarted = false

  private timeline: TimelineEngine
  config: ProjectConfig

  // Off-screen textures
  private backdropTexture!: GPUTexture      // backdrop snapshot for blend modes (rgba8unorm, TEXTURE_BINDING)
  private intermediateTexture!: GPUTexture  // all drawing goes here first, then blit to canvas (rgba8unorm, TEXTURE_BINDING | RENDER_ATTACHMENT)

  // Samplers
  private linearSampler!: GPUSampler
  private nearestSampler!: GPUSampler

  // RAF
  private rafId: number | null = null
  private startWallTime = 0
  private pausedAt = 0
  isPlaying = false

  // Debug: throttled logging
  private lastDiagTime = -10

  // Callback exposed to UI
  onTimeUpdate?: (time: number) => void

  constructor(canvas: HTMLCanvasElement, config: ProjectConfig) {
    this.canvas  = canvas
    this.config  = config
    this.timeline = new TimelineEngine(config)
  }

  // ── Init ────────────────────────────────────────────────────────────────────

  async init(): Promise<void> {
    if (!navigator.gpu) throw new Error('WebGPU not supported')
    const adapter = await navigator.gpu.requestAdapter()
    if (!adapter) throw new Error('No WebGPU adapter found')
    this.device = await adapter.requestDevice()

    this.canvasFormat = navigator.gpu.getPreferredCanvasFormat()
    this.context = this.canvas.getContext('webgpu') as GPUCanvasContext
    this.context.configure({ device: this.device, format: this.canvasFormat, alphaMode: 'opaque' })

    this.pipelines = new PipelineManager()
    await this.pipelines.init(this.device, this.canvasFormat)
    this.textures  = new TextureManager(this.device)
    this.videoFrames = new VideoFrameProvider(this.device)
    await this.videoFrames.preloadAll([...CLIP_MANIFEST])

    this.linearSampler = this.device.createSampler({
      magFilter: 'linear', minFilter: 'linear',
      addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
    })
    this.nearestSampler = this.device.createSampler({
      magFilter: 'nearest', minFilter: 'nearest',
    })

    this.rebuildBackdrop()
    this.dataStream = new DataStreamLayer(this.device, this.config.canvasWidth, this.config.canvasHeight)

    // Preload all stills and WAIT until they're cached before generating timeline
    const allImageItems = this.config.layers.flatMap(l => l.mediaItems).filter(m => m.imageUrl)
    await this.textures.awaitPreload(allImageItems)

    this.timeline.startRolling(this.config)

    // Log first snapshot to verify placement
    const snap0 = this.timeline.getSnapshot(0)
    if (snap0) {
      const stills = snap0.assignments.filter(a => a.mediaItem?.imageUrl)
      const videos = snap0.assignments.filter(a => a.mediaItem?.clipId)
      const accents = snap0.assignments.filter(a => a.isAccent)
      const texts  = snap0.assignments.filter(a => a.isText)
      console.log(`[Renderer] snapshot 0: ${videos.length} video, ${stills.length} stills, ${accents.length} accent, ${texts.length} text`)
      for (const s of stills) {
        console.log(`  still: ${s.mediaItem!.id} at row=${s.cellRow} col=${s.cellCol} ${s.spanRows}x${s.spanCols}`)
      }
      for (const t of texts) {
        console.log(`  text: "${t.textHeadline}" at row=${t.cellRow} col=${t.cellCol} ${t.spanRows}x${t.spanCols}`)
      }
    }

    console.log('[Renderer] init complete. canvasFormat:', this.canvasFormat,
      'canvas:', this.canvas.width, 'x', this.canvas.height,
      'textureCache:', this.textures.cacheSize)
  }

  // ── Config update ─────────────────────────────────────────────────────────

  updateConfig(config: ProjectConfig): void {
    this.config = config
    this.timeline.startRolling(config)
    this.rebuildBackdrop()
    // Fire-and-forget preload for any new image URLs
    const imgs = config.layers.flatMap(l => l.mediaItems).filter(m => m.imageUrl)
    this.textures.awaitPreload(imgs)
  }

  private rebuildBackdrop(): void {
    if (this.backdropTexture)     this.backdropTexture.destroy()
    if (this.intermediateTexture) this.intermediateTexture.destroy()
    this.dataStream?.resize(this.config.canvasWidth, this.config.canvasHeight)
    const size: [number, number] = [this.config.canvasWidth, this.config.canvasHeight]
    this.backdropTexture = this.device.createTexture({
      size,
      format: 'rgba8unorm',
      usage:  GPUTextureUsage.TEXTURE_BINDING |
              GPUTextureUsage.COPY_DST        |
              GPUTextureUsage.RENDER_ATTACHMENT,
    })
    // intermediateTexture is the true render target for all passes.
    // It must have TEXTURE_BINDING so it can be sampled by copy.wgsl (backdrop snapshot)
    // and by finalBlit.wgsl (blit to canvas).
    this.intermediateTexture = this.device.createTexture({
      size,
      format: 'rgba8unorm',
      usage:  GPUTextureUsage.TEXTURE_BINDING |
              GPUTextureUsage.RENDER_ATTACHMENT,
    })
  }

  // ── Playback ──────────────────────────────────────────────────────────────

  play(): void {
    if (this.isPlaying) return
    this.isPlaying = true
    this.startWallTime = performance.now() / 1000 - this.pausedAt

    // Start synth on first play (must come from user gesture)
    if (!this.synthStarted) {
      this.synthStarted = true
      this.synth.start().then(() => {
        // Wire all loaded clips through the synth reverb
        this.videoFrames?.initSynthAudio(this.synth)
        this.synth.resume()
      }).catch(() => {})
    } else {
      this.synth.resume()
    }

    this.videoFrames?.resumePlayback()
    this.rafLoop()
  }

  pause(): void {
    if (!this.isPlaying) return
    this.isPlaying = false
    this.pausedAt = performance.now() / 1000 - this.startWallTime
    if (this.rafId !== null) { cancelAnimationFrame(this.rafId); this.rafId = null }
    this.videoFrames?.pausePlayback()
    this.synth.pause()
  }

  reset(): void {
    this.pausedAt = 0
    this.startWallTime = performance.now() / 1000
    this.timeline.startRolling(this.config)
    this.videoFrames?.resetPlayback()
  }

  destroy(): void {
    this.pause()
    this.videoFrames?.destroyAll()
    this.textures?.destroyAll()
    this.dataStream?.destroy()
    this.backdropTexture?.destroy()
    this.intermediateTexture?.destroy()
    this.synth.destroy()
    this.synthStarted = false
  }

  get currentTime(): number {
    if (this.isPlaying) return performance.now() / 1000 - this.startWallTime
    return this.pausedAt
  }

  // ── Audio export helpers ──────────────────────────────────────────────────

  /** Start the synth if not already started, wire clip audio, return the
   *  MediaStream that captures all audio output for video export. */
  async ensureAudioStarted(): Promise<void> {
    if (!this.synthStarted) {
      this.synthStarted = true
      await this.synth.start()
      this.videoFrames?.initSynthAudio(this.synth)
    }
  }

  getAudioRecordStream(): MediaStream | null {
    return this.synth.getRecordStream()
  }

  private rafLoop(): void {
    const tick = () => {
      if (!this.isPlaying) return
      const t = this.currentTime
      this.timeline.extendIfNeeded(t)
      this.renderFrame(t)
      this.onTimeUpdate?.(t)
      this.rafId = requestAnimationFrame(tick)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  // ── renderFrame ───────────────────────────────────────────────────────────
  //
  // All drawing goes to intermediateTexture (rgba8unorm, TEXTURE_BINDING).
  // For preview (targetView == undefined): blit intermediate → canvas at the end.
  // For PNG export (targetView supplied):  draw directly into caller's texture instead.

  renderFrame(time: number, targetView?: GPUTextureView): void {
    // PNG export supplies its own targetView; preview uses intermediateTexture
    const renderView = targetView ?? this.intermediateTexture.createView()

    this.device.pushErrorScope('validation')
    this.device.pushErrorScope('out-of-memory')

    const ce = this.device.createCommandEncoder()

    this.drawBackground(ce, renderView, time)
    this.drawDataStreamLayer(ce, renderView, time)

    const state = this.timeline.evaluate(time)
    if (state) {
      // Diagnostic: log snapshot contents once near start
      if (time - this.lastDiagTime > 10) {
        this.lastDiagTime = time
        const snap = state.current
        const stills = snap.assignments.filter(a => a.mediaItem?.imageUrl)
        const videos = snap.assignments.filter(a => a.mediaItem?.clipId)
        const accents = snap.assignments.filter(a => a.isAccent)
        const texts  = snap.assignments.filter(a => a.isText)
        console.log(`[Renderer@${time.toFixed(1)}s] ${videos.length} video, ${stills.length} stills, ${accents.length} accent, ${texts.length} text | cache=${this.textures.cacheSize}`)
        if (texts.length > 0) console.log(`  text: "${texts[0].textHeadline.replace(/\n/g, '\\n')}"`)

      }
      this.drawState(ce, renderView, state, time)
    }

    // Persistent glitch overlay — applied after scene, before grid lines
    if (!targetView) {
      this.drawPersistentGlitch(ce, renderView, time)
    }

    if (this.config.showGridLines) {
      this.drawGridLines(ce, renderView, time)
    }

    // Preview only: blit intermediateTexture → canvas
    if (!targetView) {
      this.blitToCanvas(ce)
    }

    this.device.queue.submit([ce.finish()])

    this.device.popErrorScope().then(e => { if (e) console.error('[WebGPU OOM]', e.message) })
    this.device.popErrorScope().then(e => { if (e) console.error('[WebGPU Validation]', e.message) })
  }

  // ── Background ────────────────────────────────────────────────────────────

  private drawBackground(ce: GPUCommandEncoder, view: GPUTextureView, time: number): void {
    const cfg = this.config
    const buf = this.makeUniformBuffer(new Float32Array([
      cfg.solidColor[0], cfg.solidColor[1], cfg.solidColor[2], 1.0,
      cfg.noiseScale, cfg.noiseSpeed, time, cfg.backgroundMode === 'noiseGradient' ? 1.0 : 0.0,
      cfg.noiseComplexity, cfg.noiseLow, cfg.noiseHigh, 0.0,
      cfg.noiseColor1[0], cfg.noiseColor1[1], cfg.noiseColor1[2], 1.0,
      cfg.noiseColor2[0], cfg.noiseColor2[1], cfg.noiseColor2[2], 1.0,
      cfg.grainScale, cfg.grainOpacity, cfg.grainSoftness, cfg.grainEnabled ? 1.0 : 0.0,
      cfg.grainAnimated ? time : 0.0, 0.0, 0.0, 0.0,
    ]))
    const pl = this.pipelines.pipelines.background
    const bindGroup = this.device.createBindGroup({
      layout: pl.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: buf } }],
    })
    const pass = ce.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
    })
    pass.setPipeline(pl)
    pass.setBindGroup(0, bindGroup)
    pass.draw(4)
    pass.end()
  }

  // ── Data stream layer ─────────────────────────────────────────────────────
  // Canvas2D overlay composited between background and media cells.
  // Transparent areas let the background show through.

  private drawDataStreamLayer(ce: GPUCommandEncoder, view: GPUTextureView, time: number): void {
    this.dataStream.tick(time)
    const tex = this.dataStream.getTexture()
    if (!tex) return

    // Snapshot current intermediate (background) into backdrop so negate blend can read it
    this.copyToBackdrop(ce)

    // Full-canvas negate blend (mode 5) — transparent canvas areas negate-with-black = identity
    const buf = this.makeUniformBuffer(new Float32Array([
      0, 0, 1, 1,       // rect: full canvas
      1.0, 5.0, 1.0, 1.0, // opacity=1.0, blendMode=5(negate), mediaAspect=1, cellAspect=1
    ]))
    const pl = this.pipelines.pipelines.blend
    const bg = this.device.createBindGroup({
      layout: pl.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: buf } },
        { binding: 1, resource: this.linearSampler },
        { binding: 2, resource: tex.createView() },
        { binding: 3, resource: this.linearSampler },
        { binding: 4, resource: this.backdropTexture.createView() },
      ],
    })
    const pass = ce.beginRenderPass({ colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }] })
    pass.setPipeline(pl)
    pass.setBindGroup(0, bg)
    pass.draw(4)
    pass.end()
  }

  // ── Grid lines ────────────────────────────────────────────────────────────


  private drawGridLines(ce: GPUCommandEncoder, view: GPUTextureView, time: number): void {
    const cfg   = this.config
    const color = cfg.gridLineColor
    const buf = this.makeUniformBuffer(new Float32Array([
      cfg.canvasWidth, cfg.canvasHeight, cfg.gridRows, cfg.gridCols,
      cfg.gridLineWidth, cfg.gridLineOpacity, cfg.gridLineNoiseMask ? 1.0 : 0.0, time,
      color[0], color[1], color[2], 1.0,
      cfg.gridLineNoiseScale, cfg.gridLineNoiseSpeed, 0.0, 0.0,
    ]))
    const pl = this.pipelines.pipelines.gridLines
    const bindGroup = this.device.createBindGroup({
      layout: pl.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: buf } }],
    })
    const pass = ce.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }],
    })
    pass.setPipeline(pl)
    pass.setBindGroup(0, bindGroup)
    pass.draw(4)
    pass.end()
  }

  // ── Draw state ────────────────────────────────────────────────────────────

  private drawState(ce: GPUCommandEncoder, view: GPUTextureView, state: RenderState, time: number): void {
    // ── Determine active video clip ONCE per frame ──
    // During transitions, state.current = INCOMING, state.previous = OUTGOING.
    // Keep the OUTGOING clip's audio for the ENTIRE transition — switch only
    // when the transition finishes and phase becomes 'none' (new clip fully on screen).
    // This avoids jarring mid-transition audio cuts.
    const audioSnapshot = (state.phase !== 'none' && state.previous)
      ? state.previous
      : state.current
    for (const a of audioSnapshot.assignments) {
      if (a.mediaItem?.clipId) {
        this.videoFrames.setActiveClip(a.mediaItem.clipId)
        break
      }
    }

    // Audio FX: sweep synth filter + transition intensity during glitch
    const isTransitioning = state.phase !== 'none'
    if (isTransitioning) {
      // Bell curve: peak at mid-transition
      const sweep = Math.sin(state.transitionProgress * Math.PI)  // 0→1→0
      this.synth.setTransitionIntensity(sweep * 0.9)
      this.videoFrames.setFilterSweep(sweep * 0.85)
    } else {
      this.synth.setTransitionIntensity(0)
      this.videoFrames.setFilterSweep(0)
    }

    switch (state.phase) {
      case 'none':
        this.drawSnapshot(ce, view, state.current, 1.0, time)
        break
      case 'fadeOut':
        this.drawSnapshot(ce, view, state.previous!, 1.0 - state.transitionProgress, time)
        this.drawSnapshot(ce, view, state.current,   state.transitionProgress,        time)
        break
      case 'pushOut':
        this.drawSnapshotPush(ce, view, state.previous!, state.current, state.transitionProgress, time)
        break
      case 'pixelSortOut':
        this.drawSnapshotPixelSort(ce, view, state.previous!, state.current, state.transitionProgress, time)
        break
    }
  }

  // ── drawSnapshot ──────────────────────────────────────────────────────────

  private drawSnapshot(
    ce: GPUCommandEncoder,
    view: GPUTextureView,
    snapshot: LayoutSnapshot,
    opacity: number,
    time: number,
  ): void {
    const sorted = this.sortAssignments(snapshot.assignments)
    let backdropDirty = true

    for (const a of sorted) {
      const needsBlend = a.accentBlendMode !== 0

      if (needsBlend && backdropDirty) {
        this.copyToBackdrop(ce)
        backdropDirty = false
      }

      if (a.isAccent) {
        this.drawAccentCell(ce, view, a, opacity, needsBlend, time)
        backdropDirty = true
      } else if (a.isText) {
        const { sizeW, sizeH } = this.cellRect(a)
        const cellPxW = Math.max(1, Math.round(sizeW * this.config.canvasWidth))
        const cellPxH = Math.max(1, Math.round(sizeH * this.config.canvasHeight))
        const tex = this.textures.getText(a, cellPxW, cellPxH)
        if (!tex) continue
        this.drawTextCell(ce, view, a, tex, opacity, needsBlend)
        backdropDirty = true
      } else if (a.mediaItem) {
        let tex = this.getMediaTexture(a)
        if (!tex) {
          if (a.mediaItem.imageUrl) {
            console.warn(`[Renderer] still texture not ready: ${a.mediaItem.id} (${a.mediaItem.imageUrl}) — cache=${this.textures.cacheSize}`)
            // Show bright magenta placeholder so we can see where the cell IS
            tex = this.textures.placeholder
          } else {
            continue
          }
        }
        // Validate: nativeWidth/Height must be > 0 to avoid NaN in aspect ratio
        if (!a.mediaItem.nativeWidth || !a.mediaItem.nativeHeight) {
          console.error(`[Renderer] BAD dimensions for ${a.mediaItem.id}: ${a.mediaItem.nativeWidth}x${a.mediaItem.nativeHeight}`)
          // Use 1:1 fallback aspect to avoid NaN
          a.mediaItem.nativeWidth = a.mediaItem.nativeWidth || 1
          a.mediaItem.nativeHeight = a.mediaItem.nativeHeight || 1
        }
        this.drawMediaCell(ce, view, a, tex, opacity, needsBlend)
        backdropDirty = true
      }
    }
  }

  // ── drawSnapshotPush ──────────────────────────────────────────────────────

  private drawSnapshotPush(
    ce: GPUCommandEncoder,
    view: GPUTextureView,
    previous: LayoutSnapshot,
    current: LayoutSnapshot,
    progress: number,
    _time: number,
  ): void {
    const prevSorted = this.sortAssignments(previous.assignments)
    const currSorted = this.sortAssignments(current.assignments)

    for (const a of prevSorted) {
      if (a.isAccent || a.isText || !a.mediaItem) continue
      const tex = this.getMediaTexture(a)
      if (!tex) continue
      this.drawPushCell(ce, view, a, tex, progress, false)
    }
    for (const a of currSorted) {
      if (a.isAccent || a.isText || !a.mediaItem) continue
      const tex = this.getMediaTexture(a)
      if (!tex) continue
      this.drawPushCell(ce, view, a, tex, progress, true)
    }
  }

  // ── Cell draws ────────────────────────────────────────────────────────────

  private drawMediaCell(
    ce: GPUCommandEncoder,
    view: GPUTextureView,
    a: CellAssignment,
    texture: GPUTexture,
    opacity: number,
    blend: boolean,
  ): void {
    const { originX, originY, sizeW, sizeH } = this.cellRect(a)
    const cellAspect  = (sizeW * this.config.canvasWidth) / (sizeH * this.config.canvasHeight)
    const mediaAspect = a.mediaItem!.nativeWidth / a.mediaItem!.nativeHeight

    if (blend) {
      const buf = this.makeUniformBuffer(new Float32Array([
        originX, originY, sizeW, sizeH,
        opacity, a.accentBlendMode, mediaAspect, cellAspect,
      ]))
      const pl = this.pipelines.pipelines.blend
      const bg = this.device.createBindGroup({
        layout: pl.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: this.linearSampler },
          { binding: 2, resource: texture.createView() },
          { binding: 3, resource: this.linearSampler },
          { binding: 4, resource: this.backdropTexture.createView() },
        ],
      })
      const pass = ce.beginRenderPass({ colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }] })
      pass.setPipeline(pl)
      pass.setBindGroup(0, bg)
      pass.draw(4)
      pass.end()
    } else {
      const buf = this.makeUniformBuffer(new Float32Array([
        originX, originY, sizeW, sizeH,
        opacity, mediaAspect, cellAspect, 0.0,
      ]))
      const pl = this.pipelines.pipelines.composite
      const bg = this.device.createBindGroup({
        layout: pl.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: this.linearSampler },
          { binding: 2, resource: texture.createView() },
        ],
      })
      const pass = ce.beginRenderPass({ colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }] })
      pass.setPipeline(pl)
      pass.setBindGroup(0, bg)
      pass.draw(4)
      pass.end()
    }
  }

  private drawAccentCell(
    ce: GPUCommandEncoder,
    view: GPUTextureView,
    a: CellAssignment,
    opacity: number,
    blend: boolean,
    time: number,
  ): void {
    const { originX, originY, sizeW, sizeH } = this.cellRect(a)

    const buf = this.makeUniformBuffer(new Float32Array([
      originX, originY, sizeW, sizeH,
      opacity * a.accentOpacity, a.accentFillMode, a.accentBlendMode, a.accentTimeOffset,
      a.accentColor1[0], a.accentColor1[1], a.accentColor1[2], 1.0,
      a.accentColor2[0], a.accentColor2[1], a.accentColor2[2], 1.0,
      time, 0.0, 0.0, 0.0,
      a.accentScale, a.accentShiftX, a.accentShiftY, 0.0,
    ]))

    const pl = blend ? this.pipelines.pipelines.accentBlend : this.pipelines.pipelines.accent
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: buf } },
      { binding: 1, resource: this.linearSampler },
      { binding: 2, resource: this.backdropTexture.createView() },
    ]
    const bg   = this.device.createBindGroup({ layout: pl.getBindGroupLayout(0), entries })
    const pass = ce.beginRenderPass({ colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }] })
    pass.setPipeline(pl)
    pass.setBindGroup(0, bg)
    pass.draw(4)
    pass.end()
  }

  private drawPushCell(
    ce: GPUCommandEncoder,
    view: GPUTextureView,
    a: CellAssignment,
    texture: GPUTexture,
    progress: number,
    isNew: boolean,
  ): void {
    const { originX, originY, sizeW, sizeH } = this.cellRect(a)
    const mediaAspect = a.mediaItem!.nativeWidth / a.mediaItem!.nativeHeight
    const cellAspect  = (sizeW * this.config.canvasWidth) / (sizeH * this.config.canvasHeight)

    const buf = this.makeUniformBuffer(new Float32Array([
      originX, originY, sizeW, sizeH,
      progress, mediaAspect, cellAspect, isNew ? 1.0 : 0.0,
    ]))
    const pl = this.pipelines.pipelines.push
    const bg = this.device.createBindGroup({
      layout: pl.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: buf } },
        { binding: 1, resource: this.linearSampler },
        { binding: 2, resource: texture.createView() },
      ],
    })

    const cw = this.config.canvasWidth
    const ch = this.config.canvasHeight
    const scX = Math.round(originX * cw)
    const scY = Math.round(originY * ch)
    const scW = Math.max(1, Math.round(sizeW * cw))
    const scH = Math.max(1, Math.round(sizeH * ch))

    const pass = ce.beginRenderPass({ colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }] })
    pass.setPipeline(pl)
    pass.setScissorRect(scX, scY, scW, scH)
    pass.setBindGroup(0, bg)
    pass.draw(4)
    pass.end()
  }

  private drawTextCell(
    ce: GPUCommandEncoder,
    view: GPUTextureView,
    a: CellAssignment,
    texture: GPUTexture,
    opacity: number,
    blend = false,
  ): void {
    const { originX, originY, sizeW, sizeH } = this.cellRect(a)

    if (blend) {
      // Blend mode text — use the blend pipeline (reads backdrop)
      const buf = this.makeUniformBuffer(new Float32Array([
        originX, originY, sizeW, sizeH,
        opacity * a.textOpacity, a.accentBlendMode, 1.0, 1.0,
      ]))
      const pl = this.pipelines.pipelines.blend
      const bg = this.device.createBindGroup({
        layout: pl.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: this.linearSampler },
          { binding: 2, resource: texture.createView() },
          { binding: 3, resource: this.linearSampler },
          { binding: 4, resource: this.backdropTexture.createView() },
        ],
      })
      const pass = ce.beginRenderPass({ colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }] })
      pass.setPipeline(pl)
      pass.setBindGroup(0, bg)
      pass.draw(4)
      pass.end()
    } else {
      // Normal composite text
      const buf = this.makeUniformBuffer(new Float32Array([
        originX, originY, sizeW, sizeH,
        opacity * a.textOpacity, 1.0, 1.0, 0.0,
      ]))
      const pl = this.pipelines.pipelines.composite
      const bg = this.device.createBindGroup({
        layout: pl.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: this.linearSampler },
          { binding: 2, resource: texture.createView() },
        ],
      })
      const pass = ce.beginRenderPass({ colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }] })
      pass.setPipeline(pl)
      pass.setBindGroup(0, bg)
      pass.draw(4)
      pass.end()
    }
  }

  // ── Texture lookup helper ─────────────────────────────────────────────────
  // Returns GPU texture for a media assignment — video clip or image file.

  private getMediaTexture(a: CellAssignment): GPUTexture | undefined {
    if (!a.mediaItem) return undefined
    if (a.mediaItem.clipId) {
      return this.videoFrames.getFrame(a.mediaItem.clipId)
    }
    if (a.mediaItem.file || a.mediaItem.imageUrl) {
      return this.textures.get(a.mediaItem)
    }
    return undefined
  }

  // ── drawPixelSortCell ────────────────────────────────────────────────────
  // Per-cell pixel-sort transition: outgoing (isNew=false) gets horizontal sort
  // distortion; incoming (isNew=true) gets vertical strip reveal.

  private drawPixelSortCell(
    ce: GPUCommandEncoder,
    view: GPUTextureView,
    a: CellAssignment,
    texture: GPUTexture,
    progress: number,
    isNew: boolean,
    time: number,
  ): void {
    const { originX, originY, sizeW, sizeH } = this.cellRect(a)
    const mediaAspect = a.mediaItem!.nativeWidth / a.mediaItem!.nativeHeight
    const cellAspect  = (sizeW * this.config.canvasWidth) / (sizeH * this.config.canvasHeight)

    const buf = this.makeUniformBuffer(new Float32Array([
      originX, originY, sizeW, sizeH,
      progress, mediaAspect, cellAspect, isNew ? 1.0 : 0.0,
      time, this.config.seed, this.config.glitchIntensity ?? 0.5, 0.0,
    ]))
    const pl = this.pipelines.pipelines.pixelSort
    const bg = this.device.createBindGroup({
      layout: pl.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: buf } },
        { binding: 1, resource: this.linearSampler },
        { binding: 2, resource: texture.createView() },
      ],
    })
    const pass = ce.beginRenderPass({ colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }] })
    pass.setPipeline(pl)
    pass.setBindGroup(0, bg)
    pass.draw(4)
    pass.end()
  }

  // ── drawSnapshotPixelSort ──────────────────────────────────────────────────
  // Per-cell pixel sort on both outgoing and incoming media. Accent/text
  // crossfade normally. Optional fullscreen warp overlay mid-transition.

  private drawSnapshotPixelSort(
    ce: GPUCommandEncoder,
    view: GPUTextureView,
    previous: LayoutSnapshot,
    current: LayoutSnapshot,
    progress: number,
    time: number,
  ): void {
    // Active clip already set by drawState — no need to set here

    // 1. Draw OUTGOING cells: media gets pixel-sort distortion, accent/text fade out
    const prevSorted = this.sortAssignments(previous.assignments)
    for (const a of prevSorted) {
      if (a.isAccent) {
        const fadeOut = 1.0 - smoothstep(0.3, 0.7, progress)
        if (fadeOut > 0.001) this.drawAccentCell(ce, view, a, fadeOut, a.accentBlendMode !== 0, time)
      } else if (a.isText) {
        const fadeOut = 1.0 - smoothstep(0.2, 0.6, progress)
        if (fadeOut > 0.001) {
          const { sizeW, sizeH } = this.cellRect(a)
          const cellPxW = Math.max(1, Math.round(sizeW * this.config.canvasWidth))
          const cellPxH = Math.max(1, Math.round(sizeH * this.config.canvasHeight))
          const tex = this.textures.getText(a, cellPxW, cellPxH)
          if (tex) this.drawTextCell(ce, view, a, tex, fadeOut, a.accentBlendMode !== 0)
        }
      } else if (a.mediaItem) {
        const tex = this.getMediaTexture(a)
        if (tex) this.drawPixelSortCell(ce, view, a, tex, progress, false, time)
      }
    }

    // 2. Draw INCOMING cells: media gets strip-reveal, accent/text fade in
    const currSorted = this.sortAssignments(current.assignments)
    for (const a of currSorted) {
      if (a.isAccent) {
        const fadeIn = smoothstep(0.3, 0.8, progress)
        if (fadeIn > 0.001) this.drawAccentCell(ce, view, a, fadeIn, a.accentBlendMode !== 0, time)
      } else if (a.isText) {
        const fadeIn = smoothstep(0.4, 0.9, progress)
        if (fadeIn > 0.001) {
          const { sizeW, sizeH } = this.cellRect(a)
          const cellPxW = Math.max(1, Math.round(sizeW * this.config.canvasWidth))
          const cellPxH = Math.max(1, Math.round(sizeH * this.config.canvasHeight))
          const tex = this.textures.getText(a, cellPxW, cellPxH)
          if (tex) this.drawTextCell(ce, view, a, tex, fadeIn, a.accentBlendMode !== 0)
        }
      } else if (a.mediaItem) {
        const tex = this.getMediaTexture(a)
        if (tex) this.drawPixelSortCell(ce, view, a, tex, progress, true, time)
      }
    }
  }

  // ── Persistent glitch overlay ─────────────────────────────────────────────
  // Snapshot intermediate → backdrop, then draw fullscreen glitch pass reading
  // backdrop and writing to intermediate. This avoids read-write on same texture.

  private drawPersistentGlitch(ce: GPUCommandEncoder, view: GPUTextureView, time: number): void {
    // Copy current intermediate to backdrop so we can sample it
    this.copyToBackdrop(ce)

    const intensity = this.config.glitchIntensity ?? 0.5
    const buf = this.makeUniformBuffer(new Float32Array([
      time, this.config.seed, intensity, 0.0,
    ]))

    const pl = this.pipelines.pipelines.glitchPersist
    const bg = this.device.createBindGroup({
      layout: pl.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: buf } },
        { binding: 1, resource: this.linearSampler },
        { binding: 2, resource: this.backdropTexture.createView() },
      ],
    })

    const pass = ce.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
    })
    pass.setPipeline(pl)
    pass.setBindGroup(0, bg)
    pass.draw(4)
    pass.end()
  }

  // ── Backdrop copy ─────────────────────────────────────────────────────────
  // Snapshots intermediateTexture → backdropTexture so blend-mode shaders can read it.
  // intermediateTexture has TEXTURE_BINDING usage, so sampling it is valid.

  private copyToBackdrop(ce: GPUCommandEncoder): void {
    const pl = this.pipelines.pipelines.copy
    const bg = this.device.createBindGroup({
      layout: pl.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.nearestSampler },
        { binding: 1, resource: this.intermediateTexture.createView() },
      ],
    })
    const pass = ce.beginRenderPass({
      colorAttachments: [{
        view:     this.backdropTexture.createView(),
        loadOp:   'clear',
        storeOp:  'store',
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
      }],
    })
    pass.setPipeline(pl)
    pass.setBindGroup(0, bg)
    pass.draw(4)
    pass.end()
  }

  // ── Final blit: intermediateTexture → canvas ───────────────────────────────
  // The canvas texture only has RENDER_ATTACHMENT (not TEXTURE_BINDING), so we
  // can only render INTO it — not sample from it. This pass writes the finished
  // frame from intermediateTexture into the canvas drawable.

  private blitToCanvas(ce: GPUCommandEncoder): void {
    const canvasView = this.context.getCurrentTexture().createView()
    const pl = this.pipelines.pipelines.finalBlit
    const bg = this.device.createBindGroup({
      layout: pl.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.nearestSampler },
        { binding: 1, resource: this.intermediateTexture.createView() },
      ],
    })
    const pass = ce.beginRenderPass({
      colorAttachments: [{
        view:       canvasView,
        loadOp:     'clear',
        storeOp:    'store',
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
      }],
    })
    pass.setPipeline(pl)
    pass.setBindGroup(0, bg)
    pass.draw(4)
    pass.end()
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private cellRect(a: CellAssignment): { originX: number; originY: number; sizeW: number; sizeH: number } {
    if (a.isFullCanvas) return { originX: 0, originY: 0, sizeW: 1, sizeH: 1 }
    const rows = this.config.gridRows
    const cols = this.config.gridCols
    return {
      originX: a.cellCol / cols,
      originY: a.cellRow / rows,
      sizeW:   a.spanCols / cols,
      sizeH:   a.spanRows / rows,
    }
  }

  private sortAssignments(assignments: CellAssignment[]): CellAssignment[] {
    // Ascending by layerIndex: lower layers (media) draw first, higher layers (accent) draw on top
    return [...assignments].sort((a, b) => {
      if (a.layerIndex !== b.layerIndex) return a.layerIndex - b.layerIndex
      if (a.isFullCanvas !== b.isFullCanvas) return a.isFullCanvas ? -1 : 1
      return (b.spanRows * b.spanCols) - (a.spanRows * a.spanCols)
    })
  }

  private makeUniformBuffer(data: Float32Array): GPUBuffer {
    const alignedSize = Math.ceil(data.byteLength / 16) * 16
    const buf = this.device.createBuffer({
      size:  alignedSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    this.device.queue.writeBuffer(buf, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)
    return buf
  }
}
