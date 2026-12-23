/**
 * Solar Panel Placement Optimization Engine
 *
 * Combines:
 *  1. Multi-angle roof edge alignment search
 *  2. Exact horizontal strip packing with binary-searched boundary fitting
 *  3. Vertical phase-shift sweep (for uniform Portrait / Landscape)
 *  4. 1D Strip Dynamic Programming (for Mixed Portrait + Landscape rows)
 *  5. Branch-and-Bound Backtracking for residual pocket filling & small-roof exact search
 */

import {
  polygonArea,
  polygonBBox,
  scanlineIntervals,
  intersectIntervals,
  isAABBInsideRoof,
} from './geometry.js';

/**
 * Fast AABB overlap check with gap in local (axis-aligned) space.
 */
function aabbOverlapWithGap(a, b, gap) {
  const g = Math.max(0, gap - 1e-4);
  return !(
    a.x + a.w + g <= b.x + 1e-5 ||
    b.x + b.w + g <= a.x + 1e-5 ||
    a.y + a.h + g <= b.y + 1e-5 ||
    b.y + b.h + g <= a.y + 1e-5
  );
}

/**
 * Compute candidate x-intervals for a horizontal strip [y, y + h] inside localPoly.
 */
function candidateStripIntervals(localPoly, y, h) {
  const top = scanlineIntervals(localPoly, y + 1e-4);
  if (top.length === 0) return [];
  const bot = scanlineIntervals(localPoly, y + h - 1e-4);
  if (bot.length === 0) return [];
  let intervals = intersectIntervals(top, bot);
  if (intervals.length === 0) return [];

  // Intersect at any polygon vertex y strictly inside (y, y + h) to handle concave notches
  for (const v of localPoly) {
    if (v.y > y + 1e-3 && v.y < y + h - 1e-3) {
      const mid = scanlineIntervals(localPoly, v.y);
      intervals = intersectIntervals(intervals, mid);
      if (intervals.length === 0) return [];
    }
  }
  return intervals;
}

/**
 * Exact strip packer: places the maximum number of (w x h) panels in horizontal strip [y, y+h]
 * respecting exact roof polygon containment + setback + inter-panel gap.
 * Centers each contiguous run within its exact valid horizontal span.
 */
