import { CELL_FORMATS, type LayerConfig, type MediaItem, type ProjectConfig, blendModeIndex, type TextStyle, type TextAlign } from '../config'
import { SeededRandom } from './seeded-random'

// ─── Types ───────────────────────────────────────────────────────────────────

export interface CellAssignment {
  id: string
  mediaItem: MediaItem | null     // null for accent / text cells
  cellRow: number
  cellCol: number
  spanRows: number
  spanCols: number
  isFullCanvas: boolean
  layerIndex: number
  isAccent: boolean
  // Accent visual props
  accentColor1: [number, number, number]
  accentColor2: [number, number, number]
  accentFillMode: number          // 0=solid, 1=gradient
  accentBlendMode: number         // 0-5
  accentOpacity: number
  accentScale: number
  accentShiftX: number
  accentShiftY: number
  accentTimeOffset: number        // per-cell animation phase [0,1]
  // Text layer props
  isText:       boolean
  textHeadline: string
  textSubline:  string
  textStyle:    TextStyle
  textAlign:    TextAlign
  textColor:    [number, number, number]
  textOpacity:  number
  textKey:      string            // stable cache key for texture lookup
}

export interface LayoutSnapshot {
  assignments: CellAssignment[]
  timestamp: number
}

/** Normalized rect in [0,1]×[0,1] canvas space (top-left origin) */
export function normalizedRect(a: CellAssignment, gridRows: number, gridCols: number) {
  if (a.isFullCanvas) return { x: 0, y: 0, w: 1, h: 1 }
  const cw = 1 / gridCols
  const ch = 1 / gridRows
  return { x: a.cellCol * cw, y: a.cellRow * ch, w: a.spanCols * cw, h: a.spanRows * ch }
}

// ─── Layout Generator ────────────────────────────────────────────────────────

export class LayoutGenerator {
  private config: ProjectConfig
  private layers: LayerConfig[]

  constructor(config: ProjectConfig, layers: LayerConfig[]) {
    this.config = config
    this.layers = layers
  }

  generateSnapshots(count: number): LayoutSnapshot[] {
    const rng = new SeededRandom(this.config.seed)
    const prevLayerAssignments: CellAssignment[][] = this.layers.map(() => [])
    const snapshots: LayoutSnapshot[] = []

    for (let i = 0; i < count; i++) {
      const snap = this.generateSingleSnapshot(rng, i, prevLayerAssignments, snapshots)
      snapshots.push(snap)
    }
    return snapshots
  }

  generateSingleSnapshot(
    rng: SeededRandom,
    snapshotIndex: number,
    prevLayerAssignments: CellAssignment[][],
    allSnapshots: LayoutSnapshot[],
  ): LayoutSnapshot {
    const { paceSeconds, transitionRandomness: randomness, transitionDuration } = this.config

    // ── Timestamp (interval-based jitter) ──
    let timestamp: number
    if (snapshotIndex === 0) {
      void rng.nextDouble()  // consume RNG for determinism
      timestamp = 0
    } else if (randomness > 0) {
      const jitter = rng.nextDouble()
      const minFactor = 1 - randomness * 0.4
      const maxFactor = 1 + randomness * 0.4
      const factor = minFactor + jitter * (maxFactor - minFactor)
      const interval = paceSeconds * factor
      const minInterval = transitionDuration + 0.15
      const prevEnd = allSnapshots[allSnapshots.length - 1]?.timestamp ?? 0
      timestamp = prevEnd + Math.max(interval, minInterval)
    } else {
      void rng.nextDouble()  // consume for determinism even when randomness=0
      const prevEnd = allSnapshots[allSnapshots.length - 1]?.timestamp ?? 0
      timestamp = prevEnd + paceSeconds
    }

    // ── Layout ──
    const assignments = this.generateSingleLayout(rng, snapshotIndex, prevLayerAssignments)
    return { assignments, timestamp }
  }

