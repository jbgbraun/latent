import { useState, useRef, useCallback } from 'react'
import { defaultConfig } from '../config'
import type { ProjectConfig } from '../config'
import { Renderer } from '../rendering/renderer'
import { PreviewCanvas, type PreviewCanvasHandle } from './PreviewCanvas'
import { ControlsPanel } from './ControlsPanel'
import { Toolbar } from './Toolbar'
import type { ExportProgress } from '../export/video-exporter'

const STORAGE_KEY = 'autoreel-saved-config'

/** Load saved config from localStorage, merged with current defaults so new fields are always present. */
function loadSavedConfig(): ProjectConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ProjectConfig>
      // Merge: defaults provide any new fields added since the save
      return { ...defaultConfig(), ...parsed }
    }
  } catch { /* ignore parse errors */ }
  return defaultConfig()
}

export function App() {
  const [config, setConfig]   = useState<ProjectConfig>(() => loadSavedConfig())
  const [isPlaying, setIsPlaying] = useState(false)
  const [gpuError, setGpuError]   = useState<string | null>(null)
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null)
  const [savedFlash, setSavedFlash] = useState(false)

  const rendererRef = useRef<Renderer | null>(null)
  const canvasRef   = useRef<PreviewCanvasHandle>(null)

  const onRendererReady = useCallback((r: Renderer) => {
    rendererRef.current = r
    r.onTimeUpdate = () => setIsPlaying((r as any).isPlaying)
    setIsPlaying(true)
  }, [])

  const handlePlayPause = () => {
    const r = rendererRef.current
    if (!r) return
    if ((r as any).isPlaying) { r.pause(); setIsPlaying(false) }
    else                       { r.play();  setIsPlaying(true)  }
  }

  const handleReset = () => {
    const r = rendererRef.current
    if (!r) return
    r.reset()
    if (!(r as any).isPlaying) { r.play(); setIsPlaying(true) }
  }

  const handlePreset = (w: number, h: number) => {
    setConfig(c => ({ ...c, canvasWidth: w, canvasHeight: h }))
  }

  const handleSaveDefaults = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config))
      setSavedFlash(true)
      setTimeout(() => setSavedFlash(false), 1800)
    } catch { /* storage full or unavailable */ }
  }, [config])

  const handleResetDefaults = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY)
    setConfig(defaultConfig())
  }, [])

  const getCanvas = (): HTMLCanvasElement | null => {
    const handle = canvasRef.current
    if (!handle) return null
    // The canvas element is the first child of the PreviewCanvas wrapper
    return (handle as any)?.canvasRef?.current ??
      document.querySelector('.preview-canvas') as HTMLCanvasElement | null
  }

  if (gpuError) {
    return (
      <div className="app">
        <div className="webgpu-error">
          WebGPU is not available.<br />
          {gpuError}<br /><br />
          Please use Chrome 113+ or Edge 113+ with WebGPU enabled.
        </div>
      </div>
    )
  }

  return (
    <div className="app">
      <ControlsPanel config={config} onChange={setConfig}
        onSaveDefaults={handleSaveDefaults}
        onResetDefaults={handleResetDefaults}
        savedFlash={savedFlash}
      />

      <div className="canvas-area">
        <Toolbar
          renderer={rendererRef.current}
          canvas={getCanvas()}
          isPlaying={isPlaying}
          onPlayPause={handlePlayPause}
          onReset={handleReset}
          onPreset={handlePreset}
          exportProgress={exportProgress}
          onExportProgress={setExportProgress}
        />

        <div className="canvas-container">
          <PreviewCanvas
            ref={canvasRef}
            config={config}
            onRendererReady={onRendererReady}
            onError={setGpuError}
          />

          {exportProgress && (
            <div className="export-overlay">
              <div className="export-overlay-title">Exporting video…</div>
              <div className="progress-bar-track">
                <div
                  className="progress-bar-fill"
                  style={{ width: `${(exportProgress.frame / exportProgress.total) * 100}%` }}
                />
              </div>
              <div className="progress-label">
                {exportProgress.frame} / {exportProgress.total} frames
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
