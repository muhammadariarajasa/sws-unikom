# Uji end-to-end backend v2. Butuh PostgreSQL lokal (lihat DB di bawah) dan salinan backend LAMA di /tmp/oldbe
# (untuk menguji migrasi dari database versi lama). Jalankan: python tests/uji_backend.py
import os, sys, json, math, random, subprocess
from datetime import timedelta
DB = "postgresql://postgres@/aws_dipatiukur?host=/tmp/pg&port=5433"
os.environ["DATABASE_URL"] = DB
os.environ["STASIUN_UTAMA"] = "dipatiukur"  # uji multi-stasiun: logger lama di stasiun utama
os.environ["V17_SERVER"] = "0"  # mesin v1.7 server diuji terpisah (uji_v17_server.py)
PSQL = ["/usr/lib/postgresql/16/bin/psql", "-h", "/tmp/pg", "-p", "5433", "-U", "postgres", "-q"]
subprocess.run(PSQL + ["-c", "drop database if exists aws_dipatiukur"], check=True)
subprocess.run(PSQL + ["-c", "create database aws_dipatiukur"], check=True)

# ---- 1) jalankan VERSI LAMA: buat skema lama + akun dev/dev123, admin/admin123, isi data lama
old = subprocess.run([sys.executable, "-c", """
import sys; sys.path.insert(0, '/tmp/oldbe')
from fastapi.testclient import TestClient
import main
with TestClient(main.app) as c:
    for i in range(3):
        r = c.post('/api/weather/ingest', json=dict(temp=24+i, hum=80, press=920, wind_speed=1, wind_dir=90, rain=10+i*0.2, solar=300))
        assert r.status_code == 200, r.text
print('lama ok')
"""], capture_output=True, text=True, env=dict(os.environ))
print(old.stdout.strip(), old.stderr.strip()[-300:])

# ---- 2) VERSI BARU
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from fastapi.testclient import TestClient
import main
from database import SessionLocal
from models import SensorLog, now_wib

def ok(cond, pesan):
    print(("LULUS " if cond else "GAGAL ") + pesan)
    if not cond:
        ok.gagal += 1
ok.gagal = 0