  private generateSingleLayout(
    rng: SeededRandom,
    snapshotIndex: number,
    prevLayerAssignments: CellAssignment[][],
  ): CellAssignment[] {
    const { gridRows, gridCols } = this.config
    const totalCells = gridRows * gridCols

    // Occupancy grid: which cells are filled
    const occupied = new Uint8Array(totalCells)

    const allAssignments: CellAssignment[] = []

    // ── Pass 1: Media layers ──
    for (let li = 0; li < this.layers.length; li++) {
      const layer = this.layers[li]
      if (layer.layerType !== 'media') continue
      if (layer.mediaItems.length === 0) continue

      // Hold frames: reuse previous layout if within hold window
      if (layer.holdFrames > 1 && snapshotIndex % layer.holdFrames !== 0) {
        const prev = prevLayerAssignments[li]
        if (prev.length > 0) {
          // Update media items with fresh random picks but same geometry
          const held = prev.map(a => ({ ...a }))
          allAssignments.push(...held)
          // Mark occupied
          for (const a of held) {
            if (!a.isFullCanvas) markOccupied(a, gridCols, occupied)
          }
          continue
        }
      }

      const newAssignments: CellAssignment[] = []
      const count = rng.nextInt(layer.filledCellMin, layer.filledCellMax)

      // ── Build ordered media list ──────────────────────────────────────────
      // Clip layers: deck-based rotation — each deck of N clips plays in full
      // before any clip repeats.  Cycle 0 uses original order; subsequent
      // cycles use a deterministic shuffle (seed ⊕ cycle) so the order feels
      // different.  The prev-clip dedup prevents the same clip appearing at
      // the end of one cycle and the start of the next.
      // Still/image layers: shuffled randomly (unchanged).
      const isClipLayer = layer.mediaItems.length > 0 && layer.mediaItems.every(m => m.clipId !== null)
      let shuffledMedia: typeof layer.mediaItems
      if (isClipLayer) {
        const n        = layer.mediaItems.length
        const cycle    = Math.floor(snapshotIndex / n)
        const posInCycle = snapshotIndex % n

        if (cycle === 0) {
          // First deck: original order so clip06 plays first
          shuffledMedia = [...layer.mediaItems]
        } else {
          // Subsequent decks: different shuffle per cycle (no main-rng consumed)
          const cycleRng = new SeededRandom(this.config.seed ^ (cycle * 0x9E3779B9))
          shuffledMedia = cycleRng.shuffle([...layer.mediaItems])
        }

        // Rotate to current position within the deck
        shuffledMedia = [...shuffledMedia.slice(posInCycle), ...shuffledMedia.slice(0, posInCycle)]

        // Push the clip used in the previous snapshot to the back so the last
        // clip of cycle N and the first clip of cycle N+1 are never the same
        const prevClipIds = new Set(
          (prevLayerAssignments[li] ?? [])
            .map(a => a.mediaItem?.clipId)
            .filter((id): id is string => !!id)
        )
        if (prevClipIds.size > 0 && prevClipIds.size < shuffledMedia.length) {
          shuffledMedia = [
            ...shuffledMedia.filter(m => !prevClipIds.has(m.clipId!)),
            ...shuffledMedia.filter(m =>  prevClipIds.has(m.clipId!)),
          ]
        }
      } else {
        shuffledMedia = rng.shuffle(layer.mediaItems)
      }

      // Full-canvas chance (15% if no assignments yet and layer allows it)
      if (layer.allowFullCanvas && allAssignments.length === 0 && rng.nextBool(0.15)) {
        // Clip layers: use sequential first (same clip that would play in a cell).
        // Non-clip layers: random pick from already-shuffled list.
        const media = isClipLayer ? (shuffledMedia[0] ?? null) : rng.nextElement(shuffledMedia)
        if (media) {
          const a = makeMediaAssignment(media, 0, 0, gridRows, gridCols, true, li)
          newAssignments.push(a)
          allAssignments.push(a)
          prevLayerAssignments[li] = newAssignments
          continue
        }
      } else {
        // consume the bool roll for determinism
        rng.nextBool(0.15)
      }

      // Place cells
      const formats = CELL_FORMATS.filter(f => layer.enabledFormats.includes(f.id))
      let mediaIdx = 0

      for (let attempt = 0; attempt < count * 6 && newAssignments.length < count; attempt++) {
        const fmt = rng.nextElement(formats)
        if (!fmt) break
        const placement = findValidPlacement(fmt, gridRows, gridCols, occupied, rng, layer.allowOverlap)
        if (!placement) continue

        const media = shuffledMedia[mediaIdx % shuffledMedia.length]
        mediaIdx++
        const a = makeMediaAssignment(media, placement.row, placement.col, fmt.rows, fmt.cols, false, li)
        newAssignments.push(a)
        allAssignments.push(a)
        if (!layer.allowOverlap) markOccupied(a, gridCols, occupied)
      }

      prevLayerAssignments[li] = newAssignments
    }

    // ── Pass 2: Accent layers ──
    for (let li = 0; li < this.layers.length; li++) {
      const layer = this.layers[li]
      if (layer.layerType !== 'colorAccent') continue

      if (layer.holdFrames > 1 && snapshotIndex % layer.holdFrames !== 0) {
        const prev = prevLayerAssignments[li]
        if (prev.length > 0) {
          allAssignments.push(...prev)
          continue
        }
      }

      const newAssignments: CellAssignment[] = []
      const count = rng.nextInt(layer.filledCellMin, layer.filledCellMax)

      // Full canvas accent: only if all cells covered by media
      const allCovered = occupied.every(v => v > 0)
      if (layer.allowFullCanvas && allCovered && rng.nextBool(0.15)) {
        const a = makeAccentAssignment(0, 0, gridRows, gridCols, true, li, layer)
        newAssignments.push(a)
        allAssignments.push(a)
        prevLayerAssignments[li] = newAssignments
        continue
      } else {
        rng.nextBool(0.15)
      }

      const formats = CELL_FORMATS.filter(f => layer.enabledFormats.includes(f.id))

      for (let attempt = 0; attempt < count * 6 && newAssignments.length < count; attempt++) {
        const fmt = rng.nextElement(formats)
        if (!fmt) break
        // Accent must land on cells that all have media beneath
        const placement = findValidPlacementWithMedia(fmt, gridRows, gridCols, occupied, rng)
        if (!placement) continue
        const a = makeAccentAssignment(placement.row, placement.col, fmt.rows, fmt.cols, false, li, layer)
        newAssignments.push(a)
        allAssignments.push(a)
      }

      prevLayerAssignments[li] = newAssignments
    }

    // ── Pass 3: Text layers ──
    // Find the video clip assigned in this snapshot (for syncWithVideo)
    const videoClipTextLine = (() => {
      for (const a of allAssignments) {
        if (a.mediaItem?.textLine) return a.mediaItem.textLine
      }
      return ''
    })()

    for (let li = 0; li < this.layers.length; li++) {
      const layer = this.layers[li]
      if (layer.layerType !== 'text') continue

      if (layer.holdFrames > 1 && snapshotIndex % layer.holdFrames !== 0) {
        const prev = prevLayerAssignments[li]
        if (prev.length > 0) { allAssignments.push(...prev); continue }
      }

      // If syncing with video, override headline from the video clip's textLine
      const effectiveLayer = layer.syncWithVideo && videoClipTextLine
        ? { ...layer, textHeadline: videoClipTextLine }
        : layer

      const newAssignments: CellAssignment[] = []
      const count = rng.nextInt(layer.filledCellMin, Math.min(layer.filledCellMax, 2))
      const formats = CELL_FORMATS.filter(f => layer.enabledFormats.includes(f.id))

      for (let attempt = 0; attempt < count * 8 && newAssignments.length < count; attempt++) {
        const fmt = rng.nextElement(formats)
        if (!fmt) break
        const placement = findValidPlacement(fmt, gridRows, gridCols, occupied, rng, layer.allowOverlap)
        if (!placement) continue
        const a = makeTextAssignment(placement.row, placement.col, fmt.rows, fmt.cols, false, li, effectiveLayer)
        newAssignments.push(a)
        allAssignments.push(a)
        markOccupied(a, gridCols, occupied)
      }
      prevLayerAssignments[li] = newAssignments
    }

    return allAssignments
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function markOccupied(a: CellAssignment, gridCols: number, occupied: Uint8Array): void {
  if (a.isFullCanvas) {
    occupied.fill(1)
    return
  }
  for (let r = a.cellRow; r < a.cellRow + a.spanRows; r++) {
    for (let c = a.cellCol; c < a.cellCol + a.spanCols; c++) {
      occupied[r * gridCols + c] = 1
    }
  }
}

function isFree(row: number, col: number, spanRows: number, spanCols: number,
                gridRows: number, gridCols: number, occupied: Uint8Array): boolean {
  if (row + spanRows > gridRows || col + spanCols > gridCols) return false
  for (let r = row; r < row + spanRows; r++) {
    for (let c = col; c < col + spanCols; c++) {
      if (occupied[r * gridCols + c]) return false
    }
  }
  return true
}

function hasMediaBelow(row: number, col: number, spanRows: number, spanCols: number,
                       gridRows: number, gridCols: number, occupied: Uint8Array): boolean {
  if (row + spanRows > gridRows || col + spanCols > gridCols) return false
  for (let r = row; r < row + spanRows; r++) {
    for (let c = col; c < col + spanCols; c++) {
      if (!occupied[r * gridCols + c]) return false
    }
  }
  return true
}

function findValidPlacement(
  fmt: { rows: number; cols: number },
  gridRows: number, gridCols: number,
  occupied: Uint8Array,
  rng: SeededRandom,
  allowOverlap: boolean,
): { row: number; col: number } | null {
  const candidates: { row: number; col: number }[] = []
  for (let r = 0; r <= gridRows - fmt.rows; r++) {
    for (let c = 0; c <= gridCols - fmt.cols; c++) {
      if (allowOverlap || isFree(r, c, fmt.rows, fmt.cols, gridRows, gridCols, occupied)) {
        candidates.push({ row: r, col: c })
      }
    }
  }
  if (candidates.length === 0) return null
  return candidates[rng.nextInt(0, candidates.length - 1)]
}

function findValidPlacementWithMedia(
  fmt: { rows: number; cols: number },
  gridRows: number, gridCols: number,
  occupied: Uint8Array,
  rng: SeededRandom,
): { row: number; col: number } | null {
  const candidates: { row: number; col: number }[] = []
  for (let r = 0; r <= gridRows - fmt.rows; r++) {
    for (let c = 0; c <= gridCols - fmt.cols; c++) {
      if (hasMediaBelow(r, c, fmt.rows, fmt.cols, gridRows, gridCols, occupied)) {
        candidates.push({ row: r, col: c })
      }
    }
  }
  if (candidates.length === 0) return null
  return candidates[rng.nextInt(0, candidates.length - 1)]
}

function makeMediaAssignment(
  media: MediaItem, row: number, col: number,
  spanRows: number, spanCols: number,
  isFullCanvas: boolean, layerIndex: number,
): CellAssignment {
  return {
    id: crypto.randomUUID(),
    mediaItem: media,
    cellRow: row, cellCol: col, spanRows, spanCols,
    isFullCanvas, layerIndex,
    isAccent: false,
    accentColor1: [1, 1, 1], accentColor2: [0, 0, 0],
    accentFillMode: 0, accentBlendMode: 0,
    accentOpacity: 1, accentScale: 1, accentShiftX: 0, accentShiftY: 0,
    accentTimeOffset: 0,
    isText: false, textHeadline: '', textSubline: '', textStyle: 'headline' as TextStyle,
    textAlign: 'bottom' as TextAlign, textColor: [1, 1, 1] as [number, number, number],
    textOpacity: 1, textKey: '',
  }
}

function makeAccentAssignment(
  row: number, col: number, spanRows: number, spanCols: number,
  isFullCanvas: boolean, layerIndex: number, layer: LayerConfig,
): CellAssignment {
  // Per-cell animation phase offset: deterministic hash of position
  const accentTimeOffset = ((row * 7 + col * 13 + layerIndex * 31) & 0xFF) / 255.0

  // Apply accent scale + shift to geometry (mirrors Swift accentRect())
  const accentScale = layer.accentScale
  const shiftX = layer.accentShiftX
  const shiftY = layer.accentShiftY

  return {
    id: crypto.randomUUID(),
    mediaItem: null,
    cellRow: row, cellCol: col, spanRows, spanCols,
    isFullCanvas, layerIndex,
    isAccent: true,
    accentColor1: [...layer.accentColor1] as [number, number, number],
    accentColor2: [...layer.accentColor2] as [number, number, number],
    accentFillMode: layer.accentFillMode === 'gradient' ? 1 : 0,
    accentBlendMode: blendModeIndex[layer.blendMode],
    accentOpacity: layer.accentOpacity,
    accentScale,
    accentShiftX: shiftX,
    accentShiftY: shiftY,
    accentTimeOffset,
    isText: false, textHeadline: '', textSubline: '', textStyle: 'headline' as TextStyle,
    textAlign: 'bottom' as TextAlign, textColor: [1, 1, 1] as [number, number, number],
    textOpacity: 1, textKey: '',
  }
}

function makeTextAssignment(
  row: number, col: number, spanRows: number, spanCols: number,
  isFullCanvas: boolean, layerIndex: number, layer: LayerConfig,
): CellAssignment {
  const textKey = [layer.textHeadline, layer.textSubline, layer.textStyle,
                   layer.textAlign, layer.textColor.join(',')].join('|')
  return {
    id: crypto.randomUUID(),
    mediaItem: null,
    cellRow: row, cellCol: col, spanRows, spanCols,
    isFullCanvas, layerIndex,
    isAccent: false,
    isText: true,
    textHeadline: layer.textHeadline,
    textSubline:  layer.textSubline,
    textStyle:    layer.textStyle,
    textAlign:    layer.textAlign,
    textColor:    [...layer.textColor] as [number, number, number],
    textOpacity:  layer.textOpacity,
    textKey,
    accentColor1: [1, 1, 1], accentColor2: [0, 0, 0],
    accentFillMode: 0, accentBlendMode: blendModeIndex[layer.blendMode],
    accentOpacity: 1, accentScale: 1, accentShiftX: 0, accentShiftY: 0,
    accentTimeOffset: ((row * 7 + col * 13 + layerIndex * 31) & 0xFF) / 255.0,
  }
}
