interface SvgTransform {
  scale: number
  x: number
  y: number
}

interface SvgViewOptions {
  canvas: HTMLElement
  frame: SVGSVGElement
  layer: SVGGElement
  bounds: () => { width: number; height: number }
  minScale: number
  maxScale: number
  margin?: number
  scaleChanged: (scale: number) => void
}

export function svgView({
  canvas,
  frame,
  layer,
  bounds,
  minScale,
  maxScale,
  margin = 1,
  scaleChanged
}: SvgViewOptions) {
  let scale = 1,
    x = 0,
    y = 0

  function render() {
    layer.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`)
    scaleChanged(scale)
  }

  function setTransformData(data: Partial<SvgTransform>) {
    if (typeof data.scale === 'number' && Number.isFinite(data.scale) && data.scale > 0)
      scale = data.scale
    if (typeof data.x === 'number' && Number.isFinite(data.x)) x = data.x
    if (typeof data.y === 'number' && Number.isFinite(data.y)) y = data.y
    render()
  }

  function fit() {
    const { width, height } = bounds()
    const cw = Math.max(1, canvas.clientWidth)
    const ch = Math.max(1, canvas.clientHeight)
    const next = Math.min(cw / width, ch / height) * margin
    setTransformData({
      scale: next,
      x: (cw - width * next) / 2,
      y: (ch - height * next) / 2
    })
  }

  function zoom(
    factor: number,
    cx = canvas.clientWidth / 2,
    cy = canvas.clientHeight / 2
  ) {
    const next = Math.min(maxScale, Math.max(minScale, scale * factor))
    setTransformData({
      scale: next,
      x: cx - ((cx - x) * next) / scale,
      y: cy - ((cy - y) * next) / scale
    })
  }

  frame.onwheel = event => {
    event.preventDefault()
    const box = frame.getBoundingClientRect()
    zoom(
      event.deltaY < 0 ? 1.12 : 1 / 1.12,
      event.clientX - box.left,
      event.clientY - box.top
    )
  }

  return {
    get scale() {
      return scale
    },
    getTransformData: () => ({ scale, x, y }),
    render,
    setTransformData,
    fit,
    narrow: () => zoom(1 / 1.2),
    enlarge: () => zoom(1.2)
  }
}

// The tree renderer nests the transform in state and lays out nodes relative
// to the root. Neither the viewport nor the root anchor belongs in the file.
type TreeOrigin = [number, number]
type ViewData = SvgTransform | { state: SvgTransform; rootPosition?: TreeOrigin }

interface CanvasEngine {
  renderer?: { getAllRenderRoot: () => { left: number; top: number }[] }
  opt?: { initRootNodePosition?: TreeOrigin | null }
  resize: () => void
  view: {
    fit: () => void
    getTransformData: () => ViewData
    setTransformData: (data: ViewData) => void
  }
}

const position = (data: ViewData) => 'state' in data ? data.state : data

export function observeCanvas(
  canvas: HTMLElement,
  current: () => CanvasEngine | undefined
) {
  let fitted: SvgTransform | undefined

  function fit() {
    const engine = current()
    if (!engine) return
    engine.view.fit()
    fitted = position(engine.view.getTransformData())
  }

  function snapshot(): ViewData | null {
    const engine = current()
    if (!engine) return null
    const data = engine.view.getTransformData()
    const origin = engine.opt?.initRootNodePosition
    return 'state' in data && origin ? { ...data, rootPosition: origin } : data
  }

  function manualView() {
    const data = snapshot()
    if (!data) return null
    const { x, y, scale } = position(data)
    if (fitted && x === fitted.x && y === fitted.y && scale === fitted.scale)
      return null
    return data
  }

  function restore(previous: ViewData | null) {
    const engine = current()
    if (!engine) return
    // A single tree normally re-centers on every resize. Pin its measured
    // origin for this view only. Forests manage their own root coordinates.
    const roots = engine.renderer?.getAllRenderRoot()
    if (engine.opt && roots?.length === 1) {
      const [root] = roots
      engine.opt.initRootNodePosition = [root.left, root.top]
    }
    if (previous) engine.view.setTransformData(previous)
    else fit()
  }

  new ResizeObserver(() => {
    const engine = current()
    if (!engine) return
    // Opening the details pane resizes the canvas during a node edit.
    const adjusted = manualView()
    engine.resize()
    if (!adjusted) fit()
  }).observe(canvas)

  return { fit, snapshot, manualView, restore }
}
