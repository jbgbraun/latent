// MT19937 Mersenne Twister — mirrors GKMersenneTwisterRandomSource semantics

const N = 624
const M = 397
const MATRIX_A = 0x9908b0df
const UPPER_MASK = 0x80000000
const LOWER_MASK = 0x7fffffff

export class SeededRandom {
  private mt: Uint32Array
  private mti: number

  constructor(seed: number) {
    this.mt = new Uint32Array(N)
    this.mti = N + 1
    this.mt[0] = seed >>> 0
    for (let i = 1; i < N; i++) {
      const s = this.mt[i - 1] ^ (this.mt[i - 1] >>> 30)
      // 1812433253 * s + i  — using Math.imul for 32-bit multiply
      this.mt[i] = (Math.imul(1812433253, s) + i) >>> 0
    }
    this.mti = N
  }

  private generate(): void {
    const mag01 = [0, MATRIX_A]
    let kk: number

    for (kk = 0; kk < N - M; kk++) {
      const y = (this.mt[kk] & UPPER_MASK) | (this.mt[kk + 1] & LOWER_MASK)
      this.mt[kk] = this.mt[kk + M] ^ (y >>> 1) ^ mag01[y & 1]
    }
    for (; kk < N - 1; kk++) {
      const y = (this.mt[kk] & UPPER_MASK) | (this.mt[kk + 1] & LOWER_MASK)
      this.mt[kk] = this.mt[kk + (M - N)] ^ (y >>> 1) ^ mag01[y & 1]
    }
    const y = (this.mt[N - 1] & UPPER_MASK) | (this.mt[0] & LOWER_MASK)
    this.mt[N - 1] = this.mt[M - 1] ^ (y >>> 1) ^ mag01[y & 1]
    this.mti = 0
  }

  nextUint32(): number {
    if (this.mti >= N) this.generate()
    let y = this.mt[this.mti++]
    // Tempering
    y ^= y >>> 11
    y ^= (y << 7) & 0x9d2c5680
    y ^= (y << 15) & 0xefc60000
    y ^= y >>> 18
    return y >>> 0
  }

  /** [0, 1) — matches GKMersenneTwisterRandomSource.nextUniform() */
  nextDouble(): number {
    return this.nextUint32() / 4294967296
  }

  /** Inclusive both ends — matches Swift's nextInt(in: ClosedRange<Int>) */
  nextInt(min: number, max: number): number {
    if (min === max) return min
    return min + Math.floor(this.nextDouble() * (max - min + 1))
  }

  nextBool(probability = 0.5): boolean {
    return this.nextDouble() < probability
  }

  nextElement<T>(array: T[]): T | null {
    if (array.length === 0) return null
    return array[this.nextInt(0, array.length - 1)]
  }

  /** Fisher-Yates using this RNG — matches Apple's arrayByShufflingObjects */
  shuffle<T>(array: T[]): T[] {
    const a = [...array]
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i);
      [a[i], a[j]] = [a[j], a[i]]
    }
    return a
  }
}
