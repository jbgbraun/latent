import { useEffect, useRef, forwardRef, useImperativeHandle } from 'react'
import type { ProjectConfig } from '../config'
import { Renderer } from '../rendering/renderer'

export interface PreviewCanvasHandle {
  renderer: Renderer | null
}

interface Props {
  config: ProjectConfig
  onRendererReady: (r: Renderer) => void
  onError: (msg: string) => void
}

export const PreviewCanvas = forwardRef<PreviewCanvasHandle, Props>(
  ({ config, onRendererReady, onError }, ref) => {
    const canvasRef   = useRef<HTMLCanvasElement>(null)
    const rendererRef = useRef<Renderer | null>(null)

    useImperativeHandle(ref, () => ({ renderer: rendererRef.current }))

    useEffect(() => {
      const canvas = canvasRef.current
      if (!canvas) return

      let renderer: Renderer
      let cancelled = false

      ;(async () => {
        try {
          renderer = new Renderer(canvas, config)
          await renderer.init()
          if (cancelled) return
          rendererRef.current = renderer
          renderer.play()
          onRendererReady(renderer)
        } catch (e: any) {
          if (!cancelled) onError(e.message ?? String(e))
        }
      })()

      return () => {
        cancelled = true
        rendererRef.current?.destroy()
        rendererRef.current = null
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])   // init once

    // When config changes after init, forward to renderer
    useEffect(() => {
      rendererRef.current?.updateConfig(config)
    }, [config])

    return (
      <canvas
        ref={canvasRef}
        className="preview-canvas"
        width={config.canvasWidth}
        height={config.canvasHeight}
      />
    )
  }
)

PreviewCanvas.displayName = 'PreviewCanvas'
