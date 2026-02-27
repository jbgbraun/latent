import type { MediaItem } from '../config'
import type { CellAssignment, LayoutSnapshot } from '../engine/layout-generator'

// ── TextureManager ────────────────────────────────────────────────────────────
//
// Converts File objects → GPUTexture via createImageBitmap + copyExternalImageToTexture.
// Cache keyed by MediaItem.id. Returns undefined if texture not yet loaded (cell skipped).
// Text cells are rasterised on a regular (document) <canvas> so document fonts are available.

// Reusable hidden canvas for text rendering — created once, reused for every text cell.
// Using a document canvas (not OffscreenCanvas) guarantees system/document fonts are available.
let _textCanvas: HTMLCanvasElement | null = null
let _textCtx: CanvasRenderingContext2D | null = null

function getTextCanvas(): CanvasRenderingContext2D {
  if (!_textCtx) {
    _textCanvas = document.createElement('canvas')
    _textCanvas.style.cssText = 'position:absolute;left:-9999px;top:-9999px;opacity:0;pointer-events:none'
    document.body.appendChild(_textCanvas)
    _textCtx = _textCanvas.getContext('2d')!
  }
  return _textCtx
}

export class TextureManager {
  private device: GPUDevice
  private cache      = new Map<string, GPUTexture>()
  private loading    = new Set<string>()
  private textCache  = new Map<string, GPUTexture>()
  private textLoading = new Set<string>()
  private _placeholder: GPUTexture | null = null

  constructor(device: GPUDevice) {
    this.device = device
  }

