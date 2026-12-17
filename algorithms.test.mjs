import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildGraphFromData, haversineKm } from '../js/graph.js';
import { runDijkstra } from '../js/dijkstra.js';
import { runAStar, assertEdgeAdmissibility } from '../js/astar.js';
import { runTspNearestNeighbor, runTspBruteForce, MAX_BRUTE_FORCE_POINTS } from '../js/tsp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

async function loadTestGraph() {
  const locJson = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'data/locations.json'), 'utf8'));
  const distJson = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'data/distances.json'), 'utf8'));
  return {
    locations: locJson.locations,
    edges: distJson.edges,
    graph: buildGraphFromData(locJson.locations, distJson.edges)
  };
}

test('Graf Makassar memiliki 12-15 lokasi, bersifat jarang (sparse), dan terhubung kuat', async () => {
  const { locations, edges, graph } = await loadTestGraph();
  assert.ok(locations.length >= 12 && locations.length <= 15);
  const maxCompleteEdges = locations.length * (locations.length - 1);
  assert.ok(edges.length < maxCompleteEdges * 0.5, 'Graf harus jarang (<50% graf lengkap)');

  const admissibility = assertEdgeAdmissibility(graph, true);
  assert.equal(admissibility.admissible, true);
  assert.equal(admissibility.violations.length, 0);
});

test('Dijkstra dan A* menghasilkan jarak terpendek yang identik pada semua pasangan lokasi (225 pasang)', async () => {
  const { locations, graph } = await loadTestGraph();
  let pairCount = 0;

  for (const src of locations) {
    for (const dst of locations) {
      const dRes = runDijkstra(graph, src.id, dst.id);
      const aRes = runAStar(graph, src.id, dst.id, { assertAdmissible: true });

      assert.equal(dRes.found, true, `Dijkstra harus menemukan jalur ${src.id} -> ${dst.id}`);
      assert.equal(aRes.found, true, `A* harus menemukan jalur ${src.id} -> ${dst.id}`);

      const diff = Math.abs(dRes.totalDistanceKm - aRes.totalDistanceKm);
      assert.ok(
        diff < 1e-6,
        `Ketidakcocokan jarak ${src.id} -> ${dst.id}: Dijkstra=${dRes.totalDistanceKm}, A*=${aRes.totalDistanceKm}`
      );

      // Verify admissibility: straight-line Haversine <= actual shortest road path
      const straight = haversineKm(src.lat, src.lng, dst.lat, dst.lng);
      assert.ok(
        straight <= dRes.totalDistanceKm + 1e-6,
        `Admissibility gagal pada ${src.id} -> ${dst.id}: h=${straight} > road=${dRes.totalDistanceKm}`
      );

      pairCount++;
    }
  }

  assert.equal(pairCount, locations.length * locations.length);
});

test('A* memeriksa simpul <= Dijkstra dan rute lintas kota memiliki simpul perantara', async () => {
  const { graph } = await loadTestGraph();
  const dRes = runDijkstra(graph, 'trans-studio-mall', 'bandara-hasanuddin');
  const aRes = runAStar(graph, 'trans-studio-mall', 'bandara-hasanuddin');

  assert.equal(dRes.totalDistanceKm, aRes.totalDistanceKm);
  assert.ok(dRes.path.length > 2, 'Rute lintas kota harus melewati simpul perantara');
  assert.ok(
    aRes.exploredCount <= dRes.exploredCount,
    `A* (${aRes.exploredCount}) seharusnya memeriksa <= simpul dibanding Dijkstra (${dRes.exploredCount})`
  );
});

test('TSP Nearest Neighbor (searah & pulang-pergi) dan pembanding Brute Force (<= 7 titik)', async () => {
  const { graph } = await loadTestGraph();
  const start = 'pantai-losari';
  const stops = ['benteng-rotterdam', 'panakkukang', 'universitas-hasanuddin', 'pelabuhan-soekarno-hatta'];

  const nnOneWay = runTspNearestNeighbor(graph, start, stops, { roundTrip: false });
  const bfOneWay = runTspBruteForce(graph, start, stops, { roundTrip: false });

  assert.equal(nnOneWay.found, true);
  assert.equal(bfOneWay.found, true);
  assert.equal(nnOneWay.isOptimalGuaranteed, false);
  assert.equal(nnOneWay.visitOrder.length, 1 + stops.length);
  assert.ok(bfOneWay.totalDistanceKm <= nnOneWay.totalDistanceKm + 1e-6);

  const nnRoundTrip = runTspNearestNeighbor(graph, start, stops, { roundTrip: true });
  const bfRoundTrip = runTspBruteForce(graph, start, stops, { roundTrip: true });

  assert.equal(nnRoundTrip.visitOrder[0], start);
  assert.equal(nnRoundTrip.visitOrder[nnRoundTrip.visitOrder.length - 1], start);
  assert.ok(bfRoundTrip.totalDistanceKm <= nnRoundTrip.totalDistanceKm + 1e-6);

  // Exceeding MAX_BRUTE_FORCE_POINTS (7) should throw
  const tooManyStops = [
    'benteng-rotterdam',
    'panakkukang',
    'universitas-hasanuddin',
    'pelabuhan-soekarno-hatta',
    'pasar-sentral',
    'nipah-mall',
    'terminal-daya'
  ];
  assert.throws(
    () => runTspBruteForce(graph, start, tooManyStops),
    new RegExp(`${MAX_BRUTE_FORCE_POINTS}`)
  );
});
