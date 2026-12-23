/**
 * Main Application Entry Point for SolarOpt
 */

import { store } from './state.js';
import { CanvasController } from './canvas.js';
import { optimizeSolarPanels } from './optimizer.js';
import { polygonArea, polygonCentroid, isSimplePolygon } from './geometry.js';
import {
  isImperial,
  formatLength,
  formatPanelDim,
  formatArea,
  formatWeight,
  metersToPanelInput,
  panelInputToMeters,
  metersToRoofInput,
  GRID_STEPS,
  PANEL_PRESETS,
  formatPresetLabel,
} from './units.js';

// Toast helper
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

// Download helper
function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// DOM References
const els = {
  btnUndo: document.getElementById('btn-undo'),
  btnRedo: document.getElementById('btn-redo'),
  btnGridSnap: document.getElementById('btn-grid-snap'),
  selectUnits: document.getElementById('select-units'),
  btnZoomOut: document.getElementById('btn-zoom-out'),
  btnZoomIn: document.getElementById('btn-zoom-in'),
  btnFit: document.getElementById('btn-fit'),
  btnTheme: document.getElementById('btn-theme'),
  iconSun: document.getElementById('icon-sun'),
  iconMoon: document.getElementById('icon-moon'),
  themeLabel: document.getElementById('theme-label'),
  btnExportSvg: document.getElementById('btn-export-svg'),
  btnExportJson: document.getElementById('btn-export-json'),
  inputImportJson: document.getElementById('input-import-json'),
  btnReset: document.getElementById('btn-reset'),

  // Stats
  statPanels: document.getElementById('stat-panels'),
  statPanelsSub: document.getElementById('stat-panels-sub'),
  statPower: document.getElementById('stat-power'),
  statCoverage: document.getElementById('stat-coverage'),
  statRoofArea: document.getElementById('stat-roof-area'),
  statSegments: document.getElementById('stat-segments'),
  statPanelArea: document.getElementById('stat-panel-area'),
  statAlgoInfo: document.getElementById('stat-algo-info'),

  // Panel Spec
  selectPanelPreset: document.getElementById('select-panel-preset'),
  labelPanelW: document.getElementById('label-panel-w'),
  labelPanelH: document.getElementById('label-panel-h'),
  labelPanelGap: document.getElementById('label-panel-gap'),
  inputPanelW: document.getElementById('input-panel-w'),
  inputPanelH: document.getElementById('input-panel-h'),
  inputPanelGap: document.getElementById('input-panel-gap'),
  inputPanelWatt: document.getElementById('input-panel-watt'),

  // Optimizer
  selectOrientation: document.getElementById('select-orientation'),
  btnAutofill: document.getElementById('btn-autofill'),
  btnAddPanel: document.getElementById('btn-add-panel'),
  btnClearPanels: document.getElementById('btn-clear-panels'),

  // Selection Inspector
  selectionTypeTag: document.getElementById('selection-type-tag'),
  selectionEmpty: document.getElementById('selection-empty'),
  selectionPanelControls: document.getElementById('selection-panel-controls'),
  selectionPanelMeta: document.getElementById('selection-panel-meta'),
  selectionNodeControls: document.getElementById('selection-node-controls'),
  selectionNodeMeta: document.getElementById('selection-node-meta'),
  btnRotatePanel: document.getElementById('btn-rotate-panel'),
  btnDeleteSelected: document.getElementById('btn-delete-selected'),
  btnDeleteNode: document.getElementById('btn-delete-node'),

  // Roof Settings
  labelSetback: document.getElementById('label-setback'),
  inputSetback: document.getElementById('input-setback'),
  setbackDisplay: document.getElementById('setback-display'),
  inputGridStep: document.getElementById('input-grid-step'),
};

const canvas = new CanvasController(store, {
  onToast: showToast,
  onValidationUpdate: (statusMap) => updateStatsUI(statusMap),
});

// =========================================================================
// UI Synchronization
// =========================================================================

