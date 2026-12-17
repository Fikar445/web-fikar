import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');

const OSRM_BASE = 'https://router.project-osrm.org';
const K_NEIGHBORS = 3; // Each node connects to at least 3 nearest neighbors (yields 3-5 degree sparse graph after symmetrizing)

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371.0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'RouteFlow-Makassar-DataBuilder/1.0' }
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const data = await res.json();
  if (data.code !== 'Ok') {
    throw new Error(`OSRM error "${data.code}" for ${url}: ${data.message || ''}`);
  }
  return data;
}

async function main() {
  const locPath = path.join(DATA_DIR, 'locations.json');
  const locRaw = JSON.parse(await fs.readFile(locPath, 'utf8'));
  const locations = locRaw.locations;
  const n = locations.length;

  console.log(`Loaded ${n} locations from data/locations.json`);

  // 1. Call OSRM /table for full N x N real driving distances and durations
  const coordStr = locations.map((l) => `${l.lng},${l.lat}`).join(';');
  const tableUrl = `${OSRM_BASE}/table/v1/driving/${coordStr}?annotations=distance,duration`;
  console.log('Fetching OSRM distance & duration matrix...');
  const tableData = await fetchJson(tableUrl);

  const matrixKm = tableData.distances.map((row) =>
    row.map((meters) => (meters == null ? null : Number((meters / 1000).toFixed(3))))
  );
  const matrixMin = tableData.durations.map((row) =>
    row.map((sec) => (sec == null ? null : Number((sec / 60).toFixed(2))))
  );

  // Check snapped waypoints vs original coordinates for Haversine admissibility
  if (Array.isArray(tableData.sources)) {
    tableData.sources.forEach((wp, idx) => {
      const [sLng, sLat] = wp.location;
      const snapDelta = haversineKm(locations[idx].lat, locations[idx].lng, sLat, sLng);
      if (snapDelta > 0.25) {
        console.log(
          `  Note: ${locations[idx].name} snapped by OSRM ${snapDelta.toFixed(3)} km to road (${sLat.toFixed(6)}, ${sLng.toFixed(6)})`
        );
      }
    });
  }

  // 2. Build sparse k-NN undirected topology (symmetrized so graph is strongly connected)
  const adjacencySet = Array.from({ length: n }, () => new Set());
  for (let i = 0; i < n; i++) {
    const candidates = [];
    for (let j = 0; j < n; j++) {
      if (i === j || matrixKm[i][j] == null) continue;
      candidates.push({ j, dist: matrixKm[i][j] });
    }
    candidates.sort((a, b) => a.dist - b.dist);
    for (const c of candidates.slice(0, K_NEIGHBORS)) {
      adjacencySet[i].add(c.j);
      adjacencySet[c.j].add(i);
    }
  }

  // Ensure full connectivity using BFS; bridge components if needed
  const visited = new Set([0]);
  const queue = [0];
  while (queue.length > 0) {
    const u = queue.shift();
    for (const v of adjacencySet[u]) {
      if (!visited.has(v)) {
        visited.add(v);
        queue.push(v);
      }
    }
  }
  if (visited.size < n) {
    console.log(`Graph had disconnected component (${visited.size}/${n}), bridging...`);
    while (visited.size < n) {
      let bestU = -1;
      let bestV = -1;
      let bestDist = Infinity;
      for (const u of visited) {
        for (let v = 0; v < n; v++) {
          if (visited.has(v)) continue;
          if (matrixKm[u][v] < bestDist) {
            bestDist = matrixKm[u][v];
            bestU = u;
            bestV = v;
          }
        }
      }
      if (bestU === -1) break;
      adjacencySet[bestU].add(bestV);
      adjacencySet[bestV].add(bestU);
      const q2 = [bestV];
      visited.add(bestV);
      while (q2.length > 0) {
        const cur = q2.shift();
        for (const nxt of adjacencySet[cur]) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            q2.push(nxt);
          }
        }
      }
    }
  }

  // Print degree summary
  let edgeCount = 0;
  for (let i = 0; i < n; i++) {
    edgeCount += adjacencySet[i].size;
    console.log(`  Node ${locations[i].id}: degree ${adjacencySet[i].size}`);
  }
  console.log(`Total directed sparse edges: ${edgeCount} (${edgeCount / 2} road corridors)`);

  // 3. Fetch OSRM /route geometry, exact distance, and duration for each directed sparse edge
  const edges = [];
  const geometries = {};
  let admissibilityViolations = 0;

  for (let i = 0; i < n; i++) {
    const u = locations[i];
    const neighbors = [...adjacencySet[i]].sort((a, b) => a - b);
    for (const j of neighbors) {
      const v = locations[j];
      const key = `${u.id}__${v.id}`;
      const routeUrl = `${OSRM_BASE}/route/v1/driving/${u.lng},${u.lat};${v.lng},${v.lat}?overview=full&geometries=geojson`;
      const routeData = await fetchJson(routeUrl);
      const route = routeData.routes[0];

      const distKm = Number((route.distance / 1000).toFixed(3));
      const durationMin = Number((route.duration / 60).toFixed(2));
      const haversine = haversineKm(u.lat, u.lng, v.lat, v.lng);

      if (haversine > distKm + 1e-6) {
        admissibilityViolations++;
        console.warn(
          `  WARNING: haversine(${u.id}, ${v.id}) = ${haversine.toFixed(3)} km > road ${distKm.toFixed(3)} km`
        );
      }

      // Convert GeoJSON [lng, lat] to Leaflet [lat, lng]
      const latLngPath = route.geometry.coordinates.map(([lng, lat]) => [
        Number(lat.toFixed(6)),
        Number(lng.toFixed(6))
      ]);

      edges.push({
        from: u.id,
        to: v.id,
        distanceKm: distKm,
        durationMin,
        haversineKm: Number(haversine.toFixed(3))
      });

      geometries[key] = {
        from: u.id,
        to: v.id,
        distanceKm: distKm,
        durationMin,
        coordinates: latLngPath
      };

      await sleep(160);
    }
  }

  const fetchedAt = new Date().toISOString().slice(0, 10);
  const ids = locations.map((l) => l.id);

  const distancesOutput = {
    metadata: {
      source: 'OpenStreetMap contributors via OSRM (router.project-osrm.org)',
      fetchedAt,
      kNeighbors: K_NEIGHBORS,
      nodeCount: n,
      directedEdgeCount: edges.length,
      admissibilityViolations
    },
    nodeIds: ids,
    matrixKm,
    matrixMin,
    edges
  };

  const geometryOutput = {
    metadata: {
      source: 'OpenStreetMap contributors via OSRM /route/v1/driving',
      coordinateFormat: '[lat, lng]',
      fetchedAt
    },
    routes: geometries
  };

  await fs.writeFile(
    path.join(DATA_DIR, 'distances.json'),
    JSON.stringify(distancesOutput, null, 2),
    'utf8'
  );
  await fs.writeFile(
    path.join(DATA_DIR, 'geometry.json'),
    JSON.stringify(geometryOutput, null, 2),
    'utf8'
  );

  // Sync fetchedAt in locations.json
  locRaw.metadata.fetchedAt = fetchedAt;
  await fs.writeFile(locPath, JSON.stringify(locRaw, null, 2), 'utf8');

  console.log(`Saved data/distances.json and data/geometry.json (fetchedAt: ${fetchedAt})`);
  console.log(`Admissibility violations on direct sparse edges: ${admissibilityViolations}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
