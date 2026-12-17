import { MinHeap, reconstructPath } from './graph.js';

/**
 * Dijkstra's Shortest Path algorithm on a WeightedGraph.
 * Returns path, totalDistanceKm, totalDurationMin, exploredOrder, exploredCount, steps, and segments.
 */
export function runDijkstra(graph, startId, goalId) {
  if (!graph.hasNode(startId)) {
    throw new Error(`Titik awal "${startId}" tidak ditemukan dalam graf.`);
  }
  if (!graph.hasNode(goalId)) {
    throw new Error(`Titik tujuan "${goalId}" tidak ditemukan dalam graf.`);
  }

  if (startId === goalId) {
    return {
      found: true,
      algorithm: 'dijkstra',
      startId,
      goalId,
      path: [startId],
      segments: [],
      totalDistanceKm: 0,
      totalDurationMin: 0,
      exploredOrder: [startId],
      exploredCount: 1,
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

  const dist = new Map();
  const previous = new Map();
  const settled = new Set();
  const exploredOrder = [];
  const steps = [];

  for (const node of graph.getNodes()) {
    dist.set(node.id, Infinity);
  }
  dist.set(startId, 0);

  const pq = new MinHeap((a, b) => a.g - b.g);
  pq.push({ id: startId, g: 0 });

  while (pq.size > 0) {
    const { id: current, g: currentG } = pq.pop();
    if (settled.has(current)) continue;

    settled.add(current);
    exploredOrder.push(current);

    const relaxedNeighbors = [];
    if (current === goalId) {
      steps.push({
        step: exploredOrder.length,
        current,
        g: Number(currentG.toFixed(3)),
        h: 0,
        f: Number(currentG.toFixed(3)),
        relaxedNeighbors,
        settled: Array.from(settled)
      });
      break;
    }

    for (const edge of graph.getNeighbors(current)) {
      if (settled.has(edge.to)) continue;
      const candidateG = currentG + edge.distanceKm;
      if (candidateG < dist.get(edge.to)) {
        dist.set(edge.to, candidateG);
        previous.set(edge.to, current);
        pq.push({ id: edge.to, g: candidateG });
        relaxedNeighbors.push({
          id: edge.to,
          g: Number(candidateG.toFixed(3)),
          h: 0,
          f: Number(candidateG.toFixed(3))
        });
      }
    }

    steps.push({
      step: exploredOrder.length,
      current,
      g: Number(currentG.toFixed(3)),
      h: 0,
      f: Number(currentG.toFixed(3)),
      relaxedNeighbors,
      settled: Array.from(settled)
    });
  }

  if (!settled.has(goalId)) {
    return {
      found: false,
      algorithm: 'dijkstra',
      startId,
      goalId,
      path: [],
      segments: [],
      totalDistanceKm: Infinity,
      totalDurationMin: Infinity,
      exploredOrder,
      exploredCount: exploredOrder.length,
      steps
    };
  }

  const reconstructed = reconstructPath(graph, previous, startId, goalId);
  return {
    found: true,
    algorithm: 'dijkstra',
    startId,
    goalId,
    path: reconstructed.path,
    segments: reconstructed.segments,
    totalDistanceKm: reconstructed.totalDistanceKm,
    totalDurationMin: reconstructed.totalDurationMin,
    exploredOrder,
    exploredCount: exploredOrder.length,
    steps
  };
}
