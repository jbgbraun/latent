import React, { useState, useCallback } from 'react'
import type { ProjectConfig, LayerConfig, MediaItem, TextStyle, TextAlign } from '../config'
import {
  defaultVideoLayer, defaultAccentLayer, defaultTextLayer,
  CELL_FORMATS,
} from '../config'

// ── Helpers ────────────────────────────────────────────────────────────────

function RangeField({
  label, value, min, max, step = 0.01, onChange, format,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  format?: (v: number) => string
}) {
  const display = format ? format(value) : value.toFixed(step < 0.1 ? 2 : 1)
  return (
    <div className="field">
      <label>{label}</label>
      <div className="range-row">
        <input type="range" min={min} max={max} step={step} value={value}
          onChange={e => onChange(parseFloat(e.target.value))} />
        <span className="range-value">{display}</span>
      </div>
    </div>
  )
}

function NumberField({ label, value, min, max, step = 1, onChange }: {
  label: string; value: number; min?: number; max?: number; step?: number
  onChange: (v: number) => void
}) {
  return (
    <div className="field">
      <label>{label}</label>
      <input type="number" value={value} min={min} max={max} step={step}
        onChange={e => onChange(parseFloat(e.target.value) || 0)} />
    </div>
  )
}

function SelectField<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="field">
      <label>{label}</label>
      <select value={value} onChange={e => onChange(e.target.value as T)}>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  )
}

function CheckRow({ label, checked, onChange }: {
  label: string; checked: boolean; onChange: (v: boolean) => void
}) {
  return (
    <div className="check-row">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} id={label} />
      <label htmlFor={label}>{label}</label>
    </div>
  )
}

function ColorField({ label, value, onChange }: {
  label: string; value: [number, number, number]
  onChange: (v: [number, number, number]) => void
}) {
  const toHex = (v: [number, number, number]) =>
    '#' + v.map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('')
  const fromHex = (h: string): [number, number, number] => [
    parseInt(h.slice(1, 3), 16) / 255,
    parseInt(h.slice(3, 5), 16) / 255,
    parseInt(h.slice(5, 7), 16) / 255,
  ]
  return (
    <div className="field">
      <label>{label}</label>
      <div className="color-row">
        <div className="color-swatch" style={{ background: toHex(value) }}>
          <input type="color" value={toHex(value)} onChange={e => onChange(fromHex(e.target.value))} />
        </div>
        <input type="text" value={toHex(value)}
          onChange={e => { if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) onChange(fromHex(e.target.value)) }} />
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <div className="section">
      <div className="section-header" onClick={() => setOpen(o => !o)}>
        <span className="section-title">{title}</span>
        <span className={`section-chevron ${open ? 'open' : ''}`}>▶</span>
      </div>
      {open && <div className="section-body">{children}</div>}
    </div>
  )
}

// ── Media drop zone ────────────────────────────────────────────────────────

function MediaDropZone({ items }: {
  items: MediaItem[]
}) {
  const clipCount = items.filter(i => i.clipId).length
  const imageCount = items.filter(i => i.file).length

  return (
    <div>
      {clipCount > 0 && (
        <div className="media-count">{clipCount} video clip{clipCount !== 1 ? 's' : ''}</div>
      )}
      {imageCount > 0 && (
        <div className="media-count">{imageCount} image{imageCount !== 1 ? 's' : ''}</div>
      )}
      {items.length === 0 && (
        <div className="media-count" style={{ opacity: 0.5 }}>No media</div>
      )}
    </div>
  )
}

// ── Layer card ─────────────────────────────────────────────────────────────

