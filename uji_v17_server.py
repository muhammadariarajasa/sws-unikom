# -*- coding: utf-8 -*-
"""
Uji v2.4: mesin v1.7 di server.
  1. data sensor 12 hari (tiap ~30 detik, penghitung hujan kumulatif) -> pemanasan + isi mundur -> baris v17_logs
  2. langkah berkala hanya menambah blok baru (tanpa duplikat)
  3. paket ESP32 v1.7 asli didahulukan (server tidak menulis bila ada)
  4. /api/v17/terbaru menampilkan hasil server; batas OFFLINE logger utama tetap 60 detik
Butuh PostgreSQL uji (lihat uji_backend.py). Jalankan: python tests/uji_v17_server.py
"""
import math
import os
import random
import subprocess
import sys
from datetime import timedelta

DB = "postgresql://postgres@/uji_v17?host=/tmp/pg&port=5433"
PSQL = ["/usr/lib/postgresql/16/bin/psql", "-h", "/tmp/pg", "-p", "5433", "-U", "postgres", "-q"]
subprocess.run(PSQL + ["-c", "drop database if exists uji_v17"], check=True)
subprocess.run(PSQL + ["-c", "create database uji_v17"], check=True)
os.environ.update(DATABASE_URL=DB, STASIUN_UTAMA="wangunsari", V17_SERVER="0", TANGGAL_PINDAH_LAPANGAN="",
                  V17_DIR_MODEL=os.path.join(os.path.dirname(os.path.abspath(__file__)), "model_uji"))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402
import v17_server  # noqa: E402
from database import SessionLocal  # noqa: E402
from models import SensorLog, V17Log, now_wib  # noqa: E402

GAGAL = 0


def ok(c, pesan):
    global GAGAL
    print(("LULUS " if c else "GAGAL ") + pesan)
    GAGAL += 0 if c else 1


