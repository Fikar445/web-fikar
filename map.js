/**
 * Leaflet map rendering & route visualization module.
 * Uses OpenStreetMap tiles + pre-fetched OSRM road geometries from DataStore.
 */

const MAKASSAR_CENTER = [-5.135, 119.455];
const DEFAULT_ZOOM = 12;

export class RouteMapView {
  constructor(containerEl, dataStore, { showZoomControls = true } = {}) {
    this.containerEl = containerEl;
    this.dataStore = dataStore;
    this.map = null;
    this.networkLayer = null;
    this.routeLayer = null;
    this.markersLayer = null;
    this.showZoomControls = showZoomControls;
    this.#initMap();
  }

  #initMap() {
    if (typeof window.L === 'undefined') {
      this.containerEl.innerHTML =
        '<div class="state-box state-box-error"><p>Leaflet.js gagal dimuat. Periksa koneksi untuk memuat library peta dan tile OpenStreetMap.</p></div>';
      return;
    }

    this.map = window.L.map(this.containerEl, {
      center: MAKASSAR_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: false
    });

    window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(this.map);

    this.networkLayer = window.L.layerGroup().addTo(this.map);
    this.routeLayer = window.L.layerGroup().addTo(this.map);
    this.markersLayer = window.L.layerGroup().addTo(this.map);