function LayerCard({ layer, config, onUpdate, onRemove, onMoveUp, onMoveDown }: {
  layer: LayerConfig
  config: ProjectConfig
  onUpdate: (l: LayerConfig) => void
  onRemove: () => void
  onMoveUp?: () => void
  onMoveDown?: () => void
}) {
  const [open, setOpen] = useState(true)
  const upd = useCallback(<K extends keyof LayerConfig>(key: K, val: LayerConfig[K]) => {
    onUpdate({ ...layer, [key]: val })
  }, [layer, onUpdate])

  const isAccent = layer.layerType === 'colorAccent'
  const isText   = layer.layerType === 'text'

  return (
    <div className={`layer-card${isAccent ? ' accent' : isText ? ' text' : ''}`}>
      <div className="layer-header" onClick={() => setOpen(o => !o)}>
        <span className="layer-name">{layer.name}</span>
        <div className="layer-header-controls">
          <button className="icon-btn" title="Move up"
            disabled={!onMoveUp}
            onClick={e => { e.stopPropagation(); onMoveUp?.() }}>▲</button>
          <button className="icon-btn" title="Move down"
            disabled={!onMoveDown}
            onClick={e => { e.stopPropagation(); onMoveDown?.() }}>▼</button>
          <span className="layer-type-badge">{isAccent ? 'Accent' : isText ? 'Text' : 'Media'}</span>
        </div>
      </div>
      {open && (
        <div className="layer-body">
          {!isAccent && !isText && (
            <MediaDropZone items={layer.mediaItems} />
          )}

          <div className="field-row">
            <NumberField label="Min cells" value={layer.filledCellMin} min={1} max={config.gridRows * config.gridCols}
              onChange={v => upd('filledCellMin', v)} />
            <NumberField label="Max cells" value={layer.filledCellMax} min={1} max={config.gridRows * config.gridCols}
              onChange={v => upd('filledCellMax', v)} />
          </div>

          <div className="field">
            <label>Enabled formats</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {CELL_FORMATS.map(fmt => (
                <label key={fmt.id} style={{ display: 'flex', alignItems: 'center', gap: 3, color: 'var(--text)', textTransform: 'none', letterSpacing: 0, fontSize: 11 }}>
                  <input type="checkbox"
                    checked={layer.enabledFormats.includes(fmt.id)}
                    onChange={e => {
                      const next = e.target.checked
                        ? [...layer.enabledFormats, fmt.id]
                        : layer.enabledFormats.filter(id => id !== fmt.id)
                      upd('enabledFormats', next)
                    }}
                  />
                  {fmt.label}
                </label>
              ))}
            </div>
          </div>

          <NumberField label="Hold frames" value={layer.holdFrames} min={1}
            onChange={v => upd('holdFrames', v)} />

          <div className="field-row">
            <CheckRow label="Full canvas" checked={layer.allowFullCanvas} onChange={v => upd('allowFullCanvas', v)} />
            <CheckRow label="Overlap" checked={layer.allowOverlap} onChange={v => upd('allowOverlap', v)} />
          </div>

          {isAccent && (
            <>
              <SelectField label="Fill mode" value={layer.accentFillMode}
                options={[{ value: 'solidColor', label: 'Solid' }, { value: 'gradient', label: 'Gradient' }]}
                onChange={v => upd('accentFillMode', v)} />
              <ColorField label="Color 1" value={layer.accentColor1} onChange={v => upd('accentColor1', v)} />
              {layer.accentFillMode === 'gradient' && (
                <ColorField label="Color 2" value={layer.accentColor2} onChange={v => upd('accentColor2', v)} />
              )}
              <RangeField label="Opacity" value={layer.accentOpacity} min={0} max={1} onChange={v => upd('accentOpacity', v)} />
              <RangeField label="Scale" value={layer.accentScale} min={0.5} max={2} step={0.01} onChange={v => upd('accentScale', v)} />
              <div className="field-row">
                <RangeField label="Shift X" value={layer.accentShiftX} min={-0.5} max={0.5} step={0.01} onChange={v => upd('accentShiftX', v)} />
                <RangeField label="Shift Y" value={layer.accentShiftY} min={-0.5} max={0.5} step={0.01} onChange={v => upd('accentShiftY', v)} />
              </div>
            </>
          )}

          {isText && (
            <>
              <SelectField label="Style" value={layer.textStyle}
                options={[
                  { value: 'headline',        label: 'Headline' },
                  { value: 'headlineSubline', label: 'Headline + Subline' },
                  { value: 'copyBlock',       label: 'Copy block' },
                ]}
                onChange={v => upd('textStyle', v as TextStyle)} />
              <div className="field">
                <label>{layer.textStyle === 'copyBlock' ? 'Body text' : 'Headline'}</label>
                <input type="text" value={layer.textHeadline}
                  onChange={e => upd('textHeadline', e.target.value)} />
              </div>
              {layer.textStyle === 'headlineSubline' && (
                <div className="field">
                  <label>Subline</label>
                  <input type="text" value={layer.textSubline}
                    onChange={e => upd('textSubline', e.target.value)} />
                </div>
              )}
              {layer.textStyle !== 'copyBlock' && (
                <SelectField label="Align" value={layer.textAlign}
                  options={[
                    { value: 'top',    label: 'Top' },
                    { value: 'center', label: 'Center' },
                    { value: 'bottom', label: 'Bottom' },
                  ]}
                  onChange={v => upd('textAlign', v as TextAlign)} />
              )}
              <ColorField label="Color" value={layer.textColor} onChange={v => upd('textColor', v)} />
              <RangeField label="Opacity" value={layer.textOpacity} min={0} max={1}
                onChange={v => upd('textOpacity', v)} />
            </>
          )}

          {!isText && (
          <SelectField label="Blend mode" value={layer.blendMode}
            options={[
              { value: 'normal',     label: 'Normal' },
              { value: 'multiply',   label: 'Multiply' },
              { value: 'screen',     label: 'Screen' },
              { value: 'add',        label: 'Add' },
              { value: 'difference', label: 'Difference' },
              { value: 'negate',     label: 'Negate' },
            ]}
            onChange={v => upd('blendMode', v)} />
          )}

          <button className="btn danger" style={{ alignSelf: 'flex-start' }} onClick={onRemove}>
            Remove layer
          </button>
        </div>
      )}
    </div>
  )
}