  /** Bright magenta 4×4 placeholder texture — used when an image hasn't loaded yet.
   *  Visible on screen so we can diagnose whether cells are placed but textures are missing. */
  get placeholder(): GPUTexture {
    if (!this._placeholder) {
      this._placeholder = this.device.createTexture({
        size: [4, 4, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      })
      // Bright magenta (255, 0, 255, 255) — impossible to miss
      const px = new Uint8Array(4 * 4 * 4)
      for (let i = 0; i < 4 * 4; i++) {
        px[i * 4 + 0] = 255  // R
        px[i * 4 + 1] = 0    // G
        px[i * 4 + 2] = 255  // B
        px[i * 4 + 3] = 255  // A
      }
      this.device.queue.writeTexture(
        { texture: this._placeholder },
        px,
        { bytesPerRow: 4 * 4, rowsPerImage: 4 },
        [4, 4, 1],
      )
    }
    return this._placeholder
  }

  /** Non-blocking: returns texture if cached, else fires background load and returns undefined.
   *  Works for File-based and URL-based image items. Video clips use VideoFrameProvider. */
  get(item: MediaItem): GPUTexture | undefined {
    if (!item.file && !item.imageUrl) return undefined   // video clips handled by VideoFrameProvider
    const hit = this.cache.get(item.id)
    if (hit) return hit
    if (!this.loading.has(item.id)) {
      this.loading.add(item.id)
      // fire-and-forget background load
      if (item.imageUrl) {
        this.loadFromUrl(item)
      } else {
        this.loadAsync(item)
      }
    }
    return undefined
  }

  /** Non-blocking: returns text texture if cached, else fires background render and returns undefined */
  getText(a: CellAssignment, cellPxW: number, cellPxH: number): GPUTexture | undefined {
    const key = `${a.textKey}|${cellPxW}x${cellPxH}`
    const hit = this.textCache.get(key)
    if (hit) return hit
    if (!this.textLoading.has(key)) {
      this.textLoading.add(key)
      this.renderTextAsync(a, cellPxW, cellPxH, key)
    }
    return undefined
  }

  /** Fire-and-forget: preload all media items referenced by a snapshot */
  preloadSnapshot(snapshot: LayoutSnapshot): void {
    for (const assignment of snapshot.assignments) {
      if (assignment.mediaItem) {
        this.get(assignment.mediaItem)
      }
    }
  }

  /** Synchronously check if all image-based items in a snapshot are loaded.
   *  Video clips (clipId !== null) are handled by VideoFrameProvider and are always "ready". */
  isSnapshotReady(snapshot: LayoutSnapshot): boolean {
    for (const a of snapshot.assignments) {
      if (!a.mediaItem) continue
      if (a.mediaItem.clipId) continue   // video — always ready
      if ((a.mediaItem.file || a.mediaItem.imageUrl) && !this.cache.has(a.mediaItem.id)) return false
    }
    return true
  }

  get cacheSize(): number { return this.cache.size }

  destroyAll(): void {
    for (const tex of this.cache.values()) tex.destroy()
    this.cache.clear()
    this.loading.clear()
    for (const tex of this.textCache.values()) tex.destroy()
    this.textCache.clear()
    this.textLoading.clear()
  }

  /** Preload a list of image items and wait until every one is cached. */
  async awaitPreload(items: MediaItem[]): Promise<void> {
    const pending: Promise<void>[] = []
    for (const item of items) {
      if (!item.imageUrl) continue
      if (this.cache.has(item.id)) continue
      pending.push(this.loadFromUrl(item))
    }
    if (pending.length > 0) {
      console.log(`[TextureManager] awaiting preload of ${pending.length} image(s)…`)
      await Promise.all(pending)
      console.log(`[TextureManager] preload complete — cache has ${this.cache.size} textures`)
    }
  }

  // ── Private ─────────────────────────────────────────────────────────────────

  private async loadFromUrl(item: MediaItem): Promise<void> {
    try {
      const resp = await fetch(item.imageUrl!)
      if (!resp.ok) {
        console.error(`[TextureManager] HTTP ${resp.status} for ${item.imageUrl}`)
        return
      }
      const blob = await resp.blob()
      // blob fetched successfully
      const bitmap = await createImageBitmap(blob)
      const texture = this.device.createTexture({
        size:   [bitmap.width, bitmap.height, 1],
        format: 'rgba8unorm',
        usage:  GPUTextureUsage.TEXTURE_BINDING |
                GPUTextureUsage.COPY_DST        |
                GPUTextureUsage.RENDER_ATTACHMENT,
      })
      const w = bitmap.width
      const h = bitmap.height
      this.device.queue.copyExternalImageToTexture(
        { source: bitmap },
        { texture },
        [w, h],
      )
      bitmap.close()  // must read dimensions BEFORE close — close() zeroes them
      item.nativeWidth  = w
      item.nativeHeight = h
      this.cache.set(item.id, texture)
      console.log(`[TextureManager] loaded URL image: ${item.imageUrl} (${w}x${h})`)
    } catch (err) {
      console.error(`[TextureManager] Failed to load URL ${item.imageUrl}:`, err)
    } finally {
      this.loading.delete(item.id)
    }
  }

  private async loadAsync(item: MediaItem): Promise<void> {
    try {
      if (!item.file) return
      const bitmap  = await createImageBitmap(item.file)
      const texture = this.device.createTexture({
        size:   [bitmap.width, bitmap.height, 1],
        format: 'rgba8unorm',
        usage:  GPUTextureUsage.TEXTURE_BINDING |
                GPUTextureUsage.COPY_DST        |
                GPUTextureUsage.RENDER_ATTACHMENT,
      })
      this.device.queue.copyExternalImageToTexture(
        { source: bitmap },
        { texture },
        [bitmap.width, bitmap.height],
      )
      bitmap.close()
      this.cache.set(item.id, texture)
    } catch (err) {
      console.error(`[TextureManager] Failed to load ${item.file?.name ?? item.id}:`, err)
    } finally {
      this.loading.delete(item.id)
    }
  }

  private async renderTextAsync(a: CellAssignment, w: number, h: number, key: string): Promise<void> {
    try {
      // Wait for document fonts before measuring — ensures system-ui (SF Pro on macOS) metrics are correct
      await document.fonts.ready

      // Use a regular document canvas so document fonts are available (OffscreenCanvas may lack them)
      const sharedCtx = getTextCanvas()
      const canvas = sharedCtx.canvas
      canvas.width  = w
      canvas.height = h
      sharedCtx.clearRect(0, 0, w, h)

      const pad   = Math.round(w * 0.04)   // tighter margins — more room for big text
      const ctx   = sharedCtx

      const textColor = '#FF6B00'  // vivid orange — negate blend inverts it against backdrop

      if (a.textStyle === 'copyBlock') {
        const fs = Math.max(14, Math.round(h * 0.075))
        ctx.font = sysFont(fs, '400')
        ctx.save()
        ctx.beginPath(); ctx.rect(pad, pad, w - pad * 2, h - pad * 2); ctx.clip()
        ctx.fillStyle = textColor
        ctx.textBaseline = 'top'
        wrapText(ctx, a.textHeadline, pad, pad, w - pad * 2, fs * 1.52)
        ctx.restore()

      } else if (a.textStyle === 'headline') {
        // Per-line fill-to-width: each line independently scales to fill the cell width,
        // then the entire block is uniformly scaled to fit cell height.
        // Short lines like "I DON'T" become huge; longer lines scale proportionally smaller.
        fillDrawHeadline(ctx, a.textHeadline, pad, w, h, a.textAlign, textColor)

      } else {
        // headlineSubline
        const headBase = Math.max(32, Math.round(h * 0.40))
        const subFs    = Math.max(14, Math.round(headBase * 0.48))
        const gap      = Math.round(headBase * 0.25)

        const headLines = fitLines(ctx, a.textHeadline, w - pad * 2, headBase, '700')
        const headFs    = headLines.fontSize
        const headH     = headLines.lines.length * headFs * 1.1
        const totalH    = headH + gap + subFs * 1.3

        const baseY = a.textAlign === 'top'    ? pad
                    : a.textAlign === 'bottom' ? h - pad - totalH
                    : (h - totalH) / 2

        ctx.save()
        ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip()
        ctx.textAlign = 'left'

        if (a.textAlign === 'bottom') {
          ctx.font = sysFont(subFs, '400')
          ctx.globalAlpha = 0.55
          ctx.fillStyle = textColor
          ctx.textBaseline = 'top'
          ctx.fillText(a.textSubline, pad, baseY)
          ctx.globalAlpha = 1.0
          ctx.font = sysFont(headFs, '600')
          ctx.fillStyle = textColor
          headLines.lines.forEach((ln, i) =>
            ctx.fillText(ln, pad, baseY + subFs * 1.3 + gap + i * headFs * 1.1))
        } else {
          ctx.font = sysFont(headFs, '600')
          ctx.fillStyle = textColor
          ctx.textBaseline = 'top'
          headLines.lines.forEach((ln, i) =>
            ctx.fillText(ln, pad, baseY + i * headFs * 1.1))
          ctx.font = sysFont(subFs, '400')
          ctx.globalAlpha = 0.55
          ctx.fillStyle = textColor
          ctx.fillText(a.textSubline, pad, baseY + headH + gap)
          ctx.globalAlpha = 1.0
        }
        ctx.restore()
      }

      // Upload canvas contents to GPU texture
      const bitmap = await createImageBitmap(canvas)
      const texture = this.device.createTexture({
        size:   [w, h, 1],
        format: 'rgba8unorm',
        usage:  GPUTextureUsage.TEXTURE_BINDING |
                GPUTextureUsage.COPY_DST        |
                GPUTextureUsage.RENDER_ATTACHMENT,
      })
      this.device.queue.copyExternalImageToTexture(
        { source: bitmap },
        { texture },
        [w, h],
      )
      bitmap.close()
      this.textCache.set(key, texture)
    } catch (err) {
      console.error('[TextureManager] text render error:', err)
    } finally {
      this.textLoading.delete(key)
    }
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const FONT_STACK = `system-ui,-apple-system,'Helvetica Neue',Arial,sans-serif`

function sysFont(size: number, weight: string): string {
  return `${weight} ${size}px ${FONT_STACK}`
}

/** Returns fitted lines + final font size for a headline, scaling down & splitting as needed.
 *  Respects explicit \n line breaks from video clip textLines. */
function fitLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  baseFs: number,
  weight: string,
): { lines: string[]; fontSize: number } {
  let fs = baseFs

  // If text has explicit newlines, split on them and scale to fit all lines
  if (text.includes('\n')) {
    const explicitLines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0)
    ctx.font = sysFont(fs, weight)
    // Scale down until every line fits within maxW
    while (fs > 10) {
      ctx.font = sysFont(fs, weight)
      const allFit = explicitLines.every(l => ctx.measureText(l).width <= maxW)
      if (allFit) break
      fs -= 2
    }
    return { lines: explicitLines, fontSize: fs }
  }

  ctx.font = sysFont(fs, weight)

  // First try: single line, scale down if needed
  while (fs > 12 && ctx.measureText(text).width > maxW) {
    fs -= 2
    ctx.font = sysFont(fs, weight)
  }

  if (ctx.measureText(text).width <= maxW) {
    return { lines: [text], fontSize: fs }
  }

  // Second try: best 2-line word split (most balanced widths that both fit)
  const words = text.split(' ')
  if (words.length > 1) {
    let bestSplit = Math.floor(words.length / 2)
    let bestDiff  = Infinity
    for (let i = 1; i < words.length; i++) {
      const l1 = words.slice(0, i).join(' ')
      const l2 = words.slice(i).join(' ')
      if (ctx.measureText(l1).width <= maxW && ctx.measureText(l2).width <= maxW) {
        const diff = Math.abs(ctx.measureText(l1).width - ctx.measureText(l2).width)
        if (diff < bestDiff) { bestDiff = diff; bestSplit = i }
      }
    }
    const line1 = words.slice(0, bestSplit).join(' ')
    const line2  = words.slice(bestSplit).join(' ')
    if (ctx.measureText(line1).width <= maxW && ctx.measureText(line2).width <= maxW) {
      return { lines: [line1, line2], fontSize: fs }
    }
    // Scale down until both lines fit
    while (fs > 10) {
      fs -= 2
      ctx.font = sysFont(fs, weight)
      if (ctx.measureText(line1).width <= maxW && ctx.measureText(line2).width <= maxW) {
        return { lines: [line1, line2], fontSize: fs }
      }
    }
    return { lines: [line1, line2], fontSize: fs }
  }

  return { lines: [text], fontSize: fs }
}

/** Fill-to-width headline: each line independently scales to fill cell width,
 *  then the block is uniformly scaled down so it fits cell height.
 *  Short lines render very large; long lines shrink proportionally.
 *  Result = maximum possible text size that fills the cell. */
function fillDrawHeadline(
  ctx: CanvasRenderingContext2D,
  text: string,
  pad: number,
  cellW: number,
  cellH: number,
  align: 'top' | 'center' | 'bottom',
  color: string,
): void {
  const WEIGHT  = '800'
  const LEADING = 0.88   // tight — all-caps has no descenders
  const REF_FS  = 100    // reference size for measuring proportional widths
  const maxW    = cellW - pad * 2
  const maxH    = cellH - pad * 2

  // Split on explicit newlines, or treat as single line
  const lines = text.includes('\n')
    ? text.split('\n').map(l => l.trim()).filter(l => l.length > 0)
    : [text]

  // Measure each line at REF_FS → calculate the fs that fills maxW
  ctx.font = sysFont(REF_FS, WEIGHT)
  const fillSizes = lines.map(line => {
    const mw = ctx.measureText(line).width || REF_FS
    return REF_FS * (maxW / mw)   // fs so this line fills maxW
  })

  // Total height of the block at these sizes (LEADING × each line's fs)
  const totalH = fillSizes.reduce((sum, fs) => sum + fs * LEADING, 0)

  // Scale everything down uniformly if the block is taller than the cell
  const scale = Math.min(1, maxH / totalH)
  const finalSizes = fillSizes.map(fs => Math.round(fs * scale))

  // Recalculate actual block height after scaling
  const blockH = finalSizes.reduce((sum, fs) => sum + fs * LEADING, 0)

  // Vertical alignment
  const startY = align === 'top'    ? pad
               : align === 'bottom' ? cellH - pad - blockH
               : (cellH - blockH) / 2

  ctx.save()
  ctx.beginPath(); ctx.rect(0, 0, cellW, cellH); ctx.clip()
  ctx.fillStyle    = color
  ctx.textAlign    = 'left'
  ctx.textBaseline = 'top'

  let y = startY
  for (let i = 0; i < lines.length; i++) {
    const fs = finalSizes[i]
    ctx.font = sysFont(fs, WEIGHT)
    ctx.fillText(lines[i], pad, y)
    y += fs * LEADING
  }
  ctx.restore()
}


function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number, y: number,
  maxW: number, lineH: number,
): void {
  const words = text.split(' ')
  let line = ''
  let currentY = y
  for (const word of words) {
    const test = line ? `${line} ${word}` : word
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, currentY)
      line = word
      currentY += lineH
    } else {
      line = test
    }
  }
  if (line) ctx.fillText(line, x, currentY)
}
