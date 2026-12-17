/**
 * Shared UI utilities: HTML escaping, Lucide icon hydration, Toast, Modal, and shared markup blocks.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function refreshIcons(root = document) {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons({ root });
  }
}

export function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const iconName =
    type === 'success' ? 'check-circle-2' : type === 'error' ? 'alert-circle' : 'info';

  toast.innerHTML = `
    <i data-lucide="${iconName}" style="width:18px;height:18px;flex-shrink:0;margin-top:1px"></i>
    <div style="flex:1">${escapeHtml(message)}</div>
    <button type="button" class="btn-ghost" style="border:none;padding:2px;cursor:pointer;line-height:1" aria-label="Tutup notifikasi">&times;</button>
  `;
  toast.querySelector('button')?.addEventListener('click', () => toast.remove());
  container.appendChild(toast);
  refreshIcons(toast);

  setTimeout(() => {
    toast.remove();
  }, 2600);
}

export function openModal(title, bodyHtml, onMount = null) {
  const backdrop = document.getElementById('modal-root');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  if (!backdrop || !titleEl || !bodyEl) return;

  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  backdrop.classList.remove('hidden');
  refreshIcons(backdrop);

  if (typeof onMount === 'function') {
    onMount(bodyEl);
  }
}

export function closeModal() {
  const backdrop = document.getElementById('modal-root');
  if (!backdrop) return;
  backdrop.classList.add('hidden');
  const bodyEl = document.getElementById('modal-body');
  if (bodyEl) bodyEl.innerHTML = '';
}

export function renderAttributionBar(metadata) {
  const dateStr = escapeHtml(metadata?.fetchedAt || '2026-12-17');
  return `
    <div class="attribution-bar">
      <span>
        <strong>Sumber Data:</strong> Jarak jalan: OpenStreetMap contributors via OSRM, diambil pada ${dateStr}.
      </span>
      <span class="badge badge-neutral">Graf Statis Offline</span>
    </div>
  `;
}

export function renderRouteTimeline(result, dataStore) {
  if (!result || !result.found) return '';

  const items = [];

  if (result.algorithm === 'tsp-nn' && Array.isArray(result.legs) && result.legs.length > 0) {
    let cumDist = 0;
    let cumDur = 0;

    result.visitOrder.forEach((locId, idx) => {
      const loc = dataStore.getLocationById(locId);
      const isStart = idx === 0;
      const isEnd = idx === result.visitOrder.length - 1;
      const leg = idx > 0 ? result.legs[idx - 1] : null;
      if (leg) {
        cumDist += leg.distanceKm;
        cumDur += leg.durationMin;
      }

      const nodeClass = isStart ? 'start' : isEnd ? 'end' : 'stop';
      const viaInfo =
        leg && leg.path.length > 2
          ? `Via ${leg.path
              .slice(1, -1)
              .map((pid) => dataStore.getLocationById(pid)?.shortName || pid)
              .join(' → ')}`
          : isStart
            ? 'Titik keberangkatan kurir'
            : 'Rute langsung antar simpul';

      items.push(`
        <div class="timeline-item">
          <div class="timeline-rail">
            <span class="timeline-node ${nodeClass}"></span>
            ${!isEnd ? '<span class="timeline-line"></span>' : ''}
          </div>
          <div class="timeline-content">
            <div>
              <div class="timeline-title">${idx + 1}. ${escapeHtml(loc?.name || locId)}</div>
              <div class="timeline-sub">${escapeHtml(viaInfo)}</div>
            </div>
            <div class="timeline-metric">
              ${
                leg
                  ? `+${leg.distanceKm.toFixed(2)} km<br/><span class="timeline-sub">Total ${cumDist.toFixed(2)} km · ${cumDur.toFixed(1)} mnt</span>`
                  : '<span class="badge badge-green">Start</span>'
              }
            </div>
          </div>
        </div>
      `);
    });
    return `<div class="timeline">${items.join('')}</div>`;
  }

  let cumDist = 0;
  let cumDur = 0;

  result.path.forEach((locId, idx) => {
    const loc = dataStore.getLocationById(locId);
    const isStart = idx === 0;
    const isEnd = idx === result.path.length - 1;
    const seg = idx > 0 ? result.segments[idx - 1] : null;

    if (seg) {
      cumDist += seg.distanceKm;
      cumDur += seg.durationMin;
    }

    const nodeClass = isStart ? 'start' : isEnd ? 'end' : '';
    const roleLabel = isStart
      ? 'Titik Awal'
      : isEnd
        ? result.roundTrip
          ? 'Kembali ke Titik Awal'
          : 'Titik Tujuan'
        : 'Simpul Perantara';

    items.push(`
      <div class="timeline-item">
        <div class="timeline-rail">
          <span class="timeline-node ${nodeClass}"></span>
          ${!isEnd ? '<span class="timeline-line"></span>' : ''}
        </div>
        <div class="timeline-content">
          <div>
            <div class="timeline-title">${escapeHtml(loc?.name || locId)}</div>
            <div class="timeline-sub">${escapeHtml(roleLabel)}${seg?.isManual ? ' · Data manual' : ''}</div>
          </div>
          <div class="timeline-metric">
            ${
              seg
                ? `+${seg.distanceKm.toFixed(2)} km<br/><span class="timeline-sub">Total ${cumDist.toFixed(2)} km · ${cumDur.toFixed(1)} mnt</span>`
                : '<span class="badge badge-green">Start</span>'
            }
          </div>
        </div>
      </div>
    `);
  });

  return `<div class="timeline">${items.join('')}</div>`;
}

export function renderMapLegend({ includeExplored = false } = {}) {
  return `
    <div class="map-legend">
      <span class="legend-item"><span class="legend-dot start"></span> Titik Awal</span>
      <span class="legend-item"><span class="legend-dot end"></span> Titik Tujuan</span>
      <span class="legend-item"><span class="legend-dot mid"></span> Simpul Perantara</span>
      ${
        includeExplored
          ? '<span class="legend-item"><span class="legend-dot explored"></span> Simpul Diperiksa</span>'
          : ''
      }
      <span class="legend-item"><span class="legend-line"></span> Jalur Jalan (OSRM)</span>
    </div>
  `;
}
