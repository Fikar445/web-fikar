import { buildGraphFromData, haversineKm } from './graph.js';
import { runDijkstra } from './dijkstra.js';

const STORAGE_KEY = 'routeflow_makassar_custom_data_v1';

/**
 * Loads static JSON datasets and manages Location Data state + graph reconstruction.
 */
export class DataStore {
  constructor() {
    this.baseLocations = [];
    this.baseEdges = [];
    this.baseGeometries = {};
    this.metadata = {};
    this.locations = [];
    this.edges = [];
    this.geometries = {};
    this.hasCustomEdits = false;
  }

  async init() {
    const [locRes, distRes, geomRes] = await Promise.all([
      fetch('./data/locations.json'),
      fetch('./data/distances.json'),
      fetch('./data/geometry.json')
    ]);

    if (!locRes.ok || !distRes.ok || !geomRes.ok) {
      throw new Error('Gagal memuat berkas data statis JSON (locations/distances/geometry).');
    }

    const [locJson, distJson, geomJson] = await Promise.all([
      locRes.json(),
      distRes.json(),
      geomRes.json()
    ]);

    this.baseLocations = locJson.locations;
    this.baseEdges = distJson.edges;
    this.baseGeometries = geomJson.routes || {};
    this.metadata = {
      coordinateSource: locJson.metadata?.coordinateSource || 'OpenStreetMap Nominatim',
      distanceSource: distJson.metadata?.source || 'OpenStreetMap contributors via OSRM',
      fetchedAt: distJson.metadata?.fetchedAt || locJson.metadata?.fetchedAt || '2026-12-17',
      kNeighbors: distJson.metadata?.kNeighbors || 3
    };

    this.#loadFromStorageOrBase();
  }

