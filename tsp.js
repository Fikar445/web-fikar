import { runDijkstra } from './dijkstra.js';

export const MAX_BRUTE_FORCE_POINTS = 7;

/**
 * Computes pairwise shortest paths among all specified points using Dijkstra.
 */
function buildShortestPathLookup(graph, pointIds) {
  const uniqueIds = [...new Set(pointIds)];
  const lookup = new Map();

  for (const from of uniqueIds) {
    const row = new Map();
    for (const to of uniqueIds) {
      if (from === to) {
        row.set(to, {
          found: true,
          path: [from],
          segments: [],
          totalDistanceKm: 0,
          totalDurationMin: 0,
          exploredOrder: [from],
          exploredCount: 1
        });
      } else {
        row.set(to, runDijkstra(graph, from, to));
      }
    }
    lookup.set(from, row);
  }

  return lookup;
}

/**
 * Stitches a stop sequence [s0, s1, ..., sk] into full graph path, segments, and totals.
 */
function stitchVisitOrder(visitOrder, lookup) {
  const legs = [];
  const fullPath = [];
  const allSegments = [];
  const exploredOrder = [];
  let totalDistanceKm = 0;
  let totalDurationMin = 0;
  let totalExploredChecks = 0;

  for (let i = 0; i < visitOrder.length - 1; i++) {
    const from = visitOrder[i];
    const to = visitOrder[i + 1];
    const res = lookup.get(from)?.get(to);
    if (!res || !res.found) {
      return {
        found: false,
        visitOrder,
        path: [],
        segments: [],
        legs: [],
        totalDistanceKm: Infinity,
        totalDurationMin: Infinity,
        exploredOrder,
        exploredCount: totalExploredChecks
      };
    }

    totalDistanceKm += res.totalDistanceKm;
    totalDurationMin += res.totalDurationMin;
    totalExploredChecks += res.exploredCount;
    exploredOrder.push(...res.exploredOrder);

    if (fullPath.length === 0) {
      fullPath.push(...res.path);
    } else {
      fullPath.push(...res.path.slice(1));
    }
    allSegments.push(...res.segments);

    legs.push({
      from,
      to,
      path: res.path,
      distanceKm: res.totalDistanceKm,
      durationMin: res.totalDurationMin,
      exploredCount: res.exploredCount
    });
  }

  return {
    found: true,
    visitOrder,
    path: fullPath,
    segments: allSegments,
    legs,
    totalDistanceKm: Number(totalDistanceKm.toFixed(3)),
    totalDurationMin: Number(totalDurationMin.toFixed(2)),
    exploredOrder,
    exploredCount: totalExploredChecks
  };
}

/**
 * TSP Nearest Neighbor Heuristic.
 * Repeatedly chooses the unvisited stop with the shortest graph path distance.
 * Does NOT guarantee global optimality.
 */
export function runTspNearestNeighbor(graph, startId, stopIds = [], { roundTrip = false } = {}) {
  if (!graph.hasNode(startId)) {
    throw new Error(`Titik awal "${startId}" tidak ditemukan dalam graf.`);
  }

  const uniqueStops = [...new Set(stopIds.filter((id) => id && id !== startId))];
  for (const sid of uniqueStops) {
    if (!graph.hasNode(sid)) {
      throw new Error(`Titik antar "${sid}" tidak ditemukan dalam graf.`);
    }
  }

  if (uniqueStops.length === 0) {
    return {
      found: true,
      algorithm: 'tsp-nn',
      isOptimalGuaranteed: false,
      roundTrip,
      startId,
      visitOrder: roundTrip ? [startId, startId] : [startId],
      path: [startId],
      segments: [],
      legs: [],
      totalDistanceKm: 0,
      totalDurationMin: 0,
      exploredOrder: [startId],
      exploredCount: 1,
      steps: []
    };
  }

  const allPoints = [startId, ...uniqueStops];
  const lookup = buildShortestPathLookup(graph, allPoints);

  const unvisited = new Set(uniqueStops);
  const visitOrder = [startId];
  const decisionSteps = [];
  let current = startId;

  while (unvisited.size > 0) {
    let nearestId = null;
    let nearestDist = Infinity;
    const candidates = [];

    for (const candidateId of unvisited) {
      const res = lookup.get(current).get(candidateId);
      candidates.push({
        id: candidateId,
        distanceKm: res.found ? res.totalDistanceKm : Infinity
      });
      if (res.found && res.totalDistanceKm < nearestDist) {
        nearestDist = res.totalDistanceKm;
        nearestId = candidateId;
      }
    }

    if (nearestId === null) {
      return {
        found: false,
        algorithm: 'tsp-nn',
        isOptimalGuaranteed: false,
        roundTrip,
        startId,
        visitOrder,
        path: [],
        segments: [],
        legs: [],
        totalDistanceKm: Infinity,
        totalDurationMin: Infinity,
        exploredOrder: [],
        exploredCount: 0,
        steps: decisionSteps
      };
    }

    decisionSteps.push({
      step: decisionSteps.length + 1,
      current,
      chosen: nearestId,
      chosenDistanceKm: nearestDist,
      candidates: candidates.sort((a, b) => a.distanceKm - b.distanceKm)
    });

    unvisited.delete(nearestId);
    visitOrder.push(nearestId);
    current = nearestId;
  }

  if (roundTrip) {
    visitOrder.push(startId);
  }

  const stitched = stitchVisitOrder(visitOrder, lookup);
  return {
    ...stitched,
    algorithm: 'tsp-nn',
    isOptimalGuaranteed: false,
    roundTrip,
    startId,
    steps: decisionSteps
  };
}

