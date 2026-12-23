const paths = {
  folder: 'M3 6V4h7l2 3h9v13H3z M3 10h18',
  save: 'M4 3h12l5 5v13H3V3z M8 3v6h8V3 M7 21v-8h10v8',
  more: 'M4 12h1m6 0h1m6 0h1',
  search: 'M17 17l4 4M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  back: 'M20 12H4m7-7-7 7 7 7',
  focus: 'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M8 12a4 4 0 1 1 8 0 4 4 0 1 1-8 0',
  fold: 'M4 12h16M8 4l4 4 4-4M8 20l4-4 4 4',
  undo: 'M9 5l-6 6 6 6M3 11h11q6 0 6 7',
  redo: 'M15 5l6 6-6 6M21 11H10q-6 0-6 7',
  side: 'M3 4h18v16H3z M14 4v16',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  fit: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  edit: 'M4 16L17 3l4 4L8 20H4z M14 6l4 4 M13 21h8',
  copy: 'M9 9h12v12H9z M5 15H3V3h12v2',
  move: 'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4',
  photo: 'M3 4h18v16H3z M3 17l6-6 5 5 3-3 4 4M15 9h1',
  close: 'M5 5l14 14M19 5L5 19',
  branch: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
  route:
    'M7 8a3 3 0 1 1 0-6 3 3 0 1 1 0 6 M17 22a3 3 0 1 1 0-6 3 3 0 1 1 0 6 M10 5h6a3.5 3.5 0 0 1 0 7H8a3.5 3.5 0 0 0 0 7h6',
  book: 'M12 6q-4-3-10-1v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14'
}
export function icons() {
  document.querySelectorAll('[data-icon]').forEach(e => {
    if (e.querySelector('svg')) return
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
      p = document.createElementNS(svg.namespaceURI, 'path')
    for (const [k, v] of Object.entries({
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': e.dataset.icon === 'more' ? 3 : 1.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      width: 16,
      height: 16
    }))
      svg.setAttribute(k, v)
    p.setAttribute('d', paths[e.dataset.icon])
    svg.append(p)
    e.prepend(svg)
  })
}