// ── ControlsPanel ──────────────────────────────────────────────────────────

interface Props {
  config: ProjectConfig
  onChange: (c: ProjectConfig) => void
  onSaveDefaults?: () => void
  onResetDefaults?: () => void
  savedFlash?: boolean
}

export function ControlsPanel({ config, onChange, onSaveDefaults, onResetDefaults, savedFlash }: Props) {
  const upd = useCallback(<K extends keyof ProjectConfig>(key: K, val: ProjectConfig[K]) => {
    onChange({ ...config, [key]: val })
  }, [config, onChange])

  const updateLayer = (index: number, layer: LayerConfig) => {
    const next = [...config.layers]
    next[index] = layer
    upd('layers', next)
  }
  const removeLayer = (index: number) => {
    upd('layers', config.layers.filter((_, i) => i !== index))
  }
  const addMediaLayer = () => {
    upd('layers', [...config.layers, defaultVideoLayer(config.layers.length)])
  }
  const addAccentLayer = () => {
    upd('layers', [...config.layers, defaultAccentLayer(config.layers.length)])
  }
  const addTextLayer = () => {
    upd('layers', [...config.layers, defaultTextLayer(config.layers.length)])
  }
  const moveLayer = (from: number, to: number) => {
    const next = [...config.layers]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    upd('layers', next)
  }

  return (
    <div className="controls-panel">
      <div className="controls-scroll">

        {/* ── Layers ── */}
        <Section title="Layers">
          {config.layers.map((layer, i) => (
            <LayerCard key={layer.id} layer={layer} config={config}
              onUpdate={l => updateLayer(i, l)}
              onRemove={() => removeLayer(i)}
              onMoveUp={i > 0 ? () => moveLayer(i, i - 1) : undefined}
              onMoveDown={i < config.layers.length - 1 ? () => moveLayer(i, i + 1) : undefined}
            />
          ))}
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn" style={{ flex: 1 }} onClick={addMediaLayer}>+ Media</button>
            <button className="btn" style={{ flex: 1 }} onClick={addAccentLayer}>+ Accent</button>
            <button className="btn" style={{ flex: 1 }} onClick={addTextLayer}>+ Text</button>
          </div>
        </Section>

        {/* ── Canvas ── */}
        <Section title="Canvas">
          <div className="field-row">
            <NumberField label="Rows" value={config.gridRows} min={1} max={6} onChange={v => upd('gridRows', v)} />
            <NumberField label="Cols" value={config.gridCols} min={1} max={6} onChange={v => upd('gridCols', v)} />
          </div>
          <div className="field-row">
            <NumberField label="Width" value={config.canvasWidth}  min={100} max={4000} onChange={v => upd('canvasWidth', v)} />
            <NumberField label="Height" value={config.canvasHeight} min={100} max={4000} onChange={v => upd('canvasHeight', v)} />
          </div>
        </Section>

        {/* ── Timing ── */}
        <Section title="Timing">
          <RangeField label="Pace (s)" value={config.paceSeconds} min={0.5} max={10} step={0.1}
            onChange={v => upd('paceSeconds', v)} />
          <SelectField label="Transition" value={config.transitionType}
            options={[
              { value: 'hardCut',       label: 'Hard cut' },
              { value: 'opacityBlend',  label: 'Opacity blend' },
              { value: 'horizontalPush', label: 'Horizontal push' },
              { value: 'pixelSort',     label: 'Pixel sort glitch' },
            ]}
            onChange={v => upd('transitionType', v)} />
          <RangeField label="Duration (s)" value={config.transitionDuration} min={0} max={2} step={0.05}
            onChange={v => upd('transitionDuration', v)} />
          <RangeField label="Randomness" value={config.transitionRandomness} min={0} max={1}
            onChange={v => upd('transitionRandomness', v)} />
          <RangeField label="Glitch intensity" value={config.glitchIntensity ?? 0.5} min={0} max={1} step={0.01}
            onChange={v => upd('glitchIntensity', v)} />
        </Section>

        {/* ── Background ── */}
        <Section title="Background">
          <SelectField label="Mode" value={config.backgroundMode}
            options={[
              { value: 'solidColor',    label: 'Solid color' },
              { value: 'noiseGradient', label: 'Noise gradient' },
            ]}
            onChange={v => upd('backgroundMode', v)} />
          {config.backgroundMode === 'solidColor' && (
            <ColorField label="Color" value={config.solidColor} onChange={v => upd('solidColor', v)} />
          )}
          {config.backgroundMode === 'noiseGradient' && (
            <>
              <ColorField label="Color 1" value={config.noiseColor1} onChange={v => upd('noiseColor1', v)} />
              <ColorField label="Color 2" value={config.noiseColor2} onChange={v => upd('noiseColor2', v)} />
              <RangeField label="Scale" value={config.noiseScale} min={0.1} max={10} step={0.1}
                onChange={v => upd('noiseScale', v)} />
              <RangeField label="Speed" value={config.noiseSpeed} min={0} max={1} step={0.01}
                onChange={v => upd('noiseSpeed', v)} />
              <NumberField label="Octaves" value={config.noiseComplexity} min={1} max={8}
                onChange={v => upd('noiseComplexity', v)} />
              <div className="field-row">
                <RangeField label="Low" value={config.noiseLow} min={0} max={1}
                  onChange={v => upd('noiseLow', v)} />
                <RangeField label="High" value={config.noiseHigh} min={0} max={1}
                  onChange={v => upd('noiseHigh', v)} />
              </div>
            </>
          )}
          <CheckRow label="Grain" checked={config.grainEnabled} onChange={v => upd('grainEnabled', v)} />
          {config.grainEnabled && (
            <>
              <RangeField label="Grain opacity" value={config.grainOpacity} min={0} max={0.5} step={0.005}
                onChange={v => upd('grainOpacity', v)} />
              <RangeField label="Grain scale" value={config.grainScale} min={0.5} max={4} step={0.1}
                onChange={v => upd('grainScale', v)} />
              <RangeField label="Grain softness" value={config.grainSoftness} min={0} max={1}
                onChange={v => upd('grainSoftness', v)} />
              <CheckRow label="Animated grain" checked={config.grainAnimated} onChange={v => upd('grainAnimated', v)} />
            </>
          )}
        </Section>

        {/* ── Grid lines ── */}
        <Section title="Grid Lines">
          <CheckRow label="Show grid lines" checked={config.showGridLines} onChange={v => upd('showGridLines', v)} />
          {config.showGridLines && (
            <>
              <ColorField label="Color" value={config.gridLineColor} onChange={v => upd('gridLineColor', v)} />
              <RangeField label="Width (px)" value={config.gridLineWidth} min={0.5} max={8} step={0.5}
                onChange={v => upd('gridLineWidth', v)} />
              <RangeField label="Opacity" value={config.gridLineOpacity} min={0} max={1}
                onChange={v => upd('gridLineOpacity', v)} />
              <CheckRow label="Noise mask" checked={config.gridLineNoiseMask} onChange={v => upd('gridLineNoiseMask', v)} />
              {config.gridLineNoiseMask && (
                <>
                  <RangeField label="Mask scale" value={config.gridLineNoiseScale} min={0.1} max={10} step={0.1}
                    onChange={v => upd('gridLineNoiseScale', v)} />
                  <RangeField label="Mask speed" value={config.gridLineNoiseSpeed} min={0} max={2} step={0.05}
                    onChange={v => upd('gridLineNoiseSpeed', v)} />
                </>
              )}
            </>
          )}
        </Section>

        {/* ── Seed ── */}
        <Section title="Seed">
          <div className="field-row">
            <NumberField label="Seed" value={config.seed} min={0} onChange={v => upd('seed', v)} />
            <button className="icon-btn" style={{ marginTop: 18 }}
              title="Random seed"
              onClick={() => upd('seed', Math.floor(Math.random() * 0x7fffffff))}>
              ⚄
            </button>
          </div>
        </Section>

        {/* ── Export ── */}
        <Section title="Export">
          <NumberField label="Duration (s)" value={config.exportDuration} min={1} max={300}
            onChange={v => upd('exportDuration', v)} />
          <NumberField label="FPS" value={config.exportFPS} min={1} max={60}
            onChange={v => upd('exportFPS', v)} />
        </Section>

        {/* ── Presets ── */}
        <div style={{ padding: '8px 0 12px', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <button
            className="btn"
            style={{ background: savedFlash ? 'var(--accent)' : undefined, transition: 'background 0.3s' }}
            onClick={onSaveDefaults}
          >
            {savedFlash ? '✓ Saved!' : 'Save as defaults'}
          </button>
          <button className="btn" style={{ opacity: 0.6 }} onClick={onResetDefaults}>
            Reset to factory defaults
          </button>
        </div>

      </div>
    </div>
  )
}