  #loadFromStorageOrBase() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.locations) && Array.isArray(parsed.edges)) {
          this.locations = parsed.locations;
          this.edges = parsed.edges;
          this.geometries = { ...this.baseGeometries, ...(parsed.customGeometries || {}) };
          this.hasCustomEdits = true;
          return;
        }
      }
    } catch {
      // Ignore corrupt storage and fall back to pristine static dataset
    }
    this.locations = structuredClone(this.baseLocations);
    this.edges = structuredClone(this.baseEdges);
    this.geometries = { ...this.baseGeometries };
    this.hasCustomEdits = false;
  }

  #persist() {
    try {
      const customGeometries = {};
      for (const [k, v] of Object.entries(this.geometries)) {
        if (!this.baseGeometries[k]) {
          customGeometries[k] = v;
        }
      }
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          locations: this.locations,
          edges: this.edges,
          customGeometries
        })
      );
      this.hasCustomEdits = true;
    } catch {
      // Ignore storage quota errors
    }
  }

  resetToBase() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
    this.#loadFromStorageOrBase();
  }

  getGraph() {
    return buildGraphFromData(this.locations, this.edges);
  }

  getLocationById(id) {
    return this.locations.find((l) => l.id === id) || null;
  }

  getEdgesForNode(id) {
    return this.edges.filter((e) => e.from === id);
  }

  getRouteGeometry(fromId, toId) {
    const key = `${fromId}__${toId}`;
    const entry = this.geometries[key];
    if (entry && Array.isArray(entry.coordinates) && entry.coordinates.length >= 2) {
      return entry.coordinates;
    }
    const fromLoc = this.getLocationById(fromId);
    const toLoc = this.getLocationById(toId);
    if (fromLoc && toLoc) {
      return [
        [fromLoc.lat, fromLoc.lng],
        [toLoc.lat, toLoc.lng]
      ];
    }
    return [];
  }

  /**
   * Computes real network statistics directly from the sparse graph and all-pairs shortest paths.
   */
  computeNetworkStats() {
    const graph = this.getGraph();
    const nodes = graph.getNodes();
    const edges = graph.getEdges();

    let shortestCorridorKm = Infinity;
    for (const e of edges) {
      if (e.distanceKm < shortestCorridorKm) shortestCorridorKm = e.distanceKm;
    }

    let pairCount = 0;
    let totalShortestDistKm = 0;
    let totalShortestDurationMin = 0;

    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const res = runDijkstra(graph, nodes[i].id, nodes[j].id);
        if (res.found) {
          pairCount++;
          totalShortestDistKm += res.totalDistanceKm;
          totalShortestDurationMin += res.totalDurationMin;
        }
      }
    }

    return {
      totalLocations: nodes.length,
      totalEdges: edges.length,
      shortestCorridorKm: Number.isFinite(shortestCorridorKm) ? shortestCorridorKm : 0,
      avgShortestDistanceKm:
        pairCount > 0 ? Number((totalShortestDistKm / pairCount).toFixed(2)) : 0,
      avgDurationMin:
        pairCount > 0 ? Number((totalShortestDurationMin / pairCount).toFixed(1)) : 0,
      pairCount
    };
  }

  /**
   * Adds a new manual location and bidirectional edges to chosen neighbors.
   */
  addLocation(locationInput, neighborLinks) {
    const slug = locationInput.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    let id = slug || `lokasi-${Date.now()}`;
    if (this.getLocationById(id)) {
      id = `${id}-${Date.now().toString().slice(-4)}`;
    }

    const newLoc = {
      id,
      name: locationInput.name.trim(),
      shortName: (locationInput.shortName || locationInput.name).trim(),
      category: locationInput.category || 'Data Manual',
      address: (locationInput.address || 'Kota Makassar').trim(),
      lat: Number(locationInput.lat),
      lng: Number(locationInput.lng),
      osmRef: locationInput.osmRef || 'manual',
      source: locationInput.source || 'Data manual',
      isManual: locationInput.isManual !== undefined ? Boolean(locationInput.isManual) : true
    };

    if (!neighborLinks || neighborLinks.length === 0) {
      throw new Error('Minimal pilih 1 tetangga terdekat dan masukkan jaraknya.');
    }

    for (const link of neighborLinks) {
      const target = this.getLocationById(link.neighborId);
      if (!target) {
        throw new Error(`Tetangga "${link.neighborId}" tidak ditemukan.`);
      }
      const straight = haversineKm(newLoc.lat, newLoc.lng, target.lat, target.lng);
      if (!Number.isFinite(link.distanceKm) || link.distanceKm <= 0) {
        throw new Error(`Jarak ke ${target.name} harus lebih besar dari 0 km.`);
      }
      if (link.distanceKm + 1e-6 < straight) {
        throw new Error(
          `Jarak ke ${target.name} (${link.distanceKm} km) tidak boleh lebih kecil dari jarak garis lurus Haversine (${straight.toFixed(3)} km) agar heuristik A* tetap admissible.`
        );
      }
    }

    this.locations.push(newLoc);
    for (const link of neighborLinks) {
      const target = this.getLocationById(link.neighborId);
      const distKm = Number(Number(link.distanceKm).toFixed(3));
      const durMin =
        Number.isFinite(link.durationMin) && link.durationMin > 0
          ? Number(Number(link.durationMin).toFixed(2))
          : Number(((distKm / 30) * 60).toFixed(2));
      const straight = Number(haversineKm(newLoc.lat, newLoc.lng, target.lat, target.lng).toFixed(3));
      const isLinkManual = link.isManual !== undefined ? Boolean(link.isManual) : true;

      this.edges.push(
        {
          from: newLoc.id,
          to: target.id,
          distanceKm: distKm,
          durationMin: durMin,
          haversineKm: straight,
          isManual: isLinkManual
        },
        {
          from: target.id,
          to: newLoc.id,
          distanceKm: distKm,
          durationMin: durMin,
          haversineKm: straight,
          isManual: isLinkManual
        }
      );

      if (Array.isArray(link.geometryForward) && link.geometryForward.length >= 2) {
        this.geometries[`${newLoc.id}__${target.id}`] = {
          from: newLoc.id,
          to: target.id,
          distanceKm: distKm,
          durationMin: durMin,
          coordinates: link.geometryForward
        };
        this.geometries[`${target.id}__${newLoc.id}`] = {
          from: target.id,
          to: newLoc.id,
          distanceKm: distKm,
          durationMin: durMin,
          coordinates: [...link.geometryForward].reverse()
        };
      }
    }

    this.#persist();
    return newLoc;
  }

  /**
   * Updates an existing location and optionally updates its outgoing/incoming neighbor links.
   */
  updateLocation(id, updates, neighborLinks = null) {
    const idx = this.locations.findIndex((l) => l.id === id);
    if (idx === -1) {
      throw new Error(`Lokasi "${id}" tidak ditemukan.`);
    }

    const updated = {
      ...this.locations[idx],
      name: updates.name !== undefined ? updates.name.trim() : this.locations[idx].name,
      shortName:
        updates.shortName !== undefined
          ? updates.shortName.trim()
          : this.locations[idx].shortName,
      category: updates.category ?? this.locations[idx].category,
      address: updates.address !== undefined ? updates.address.trim() : this.locations[idx].address,
      lat: updates.lat !== undefined ? Number(updates.lat) : this.locations[idx].lat,
      lng: updates.lng !== undefined ? Number(updates.lng) : this.locations[idx].lng,
      isManual: true,
      source: updates.source || 'Data manual (diedit)'
    };

    if (Array.isArray(neighborLinks) && neighborLinks.length > 0) {
      for (const link of neighborLinks) {
        const target = this.getLocationById(link.neighborId);
        if (!target) throw new Error(`Tetangga "${link.neighborId}" tidak ditemukan.`);
        const straight = haversineKm(updated.lat, updated.lng, target.lat, target.lng);
        if (link.distanceKm + 1e-6 < straight) {
          throw new Error(
            `Jarak ke ${target.name} (${link.distanceKm} km) lebih kecil dari jarak garis lurus (${straight.toFixed(3)} km).`
          );
        }
      }

      this.edges = this.edges.filter((e) => e.from !== id && e.to !== id);
      for (const link of neighborLinks) {
        const target = this.getLocationById(link.neighborId);
        const distKm = Number(Number(link.distanceKm).toFixed(3));
        const durMin =
          Number.isFinite(link.durationMin) && link.durationMin > 0
            ? Number(Number(link.durationMin).toFixed(2))
            : Number(((distKm / 30) * 60).toFixed(2));
        const straight = Number(
          haversineKm(updated.lat, updated.lng, target.lat, target.lng).toFixed(3)
        );
        this.edges.push(
          {
            from: updated.id,
            to: target.id,
            distanceKm: distKm,
            durationMin: durMin,
            haversineKm: straight,
            isManual: true
          },
          {
            from: target.id,
            to: updated.id,
            distanceKm: distKm,
            durationMin: durMin,
            haversineKm: straight,
            isManual: true
          }
        );
      }
    }

    this.locations[idx] = updated;
    this.#persist();
    return updated;
  }

  deleteLocation(id) {
    if (this.locations.length <= 3) {
      throw new Error('Minimal harus tersisa 3 lokasi agar graf tetap valid.');
    }
    const exists = this.getLocationById(id);
    if (!exists) throw new Error(`Lokasi "${id}" tidak ditemukan.`);
    this.locations = this.locations.filter((l) => l.id !== id);
    this.edges = this.edges.filter((e) => e.from !== id && e.to !== id);
    this.#persist();
  }
}