    if (this.showZoomControls) {
      const parent = this.containerEl.parentElement;
      if (parent && !parent.querySelector('.map-custom-controls')) {
        const ctrl = document.createElement('div');
        ctrl.className = 'map-custom-controls';
        ctrl.innerHTML = `
          <button type="button" class="icon-btn" data-zoom="in" aria-label="Perbesar peta" data-tooltip="Zoom In">+</button>
          <button type="button" class="icon-btn" data-zoom="out" aria-label="Perkecil peta" data-tooltip="Zoom Out">-</button>
          <button type="button" class="icon-btn" data-zoom="fit" aria-label="Sesuaikan tampilan Makassar" data-tooltip="Reset Peta">&#9678;</button>
        `;
        ctrl.addEventListener('click', (e) => {
          const btn = e.target.closest('button');
          if (!btn || !this.map) return;
          const action = btn.dataset.zoom;
          if (action === 'in') this.map.zoomIn();
          if (action === 'out') this.map.zoomOut();
          if (action === 'fit') this.fitAllLocations();
        });
        parent.appendChild(ctrl);
      }
    }
  }

  invalidateSize() {
    if (this.map) {
      setTimeout(() => this.map.invalidateSize(), 60);
    }
  }

  destroy() {
    if (this.map) {
      this.map.remove();
      this.map = null;
    }
  }

  fitAllLocations() {
    if (!this.map) return;
    const locs = this.dataStore.locations;
    if (!locs.length) return;
    const bounds = window.L.latLngBounds(locs.map((l) => [l.lat, l.lng]));
    this.map.fitBounds(bounds, { padding: [36, 36] });
  }

  #createPinIcon(variantClass, label = '') {
    return window.L.divIcon({
      className: '',
      html: `<div class="rf-marker-pin ${variantClass}">${label}</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
      popupAnchor: [0, -14]
    });
  }

  /**
   * Draws the background sparse graph (all nodes & edges).
   */
  renderNetwork({ useRoadGeometry = true, highlightCategory = 'all', interactiveEdges = false } = {}) {
    if (!this.map) return;
    this.networkLayer.clearLayers();
    this.routeLayer.clearLayers();
    this.markersLayer.clearLayers();

    const graph = this.dataStore.getGraph();
    const seenCorridors = new Set();

    for (const edge of graph.getEdges()) {
      const corridorKey = [edge.from, edge.to].sort().join('__');
      if (seenCorridors.has(corridorKey)) continue;
      seenCorridors.add(corridorKey);

      const u = graph.getNode(edge.from);
      const v = graph.getNode(edge.to);
      const coords = useRoadGeometry
        ? this.dataStore.getRouteGeometry(edge.from, edge.to)
        : [
            [u.lat, u.lng],
            [v.lat, v.lng]
          ];

      const poly = window.L.polyline(coords, {
        color: '#94A3B8',
        weight: interactiveEdges ? 3 : 2,
        opacity: interactiveEdges ? 0.65 : 0.45,
        dashArray: useRoadGeometry ? null : '5 5'
      }).addTo(this.networkLayer);

      if (interactiveEdges) {
        poly.bindPopup(
          `<div style="min-width:190px">
            <strong>${u.shortName} &harr; ${v.shortName}</strong><br/>
            <span>Jarak jalan OSRM: <strong>${edge.distanceKm.toFixed(2)} km</strong></span><br/>
            <span>Estimasi durasi: <strong>${edge.durationMin.toFixed(1)} menit</strong></span><br/>
            <span style="color:#6B7280;font-size:11px">${edge.isManual ? 'Data manual' : 'OpenStreetMap via OSRM'}</span>
          </div>`
        );
      }
    }

    for (const loc of graph.getNodes()) {
      if (highlightCategory !== 'all' && highlightCategory !== 'Data manual' && loc.category !== highlightCategory) {
        continue;
      }
      if (highlightCategory === 'Data manual' && !loc.isManual) {
        continue;
      }

      const neighbors = graph.getNeighbors(loc.id);
      const neighborList = neighbors
        .map((n) => `${graph.getNode(n.to)?.shortName}: ${n.distanceKm.toFixed(2)} km`)
        .join('<br/>');

      const marker = window.L.marker([loc.lat, loc.lng], {
        icon: this.#createPinIcon('rf-marker-mid')
      }).addTo(this.markersLayer);

      marker.bindPopup(
        `<div style="min-width:210px">
          <strong>${loc.name}</strong><br/>
          <span style="color:#6B7280;font-size:12px">${loc.category} &middot; ${loc.isManual ? 'Data manual' : 'OSM/OSRM'}</span><br/>
          <div style="margin-top:6px;font-size:12px"><strong>Terhubung ke ${neighbors.length} titik:</strong><br/>${neighborList}</div>
        </div>`
      );
    }

    this.fitAllLocations();
  }

  /**
   * Renders a computed route (Dijkstra, A*, or TSP) with road geometry,
   * green start marker, red destination marker, and neutral intermediate nodes.
   */
  renderRoute(result, { showBackgroundGraph = true } = {}) {
    if (!this.map) return;
    if (showBackgroundGraph) {
      this.renderNetwork({ useRoadGeometry: true, interactiveEdges: false });
    } else {
      this.routeLayer.clearLayers();
      this.markersLayer.clearLayers();
    }

    if (!result || !result.found || !result.path || result.path.length === 0) return;

    const graph = this.dataStore.getGraph();
    const fullCoords = [];

    for (let i = 0; i < result.path.length - 1; i++) {
      const fromId = result.path[i];
      const toId = result.path[i + 1];
      const segCoords = this.dataStore.getRouteGeometry(fromId, toId);
      if (fullCoords.length === 0) {
        fullCoords.push(...segCoords);
      } else {
        fullCoords.push(...segCoords.slice(1));
      }
    }

    // Subtle solid base line beneath the animated dash polyline
    if (fullCoords.length >= 2) {
      window.L.polyline(fullCoords, {
        color: '#93C5FD',
        weight: 7,
        opacity: 0.45
      }).addTo(this.routeLayer);

      const animatedLine = window.L.polyline(fullCoords, {
        color: '#2563EB',
        weight: 4.5,
        opacity: 0.95,
        className: 'leaflet-route-animated'
      }).addTo(this.routeLayer);

      animatedLine.bindPopup(
        `<strong>Rute Terpilih</strong><br/>Total jarak: ${result.totalDistanceKm.toFixed(2)} km<br/>Estimasi waktu: ${result.totalDurationMin.toFixed(1)} menit`
      );
    }

    // Determine marker roles
    const startId = result.startId || result.path[0];
    const endId = result.roundTrip
      ? result.visitOrder?.[result.visitOrder.length - 2] || result.path[result.path.length - 1]
      : result.goalId || result.path[result.path.length - 1];

    const tspOrderIndex = new Map();
    if (Array.isArray(result.visitOrder)) {
      result.visitOrder.forEach((id, idx) => {
        if (idx === 0 || (result.roundTrip && idx === result.visitOrder.length - 1)) return;
        if (!tspOrderIndex.has(id)) tspOrderIndex.set(id, idx);
      });
    }

    const seenInPath = new Set(result.path);
    for (const nodeId of seenInPath) {
      const loc = graph.getNode(nodeId);
      if (!loc) continue;

      let variant = 'rf-marker-mid';
      let label = '';
      let roleText = 'Simpul Perantara';

      if (nodeId === startId) {
        variant = 'rf-marker-start';
        label = 'A';
        roleText = result.roundTrip ? 'Titik Awal & Akhir (Pulang-Pergi)' : 'Titik Awal';
      } else if (nodeId === endId && !result.roundTrip) {
        variant = 'rf-marker-end';
        label = 'T';
        roleText = 'Titik Tujuan';
      } else if (tspOrderIndex.has(nodeId)) {
        variant = nodeId === endId ? 'rf-marker-end' : 'rf-marker-mid';
        label = String(tspOrderIndex.get(nodeId));
        roleText = `Titik Antar #${tspOrderIndex.get(nodeId)}`;
      }

      const marker = window.L.marker([loc.lat, loc.lng], {
        icon: this.#createPinIcon(variant, label),
        zIndexOffset: nodeId === startId || nodeId === endId ? 600 : 300
      }).addTo(this.markersLayer);

      marker.bindPopup(
        `<strong>${loc.name}</strong><br/><span style="color:#6B7280;font-size:12px">${roleText}</span><br/><span style="font-size:12px">${loc.address}</span>`
      );
    }

    if (fullCoords.length >= 2) {
      this.map.fitBounds(window.L.latLngBounds(fullCoords), { padding: [46, 46] });
    }
  }

  /**
   * Renders a specific Algorithm Lab step on the map (explored nodes, current node, final path).
   */
  renderAlgorithmStep(result, stepIndex) {
    if (!this.map || !result) return;
    this.renderNetwork({ useRoadGeometry: true, interactiveEdges: false });

    const graph = this.dataStore.getGraph();
    const steps = result.steps || [];
    const currentStep = steps[stepIndex] || null;
    const isFinalStep = stepIndex >= steps.length - 1;

    if (result.algorithm === 'tsp-nn') {
      const visitedStops = [result.startId];
      for (let i = 0; i <= stepIndex && i < steps.length; i++) {
        visitedStops.push(steps[i].chosen);
      }
      visitedStops.forEach((id, idx) => {
        const loc = graph.getNode(id);
        if (!loc) return;
        const variant =
          idx === 0
            ? 'rf-marker-start'
            : currentStep && id === currentStep.chosen
              ? 'rf-marker-current'
              : 'rf-marker-explored';
        window.L.marker([loc.lat, loc.lng], {
          icon: this.#createPinIcon(variant, idx === 0 ? 'A' : String(idx)),
          zIndexOffset: 650
        })
          .bindPopup(`<strong>${loc.name}</strong><br/>Urutan TSP #${idx}`)
          .addTo(this.markersLayer);
      });

      if (isFinalStep && result.found && result.path?.length >= 2) {
        this.renderRoute(result, { showBackgroundGraph: true });
      }
      return;
    }

    if (currentStep) {
      const settledSet = new Set(currentStep.settled || []);
      for (const nodeId of settledSet) {
        if (nodeId === currentStep.current) continue;
        const loc = graph.getNode(nodeId);
        if (!loc) continue;
        window.L.marker([loc.lat, loc.lng], {
          icon: this.#createPinIcon('rf-marker-explored', ''),
          zIndexOffset: 400
        })
          .bindPopup(`<strong>${loc.name}</strong><br/>Status: Sudah diperiksa (settled)`)
          .addTo(this.markersLayer);
      }

      const curLoc = graph.getNode(currentStep.current);
      if (curLoc) {
        window.L.marker([curLoc.lat, curLoc.lng], {
          icon: this.#createPinIcon('rf-marker-current', String(currentStep.step)),
          zIndexOffset: 700
        })
          .bindPopup(
            `<strong>${curLoc.name}</strong><br/>Langkah #${currentStep.step}<br/>g(n) = ${currentStep.g} km`
          )
          .addTo(this.markersLayer);
      }
    }

    // Highlight start & goal
    const startLoc = graph.getNode(result.startId);
    const goalLoc = graph.getNode(result.goalId);
    if (startLoc) {
      window.L.marker([startLoc.lat, startLoc.lng], {
        icon: this.#createPinIcon('rf-marker-start', 'A'),
        zIndexOffset: 750
      }).addTo(this.markersLayer);
    }
    if (goalLoc) {
      window.L.marker([goalLoc.lat, goalLoc.lng], {
        icon: this.#createPinIcon('rf-marker-end', 'T'),
        zIndexOffset: 750
      }).addTo(this.markersLayer);
    }

    if (isFinalStep && result.found && result.path?.length >= 2) {
      const fullCoords = [];
      for (let i = 0; i < result.path.length - 1; i++) {
        const seg = this.dataStore.getRouteGeometry(result.path[i], result.path[i + 1]);
        if (fullCoords.length === 0) fullCoords.push(...seg);
        else fullCoords.push(...seg.slice(1));
      }
      if (fullCoords.length >= 2) {
        window.L.polyline(fullCoords, {
          color: '#2563EB',
          weight: 4.5,
          opacity: 0.95,
          className: 'leaflet-route-animated'
        }).addTo(this.routeLayer);
      }
    }
  }
}
