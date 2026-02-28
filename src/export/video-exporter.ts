import type { Renderer } from '../rendering/renderer'

export type ExportProgress = {
  frame: number
  total: number
  done: boolean
}

export type ExportQuality = 'standard' | 'hq'

// ── Video Exporter ────────────────────────────────────────────────────────────
//
// Real-time recording: renderer plays naturally while canvas.captureStream()
// and a Web Audio MediaStreamDestination are both fed into MediaRecorder.
//
// Why real-time (not frame-by-frame):
//   • Audio sync — Web Audio runs in real-time; only way to capture it in sync
//     is to record while the audio context is playing live.
//   • Quality — canvas.captureStream captures every rendered frame as it appears;
//     no manual yield tricks needed.
//
// Quality modes:
//   standard — H.264 MP4 (or best supported), 20 Mbps, ~compatible everywhere
//   hq       — VP9 WebM, 50 Mbps, visually lossless, use in NLE / convert to ProRes

export async function exportVideo(
  renderer: Renderer,
  canvas: HTMLCanvasElement,
  onProgress: (p: ExportProgress) => void,
  signal?: AbortSignal,
  quality: ExportQuality = 'standard',
): Promise<void> {
  const cfg        = renderer.config
  const fps        = cfg.exportFPS
  const duration   = cfg.exportDuration
  const totalFrames = Math.floor(duration * fps)

  // ── Ensure audio graph is live (starts synth if first export before play) ──
  await renderer.ensureAudioStarted()
  const audioStream = renderer.getAudioRecordStream()

  // ── Build combined stream (video + audio) ────────────────────────────────
  const videoStream = canvas.captureStream(fps)
  const tracks      = [...videoStream.getVideoTracks()]
  if (audioStream) tracks.push(...audioStream.getAudioTracks())
  const recordStream = new MediaStream(tracks)

  // ── Codec + bitrate by quality ───────────────────────────────────────────
  const isHQ     = quality === 'hq'
  const mimeType = isHQ ? getHQMimeType() : getStandardMimeType()
  const bitrate  = isHQ ? 50_000_000 : 20_000_000    // 50 Mbps HQ / 20 Mbps standard
  const ext      = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm'

  const chunks: Blob[] = []
  const recorder = new MediaRecorder(recordStream, {
    mimeType,
    videoBitsPerSecond: bitrate,
  })
  recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }

  const recordingDone = new Promise<void>((resolve, reject) => {
    recorder.onstop  = () => resolve()
    recorder.onerror = (e) => reject(new Error((e as ErrorEvent).message ?? 'MediaRecorder error'))
  })

  // ── Reset renderer to t=0 and ensure it's playing ───────────────────────
  const wasPlaying = renderer.isPlaying
  // Pause first to reset cleanly, then play from 0
  renderer.pause()
  renderer.reset()
  renderer.play()

  recorder.start(200)   // collect in 200 ms chunks

  // ── Wait for export duration, reporting progress ─────────────────────────
  const startMs  = performance.now()
  const totalMs  = duration * 1000

  await new Promise<void>((resolve) => {
    const tick = () => {
      if (signal?.aborted) { resolve(); return }
      const elapsed = performance.now() - startMs
      const frame   = Math.min(Math.round((elapsed / totalMs) * totalFrames), totalFrames - 1)
      onProgress({ frame, total: totalFrames, done: false })
      if (elapsed >= totalMs) { resolve(); return }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

  recorder.stop()
  await recordingDone

  // ── Restore playback state ───────────────────────────────────────────────
  if (!wasPlaying) renderer.pause()

  // ── Download ─────────────────────────────────────────────────────────────
  if (!signal?.aborted) {
    const suffix   = isHQ ? '-hq' : ''
    const filename = `autoreel${suffix}.${ext}`
    const blob     = new Blob(chunks, { type: mimeType })
    triggerDownload(blob, filename)
  }

  onProgress({ frame: totalFrames, total: totalFrames, done: true })
}

// ── Codec helpers ─────────────────────────────────────────────────────────────

/** Standard export: prefer H.264 MP4 (most compatible), fall back to WebM. */
function getStandardMimeType(): string {
  const candidates = [
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]
  return candidates.find(t => MediaRecorder.isTypeSupported(t)) ?? ''
}

/** HQ export: prefer VP9 WebM (high quality, good NLE support), fall back to MP4. */
function getHQMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp9',
    'video/webm',
    'video/mp4;codecs=avc1',
    'video/mp4',
  ]
  return candidates.find(t => MediaRecorder.isTypeSupported(t)) ?? ''
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a   = document.createElement('a')
  a.href     = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
