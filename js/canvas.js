/**
 * Interactive SVG CAD Canvas for Roof & Solar Panel Editing
 */

import {
  dist,
  polygonBBox,
  ensureCCW,
  polygonSignedArea,
  isSimplePolygon,
  computeSetbackPolygon,
  isPanelInsideRoof,
  panelsOverlap,
  rotatePoint,
} from './geometry.js';
import {
  FT_TO_M,
  isImperial,
  formatLength,
  metersToRoofInput,
  roofInputToMeters,
} from './units.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export class CanvasController {
  constructor(store, hooks = {}) {
    this.store = store;
    this.hooks = hooks; // { onToast, onValidationUpdate }

    this.stage = document.getElementById('canvas-stage');
    this.svg = document.getElementById('editor-svg');
    this.hudCoords = document.getElementById('hud-coords');
    this.zoomReadout = document.getElementById('zoom-readout');

    this.layers = {
      grid: document.getElementById('layer-grid'),
      roof: document.getElementById('layer-roof'),
      setback: document.getElementById('layer-setback'),
      panels: document.getElementById('layer-panels'),
      snapGuides: document.getElementById('layer-snap-guides'),
      labels: document.getElementById('layer-labels'),
      controls: document.getElementById('layer-controls'),
    };

    // Inline segment length popover
    this.lengthPopover = document.getElementById('length-popover');
    this.lengthPopoverLabel = document.getElementById('length-popover-label');
    this.lengthInput = document.getElementById('length-input');
    this.lengthApplyBtn = document.getElementById('length-apply');
    this.editingSegmentIndex = null;

    // Viewport in world meters
    this.view = { cx: 0, cy: 0, ppm: 55 }; // pixels per meter
    this.hoveredEdgeIndex = -1;
    this.snapGuides = [];

    // Active pointer interaction
    this.drag = null; // { type: 'pan' | 'node' | 'panel', ... }

    // Cached panel validation map: id -> { valid, outOfBounds, overlapping }
    this.panelStatus = new Map();

    this.bindEvents();
    this.fitToRoof();
  }

  // =========================================================================
  // Coordinate Transforms & Viewport
  // =========================================================================

  getStageSize() {
    const rect = this.stage.getBoundingClientRect();
    return { w: Math.max(100, rect.width), h: Math.max(100, rect.height) };
  }

  updateViewBox() {
    const { w, h } = this.getStageSize();
    const worldW = w / this.view.ppm;
    const worldH = h / this.view.ppm;
    const minX = this.view.cx - worldW * 0.5;
    const minY = this.view.cy - worldH * 0.5;
    this.svg.setAttribute('viewBox', `${minX} ${minY} ${worldW} ${worldH}`);
    if (this.zoomReadout) {
      this.zoomReadout.textContent = `${Math.round((this.view.ppm / 55) * 100)}%`;
    }
  }

  screenToWorld(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    const { w, h } = this.getStageSize();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const worldW = w / this.view.ppm;
    const worldH = h / this.view.ppm;
    return {
      x: this.view.cx - worldW * 0.5 + (sx / w) * worldW,
      y: this.view.cy - worldH * 0.5 + (sy / h) * worldH,
    };
  }

  worldToScreen(wx, wy) {
    const { w, h } = this.getStageSize();
    const worldW = w / this.view.ppm;
    const worldH = h / this.view.ppm;
    return {
      x: ((wx - (this.view.cx - worldW * 0.5)) / worldW) * w,
      y: ((wy - (this.view.cy - worldH * 0.5)) / worldH) * h,
    };
  }

  pxToWorld(px) {
    return px / this.view.ppm;
  }

  zoomBy(factor, anchorClientX = null, anchorClientY = null) {
    const oldPpm = this.view.ppm;
    const newPpm = Math.max(12, Math.min(350, oldPpm * factor));
    if (Math.abs(newPpm - oldPpm) < 1e-4) return;

    if (anchorClientX !== null && anchorClientY !== null) {
      const before = this.screenToWorld(anchorClientX, anchorClientY);
      this.view.ppm = newPpm;
      const after = this.screenToWorld(anchorClientX, anchorClientY);
      this.view.cx += before.x - after.x;
      this.view.cy += before.y - after.y;
    } else {
      this.view.ppm = newPpm;
    }
    this.render();
  }

  fitToRoof() {
    const { roof } = this.store.state;
    if (!roof || roof.length < 3) return;
    const bbox = polygonBBox(roof);
    const { w, h } = this.getStageSize();
    const pad = 1.45;
    const ppmX = w / Math.max(2, bbox.width * pad);
    const ppmY = h / Math.max(2, bbox.height * pad);
    this.view.ppm = Math.max(15, Math.min(200, Math.min(ppmX, ppmY)));
    this.view.cx = (bbox.minX + bbox.maxX) * 0.5;
    this.view.cy = (bbox.minY + bbox.maxY) * 0.5;
    this.render();
  }

  // =========================================================================
  // Validation
  // =========================================================================

  evaluatePanels() {
    const { roof, setback, panels, panelConfig } = this.store.state;
    const gap = panelConfig.gap || 0;
    const status = new Map();

    for (const p of panels) {
      const inside = isPanelInsideRoof(p, roof, setback);
      status.set(p.id, { valid: inside, outOfBounds: !inside, overlapping: false });
    }

    for (let i = 0; i < panels.length; i++) {
      for (let j = i + 1; j < panels.length; j++) {
        if (panelsOverlap(panels[i], panels[j], gap)) {
          const s1 = status.get(panels[i].id);
          const s2 = status.get(panels[j].id);
          s1.overlapping = true;
          s1.valid = false;
          s2.overlapping = true;
          s2.valid = false;
        }
      }
    }

    this.panelStatus = status;
    if (this.hooks.onValidationUpdate) {
      this.hooks.onValidationUpdate(status);
    }
    return status;
  }

  // =========================================================================
  // Rendering
  // =========================================================================

  render() {
    this.updateViewBox();
    this.evaluatePanels();
    this.renderGrid();
    this.renderRoof();
    this.renderSetback();
    this.renderPanels();
    this.renderSnapGuides();
    this.renderLabelsAndSplitControls();
    this.renderVertexNodes();
  }

  renderGrid() {
    const g = this.layers.grid;
    g.innerHTML = '';

    const { w, h } = this.getStageSize();
    const worldW = w / this.view.ppm;
    const worldH = h / this.view.ppm;
    const minX = this.view.cx - worldW * 0.5;
    const maxX = this.view.cx + worldW * 0.5;
    const minY = this.view.cy - worldH * 0.5;
    const maxY = this.view.cy + worldH * 0.5;

    // Choose adaptive grid spacing (in meters, aligned to m or ft)
    const imp = isImperial(this.store.state.editor.units);
    let minorStep, majorStep;
    if (imp) {
      if (this.view.ppm < 26) {
        minorStep = 5 * FT_TO_M;
        majorStep = 10 * FT_TO_M;
      } else if (this.view.ppm > 110) {
        minorStep = 0.5 * FT_TO_M;
        majorStep = 1 * FT_TO_M;
      } else {
        minorStep = 1 * FT_TO_M;
        majorStep = 5 * FT_TO_M;
      }
    } else {
      minorStep = 0.5;
      majorStep = 1.0;
      if (this.view.ppm < 26) {
        minorStep = 1.0;
        majorStep = 5.0;
      } else if (this.view.ppm > 110) {
        minorStep = 0.25;
        majorStep = 1.0;
      }
    }

    const strokeW = this.pxToWorld(1);
    const frag = document.createDocumentFragment();
    const majorRatio = Math.round(majorStep / minorStep);

    const startIdxX = Math.floor(minX / minorStep);
    const endIdxX = Math.ceil(maxX / minorStep);
    for (let idx = startIdxX; idx <= endIdxX; idx++) {
      const rx = idx * minorStep;
      const isAxis = idx === 0;
      const isMajor = idx % majorRatio === 0;
      const cls = isAxis ? 'grid-axis' : isMajor ? 'grid-line-major' : 'grid-line-minor';
      frag.appendChild(
        svgEl('line', {
          x1: rx, y1: minY, x2: rx, y2: maxY,
          class: cls,
          'stroke-width': isAxis ? strokeW * 1.4 : strokeW,
        })
      );
    }

    const startIdxY = Math.floor(minY / minorStep);
    const endIdxY = Math.ceil(maxY / minorStep);
    for (let idx = startIdxY; idx <= endIdxY; idx++) {
      const ry = idx * minorStep;
      const isAxis = idx === 0;
      const isMajor = idx % majorRatio === 0;
      const cls = isAxis ? 'grid-axis' : isMajor ? 'grid-line-major' : 'grid-line-minor';
      frag.appendChild(
        svgEl('line', {
          x1: minX, y1: ry, x2: maxX, y2: ry,
          class: cls,
          'stroke-width': isAxis ? strokeW * 1.4 : strokeW,
        })
      );
    }

    g.appendChild(frag);
  }

  renderRoof() {
    const g = this.layers.roof;
    g.innerHTML = '';
    const { roof } = this.store.state;
    if (!roof || roof.length < 3) return;

    const ptsStr = roof.map((p) => `${p.x},${p.y}`).join(' ');
    g.appendChild(svgEl('polygon', { points: ptsStr, class: 'roof-fill' }));
    g.appendChild(svgEl('polygon', { points: ptsStr, class: 'roof-ambient-overlay' }));

    const fasciaStroke = this.pxToWorld(5.5);
    const edgeStroke = this.pxToWorld(2.0);
    const hitStroke = this.pxToWorld(22);

    g.appendChild(
      svgEl('polygon', {
        points: ptsStr,
        class: 'roof-fascia',
        'stroke-width': fasciaStroke,
      })
    );

    const n = roof.length;
    for (let i = 0; i < n; i++) {
      const a = roof[i];
      const b = roof[(i + 1) % n];

      g.appendChild(
        svgEl('line', {
          x1: a.x, y1: a.y, x2: b.x, y2: b.y,
          class: 'roof-edge',
          'stroke-width': edgeStroke,
        })
      );

      // Wide invisible hit area for hovering segment middle to show "+" split button
      const hit = svgEl('line', {
        x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        class: 'roof-edge-hit',
        'stroke-width': hitStroke,
        'data-edge-index': i,
      });
      hit.addEventListener('pointerenter', () => {
        if (this.drag) return;
        this.hoveredEdgeIndex = i;
        this.updateSplitButtonVisibility();
      });
      hit.addEventListener('pointerleave', (e) => {
        if (e.relatedTarget && e.relatedTarget.closest?.('.split-btn-group')) return;
        if (this.hoveredEdgeIndex === i) {
          this.hoveredEdgeIndex = -1;
          this.updateSplitButtonVisibility();
        }
      });
      g.appendChild(hit);
    }
  }

  renderSetback() {
    const g = this.layers.setback;
    g.innerHTML = '';
    const { roof, setback } = this.store.state;
    if (setback <= 1e-4) return;
    const inset = computeSetbackPolygon(roof, setback);
    if (!inset) return;

    const ptsStr = inset.map((p) => `${p.x},${p.y}`).join(' ');
    const dash = `${this.pxToWorld(6)} ${this.pxToWorld(4)}`;
    g.appendChild(
      svgEl('polygon', {
        points: ptsStr,
        class: 'setback-line',
        'stroke-width': this.pxToWorld(1.3),
        'stroke-dasharray': dash,
      })
    );
  }

  renderPanels() {
    const g = this.layers.panels;
    g.innerHTML = '';
    const { panels, selection } = this.store.state;
    const frameStrokeW = this.pxToWorld(1.0);
    const cellStrokeW = this.pxToWorld(0.65);
    const busbarStrokeW = this.pxToWorld(0.45);
    const midbarStrokeW = this.pxToWorld(1.3);

    for (const panel of panels) {
      const st = this.panelStatus.get(panel.id) || { valid: true };
      const isSelected = selection?.type === 'panel' && selection.id === panel.id;

      const group = svgEl('g', {
        class: `solar-panel-group${isSelected ? ' selected' : ''}${!st.valid ? ' invalid' : ''}`,
        transform: `translate(${panel.cx} ${panel.cy})`,
        'data-panel-id': panel.id,
      });

      const w = panel.width;
      const h = panel.height;
      const hw = w * 0.5;
      const hh = h * 0.5;
      const frame = Math.min(0.036, Math.min(w, h) * 0.034);
      const iw = Math.max(0.05, w - frame * 2);
      const ih = Math.max(0.05, h - frame * 2);
      const ihw = iw * 0.5;
      const ihh = ih * 0.5;

      // 1. Anodized aluminum outer frame
      group.appendChild(
        svgEl('rect', {
          x: -hw,
          y: -hh,
          width: w,
          height: h,
          rx: Math.min(0.025, Math.min(w, h) * 0.025),
          class: 'solar-panel-frame',
          'stroke-width': isSelected ? frameStrokeW * 1.8 : frameStrokeW,
        })
      );

      // 2. Monocrystalline dark silicon cell field
      group.appendChild(
        svgEl('rect', {
          x: -ihw,
          y: -ihh,
          width: iw,
          height: ih,
          rx: Math.min(0.012, frame * 0.4),
          class: 'solar-panel-body',
          'stroke-width': frameStrokeW * 0.6,
        })
      );

      // 3. Realistic 6x10 half-cut monocrystalline cell grid
      const isPortrait = h >= w;
      const cols = isPortrait ? 6 : 10;
      const rows = isPortrait ? 10 : 6;
      const cellW = iw / cols;
      const cellH = ih / rows;

      let cellPath = '';
      let busbarPath = '';
      let diamondPath = '';
      const dSize = Math.min(cellW, cellH) * 0.13;

      for (let c = 1; c < cols; c++) {
        const x = -ihw + cellW * c;
        cellPath += `M ${x} ${-ihh} L ${x} ${ihh} `;
      }
      for (let r = 1; r < rows; r++) {
        const y = -ihh + cellH * r;
        cellPath += `M ${-ihw} ${y} L ${ihw} ${y} `;
      }

      // Lengthwise silver busbars (2 per cell column along the long axis)
      if (isPortrait) {
        for (let c = 0; c < cols; c++) {
          const x1 = -ihw + cellW * (c + 0.33);
          const x2 = -ihw + cellW * (c + 0.67);
          busbarPath += `M ${x1} ${-ihh} L ${x1} ${ihh} M ${x2} ${-ihh} L ${x2} ${ihh} `;
        }
      } else {
        for (let r = 0; r < rows; r++) {
          const y1 = -ihh + cellH * (r + 0.33);
          const y2 = -ihh + cellH * (r + 0.67);
          busbarPath += `M ${-ihw} ${y1} L ${ihw} ${y1} M ${-ihw} ${y2} L ${ihw} ${y2} `;
        }
      }

      // Monocrystalline chamfered corner diamonds at cell intersections
      for (let c = 1; c < cols; c++) {
        const x = -ihw + cellW * c;
        for (let r = 1; r < rows; r++) {
          const y = -ihh + cellH * r;
          diamondPath += `M ${x} ${y - dSize} L ${x + dSize} ${y} L ${x} ${y + dSize} L ${x - dSize} ${y} Z `;
        }
      }

      group.appendChild(
        svgEl('path', {
          d: busbarPath,
          class: 'solar-panel-busbars',
          'stroke-width': busbarStrokeW,
        })
      );
      group.appendChild(
        svgEl('path', {
          d: cellPath,
          class: 'solar-panel-cells',
          'stroke-width': cellStrokeW,
        })
      );

      // Half-cut center busbar divider across the middle of the module
      const midLine = isPortrait
        ? { x1: -ihw, y1: 0, x2: ihw, y2: 0 }
        : { x1: 0, y1: -ihh, x2: 0, y2: ihh };
      group.appendChild(
        svgEl('line', {
          ...midLine,
          class: 'solar-panel-midbar',
          'stroke-width': midbarStrokeW,
        })
      );

      group.appendChild(
        svgEl('path', {
          d: diamondPath,
          class: 'solar-panel-diamonds',
        })
      );

      // Subtle diagonal glass reflection sheen
      group.appendChild(
        svgEl('polygon', {
          points: `${-ihw},${-ihh} ${ihw},${-ihh} ${-ihw},${ihh * 0.45}`,
          class: 'solar-panel-sheen',
        })
      );

      group.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        this.closeLengthPopover();
        this.startPanelDrag(e, panel.id);
      });

      g.appendChild(group);
    }
  }

  renderSnapGuides() {
    const g = this.layers.snapGuides;
    g.innerHTML = '';

    const sw = this.pxToWorld(1.2);
    const dash = `${this.pxToWorld(4)} ${this.pxToWorld(4)}`;
    for (const line of this.snapGuides) {
      g.appendChild(
        svgEl('line', {
          x1: line.x1, y1: line.y1, x2: line.x2, y2: line.y2,
          class: 'snap-guide-line',
          'stroke-width': sw,
          'stroke-dasharray': dash,
        })
      );
    }

    // If roof is a triangle (3 nodes) and a node is being dragged, show its height (altitude)
    if (this.drag?.type === 'node' && this.store.state.roof.length === 3) {
      this.renderTriangleAltitudeGuide(g, this.drag.index);
    }
  }

  renderTriangleAltitudeGuide(g, nodeIdx) {
    const roof = this.store.state.roof;
    const P = roof[nodeIdx];
    const A = roof[(nodeIdx + 1) % 3];
    const B = roof[(nodeIdx + 2) % 3];

    const abx = B.x - A.x;
    const aby = B.y - A.y;
    const abLenSq = abx * abx + aby * aby;
    if (abLenSq < 1e-8) return;

    const abLen = Math.sqrt(abLenSq);
    const t = ((P.x - A.x) * abx + (P.y - A.y) * aby) / abLenSq;
    const H = { x: A.x + t * abx, y: A.y + t * aby };
    const heightVal = dist(P, H);
    if (heightVal < 1e-3) return;

    const sw = this.pxToWorld(1.5);
    const dash = `${this.pxToWorld(5)} ${this.pxToWorld(4)}`;
    const extDash = `${this.pxToWorld(3)} ${this.pxToWorld(4)}`;

    // If altitude foot falls outside segment AB, draw subtle base extension line
    if (t < 0) {
      g.appendChild(
        svgEl('line', {
          x1: A.x, y1: A.y, x2: H.x, y2: H.y,
          class: 'altitude-ext-line',
          'stroke-width': this.pxToWorld(1.1),
          'stroke-dasharray': extDash,
        })
      );
    } else if (t > 1) {
      g.appendChild(
        svgEl('line', {
          x1: B.x, y1: B.y, x2: H.x, y2: H.y,
          class: 'altitude-ext-line',
          'stroke-width': this.pxToWorld(1.1),
          'stroke-dasharray': extDash,
        })
      );
    }

    // Dashed altitude line from dragged vertex P to foot H
    g.appendChild(
      svgEl('line', {
        x1: P.x, y1: P.y, x2: H.x, y2: H.y,
        class: 'altitude-line',
        'stroke-width': sw,
        'stroke-dasharray': dash,
      })
    );

    // Right-angle square marker at foot H
    const sq = Math.min(heightVal * 0.25, this.pxToWorld(10));
    const ux = abx / abLen;
    const uy = aby / abLen;
    const vx = (P.x - H.x) / heightVal;
    const vy = (P.y - H.y) / heightVal;
    // Pick base direction towards segment midpoint
    const dirSign = t > 0.5 ? -1 : 1;
    const p1 = { x: H.x + ux * dirSign * sq, y: H.y + uy * dirSign * sq };
    const p2 = { x: p1.x + vx * sq, y: p1.y + vy * sq };
    const p3 = { x: H.x + vx * sq, y: H.y + vy * sq };
    g.appendChild(
      svgEl('polyline', {
        points: `${p1.x},${p1.y} ${p2.x},${p2.y} ${p3.x},${p3.y}`,
        class: 'altitude-right-angle',
        'stroke-width': this.pxToWorld(1.2),
      })
    );

    // Height label pill at midpoint of P-H
    const mx = (P.x + H.x) * 0.5;
    const my = (P.y + H.y) * 0.5;
    const textStr = `h = ${formatLength(heightVal, this.store.state.editor.units)}`;
    const fontSize = this.pxToWorld(11.5);
    const pillW = this.pxToWorld(textStr.length * 7.2 + 16);
    const pillH = this.pxToWorld(21);

    const lbl = svgEl('g', { transform: `translate(${mx} ${my})` });
    lbl.appendChild(
      svgEl('rect', {
        x: -pillW * 0.5,
        y: -pillH * 0.5,
        width: pillW,
        height: pillH,
        rx: this.pxToWorld(4),
        class: 'altitude-label-bg',
        'stroke-width': this.pxToWorld(1.1),
      })
    );
    const tEl = svgEl('text', {
      x: 0,
      y: 0,
      class: 'altitude-label-text',
      'font-size': fontSize,
    });
    tEl.textContent = textStr;
    lbl.appendChild(tEl);
    g.appendChild(lbl);
  }

  renderLabelsAndSplitControls() {
    const gLabels = this.layers.labels;
    gLabels.innerHTML = '';

    const { roof } = this.store.state;
    const n = roof.length;
    if (n < 3) return;

    // Determine polygon winding so we can offset segment labels outward
    const signedArea = polygonSignedArea(roof);
    const outwardSign = signedArea >= 0 ? 1 : -1;

    const fontSize = this.pxToWorld(11.5);
    const labelOffset = this.pxToWorld(20);
    const pillPadX = this.pxToWorld(8);
    const pillH = this.pxToWorld(20);
    const pillRx = this.pxToWorld(4);
    const pillStroke = this.pxToWorld(1);

    const plusR = this.pxToWorld(10.5);
    const plusArm = this.pxToWorld(4.5);
    const plusStroke = this.pxToWorld(2);

    for (let i = 0; i < n; i++) {
      const a = roof[i];
      const b = roof[(i + 1) % n];
      const len = dist(a, b);
      const midX = (a.x + b.x) * 0.5;
      const midY = (a.y + b.y) * 0.5;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const edgeLen = len || 1;
      // Outward normal (for positive signedArea in Y-down, outward is (dy, -dx))
      const nx = (dy / edgeLen) * outwardSign;
      const ny = (-dx / edgeLen) * outwardSign;

      // Rotated angle in degrees, flipped if upside-down
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (deg > 90 || deg < -90) deg += 180;

      // Segment length label (offset slightly outward from edge midpoint)
      const lx = midX + nx * labelOffset;
      const ly = midY + ny * labelOffset;
      const textStr = formatLength(len, this.store.state.editor.units);
      const pillW = this.pxToWorld(textStr.length * 7.2) + pillPadX * 2;

      const labelGroup = svgEl('g', {
        class: 'seg-label-group',
        transform: `translate(${lx} ${ly}) rotate(${deg})`,
        'data-edge-index': i,
      });

      labelGroup.appendChild(
        svgEl('rect', {
          x: -pillW * 0.5,
          y: -pillH * 0.5,
          width: pillW,
          height: pillH,
          rx: pillRx,
          class: 'seg-label-bg',
          'stroke-width': pillStroke,
        })
      );

      const textEl = svgEl('text', {
        x: 0,
        y: 0,
        class: 'seg-label-text',
        'font-size': fontSize,
      });
      textEl.textContent = textStr;
      labelGroup.appendChild(textEl);

      labelGroup.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.openLengthPopover(i, lx, ly, len);
      });

      gLabels.appendChild(labelGroup);

      // Mid-segment "+" Split Button (shown on hover over edge middle)
      const splitGroup = svgEl('g', {
        class: `split-btn-group${this.hoveredEdgeIndex === i ? ' visible' : ''}`,
        transform: `translate(${midX} ${midY})`,
        'data-split-edge': i,
      });

      splitGroup.appendChild(
        svgEl('circle', {
          cx: 0,
          cy: 0,
          r: plusR,
          class: 'split-btn-circle',
          'stroke-width': this.pxToWorld(1.5),
        })
      );
      splitGroup.appendChild(
        svgEl('line', {
          x1: -plusArm, y1: 0, x2: plusArm, y2: 0,
          class: 'split-btn-plus',
          'stroke-width': plusStroke,
        })
      );
      splitGroup.appendChild(
        svgEl('line', {
          x1: 0, y1: -plusArm, x2: 0, y2: plusArm,
          class: 'split-btn-plus',
          'stroke-width': plusStroke,
        })
      );

      splitGroup.addEventListener('pointerenter', () => {
        this.hoveredEdgeIndex = i;
        this.updateSplitButtonVisibility();
      });
      splitGroup.addEventListener('pointerleave', () => {
        this.hoveredEdgeIndex = -1;
        this.updateSplitButtonVisibility();
      });
      splitGroup.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.splitSegment(i);
      });

      gLabels.appendChild(splitGroup);
    }
  }

  updateSplitButtonVisibility() {
    const btns = this.layers.labels.querySelectorAll('.split-btn-group');
    for (const btn of btns) {
      const idx = Number(btn.getAttribute('data-split-edge'));
      btn.classList.toggle('visible', idx === this.hoveredEdgeIndex);
    }
  }

  renderVertexNodes() {
    const g = this.layers.controls;
    g.innerHTML = '';

    const { roof, selection } = this.store.state;
    const dotR = this.pxToWorld(6.5);
    const haloR = this.pxToWorld(14);
    const strokeW = this.pxToWorld(2.2);

    roof.forEach((pt, idx) => {
      const isSelected = selection?.type === 'node' && selection.index === idx;
      const group = svgEl('g', {
        class: `vertex-group${isSelected ? ' selected' : ''}`,
        transform: `translate(${pt.x} ${pt.y})`,
        'data-node-index': idx,
      });

      group.appendChild(svgEl('circle', { cx: 0, cy: 0, r: haloR, class: 'vertex-halo' }));
      group.appendChild(
        svgEl('circle', {
          cx: 0,
          cy: 0,
          r: dotR,
          class: 'vertex-dot',
          'stroke-width': strokeW,
        })
      );

      group.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        this.closeLengthPopover();
        this.startNodeDrag(e, idx);
      });

      g.appendChild(group);
    });
  }

  // =========================================================================
  // Editing Actions
  // =========================================================================

  splitSegment(edgeIndex) {
    const { roof } = this.store.state;
    const a = roof[edgeIndex];
    const b = roof[(edgeIndex + 1) % roof.length];
    const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };

    this.store.pushHistory();
    roof.splice(edgeIndex + 1, 0, mid);
    this.store.state.selection = { type: 'node', index: edgeIndex + 1 };
    this.hoveredEdgeIndex = -1;
    this.store.emit();
    this.hooks.onToast?.(`Split segment — ${roof.length} vertices`);
  }

  openLengthPopover(edgeIndex, wx, wy, currentLen) {
    this.editingSegmentIndex = edgeIndex;
    const units = this.store.state.editor.units;
    const imp = isImperial(units);
    const screen = this.worldToScreen(wx, wy);
    const { w, h } = this.getStageSize();
    const left = Math.max(12, Math.min(w - 200, screen.x - 90));
    const top = Math.max(12, Math.min(h - 90, screen.y + 14));

    if (this.lengthPopoverLabel) {
      this.lengthPopoverLabel.textContent = imp ? 'Segment Length (ft)' : 'Segment Length (m)';
    }
    this.lengthPopover.style.left = `${left}px`;
    this.lengthPopover.style.top = `${top}px`;
    this.lengthInput.value = metersToRoofInput(currentLen, units).toFixed(2);
    this.lengthPopover.classList.remove('hidden');
    this.lengthInput.focus();
    this.lengthInput.select();
  }

  closeLengthPopover() {
    this.editingSegmentIndex = null;
    this.lengthPopover.classList.add('hidden');
  }

  applySegmentLength() {
    if (this.editingSegmentIndex === null) return;
    const units = this.store.state.editor.units;
    const rawVal = parseFloat(this.lengthInput.value);
    const newLen = roofInputToMeters(rawVal, units);
    if (!Number.isFinite(newLen) || newLen < 0.5 || newLen > 200) {
      const rangeMsg = isImperial(units) ? '1.7 ft and 650 ft' : '0.5 m and 200 m';
      this.hooks.onToast?.(`Length must be between ${rangeMsg}`);
      return;
    }

    const { roof } = this.store.state;
    const i = this.editingSegmentIndex;
    const j = (i + 1) % roof.length;
    const a = roof[i];
    const b = roof[j];
    const oldLen = dist(a, b);
    if (oldLen < 1e-4) return;

    const dx = (b.x - a.x) / oldLen;
    const dy = (b.y - a.y) / oldLen;
    const candidatePoly = roof.map((p) => ({ ...p }));
    candidatePoly[j] = { x: a.x + dx * newLen, y: a.y + dy * newLen };

    if (!isSimplePolygon(candidatePoly)) {
      this.hooks.onToast?.('Cannot apply length: roof edges would intersect');
      return;
    }

    this.store.pushHistory();
    this.store.state.roof = candidatePoly;
    this.closeLengthPopover();
    this.store.emit();
  }

  // =========================================================================
  // Pointer Dragging (Pan, Node Resize, Panel Move)
  // =========================================================================

  startNodeDrag(e, index) {
    this.store.state.selection = { type: 'node', index };
    this.store.emit();

    this.drag = {
      type: 'node',
      index,
      hasMoved: false,
      snapshotPushed: false,
      pointerId: e.pointerId,
    };
    this.svg.setPointerCapture(e.pointerId);
  }

  startPanelDrag(e, panelId) {
    this.store.state.selection = { type: 'panel', id: panelId };
    this.store.emit();

    const panel = this.store.state.panels.find((p) => p.id === panelId);
    if (!panel) return;
    const pt = this.screenToWorld(e.clientX, e.clientY);

    this.drag = {
      type: 'panel',
      panelId,
      offsetX: panel.cx - pt.x,
      offsetY: panel.cy - pt.y,
      hasMoved: false,
      snapshotPushed: false,
      pointerId: e.pointerId,
    };
    this.svg.setPointerCapture(e.pointerId);
  }

  snapNodePosition(rawPt, index) {
    const { roof, editor } = this.store.state;
    const n = roof.length;
    let pt = { ...rawPt };
    this.snapGuides = [];

    // 1. Grid snap
    if (editor.gridSnap) {
      const step = editor.gridStep || 0.1;
      pt.x = Math.round(pt.x / step) * step;
      pt.y = Math.round(pt.y / step) * step;
    }

    // 2. Subtle orthogonal (H/V) alignment guide to adjacent vertices
    const prev = roof[(index - 1 + n) % n];
    const next = roof[(index + 1) % n];
    const alignTol = this.pxToWorld(6);
    if (Math.abs(pt.x - prev.x) < alignTol) {
      pt.x = prev.x;
      this.snapGuides.push({ x1: prev.x, y1: prev.y, x2: pt.x, y2: pt.y });
    } else if (Math.abs(pt.x - next.x) < alignTol) {
      pt.x = next.x;
      this.snapGuides.push({ x1: next.x, y1: next.y, x2: pt.x, y2: pt.y });
    }
    if (Math.abs(pt.y - prev.y) < alignTol) {
      pt.y = prev.y;
      this.snapGuides.push({ x1: prev.x, y1: prev.y, x2: pt.x, y2: pt.y });
    } else if (Math.abs(pt.y - next.y) < alignTol) {
      pt.y = next.y;
      this.snapGuides.push({ x1: next.x, y1: next.y, x2: pt.x, y2: pt.y });
    }

    return pt;
  }

  snapPanelPosition(panel, rawCx, rawCy) {
    const { panels, panelConfig, editor } = this.store.state;
    const gap = panelConfig.gap || 0;
    const snapTol = this.pxToWorld(12);
    this.snapGuides = [];

    // Transform into panel's own local frame to snap cleanly to same-angle neighbors
    const angle = panel.angle || 0;
    const localPos = rotatePoint({ x: rawCx, y: rawCy }, -angle);
    let snappedU = localPos.x;
    let snappedV = localPos.y;
    let didSnapU = false;
    let didSnapV = false;

    for (const other of panels) {
      if (other.id === panel.id) continue;
      // Only edge-snap to panels with matching rotation (within 1°)
      const dAng = Math.abs(((other.angle || 0) - angle) % Math.PI);
      if (dAng > 0.02 && Math.abs(dAng - Math.PI) > 0.02) continue;

      const oLocal = rotatePoint({ x: other.cx, y: other.cy }, -angle);
      const halfSumW = (panel.width + other.width) * 0.5 + gap;
      const halfSumH = (panel.height + other.height) * 0.5 + gap;

      // Candidate U snaps: aligned center/edges, or adjacent with `gap`
      const uCandidates = [
        oLocal.x,
        oLocal.x + halfSumW,
        oLocal.x - halfSumW,
        oLocal.x + (other.width - panel.width) * 0.5,
        oLocal.x - (other.width - panel.width) * 0.5,
      ];
      for (const uc of uCandidates) {
        if (!didSnapU && Math.abs(localPos.x - uc) < snapTol) {
          snappedU = uc;
          didSnapU = true;
        }
      }

      const vCandidates = [
        oLocal.y,
        oLocal.y + halfSumH,
        oLocal.y - halfSumH,
        oLocal.y + (other.height - panel.height) * 0.5,
        oLocal.y - (other.height - panel.height) * 0.5,
      ];
      for (const vc of vCandidates) {
        if (!didSnapV && Math.abs(localPos.y - vc) < snapTol) {
          snappedV = vc;
          didSnapV = true;
        }
      }
    }

    let worldPos = rotatePoint({ x: snappedU, y: snappedV }, angle);

    if (!didSnapU && !didSnapV && editor.gridSnap) {
      const step = editor.gridStep || 0.1;
      worldPos.x = Math.round(worldPos.x / step) * step;
      worldPos.y = Math.round(worldPos.y / step) * step;
    }

    return worldPos;
  }

  bindEvents() {
    // Resize observer
    const ro = new ResizeObserver(() => this.render());
    ro.observe(this.stage);

    // Wheel zoom centered on cursor
    this.svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.zoomBy(factor, e.clientX, e.clientY);
      },
      { passive: false }
    );

    // Background click -> pan or deselect
    this.svg.addEventListener('pointerdown', (e) => {
      this.closeLengthPopover();
      if (e.button === 1 || e.button === 0) {
        this.drag = {
          type: 'pan',
          startClientX: e.clientX,
          startClientY: e.clientY,
          startCx: this.view.cx,
          startCy: this.view.cy,
          hasMoved: false,
          pointerId: e.pointerId,
        };
        this.svg.classList.add('panning');
        this.svg.setPointerCapture(e.pointerId);
      }
    });

    this.svg.addEventListener('pointermove', (e) => {
      const worldPt = this.screenToWorld(e.clientX, e.clientY);
      if (this.hudCoords) {
        const units = this.store.state.editor.units;
        const suffix = isImperial(units) ? 'ft' : 'm';
        const dx = metersToRoofInput(worldPt.x, units).toFixed(2);
        const dy = metersToRoofInput(worldPt.y, units).toFixed(2);
        this.hudCoords.textContent = `X: ${dx}${suffix}   Y: ${dy}${suffix}`;
      }

      if (!this.drag) return;

      if (this.drag.type === 'pan') {
        const dx = e.clientX - this.drag.startClientX;
        const dy = e.clientY - this.drag.startClientY;
        if (Math.hypot(dx, dy) > 3) this.drag.hasMoved = true;
        this.view.cx = this.drag.startCx - dx / this.view.ppm;
        this.view.cy = this.drag.startCy - dy / this.view.ppm;
        this.render();
      } else if (this.drag.type === 'node') {
        const snapped = this.snapNodePosition(worldPt, this.drag.index);
        const candidatePoly = this.store.state.roof.map((p) => ({ ...p }));
        candidatePoly[this.drag.index] = snapped;

        if (isSimplePolygon(candidatePoly)) {
          if (!this.drag.snapshotPushed) {
            this.store.pushHistory();
            this.drag.snapshotPushed = true;
          }
          this.store.state.roof = candidatePoly;
          this.drag.hasMoved = true;
          this.render();
        }
      } else if (this.drag.type === 'panel') {
        const panel = this.store.state.panels.find((p) => p.id === this.drag.panelId);
        if (!panel) return;
        const snapped = this.snapPanelPosition(
          panel,
          worldPt.x + this.drag.offsetX,
          worldPt.y + this.drag.offsetY
        );
        if (!this.drag.snapshotPushed) {
          this.store.pushHistory();
          this.drag.snapshotPushed = true;
        }
        panel.cx = snapped.x;
        panel.cy = snapped.y;
        this.drag.hasMoved = true;
        this.render();
      }
    });

    const endDrag = (e) => {
      if (!this.drag) return;
      const finished = this.drag;
      this.drag = null;
      this.snapGuides = [];
      this.svg.classList.remove('panning');
      try {
        this.svg.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      if (finished.type === 'pan' && !finished.hasMoved) {
        this.store.state.selection = null;
        this.store.emit();
      } else if (finished.hasMoved) {
        this.store.emit();
      } else {
        this.render();
      }
    };

    this.svg.addEventListener('pointerup', endDrag);
    this.svg.addEventListener('pointercancel', endDrag);

    // Popover events
    this.lengthApplyBtn.addEventListener('click', () => this.applySegmentLength());
    this.lengthInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.applySegmentLength();
      } else if (e.key === 'Escape') {
        this.closeLengthPopover();
      }
    });
  }

  // =========================================================================
  // SVG Export
  // =========================================================================

  exportSVGString() {
    const { roof } = this.store.state;
    const bbox = polygonBBox(roof);
    const pad = 1.5;
    const vx = bbox.minX - pad;
    const vy = bbox.minY - pad;
    const vw = bbox.width + pad * 2;
    const vh = bbox.height + pad * 2;

    const clone = this.svg.cloneNode(true);
    clone.setAttribute('xmlns', SVG_NS);
    clone.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
    clone.setAttribute('width', Math.round(vw * 80));
    clone.setAttribute('height', Math.round(vh * 80));

    // Embed minimal styles so exported SVG renders standalone
    const style = document.createElementNS(SVG_NS, 'style');
    style.textContent = `
      svg { background: #0b0f17; font-family: monospace; }
      .grid-line-minor, .grid-line-major, .grid-axis { stroke: #1e293b; stroke-opacity: 0.4; }
      .roof-fill { fill: url(#roof-tiles); }
      .roof-ambient-overlay { fill: url(#roof-ambient); }
      .roof-fascia { stroke: #1c1412; fill: none; }
      .roof-edge { stroke: #94a3b8; fill: none; }
      .setback-line { fill: none; stroke: #f59e0b; stroke-opacity: 0.7; }
      .solar-panel-frame { fill: #94a3b8; stroke: #475569; }
      .solar-panel-body { fill: #0d2144; stroke: #1e293b; }
      .solar-panel-group.invalid .solar-panel-frame { fill: #dc2626; stroke: #fca5a5; }
      .solar-panel-group.invalid .solar-panel-body { fill: #7f1d1d; }
      .solar-panel-cells { stroke: rgba(226,232,240,0.32); fill: none; }
      .solar-panel-busbars { stroke: rgba(148,163,184,0.18); fill: none; }
      .solar-panel-midbar { stroke: rgba(226,232,240,0.5); fill: none; }
      .solar-panel-diamonds { fill: rgba(226,232,240,0.42); }
      .solar-panel-sheen { fill: rgba(147,197,253,0.08); }
      .seg-label-bg { fill: #0f172a; stroke: #334155; }
      .seg-label-text { fill: #e2e8f0; text-anchor: middle; dominant-baseline: central; font-weight: 600; }
      .vertex-dot { fill: #0f172a; stroke: #38bdf8; }
      .vertex-halo, .split-btn-group, .roof-edge-hit { display: none; }
    `;
    clone.insertBefore(style, clone.firstChild);

    return new XMLSerializer().serializeToString(clone);
  }
}
