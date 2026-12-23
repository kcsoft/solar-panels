/**
 * Reactive State Store with Undo/Redo and localStorage Persistence
 */

const STORAGE_KEY = 'solaropt_state_v1';
const MAX_HISTORY = 50;

export function createDefaultState() {
  return {
    roof: [
      { x: -5.0, y: 3.5 },
      { x: 5.0, y: 3.5 },
      { x: 0.0, y: -4.5 },
    ],
    setback: 0.3,
    panelConfig: {
      width: 1.134,
      height: 1.722,
      gap: 0.02,
      wattage: 430,
      weight: 22,
      orientation: 'mixed',
    },
    panels: [],
    selection: null, // { type: 'node', index } | { type: 'panel', id }
    editor: {
      gridSnap: true,
      gridStep: 0.1,
      units: 'metric', // 'metric' | 'imperial'
    },
    lastAlgoInfo: 'Ready',
  };
}

function cloneSnapshot(state) {
  return {
    roof: state.roof.map((p) => ({ x: p.x, y: p.y })),
    setback: state.setback,
    panelConfig: { ...state.panelConfig },
    panels: state.panels.map((p) => ({ ...p })),
  };
}

class Store {
  constructor() {
    this.state = this.load() || createDefaultState();
    this.past = [];
    this.future = [];
    this.listeners = new Set();
    this._saveTimer = null;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this.state);
    this.scheduleSave();
  }

  pushHistory() {
    this.past.push(cloneSnapshot(this.state));
    if (this.past.length > MAX_HISTORY) this.past.shift();
    this.future = [];
  }

  canUndo() {
    return this.past.length > 0;
  }

  canRedo() {
    return this.future.length > 0;
  }

  undo() {
    if (!this.canUndo()) return false;
    this.future.push(cloneSnapshot(this.state));
    const prev = this.past.pop();
    this.state.roof = prev.roof;
    this.state.setback = prev.setback;
    this.state.panelConfig = prev.panelConfig;
    this.state.panels = prev.panels;
    this.state.selection = null;
    this.emit();
    return true;
  }

  redo() {
    if (!this.canRedo()) return false;
    this.past.push(cloneSnapshot(this.state));
    const next = this.future.pop();
    this.state.roof = next.roof;
    this.state.setback = next.setback;
    this.state.panelConfig = next.panelConfig;
    this.state.panels = next.panels;
    this.state.selection = null;
    this.emit();
    return true;
  }

  reset() {
    this.pushHistory();
    const fresh = createDefaultState();
    this.state.roof = fresh.roof;
    this.state.setback = fresh.setback;
    this.state.panelConfig = fresh.panelConfig;
    this.state.panels = [];
    this.state.selection = null;
    this.state.lastAlgoInfo = 'Ready';
    this.emit();
  }

  loadFromJSON(data) {
    if (!data || !Array.isArray(data.roof) || data.roof.length < 3) {
      throw new Error('Invalid project JSON: missing valid roof polygon');
    }
    this.pushHistory();
    this.state.roof = data.roof.map((p) => ({ x: Number(p.x), y: Number(p.y) }));
    this.state.setback = typeof data.setback === 'number' ? data.setback : 0.3;
    if (data.panelConfig) {
      this.state.panelConfig = { ...this.state.panelConfig, ...data.panelConfig };
    }
    this.state.panels = Array.isArray(data.panels)
      ? data.panels.map((p, i) => ({
          id: p.id || `p_${Date.now()}_${i}`,
          cx: Number(p.cx),
          cy: Number(p.cy),
          width: Number(p.width),
          height: Number(p.height),
          angle: 0,
          orientation: p.orientation || (Number(p.width) > Number(p.height) ? 'landscape' : 'portrait'),
        }))
      : [];
    this.state.selection = null;
    this.state.lastAlgoInfo = 'Imported';
    this.emit();
  }

  exportJSON() {
    return JSON.stringify(
      {
        version: 1,
        units: this.state.editor.units,
        roof: this.state.roof,
        setback: this.state.setback,
        panelConfig: this.state.panelConfig,
        panels: this.state.panels,
      },
      null,
      2
    );
  }

  scheduleSave() {
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, this.exportJSON());
      } catch {
        // Ignore quota / private mode errors
      }
    }, 250);
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.roof) || data.roof.length < 3) return null;
      const base = createDefaultState();
      base.roof = data.roof.map((p) => ({ x: Number(p.x), y: Number(p.y) }));
      if (typeof data.setback === 'number') base.setback = data.setback;
      if (data.panelConfig) base.panelConfig = { ...base.panelConfig, ...data.panelConfig };
      if (data.units === 'imperial' || data.units === 'metric') {
        base.editor.units = data.units;
      }
      if (Array.isArray(data.panels)) {
        base.panels = data.panels.map((p) => ({ ...p, angle: 0 }));
      }
      return base;
    } catch {
      return null;
    }
  }
}

export const store = new Store();
