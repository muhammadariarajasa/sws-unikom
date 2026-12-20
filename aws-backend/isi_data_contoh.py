"""
Isi database dengan DATA CONTOH (sintetis) untuk mencoba dasbor di PC sendiri.
JANGAN dijalankan di server produksi (swsunikom.com).

Pemakaian (dari folder proyek, saat container berjalan):
    docker compose exec backend python isi_data_contoh.py           # isi 7 hari data contoh
    docker compose exec backend python isi_data_contoh.py --terus   # + kirim data "langsung" tiap 30 detik

Yang dibuat (SEMUA PALSU/SINTETIS, bukan dari alat):
  - stasiun 'wangunsari' : paket ESP32 v1.7 tiap 10 menit selama 7 hari (sensor + peluang hujan/badai, status, irigasi)
"""
import calendar
import json
import math
import os
import random
import sys
import time
import urllib.request
from datetime import timedelta

from database import Base, SessionLocal, engine
from models import SensorLog, V17Log, now_wib

if os.getenv("IZINKAN_DATA_CONTOH", "0") != "1":
    sys.exit("Dibatalkan: IZINKAN_DATA_CONTOH tidak = 1. Data contoh hanya untuk PC uji (docker-compose.lokal.yml),\n"
             "bukan untuk server produksi.")

random.seed(7)
HARI = 7


def cuaca(t, elev_turun=0.0, hari_hujan=None):
    """Cuaca sintetis dataran tinggi Bandung: siklus harian + hujan sore pada hari tertentu."""
    jam = t.hour + t.minute / 60
    hari = t.timetuple().tm_yday
    hujan_hari = hari_hujan(hari) if hari_hujan else False
    temp = 22.5 - elev_turun + 4.5 * math.sin((jam - 9) / 24 * 2 * math.pi) + random.gauss(0, 0.15)
    hujan_aktif = hujan_hari and 14.5 <= jam < 16.5
    if hujan_aktif:
        temp -= 3.0
    hum = min(100, max(45, 92 - 3.2 * (temp - 18) + (8 if hujan_aktif else 0) + random.gauss(0, 1)))
    press = 921 - elev_turun * 8 + 1.2 * math.cos((jam - 10) / 12 * 2 * math.pi) + random.gauss(0, 0.08)
    angin = max(0, 1.6 + 1.8 * max(0, math.sin((jam - 8) / 12 * math.pi)) + (2.5 if hujan_aktif else 0) + random.gauss(0, 0.4))
    arah = (200 + 40 * math.sin(jam / 24 * 2 * math.pi) + random.gauss(0, 15)) % 360
    surya = max(0, 850 * math.sin((jam - 6) / 12 * math.pi)) * (0.25 if hujan_aktif else 1) if 6 <= jam <= 18 else 0
    laju_mm_per_menit = (0.12 if 15 <= jam < 16 else 0.05) if hujan_aktif else 0.0
    return temp, hum, press, angin, arah, surya, laju_mm_per_menit, hujan_hari, jam


HARI_HUJAN = lambda hari: hari % 3 != 0   # noqa: E731  (2 dari 3 hari hujan sore)


def paket_wangunsari(t, hujan_kum, menit=10):
    """Paket JSON persis seperti kiriman ESP32 v1.7 (nilai prakiraan meniru perilaku model)."""
    temp, hum, press, angin, arah, surya, laju, hujan_hari, jam = cuaca(t, 3.5, HARI_HUJAN)
    hujan_kum += laju * menit
    dasar = 0.08 + 0.10 * max(0, math.sin((jam - 8) / 14 * math.pi))
    if hujan_hari and 11.5 <= jam < 16.5:
        dasar += 0.55 * min(1, (jam - 11.5) / 2.5)
    p_hujan = min(0.97, max(0.01, dasar + random.gauss(0, 0.03)))
    p_badai = min(0.9, max(0.0, (p_hujan - 0.3) * 0.6 + random.gauss(0, 0.02)))
    indeks = 5 + 30.5 * min(p_badai / 0.26, 1) + (30 * min((p_badai - 0.26) / 0.10, 1) if p_badai > 0.26 else 0)
    status = "BAHAYA" if indeks >= 65 else ("WASPADA" if indeks >= 35 else "AMAN")
    vpd = max(0.05, 0.6108 * math.exp(17.27 * temp / (temp + 237.3)) * (1 - hum / 100))
    faktor = max(0.5, min(1.1, 0.55 + 0.45 * min(vpd / 0.9, 1.2) - (0.15 if p_hujan >= 0.45 else 0)))
    paket = {"utc": calendar.timegm((t - timedelta(hours=7)).timetuple()), "versi": "1.7", "T": round(temp, 2),
             "RH": round(hum, 1), "P": round(press, 1), "gust": round(angin * 1.6, 2), "hujan_1j": round(laju * 60, 1),
             "vpd": round(vpd, 3), "et0_24j": 3.4, "et0_rasio": 1.0, "p_hujan": round(p_hujan, 3),
             "p_badai": round(p_badai, 3), "indeks_bahaya": round(indeks, 1), "status": status,
             "faktor_irigasi": round(faktor, 2), "kurangi_irigasi": p_hujan >= 0.25,
             "saran_lahan": "Tunda (hujan diperkirakan <3 jam)" if p_hujan >= 0.5 else "Siram normal",
             "sirene": False, "qc": 0, "s_T": round(temp, 2), "s_RH": round(hum, 1), "s_P": round(press, 1),
             "s_angin": round(angin, 2), "s_arah": round(arah), "s_rad": round(surya), "hujan_total": round(hujan_kum, 1)}
    return paket, hujan_kum


