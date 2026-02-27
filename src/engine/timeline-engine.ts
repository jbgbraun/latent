import type { ProjectConfig } from '../config'
import { LayoutGenerator, type CellAssignment, type LayoutSnapshot } from './layout-generator'
import { SeededRandom } from './seeded-random'

// ─── Types ───────────────────────────────────────────────────────────────────

export type TransitionPhase = 'none' | 'fadeOut' | 'pushOut' | 'pixelSortOut'

export interface RenderState {
  current: LayoutSnapshot
  previous: LayoutSnapshot | null
  transitionProgress: number   // 0..1
  phase: TransitionPhase
}

// ─── TimelineEngine ──────────────────────────────────────────────────────────

export class TimelineEngine {
  private snapshots: LayoutSnapshot[] = []
  private config: ProjectConfig

  // Rolling state
  private rng: SeededRandom | null = null
  private generator: LayoutGenerator | null = null
  private prevLayerAssignments: CellAssignment[][] = []
  private generatedCount = 0
  private trimmedCount = 0

  private readonly trailBuffer = 4
  private readonly extendBatch = 12
  private readonly lookAheadSeconds = 20.0

  constructor(config: ProjectConfig) {
    this.config = config
  }

  // ── Rolling (preview) ────────────────────────────────────────────────────

  startRolling(config: ProjectConfig): void {
    this.config = config
    const rng = new SeededRandom(config.seed)
    const gen = new LayoutGenerator(config, config.layers)
    const prevAssign: CellAssignment[][] = config.layers.map(() => [])

    const initialCount = this.extendBatch + this.trailBuffer
    const newSnaps: LayoutSnapshot[] = []
    let pa = prevAssign

    for (let i = 0; i < initialCount; i++) {
      const snap = gen.generateSingleSnapshot(rng, i, pa, newSnaps)
      newSnaps.push(snap)
    }

    this.snapshots = newSnaps
    this.rng = rng
    this.generator = gen
    this.prevLayerAssignments = pa
    this.generatedCount = initialCount
    this.trimmedCount = 0
  }

  extendIfNeeded(currentTime: number): void {
    if (!this.generator || !this.rng) return
    const snaps = this.snapshots
    if (snaps.length === 0) return

    const lastTimestamp = snaps[snaps.length - 1].timestamp
    if (lastTimestamp - currentTime >= this.lookAheadSeconds) return

    // Find current index for trimming
    let currentIndex = 0
    for (let i = 0; i < snaps.length; i++) {
      if (snaps[i].timestamp <= currentTime) currentIndex = i
      else break
    }

    // Generate more
    const newSnaps = [...snaps]
    let pa = this.prevLayerAssignments

    for (let b = 0; b < this.extendBatch; b++) {
      const snap = this.generator.generateSingleSnapshot(this.rng, this.generatedCount, pa, newSnaps)
      newSnaps.push(snap)
      this.generatedCount++
    }

    // Trim old
    const trimUpTo = Math.max(0, currentIndex - this.trailBuffer)
    if (trimUpTo > 0) {
      newSnaps.splice(0, trimUpTo)
      this.trimmedCount += trimUpTo
    }

    this.snapshots = newSnaps
    this.prevLayerAssignments = pa
  }

  // ── Fixed (export / cache) ───────────────────────────────────────────────

  generateFixedTimeline(config: ProjectConfig, snapshotCount: number): void {
    this.config = config
    const gen = new LayoutGenerator(config, config.layers)
    this.snapshots = gen.generateSnapshots(snapshotCount)
    this.generator = null
    this.rng = null
    this.prevLayerAssignments = []
    this.generatedCount = 0
    this.trimmedCount = 0
  }

  // ── Evaluate ─────────────────────────────────────────────────────────────

  evaluate(time: number): RenderState | null {
    const snaps = this.snapshots
    if (snaps.length === 0) return null

    const { transitionDuration, transitionType } = this.config

    // Find current snapshot
    let clampedIndex = 0
    for (let i = 0; i < snaps.length; i++) {
      if (snaps[i].timestamp <= time) clampedIndex = i
      else break
    }

    const current = snaps[clampedIndex]
    const nextIndex = clampedIndex + 1

    const intervalEnd = nextIndex < snaps.length
      ? snaps[nextIndex].timestamp
      : current.timestamp + this.config.paceSeconds

    const intervalDuration = intervalEnd - current.timestamp
    const localTime = time - current.timestamp
    const transitionStart = Math.max(0, intervalDuration - transitionDuration)

    if (nextIndex < snaps.length && localTime >= transitionStart) {
      const next = snaps[nextIndex]
      const transitionLocalTime = localTime - transitionStart

      switch (transitionType) {
        case 'hardCut':
          return { current, previous: null, transitionProgress: 1, phase: 'none' }

        case 'opacityBlend': {
          const progress = Math.min(transitionLocalTime / transitionDuration, 1)
          return { current: next, previous: current, transitionProgress: progress, phase: 'fadeOut' }
        }

        case 'horizontalPush': {
          const progress = Math.min(Math.max(transitionLocalTime / transitionDuration, 0), 1)
          return { current: next, previous: current, transitionProgress: progress, phase: 'pushOut' }
        }

        case 'pixelSort': {
          const progress = Math.min(Math.max(transitionLocalTime / transitionDuration, 0), 1)
          return { current: next, previous: current, transitionProgress: progress, phase: 'pixelSortOut' }
        }
      }
    }

    return { current, previous: null, transitionProgress: 1, phase: 'none' }
  }

  // ── Utils ─────────────────────────────────────────────────────────────────

  getSnapshot(index: number): LayoutSnapshot | undefined {
    return this.snapshots[index]
  }

  get totalDuration(): number {
    const last = this.snapshots[this.snapshots.length - 1]
    return last ? last.timestamp + this.config.paceSeconds : 0
  }

  get allSnapshots(): LayoutSnapshot[] {
    return this.snapshots
  }
}
