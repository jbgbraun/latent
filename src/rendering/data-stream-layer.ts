// data-stream-layer.ts
// Canvas2D overlay: 6 AI-internals panels (Token IDs, Embeddings, Attention, Softmax, Activations, Residuals)
// composited on TOP of all other layers with a quadtree glitch mask so only fragmented
// rectangular chunks are visible. Panels update every DATA_INTERVAL seconds;
// mask regenerates every MASK_INTERVAL seconds for a flickery glitch cadence.

const DATA_INTERVAL = 2.5   // seconds — panel data refresh
const MASK_INTERVAL = 0.6   // seconds — octree mask flicker

// ── XOR-shift PRNG ────────────────────────────────────────────────────────────

function makeRng(seed: number) {
  let s = (seed | 1) >>> 0
  return {
    next(): number {
      s ^= s << 13; s ^= s >> 17; s ^= s << 5
      return (s >>> 0) / 0xFFFFFFFF
    },
    int(lo: number, hi: number): number {
      return lo + Math.floor(this.next() * (hi - lo + 1))
    },
    float(lo: number, hi: number): number {
      return lo + this.next() * (hi - lo)
    },
  }
}

// ── Quadtree mask ─────────────────────────────────────────────────────────────
// Recursively subdivides the canvas. At each node, either show the rect or split
// into 4 children. Produces sparse, irregular visible quads — the "octree glitch".

type Quad = [number, number, number, number]  // x, y, w, h

function buildQuadMask(
  x: number, y: number, w: number, h: number,
  depth: number,
  rng: ReturnType<typeof makeRng>,
  minSize: number,
): Quad[] {
  if (w < minSize || h < minSize || depth <= 0) {
    // Leaf — show ~38% of cells
    return rng.next() < 0.38 ? [[x, y, w, h]] : []
  }

  // At higher depths, more likely to subdivide; lower depths can show whole quad
  const showProb = depth >= 3 ? 0.10 : depth === 2 ? 0.22 : 0.40
  if (rng.next() < showProb) {
    return [[x, y, w, h]]
  }

  // Subdivide into 4 quadrants
  const hw = w / 2, hh = h / 2
  return [
    ...buildQuadMask(x,      y,      hw, hh, depth - 1, rng, minSize),
    ...buildQuadMask(x + hw, y,      hw, hh, depth - 1, rng, minSize),
    ...buildQuadMask(x,      y + hh, hw, hh, depth - 1, rng, minSize),
    ...buildQuadMask(x + hw, y + hh, hw, hh, depth - 1, rng, minSize),
  ]
}

// ── Panel builders ────────────────────────────────────────────────────────────

interface Panel { title: string; lines: string[] }