function packStrip(localPoly, setback, y, w, h, gap, orientation) {
  const rawIntervals = candidateStripIntervals(localPoly, y, h);
  if (rawIntervals.length === 0) return [];

  const placed = [];
  const step = w + gap;

  for (const [xA, xB] of rawIntervals) {
    if (xB - xA < w - 1e-5) continue;

    let cursor = xA;
    const maxStart = xB - w;

    while (cursor <= maxStart + 1e-5) {
      // Find first valid x >= cursor inside [cursor, maxStart]
      const xValid = findFirstValidX(cursor, maxStart, y, w, h, localPoly, setback);
      if (xValid === null) break;

      // Refine exact leftmost valid x in [cursor, xValid] via binary search
      let lo = cursor;
      let hi = xValid;
      if (xValid > cursor + 1e-4) {
        for (let iter = 0; iter < 10; iter++) {
          const mid = 0.5 * (lo + hi);
          if (isAABBInsideRoof(mid, y, w, h, localPoly, setback)) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
      }
      const runStart = hi;

      // Greedily pack as many panels as fit contiguously starting from runStart
      const runXs = [];
      let x = runStart;
      while (x <= maxStart + 1e-5 && isAABBInsideRoof(x, y, w, h, localPoly, setback)) {
        runXs.push(x);
        x += step;
      }

      if (runXs.length === 0) {
        cursor = runStart + Math.max(0.05, w * 0.25);
        continue;
      }

      // Find exact rightmost valid x for the last panel so we can center the run nicely
      const lastX = runXs[runXs.length - 1];
      let rLo = lastX;
      let rHi = Math.min(maxStart, lastX + step);
      if (!isAABBInsideRoof(rHi, y, w, h, localPoly, setback)) {
        for (let iter = 0; iter < 10; iter++) {
          const mid = 0.5 * (rLo + rHi);
          if (isAABBInsideRoof(mid, y, w, h, localPoly, setback)) {
            rLo = mid;
          } else {
            rHi = mid;
          }
        }
      } else {
        rLo = rHi;
      }
      const slack = Math.max(0, rLo - lastX);
      const centerShift = slack * 0.5;

      // Verify centered shift (in rare concave cases, fall back to unshifted)
      let shiftValid = centerShift > 1e-4;
      if (shiftValid) {
        for (const rx of runXs) {
          if (!isAABBInsideRoof(rx + centerShift, y, w, h, localPoly, setback)) {
            shiftValid = false;
            break;
          }
        }
      }
      const appliedShift = shiftValid ? centerShift : 0;

      for (const rx of runXs) {
        placed.push({ x: rx + appliedShift, y, w, h, orientation });
      }

      cursor = rLo + step;
    }
  }

  return placed;
}

function findFirstValidX(start, maxStart, y, w, h, localPoly, setback) {
  if (isAABBInsideRoof(start, y, w, h, localPoly, setback)) return start;
  const probeStep = Math.min(0.15, w * 0.25);
  for (let x = start + probeStep; x <= maxStart + 1e-5; x += probeStep) {
    const clamped = Math.min(x, maxStart);
    if (isAABBInsideRoof(clamped, y, w, h, localPoly, setback)) return clamped;
    if (clamped >= maxStart) break;
  }
  return null;
}

/**
 * Strategy A: Uniform Orientation with Vertical Phase-Shift Sweep.
 */
function solveUniformRows(localPoly, bbox, setback, w, h, gap, orientation) {
  const dy = h + gap;
  const candidates = [];

  // 24 uniform phase shifts
  const numPhases = 24;
  for (let i = 0; i < numPhases; i++) {
    candidates.push((i / numPhases) * dy);
  }
  // Also include vertex-aligned phases
  for (const v of localPoly) {
    const p1 = (((v.y + setback - bbox.minY) % dy) + dy) % dy;
    const p2 = (((v.y - setback - h - bbox.minY) % dy) + dy) % dy;
    candidates.push(p1, p2);
  }

  let best = [];
  for (const oy of candidates) {
    const current = [];
    for (let y = bbox.minY + oy; y + h <= bbox.maxY + 1e-5; y += dy) {
      const row = packStrip(localPoly, setback, y, w, h, gap, orientation);
      for (const p of row) current.push(p);
    }
    if (current.length > best.length) {
      best = current;
    }
  }
  return best;
}

/**
 * Strategy B: Mixed Portrait + Landscape 1D Strip Dynamic Programming.
 */
function solveMixedDP(localPoly, bbox, setback, pW, pH, gap) {
  const lW = pH;
  const lH = pW;
  const spanY = bbox.maxY - bbox.minY;
  const minH = Math.min(pH, lH);
  if (spanY < minH - 1e-5) return [];

  // Discretize Y levels (fine resolution ~0.04m, capped at 200 levels for speed)
  const stepY = Math.max(0.04, spanY / 180);
  const ys = [];
  for (let y = bbox.minY; y <= bbox.maxY - minH + 1e-5; y += stepY) {
    ys.push(y);
  }
  // Add exact vertex-derived y positions
  for (const v of localPoly) {
    const cands = [
      v.y + setback,
      v.y - setback - pH,
      v.y - setback - lH,
    ];
    for (const cy of cands) {
      if (cy >= bbox.minY - 1e-4 && cy <= bbox.maxY - minH + 1e-4) {
        ys.push(cy);
      }
    }
  }
  ys.sort((a, b) => a - b);

  // Deduplicate close Y values (< 1.5 cm)
  const uniqueY = [];
  for (const y of ys) {
    if (uniqueY.length === 0 || y - uniqueY[uniqueY.length - 1] > 0.015) {
      uniqueY.push(y);
    }
  }

  const m = uniqueY.length;
  if (m === 0) return [];

  const rowsP = new Array(m);
  const rowsL = new Array(m);
  for (let i = 0; i < m; i++) {
    const y = uniqueY[i];
    rowsP[i] = y + pH <= bbox.maxY + 1e-4
      ? packStrip(localPoly, setback, y, pW, pH, gap, 'portrait')
      : [];
    rowsL[i] = y + lH <= bbox.maxY + 1e-4
      ? packStrip(localPoly, setback, y, lW, lH, gap, 'landscape')
      : [];
  }

  // Binary search helper for first index j with uniqueY[j] >= target
  function lowerBound(target) {
    let lo = 0;
    let hi = m;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (uniqueY[mid] < target - 1e-5) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  const dp = new Int32Array(m + 1);
  const choice = new Int8Array(m + 1); // 0 = skip, 1 = P, 2 = L
  const nextIdx = new Int32Array(m + 1);

  for (let i = m - 1; i >= 0; i--) {
    let bestVal = dp[i + 1];
    let bestChoice = 0;
    let bestNext = i + 1;

    if (rowsP[i].length > 0) {
      const nP = lowerBound(uniqueY[i] + pH + gap);
      const valP = rowsP[i].length + dp[nP];
      if (valP > bestVal) {
        bestVal = valP;
        bestChoice = 1;
        bestNext = nP;
      }
    }

    if (rowsL[i].length > 0) {
      const nL = lowerBound(uniqueY[i] + lH + gap);
      const valL = rowsL[i].length + dp[nL];
      if (valL > bestVal) {
        bestVal = valL;
        bestChoice = 2;
        bestNext = nL;
      }
    }

    dp[i] = bestVal;
    choice[i] = bestChoice;
    nextIdx[i] = bestNext;
  }

  // Reconstruct optimal rows
  const result = [];
  let i = 0;
  while (i < m) {
    if (choice[i] === 1) {
      for (const p of rowsP[i]) result.push(p);
      i = nextIdx[i];
    } else if (choice[i] === 2) {
      for (const p of rowsL[i]) result.push(p);
      i = nextIdx[i];
    } else {
      i++;
    }
  }
  return result;
}

/**
 * Strategy C: Branch-and-Bound Backtracking Residual Packer.
 * Finds additional panels (portrait and/or landscape) that fit in leftover pockets
 * around an existing layout without overlapping.
 */
function backtrackFillResiduals(
  basePanels,
  localPoly,
  bbox,
  setback,
  pW,
  pH,
  gap,
  allowPortrait,
  allowLandscape,
  deadlineMs
) {
  const candidates = [];
  const dims = [];
  if (allowPortrait) dims.push({ w: pW, h: pH, orientation: 'portrait' });
  if (allowLandscape) dims.push({ w: pH, h: pW, orientation: 'landscape' });

  const step = Math.max(0.12, Math.min(pW, pH) * 0.2);

  // Collect candidate placements from grid + anchored to existing panels
  const seenKey = new Set();
  function tryAddCandidate(x, y, w, h, orientation) {
    const key = `${Math.round(x * 20)},${Math.round(y * 20)},${orientation}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);

    if (!isAABBInsideRoof(x, y, w, h, localPoly, setback)) return;
    const cand = { x, y, w, h, orientation };
    for (const bp of basePanels) {
      if (aabbOverlapWithGap(cand, bp, gap)) return;
    }
    candidates.push(cand);
  }

  for (const { w, h, orientation } of dims) {
    // Anchor right/left/top/bottom of existing panels
    for (const bp of basePanels) {
      tryAddCandidate(bp.x + bp.w + gap, bp.y, w, h, orientation);
      tryAddCandidate(bp.x - w - gap, bp.y, w, h, orientation);
      tryAddCandidate(bp.x, bp.y + bp.h + gap, w, h, orientation);
      tryAddCandidate(bp.x, bp.y - h - gap, w, h, orientation);
      tryAddCandidate(bp.x + bp.w - w, bp.y + bp.h + gap, w, h, orientation);
      tryAddCandidate(bp.x + bp.w - w, bp.y - h - gap, w, h, orientation);
    }

    // Fine scan across bbox for pockets (e.g. triangle apex or corners)
    for (let y = bbox.minY; y + h <= bbox.maxY + 1e-4; y += step) {
      for (let x = bbox.minX; x + w <= bbox.maxX + 1e-4; x += step) {
        tryAddCandidate(x, y, w, h, orientation);
      }
    }
  }

  if (candidates.length === 0) return basePanels;

  // Deduplicate heavily overlapping candidates by keeping a compact non-redundant set
  // Sort candidates top-to-bottom, left-to-right for good branching order
  candidates.sort((a, b) => a.y - b.y || a.x - b.x);

  // Limit candidate pool for fast backtracking
  const pool = candidates.slice(0, 80);
  const n = pool.length;

  // Precompute conflict adjacency bitmasks / arrays
  const conflicts = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (aabbOverlapWithGap(pool[i], pool[j], gap)) {
        conflicts[i].push(j);
        conflicts[j].push(i);
      }
    }
  }

  // Recursive Maximum Independent Set via Branch-and-Bound Backtracking
  let bestPicked = [];
  const picked = [];
  const blocked = new Int32Array(n);
  let nodesVisited = 0;
  const maxNodes = 4000;

  function dfs(idx, availableCount) {
    if (picked.length > bestPicked.length) {
      bestPicked = picked.slice();
    }
    if (picked.length + availableCount <= bestPicked.length) return;
    if (idx >= n) return;
    nodesVisited++;
    if (nodesVisited > maxNodes || performance.now() > deadlineMs) return;

    // Skip already blocked candidates
    while (idx < n && blocked[idx] > 0) idx++;
    if (idx >= n) return;

    // Branch 1: Include candidate idx
    picked.push(idx);
    let newlyBlocked = 1; // idx itself
    blocked[idx]++;
    for (const c of conflicts[idx]) {
      if (c > idx) {
        if (blocked[c] === 0) newlyBlocked++;
        blocked[c]++;
      }
    }
    dfs(idx + 1, availableCount - newlyBlocked);

    // Backtrack
    for (const c of conflicts[idx]) {
      if (c > idx) blocked[c]--;
    }
    blocked[idx]--;
    picked.pop();

    // Branch 2: Exclude candidate idx
    dfs(idx + 1, availableCount - 1);
  }

  dfs(0, n);

  if (bestPicked.length === 0) return basePanels;
  return [...basePanels, ...bestPicked.map((idx) => pool[idx])];
}

/**
 * Main entry point: runs 0°/90° (Portrait & Landscape) optimization and returns panels in world coordinates.
 */
export function optimizeSolarPanels({
  roofPoly,
  setback = 0.3,
  panelW = 1.13,
  panelH = 1.72,
  gap = 0.02,
  orientationMode = 'mixed',
}) {
  const t0 = performance.now();
  if (!roofPoly || roofPoly.length < 3 || panelW <= 0 || panelH <= 0) {
    return { panels: [], count: 0, angle: 0, strategy: 'none', elapsedMs: 0 };
  }

  // Panels are strictly 0° (Portrait) and 90° (Landscape)
  const angle = 0;
  const deadline = performance.now() + 200;
  const localPoly = roofPoly;
  const bbox = polygonBBox(localPoly);

  let globalBest = {
    localPanels: [],
    angle: 0,
    strategy: 'none',
    score: -1,
  };

  const evaluateCandidate = (localPanels, strategy, mixedPenalty = 0) => {
    const score = localPanels.length * 100 - mixedPenalty;
    if (score > globalBest.score) {
      globalBest = { localPanels, angle, strategy, score };
    }
  };

  if (orientationMode === 'portrait' || orientationMode === 'auto' || orientationMode === 'mixed') {
    const pRows = solveUniformRows(localPoly, bbox, setback, panelW, panelH, gap, 'portrait');
    const pRefined = backtrackFillResiduals(
      pRows, localPoly, bbox, setback, panelW, panelH, gap,
      true, false, deadline
    );
    evaluateCandidate(pRefined, 'Portrait Rows + Backtrack', 0);
  }

  if (orientationMode === 'landscape' || orientationMode === 'auto' || orientationMode === 'mixed') {
    const lRows = solveUniformRows(localPoly, bbox, setback, panelH, panelW, gap, 'landscape');
    const lRefined = backtrackFillResiduals(
      lRows, localPoly, bbox, setback, panelW, panelH, gap,
      false, true, deadline
    );
    evaluateCandidate(lRefined, 'Landscape Rows + Backtrack', 0);
  }

  if (orientationMode === 'mixed') {
    const mixedDP = solveMixedDP(localPoly, bbox, setback, panelW, panelH, gap);
    const mixedRefined = backtrackFillResiduals(
      mixedDP, localPoly, bbox, setback, panelW, panelH, gap,
      true, true, deadline
    );
    // Slight tie-breaker penalty (0.5) so uniform wins if panel count is identical
    evaluateCandidate(mixedRefined, 'Mixed DP + Backtrack', 0.5);
  }

  const worldPanels = globalBest.localPanels.map((lp, idx) => ({
    id: `p_${Date.now()}_${idx}`,
    cx: lp.x + lp.w * 0.5,
    cy: lp.y + lp.h * 0.5,
    width: lp.w,
    height: lp.h,
    angle: 0,
    orientation: lp.orientation,
  }));

  return {
    panels: worldPanels,
    count: worldPanels.length,
    angle: 0,
    strategy: globalBest.strategy,
    elapsedMs: Math.round(performance.now() - t0),
    roofArea: polygonArea(roofPoly),
  };
}