function syncControlsFromState() {
  const { panelConfig, setback, editor } = store.state;
  const units = editor.units || 'metric';
  const imp = isImperial(units);

  if (els.selectUnits) els.selectUnits.value = units;

  // Update labels for Metric vs Imperial
  if (els.labelPanelW) els.labelPanelW.textContent = imp ? 'Width (in)' : 'Width (m)';
  if (els.labelPanelH) els.labelPanelH.textContent = imp ? 'Height (in)' : 'Height (m)';
  if (els.labelPanelGap) els.labelPanelGap.textContent = imp ? 'Panel Gap (in)' : 'Panel Gap (m)';
  if (els.labelSetback) els.labelSetback.textContent = imp ? 'Edge Setback / Margin (ft)' : 'Edge Setback / Margin (m)';

  // Update input step & display values
  els.inputPanelW.step = imp ? '0.1' : '0.001';
  els.inputPanelH.step = imp ? '0.1' : '0.001';
  els.inputPanelGap.step = imp ? '0.01' : '0.005';

  const hudCoords = document.getElementById('hud-coords');
  if (hudCoords) {
    const suffix = imp ? 'ft' : 'm';
    hudCoords.textContent = `X: 0.00${suffix}   Y: 0.00${suffix}`;
  }

  els.inputPanelW.value = imp
    ? metersToPanelInput(panelConfig.width, units).toFixed(1)
    : Number(panelConfig.width.toFixed(3));
  els.inputPanelH.value = imp
    ? metersToPanelInput(panelConfig.height, units).toFixed(1)
    : Number(panelConfig.height.toFixed(3));
  els.inputPanelGap.value = imp
    ? metersToPanelInput(panelConfig.gap, units).toFixed(2)
    : Number(panelConfig.gap.toFixed(3));
  els.inputPanelWatt.value = panelConfig.wattage;
  els.selectOrientation.value = panelConfig.orientation;

  // Rebuild preset labels in current unit system and match current spec
  if (els.selectPanelPreset) {
    els.selectPanelPreset.innerHTML = '';
    let matched = 'custom';
    for (const p of PANEL_PRESETS) {
      const val = `${p.w},${p.h},${p.watt},${p.weight}`;
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = formatPresetLabel(p, units);
      els.selectPanelPreset.appendChild(opt);
      if (
        Math.abs(p.w - panelConfig.width) < 0.002 &&
        Math.abs(p.h - panelConfig.height) < 0.002 &&
        Math.abs(p.watt - panelConfig.wattage) < 1
      ) {
        matched = val;
      }
    }
    const customOpt = document.createElement('option');
    customOpt.value = 'custom';
    customOpt.textContent = 'Custom Dimensions';
    els.selectPanelPreset.appendChild(customOpt);
    els.selectPanelPreset.value = matched;
  }

  // Rebuild grid step dropdown in current unit system
  const stepList = GRID_STEPS[units] || GRID_STEPS.metric;
  els.inputGridStep.innerHTML = '';
  let closestStep = stepList[0].value;
  let closestDiff = Infinity;
  for (const s of stepList) {
    const opt = document.createElement('option');
    opt.value = String(s.value);
    opt.textContent = s.label;
    els.inputGridStep.appendChild(opt);
    const diff = Math.abs(s.value - editor.gridStep);
    if (diff < closestDiff) {
      closestDiff = diff;
      closestStep = s.value;
    }
  }
  els.inputGridStep.value = String(closestStep);

  els.inputSetback.value = setback;
  els.setbackDisplay.textContent = formatLength(setback, units);

  els.btnGridSnap.classList.toggle('active', editor.gridSnap);
  els.btnUndo.disabled = !store.canUndo();
  els.btnRedo.disabled = !store.canRedo();
}

function updateStatsUI(statusMap) {
  const { roof, panels, panelConfig, lastAlgoInfo } = store.state;
  const roofArea = polygonArea(roof);
  const totalPanels = panels.length;

  let validCount = 0;
  let invalidCount = 0;
  let totalPanelArea = 0;
  for (const p of panels) {
    totalPanelArea += p.width * p.height;
    const st = statusMap?.get(p.id);
    if (!st || st.valid) validCount++;
    else invalidCount++;
  }

  const units = store.state.editor.units || 'metric';
  const totalKwp = (validCount * (panelConfig.wattage || 0)) / 1000;
  const totalWeightKg = validCount * (panelConfig.weight || 22);
  const coveragePct = roofArea > 0 ? Math.min(100, (totalPanelArea / roofArea) * 100) : 0;

  els.statPanels.textContent = String(totalPanels);
  if (invalidCount > 0) {
    els.statPanelsSub.textContent = `${validCount} valid · ${invalidCount} invalid`;
    els.statPanelsSub.classList.add('warn');
  } else {
    els.statPanelsSub.textContent = validCount > 0
      ? `${validCount} valid · ${formatWeight(totalWeightKg, units)}`
      : '0 valid';
    els.statPanelsSub.classList.remove('warn');
  }

  const roofAreaFmt = formatArea(roofArea, units);
  const panelAreaFmt = formatArea(totalPanelArea, units);

  els.statPower.innerHTML = `${totalKwp.toFixed(2)} <span class="unit">kWp</span>`;
  els.statCoverage.textContent = `${coveragePct.toFixed(1)}% roof coverage`;
  els.statRoofArea.innerHTML = `${roofAreaFmt.value} <span class="unit">${roofAreaFmt.unit}</span>`;
  els.statSegments.textContent = `${roof.length} segments`;
  els.statPanelArea.innerHTML = `${panelAreaFmt.value} <span class="unit">${panelAreaFmt.unit}</span>`;
  els.statAlgoInfo.textContent = lastAlgoInfo || 'Ready';

  updateSelectionUI(statusMap);
}

