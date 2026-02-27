import type { Renderer } from '../rendering/renderer'

// ── PNG Exporter ──────────────────────────────────────────────────────────────
//
// Renders a single frame to an offscreen GPUTexture, reads back the pixels via
// GPUBuffer.mapAsync, draws into an OffscreenCanvas, and triggers a download.

export async function exportPNG(renderer: Renderer, time: number): Promise<void> {
  const device = (renderer as any).device as GPUDevice
  const cfg    = renderer.config

  const width  = cfg.canvasWidth
  const height = cfg.canvasHeight

  // Bytes per row must be a multiple of 256 (WebGPU requirement)
  const bytesPerPixel = 4
  const bytesPerRow   = Math.ceil((width * bytesPerPixel) / 256) * 256
  const bufferSize    = bytesPerRow * height

  // 1. Create offscreen render texture
  const renderTex = device.createTexture({
    size:   [width, height, 1],
    format: 'rgba8unorm',
    usage:  GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  })

  // 2. Render frame into it
  renderer.renderFrame(time, renderTex.createView())
  await device.queue.onSubmittedWorkDone()

  // 3. Copy texture → staging buffer
  const readBuffer = device.createBuffer({
    size:  bufferSize,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  })
  const ce = device.createCommandEncoder()
  ce.copyTextureToBuffer(
    { texture: renderTex },
    { buffer: readBuffer, bytesPerRow, rowsPerImage: height },
    [width, height],
  )
  device.queue.submit([ce.finish()])
  await readBuffer.mapAsync(GPUMapMode.READ)

  // 4. Build ImageData — strip row padding
  const raw       = new Uint8Array(readBuffer.getMappedRange())
  const imageData = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    const srcOffset = y * bytesPerRow
    const dstOffset = y * width * 4
    imageData.set(raw.subarray(srcOffset, srcOffset + width * 4), dstOffset)
  }
  readBuffer.unmap()
  readBuffer.destroy()
  renderTex.destroy()

  // 5. Draw to OffscreenCanvas → Blob → download
  const offscreen = new OffscreenCanvas(width, height)
  const ctx2d     = offscreen.getContext('2d')!
  ctx2d.putImageData(new ImageData(imageData, width, height), 0, 0)
  const blob = await offscreen.convertToBlob({ type: 'image/png' })

  triggerDownload(blob, 'autoreel-frame.png')
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a   = document.createElement('a')
  a.href     = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
