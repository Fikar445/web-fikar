import { DataStore } from './data.js';
import { haversineKm } from './graph.js';
import { runDijkstra } from './dijkstra.js';
import { runAStar } from './astar.js';
import { runTspNearestNeighbor, runTspBruteForce, MAX_BRUTE_FORCE_POINTS } from './tsp.js';
import { RouteMapView } from './map.js';
import {
  escapeHtml,
  refreshIcons,
  showToast,
  openModal,
  closeModal,
  renderAttributionBar,
  renderRouteTimeline,
  renderMapLegend
} from './ui.js';

const ROUTES = {
  overview: { title: 'Overview', breadcrumb: 'Overview' },
  planner: { title: 'Route Planner', breadcrumb: 'Route Planner' },
  explorer: { title: 'Map Explorer', breadcrumb: 'Map Explorer' },
  lab: { title: 'Algorithm Lab', breadcrumb: 'Algorithm Lab' },
  locations: { title: 'Location Data', breadcrumb: 'Location Data' },
  about: { title: 'About Project', breadcrumb: 'About Project' }
};

class RouteFlowApp {
  constructor() {
    this.dataStore = new DataStore();
    this.activeMaps = [];
    this.labPlaybackTimer = null;

    this.state = {
      route: 'overview',
      theme: localStorage.getItem('routeflow_theme') || 'light',
      sidebarCollapsed: localStorage.getItem('routeflow_sidebar_collapsed') === '1',
      routesCalculatedSim: Number(sessionStorage.getItem('routeflow_routes_calc') || '1'),
      lastResult: null,
      plannerForm: {
        startId: 'pantai-losari',
        goalId: 'universitas-hasanuddin',
        algorithm: 'dijkstra',
        roundTrip: false,
        stopIds: ['benteng-rotterdam', 'panakkukang', 'nipah-mall', 'universitas-hasanuddin']
      },
      plannerState: 'ready', // 'ready' | 'loading' | 'empty' | 'error'
      plannerError: '',
      explorerFilter: 'all',
      explorerRoadGeom: true,
      lab: {
        startId: 'trans-studio-mall',
        goalId: 'bandara-hasanuddin',
        algorithm: 'astar',
        mode: 'single', // 'single' | 'compare'
        result: null,
        compareDijkstra: null,
        compareAStar: null,
        stepIndex: 0,
        playing: false
      },
      locationsTable: {
        query: '',
        filter: 'all',
        page: 1,
        pageSize: 8
      }
    };
  }

  async init() {
    this.#applyTheme(this.state.theme);
    this.#applySidebarState();
    this.#bindGlobalShellEvents();

    try {
      await this.dataStore.init();
      // Compute initial real route for Overview summary & Route Planner default
      const graph = this.dataStore.getGraph();
      this.state.lastResult = runDijkstra(
        graph,
        this.state.plannerForm.startId,
        this.state.plannerForm.goalId
      );
      this.state.lab.result = runAStar(graph, this.state.lab.startId, this.state.lab.goalId);
      this.state.lab.stepIndex = 0;

      window.addEventListener('hashchange', () => this.#handleHashChange());
      this.#handleHashChange();
    } catch (err) {
      const container = document.getElementById('page-content');
      container.innerHTML = `
        <div class="state-box state-box-error">
          <div class="state-icon"><i data-lucide="alert-triangle"></i></div>
          <h3>Gagal Memuat Aplikasi</h3>
          <p>${escapeHtml(err.message)}</p>
        </div>
      `;
      refreshIcons(container);
    }
  }

  #bindGlobalShellEvents() {
    const shell = document.getElementById('app-shell');
    const collapseBtn = document.getElementById('sidebar-collapse-btn');
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    const backdrop = document.getElementById('sidebar-backdrop');
    const themeBtn = document.getElementById('theme-toggle-btn');
    const modalCloseBtn = document.getElementById('modal-close-btn');
    const modalRoot = document.getElementById('modal-root');

    collapseBtn?.addEventListener('click', () => {
      this.state.sidebarCollapsed = !this.state.sidebarCollapsed;
      localStorage.setItem('routeflow_sidebar_collapsed', this.state.sidebarCollapsed ? '1' : '0');
      this.#applySidebarState();
      setTimeout(() => this.activeMaps.forEach((m) => m.invalidateSize()), 220);
    });

    mobileMenuBtn?.addEventListener('click', () => {
      shell.classList.toggle('mobile-sidebar-open');
    });

    backdrop?.addEventListener('click', () => {
      shell.classList.remove('mobile-sidebar-open');
    });

    themeBtn?.addEventListener('click', () => {
      this.state.theme = this.state.theme === 'light' ? 'dark' : 'light';
      localStorage.setItem('routeflow_theme', this.state.theme);
      this.#applyTheme(this.state.theme);
    });

    modalCloseBtn?.addEventListener('click', closeModal);
    modalRoot?.addEventListener('click', (e) => {
      if (e.target === modalRoot) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });

    document.querySelectorAll('.sidebar-nav .nav-item').forEach((link) => {
      link.addEventListener('click', () => {
        shell.classList.remove('mobile-sidebar-open');
      });
    });
  }