function updateSelectionUI(statusMap) {
  const { selection, panels, roof } = store.state;

  els.selectionEmpty.classList.add('hidden');
  els.selectionPanelControls.classList.add('hidden');
  els.selectionNodeControls.classList.add('hidden');

  if (!selection) {
    els.selectionTypeTag.textContent = 'None';
    els.selectionEmpty.classList.remove('hidden');
    return;
  }

  if (selection.type === 'panel') {
    const p = panels.find((x) => x.id === selection.id);
    if (!p) {
      els.selectionTypeTag.textContent = 'None';
      els.selectionEmpty.classList.remove('hidden');
      return;
    }
    const units = store.state.editor.units || 'metric';
    const unitSuffix = isImperial(units) ? 'ft' : 'm';
    const st = statusMap?.get(p.id);
    const rotLabel = p.orientation === 'landscape' ? '90°' : '0°';
    const issues = [];
    if (st?.outOfBounds) issues.push('Outside roof/setback');
    if (st?.overlapping) issues.push('Overlaps panel');
    const statusStr = issues.length ? `⚠ ${issues.join(', ')}` : '✓ Valid placement';

    els.selectionTypeTag.textContent = 'Solar Panel';
    els.selectionPanelMeta.innerHTML =
      `Size: ${formatPanelDim(p.width, units)} × ${formatPanelDim(p.height, units)} (${p.orientation})<br>` +
      `Pos: (${metersToRoofInput(p.cx, units).toFixed(2)}${unitSuffix}, ${metersToRoofInput(p.cy, units).toFixed(2)}${unitSuffix}) · Rot: ${rotLabel}<br>` +
      `Status: ${statusStr}`;
    els.selectionPanelControls.classList.remove('hidden');
  } else if (selection.type === 'node') {
    const pt = roof[selection.index];
    if (!pt) {
      els.selectionTypeTag.textContent = 'None';
      els.selectionEmpty.classList.remove('hidden');
      return;
    }
    const units = store.state.editor.units || 'metric';
    const unitSuffix = isImperial(units) ? 'ft' : 'm';
    els.selectionTypeTag.textContent = `Node #${selection.index + 1}`;
    els.selectionNodeMeta.innerHTML =
      `Position: (${metersToRoofInput(pt.x, units).toFixed(2)}${unitSuffix}, ${metersToRoofInput(pt.y, units).toFixed(2)}${unitSuffix})<br>` +
      `Segments: ${roof.length} (min 3)`;
    els.btnDeleteNode.disabled = roof.length <= 3;
    els.selectionNodeControls.classList.remove('hidden');
  }
}

// =========================================================================
// Core Actions
// =========================================================================

function runAutoFill() {
  const { roof, setback, panelConfig } = store.state;
  const result = optimizeSolarPanels({
    roofPoly: roof,
    setback,
    panelW: panelConfig.width,
    panelH: panelConfig.height,
    gap: panelConfig.gap,
    orientationMode: panelConfig.orientation,
  });

  store.pushHistory();
  store.state.panels = result.panels;
  store.state.selection = null;
  store.state.lastAlgoInfo = `${result.strategy} (${result.elapsedMs}ms)`;
  store.emit();

  if (result.count === 0) {
    showToast('No panels fit with current roof size & setback');
  } else {
    showToast(`Auto-filled ${result.count} panels in ${result.elapsedMs}ms (${result.strategy})`);
  }
}

