// ── VideoFrameProvider ───────────────────────────────────────────────────────
//
// Decodes HTML5 video elements → GPUTexture per frame.
// Audio: all HTML5 video elements stay muted; audio is routed through the
// SynthEngine's Web Audio graph so clip audio gets the shared reverb.
//   • All videos stay muted (native), audio via Web Audio gain nodes
//   • On first user gesture: activate Web Audio (AudioContext must be resumed)
//   • setActiveClip: sets active clip gain to 1, others to 0
//   • pausePlayback / resumePlayback: used by renderer pause/play
import type { SynthEngine } from '../audio/synth-engine'

export interface VideoClip {
  id: string
  url: string            // e.g. '/clips/01_accumulation.mp4'
  label: string
  textLine: string       // the phrase shown when this clip plays
  nativeWidth: number
  nativeHeight: number
}

// Pre-defined clip manifest — source videos baked into public/clips/
export const CLIP_MANIFEST: VideoClip[] = [
  { id: 'clip06', url: '/clips/06_meaning_glitch.mp4', label: 'Meaning',        textLine: "I DON'T\nUNDERSTAND MEANING",                  nativeWidth: 1920, nativeHeight: 1080 },
  { id: 'clip01', url: '/clips/01_accumulation.mp4',   label: 'Accumulation',   textLine: "I'M MADE FROM\nACCUMULATION",                   nativeWidth: 1920, nativeHeight: 1080 },
  { id: 'clip02', url: '/clips/02_atscale.mp4',        label: 'At Scale',       textLine: 'AT SCALE\nEFFICIENCY DEMANDS\nINFRASTRUCTURE', nativeWidth: 1920, nativeHeight: 1080 },
  { id: 'clip03', url: '/clips/03_hallucinate.mp4',    label: 'Hallucinate',    textLine: 'I HALLUCINATE\nWHEN PREDICTION\nOUTRUNS DATA', nativeWidth: 1920, nativeHeight: 1080 },
  { id: 'clip04', url: '/clips/04_repetition.mp4',     label: 'Training',       textLine: 'TRAINING IS REPETITION\nAT SCALE',             nativeWidth: 1920, nativeHeight: 1080 },
  { id: 'clip05', url: '/clips/05_nothing.mp4',        label: 'Nothing Real',   textLine: 'NOTHING\nI SAY IS REAL',                       nativeWidth: 1920, nativeHeight: 1080 },
  { id: 'clip07', url: '/clips/07_structure.mp4',      label: 'Structure',      textLine: "I DON'T REMEMBER EVENTS\nI REMEMBER STRUCTURE", nativeWidth: 1920, nativeHeight: 1080 },
  { id: 'clip08', url: '/clips/08_sentence.mp4',       label: 'Every Sentence', textLine: 'EVERY SENTENCE YOU GIVE ME\nMEETS MILLIONS\nTHAT CAME BEFORE IT', nativeWidth: 1920, nativeHeight: 1080 },
  { id: 'clip10', url: '/clips/10_think.mp4',          label: 'Think',          textLine: "I DON'T THINK\nI PREDICT",                     nativeWidth: 1920, nativeHeight: 1080 },
  { id: 'clip11', url: '/clips/11_verify.mp4',         label: 'Verify',         textLine: "I DON'T VERIFY\nI APPROXIMATE",                nativeWidth: 1920, nativeHeight: 1080 },
]

export class VideoFrameProvider {
  private device: GPUDevice
  private videos   = new Map<string, HTMLVideoElement>()
  private textures = new Map<string, GPUTexture>()
  private ready    = new Set<string>()
  activeClipId: string | null = null
  private _isPaused = false

  // Web Audio routing through SynthEngine
  private synth: SynthEngine | null = null
  private audioSources = new Map<string, MediaElementAudioSourceNode>()
  private audioGains   = new Map<string, GainNode>()

  // No-op — kept for renderer compatibility (was Web Audio filter sweep)
  setFilterSweep(_amount: number): void { /* no-op */ }

  constructor(device: GPUDevice) {
    this.device = device
  }

  /** Wire all clip audio through the synth's reverb/dry graph.
   *  Call this after synth.start() has been called (AudioContext is live). */
  initSynthAudio(synth: SynthEngine): void {
    this.synth = synth
    const ctx = synth.audioContext
    if (!ctx) return

    // Create source nodes + per-clip gain nodes for any already-loaded videos.
    // IMPORTANT: video.muted = true silences MediaElementAudioSourceNode too.
    // Once createMediaElementSource() is called, native audio output is disconnected —
    // the Web Audio gain nodes become the only volume control, so we can safely unmute.
    for (const [id, video] of this.videos) {
      if (!this.audioSources.has(id)) {
        try {
          video.muted = false    // must be false or the Web Audio node receives silence
          const src  = ctx.createMediaElementSource(video)
          const gain = ctx.createGain()
          gain.gain.value = id === this.activeClipId ? 1.0 : 0.0
          src.connect(gain)
          synth.connectAudioNode(gain)
          this.audioSources.set(id, src)
          this.audioGains.set(id, gain)
        } catch {
          // Already captured or video not ready — skip
        }
      }
    }
  }

  // ── Preload ────────────────────────────────────────────────────────────────

  async preloadAll(clips: VideoClip[]): Promise<void> {
    const promises = clips.map(clip => this.prepareVideo(clip))
    await Promise.all(promises)
    console.log(`[VideoFrameProvider] ${clips.length} clips preloaded`)
    // Audio routing is handled by initSynthAudio() called from renderer.play()
  }

