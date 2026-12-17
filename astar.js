import { MinHeap, haversineKm, reconstructPath } from './graph.js';

/**
 * Verifies edge-level admissibility condition: haversine(u, v) <= roadDistance(u, v).
 * By triangle inequality on the sphere, if every edge satisfies this, then
 * h(n) = haversine(n, goal) is both admissible and consistent for every goal.
 */
export function assertEdgeAdmissibility(graph, strict = true) {
  const violations = [];
  for (const edge of graph.getEdges()) {
    const u = graph.getNode(edge.from);
    const v = graph.getNode(edge.to);
    const straightKm = haversineKm(u.lat, u.lng, v.lat, v.lng);
    if (straightKm > edge.distanceKm + 1e-6) {
      violations.push({
        from: edge.from,
        to: edge.to,
        haversineKm: Number(straightKm.toFixed(3)),
        roadDistanceKm: edge.distanceKm
      });
    }
  }
  const ok = violations.length === 0;
  console.assert(
    ok,
    'A* admissibility violation: straight-line Haversine exceeds road distance on edge(s):',
    violations
  );
  if (!ok && strict) {
    const first = violations[0];
    throw new Error(
      `Heuristik tidak admissible pada edge ${first.from} -> ${first.to}: ` +
        `haversine ${first.haversineKm} km > jarak jalan ${first.roadDistanceKm} km.`
    );
  }
  return { admissible: ok, violations };
}

/**
 * Verifies node-to-goal admissibility: h(n) <= shortestRoadDistance(n, goal) + eps.
 */
export function assertHeuristicAdmissibleForPath(graph, goalId, gScoreMap, actualGoalDistKm) {
  const goalNode = graph.getNode(goalId);
  for (const [nodeId, gVal] of gScoreMap.entries()) {
    if (!Number.isFinite(gVal)) continue;
    const node = graph.getNode(nodeId);
    const hVal = haversineKm(node.lat, node.lng, goalNode.lat, goalNode.lng);
    // For nodes along or settled before goal, h(n) must not exceed remaining true shortest distance.
    // Specifically for start (g=0), h(start) <= actualGoalDistKm.
    if (nodeId === goalId) {
      console.assert(hVal <= 1e-6, `h(goal) must be 0, got ${hVal}`);
    }
    if (gVal === 0) {
      const valid = hVal <= actualGoalDistKm + 1e-6;
      console.assert(
        valid,
        `Heuristik A* tidak admissible: h(${nodeId})=${hVal.toFixed(3)} > jarak riil=${actualGoalDistKm.toFixed(3)}`
      );
      if (!valid) {
        throw new Error(
          `Heuristik A* tidak admissible pada ${nodeId}: h=${hVal.toFixed(3)} km > ${actualGoalDistKm.toFixed(3)} km.`
        );
      }
    }
  }
}

/**
 * A* Search algorithm using Haversine straight-line distance heuristic h(n).
 * f(n) = g(n) + h(n).
 */
export function runAStar(graph, startId, goalId, { assertAdmissible = true } = {}) {
  if (!graph.hasNode(startId)) {
    throw new Error(`Titik awal "${startId}" tidak ditemukan dalam graf.`);
  }
  if (!graph.hasNode(goalId)) {
    throw new Error(`Titik tujuan "${goalId}" tidak ditemukan dalam graf.`);
  }

  const admissibilityCheck = assertEdgeAdmissibility(graph, assertAdmissible);

  const goalNode = graph.getNode(goalId);
  const heuristic = (nodeId) => {
    const node = graph.getNode(nodeId);
    return haversineKm(node.lat, node.lng, goalNode.lat, goalNode.lng);
  };

  if (startId === goalId) {
    return {
      found: true,
      algorithm: 'astar',
      startId,
      goalId,
      path: [startId],
      segments: [],
      totalDistanceKm: 0,
      totalDurationMin: 0,
      exploredOrder: [startId],
      exploredCount: 1,
      admissible: admissibilityCheck.admissible,
      steps: [
        {
          step: 1,
          current: startId,
          g: 0,
          h: 0,
          f: 0,
          relaxedNeighbors: [],
          settled: [startId]
        }
      ]
    };
  }

  const gScore = new Map();
  const fScore = new Map();
  const previous = new Map();
  const settled = new Set();
  const exploredOrder = [];
  const steps = [];

  for (const node of graph.getNodes()) {
    gScore.set(node.id, Infinity);
    fScore.set(node.id, Infinity);
  }

  const startH = heuristic(startId);
  gScore.set(startId, 0);
  fScore.set(startId, startH);

  const pq = new MinHeap((a, b) => a.f - b.f || a.h - b.h);
  pq.push({ id: startId, g: 0, h: startH, f: startH });

  while (pq.size > 0) {
    const { id: current, g: currentG, h: currentH, f: currentF } = pq.pop();
    if (settled.has(current)) continue;

    settled.add(current);
    exploredOrder.push(current);

    const relaxedNeighbors = [];
    if (current === goalId) {
      steps.push({
        step: exploredOrder.length,
        current,
        g: Number(currentG.toFixed(3)),
        h: Number(currentH.toFixed(3)),
        f: Number(currentF.toFixed(3)),
        relaxedNeighbors,
        settled: Array.from(settled)
      });
      break;
    }

    for (const edge of graph.getNeighbors(current)) {
      if (settled.has(edge.to)) continue;
      const tentativeG = currentG + edge.distanceKm;
      if (tentativeG < gScore.get(edge.to)) {
        const hVal = heuristic(edge.to);
        const fVal = tentativeG + hVal;
        gScore.set(edge.to, tentativeG);
        fScore.set(edge.to, fVal);
        previous.set(edge.to, current);
        pq.push({ id: edge.to, g: tentativeG, h: hVal, f: fVal });
        relaxedNeighbors.push({
          id: edge.to,
          g: Number(tentativeG.toFixed(3)),
          h: Number(hVal.toFixed(3)),
          f: Number(fVal.toFixed(3))
        });
      }
    }

    steps.push({
      step: exploredOrder.length,
      current,
      g: Number(currentG.toFixed(3)),
      h: Number(currentH.toFixed(3)),
      f: Number(currentF.toFixed(3)),
      relaxedNeighbors,
      settled: Array.from(settled)
    });
  }

  if (!settled.has(goalId)) {
    return {
      found: false,
      algorithm: 'astar',
      startId,
      goalId,
      path: [],
      segments: [],
      totalDistanceKm: Infinity,
      totalDurationMin: Infinity,
      exploredOrder,
      exploredCount: exploredOrder.length,
      admissible: admissibilityCheck.admissible,
      steps
    };
  }

  const reconstructed = reconstructPath(graph, previous, startId, goalId);
  if (assertAdmissible) {
    assertHeuristicAdmissibleForPath(graph, goalId, gScore, reconstructed.totalDistanceKm);
  }

  return {
    found: true,
    algorithm: 'astar',
    startId,
    goalId,
    path: reconstructed.path,
    segments: reconstructed.segments,
    totalDistanceKm: reconstructed.totalDistanceKm,
    totalDurationMin: reconstructed.totalDurationMin,
    exploredOrder,
    exploredCount: exploredOrder.length,
    admissible: admissibilityCheck.admissible,
    steps
  };
}