  #applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const themeBtn = document.getElementById('theme-toggle-btn');
    if (themeBtn) {
      themeBtn.innerHTML = `<i data-lucide="${theme === 'dark' ? 'sun' : 'moon'}"></i>`;
      themeBtn.setAttribute(
        'data-tooltip',
        theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'
      );
      refreshIcons(themeBtn);
    }
  }

  #applySidebarState() {
    const shell = document.getElementById('app-shell');
    const collapseBtn = document.getElementById('sidebar-collapse-btn');
    shell.classList.toggle('sidebar-collapsed', this.state.sidebarCollapsed);
    if (collapseBtn) {
      collapseBtn.innerHTML = `<i data-lucide="${
        this.state.sidebarCollapsed ? 'panel-left-open' : 'panel-left-close'
      }"></i>`;
      collapseBtn.setAttribute(
        'data-tooltip',
        this.state.sidebarCollapsed ? 'Perluas Sidebar' : 'Ciutkan Sidebar'
      );
      refreshIcons(collapseBtn);
    }
  }

  #handleHashChange() {
    const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
    const route = ROUTES[rawHash] ? rawHash : 'overview';
    if (!window.location.hash || !ROUTES[rawHash]) {
      window.history.replaceState(null, '', `#/${route}`);
    }
    this.state.route = route;

    // Update active nav & topbar
    document.querySelectorAll('.sidebar-nav .nav-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.route === route);
    });
    const meta = ROUTES[route];
    document.getElementById('breadcrumb-current').textContent = meta.breadcrumb;
    document.getElementById('topbar-page-title').textContent = meta.title;

    this.#cleanupActivePage();
    const toastContainer = document.getElementById('toast-container');
    if (toastContainer) toastContainer.innerHTML = '';
    this.renderCurrentPage();
  }

  #cleanupActivePage() {
    if (this.labPlaybackTimer) {
      clearInterval(this.labPlaybackTimer);
      this.labPlaybackTimer = null;
      this.state.lab.playing = false;
    }
    for (const m of this.activeMaps) {
      m.destroy();
    }
    this.activeMaps = [];
  }

  renderCurrentPage() {
    const container = document.getElementById('page-content');
    container.innerHTML = '';

    switch (this.state.route) {
      case 'overview':
        this.#renderOverview(container);
        break;
      case 'planner':
        this.#renderPlanner(container);
        break;
      case 'explorer':
        this.#renderExplorer(container);
        break;
      case 'lab':
        this.#renderLab(container);
        break;
      case 'locations':
        this.#renderLocations(container);
        break;
      case 'about':
        this.#renderAbout(container);
        break;
      default:
        this.#renderOverview(container);
    }
    refreshIcons(container);
  }

  // =========================================================================
  // 1. OVERVIEW PAGE
  // =========================================================================
  #renderOverview(container) {
    const stats = this.dataStore.computeNetworkStats();
    const summaryResult = this.state.lastResult;
    const graph = this.dataStore.getGraph();
    const edges = graph.getEdges();
    const shortestEdge = edges.reduce(
      (min, e) => (e.distanceKm < min.distanceKm ? e : min),
      edges[0] || { distanceKm: 0, from: '-', to: '-' }
    );
    const shortFrom = this.dataStore.getLocationById(shortestEdge.from)?.shortName || '-';
    const shortTo = this.dataStore.getLocationById(shortestEdge.to)?.shortName || '-';

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-heading">Route Intelligence Dashboard</h2>
          <p class="page-subtitle">Analisis dan optimasi rute pengantaran paket di Kota Makassar.</p>
        </div>
        <a href="#/planner" class="btn btn-primary">
          <i data-lucide="plus"></i>
          <span>Plan New Route</span>
        </a>
      </div>

      <section class="stats-grid" aria-label="Ringkasan metrik jaringan">
        <div class="card stat-card">
          <div class="stat-top">
            <span class="stat-label">Total Locations</span>
            <span class="stat-icon"><i data-lucide="map-pin"></i></span>
          </div>
          <div class="stat-value">${stats.totalLocations}</div>
          <div class="stat-meta">
            <span>${stats.totalEdges / 2} koridor jalan</span>
            <span class="badge badge-green">Data riil</span>
          </div>
        </div>

        <div class="card stat-card">
          <div class="stat-top">
            <span class="stat-label">Routes Calculated</span>
            <span class="stat-icon"><i data-lucide="activity"></i></span>
          </div>
          <div class="stat-value">${this.state.routesCalculatedSim}</div>
          <div class="stat-meta">
            <span>Perhitungan pada sesi ini</span>
            <span class="badge badge-amber">Simulasi</span>
          </div>
        </div>

        <div class="card stat-card">
          <div class="stat-top">
            <span class="stat-label">Shortest Distance</span>
            <span class="stat-icon"><i data-lucide="ruler"></i></span>
          </div>
          <div class="stat-value">${shortestEdge.distanceKm.toFixed(2)} km</div>
          <div class="stat-meta">
            <span>${escapeHtml(shortFrom)} &harr; ${escapeHtml(shortTo)}</span>
            <span class="badge badge-green">OSRM</span>
          </div>
        </div>

        <div class="card stat-card">
          <div class="stat-top">
            <span class="stat-label">Average Delivery Estimate</span>
            <span class="stat-icon"><i data-lucide="clock"></i></span>
          </div>
          <div class="stat-value">${stats.avgDurationMin.toFixed(1)} mnt</div>
          <div class="stat-meta">
            <span>Rata-rata ${stats.pairCount} pasang rute</span>
            <span class="badge badge-green">OSRM</span>
          </div>
        </div>
      </section>

      <section class="overview-grid">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Peta Jaringan &amp; Rute Aktif Makassar</h3>
              <span class="form-hint">Menampilkan ${stats.totalLocations} titik logistik beserta geometri jalan OSRM</span>
            </div>
            <a href="#/explorer" class="btn btn-secondary btn-sm">
              <i data-lucide="maximize-2"></i>
              <span>Buka Map Explorer</span>
            </a>
          </div>
          <div class="map-frame" style="border:none;border-radius:0 0 12px 12px">
            <div id="overview-map" class="map-canvas"></div>
            ${renderMapLegend()}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Route Summary</h3>
            <span class="badge badge-blue">${escapeHtml(this.#algoDisplayName(summaryResult?.algorithm))}</span>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:16px">
            ${
              summaryResult && summaryResult.found
                ? `
                  <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
                    <div class="kpi-box" style="padding:12px 14px">
                      <div class="kpi-box-label">Total Jarak</div>
                      <div class="kpi-box-value primary" style="font-size:24px">${summaryResult.totalDistanceKm.toFixed(2)} km</div>
                    </div>
                    <div class="kpi-box" style="padding:12px 14px">
                      <div class="kpi-box-label">Estimasi Waktu</div>
                      <div class="kpi-box-value" style="font-size:24px">${summaryResult.totalDurationMin.toFixed(1)} mnt</div>
                    </div>
                  </div>
                  <div style="font-size:12.5px;color:var(--text-secondary)">
                    Simpul diperiksa: <strong>${summaryResult.exploredCount}</strong> simpul · Melewati <strong>${summaryResult.path.length}</strong> titik
                  </div>
                  <div style="max-height:280px;overflow-y:auto;padding-right:4px">
                    ${renderRouteTimeline(summaryResult, this.dataStore)}
                  </div>
                `
                : '<p class="form-hint">Belum ada rute aktif. Klik Plan New Route untuk menghitung rute baru.</p>'
            }
          </div>
        </div>
      </section>

      ${renderAttributionBar(this.dataStore.metadata)}
    `;

    const mapEl = document.getElementById('overview-map');
    const mapView = new RouteMapView(mapEl, this.dataStore);
    if (summaryResult && summaryResult.found) {
      mapView.renderRoute(summaryResult, { showBackgroundGraph: true });
    } else {
      mapView.renderNetwork();
    }
    this.activeMaps.push(mapView);
  }

  // =========================================================================
  // 2. ROUTE PLANNER PAGE
  // =========================================================================
  #renderPlanner(container) {
    const locations = this.dataStore.locations;
    const form = this.state.plannerForm;
    const isTsp = form.algorithm === 'tsp-nn';

    const optionsHtml = (selectedId) =>
      locations
        .map(
          (l) =>
            `<option value="${escapeHtml(l.id)}" ${l.id === selectedId ? 'selected' : ''}>${escapeHtml(
              l.name
            )}</option>`
        )
        .join('');

    const stopsChecklistHtml = locations
      .filter((l) => l.id !== form.startId)
      .map((l) => {
        const checked = form.stopIds.includes(l.id) ? 'checked' : '';
        return `
          <label class="stop-check-item">
            <span class="stop-check-left">
              <input type="checkbox" class="tsp-stop-cb" value="${escapeHtml(l.id)}" ${checked} />
              <span>${escapeHtml(l.name)}</span>
            </span>
            <span class="badge badge-neutral">${escapeHtml(l.shortName)}</span>
          </label>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-heading">Route Planner</h2>
          <p class="page-subtitle">Hitung rute terpendek atau urutan pengantaran multi-titik berdasarkan graf jalan riil Kota Makassar.</p>
        </div>
      </div>

      <div class="planner-grid">
        <!-- Left Form Column -->
        <form id="planner-form" class="card">
          <div class="card-header">
            <h3 class="card-title">Parameter Rute</h3>
            <span class="badge badge-blue">${escapeHtml(this.#algoDisplayName(form.algorithm))}</span>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:14px">
            <div class="form-group">
              <label class="form-label" for="planner-algo">Algoritma Graf</label>
              <div id="planner-algo" class="segmented" role="group" aria-label="Pilih algoritma">
                <button type="button" class="segmented-btn ${form.algorithm === 'dijkstra' ? 'active' : ''}" data-algo="dijkstra">Dijkstra</button>
                <button type="button" class="segmented-btn ${form.algorithm === 'astar' ? 'active' : ''}" data-algo="astar">A* Search</button>
                <button type="button" class="segmented-btn ${form.algorithm === 'tsp-nn' ? 'active' : ''}" data-algo="tsp-nn">TSP</button>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="planner-start">Titik Awal (Origin)</label>
              <select id="planner-start" class="select">${optionsHtml(form.startId)}</select>
            </div>

            <div class="form-group ${isTsp ? 'hidden' : ''}" id="planner-goal-group">
              <label class="form-label" for="planner-goal">Titik Tujuan (Destination)</label>
              <select id="planner-goal" class="select">${optionsHtml(form.goalId)}</select>
            </div>

            <div class="form-group ${isTsp ? '' : 'hidden'}" id="planner-stops-group">
              <div class="form-label">
                <span>Titik Antar Multi-Stop</span>
                <span class="badge badge-neutral" id="stops-count-badge">${form.stopIds.length} dipilih</span>
              </div>
              <div class="stops-checklist" id="planner-stops-list">${stopsChecklistHtml}</div>
              <div style="display:flex;gap:8px">
                <button type="button" id="stops-select-sample" class="btn btn-ghost btn-sm">Pilih 4 Titik</button>
                <button type="button" id="stops-clear" class="btn btn-ghost btn-sm">Kosongkan</button>
              </div>
            </div>

            <label class="checkbox-row">
              <input type="checkbox" id="planner-roundtrip" ${form.roundTrip ? 'checked' : ''} />
              <div>
                <div style="font-size:13px;font-weight:500">Mode Pulang-Pergi (Round-trip)</div>
                <div class="form-hint">Kurir kembali ke titik awal setelah pengantaran</div>
              </div>
            </label>

            <div style="display:flex;gap:10px;padding-top:4px">
              <button type="submit" id="planner-submit-btn" class="btn btn-primary" style="flex:1">
                <i data-lucide="route"></i>
                <span>Calculate Route</span>
              </button>
              <button type="button" id="planner-reset-btn" class="btn btn-secondary">
                <i data-lucide="rotate-ccw"></i>
                <span>Reset</span>
              </button>
            </div>
          </div>
        </form>

        <!-- Right Result & Map Column -->
        <div id="planner-results-column" class="planner-results-column"></div>
      </div>

      ${renderAttributionBar(this.dataStore.metadata)}
    `;

    this.#bindPlannerEvents();
    this.#renderPlannerOutput();
  }

  #bindPlannerEvents() {
    const formEl = document.getElementById('planner-form');
    const startSel = document.getElementById('planner-start');
    const goalSel = document.getElementById('planner-goal');
    const roundTripCb = document.getElementById('planner-roundtrip');
    const resetBtn = document.getElementById('planner-reset-btn');
    const stopsSelectSample = document.getElementById('stops-select-sample');
    const stopsClear = document.getElementById('stops-clear');

    document.querySelectorAll('#planner-algo .segmented-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.plannerForm.algorithm = btn.dataset.algo;
        this.#renderPlanner(document.getElementById('page-content'));
        refreshIcons(document.getElementById('page-content'));
      });
    });

    startSel?.addEventListener('change', (e) => {
      this.state.plannerForm.startId = e.target.value;
      this.state.plannerForm.stopIds = this.state.plannerForm.stopIds.filter(
        (id) => id !== e.target.value
      );
      if (this.state.plannerForm.algorithm === 'tsp-nn') {
        this.#renderPlanner(document.getElementById('page-content'));
        refreshIcons(document.getElementById('page-content'));
      }
    });

    goalSel?.addEventListener('change', (e) => {
      this.state.plannerForm.goalId = e.target.value;
    });

    roundTripCb?.addEventListener('change', (e) => {
      this.state.plannerForm.roundTrip = e.target.checked;
    });

    document.querySelectorAll('.tsp-stop-cb').forEach((cb) => {
      cb.addEventListener('change', () => {
        const checkedIds = Array.from(document.querySelectorAll('.tsp-stop-cb:checked')).map(
          (el) => el.value
        );
        this.state.plannerForm.stopIds = checkedIds;
        const badge = document.getElementById('stops-count-badge');
        if (badge) badge.textContent = `${checkedIds.length} dipilih`;
      });
    });

    stopsSelectSample?.addEventListener('click', () => {
      const candidates = this.dataStore.locations
        .filter((l) => l.id !== this.state.plannerForm.startId)
        .slice(0, 4)
        .map((l) => l.id);
      this.state.plannerForm.stopIds = candidates;
      document.querySelectorAll('.tsp-stop-cb').forEach((cb) => {
        cb.checked = candidates.includes(cb.value);
      });
      const badge = document.getElementById('stops-count-badge');
      if (badge) badge.textContent = `${candidates.length} dipilih`;
    });

    stopsClear?.addEventListener('click', () => {
      this.state.plannerForm.stopIds = [];
      document.querySelectorAll('.tsp-stop-cb').forEach((cb) => {
        cb.checked = false;
      });
      const badge = document.getElementById('stops-count-badge');
      if (badge) badge.textContent = '0 dipilih';
    });

    resetBtn?.addEventListener('click', () => {
      this.state.plannerState = 'empty';
      this.state.plannerError = '';
      this.#renderPlannerOutput();
      showToast('Tampilan hasil rute direset.', 'info');
    });

    formEl?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.#executePlannerCalculation();
    });
  }

  #executePlannerCalculation() {
    const form = this.state.plannerForm;
    this.state.plannerState = 'loading';
    this.state.plannerError = '';
    this.#renderPlannerOutput();

    setTimeout(() => {
      try {
        const graph = this.dataStore.getGraph();
        let result = null;
        let bruteForceComparison = null;

        if (form.algorithm === 'dijkstra' || form.algorithm === 'astar') {
          if (form.startId === form.goalId) {
            throw new Error(
              'Titik Awal dan Titik Tujuan tidak boleh sama pada mode Dijkstra / A*. Pilih dua lokasi yang berbeda.'
            );
          }
          const solver = form.algorithm === 'dijkstra' ? runDijkstra : runAStar;
          const outbound = solver(graph, form.startId, form.goalId);
          if (!outbound.found) {
            throw new Error('Tidak ditemukan jalur jalan yang menghubungkan kedua lokasi.');
          }

          if (form.roundTrip) {
            const inbound = solver(graph, form.goalId, form.startId);
            if (!inbound.found) {
              throw new Error('Jalur pulang menuju titik awal tidak ditemukan.');
            }
            result = {
              ...outbound,
              roundTrip: true,
              path: [...outbound.path, ...inbound.path.slice(1)],
              segments: [...outbound.segments, ...inbound.segments],
              totalDistanceKm: Number((outbound.totalDistanceKm + inbound.totalDistanceKm).toFixed(3)),
              totalDurationMin: Number((outbound.totalDurationMin + inbound.totalDurationMin).toFixed(2)),
              exploredCount: outbound.exploredCount + inbound.exploredCount
            };
          } else {
            result = { ...outbound, roundTrip: false };
          }
        } else if (form.algorithm === 'tsp-nn') {
          if (!form.stopIds || form.stopIds.length === 0) {
            throw new Error('Pilih minimal 1 Titik Antar pada mode TSP Nearest Neighbor.');
          }
          result = runTspNearestNeighbor(graph, form.startId, form.stopIds, {
            roundTrip: form.roundTrip
          });
          if (!result.found) {
            throw new Error('Tidak semua titik antar terhubung dalam graf.');
          }

          const totalPts = 1 + form.stopIds.filter((id) => id !== form.startId).length;
          if (totalPts <= MAX_BRUTE_FORCE_POINTS) {
            bruteForceComparison = runTspBruteForce(graph, form.startId, form.stopIds, {
              roundTrip: form.roundTrip
            });
          } else {
            bruteForceComparison = {
              skipped: true,
              reason: `Total titik (${totalPts}) melebihi batas pembanding Brute Force (${MAX_BRUTE_FORCE_POINTS} titik).`
            };
          }
        }

        result.bruteForceComparison = bruteForceComparison;
        this.state.lastResult = result;
        this.state.plannerState = 'ready';
        this.state.routesCalculatedSim += 1;
        sessionStorage.setItem('routeflow_routes_calc', String(this.state.routesCalculatedSim));

        this.#renderPlannerOutput();
        showToast(
          `Rute ${this.#algoDisplayName(result.algorithm)} berhasil dihitung (${result.totalDistanceKm.toFixed(2)} km).`,
          'success'
        );
      } catch (err) {
        this.state.plannerState = 'error';
        this.state.plannerError = err.message;
        this.#renderPlannerOutput();
        showToast(err.message, 'error');
      }
    }, 180);
  }

  #renderPlannerOutput() {
    const col = document.getElementById('planner-results-column');
    if (!col) return;

    // Clean up existing planner map before re-rendering
    for (const m of this.activeMaps) m.destroy();
    this.activeMaps = [];

    if (this.state.plannerState === 'loading') {
      col.innerHTML = `
        <div class="card loading-shell">
          <div class="spinner" aria-hidden="true"></div>
          <p>Menghitung jalur terpendek pada graf jalan Makassar...</p>
        </div>
      `;
      return;
    }

    if (this.state.plannerState === 'empty') {
      col.innerHTML = `
        <div class="state-box">
          <div class="state-icon"><i data-lucide="compass"></i></div>
          <h3 style="margin:0">Belum Ada Rute Ditampilkan</h3>
          <p class="form-hint" style="max-width:440px;margin:0">
            Pilih titik awal, titik tujuan (atau beberapa titik antar untuk TSP), lalu tekan tombol <strong>Calculate Route</strong> untuk memvisualisasikan jalur pada peta.
          </p>
        </div>
      `;
      refreshIcons(col);
      return;
    }

    if (this.state.plannerState === 'error') {
      col.innerHTML = `
        <div class="state-box state-box-error" role="alert">
          <div class="state-icon"><i data-lucide="alert-octagon"></i></div>
          <h3 style="margin:0">Input Rute Tidak Valid</h3>
          <p style="margin:0;max-width:480px">${escapeHtml(this.state.plannerError)}</p>
        </div>
      `;
      refreshIcons(col);
      return;
    }

    const res = this.state.lastResult;
    if (!res) return;

    let tspCompareHtml = '';
    if (res.algorithm === 'tsp-nn') {
      const bf = res.bruteForceComparison;
      if (bf && !bf.skipped && bf.found) {
        const diffKm = Math.max(0, res.totalDistanceKm - bf.totalDistanceKm);
        const diffPct = bf.totalDistanceKm > 0 ? (diffKm / bf.totalDistanceKm) * 100 : 0;
        const optOrderNames = bf.visitOrder
          .map((id) => this.dataStore.getLocationById(id)?.shortName || id)
          .join(' → ');
        tspCompareHtml = `
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Pembanding Optimal Brute Force (&le; ${MAX_BRUTE_FORCE_POINTS} Titik)</h3>
              <span class="badge ${diffKm < 1e-4 ? 'badge-green' : 'badge-amber'}">
                ${diffKm < 1e-4 ? 'Setara Optimal' : `Selisih +${diffKm.toFixed(2)} km (+${diffPct.toFixed(1)}%)`}
              </span>
            </div>
            <div class="card-body" style="display:flex;flex-direction:column;gap:8px;font-size:13px">
              <div>
                <strong>Catatan TSP Nearest Neighbor:</strong> Heuristik greedy memilih titik terdekat berikutnya dan <strong>tidak menjamin solusi optimal global</strong>.
              </div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:4px">
                <div class="kpi-box" style="padding:12px">
                  <div class="kpi-box-label">Nearest Neighbor</div>
                  <div class="kpi-box-value" style="font-size:22px">${res.totalDistanceKm.toFixed(2)} km</div>
                </div>
                <div class="kpi-box" style="padding:12px">
                  <div class="kpi-box-label">Optimal Brute Force</div>
                  <div class="kpi-box-value" style="font-size:22px;color:var(--accent-green)">${bf.totalDistanceKm.toFixed(2)} km</div>
                </div>
                <div class="kpi-box" style="padding:12px">
                  <div class="kpi-box-label">Selisih Jarak</div>
                  <div class="kpi-box-value" style="font-size:22px">+${diffKm.toFixed(2)} km</div>
                </div>
              </div>
              <div class="form-hint">Urutan optimal Brute Force (${bf.permutationsChecked} permutasi): <strong>${escapeHtml(optOrderNames)}</strong></div>
            </div>
          </div>
        `;
      } else if (bf && bf.skipped) {
        tspCompareHtml = `
          <div class="card">
            <div class="card-body" style="font-size:13px">
              <strong>Catatan TSP Nearest Neighbor:</strong> Heuristik ini tidak menjamin solusi optimal global. ${escapeHtml(bf.reason)}
            </div>
          </div>
        `;
      }
    }

    col.innerHTML = `
      <div class="kpi-strip">
        <div class="kpi-box">
          <div class="kpi-box-label">Total Jarak Jalan</div>
          <div class="kpi-box-value primary">${res.totalDistanceKm.toFixed(2)} km</div>
          <div class="kpi-box-sub">Bobot riil OSRM</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-box-label">Estimasi Waktu Tempuh</div>
          <div class="kpi-box-value">${res.totalDurationMin.toFixed(1)} mnt</div>
          <div class="kpi-box-sub">Durasi berkendara OSRM</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-box-label">Simpul Diperiksa</div>
          <div class="kpi-box-value">${res.exploredCount}</div>
          <div class="kpi-box-sub">${escapeHtml(this.#algoDisplayName(res.algorithm))}</div>
        </div>
      </div>

      ${tspCompareHtml}

      <div class="card">
        <div class="map-frame" style="border:none">
          <div id="planner-map" class="map-canvas"></div>
          ${renderMapLegend()}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Urutan Perjalanan (Timeline)</h3>
          <span class="badge badge-neutral">${res.path.length} simpul dilalui</span>
        </div>
        <div class="card-body">
          ${renderRouteTimeline(res, this.dataStore)}
        </div>
      </div>
    `;

    refreshIcons(col);
    const mapEl = document.getElementById('planner-map');
    const mapView = new RouteMapView(mapEl, this.dataStore);
    mapView.renderRoute(res, { showBackgroundGraph: true });
    this.activeMaps.push(mapView);
  }

  // =========================================================================
  // 3. MAP EXPLORER PAGE
  // =========================================================================
  #renderExplorer(container) {
    const categories = [
      'all',
      ...new Set(this.dataStore.locations.map((l) => l.category)),
      ...(this.dataStore.locations.some((l) => l.isManual) ? ['Data manual'] : [])
    ];

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-heading">Map Explorer</h2>
          <p class="page-subtitle">Eksplorasi seluruh simpul lokasi dan koridor graf jarang di Kota Makassar.</p>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <select id="explorer-category" class="select" style="width:auto;min-width:190px" aria-label="Filter kategori simpul">
            ${categories
              .map(
                (c) =>
                  `<option value="${escapeHtml(c)}" ${this.state.explorerFilter === c ? 'selected' : ''}>${
                    c === 'all' ? 'Semua Kategori' : escapeHtml(c)
                  }</option>`
              )
              .join('')}
          </select>
          <label class="checkbox-row" style="padding:6px 10px">
            <input type="checkbox" id="explorer-geom-toggle" ${this.state.explorerRoadGeom ? 'checked' : ''} />
            <span style="font-size:13px">Geometri Jalan OSRM</span>
          </label>
        </div>
      </div>

      <div class="card">
        <div class="map-frame" style="border:none">
          <div id="explorer-map" class="map-canvas map-canvas-lg"></div>
          ${renderMapLegend()}
        </div>
      </div>

      ${renderAttributionBar(this.dataStore.metadata)}
    `;

    const mapView = new RouteMapView(document.getElementById('explorer-map'), this.dataStore);
    mapView.renderNetwork({
      useRoadGeometry: this.state.explorerRoadGeom,
      highlightCategory: this.state.explorerFilter,
      interactiveEdges: true
    });
    this.activeMaps.push(mapView);

    document.getElementById('explorer-category')?.addEventListener('change', (e) => {
      this.state.explorerFilter = e.target.value;
      mapView.renderNetwork({
        useRoadGeometry: this.state.explorerRoadGeom,
        highlightCategory: this.state.explorerFilter,
        interactiveEdges: true
      });
    });

    document.getElementById('explorer-geom-toggle')?.addEventListener('change', (e) => {
      this.state.explorerRoadGeom = e.target.checked;
      mapView.renderNetwork({
        useRoadGeometry: this.state.explorerRoadGeom,
        highlightCategory: this.state.explorerFilter,
        interactiveEdges: true
      });
    });
  }

  // =========================================================================
  // 4. ALGORITHM LAB PAGE
  // =========================================================================
  #renderLab(container) {
    const locations = this.dataStore.locations;
    const lab = this.state.lab;

    const optionsHtml = (selectedId) =>
      locations
        .map(
          (l) =>
            `<option value="${escapeHtml(l.id)}" ${l.id === selectedId ? 'selected' : ''}>${escapeHtml(
              l.name
            )}</option>`
        )
        .join('');

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-heading">Algorithm Lab</h2>
          <p class="page-subtitle">Visualisasi langkah-demi-langkah ekspansi graf dan perbandingan performa algoritma.</p>
        </div>
      </div>

      <section class="algo-cards-grid">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Dijkstra: Shortest Path</h3>
            <span class="badge badge-blue">Optimal</span>
          </div>
          <div class="card-body" style="font-size:13px;color:var(--text-secondary)">
            Menelusuri graf berbobot non-negatif berdasarkan jarak akumulatif <span class="mono">g(n)</span> dari titik awal. Menjamin rute terpendek global tanpa heuristik, namun memeriksa lebih banyak simpul ke segala arah.
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">A*: Heuristic Search</h3>
            <span class="badge badge-green">Admissible</span>
          </div>
          <div class="card-body" style="font-size:13px;color:var(--text-secondary)">
            Menggunakan fungsi evaluasi <span class="mono">f(n) = g(n) + h(n)</span>, dengan <span class="mono">h(n)</span> jarak garis lurus Haversine ke tujuan. Karena <span class="mono">h(n) &le; jarak jalan</span>, hasil tetap optimal dengan simpul diperiksa lebih sedikit.
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">TSP: Multi-stop Routing</h3>
            <span class="badge badge-amber">Heuristik</span>
          </div>
          <div class="card-body" style="font-size:13px;color:var(--text-secondary)">
            Nearest Neighbor memilih titik antar terdekat berikutnya memakai jarak shortest path. Cepat <span class="mono">O(k&sup2;)</span> tetapi tidak menjamin optimal global, sehingga dibandingkan terhadap Brute Force (&le; ${MAX_BRUTE_FORCE_POINTS} titik).
          </div>
        </div>
      </section>

      <section class="lab-grid">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Kontrol Simulasi</h3>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:14px">
            <div class="form-group">
              <label class="form-label">Mode Eksperimen</label>
              <div class="segmented" style="grid-template-columns:1fr 1fr">
                <button type="button" class="segmented-btn ${lab.mode === 'single' ? 'active' : ''}" data-lab-mode="single">Visualisasi Step</button>
                <button type="button" class="segmented-btn ${lab.mode === 'compare' ? 'active' : ''}" data-lab-mode="compare">Bandingkan</button>
              </div>
            </div>

            ${
              lab.mode === 'single'
                ? `
              <div class="form-group">
                <label class="form-label" for="lab-algo">Algoritma</label>
                <select id="lab-algo" class="select">
                  <option value="dijkstra" ${lab.algorithm === 'dijkstra' ? 'selected' : ''}>Dijkstra</option>
                  <option value="astar" ${lab.algorithm === 'astar' ? 'selected' : ''}>A* Search (g + h)</option>
                  <option value="tsp-nn" ${lab.algorithm === 'tsp-nn' ? 'selected' : ''}>TSP Nearest Neighbor (4 titik)</option>
                </select>
              </div>
            `
                : '<p class="form-hint" style="margin:0">Mode <strong>Bandingkan</strong> menjalankan Dijkstra dan A* pada pasangan titik yang sama untuk melihat selisih simpul diperiksa.</p>'
            }

            <div class="form-group">
              <label class="form-label" for="lab-start">Titik Awal</label>
              <select id="lab-start" class="select">${optionsHtml(lab.startId)}</select>
            </div>

            <div class="form-group ${lab.mode === 'single' && lab.algorithm === 'tsp-nn' ? 'hidden' : ''}">
              <label class="form-label" for="lab-goal">Titik Tujuan</label>
              <select id="lab-goal" class="select">${optionsHtml(lab.goalId)}</select>
            </div>

            <div style="display:flex;gap:8px">
              <button type="button" id="lab-try-btn" class="btn btn-primary" style="flex:1">
                <i data-lucide="play"></i>
                <span>${lab.mode === 'compare' ? 'Bandingkan Sekarang' : 'Coba'}</span>
              </button>
            </div>

            ${
              lab.mode === 'single'
                ? `
              <div style="border-top:1px solid var(--border);padding-top:12px;display:flex;flex-direction:column;gap:8px">
                <div class="form-label">
                  <span>Pemutar Langkah</span>
                  <span id="lab-step-badge" class="badge badge-neutral">Langkah 0 / 0</span>
                </div>
                <div style="display:flex;gap:6px">
                  <button type="button" id="lab-prev-btn" class="btn btn-secondary btn-sm" aria-label="Langkah sebelumnya">Prev</button>
                  <button type="button" id="lab-play-btn" class="btn btn-secondary btn-sm" style="flex:1">${lab.playing ? 'Pause' : 'Play Animasi'}</button>
                  <button type="button" id="lab-next-btn" class="btn btn-secondary btn-sm" aria-label="Langkah berikutnya">Next</button>
                </div>
              </div>
            `
                : ''
            }
          </div>
        </div>

        <div id="lab-workspace" style="display:flex;flex-direction:column;gap:16px"></div>
      </section>

      <section class="card">
        <div class="card-header">
          <h3 class="card-title">Tabel Perbandingan Tiga Algoritma</h3>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Algoritma</th>
                <th>Paradigma</th>
                <th>Fungsi Evaluasi</th>
                <th>Optimalitas</th>
                <th>Kelebihan &amp; Keterbatasan</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Dijkstra</strong></td>
                <td>Greedy / Graph Search</td>
                <td class="mono">f(n) = g(n)</td>
                <td><span class="badge badge-green">Optimal Global</span></td>
                <td>Pasti menemukan jarak terpendek pada bobot &ge; 0, namun mengekspansi simpul merata ke segala arah.</td>
              </tr>
              <tr>
                <td><strong>A* Search</strong></td>
                <td>Informed Heuristic Search</td>
                <td class="mono">f(n) = g(n) + h(n)</td>
                <td><span class="badge badge-green">Optimal (Admissible)</span></td>
                <td>Mengarahkan pencarian ke tujuan memakai Haversine; jumlah simpul diperiksa &le; Dijkstra.</td>
              </tr>
              <tr>
                <td><strong>TSP Nearest Neighbor</strong></td>
                <td>Constructive Heuristic</td>
                <td class="mono">min d(curr, next)</td>
                <td><span class="badge badge-amber">Heuristik (Belum Tentu Optimal)</span></td>
                <td>Sangat cepat untuk banyak titik antar, namun bisa terjebak pilihan lokal; dibandingkan dengan Brute Force (&le; 7 titik).</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      ${renderAttributionBar(this.dataStore.metadata)}
    `;

    this.#bindLabEvents();
    this.#renderLabWorkspace();
  }

  #bindLabEvents() {
    const lab = this.state.lab;

    document.querySelectorAll('[data-lab-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        lab.mode = btn.dataset.labMode;
        this.#stopLabPlayback();
        if (lab.mode === 'compare') {
          this.#runLabCompare();
        }
        this.#renderLab(document.getElementById('page-content'));
        refreshIcons(document.getElementById('page-content'));
      });
    });

    document.getElementById('lab-algo')?.addEventListener('change', (e) => {
      lab.algorithm = e.target.value;
      this.#stopLabPlayback();
      const graph = this.dataStore.getGraph();
      if (lab.algorithm === 'dijkstra') {
        lab.result = runDijkstra(graph, lab.startId, lab.goalId);
      } else if (lab.algorithm === 'astar') {
        lab.result = runAStar(graph, lab.startId, lab.goalId);
      } else {
        const stops = this.dataStore.locations
          .filter((l) => l.id !== lab.startId)
          .slice(0, 4)
          .map((l) => l.id);
        lab.result = runTspNearestNeighbor(graph, lab.startId, stops, { roundTrip: true });
      }
      lab.stepIndex = 0;
      this.#renderLab(document.getElementById('page-content'));
      refreshIcons(document.getElementById('page-content'));
    });

    document.getElementById('lab-start')?.addEventListener('change', (e) => {
      lab.startId = e.target.value;
    });

    document.getElementById('lab-goal')?.addEventListener('change', (e) => {
      lab.goalId = e.target.value;
    });

    document.getElementById('lab-try-btn')?.addEventListener('click', () => {
      this.#stopLabPlayback();
      if (lab.mode === 'compare') {
        this.#runLabCompare();
        this.#renderLabWorkspace();
      } else {
        this.#runLabSingle();
      }
    });

    document.getElementById('lab-prev-btn')?.addEventListener('click', () => {
      this.#stopLabPlayback();
      if (lab.stepIndex > 0) {
        lab.stepIndex -= 1;
        this.#renderLabStepOnly();
      }
    });

    document.getElementById('lab-next-btn')?.addEventListener('click', () => {
      this.#stopLabPlayback();
      const maxStep = (lab.result?.steps?.length || 1) - 1;
      if (lab.stepIndex < maxStep) {
        lab.stepIndex += 1;
        this.#renderLabStepOnly();
      }
    });

    document.getElementById('lab-play-btn')?.addEventListener('click', () => {
      if (lab.playing) {
        this.#stopLabPlayback();
      } else {
        this.#startLabPlayback();
      }
    });
  }

  #runLabSingle() {
    const lab = this.state.lab;
    const graph = this.dataStore.getGraph();
    try {
      if (lab.algorithm !== 'tsp-nn' && lab.startId === lab.goalId) {
        throw new Error('Pilih Titik Awal dan Titik Tujuan yang berbeda.');
      }
      if (lab.algorithm === 'dijkstra') {
        lab.result = runDijkstra(graph, lab.startId, lab.goalId);
      } else if (lab.algorithm === 'astar') {
        lab.result = runAStar(graph, lab.startId, lab.goalId);
      } else {
        const stops = this.dataStore.locations
          .filter((l) => l.id !== lab.startId)
          .slice(0, 4)
          .map((l) => l.id);
        lab.result = runTspNearestNeighbor(graph, lab.startId, stops, { roundTrip: true });
      }
      lab.stepIndex = 0;
      this.#renderLabWorkspace();
      this.#startLabPlayback();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  #runLabCompare() {
    const lab = this.state.lab;
    const graph = this.dataStore.getGraph();
    if (lab.startId === lab.goalId) {
      showToast('Titik Awal dan Tujuan sama — pilih dua titik berbeda untuk membandingkan.', 'error');
      return;
    }
    lab.compareDijkstra = runDijkstra(graph, lab.startId, lab.goalId);
    lab.compareAStar = runAStar(graph, lab.startId, lab.goalId);
  }

  #startLabPlayback() {
    const lab = this.state.lab;
    if (!lab.result || !lab.result.steps?.length) return;
    if (lab.stepIndex >= lab.result.steps.length - 1) {
      lab.stepIndex = 0;
      this.#renderLabStepOnly();
    }
    lab.playing = true;
    const playBtn = document.getElementById('lab-play-btn');
    if (playBtn) playBtn.textContent = 'Pause';

    this.labPlaybackTimer = setInterval(() => {
      const maxStep = lab.result.steps.length - 1;
      if (lab.stepIndex < maxStep) {
        lab.stepIndex += 1;
        this.#renderLabStepOnly();
      } else {
        this.#stopLabPlayback();
      }
    }, 650);
  }

  #stopLabPlayback() {
    if (this.labPlaybackTimer) {
      clearInterval(this.labPlaybackTimer);
      this.labPlaybackTimer = null;
    }
    this.state.lab.playing = false;
    const playBtn = document.getElementById('lab-play-btn');
    if (playBtn) playBtn.textContent = 'Play Animasi';
  }

  #renderLabWorkspace() {
    const ws = document.getElementById('lab-workspace');
    if (!ws) return;
    for (const m of this.activeMaps) m.destroy();
    this.activeMaps = [];

    const lab = this.state.lab;
    if (lab.mode === 'compare') {
      if (!lab.compareDijkstra || !lab.compareAStar) {
        this.#runLabCompare();
      }
      const d = lab.compareDijkstra;
      const a = lab.compareAStar;
      if (!d || !a) return;

      const savedChecks = d.exploredCount - a.exploredCount;
      const dVisitedNames = d.exploredOrder
        .map((id) => this.dataStore.getLocationById(id)?.shortName || id)
        .join(' → ');
      const aVisitedNames = a.exploredOrder
        .map((id) => this.dataStore.getLocationById(id)?.shortName || id)
        .join(' → ');

      ws.innerHTML = `
        <div class="compare-grid">
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Dijkstra</h3>
              <span class="badge badge-blue">${d.exploredCount} simpul diperiksa</span>
            </div>
            <div class="card-body" style="display:flex;flex-direction:column;gap:8px">
              <div class="kpi-box-value" style="font-size:26px">${d.totalDistanceKm.toFixed(2)} km</div>
              <div class="form-hint">Estimasi OSRM: ${d.totalDurationMin.toFixed(1)} menit</div>
              <div style="font-size:12px"><strong>Urutan ekspansi:</strong><br/>${escapeHtml(dVisitedNames)}</div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <h3 class="card-title">A* Search (Haversine)</h3>
              <span class="badge badge-green">${a.exploredCount} simpul diperiksa</span>
            </div>
            <div class="card-body" style="display:flex;flex-direction:column;gap:8px">
              <div class="kpi-box-value primary" style="font-size:26px">${a.totalDistanceKm.toFixed(2)} km</div>
              <div class="form-hint">Admissible: <strong>${a.admissible ? 'Terverifikasi' : 'Gagal'}</strong> · Hemat <strong>${savedChecks}</strong> simpul</div>
              <div style="font-size:12px"><strong>Urutan ekspansi:</strong><br/>${escapeHtml(aVisitedNames)}</div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="map-frame" style="border:none">
            <div id="lab-map" class="map-canvas"></div>
            ${renderMapLegend({ includeExplored: true })}
          </div>
        </div>
      `;

      const mapView = new RouteMapView(document.getElementById('lab-map'), this.dataStore);
      mapView.renderRoute(a, { showBackgroundGraph: true });
      this.activeMaps.push(mapView);
      refreshIcons(ws);
      return;
    }

    // Single step-by-step visualization mode
    ws.innerHTML = `
      <div class="card">
        <div class="map-frame" style="border:none">
          <div id="lab-map" class="map-canvas"></div>
          ${renderMapLegend({ includeExplored: true })}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Inspektor Langkah (${escapeHtml(this.#algoDisplayName(lab.result?.algorithm))})</h3>
          <span class="badge badge-blue" id="lab-result-summary">
            ${lab.result?.found ? `Total ${lab.result.totalDistanceKm.toFixed(2)} km · ${lab.result.exploredCount} simpul` : '-'}
          </span>
        </div>
        <div id="lab-step-inspector" class="card-body"></div>
      </div>
    `;

    const mapView = new RouteMapView(document.getElementById('lab-map'), this.dataStore);
    this.activeMaps.push(mapView);
    this.#renderLabStepOnly();
  }

  #renderLabStepOnly() {
    const lab = this.state.lab;
    const result = lab.result;
    if (!result) return;

    const totalSteps = result.steps?.length || 0;
    const badge = document.getElementById('lab-step-badge');
    if (badge) {
      badge.textContent = `Langkah ${totalSteps ? lab.stepIndex + 1 : 0} / ${totalSteps}`;
    }

    if (this.activeMaps[0]) {
      this.activeMaps[0].renderAlgorithmStep(result, lab.stepIndex);
    }

    const inspector = document.getElementById('lab-step-inspector');
    if (!inspector) return;

    const step = result.steps?.[lab.stepIndex];
    if (!step) {
      inspector.innerHTML = '<p class="form-hint">Tekan tombol Coba untuk memulai simulasi langkah.</p>';
      return;
    }

    const curLoc = this.dataStore.getLocationById(step.current);
    if (result.algorithm === 'tsp-nn') {
      const chosenLoc = this.dataStore.getLocationById(step.chosen);
      const rows = step.candidates
        .map(
          (c) => `
          <tr>
            <td>${escapeHtml(this.dataStore.getLocationById(c.id)?.name || c.id)}</td>
            <td class="mono">${c.distanceKm.toFixed(2)} km</td>
            <td>${c.id === step.chosen ? '<span class="badge badge-green">Dipilih (Terdekat)</span>' : '<span class="badge badge-neutral">Kandidat</span>'}</td>
          </tr>
        `
        )
        .join('');
      inspector.innerHTML = `
        <p style="margin:0 0 10px"><strong>Langkah #${step.step}:</strong> Dari <strong>${escapeHtml(curLoc?.name)}</strong>, kurir memilih <strong>${escapeHtml(chosenLoc?.name)}</strong> (${step.chosenDistanceKm.toFixed(2)} km).</p>
        <div class="table-responsive">
          <table class="data-table">
            <thead><tr><th>Kandidat Belum Dikunjungi</th><th>Jarak Shortest Path</th><th>Keputusan</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
      return;
    }

    const neighborRows =
      step.relaxedNeighbors.length > 0
        ? step.relaxedNeighbors
            .map((n) => {
              const nLoc = this.dataStore.getLocationById(n.id);
              return `
                <tr>
                  <td>${escapeHtml(nLoc?.name || n.id)}</td>
                  <td class="mono">${n.g.toFixed(3)} km</td>
                  <td class="mono">${n.h.toFixed(3)} km</td>
                  <td class="mono"><strong>${n.f.toFixed(3)} km</strong></td>
                </tr>
              `;
            })
            .join('')
        : '<tr><td colspan="4" class="form-hint">Tidak ada tetangga baru yang direlaksasi pada langkah ini (simpul tujuan tercapai atau semua tetangga sudah settled).</td></tr>';

    inspector.innerHTML = `
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <div>
          <strong>Simpul Diekspansi (#${step.step}):</strong> ${escapeHtml(curLoc?.name || step.current)}
        </div>
        <div class="mono" style="font-size:12.5px">
          g(n)=${step.g.toFixed(3)} · h(n)=${step.h.toFixed(3)} · <strong>f(n)=${step.f.toFixed(3)}</strong>
        </div>
      </div>
      <div class="table-responsive">
        <table class="data-table">
          <thead>
            <tr><th>Tetangga Direlaksasi</th><th>g(n) (Jarak Jalan)</th><th>h(n) (Haversine)</th><th>f(n) = g + h</th></tr>
          </thead>
          <tbody>${neighborRows}</tbody>
        </table>
      </div>
    `;
  }

  // =========================================================================
  // 5. LOCATION DATA PAGE
  // =========================================================================
  #renderLocations(container) {
    const tbl = this.state.locationsTable;
    const graph = this.dataStore.getGraph();
    const categories = [
      'all',
      ...new Set(this.dataStore.locations.map((l) => l.category)),
      'Data manual'
    ];

    const q = tbl.query.trim().toLowerCase();
    const filtered = this.dataStore.locations.filter((loc) => {
      const matchesQuery =
        !q ||
        loc.name.toLowerCase().includes(q) ||
        loc.address.toLowerCase().includes(q) ||
        loc.id.toLowerCase().includes(q);
      const matchesFilter =
        tbl.filter === 'all' ||
        (tbl.filter === 'Data manual' ? loc.isManual : loc.category === tbl.filter);
      return matchesQuery && matchesFilter;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / tbl.pageSize));
    if (tbl.page > totalPages) tbl.page = totalPages;
    const startIdx = (tbl.page - 1) * tbl.pageSize;
    const paged = filtered.slice(startIdx, startIdx + tbl.pageSize);

    const rowsHtml =
      paged.length > 0
        ? paged
            .map((loc) => {
              const neighbors = graph.getNeighbors(loc.id);
              const neighborChips = neighbors
                .map((n) => {
                  const target = graph.getNode(n.to);
                  return `<span class="neighbor-chip">${escapeHtml(target?.shortName || n.to)} <strong>${n.distanceKm.toFixed(2)} km</strong></span>`;
                })
                .join('');

              return `
                <tr>
                  <td>
                    <div style="font-weight:600">${escapeHtml(loc.name)}</div>
                    <div style="font-size:12px;color:var(--text-secondary);margin-top:2px">${escapeHtml(loc.address)}</div>
                    <div style="margin-top:5px;display:flex;gap:5px;flex-wrap:wrap">
                      <span class="badge ${loc.isManual ? 'badge-amber' : 'badge-green'}">
                        ${loc.isManual ? 'Data manual' : 'OSM / OSRM'}
                      </span>
                      <span class="badge badge-neutral">${escapeHtml(loc.category)}</span>
                    </div>
                  </td>
                  <td class="mono">${loc.lat.toFixed(6)}</td>
                  <td class="mono">${loc.lng.toFixed(6)}</td>
                  <td><span class="badge badge-blue">${neighbors.length} simpul</span></td>
                  <td><div class="neighbor-chips">${neighborChips || '-'}</div></td>
                  <td>
                    <div style="display:flex;gap:6px">
                      <button type="button" class="icon-btn edit-loc-btn" data-id="${escapeHtml(loc.id)}" aria-label="Edit ${escapeHtml(loc.name)}" data-tooltip="Edit Lokasi">
                        <i data-lucide="pencil"></i>
                      </button>
                      <button type="button" class="icon-btn icon-btn-danger delete-loc-btn" data-id="${escapeHtml(loc.id)}" aria-label="Hapus ${escapeHtml(loc.name)}" data-tooltip="Hapus Lokasi">
                        <i data-lucide="trash-2"></i>
                      </button>
                    </div>
                  </td>
                </tr>
              `;
            })
            .join('')
        : '<tr><td colspan="6" style="text-align:center;padding:28px;color:var(--text-secondary)">Tidak ada lokasi yang cocok dengan filter pencarian.</td></tr>';

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-heading">Location Data</h2>
          <p class="page-subtitle">Kelola simpul titik pengantaran Makassar, koordinat, dan jarak ke tetangga terdekat.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${
            this.dataStore.hasCustomEdits
              ? `<button type="button" id="reset-dataset-btn" class="btn btn-secondary">
                  <i data-lucide="rotate-ccw"></i>
                  <span>Reset Data Awal</span>
                </button>`
              : ''
          }
          <button type="button" id="add-location-btn" class="btn btn-primary">
            <i data-lucide="plus"></i>
            <span>Tambah Lokasi</span>
          </button>
        </div>
      </div>

      <div class="card">
        <div class="card-header table-toolbar">
          <div class="toolbar-filters">
            <input
              type="search"
              id="loc-search-input"
              class="input"
              style="max-width:280px"
              placeholder="Cari nama lokasi atau alamat..."
              value="${escapeHtml(tbl.query)}"
              aria-label="Cari lokasi"
            />
            <select id="loc-filter-select" class="select" style="max-width:210px" aria-label="Filter sumber atau kategori">
              ${categories
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c)}" ${tbl.filter === c ? 'selected' : ''}>${
                      c === 'all' ? 'Semua Kategori & Sumber' : escapeHtml(c)
                    }</option>`
                )
                .join('')}
            </select>
          </div>
          <span class="badge badge-neutral">${filtered.length} lokasi</span>
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Lokasi</th>
                <th>Latitude</th>
                <th>Longitude</th>
                <th>Connected Nodes</th>
                <th>Jarak ke Tetangga</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>

        <div class="pagination">
          <span class="form-hint">Halaman ${tbl.page} dari ${totalPages} (Menampilkan ${paged.length} dari ${filtered.length} lokasi)</span>
          <div style="display:flex;gap:6px">
            <button type="button" id="loc-prev-page" class="btn btn-secondary btn-sm" ${tbl.page <= 1 ? 'disabled' : ''}>Sebelumnya</button>
            <button type="button" id="loc-next-page" class="btn btn-secondary btn-sm" ${tbl.page >= totalPages ? 'disabled' : ''}>Berikutnya</button>
          </div>
        </div>
      </div>

      ${renderAttributionBar(this.dataStore.metadata)}
    `;

    this.#bindLocationsEvents(totalPages);
  }

  #bindLocationsEvents(totalPages) {
    const tbl = this.state.locationsTable;

    document.getElementById('loc-search-input')?.addEventListener('input', (e) => {
      tbl.query = e.target.value;
      tbl.page = 1;
      this.#renderLocations(document.getElementById('page-content'));
      refreshIcons(document.getElementById('page-content'));
      const input = document.getElementById('loc-search-input');
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    });

    document.getElementById('loc-filter-select')?.addEventListener('change', (e) => {
      tbl.filter = e.target.value;
      tbl.page = 1;
      this.#renderLocations(document.getElementById('page-content'));
      refreshIcons(document.getElementById('page-content'));
    });

    document.getElementById('loc-prev-page')?.addEventListener('click', () => {
      if (tbl.page > 1) {
        tbl.page -= 1;
        this.#renderLocations(document.getElementById('page-content'));
        refreshIcons(document.getElementById('page-content'));
      }
    });

    document.getElementById('loc-next-page')?.addEventListener('click', () => {
      if (tbl.page < totalPages) {
        tbl.page += 1;
        this.#renderLocations(document.getElementById('page-content'));
        refreshIcons(document.getElementById('page-content'));
      }
    });

    document.getElementById('add-location-btn')?.addEventListener('click', () => {
      this.#openLocationModal(null);
    });

    document.getElementById('reset-dataset-btn')?.addEventListener('click', () => {
      this.dataStore.resetToBase();
      this.state.plannerForm.startId = this.dataStore.locations[0].id;
      this.state.plannerForm.goalId = this.dataStore.locations[11]?.id || this.dataStore.locations[1].id;
      this.state.lastResult = runDijkstra(
        this.dataStore.getGraph(),
        this.state.plannerForm.startId,
        this.state.plannerForm.goalId
      );
      this.#renderLocations(document.getElementById('page-content'));
      refreshIcons(document.getElementById('page-content'));
      showToast('Dataset dikembalikan ke data asli OSRM.', 'info');
    });

    document.querySelectorAll('.edit-loc-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const loc = this.dataStore.getLocationById(btn.dataset.id);
        if (loc) this.#openLocationModal(loc);
      });
    });

    document.querySelectorAll('.delete-loc-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const loc = this.dataStore.getLocationById(btn.dataset.id);
        if (!loc) return;
        openModal(
          'Hapus Lokasi',
          `
            <p style="margin:0">Apakah Anda yakin ingin menghapus <strong>${escapeHtml(loc.name)}</strong> dari graf Makassar? Seluruh sisi terhubung juga akan dihapus.</p>
            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px">
              <button type="button" class="btn btn-secondary" id="confirm-del-cancel">Batal</button>
              <button type="button" class="btn btn-danger" id="confirm-del-ok">Hapus Lokasi</button>
            </div>
          `,
          (modalEl) => {
            modalEl.querySelector('#confirm-del-cancel')?.addEventListener('click', closeModal);
            modalEl.querySelector('#confirm-del-ok')?.addEventListener('click', () => {
              try {
                this.dataStore.deleteLocation(loc.id);
                // Ensure planner selections stay valid
                if (!this.dataStore.getLocationById(this.state.plannerForm.startId)) {
                  this.state.plannerForm.startId = this.dataStore.locations[0].id;
                }
                if (!this.dataStore.getLocationById(this.state.plannerForm.goalId)) {
                  this.state.plannerForm.goalId = this.dataStore.locations[1].id;
                }
                this.state.plannerForm.stopIds = this.state.plannerForm.stopIds.filter((sid) =>
                  Boolean(this.dataStore.getLocationById(sid))
                );
                this.state.lastResult = runDijkstra(
                  this.dataStore.getGraph(),
                  this.state.plannerForm.startId,
                  this.state.plannerForm.goalId
                );
                closeModal();
                this.#renderLocations(document.getElementById('page-content'));
                refreshIcons(document.getElementById('page-content'));
                showToast(`Lokasi "${loc.name}" berhasil dihapus.`, 'success');
              } catch (err) {
                showToast(err.message, 'error');
              }
            });
          }
        );
      });
    });
  }

  #openLocationModal(existingLoc) {
    const isEdit = Boolean(existingLoc);
    const otherLocs = this.dataStore.locations.filter((l) => !isEdit || l.id !== existingLoc.id);
    const existingEdges = isEdit ? this.dataStore.getEdgesForNode(existingLoc.id) : [];
    const existingEdgeMap = new Map(existingEdges.map((e) => [e.to, e]));

    const defaultSelected = isEdit
      ? existingEdges.map((e) => e.to)
      : otherLocs.slice(0, 2).map((l) => l.id);

    const neighborsRowsHtml = otherLocs
      .map((l) => {
        const edge = existingEdgeMap.get(l.id);
        const checked = defaultSelected.includes(l.id) ? 'checked' : '';
        const initLat = isEdit ? existingLoc.lat : -5.145;
        const initLng = isEdit ? existingLoc.lng : 119.435;
        const approxHaversine = haversineKm(initLat, initLng, l.lat, l.lng);
        const defaultDist = edge ? edge.distanceKm : (approxHaversine * 1.25).toFixed(2);
        const defaultDur = edge ? edge.durationMin : ((Number(defaultDist) / 28) * 60).toFixed(1);

        return `
          <div class="neighbor-link-row" data-neighbor-id="${escapeHtml(l.id)}" style="display:grid;grid-template-columns:1.4fr 100px 95px;gap:8px;align-items:center;padding:6px 8px;border-bottom:1px solid var(--border)">
            <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer">
              <input type="checkbox" class="modal-neighbor-cb" value="${escapeHtml(l.id)}" ${checked} />
              <span>${escapeHtml(l.shortName)}</span>
            </label>
            <input type="number" step="0.01" min="0.05" class="input modal-neighbor-dist" value="${defaultDist}" aria-label="Jarak km ke ${escapeHtml(l.shortName)}" placeholder="km" />
            <input type="number" step="0.1" min="0.5" class="input modal-neighbor-dur" value="${defaultDur}" aria-label="Durasi menit ke ${escapeHtml(l.shortName)}" placeholder="mnt" />
          </div>
        `;
      })
      .join('');

    openModal(
      isEdit ? `Edit Lokasi: ${existingLoc.name}` : 'Tambah Lokasi Manual',
      `
        <form id="location-modal-form" style="display:flex;flex-direction:column;gap:12px">
          <div class="form-grid-2">
            <div class="form-group">
              <label class="form-label" for="loc-name">Nama Lokasi *</label>
              <input id="loc-name" class="input" required value="${escapeHtml(existingLoc?.name || '')}" placeholder="Contoh: Kantor Pos Besar" />
            </div>
            <div class="form-group">
              <label class="form-label" for="loc-short">Nama Singkat *</label>
              <input id="loc-short" class="input" required value="${escapeHtml(existingLoc?.shortName || '')}" placeholder="Contoh: Kantor Pos" />
            </div>
          </div>

          <div class="form-grid-2">
            <div class="form-group">
              <label class="form-label" for="loc-lat">Latitude *</label>
              <input id="loc-lat" type="number" step="any" class="input" required value="${existingLoc ? existingLoc.lat : -5.145}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="loc-lng">Longitude *</label>
              <input id="loc-lng" type="number" step="any" class="input" required value="${existingLoc ? existingLoc.lng : 119.435}" />
            </div>
          </div>

          <div class="form-grid-2">
            <div class="form-group">
              <label class="form-label" for="loc-cat">Kategori</label>
              <select id="loc-cat" class="select">
                <option value="Data Manual" ${existingLoc?.category === 'Data Manual' ? 'selected' : ''}>Data Manual</option>
                <option value="Hub Transportasi" ${existingLoc?.category === 'Hub Transportasi' ? 'selected' : ''}>Hub Transportasi</option>
                <option value="Pusat Niaga" ${existingLoc?.category === 'Pusat Niaga' ? 'selected' : ''}>Pusat Niaga</option>
                <option value="Landmark & Pusat Kota" ${existingLoc?.category === 'Landmark & Pusat Kota' ? 'selected' : ''}>Landmark &amp; Pusat Kota</option>
                <option value="Pendidikan & Layanan" ${existingLoc?.category === 'Pendidikan & Layanan' ? 'selected' : ''}>Pendidikan &amp; Layanan</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="loc-addr">Alamat</label>
              <input id="loc-addr" class="input" value="${escapeHtml(existingLoc?.address || 'Kota Makassar')}" />
            </div>
          </div>

          <div class="form-group">
            <div class="form-label">
              <span>Hubungkan ke Tetangga &amp; Jarak (km / menit)</span>
              <button type="button" id="modal-osrm-fetch-btn" class="btn btn-secondary btn-sm">
                <i data-lucide="globe"></i>
                <span>Isi via OSRM (Jika Online)</span>
              </button>
            </div>
            <span class="form-hint">Isi jarak jalan manual (&ge; jarak garis lurus Haversine) atau klik tombol OSRM di atas bila terhubung internet. Lokasi baru diberi label <strong>Data manual</strong>.</span>
            <div style="border:1px solid var(--border);border-radius:8px;max-height:200px;overflow-y:auto">
              <div style="display:grid;grid-template-columns:1.4fr 100px 95px;gap:8px;padding:6px 8px;background:var(--bg-subtle);font-size:11px;font-weight:600;border-bottom:1px solid var(--border)">
                <span>Tetangga</span><span>Jarak (km)</span><span>Durasi (mnt)</span>
              </div>
              ${neighborsRowsHtml}
            </div>
          </div>

          <div id="modal-error-msg" class="form-hint" style="color:var(--danger)"></div>

          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px">
            <button type="button" class="btn btn-secondary" id="modal-cancel-btn">Batal</button>
            <button type="submit" class="btn btn-primary">${isEdit ? 'Simpan Perubahan' : 'Tambah Lokasi'}</button>
          </div>
        </form>
      `,
      (modalEl) => {
        refreshIcons(modalEl);
        modalEl.querySelector('#modal-cancel-btn')?.addEventListener('click', closeModal);

        modalEl.querySelector('#modal-osrm-fetch-btn')?.addEventListener('click', async () => {
          const lat = Number(modalEl.querySelector('#loc-lat').value);
          const lng = Number(modalEl.querySelector('#loc-lng').value);
          const checkedRows = Array.from(modalEl.querySelectorAll('.neighbor-link-row')).filter(
            (row) => row.querySelector('.modal-neighbor-cb').checked
          );
          if (checkedRows.length === 0) {
            showToast('Pilih minimal 1 tetangga terlebih dahulu.', 'error');
            return;
          }
          const btn = modalEl.querySelector('#modal-osrm-fetch-btn');
          btn.disabled = true;
          try {
            for (const row of checkedRows) {
              const target = this.dataStore.getLocationById(row.dataset.neighborId);
              const url = `https://router.project-osrm.org/route/v1/driving/${lng},${lat};${target.lng},${target.lat}?overview=false`;
              const res = await fetch(url);
              if (!res.ok) throw new Error('OSRM tidak dapat dijangkau');
              const data = await res.json();
              if (data.code !== 'Ok' || !data.routes?.length) throw new Error('Rute OSRM kosong');
              row.querySelector('.modal-neighbor-dist').value = (data.routes[0].distance / 1000).toFixed(2);
              row.querySelector('.modal-neighbor-dur').value = (data.routes[0].duration / 60).toFixed(1);
            }
            showToast('Jarak dan durasi tetangga berhasil diambil dari OSRM.', 'success');
          } catch {
            showToast('OSRM tidak dapat dijangkau (offline). Silakan isi jarak manual.', 'error');
          } finally {
            btn.disabled = false;
          }
        });

        modalEl.querySelector('#location-modal-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          const errEl = modalEl.querySelector('#modal-error-msg');
          errEl.textContent = '';

          try {
            const payload = {
              name: modalEl.querySelector('#loc-name').value,
              shortName: modalEl.querySelector('#loc-short').value,
              lat: Number(modalEl.querySelector('#loc-lat').value),
              lng: Number(modalEl.querySelector('#loc-lng').value),
              category: modalEl.querySelector('#loc-cat').value,
              address: modalEl.querySelector('#loc-addr').value,
              isManual: true,
              source: 'Data manual'
            };

            const neighborLinks = [];
            modalEl.querySelectorAll('.neighbor-link-row').forEach((row) => {
              if (row.querySelector('.modal-neighbor-cb').checked) {
                neighborLinks.push({
                  neighborId: row.dataset.neighborId,
                  distanceKm: Number(row.querySelector('.modal-neighbor-dist').value),
                  durationMin: Number(row.querySelector('.modal-neighbor-dur').value),
                  isManual: true
                });
              }
            });

            if (isEdit) {
              this.dataStore.updateLocation(existingLoc.id, payload, neighborLinks);
              showToast(`Lokasi "${payload.name}" berhasil diperbarui.`, 'success');
            } else {
              this.dataStore.addLocation(payload, neighborLinks);
              showToast(`Lokasi manual "${payload.name}" berhasil ditambahkan.`, 'success');
            }

            closeModal();
            this.#renderLocations(document.getElementById('page-content'));
            refreshIcons(document.getElementById('page-content'));
          } catch (err) {
            errEl.textContent = err.message;
          }
        });
      }
    );
  }

  // =========================================================================
  // 6. ABOUT PROJECT PAGE
  // =========================================================================
  #renderAbout(container) {
    const stats = this.dataStore.computeNetworkStats();
    const meta = this.dataStore.metadata;

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-heading">About Project</h2>
          <p class="page-subtitle">Dokumentasi teknis studi kasus Sistem Rute &amp; Logistik Kurir Kota Makassar.</p>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Deskripsi Sistem</h3>
          <span class="badge badge-blue">RouteFlow v1.0.0</span>
        </div>
        <div class="card-body" style="display:flex;flex-direction:column;gap:10px">
          <p style="margin:0">
            <strong>RouteFlow</strong> adalah aplikasi web berbasis graf tanpa build step (HTML, CSS, dan ES Modules JavaScript murni) yang dirancang untuk membantu analisis dan optimasi rute pengantaran paket antar ${stats.totalLocations} titik logistik utama di Kota Makassar menggunakan jarak jalan riil.
          </p>
        </div>
      </div>

      <div class="compare-grid">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Algoritma yang Diimplementasikan</h3>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:10px;font-size:13.5px">
            <div><strong>1. Dijkstra Shortest Path:</strong> Pencarian jalur terpendek berbasis prioritas jarak akumulatif <span class="mono">g(n)</span>.</div>
            <div><strong>2. A* Heuristic Search:</strong> Pencarian terarah dengan <span class="mono">f(n) = g(n) + h(n)</span> menggunakan jarak garis lurus Haversine yang diverifikasi <em>admissible</em>.</div>
            <div><strong>3. TSP Nearest Neighbor &amp; Brute Force:</strong> Penentuan urutan kunjungan multi-titik (termasuk mode pulang-pergi) serta evaluasi selisih terhadap solusi optimal eksak hingga ${MAX_BRUTE_FORCE_POINTS} titik.</div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Sumber Data &amp; Transparansi</h3>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:10px;font-size:13.5px">
            <div><strong>Koordinat Lokasi:</strong> ${escapeHtml(meta.coordinateSource)} (diverifikasi untuk Makassar).</div>
            <div><strong>Jarak &amp; Durasi Jalan:</strong> ${escapeHtml(meta.distanceSource)}, diambil pada <strong>${escapeHtml(meta.fetchedAt)}</strong>.</div>
            <div><strong>Data Riil vs Simulasi:</strong> Seluruh jarak edge, durasi tempuh, dan geometri jalan berasal dari snapshot OSRM statis. Hanya penghitung <em>Routes Calculated</em> pada sesi browser yang berlabel <strong>Simulasi</strong>, serta lokasi tambahan pengguna berlabel <strong>Data manual</strong>.</div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Keterbatasan Model</h3>
        </div>
        <div class="card-body" style="display:flex;flex-direction:column;gap:8px;font-size:13.5px;color:var(--text-secondary)">
          <div>&bull; Graf menggunakan snapshot jarak dan durasi berkendara statis dari OSRM sehingga belum memodelkan kemacetan lalu lintas waktu nyata, penutupan jalan mendadak, atau jam sibuk.</div>
          <div>&bull; Graf bersifat jarang (setiap simpul terhubung ke 3&ndash;6 tetangga terdekat), sehingga rute antar dua titik selalu melalui koridor graf yang dimodelkan, bukan seluruh jaringan jalan lokal tingkat gang.</div>
          <div>&bull; Heuristik TSP Nearest Neighbor bersifat greedy dan tidak menjamin solusi optimal global; perbandingan Brute Force dibatasi maksimal ${MAX_BRUTE_FORCE_POINTS} titik agar tetap responsif di browser.</div>
        </div>
      </div>
    `;
  }

  #algoDisplayName(algo) {
    if (algo === 'dijkstra') return 'Dijkstra';
    if (algo === 'astar') return 'A* Search';
    if (algo === 'tsp-nn') return 'TSP Nearest Neighbor';
    return 'Graf Makassar';
  }
}

const app = new RouteFlowApp();
app.init();
