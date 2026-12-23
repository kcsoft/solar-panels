/**
 * Metric / Imperial Unit Conversion Helpers
 * Internal model always stores meters (m) and kilograms (kg).
 */

export const M_TO_FT = 3.280839895;
export const FT_TO_M = 0.3048;
export const M_TO_IN = 39.37007874;
export const IN_TO_M = 0.0254;
export const SQM_TO_SQFT = 10.7639104167;
export const KG_TO_LB = 2.20462262185;

export function isImperial(unitSystem) {
  return unitSystem === 'imperial';
}

export function formatLength(meters, unitSystem, decimals = 2) {
  if (isImperial(unitSystem)) {
    return `${(meters * M_TO_FT).toFixed(decimals)} ft`;
  }
  return `${meters.toFixed(decimals)} m`;
}

export function metersToRoofInput(meters, unitSystem) {
  return isImperial(unitSystem) ? meters * M_TO_FT : meters;
}

export function roofInputToMeters(val, unitSystem) {
  return isImperial(unitSystem) ? val * FT_TO_M : val;
}

export function metersToPanelInput(meters, unitSystem) {
  return isImperial(unitSystem) ? meters * M_TO_IN : meters;
}

export function panelInputToMeters(val, unitSystem) {
  return isImperial(unitSystem) ? val * IN_TO_M : val;
}

export function formatPanelDim(meters, unitSystem) {
  if (isImperial(unitSystem)) {
    return `${(meters * M_TO_IN).toFixed(1)}"`;
  }
  return `${meters.toFixed(2)}m`;
}

export function formatArea(sqm, unitSystem) {
  if (isImperial(unitSystem)) {
    return { value: (sqm * SQM_TO_SQFT).toFixed(1), unit: 'ft²' };
  }
  return { value: sqm.toFixed(1), unit: 'm²' };
}

export function formatWeight(kg, unitSystem) {
  if (isImperial(unitSystem)) {
    return `${Math.round(kg * KG_TO_LB)} lb`;
  }
  return `${Math.round(kg)} kg`;
}

export const GRID_STEPS = {
  metric: [
    { value: 0.05, label: '0.05 m' },
    { value: 0.1, label: '0.10 m' },
    { value: 0.25, label: '0.25 m' },
    { value: 0.5, label: '0.50 m' },
  ],
  imperial: [
    { value: 2 * IN_TO_M, label: '2 in' },
    { value: 6 * IN_TO_M, label: '6 in' },
    { value: 1 * FT_TO_M, label: '1 ft' },
    { value: 2 * FT_TO_M, label: '2 ft' },
  ],
};

export const PANEL_PRESETS = [
  { w: 1.134, h: 1.722, watt: 430, powerRange: '395–450 W', weight: 22 },
  { w: 1.134, h: 1.762, watt: 455, powerRange: '430–480 W', weight: 24 },
  { w: 1.134, h: 1.961, watt: 510, powerRange: '490–530 W', weight: 27 },
  { w: 1.134, h: 2.094, watt: 515, powerRange: '480–550 W', weight: 26 },
  { w: 1.134, h: 2.278, watt: 570, powerRange: '530–605 W', weight: 31 },
  { w: 1.134, h: 2.382, watt: 635, powerRange: '600–670 W', weight: 33 },
  { w: 1.134, h: 2.465, watt: 625, powerRange: '590–655 W', weight: 34 },
  { w: 1.303, h: 2.172, watt: 620, powerRange: '580–665 W', weight: 35 },
  { w: 1.303, h: 2.384, watt: 700, powerRange: '650–750 W', weight: 38 },
];

export function formatPresetLabel(p, unitSystem) {
  if (isImperial(unitSystem)) {
    const hIn = (p.h * M_TO_IN).toFixed(1);
    const wIn = (p.w * M_TO_IN).toFixed(1);
    const lb = Math.round(p.weight * KG_TO_LB);
    return `${hIn}×${wIn} in · ${p.powerRange} · ${lb} lb`;
  }
  return `${Math.round(p.h * 1000)}×${Math.round(p.w * 1000)} mm · ${p.powerRange} · ${p.weight} kg`;
}