/**
 * Exact Brute-Force TSP solver for comparison (maximum 7 total points: start + up to 6 stops).
 */
export function runTspBruteForce(graph, startId, stopIds = [], { roundTrip = false } = {}) {
  if (!graph.hasNode(startId)) {
    throw new Error(`Titik awal "${startId}" tidak ditemukan dalam graf.`);
  }

  const uniqueStops = [...new Set(stopIds.filter((id) => id && id !== startId))];
  const totalPoints = 1 + uniqueStops.length;
  if (totalPoints > MAX_BRUTE_FORCE_POINTS) {
    throw new Error(
      `Pembanding Brute Force dibatasi maksimal ${MAX_BRUTE_FORCE_POINTS} titik total ` +
        `(saat ini ${totalPoints} titik). Kurangi titik antar untuk menghitung solusi optimal eksak.`
    );
  }

  if (uniqueStops.length === 0) {
    return {
      found: true,
      algorithm: 'tsp-bruteforce',
      isOptimalGuaranteed: true,
      roundTrip,
      startId,
      visitOrder: roundTrip ? [startId, startId] : [startId],
      path: [startId],
      segments: [],
      legs: [],
      totalDistanceKm: 0,
      totalDurationMin: 0,
      permutationsChecked: 1
    };
  }

  const allPoints = [startId, ...uniqueStops];
  const lookup = buildShortestPathLookup(graph, allPoints);

  let bestOrder = null;
  let bestDistance = Infinity;
  let permutationsChecked = 0;

  const permute = (arr, startIdx) => {
    if (startIdx === arr.length) {
      permutationsChecked++;
      let distSum = 0;
      let prev = startId;
      for (const stop of arr) {
        const leg = lookup.get(prev).get(stop);
        if (!leg.found) return;
        distSum += leg.totalDistanceKm;
        if (distSum >= bestDistance) return; // branch & bound pruning without losing exact optimality
        prev = stop;
      }
      if (roundTrip) {
        const back = lookup.get(prev).get(startId);
        if (!back.found) return;
        distSum += back.totalDistanceKm;
      }
      if (distSum < bestDistance) {
        bestDistance = distSum;
        bestOrder = roundTrip ? [startId, ...arr, startId] : [startId, ...arr];
      }
      return;
    }

    for (let i = startIdx; i < arr.length; i++) {
      [arr[startIdx], arr[i]] = [arr[i], arr[startIdx]];
      permute(arr, startIdx + 1);
      [arr[startIdx], arr[i]] = [arr[i], arr[startIdx]];
    }
  };

  permute([...uniqueStops], 0);

  if (!bestOrder) {
    return {
      found: false,
      algorithm: 'tsp-bruteforce',
      isOptimalGuaranteed: true,
      roundTrip,
      startId,
      visitOrder: [],
      path: [],
      segments: [],
      legs: [],
      totalDistanceKm: Infinity,
      totalDurationMin: Infinity,
      permutationsChecked
    };
  }

  const stitched = stitchVisitOrder(bestOrder, lookup);
  return {
    ...stitched,
    algorithm: 'tsp-bruteforce',
    isOptimalGuaranteed: true,
    roundTrip,
    startId,
    permutationsChecked
  };
}
