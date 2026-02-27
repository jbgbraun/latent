import type { Renderer } from '../rendering/renderer'
import { TimelineEngine } from '../engine/timeline-engine'

export type ExportProgress = {
  frame: number
  total: number
  done: boolean
}

// ── Video Exporter ────────────────────────────────────────────────────────────
//
// Uses canvas.captureStream() + MediaRecorder to encode a video.
// Renders frames into the main canvas at the configured FPS.

export async function exportVideo(
  renderer: Renderer,
  canvas: HTMLCanvasElement,
  onProgress: (p: ExportProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const cfg = renderer.config
  const fps  = cfg.exportFPS
  const duration = cfg.exportDuration
  const totalFrames = Math.floor(duration * fps)

  // --- Pause live playback ---
  const wasPlaying = (renderer as any).isPlaying as boolean
  renderer.pause()

  // --- Build fixed timeline ---
  const fixedTimeline = new TimelineEngine(cfg)
  fixedTimeline.generateFixedTimeline(cfg, totalFrames + 10)
  ;(renderer as any).timeline = fixedTimeline

  // Preload textures for all snapshots
  for (const snap of fixedTimeline.allSnapshots) {
    renderer.textures.preloadSnapshot(snap)
  }

  // --- Start recording ---
  const mimeType = getSupportedMimeType()
  const stream   = canvas.captureStream(fps)
  const chunks: Blob[] = []
  const recorder = new MediaRecorder(stream, { mimeType })

  const recordingDone = new Promise<void>((resolve, reject) => {
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
    recorder.onstop = () => resolve()
    recorder.onerror = (e) => reject(new Error(`MediaRecorder error: ${(e as any).error}`))
  })

  recorder.start(200)   // collect in 200ms chunks

  // --- Render each frame ---
  for (let i = 0; i < totalFrames; i++) {
    if (signal?.aborted) break

    const t = i / fps
    renderer.renderFrame(t)

    onProgress({ frame: i + 1, total: totalFrames, done: false })

    // Yield to allow MediaRecorder to capture the canvas frame
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  }

  recorder.stop()
  await recordingDone

  // --- Restore renderer ---
  const rollingTimeline = new TimelineEngine(cfg)
  ;(renderer as any).timeline = rollingTimeline
  rollingTimeline.startRolling(cfg)
  if (wasPlaying) renderer.play()

  // --- Download ---
  if (!signal?.aborted) {
    const blob = new Blob(chunks, { type: mimeType })
    triggerDownload(blob, 'autoreel.mp4')
  }

  onProgress({ frame: totalFrames, total: totalFrames, done: true })
}

function getSupportedMimeType(): string {
  const candidates = [
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]
  for (const t of candidates) {
    if (MediaRecorder.isTypeSupported(t)) return t
  }
  return ''
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a   = document.createElement('a')
  a.href     = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