function addManualPanel() {
  const { roof, panelConfig, panels } = store.state;
  const center = polygonCentroid(roof);
  const isLandscape = panelConfig.orientation === 'landscape';
  const w = isLandscape ? panelConfig.height : panelConfig.width;
  const h = isLandscape ? panelConfig.width : panelConfig.height;

  // Offset slightly if another panel is already near centroid
  let cx = center.x;
  let cy = center.y;
  let tries = 0;
  while (
    tries < 12 &&
    panels.some((p) => Math.hypot(p.cx - cx, p.cy - cy) < 0.25)
  ) {
    cx += 0.35;
    cy += 0.35;
    tries++;
  }

  const newPanel = {
    id: `p_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    cx,
    cy,
    width: w,
    height: h,
    angle: 0,
    orientation: isLandscape ? 'landscape' : 'portrait',
  };

  store.pushHistory();
  store.state.panels.push(newPanel);
  store.state.selection = { type: 'panel', id: newPanel.id };
  store.emit();
}

function rotateSelectedPanel() {
  const { selection, panels } = store.state;
  if (selection?.type !== 'panel') return;
  const panel = panels.find((p) => p.id === selection.id);
  if (!panel) return;

  store.pushHistory();
  const tmp = panel.width;
  panel.width = panel.height;
  panel.height = tmp;
  panel.orientation = panel.orientation === 'portrait' ? 'landscape' : 'portrait';
  store.emit();
}

function deleteSelected() {
  const { selection, roof, panels } = store.state;
  if (!selection) return;

  if (selection.type === 'panel') {
    const idx = panels.findIndex((p) => p.id === selection.id);
    if (idx === -1) return;
    store.pushHistory();
    panels.splice(idx, 1);
    store.state.selection = null;
    store.emit();
  } else if (selection.type === 'node') {
    if (roof.length <= 3) {
      showToast('Minimum segment count is 3');
      return;
    }
    const candidate = roof.filter((_, i) => i !== selection.index);
    if (!isSimplePolygon(candidate)) {
      showToast('Cannot delete node: resulting roof shape would self-intersect');
      return;
    }
    store.pushHistory();
    store.state.roof = candidate;
    store.state.selection = null;
    store.emit();
  }
}

// =========================================================================
// Event Wiring
// =========================================================================

store.subscribe(() => {
  syncControlsFromState();
  canvas.render();
});

// Toolbar
els.btnUndo.addEventListener('click', () => store.undo());
els.btnRedo.addEventListener('click', () => store.redo());
els.btnGridSnap.addEventListener('click', () => {
  store.state.editor.gridSnap = !store.state.editor.gridSnap;
  store.emit();
});
els.selectUnits?.addEventListener('change', () => {
  const newUnits = els.selectUnits.value === 'imperial' ? 'imperial' : 'metric';
  store.state.editor.units = newUnits;
  // Reset grid snap step to a clean default for the selected unit system
  const stepList = GRID_STEPS[newUnits];
  store.state.editor.gridStep = stepList[1].value;
  store.emit();
  showToast(newUnits === 'imperial' ? 'Switched to Imperial (ft / in / lb)' : 'Switched to Metric (m / mm / kg)');
});
els.btnZoomIn.addEventListener('click', () => canvas.zoomBy(1.2));
els.btnZoomOut.addEventListener('click', () => canvas.zoomBy(1 / 1.2));
els.btnFit.addEventListener('click', () => canvas.fitToRoof());

els.btnExportSvg.addEventListener('click', () => {
  const svgStr = canvas.exportSVGString();
  downloadFile(svgStr, 'solar-roof-layout.svg', 'image/svg+xml');
  showToast('Exported solar-roof-layout.svg');
});

els.btnExportJson.addEventListener('click', () => {
  downloadFile(store.exportJSON(), 'solar-roof-project.json', 'application/json');
  showToast('Exported solar-roof-project.json');
});

els.inputImportJson.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      store.loadFromJSON(parsed);
      canvas.fitToRoof();
      showToast('Project imported');
    } catch (err) {
      showToast(`Import failed: ${err.message}`);
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

els.btnReset.addEventListener('click', () => {
  store.reset();
  canvas.fitToRoof();
  showToast('Reset to default triangle roof');
});

// Sidebar Panel Config
function bindPanelLengthInput(el, getterMeters, setterMeters, minM, maxM) {
  el.addEventListener('change', () => {
    const units = store.state.editor.units || 'metric';
    const rawVal = parseFloat(el.value);
    const meters = panelInputToMeters(rawVal, units);
    if (!Number.isFinite(meters) || meters < minM || meters > maxM) {
      syncControlsFromState();
      return;
    }
    store.pushHistory();
    setterMeters(meters);
    store.emit();
  });
}

function bindNumberInput(el, getter, setter, min, max) {
  el.addEventListener('change', () => {
    const val = parseFloat(el.value);
    if (!Number.isFinite(val) || val < min || val > max) {
      el.value = getter();
      return;
    }
    store.pushHistory();
    setter(val);
    store.emit();
  });
}

bindPanelLengthInput(els.inputPanelW, () => store.state.panelConfig.width, (v) => { store.state.panelConfig.width = v; }, 0.2, 5);
bindPanelLengthInput(els.inputPanelH, () => store.state.panelConfig.height, (v) => { store.state.panelConfig.height = v; }, 0.2, 5);
bindPanelLengthInput(els.inputPanelGap, () => store.state.panelConfig.gap, (v) => { store.state.panelConfig.gap = v; }, 0, 1);
bindNumberInput(els.inputPanelWatt, () => store.state.panelConfig.wattage, (v) => { store.state.panelConfig.wattage = v; }, 10, 2000);

if (els.selectPanelPreset) {
  els.selectPanelPreset.addEventListener('change', () => {
    const val = els.selectPanelPreset.value;
    if (val === 'custom') return;
    const [w, h, watt, weight] = val.split(',').map(Number);
    store.pushHistory();
    store.state.panelConfig.width = w;
    store.state.panelConfig.height = h;
    store.state.panelConfig.wattage = watt;
    store.state.panelConfig.weight = weight;
    store.emit();
    const units = store.state.editor.units || 'metric';
    showToast(`Selected ${formatPanelDim(h, units)} × ${formatPanelDim(w, units)} (${watt}W · ${formatWeight(weight, units)})`);
  });
}

els.selectOrientation.addEventListener('change', () => {
  store.state.panelConfig.orientation = els.selectOrientation.value;
  store.emit();
});

els.btnAutofill.addEventListener('click', runAutoFill);
els.btnAddPanel.addEventListener('click', addManualPanel);
els.btnClearPanels.addEventListener('click', () => {
  if (store.state.panels.length === 0) return;
  store.pushHistory();
  store.state.panels = [];
  if (store.state.selection?.type === 'panel') store.state.selection = null;
  store.emit();
});

els.btnRotatePanel.addEventListener('click', rotateSelectedPanel);
els.btnDeleteSelected.addEventListener('click', deleteSelected);
els.btnDeleteNode.addEventListener('click', deleteSelected);

// Roof Setback Slider
els.inputSetback.addEventListener('input', () => {
  const val = parseFloat(els.inputSetback.value);
  store.state.setback = val;
  els.setbackDisplay.textContent = formatLength(val, store.state.editor.units || 'metric');
  canvas.render();
});
els.inputSetback.addEventListener('change', () => {
  store.emit();
});

els.inputGridStep.addEventListener('change', () => {
  store.state.editor.gridStep = parseFloat(els.inputGridStep.value);
  store.emit();
});

// Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) store.redo();
    else store.undo();
    return;
  }

  if (e.key === 'Backspace' || e.key === 'Delete') {
    if (store.state.selection) {
      e.preventDefault();
      deleteSelected();
    }
  } else if (e.key.toLowerCase() === 'r') {
    if (store.state.selection?.type === 'panel') {
      e.preventDefault();
      rotateSelectedPanel();
    }
  } else if (e.key.toLowerCase() === 'f') {
    e.preventDefault();
    canvas.fitToRoof();
  } else if (e.key === 'Escape') {
    canvas.closeLengthPopover();
    store.state.selection = null;
    store.emit();
  }
});

// =========================================================================
// Theme Selector (Light / Dark)
// =========================================================================

const THEME_KEY = 'solaropt_theme_v1';

function applyTheme(theme) {
  const isLight = theme === 'light';
  document.documentElement.dataset.theme = isLight ? 'light' : 'dark';
  if (els.iconSun && els.iconMoon && els.themeLabel) {
    // When in dark mode, show Sun + "Light" (click to switch to Light); vice versa
    els.iconSun.classList.toggle('hidden', isLight);
    els.iconMoon.classList.toggle('hidden', !isLight);
    els.themeLabel.textContent = isLight ? 'Dark' : 'Light';
  }
  try {
    localStorage.setItem(THEME_KEY, isLight ? 'light' : 'dark');
  } catch {
    // ignore
  }
}

const savedTheme = (() => {
  try {
    return localStorage.getItem(THEME_KEY) || 'dark';
  } catch {
    return 'dark';
  }
})();
applyTheme(savedTheme);

els.btnTheme?.addEventListener('click', () => {
  const current = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  applyTheme(current === 'light' ? 'dark' : 'light');
});

// Fit roof to canvas automatically when printing
window.addEventListener('beforeprint', () => {
  canvas.fitToRoof();
});

// Initial render
syncControlsFromState();
canvas.fitToRoof();
