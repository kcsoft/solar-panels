/**
 * 2D Computational Geometry Engine for SolarOpt
 * All coordinates are in meters (m).
 */

export const EPS = 1e-6;

export function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function mul(v, s) {
  return { x: v.x * s, y: v.y * s };
}

export function dot(a, b) {
  return a.x * b.x + a.y * b.y;
}

export function cross(a, b) {
  return a.x * b.y - a.y * b.x;
}

export function rotatePoint(p, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: p.x * c - p.y * s,
    y: p.x * s + p.y * c,
  };
}

export function rotatePolygon(poly, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return poly.map((p) => ({
    x: p.x * c - p.y * s,
    y: p.x * s + p.y * c,
  }));
}

export function polygonSignedArea(poly) {
  let area = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

export function polygonArea(poly) {
  return Math.abs(polygonSignedArea(poly));
}

export function ensureCCW(poly) {
  // In SVG screen coords (Y down), positive signed area is visually clockwise,
  // negative is visually CCW. We normalize to positive signed area consistently.
  if (polygonSignedArea(poly) < 0) {
    return [...poly].reverse();
  }
  return [...poly];
}

export function polygonCentroid(poly) {
  const n = poly.length;
  let signedArea = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const f = a.x * b.y - b.x * a.y;
    signedArea += f;
    cx += (a.x + b.x) * f;
    cy += (a.y + b.y) * f;
  }
  signedArea *= 0.5;
  if (Math.abs(signedArea) < EPS) {
    let sx = 0, sy = 0;
    for (const p of poly) { sx += p.x; sy += p.y; }
    return { x: sx / n, y: sy / n };
  }
  return { x: cx / (6 * signedArea), y: cy / (6 * signedArea) };
}

export function polygonBBox(poly) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

function orient(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a, b, p) {
  return (
    p.x >= Math.min(a.x, b.x) - EPS &&
    p.x <= Math.max(a.x, b.x) + EPS &&
    p.y >= Math.min(a.y, b.y) - EPS &&
    p.y <= Math.max(a.y, b.y) + EPS
  );
}

/**
 * Returns true if segments (a1,a2) and (b1,b2) intersect (including touching).
 */
export function segmentsIntersect(a1, a2, b1, b2) {
  const o1 = orient(a1, a2, b1);
  const o2 = orient(a1, a2, b2);
  const o3 = orient(b1, b2, a1);
  const o4 = orient(b1, b2, a2);

  if (((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS)) &&
      ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))) {
    return true;
  }
  if (Math.abs(o1) <= EPS && onSegment(a1, a2, b1)) return true;
  if (Math.abs(o2) <= EPS && onSegment(a1, a2, b2)) return true;
  if (Math.abs(o3) <= EPS && onSegment(b1, b2, a1)) return true;
  if (Math.abs(o4) <= EPS && onSegment(b1, b2, a2)) return true;
  return false;
}

/**
 * Strict segment crossing (ignores shared endpoints or collinear boundary touch).
 */
export function segmentsStrictlyIntersect(a1, a2, b1, b2) {
  const o1 = orient(a1, a2, b1);
  const o2 = orient(a1, a2, b2);
  const o3 = orient(b1, b2, a1);
  const o4 = orient(b1, b2, a2);
  return (
    ((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS)) &&
    ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))
  );
}

/**
 * Validates that a polygon has >= 3 vertices, non-zero area, and no self-intersections.
 */
export function isSimplePolygon(poly) {
  const n = poly.length;
  if (n < 3) return false;
  if (polygonArea(poly) < 0.05) return false;

  for (let i = 0; i < n; i++) {
    const a1 = poly[i];
    const a2 = poly[(i + 1) % n];
    if (dist(a1, a2) < 0.05) return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // adjacent wrap-around
      const b1 = poly[j];
      const b2 = poly[(j + 1) % n];
      if (segmentsIntersect(a1, a2, b1, b2)) return false;
    }
  }
  return true;
}

/**
 * Point-in-polygon test (ray casting + boundary inclusion).
 */
