// synth-engine.ts — Dark ambient drone synth
//
// C minor chord (C1 sub bass + C2 + Eb2 + G2 + Bb2 + Eb3 shimmer) with:
//   • Slow per-voice LFO amplitude breathing
//   • Multi-tap feedback reverb (no IR file needed)
//   • Sweep-able lowpass filter that opens during glitch transitions
//   • Clip audio routed through a shared reverb send
//
// Must be started from a user-gesture handler (AudioContext restriction).

export class SynthEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private sweepFilter: BiquadFilterNode | null = null
  private clipGain: GainNode | null = null   // clip audio input point
  private recordDest: MediaStreamAudioDestinationNode | null = null
  private _started = false

  // ── Start ────────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    if (this._started) return
    this._started = true

    this.ctx = new AudioContext()
    const ctx = this.ctx

    // ── Master chain: masterGain → sweepFilter → compressor → out ──────────
    this.masterGain = ctx.createGain()
    this.masterGain.gain.setValueAtTime(0, ctx.currentTime)

    // Sweep-able lowpass — normally dark (~700 Hz), opens to ~2900 Hz on transitions
    this.sweepFilter = ctx.createBiquadFilter()
    this.sweepFilter.type      = 'lowpass'
    this.sweepFilter.frequency.value = 700
    this.sweepFilter.Q.value   = 1.4

    const compressor = ctx.createDynamicsCompressor()
    compressor.threshold.value = -14
    compressor.ratio.value     = 5
    compressor.attack.value    = 0.15
    compressor.release.value   = 0.6

    this.masterGain.connect(this.sweepFilter)
    this.sweepFilter.connect(compressor)
    compressor.connect(ctx.destination)

    // ── Shared reverb (multi-tap feedback delays) ────────────────────────
    const reverbIn  = ctx.createGain()
    const reverbOut = ctx.createGain()
    reverbOut.gain.value = 0.45
    reverbOut.connect(this.masterGain)

    const reverbTaps: Array<[number, number]> = [
      [0.27, 0.42],
      [0.53, 0.37],
      [0.89, 0.31],
      [1.31, 0.24],
    ]
    for (const [dt, fb] of reverbTaps) {
      const del     = ctx.createDelay(2.5)
      del.delayTime.value = dt
      const filt    = ctx.createBiquadFilter()
      filt.type     = 'lowpass'
      filt.frequency.value = 1000
      const tapGain = ctx.createGain()
      tapGain.gain.value  = 0.18
      const fbGain  = ctx.createGain()
      fbGain.gain.value   = fb           // fb < 0.5 — always stable
      reverbIn.connect(del)
      del.connect(filt)
      filt.connect(tapGain)
      tapGain.connect(reverbOut)
      filt.connect(fbGain)
      fbGain.connect(del)                // feedback within tap
    }

    // ── Clip audio input — dry path bypasses sweepFilter so clips sound clear
    // Wet reverb send still goes through the dark reverb chain for atmosphere.
    const clipDry = ctx.createGain()
    clipDry.gain.value = 0.88           // clip dry volume — full quality, no filter
    clipDry.connect(ctx.destination)    // direct to output — NOT through sweepFilter

    this.clipGain = ctx.createGain()
    this.clipGain.gain.value = 1.0
    this.clipGain.connect(clipDry)      // dry: unfiltered, direct
    this.clipGain.connect(reverbIn)     // wet: reverb send (reverb tail stays dark)

    // ── Recording tap — capture compressor output (drone + reverb) + clip dry
    // This is the stream used during video export to record audio alongside canvas.
    this.recordDest = ctx.createMediaStreamDestination()
    compressor.connect(this.recordDest)   // drone + reverb tail
    clipDry.connect(this.recordDest)      // clip audio dry path

    // ── Drone voices — C minor (C1 sub | C2 | Eb2 | G2 | Bb2 | Eb3) ──────
    const voices = [
      { f: 32.70,  g: 0.28, d:  0, lf: 0.031, ld: 0.25 },   // C1  sub bass
      { f: 65.41,  g: 0.22, d:  4, lf: 0.047, ld: 0.30 },   // C2
      { f: 65.41,  g: 0.18, d: -6, lf: 0.053, ld: 0.30 },   // C2 detuned
      { f: 77.78,  g: 0.16, d:  3, lf: 0.039, ld: 0.28 },   // Eb2
      { f: 98.00,  g: 0.12, d: -4, lf: 0.061, ld: 0.22 },   // G2
      { f: 116.54, g: 0.07, d:  7, lf: 0.028, ld: 0.20 },   // Bb2
      { f: 155.56, g: 0.04, d: -3, lf: 0.071, ld: 0.15 },   // Eb3 shimmer
    ]

    for (const v of voices) {
      const osc      = ctx.createOscillator()
      osc.type       = 'sine'
      osc.frequency.value = v.f
      osc.detune.value    = v.d

      const gainNode = ctx.createGain()
      gainNode.gain.value = v.g

      // Slow LFO — each voice breathes at a slightly different rate
      const lfo      = ctx.createOscillator()
      lfo.type       = 'sine'
      lfo.frequency.value = v.lf
      const lfoGain  = ctx.createGain()
      lfoGain.gain.value  = v.g * v.ld       // modulation depth
      lfo.connect(lfoGain)
      lfoGain.connect(gainNode.gain)

      osc.connect(gainNode)
      gainNode.connect(this.masterGain)   // dry
      gainNode.connect(reverbIn)          // reverb send

      osc.start()
      lfo.start()
    }

    // Fade in over 3.5 s so it doesn't startle
    this.masterGain.gain.linearRampToValueAtTime(0.26, ctx.currentTime + 3.5)
  }

  // ── Connect a MediaElementSource so clip audio gets reverb ───────────────

  connectClipAudio(source: MediaElementAudioSourceNode): void {
    if (!this.clipGain) return
    source.connect(this.clipGain)
  }

  // ── Connect any AudioNode into the clip reverb/dry chain ─────────────────
  // Used by VideoFrameProvider to route per-clip gain nodes here.

  connectAudioNode(node: AudioNode): void {
    if (!this.clipGain) return
    node.connect(this.clipGain)
  }

  // ── Audio capture stream for video export ────────────────────────────────
  // Returns a MediaStream that captures all audio output (drone + clips).
  // Only available after start() has been called.

  getRecordStream(): MediaStream | null {
    return this.recordDest?.stream ?? null
  }

  // ── Transition hook — open filter during glitch (0 = idle, 1 = peak) ────

  setTransitionIntensity(t: number): void {
    if (!this.sweepFilter || !this.ctx) return
    const freq = 700 + t * 2200
    this.sweepFilter.frequency.setTargetAtTime(freq, this.ctx.currentTime, 0.04)
  }

  // ── Playback control ─────────────────────────────────────────────────────

  pause(): void {
    if (!this.masterGain || !this.ctx) return
    this.masterGain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.5)
  }

  resume(): void {
    if (!this.masterGain || !this.ctx) return
    this.ctx.resume().catch(() => {})
    this.masterGain.gain.linearRampToValueAtTime(0.26, this.ctx.currentTime + 0.6)
  }

  get audioContext(): AudioContext | null { return this.ctx }

  destroy(): void {
    this.ctx?.close()
    this.ctx         = null
    this.masterGain  = null
    this.sweepFilter = null
    this.clipGain    = null
    this.recordDest  = null
    this._started    = false
  }
}
