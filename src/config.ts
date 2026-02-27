// ─── Types ───────────────────────────────────────────────────────────────────

export type BackgroundMode = 'solidColor' | 'noiseGradient'
export type TransitionType = 'hardCut' | 'opacityBlend' | 'horizontalPush' | 'pixelSort'
export type LayerType = 'media' | 'colorAccent' | 'text'
export type TextStyle = 'copyBlock' | 'headline' | 'headlineSubline'
export type TextAlign = 'top' | 'center' | 'bottom'
export type AccentFillMode = 'solidColor' | 'gradient'
export type AccentBlendMode = 'normal' | 'multiply' | 'screen' | 'add' | 'difference' | 'negate'

export const blendModeIndex: Record<AccentBlendMode, number> = {
  normal: 0, multiply: 1, screen: 2, add: 3, difference: 4, negate: 5,
}

export interface CellFormat {
  id: string
  label: string
  rows: number
  cols: number
}

export const CELL_FORMATS: CellFormat[] = [
  { id: '1x1', label: '1×1', rows: 1, cols: 1 },
  { id: '2x1', label: '2×1', rows: 2, cols: 1 },
  { id: '1x2', label: '1×2', rows: 1, cols: 2 },
  { id: '2x2', label: '2×2', rows: 2, cols: 2 },
  { id: '3x1', label: '3×1', rows: 3, cols: 1 },
  { id: '1x3', label: '1×3', rows: 1, cols: 3 },
  { id: '3x2', label: '3×2', rows: 3, cols: 2 },
  { id: '2x3', label: '2×3', rows: 2, cols: 3 },
  { id: '3x3', label: '3×3', rows: 3, cols: 3 },
]

export interface MediaItem {
  id: string
  file: File | null          // null for video clips and static URL images
  clipId: string | null      // non-null for video clips
  imageUrl: string | null    // non-null for static images loaded from URL
  nativeWidth: number
  nativeHeight: number
  textLine?: string          // associated text phrase (from clip manifest)
}

export interface LayerConfig {
  id: string
  name: string
  layerType: LayerType
  mediaItems: MediaItem[]
  filledCellMin: number
  filledCellMax: number
  enabledFormats: string[]   // CellFormat ids
  allowFullCanvas: boolean
  allowOverlap: boolean
  holdFrames: number
  // Accent props
  accentFillMode: AccentFillMode
  accentColor1: [number, number, number]
  accentColor2: [number, number, number]
  accentOpacity: number
  accentScale: number
  accentShiftX: number
  accentShiftY: number
  blendMode: AccentBlendMode
  // Text layer props (only used when layerType === 'text')
  textHeadline: string
  textSubline:  string
  textStyle:    TextStyle
  textAlign:    TextAlign
  textColor:    [number, number, number]
  textOpacity:  number
  /** When true, text headline is pulled from the active video clip's textLine each snapshot */
  syncWithVideo: boolean
}

export interface ProjectConfig {
  // Grid
  gridRows: number
  gridCols: number
  seed: number
  // Timing
  paceSeconds: number
  transitionDuration: number
  transitionType: TransitionType
  transitionRandomness: number
  glitchIntensity: number   // 0..1 — scales all glitch/pixel-sort effects
  // Canvas
  canvasWidth: number
  canvasHeight: number
  // Grid lines
  showGridLines: boolean
  gridLineWidth: number
  gridLineColor: [number, number, number]
  gridLineOpacity: number
  gridLineNoiseMask: boolean
  gridLineNoiseScale: number
  gridLineNoiseSpeed: number
  // Background
  backgroundMode: BackgroundMode
  solidColor: [number, number, number]
  noiseScale: number
  noiseSpeed: number
  noiseComplexity: number
  noiseLow: number
  noiseHigh: number
  noiseColor1: [number, number, number]
  noiseColor2: [number, number, number]
  // Grain
  grainEnabled: boolean
  grainScale: number
  grainOpacity: number
  grainSoftness: number
  grainAnimated: boolean
  // Layers
  layers: LayerConfig[]
  // Export
  exportDuration: number
  exportFPS: number
}

// ─── Clip text lines ─────────────────────────────────────────────────────────

export const CLIP_TEXT_LINES: Record<string, string> = {
  clip01: "I'M MADE FROM\nACCUMULATION",
  clip02: 'AT SCALE\nEFFICIENCY DEMANDS\nINFRASTRUCTURE',
  clip03: 'I HALLUCINATE\nWHEN PREDICTION\nOUTRUNS DATA',
  clip04: 'TRAINING IS REPETITION\nAT SCALE',
  clip05: 'NOTHING\nI SAY IS REAL',
  clip06: "I DON'T\nUNDERSTAND MEANING",
  clip07: "I DON'T REMEMBER EVENTS\nI REMEMBER STRUCTURE",
  clip08: 'EVERY SENTENCE YOU GIVE ME\nMEETS MILLIONS\nTHAT CAME BEFORE IT',
  clip10: "I DON'T THINK\nI PREDICT",
  clip11: "I DON'T VERIFY\nI APPROXIMATE",
}