def _terakhir(db, model, st, kolom_hujan):
    r = (db.query(model.recorded_at, kolom_hujan).filter(model.station == st)
         .order_by(model.recorded_at.desc()).first())
    return (r[0], float(r[1] or 0)) if r else (None, None)


def isi():
    """Isi 7 hari data contoh; bila sudah ada, isi CELAH sejak data terakhir sampai sekarang
    (mis. PC dimatikan semalam) agar grafik riwayat tetap bersambung."""
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    kini = now_wib().replace(second=0, microsecond=0)

    # Versi lama skrip ini juga membuat stasiun contoh 'dipatiukur'. Alat kini hanya di Wangunsari,
    # jadi sisa data contoh itu dihapus dari database UJI (skrip ini hanya jalan bila IZINKAN_DATA_CONTOH=1).
    lama = db.query(SensorLog).filter(SensorLog.station == "dipatiukur").delete(synchronize_session=False)
    db.commit()
    if lama:
        print(f"Data contoh lama 'dipatiukur' dihapus dari database uji: {lama} baris.")

    # ---- Wangunsari: paket ESP32 v1.7 tiap 10 menit
    akhir, hujan_kum = _terakhir(db, V17Log, "wangunsari", V17Log.hujan_total)
    t = kini - timedelta(days=HARI) if akhir is None else max(akhir + timedelta(minutes=10), kini - timedelta(days=HARI))
    hujan_kum = 40.0 if hujan_kum is None else hujan_kum
    v17, sensor = [], []
    while t < kini:
        pk, hujan_kum = paket_wangunsari(t, hujan_kum)
        v17.append(V17Log(station="wangunsari", utc=pk["utc"], recorded_at=t, versi="1.7", T=pk["T"], RH=pk["RH"],
                          P=pk["P"], gust=pk["gust"], hujan_1j=pk["hujan_1j"], vpd=pk["vpd"], et0_24j=3.4, et0_rasio=1.0,
                          p_hujan=pk["p_hujan"], p_badai=pk["p_badai"], indeks_bahaya=pk["indeks_bahaya"],
                          status=pk["status"], faktor_irigasi=pk["faktor_irigasi"], kurangi_irigasi=pk["kurangi_irigasi"],
                          saran_lahan=pk["saran_lahan"], sirene=False, qc=0, hujan_total=pk["hujan_total"],
                          raw_json=json.dumps(pk)))
        sensor.append(SensorLog(temp=pk["T"], hum=pk["RH"], press=pk["P"], wind_speed=pk["s_angin"], wind_dir=pk["s_arah"],
                                rain=pk["hujan_total"], solar=pk["s_rad"], gust=pk["gust"], fuzzy_score=80,
                                fuzzy_status="safe", recorded_at=t, station="wangunsari"))
        t += timedelta(minutes=10)
    if v17:
        db.bulk_save_objects(v17)
        db.bulk_save_objects(sensor)
        db.commit()
    print(f"Wangunsari (DATA CONTOH): {len(v17)} paket v1.7 sintetis ditambahkan (tiap 10 menit).")
    db.close()


def terus(port=8000):
    """Tiru ESP32 v1.7 di Wangunsari: kirim satu paket sintetis tiap 30 detik ke server lokal."""
    db = SessionLocal()
    _, hujan_w = _terakhir(db, V17Log, "wangunsari", V17Log.hujan_total)
    db.close()
    hujan_w = hujan_w or 0.0
    kunci = os.getenv("INGEST_API_KEY", "")
    dasar = f"http://127.0.0.1:{port}"
    print("PENIRU ALAT: mengirim DATA CONTOH (palsu) seolah-olah dari ESP32 Wangunsari tiap 30 detik.")
    print("Angka di bawah BUKAN dari sensor asli. Tutup jendela ini untuk berhenti.")
    while True:
        kini = now_wib()
        pk, hujan_w = paket_wangunsari(kini, hujan_w, menit=0.5)
        req = urllib.request.Request(f"{dasar}/api/v17/ingest?stasiun=wangunsari", data=json.dumps(pk).encode(),
                                     headers={"Content-Type": "application/json", "X-API-Key": kunci}, method="POST")
        try:
            urllib.request.urlopen(req, timeout=5).read()
            print(f"{kini:%H:%M:%S}  [contoh] Wangunsari: suhu {pk['T']:.1f} °C, RH {pk['RH']:.0f} %, "
                  f"peluang hujan {pk['p_hujan'] * 100:.0f} %, status {pk['status']}")
        except Exception as e:  # noqa: BLE001
            print("Gagal mengirim:", e)
        time.sleep(30)


if __name__ == "__main__":
    isi()
    if "--terus" in sys.argv:
        try:
            terus()
        except KeyboardInterrupt:
            print("Berhenti.")