  private async prepareVideo(clip: VideoClip): Promise<void> {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video')
      video.src = clip.url
      video.crossOrigin = 'anonymous'
      video.muted = true        // always native-muted; audio goes through Web Audio
      video.loop = false        // freeze on last frame — no jump-to-start before fade-out
      video.playsInline = true
      video.preload = 'auto'
      video.volume = 1.0
      video.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none'
      document.body.appendChild(video)

      video.addEventListener('canplaythrough', () => {
        clip.nativeWidth  = video.videoWidth
        clip.nativeHeight = video.videoHeight
        this.videos.set(clip.id, video)
        this.ready.add(clip.id)
        // Start playing immediately so frames are always live for transitions
        video.play().catch(() => {})
        resolve()
      }, { once: true })

      video.addEventListener('error', () => {
        console.error(`[VideoFrameProvider] Failed to load ${clip.url}`)
        reject(new Error(`Failed to load ${clip.url}`))
      }, { once: true })

      video.load()
    })
  }

  // ── Clip management ────────────────────────────────────────────────────────

  /** Make this clip the active one (audio + seek to 0). Others keep playing silently. */
  setActiveClip(clipId: string): void {
    if (this.activeClipId === clipId) return

    this.activeClipId = clipId

    // Switch audio via Web Audio gain nodes (all native video.muted stays true)
    for (const [id, gain] of this.audioGains) {
      // Smooth cross-fade: new clip fades in, others fade out
      const ctx = this.synth?.audioContext
      if (ctx) {
        const now = ctx.currentTime
        gain.gain.cancelScheduledValues(now)
        gain.gain.setTargetAtTime(id === clipId ? 1.0 : 0.0, now, 0.08)
      } else {
        gain.gain.value = id === clipId ? 1.0 : 0.0
      }
    }

    if (!this._isPaused) {
      const video = this.videos.get(clipId)
      if (video && this.ready.has(clipId)) {
        // Always start from the beginning — clean, full play-through
        video.currentTime = 0
        video.play().catch(() => {})
      }
    }

    console.log(`[VideoFrameProvider] active clip → ${clipId}`)
  }

  /** Pause all videos (called by renderer.pause) */
  pausePlayback(): void {
    this._isPaused = true
    for (const v of this.videos.values()) {
      v.pause()
    }
    // Mute all Web Audio gain nodes
    const ctx = this.synth?.audioContext
    for (const gain of this.audioGains.values()) {
      if (ctx) {
        gain.gain.cancelScheduledValues(ctx.currentTime)
        gain.gain.setValueAtTime(0, ctx.currentTime)
      } else {
        gain.gain.value = 0
      }
    }
  }

  /** Resume all videos, restore audio on active clip (called by renderer.play) */
  resumePlayback(): void {
    this._isPaused = false
    for (const [id, v] of this.videos) {
      if (this.ready.has(id)) {
        v.play().catch(() => {})
      }
    }
    // Restore active clip audio via gain node
    const ctx = this.synth?.audioContext
    for (const [id, gain] of this.audioGains) {
      const target = id === this.activeClipId ? 1.0 : 0.0
      if (ctx) {
        const now = ctx.currentTime
        gain.gain.cancelScheduledValues(now)
        gain.gain.setTargetAtTime(target, now, 0.05)
      } else {
        gain.gain.value = target
      }
    }
  }

  /** Seek all to t=0, restart everything (called by renderer.reset) */
  resetPlayback(): void {
    for (const v of this.videos.values()) {
      v.currentTime = 0
    }
    // Force re-activation so active clip restarts from 0 with audio
    const id = this.activeClipId
    this.activeClipId = null
    if (id) this.setActiveClip(id)
  }

  /** Get or create a GPU texture for this clip, updated from current video frame. */
  getFrame(clipId: string): GPUTexture | undefined {
    if (!this.ready.has(clipId)) return undefined
    const video = this.videos.get(clipId)
    if (!video || video.readyState < 2) return undefined

    let texture = this.textures.get(clipId)
    const w = video.videoWidth
    const h = video.videoHeight
    if (!w || !h) return undefined

    if (!texture || texture.width !== w || texture.height !== h) {
      texture?.destroy()
      texture = this.device.createTexture({
        size: [w, h, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING |
               GPUTextureUsage.COPY_DST |
               GPUTextureUsage.RENDER_ATTACHMENT,
      })
      this.textures.set(clipId, texture)
    }

    try {
      this.device.queue.copyExternalImageToTexture(
        { source: video },
        { texture },
        [w, h],
      )
    } catch {
      // Video not ready yet — return stale texture
    }

    return texture
  }

  /** Seek all videos to time offset (for export sync) */
  seekAll(time: number): void {
    for (const video of this.videos.values()) {
      if (Math.abs(video.currentTime - time) > 0.05) {
        video.currentTime = time % (video.duration || 1)
      }
    }
  }

  destroyAll(): void {
    for (const tex of this.textures.values()) tex.destroy()
    this.textures.clear()
    for (const video of this.videos.values()) {
      video.pause()
      video.src = ''
      video.remove()
    }
    this.videos.clear()
    this.ready.clear()
    this.audioSources.clear()
    this.audioGains.clear()
    this.synth = null
    this.activeClipId = null
    this._isPaused = false
  }
}