// ─── Defaults ────────────────────────────────────────────────────────────────

/** Build MediaItem stubs for each clip in the manifest.
 *  The actual video textures are managed by VideoFrameProvider — not by TextureManager. */
export function clipMediaItems(): MediaItem[] {
  return [
    { id: 'clip06', file: null, clipId: 'clip06', imageUrl: null, nativeWidth: 1920, nativeHeight: 1080, textLine: CLIP_TEXT_LINES.clip06 },
    { id: 'clip01', file: null, clipId: 'clip01', imageUrl: null, nativeWidth: 1920, nativeHeight: 1080, textLine: CLIP_TEXT_LINES.clip01 },
    { id: 'clip02', file: null, clipId: 'clip02', imageUrl: null, nativeWidth: 1920, nativeHeight: 1080, textLine: CLIP_TEXT_LINES.clip02 },
    { id: 'clip03', file: null, clipId: 'clip03', imageUrl: null, nativeWidth: 1920, nativeHeight: 1080, textLine: CLIP_TEXT_LINES.clip03 },
    { id: 'clip04', file: null, clipId: 'clip04', imageUrl: null, nativeWidth: 1920, nativeHeight: 1080, textLine: CLIP_TEXT_LINES.clip04 },
    { id: 'clip05', file: null, clipId: 'clip05', imageUrl: null, nativeWidth: 1920, nativeHeight: 1080, textLine: CLIP_TEXT_LINES.clip05 },
    { id: 'clip07', file: null, clipId: 'clip07', imageUrl: null, nativeWidth: 1920, nativeHeight: 1080, textLine: CLIP_TEXT_LINES.clip07 },
    { id: 'clip08', file: null, clipId: 'clip08', imageUrl: null, nativeWidth: 1920, nativeHeight: 1080, textLine: CLIP_TEXT_LINES.clip08 },
    { id: 'clip10', file: null, clipId: 'clip10', imageUrl: null, nativeWidth: 1920, nativeHeight: 1080, textLine: CLIP_TEXT_LINES.clip10 },
    { id: 'clip11', file: null, clipId: 'clip11', imageUrl: null, nativeWidth: 1920, nativeHeight: 1080, textLine: CLIP_TEXT_LINES.clip11 },
  ]
}

/** Static images for the stills layer */
export function stillImageItems(): MediaItem[] {
  return [
    { id: 'still01', file: null, clipId: null, imageUrl: '/images/01_server_corridor.png', nativeWidth: 1392, nativeHeight: 768 },
    { id: 'still02', file: null, clipId: null, imageUrl: '/images/02_metal_frames.jpg',    nativeWidth: 1024, nativeHeight: 559 },
    { id: 'still03', file: null, clipId: null, imageUrl: '/images/03_datacenter_lobby.jpg', nativeWidth: 1024, nativeHeight: 559 },
    { id: 'still04', file: null, clipId: null, imageUrl: '/images/04_monolith_water.png',   nativeWidth: 2752, nativeHeight: 1536 },
    { id: 'still05', file: null, clipId: null, imageUrl: '/images/05_rocky_servers.png',    nativeWidth: 2752, nativeHeight: 1536 },
  ]
}

/** Video layer — exactly 1 cell, plays one clip at a time */
export function defaultVideoLayer(index: number): LayerConfig {
  return {
    id: crypto.randomUUID(),
    name: `Video ${index + 1}`,
    layerType: 'media',
    mediaItems: clipMediaItems(),
    filledCellMin: 1,
    filledCellMax: 1,
    enabledFormats: ['1x1', '2x1', '1x2', '2x2'],
    allowFullCanvas: true,
    allowOverlap: false,
    holdFrames: 1,
    accentFillMode: 'solidColor',
    accentColor1: [1, 1, 1],
    accentColor2: [0, 0, 0],
    accentOpacity: 0.8,
    accentScale: 1.0,
    accentShiftX: 0,
    accentShiftY: 0,
    blendMode: 'normal',
    textHeadline: '', textSubline: '', textStyle: 'headline',
    textAlign: 'bottom', textColor: [1, 1, 1], textOpacity: 1,
    syncWithVideo: false,
  }
}