function buildPanels(rng: ReturnType<typeof makeRng>): Panel[] {
  // Token IDs
  const tokenLines: string[] = []
  for (let row = 0; row < 4; row++) {
    tokenLines.push(
      Array.from({ length: 5 }, () => rng.int(100, 50256).toString().padStart(5)).join('  ')
    )
  }
  tokenLines.push(`→ pos:${rng.int(0, 2048).toString().padStart(5)}  vocab: 50,257`)

  // Embedding Vectors
  const embLines: string[] = []
  for (let t = 0; t < 3; t++) {
    const vals = Array.from({ length: 5 }, () =>
      rng.float(-2.5, 2.5).toFixed(4).padStart(8)
    ).join(' ')
    embLines.push(`t[${rng.int(0, 20).toString().padStart(2)}]  [ ${vals} … ]`)
  }
  embLines.push(`‖v‖ = ${rng.float(12, 45).toFixed(3)}  dim = 4,096`)

  // Attention Weights
  const attnLines: string[] = []
  for (let h = 0; h < 5; h++) {
    const raw = Array.from({ length: 12 }, () => rng.next())
    const sum = raw.reduce((a, b) => a + b, 0)
    const bar = raw.map(v => {
      const n = v / sum
      if (n < 0.03) return '░'
      if (n < 0.08) return '▒'
      if (n < 0.17) return '▓'
      return '█'
    }).join('')
    attnLines.push(`H${rng.int(0, 31).toString().padStart(2)}  ${bar}`)
  }
  attnLines.push(`ent: ${rng.float(0.3, 3.5).toFixed(3)}  sparsity: ${rng.float(0, 0.8).toFixed(2)}  L${rng.int(0, 95)}`)

  // Softmax Output
  const WORDS = ['the','a','in','of','is','was','to','and','that','with','for','on','at','by','an','it','be']
  const softLines: string[] = []
  const probs = Array.from({ length: 7 }, () => rng.next())
  const psum = probs.reduce((a, b) => a + b, 0)
  const sorted = probs.map((v, i) => [v / psum, i] as [number, number]).sort((a, b) => b[0] - a[0])
  for (const [p] of sorted) {
    const word = WORDS[rng.int(0, WORDS.length - 1)]
    const bar = '█'.repeat(Math.round(p * 22))
    softLines.push(`${word.padEnd(7)} ${p.toFixed(4)}  ${bar}`)
  }

  // Layer Activations
  const barChars = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█']
  const actLines: string[] = []
  for (const l of [0, 16, 32, 48, 64, 80, 95]) {
    const bar = Array.from({ length: 14 }, () =>
      barChars[Math.floor(rng.next() * barChars.length)]
    ).join('')
    actLines.push(`L${l.toString().padStart(2)}  ${bar}  μ=${rng.float(-0.6, 0.6).toFixed(3)}`)
  }

  // Residual Stream
  const tokens = ['<|user|>', 'think', 'model', 'about', 'next']
  const resLines = tokens.map(tok => {
    const vals = Array.from({ length: 5 }, () =>
      rng.float(-3, 3).toFixed(3).padStart(7)
    ).join(' ')
    return `${tok.padEnd(9)} [${vals} ]`
  })
  resLines.push(`Δ‖r‖ = ${rng.float(0.01, 0.9).toFixed(4)}`)

  return [
    { title: 'TOKEN IDs', lines: tokenLines },
    { title: 'EMBEDDING VECTORS  [4096-dim]', lines: embLines },
    { title: `ATTENTION WEIGHTS  [L${rng.int(0, 95)} H${rng.int(0, 31)}]`, lines: attnLines },
    { title: 'SOFTMAX OUTPUT  [top-7 / 50,257]', lines: softLines },
    { title: 'LAYER ACTIVATIONS  [96 layers]', lines: actLines },
    { title: 'RESIDUAL STREAM', lines: resLines },
  ]
}

// ── Canvas rendering ──────────────────────────────────────────────────────────

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function render(
  ctx: CanvasRenderingContext2D,
  w: number, h: number,
  panels: Panel[],
  quads: Quad[],
  activePanels: number[],   // indices of the 2 panels to show this cycle
): void {
  ctx.clearRect(0, 0, w, h)
  if (quads.length === 0) return

  // Apply quadtree clip mask — only the fragmented quads are visible
  ctx.save()
  ctx.beginPath()
  for (const [qx, qy, qw, qh] of quads) {
    ctx.rect(qx, qy, qw, qh)
  }
  ctx.clip()

  // Panel layout — all 6 positions defined, but only activePanels are drawn
  const colW = w * 0.365
  const rowH = h * 0.295
  const padX = w * 0.024
  const padY = h * 0.024
  const gapX = w * 0.024
  const gapY = h * 0.024

  const positions: [number, number][] = [
    [padX,               padY],
    [padX + colW + gapX, padY],
    [padX,               padY + rowH + gapY],
    [padX + colW + gapX, padY + rowH + gapY],
    [padX,               padY + (rowH + gapY) * 2],
    [padX + colW + gapX, padY + (rowH + gapY) * 2],
  ]

  const fontSize = Math.max(9, Math.round(h * 0.0125))
  const lineH    = fontSize * 1.42

  for (const i of activePanels) {
    if (i >= panels.length || i >= positions.length) continue
    const panel     = panels[i]
    const [px, py]  = positions[i]
    const pw        = Math.min(colW, w - px - 4)
    const ph        = Math.min(rowH, h - py - 4)
    if (pw < 20 || ph < 20) continue

    // Panel background
    ctx.fillStyle = 'rgba(4, 6, 10, 0.62)'
    roundRect(ctx, px, py, pw, ph, 4)
    ctx.fill()

    // Left accent bar — yellow→blue vertical gradient
    const barGrad = ctx.createLinearGradient(px, py, px, py + ph)
    barGrad.addColorStop(0, '#FFE600')
    barGrad.addColorStop(1, '#2080FF')
    ctx.fillStyle = barGrad
    ctx.fillRect(px, py + 3, 2, ph - 6)

    // Title — yellow→blue horizontal gradient
    const titleGrad = ctx.createLinearGradient(px + 10, 0, px + pw - 16, 0)
    titleGrad.addColorStop(0, '#FFE600')
    titleGrad.addColorStop(1, '#2080FF')
    ctx.font         = `600 ${fontSize}px 'Courier New',monospace`
    ctx.fillStyle    = titleGrad
    ctx.textBaseline = 'top'
    ctx.fillText(panel.title, px + 10, py + 6, pw - 16)

    // Separator
    const sepY = py + fontSize + 10
    ctx.strokeStyle = 'rgba(255, 230, 0, 0.20)'
    ctx.lineWidth   = 1
    ctx.beginPath()
    ctx.moveTo(px + 8, sepY)
    ctx.lineTo(px + pw - 8, sepY)
    ctx.stroke()

    // Data lines
    ctx.font      = `${fontSize}px 'Courier New',monospace`
    ctx.fillStyle = 'rgba(200, 230, 200, 0.80)'
    let ly = sepY + lineH
    for (const line of panel.lines) {
      if (ly + lineH > py + ph - 4) break
      ctx.fillText(line, px + 10, ly, pw - 16)
      ly += lineH
    }
  }

  ctx.restore()
}