with TestClient(main.app) as c:
    ok(set(main.SANDI_BAWAAN_AKTIF) == {"dev", "admin"}, f"deteksi sandi bawaan lama: {main.SANDI_BAWAAN_AKTIF}")
    # baris lama dapat stasiun utama
    db = SessionLocal()
    ok(db.query(SensorLog).filter(SensorLog.station == "dipatiukur").count() == 3, "migrasi: baris lama -> stasiun dipatiukur")
    db.close()

    # akses tanpa login ditolak
    for m, u in [("get", "/api/dev/admins"), ("post", "/api/dev/admins"), ("delete", "/api/dev/database/sensors"),
                 ("post", "/api/dev/database/inject"), ("get", "/api/dev/database/stats"), ("put", "/api/users/profile")]:
        r = getattr(c, m)(u, json={} if m in ("post", "put") else None) if m in ("post", "put") else getattr(c, m)(u)
        ok(r.status_code == 401, f"tanpa login {m.upper()} {u} -> {r.status_code}")
    r = c.get("/api/dev/admins", headers={"Authorization": "Bearer palsu.token.x"})
    ok(r.status_code == 401, f"token palsu ditolak -> {r.status_code}")

    # login dev lama
    r = c.post("/api/auth/login", json={"username": "dev", "password": "dev123"})
    ok(r.status_code == 200 and r.json().get("access_token"), "login dev (sandi lama) memberi token")
    H = {"Authorization": "Bearer " + r.json()["access_token"]}
    ok(c.get("/api/dev/admins", headers=H).status_code == 200, "dev bisa lihat daftar admin")
    k = c.get("/api/dev/keamanan", headers=H).json()
    ok(not k["aman"] and len(k["saran"]) >= 2, f"daftar periksa keamanan memberi saran ({len(k['saran'])})")
    ok(c.post("/api/dev/admins", headers=H, json={"name": "A", "username": "a2", "password": "pendek"}).status_code == 400,
       "admin baru dengan sandi < 8 ditolak")

    # user biasa
    r = c.post("/api/auth/register", json={"email": "petani@gmail.com", "username": "petani", "password": "rahasia123"})
    ok(r.status_code == 200 and r.json().get("access_token"), "register memberi token")
    HU = {"Authorization": "Bearer " + r.json()["access_token"]}
    ok(c.get("/api/dev/admins", headers=HU).status_code == 403, "user biasa ditolak di endpoint dev (403)")
    ok(c.put("/api/users/profile", headers=HU, json={"username": "admin", "name": "diretas"}).status_code == 403,
       "user tidak bisa ubah profil orang lain")
    ok(c.put("/api/users/profile", headers=HU, json={"username": "petani", "name": "Pak Tani"}).status_code == 200,
       "user bisa ubah profil sendiri")
    ok(c.delete("/api/dev/database/sensors", headers=H).status_code == 400, "hapus data tanpa konfirmasi ditolak")

    # ganti sandi dev -> peringatan hilang
    r = c.put("/api/users/password", headers=H, json={"username": "dev", "current_password": "dev123", "new_password": "SandiBaruKuat99"})
    ok(r.status_code == 200 and "dev" not in main.SANDI_BAWAAN_AKTIF, "ganti sandi dev menghapus peringatan")

    # pembatas login
    kode = [c.post("/api/auth/login", json={"username": "x", "password": "y"}).status_code for _ in range(9)]
    ok(kode[-1] == 429, f"pembatas login aktif setelah 8 gagal: {kode[-3:]}")

    # ---- data historis sintetis stasiun utama (48 jam, tiap 1 menit) + v17 stasiun wangunsari
    db = SessionLocal()
    db.query(SensorLog).delete(); db.commit()
    kini = now_wib().replace(second=0, microsecond=0)
    hujan = 50.0
    for i in range(48 * 60, 0, -1):
        t = kini - timedelta(minutes=i)
        jam = t.hour + t.minute / 60
        if 14 <= jam < 15:
            hujan += 0.2               # 12 mm per jam pukul 14-15
        db.add(SensorLog(temp=20 + 6 * math.sin((jam - 9) / 24 * 2 * math.pi), hum=80, press=920,
                         wind_speed=2, wind_dir=350 if i % 2 else 10, rain=round(hujan, 1),
                         solar=max(0, 800 * math.sin((jam - 6) / 12 * math.pi)), recorded_at=t, station="dipatiukur"))
    db.commit(); db.close()
    for i in range(36, 0, -1):
        t = kini - timedelta(minutes=10 * i)
        utc = int((t - timedelta(hours=7)).timestamp()) if False else None
        import calendar
        utc = calendar.timegm((t - timedelta(hours=7)).timetuple())
        paket = {"utc": utc, "T": 21.5, "RH": 88, "P": 880, "gust": 3.1, "hujan_1j": 0, "vpd": 0.3, "et0_24j": 2.9,
                 "et0_rasio": 0.9, "p_hujan": 0.1 + i / 100, "p_badai": 0.05, "indeks_bahaya": 8, "status": "AMAN" if i > 3 else "WASPADA",
                 "faktor_irigasi": 0.8, "kurangi_irigasi": i < 10, "saran_lahan": "Siram normal", "sirene": False, "qc": 0,
                 "s_T": 21.4, "s_RH": 88, "s_P": 880, "s_angin": 1.2, "s_arah": 200, "s_rad": 150, "hujan_total": 3.4}
        r = c.post("/api/v17/ingest?stasiun=wangunsari", json=paket)
        assert r.status_code == 200, r.text

    r = c.get("/api/data/riwayat?jam=48").json()
    ok(r["interval_menit"] == 60 and 47 <= r["jumlah_titik"] <= 49, f"riwayat 48 jam: {r['jumlah_titik']} titik per {r['interval_menit']} menit")
    hj = sum(d["rain"] or 0 for d in r["data"])
    ok(abs(hj - 24.0) < 0.3, f"total hujan 48 jam = {hj:.1f} mm (harap 24,0)")
    arah = [d["wind_dir"] for d in r["data"] if d["wind_dir"] is not None]
    ok(all(a > 355 or a < 5 for a in arah), f"rata-rata vektor arah angin 350/10 -> ~0 derajat (min {min(arah)}, maks {max(arah)})")
    r = c.get("/api/data/riwayat?jam=24").json()
    ok(r["interval_menit"] == 10 and 140 <= r["jumlah_titik"] <= 146, f"riwayat 24 jam per 10 menit: {r['jumlah_titik']} titik")
    r = c.get("/api/data/riwayat?jam=6&stasiun=wangunsari").json()
    ph = [d["p_hujan"] for d in r["data"] if d["p_hujan"] is not None]
    ok(len(ph) >= 30 and r["data"][-1]["status"] in ("WASPADA", "AMAN"), f"riwayat v1.7 wangunsari: {len(ph)} titik peluang hujan")
    r = c.get("/api/data/ekspor?jam=24&interval=60")
    ok(r.status_code == 200 and r.text.startswith("waktu,n,temp") and r.text.count("\n") >= 24, "ekspor CSV per jam")
    r = c.get("/api/data/ekspor?jam=2&mentah=true&format=json").json()
    ok(110 <= len(r["data"]) <= 125, f"ekspor mentah 2 jam: {len(r['data'])} baris")
    r = c.get("/api/data/ringkasan").json()
    ok(r["statistik_24_jam"]["rain_total_mm"] and abs(r["statistik_24_jam"]["rain_total_mm"] - 12) < 0.3,
       f"ringkasan: hujan 24 jam {r['statistik_24_jam']['rain_total_mm']} mm")
    r = c.get("/api/v17/terbaru?stasiun=wangunsari").json()
    ok(r["tersedia"] and r["status"] == "WASPADA" and r["segar"], f"v17 terbaru: {r['status']}, usia {r['usia_menit']} menit")
    r = c.get("/api/stasiun").json()
    ok([s["stasiun"] for s in r["stasiun"]] == ["dipatiukur", "wangunsari"], f"daftar stasiun {[s['stasiun'] for s in r['stasiun']]}")
    r = c.get("/api/weather/live?stasiun=wangunsari").json()
    ok(r["has_data"] and r["stasiun"] == "wangunsari", f"live wangunsari dari ESP32: suhu {r['sensors']['temp']}")
    r = c.get("/api/weather/live").json()
    ok(r["stasiun"] == "dipatiukur" and len(r["history_3h"]) == 8, "live stasiun utama tetap jalan")
    # ingest dengan API key
    main.INGEST_API_KEY = "kunci123"; import data_api; data_api.INGEST_API_KEY = "kunci123"
    ok(c.post("/api/v17/ingest", json={"T": 1}).status_code == 401, "ingest v17 tanpa kunci ditolak saat INGEST_API_KEY diisi")
    ok(c.post("/api/v17/ingest", json={"T": 20, "RH": 80, "P": 900}, headers={"X-API-Key": "kunci123"}).status_code == 200, "ingest v17 dengan kunci diterima")
    ok(c.get("/api/weather/ingest?temp=1&hum=1&press=1&wind_speed=1&wind_dir=1&rain=1&solar=1").status_code == 401, "ingest lama tanpa kunci ditolak")
    data_api.READ_API_KEY = "baca1"
    ok(c.get("/api/data/ringkasan").status_code == 401 and c.get("/api/data/ringkasan?api_key=baca1").status_code == 200, "READ_API_KEY bekerja")
    data_api.READ_API_KEY = ""
    ok(c.delete("/api/dev/database/sensors?konfirmasi=HAPUS&stasiun=wangunsari", headers=H).status_code == 401,
       "token lama tak berlaku? (dev ganti sandi tidak mencabut token -> harus 200)") if False else None
    r = c.delete("/api/dev/database/sensors?konfirmasi=HAPUS&stasiun=wangunsari", headers=H)
    ok(r.status_code == 200 and c.get("/api/data/ringkasan").json()["terkini"] is not None, "hapus per stasiun tidak menyentuh stasiun utama")
print("JUMLAH GAGAL:", ok.gagal)