/** Stills layer — 1-2 cells showing static images */
export function defaultStillsLayer(index: number): LayerConfig {
  return {
    id: crypto.randomUUID(),
    name: `Stills ${index + 1}`,
    layerType: 'media',
    mediaItems: stillImageItems(),
    filledCellMin: 1,
    filledCellMax: 2,
    enabledFormats: ['1x1', '2x1', '1x2'],
    allowFullCanvas: false,
    allowOverlap: false,
    holdFrames: 1,
    accentFillMode: 'solidColor',
    accentColor1: [1, 1, 1],
    accentColor2: [0, 0, 0],
    accentOpacity: 0.8,
    accentScale: 1.0,
    accentShiftX: 0,
    accentShiftY: 0,
    blendMode: 'normal',
    textHeadline: '', textSubline: '', textStyle: 'headline',
    textAlign: 'bottom', textColor: [1, 1, 1], textOpacity: 1,
    syncWithVideo: false,
  }
}

export function defaultAccentLayer(index: number): LayerConfig {
  return {
    id: crypto.randomUUID(),
    name: `Accent ${index + 1}`,
    layerType: 'colorAccent',
    mediaItems: [],
    filledCellMin: 1,
    filledCellMax: 2,
    enabledFormats: ['1x1', '2x1', '1x2'],
    allowFullCanvas: false,
    allowOverlap: true,
    holdFrames: 1,
    accentFillMode: 'gradient',
    accentColor1: [0.95, 0.9, 0.8],
    accentColor2: [0.6, 0.5, 0.4],
    accentOpacity: 0.75,
    accentScale: 0.9,
    accentShiftX: 0,
    accentShiftY: 0,
    blendMode: 'normal',
    textHeadline: '', textSubline: '', textStyle: 'headline',
    textAlign: 'bottom', textColor: [1, 1, 1], textOpacity: 1,
    syncWithVideo: false,
  }
}

const TEXT_HEADLINES = ['FUTURE IS NOW', 'NO LIMITS', 'BEYOND', 'PURE FORM', 'IN MOTION', 'RAW ENERGY']
const TEXT_SUBLINES  = ['A new era begins', 'Redefine everything', 'Push the boundary', 'Move forward']

export function defaultTextLayer(index: number): LayerConfig {
  return {
    id: crypto.randomUUID(),
    name: `Text ${index + 1}`,
    layerType: 'text',
    mediaItems: [],
    filledCellMin: 1,
    filledCellMax: 1,
    enabledFormats: ['1x1', '2x1', '1x2'],
    allowFullCanvas: true,   // allow text to span full canvas for maximum type size
    allowOverlap: true,      // overlay on top of video/stills
    holdFrames: 1,
    accentFillMode: 'solidColor',
    accentColor1: [1, 1, 1],
    accentColor2: [0, 0, 0],
    accentOpacity: 1,
    accentScale: 1,
    accentShiftX: 0,
    accentShiftY: 0,
    blendMode: 'negate',
    textHeadline: TEXT_HEADLINES[index % TEXT_HEADLINES.length],
    textSubline:  TEXT_SUBLINES[index % TEXT_SUBLINES.length],
    textStyle:    'headline',
    textAlign:    'bottom',
    textColor:    [1, 1, 1],
    textOpacity:  1.0,
    syncWithVideo: true,
  }
}


export function defaultConfig(): ProjectConfig {
  return {
    gridRows: 3,
    gridCols: 3,
    seed: 42,
    paceSeconds: 3.5,
    transitionDuration: 1.8,
    transitionType: 'pixelSort',
    transitionRandomness: 0.3,
    glitchIntensity: 0.5,
    canvasWidth: 1080,
    canvasHeight: 1920,
    showGridLines: false,
    gridLineWidth: 1.5,
    gridLineColor: [1, 1, 1],
    gridLineOpacity: 0.3,
    gridLineNoiseMask: false,
    gridLineNoiseScale: 2.0,
    gridLineNoiseSpeed: 0.3,
    backgroundMode: 'noiseGradient',
    solidColor: [0.05, 0.05, 0.05],
    noiseScale: 0.4,
    noiseSpeed: 0.12,
    noiseComplexity: 2,
    noiseLow: 0.0,
    noiseHigh: 1.0,
    noiseColor1: [0.92, 0.94, 0.96],
    noiseColor2: [0.04, 0.06, 0.18],
    grainEnabled: true,
    grainScale: 1.0,
    grainOpacity: 0.06,
    grainSoftness: 0.5,
    grainAnimated: true,
    layers: [defaultVideoLayer(0), defaultStillsLayer(0), defaultAccentLayer(0), defaultTextLayer(0)],
    exportDuration: 10.0,
    exportFPS: 30,
  }
}