export function pointInPolygon(pt, poly) {
  const n = poly.length;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (pointToSegmentDist(pt, a, b) <= 1e-5) return true;
    const intersect =
      a.y > pt.y !== b.y > pt.y &&
      pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointToSegmentDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return dist(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

export function segmentToSegmentDist(a1, a2, b1, b2) {
  if (segmentsIntersect(a1, a2, b1, b2)) return 0;
  return Math.min(
    pointToSegmentDist(a1, b1, b2),
    pointToSegmentDist(a2, b1, b2),
    pointToSegmentDist(b1, a1, a2),
    pointToSegmentDist(b2, a1, a2)
  );
}

/**
 * Returns the 4 corners of a solar panel { cx, cy, width, height, angle }.
 */
export function getPanelCorners(panel) {
  const hw = panel.width * 0.5;
  const hh = panel.height * 0.5;
  const c = Math.cos(panel.angle || 0);
  const s = Math.sin(panel.angle || 0);
  const dxw = hw * c;
  const dyw = hw * s;
  const dxh = -hh * s;
  const dyh = hh * c;
  return [
    { x: panel.cx - dxw - dxh, y: panel.cy - dyw - dyh },
    { x: panel.cx + dxw - dxh, y: panel.cy + dyw - dyh },
    { x: panel.cx + dxw + dxh, y: panel.cy + dyw + dyh },
    { x: panel.cx - dxw + dxh, y: panel.cy - dyw + dyh },
  ];
}

/**
 * Checks if a convex 4-corner rectangle lies completely inside a (possibly concave) polygon.
 */
export function isRectInsidePolygon(corners, poly) {
  for (let i = 0; i < 4; i++) {
    if (!pointInPolygon(corners[i], poly)) return false;
  }
  const n = poly.length;
  for (let i = 0; i < 4; i++) {
    const r1 = corners[i];
    const r2 = corners[(i + 1) % 4];
    for (let j = 0; j < n; j++) {
      const p1 = poly[j];
      const p2 = poly[(j + 1) % n];
      if (segmentsStrictlyIntersect(r1, r2, p1, p2)) return false;
    }
  }
  // Also ensure no polygon vertex lies strictly inside the rectangle (concave notch case)
  for (let j = 0; j < n; j++) {
    if (pointStrictlyInConvexQuad(poly[j], corners)) return false;
  }
  return true;
}

function pointStrictlyInConvexQuad(pt, quad) {
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < 4; i++) {
    const o = orient(quad[i], quad[(i + 1) % 4], pt);
    if (o > 1e-5) pos++;
    else if (o < -1e-5) neg++;
    else return false;
  }
  return pos === 4 || neg === 4;
}

/**
 * Minimum distance from a rectangle's boundary to a polygon's boundary.
 */
export function minDistRectToPolygonBoundary(corners, poly) {
  let minD = Infinity;
  const n = poly.length;
  for (let i = 0; i < 4; i++) {
    const r1 = corners[i];
    const r2 = corners[(i + 1) % 4];
    for (let j = 0; j < n; j++) {
      const p1 = poly[j];
      const p2 = poly[(j + 1) % n];
      const d = segmentToSegmentDist(r1, r2, p1, p2);
      if (d < minD) minD = d;
      if (minD === 0) return 0;
    }
  }
  return minD;
}

/**
 * Exact check: is a solar panel completely inside roofPoly with at least `setback` meters
 * of clearance from every roof edge? Works for arbitrary concave polygons.
 */
export function isPanelInsideRoof(panel, roofPoly, setback = 0) {
  const corners = getPanelCorners(panel);
  if (!isRectInsidePolygon(corners, roofPoly)) return false;
  if (setback > 1e-5) {
    const d = minDistRectToPolygonBoundary(corners, roofPoly);
    if (d < setback - 1e-4) return false;
  }
  return true;
}

/**
 * Fast axis-aligned rectangle check inside rotated polygon with setback.
 */
export function isAABBInsideRoof(x, y, w, h, poly, setback = 0) {
  const corners = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  if (!isRectInsidePolygon(corners, poly)) return false;
  if (setback > 1e-5) {
    const d = minDistRectToPolygonBoundary(corners, poly);
    if (d < setback - 1e-4) return false;
  }
  return true;
}

/**
 * Separating Axis Theorem (SAT) overlap test for two oriented solar panels,
 * enforcing a minimum inter-panel gap (meters).
 */
export function panelsOverlap(p1, p2, gap = 0) {
  // Quick bounding circle rejection
  const r1 = 0.5 * Math.hypot(p1.width, p1.height);
  const r2 = 0.5 * Math.hypot(p2.width, p2.height);
  const dx = p2.cx - p1.cx;
  const dy = p2.cy - p1.cy;
  const maxDist = r1 + r2 + gap;
  if (dx * dx + dy * dy > maxDist * maxDist + 1e-4) return false;

  const inflate = Math.max(0, gap - 1e-4);
  const c1 = getPanelCorners({ ...p1, width: p1.width + inflate, height: p1.height + inflate });
  const c2 = getPanelCorners(p2);

  const axes = [
    edgeNormal(c1[0], c1[1]),
    edgeNormal(c1[1], c1[2]),
    edgeNormal(c2[0], c2[1]),
    edgeNormal(c2[1], c2[2]),
  ];

  for (const axis of axes) {
    const [min1, max1] = projectPolygon(c1, axis);
    const [min2, max2] = projectPolygon(c2, axis);
    if (max1 <= min2 + 1e-5 || max2 <= min1 + 1e-5) {
      return false; // Separating axis found
    }
  }
  return true;
}

function edgeNormal(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  return { x: -dy / l, y: dx / l };
}

function projectPolygon(pts, axis) {
  let min = Infinity;
  let max = -Infinity;
  for (const p of pts) {
    const v = p.x * axis.x + p.y * axis.y;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

/**
 * Computes a visual inward-offset polygon for the roof setback guide line.
 * Returns an array of points (or null if setback collapses the polygon).
 */
export function computeSetbackPolygon(rawPoly, setback) {
  if (!rawPoly || rawPoly.length < 3 || setback <= 1e-4) return null;
  const poly = ensureCCW(rawPoly);
  const n = poly.length;
  const offsetLines = [];

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < EPS) continue;
    // For positive signed area (Y down, visual CW), inward normal is (-dy/len, dx/len)
    const nx = -dy / len;
    const ny = dx / len;
    offsetLines.push({
      p1: { x: a.x + nx * setback, y: a.y + ny * setback },
      p2: { x: b.x + nx * setback, y: b.y + ny * setback },
      dir: { x: dx / len, y: dy / len },
    });
  }

  if (offsetLines.length < 3) return null;

  const result = [];
  const m = offsetLines.length;
  for (let i = 0; i < m; i++) {
    const l1 = offsetLines[(i - 1 + m) % m];
    const l2 = offsetLines[i];
    const inter = lineIntersection(l1.p1, l1.p2, l2.p1, l2.p2);
    if (inter) {
      result.push(inter);
    } else {
      result.push(l2.p1);
    }
  }

  // Verify the offset polygon didn't invert or collapse
  if (result.length < 3) return null;
  if (polygonSignedArea(result) <= 0.02) return null;
  if (!isSimplePolygon(result)) {
    // Fallback for extreme concave setback: filter out self-intersecting display cleanly
    return null;
  }
  return result;
}

function lineIntersection(p1, p2, p3, p4) {
  const denom = (p1.x - p2.x) * (p3.y - p4.y) - (p1.y - p2.y) * (p3.x - p4.x);
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((p1.x - p3.x) * (p3.y - p4.y) - (p1.y - p3.y) * (p3.x - p4.x)) / denom;
  return {
    x: p1.x + t * (p2.x - p1.x),
    y: p1.y + t * (p2.y - p1.y),
  };
}

/**
 * Scanline horizontal x-intervals inside `poly` at a given `y`.
 */
export function scanlineIntervals(poly, y) {
  const xs = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
      const t = (y - a.y) / (b.y - a.y);
      xs.push(a.x + t * (b.x - a.x));
    }
  }
  xs.sort((u, v) => u - v);
  const intervals = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i + 1] - xs[i] > 1e-5) {
      intervals.push([xs[i], xs[i + 1]]);
    }
  }
  return intervals;
}

/**
 * Intersect two sorted lists of 1D intervals [[a,b], ...].
 */
export function intersectIntervals(listA, listB) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < listA.length && j < listB.length) {
    const start = Math.max(listA[i][0], listB[j][0]);
    const end = Math.min(listA[i][1], listB[j][1]);
    if (end - start > 1e-5) {
      out.push([start, end]);
    }
    if (listA[i][1] < listB[j][1]) i++;
    else j++;
  }
  return out;
}