// ── DataStreamLayer ────────────────────────────────────────────────────────────

export class DataStreamLayer {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private device: GPUDevice
  private texture: GPUTexture | null = null

  private lastDataUpdate = -Infinity
  private lastMaskUpdate = -Infinity
  private uploading      = false

  private dataSeed = (Math.random() * 0xFFFFFF | 0) + 1
  private maskSeed = (Math.random() * 0xFFFFFF | 0) + 1

  private panels:       Panel[]  = []
  private quads:        Quad[]   = []
  private activePanels: number[] = [0, 1]  // indices of the 2 currently visible panels

  constructor(device: GPUDevice, width: number, height: number) {
    this.device = device
    this.canvas = document.createElement('canvas')
    this.canvas.width  = width
    this.canvas.height = height
    this.canvas.style.cssText = 'position:absolute;left:-9999px;top:-9999px;opacity:0;pointer-events:none'
    document.body.appendChild(this.canvas)
    this.ctx = this.canvas.getContext('2d')!
    this.refreshData()
    this.refreshMask()
    this.redrawAndUpload()
  }

  resize(width: number, height: number): void {
    if (this.canvas.width === width && this.canvas.height === height) return
    this.canvas.width  = width
    this.canvas.height = height
    this.texture?.destroy()
    this.texture = null
    this.refreshMask()
    this.redrawAndUpload()
  }

  tick(time: number): void {
    let dirty = false
    if (time - this.lastDataUpdate >= DATA_INTERVAL) {
      this.lastDataUpdate = time
      this.dataSeed = (this.dataSeed * 1664525 + 1013904223) | 0
      this.refreshData()
      dirty = true
    }
    if (time - this.lastMaskUpdate >= MASK_INTERVAL) {
      this.lastMaskUpdate = time
      this.maskSeed = (this.maskSeed * 22695477 + 1) | 0
      this.refreshMask()
      dirty = true
    }
    if (dirty) this.redrawAndUpload()
  }

  getTexture(): GPUTexture | null {
    return this.texture
  }

  destroy(): void {
    this.texture?.destroy()
    this.texture = null
    this.canvas.parentNode?.removeChild(this.canvas)
  }

  private refreshData(): void {
    this.panels = buildPanels(makeRng(this.dataSeed))
    // Pick 2 different panel slots at random each data cycle
    const rng = makeRng(this.dataSeed ^ 0xDEAD)
    const a = rng.int(0, 5)
    let b = rng.int(0, 4)
    if (b >= a) b++
    this.activePanels = [a, b]
  }

  private refreshMask(): void {
    const w = this.canvas.width
    const h = this.canvas.height
    const rng = makeRng(this.maskSeed)
    // minSize ~3% of canvas short-side so even small fragments are visible
    const minSize = Math.min(w, h) * 0.03
    this.quads = buildQuadMask(0, 0, w, h, 4, rng, minSize)
  }

  private redrawAndUpload(): void {
    render(this.ctx, this.canvas.width, this.canvas.height, this.panels, this.quads, this.activePanels)

    if (this.uploading) return
    this.uploading = true
    createImageBitmap(this.canvas).then(bitmap => {
      const w = bitmap.width
      const h = bitmap.height
      this.texture?.destroy()
      this.texture = this.device.createTexture({
        size:   [w, h, 1],
        format: 'rgba8unorm',
        usage:  GPUTextureUsage.TEXTURE_BINDING |
                GPUTextureUsage.COPY_DST        |
                GPUTextureUsage.RENDER_ATTACHMENT,
      })
      this.device.queue.copyExternalImageToTexture(
        { source: bitmap },
        { texture: this.texture },
        [w, h],
      )
      bitmap.close()
      this.uploading = false
    }).catch(err => {
      console.error('[DataStreamLayer] upload error:', err)
      this.uploading = false
    })
  }
}
