# RouteFlow — Sistem Rute & Logistik Kurir Kota Makassar

Aplikasi web berbasis graf (tanpa build step) untuk mencari rute pengantaran paket terpendek antar titik di Kota Makassar menggunakan **data jarak jalan riil** dari OpenStreetMap melalui OSRM.

## Struktur Proyek

```text
.
├── index.html
├── README.md
├── css/
│   └── style.css
├── data/
│   ├── locations.json      # 15 lokasi terverifikasi dari OpenStreetMap Nominatim
│   ├── distances.json      # Matriks & graf jarang berbobot jarak jalan riil OSRM
│   └── geometry.json       # Geometri polyline jalan dari OSRM /route
├── js/
│   ├── app.js              # Router hash, state manajemen, dan halaman UI
│   ├── astar.js            # Algoritma A* Search + assert admissibility Haversine
│   ├── data.js             # Loader JSON statis dan CRUD Location Data
│   ├── dijkstra.js         # Algoritma Dijkstra Shortest Path
│   ├── graph.js            # Struktur data WeightedGraph, MinHeap, Haversine
│   ├── map.js              # Visualisasi peta Leaflet + animasi rute
│   ├── tsp.js              # TSP Nearest Neighbor & pembanding Brute Force (<= 7 titik)
│   └── ui.js               # Komponen UI, modal, toast, dan timeline
├── scripts/
│   └── build-data.mjs      # Skrip Node pengambil matriks & geometri OSRM (offline snapshot)
└── tests/
    └── algorithms.test.mjs # Unit test Node (verifikasi Dijkstra == A* pada 225 pasang)
```

## Cara Menjalankan

Jalankan server statis sederhana dari direktori proyek:

```bash
python -m http.server 8080
# atau
npx serve -p 8080
```

Kemudian buka `http://localhost:8080` di browser.

## Pengujian Algoritma (Node)

```bash
node --test tests/algorithms.test.mjs
```

## Regenerasi Data Jarak Riil (Opsional)

Dataset OSRM sudah tersimpan statis di folder `data/`. Jika ingin memperbarui snapshot dari OSRM:

```bash
node scripts/build-data.mjs
```

## Sumber Data & Transparansi

- **Koordinat:** OpenStreetMap Nominatim (`nominatim.openstreetmap.org`).
- **Jarak, Durasi & Geometri Jalan:** OpenStreetMap contributors via OSRM (`router.project-osrm.org`), diambil pada `2026-12-17`.
- **Simulasi:** Penghitung jumlah rute yang dihitung pada sesi (`Routes Calculated`) berlabel *Simulasi*, sedangkan lokasi tambahan pengguna berlabel *Data manual*.