with TestClient(main.app) as klien:
    db = SessionLocal()
    random.seed(1)
    kini = now_wib().replace(microsecond=0)
    t = kini - timedelta(days=12)
    hujan = 50.0
    baris = []
    while t < kini - timedelta(seconds=40):
        jam = t.hour + t.minute / 60
        T = 21 + 5 * math.sin((jam - 9) / 24 * 2 * math.pi) + random.gauss(0, .2)
        RH = min(100, max(30, 85 - 3 * (T - 20) + random.gauss(0, 2)))
        if 14.5 < jam < 16 and t.day % 2 == 0:
            hujan += 0.2 if random.random() < 0.3 else 0
        baris.append(SensorLog(temp=T, hum=RH, press=880 + 1.2 * math.cos((jam - 10) / 12 * 2 * math.pi), wind_speed=1.5,
                               wind_dir=200, rain=round(hujan, 1),
                               solar=max(0, 900 * math.sin((jam - 6) / 12 * math.pi)) if 6 < jam < 18 else 0,
                               recorded_at=t, station="wangunsari"))
        t += timedelta(seconds=30)
    db.bulk_save_objects(baris); db.commit()

    lay = v17_server.LayananV17(SessionLocal, SensorLog, V17Log, "wangunsari", isi_mundur_sejak=kini - timedelta(days=3))
    n = lay.mulai_ulang(db, kini)
    jml = db.query(V17Log).filter(V17Log.versi == v17_server.VERSI).count()
    ok(400 <= n <= 440 and jml == n, f"pemanasan + isi mundur 3 hari menulis {n} keluaran (harapan ~432, tiap 10 menit)")
    ok(lay.langkah(db) == 0, "langkah tanpa data baru tidak menulis apa pun")
    r = db.query(V17Log).order_by(V17Log.recorded_at.desc()).first()
    ok(r.p_hujan is not None and 0 <= r.p_hujan <= 1 and r.status in ("AMAN", "WASPADA", "BAHAYA")
       and r.et0_rasio is not None and r.faktor_irigasi is not None,
       f"keluaran terakhir lengkap: p_hujan {r.p_hujan}, status {r.status}, rasio ET0 {r.et0_rasio}, faktor {r.faktor_irigasi}")
    hujan_siang = db.query(V17Log).filter(V17Log.hujan_1j > 0).count()
    ok(hujan_siang > 0, f"hujan dari penghitung kumulatif terbaca ({hujan_siang} blok dengan hujan)")

    # data baru 25 menit -> 2 atau 3 blok baru
    t2 = kini
    for i in range(50):
        db.add(SensorLog(temp=22, hum=80, press=880.5, wind_speed=1, wind_dir=180, rain=round(hujan, 1), solar=300,
                         recorded_at=t2 + timedelta(seconds=30 * i), station="wangunsari"))
    db.commit()
    n2 = lay.langkah(db)
    ok(2 <= n2 <= 3, f"langkah berkala menambah {n2} blok baru")
    ok(lay.langkah(db) == 0, "tidak ada duplikat saat langkah diulang")

    # ESP32 asli didahulukan
    t3 = t2 + timedelta(seconds=30 * 50)
    db.add(V17Log(station="wangunsari", utc=0, recorded_at=t3 + timedelta(minutes=10), versi="1.7", p_hujan=0.9, status="WASPADA"))
    for i in range(40):
        db.add(SensorLog(temp=22, hum=80, press=880.5, wind_speed=1, wind_dir=180, rain=round(hujan, 1), solar=300,
                         recorded_at=t3 + timedelta(seconds=30 * i), station="wangunsari"))
    db.commit()
    sebelum = db.query(V17Log).filter(V17Log.versi == v17_server.VERSI).count()
    lay.langkah(db)
    sesudah = db.query(V17Log).filter(V17Log.versi == v17_server.VERSI).count()
    ok(sesudah - sebelum <= 1, f"paket ESP32 v1.7 didahulukan (server menulis {sesudah - sebelum} blok di sekitar paket ESP32)")

    # API
    j = klien.get("/api/v17/terbaru?stasiun=wangunsari").json()
    ok(j.get("tersedia") is True and j.get("p_hujan") is not None, f"/api/v17/terbaru tersedia (versi {j.get('versi')})")
    st = klien.get("/api/v17/server").json()
    ok("aktif" in st, f"/api/v17/server menjawab: {st}")
    # batas offline logger tetap 60 detik walau ada keluaran server
    db.query(V17Log).filter(V17Log.versi != v17_server.VERSI).delete(); db.commit()
    db.add(SensorLog(temp=22, hum=80, press=880, wind_speed=1, wind_dir=180, rain=1, solar=0,
                     recorded_at=now_wib() - timedelta(minutes=5), station="wangunsari"))
    db.query(SensorLog).filter(SensorLog.recorded_at > now_wib() - timedelta(minutes=4)).delete(); db.commit()
    live = klien.get("/api/weather/live?stasiun=wangunsari").json()
    ok(live.get("source") == "POSTGRESQL_STALE_DATA", f"data 5 menit lalu tetap dianggap terputus untuk logger lama ({live.get('source')})")
    # v2.4: sensor angin rusak (0 terus walau siang terik) -> ditandai, data angin tidak dipakai mesin v1.7
    db.query(SensorLog).delete(); db.commit()
    t0 = now_wib() - timedelta(hours=2)
    for i in range(240):
        db.add(SensorLog(temp=25, hum=70, press=880, wind_speed=0.0, wind_dir=45, rain=1, solar=700,
                         recorded_at=t0 + timedelta(seconds=30 * i), station="wangunsari", sensor_ok=31))
    db.commit()
    main._CEK_ANGIN.clear()
    live = klien.get("/api/weather/live?stasiun=wangunsari").json()
    ok(live["sensor_health"]["wind"] is False and "wind" in live.get("catatan_sensor", {}),
       f"angin 0 terus saat terik terdeteksi rusak: {live.get('catatan_sensor')}")
    data_api_mod = __import__("data_api"); data_api_mod._CACHE.clear()
    r = klien.get("/api/data/riwayat?jam=3&stasiun=wangunsari").json()
    arah = [d["wind_dir"] for d in r["data"] if d["wind_dir"] is not None]
    ok(arah and all(abs(a_ - 45) < 0.5 for a_ in arah), f"riwayat arah angin tetap terisi walau kecepatan 0 ({len(arah)} titik, ~45 derajat)")
    q = v17_server.QC()
    for i in range(70):
        d, _, bit = q.terapkan({"T": 25, "RH": 70, "P": 880, "u": 0.0, "g": 0.0, "arah": 45, "ghi": 700}, 0, 30, 1000 + 30 * i)
    ok(q.angin_rusak and isinstance(d["u"], float) and math.isnan(d["u"]) and bit & 8, "QC mesin v1.7: angin rusak -> NaN (ET0 pakai 2 m/s, FIS-0 tanpa hembusan)")
    d, _, bit = q.terapkan({"T": 25, "RH": 70, "P": 880, "u": 1.2, "g": 2.0, "arah": 45, "ghi": 700}, 0, 30, 9999)
    ok(not q.angin_rusak and d["u"] == 1.2, "angin bergerak lagi -> status rusak hilang otomatis")
    malam = v17_server.QC()
    for i in range(200):
        malam.terapkan({"T": 18, "RH": 95, "P": 880, "u": 0.0, "g": 0.0, "arah": 45, "ghi": 0}, 0, 30, 30 * i)
    ok(not malam.angin_rusak, "angin 0 di malam hari (tenang) TIDAK dianggap rusak")
    h = klien.get("/api/hijriah?tanggal=2026-12-20").json()
    ok(h.get("teks") == "11 Rajab 1448 H", f"tanggal Hijriah Kemenag 20 Des 2026: {h.get('teks')}")
    ok(klien.get("/api/hijriah?tanggal=2028-02-01").json()["tersedia"] is False, "di luar tabel Kemenag -> tidak ditampilkan")
    db.close()

print("JUMLAH GAGAL:", GAGAL)
sys.exit(1 if GAGAL else 0)
