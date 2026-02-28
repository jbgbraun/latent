import React from 'react'
import type { Renderer } from '../rendering/renderer'
import { exportPNG } from '../export/png-exporter'
import { exportVideo } from '../export/video-exporter'
import type { ExportProgress, ExportQuality } from '../export/video-exporter'

const PRESETS = [
  { label: '16:9', w: 1280, h: 720  },
  { label: '9:16', w: 720,  h: 1280 },
  { label: '1:1',  w: 1080, h: 1080 },
  { label: '3:4',  w: 900,  h: 1200 },
]

interface Props {
  renderer: Renderer | null
  canvas: HTMLCanvasElement | null
  isPlaying: boolean
  onPlayPause: () => void
  onReset: () => void
  onPreset: (w: number, h: number) => void
  exportProgress: ExportProgress | null
  onExportProgress: (p: ExportProgress | null) => void
}

export function Toolbar({
  renderer, canvas, isPlaying, onPlayPause, onReset, onPreset,
  exportProgress, onExportProgress,
}: Props) {
  const abortRef = React.useRef<AbortController | null>(null)

  const handleExportPNG = async () => {
    if (!renderer) return
    try {
      await exportPNG(renderer, renderer.currentTime)
    } catch (e) {
      console.error('[ExportPNG]', e)
    }
  }

  const handleExportVideo = async (quality: ExportQuality) => {
    if (!renderer || !canvas) return
    abortRef.current = new AbortController()
    try {
      await exportVideo(
        renderer,
        canvas,
        (p) => onExportProgress(p.done ? null : p),
        abortRef.current.signal,
        quality,
      )
    } catch (e) {
      console.error('[ExportVideo]', e)
    } finally {
      onExportProgress(null)
    }
  }

  const handleCancelExport = () => {
    abortRef.current?.abort()
  }

  const exporting = exportProgress !== null

  return (
    <div className="toolbar">
      <button className="btn" onClick={onPlayPause}>
        {isPlaying ? '⏸ Pause' : '▶ Play'}
      </button>
      <button className="btn" onClick={onReset}>
        ↺ Reset
      </button>

      <div style={{ width: 1, height: 20, background: 'var(--border)', margin: '0 4px' }} />

      {PRESETS.map(p => (
        <button key={p.label} className="btn" onClick={() => onPreset(p.w, p.h)}
          style={{ minWidth: 36, padding: '0 7px' }}>
          {p.label}
        </button>
      ))}

      <div className="toolbar-spacer" />

      <button className="btn" onClick={handleExportPNG} disabled={exporting}>
        ↓ PNG
      </button>
      {exporting ? (
        <button className="btn danger" onClick={handleCancelExport}>
          ✕ Cancel
        </button>
      ) : (
        <>
          <button className="btn primary" onClick={() => handleExportVideo('standard')}
            title="H.264 MP4 with audio, 20 Mbps — real-time recording">
            ↓ MP4
          </button>
          <button className="btn" onClick={() => handleExportVideo('hq')}
            title="VP9 WebM with audio, 50 Mbps — import to Premiere / FCPX / convert to ProRes">
            ↓ HQ
          </button>
        </>
      )}
    </div>
  )
}
