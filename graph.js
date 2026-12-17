/**
 * Pure Graph data structure and geospatial helpers (no DOM dependencies).
 */

export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371.0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export class MinHeap {
  constructor(compareFn) {
    this.items = [];
    this.compare = compareFn || ((a, b) => a.priority - b.priority);
  }

  get size() {
    return this.items.length;
  }

  push(item) {
    this.items.push(item);
    this.#bubbleUp(this.items.length - 1);
  }

  pop() {
    if (this.items.length === 0) return null;
    const top = this.items[0];
    const end = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = end;
      this.#sinkDown(0);
    }
    return top;
  }

  #bubbleUp(idx) {
    const item = this.items[idx];
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      const parent = this.items[parentIdx];
      if (this.compare(item, parent) >= 0) break;
      this.items[idx] = parent;
      idx = parentIdx;
    }
    this.items[idx] = item;
  }

  #sinkDown(idx) {
    const length = this.items.length;
    const item = this.items[idx];
    while (true) {
      const leftIdx = idx * 2 + 1;
      const rightIdx = leftIdx + 1;
      let smallest = idx;
      if (leftIdx < length && this.compare(this.items[leftIdx], this.items[smallest]) < 0) {
        smallest = leftIdx;
      }
      if (rightIdx < length && this.compare(this.items[rightIdx], this.items[smallest]) < 0) {
        smallest = rightIdx;
      }
      if (smallest === idx) break;
      this.items[idx] = this.items[smallest];
      idx = smallest;
    }
    this.items[idx] = item;
  }
}

export class WeightedGraph {
  constructor() {
    /** @type {Map<string, object>} */
    this.nodes = new Map();
    /** @type {Map<string, Map<string, {to: string, distanceKm: number, durationMin: number, isManual: boolean}>>} */
    this.adjacency = new Map();
  }

  addNode(node) {
    if (!node || !node.id) {
      throw new Error('Node must have a valid id.');
    }
    this.nodes.set(node.id, { ...node });
    if (!this.adjacency.has(node.id)) {
      this.adjacency.set(node.id, new Map());
    }
  }

  hasNode(id) {
    return this.nodes.has(id);
  }

  getNode(id) {
    return this.nodes.get(id) || null;
  }

  getNodes() {
    return Array.from(this.nodes.values());
  }

  addEdge(fromId, toId, { distanceKm, durationMin = 0, isManual = false }) {
    if (!this.nodes.has(fromId) || !this.nodes.has(toId)) {
      throw new Error(`Cannot add edge ${fromId} -> ${toId}: missing node.`);
    }
    if (fromId === toId) return;
    if (!Number.isFinite(distanceKm) || distanceKm <= 0) {
      throw new Error(`Invalid distanceKm for edge ${fromId} -> ${toId}: ${distanceKm}`);
    }
    this.adjacency.get(fromId).set(toId, {
      to: toId,
      distanceKm: Number(distanceKm),
      durationMin: Number(durationMin) || 0,
      isManual: Boolean(isManual)
    });
  }

  getNeighbors(id) {
    const map = this.adjacency.get(id);
    return map ? Array.from(map.values()) : [];
  }

  getEdge(fromId, toId) {
    const map = this.adjacency.get(fromId);
    return map ? map.get(toId) || null : null;
  }

  getEdges() {
    const list = [];
    for (const [from, neighbors] of this.adjacency.entries()) {
      for (const edge of neighbors.values()) {
        list.push({ from, ...edge });
      }
    }
    return list;
  }
}

/**
 * Builds a WeightedGraph from locations list and sparse edges array.
 */
export function buildGraphFromData(locations, edges) {
  const graph = new WeightedGraph();
  for (const loc of locations) {
    graph.addNode(loc);
  }
  for (const edge of edges) {
    if (graph.hasNode(edge.from) && graph.hasNode(edge.to)) {
      graph.addEdge(edge.from, edge.to, {
        distanceKm: edge.distanceKm,
        durationMin: edge.durationMin,
        isManual: Boolean(edge.isManual)
      });
    }
  }
  return graph;
}

/**
 * Reconstructs path array and segment details from predecessor map.
 */
export function reconstructPath(graph, previous, startId, goalId) {
  const path = [];
  let current = goalId;
  while (current !== undefined && current !== null) {
    path.unshift(current);
    if (current === startId) break;
    current = previous.get(current);
  }
  if (path[0] !== startId) {
    return { path: [], segments: [], totalDistanceKm: Infinity, totalDurationMin: Infinity };
  }

  const segments = [];
  let totalDistanceKm = 0;
  let totalDurationMin = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const u = path[i];
    const v = path[i + 1];
    const edge = graph.getEdge(u, v);
    if (!edge) {
      throw new Error(`Broken path segment ${u} -> ${v}`);
    }
    totalDistanceKm += edge.distanceKm;
    totalDurationMin += edge.durationMin;
    segments.push({
      from: u,
      to: v,
      distanceKm: edge.distanceKm,
      durationMin: edge.durationMin,
      isManual: edge.isManual
    });
  }

  return {
    path,
    segments,
    totalDistanceKm: Number(totalDistanceKm.toFixed(3)),
    totalDurationMin: Number(totalDurationMin.toFixed(2))
  };
}
