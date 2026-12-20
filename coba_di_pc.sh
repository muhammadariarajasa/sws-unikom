#!/usr/bin/env bash
# Coba Smart Weather Station UNIKOM v2 di PC (macOS / Linux). Butuh Docker Desktop / Docker Engine.
set -e
cd "$(dirname "$0")"
DC="docker compose -p swslokal -f docker-compose.yml -f docker-compose.lokal.yml"
docker version >/dev/null 2>&1 || { echo "Docker belum berjalan. Buka Docker Desktop lalu ulangi."; exit 1; }
echo "[1/4] Menjalankan server (pertama kali 5-15 menit)..."
$DC up -d --build
echo "[2/4] Menunggu server siap..."
for i in $(seq 1 60); do curl -fs http://localhost:8080/api/health >/dev/null 2>&1 && break; sleep 5; done
echo "[3/4] Mengisi data contoh 7 hari..."
$DC exec -T backend python isi_data_contoh.py
echo "[4/4] Buka http://localhost:8080  (login uji: dev / cobalokal123). Hentikan: $DC down"
(command -v open >/dev/null && open http://localhost:8080) || (command -v xdg-open >/dev/null && xdg-open http://localhost:8080) || true
$DC exec -T backend python isi_data_contoh.py --terus
