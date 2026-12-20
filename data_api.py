"""
API data Smart Weather Station UNIKOM (v2):
  - POST /api/v17/ingest   : menerima paket JSON keluaran v1.7 dari ESP32 (tiap 10 menit)
  - GET  /api/v17/terbaru  : keluaran v1.7 terakhir per stasiun
  - GET  /api/stasiun      : daftar stasiun yang pernah mengirim data
  - GET  /api/data/riwayat : riwayat teragregasi SEMUA besaran (suhu, RH, tekanan, angin, arah, hujan, radiasi
                             + peluang hujan/badai, status, faktor irigasi v1.7) untuk grafik dasbor
  - GET  /api/data/ekspor  : unduh CSV/JSON (teragregasi atau mentah) untuk analisis & pelatihan ulang (v2)
  - GET  /api/data/ringkasan: ringkasan ringkas 24 jam + kondisi terkini, mudah dibaca mesin (mis. asisten AI)

Data cuaca bersifat publik. Bila READ_API_KEY diisi, endpoint baca wajib menyertakan ?api_key= atau X-API-Key.
Semua waktu dalam WIB (Asia/Jakarta, UTC+7), sesuai tabel sensor_logs yang sudah ada.
"""
import csv
import io
import json
import math
import os
import time
from datetime import datetime, timedelta
from typing import Any, Dict, Iterable, List, Optional

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, status
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from database import get_db
from fuzzy_engine import compute_weather_fuzzy
from models import SensorLog, V17Log, now_wib

router = APIRouter()

STASIUN_UTAMA = (os.getenv("STASIUN_UTAMA") or "wangunsari").strip().lower()
V17_STASIUN_DEFAULT = (os.getenv("V17_STASIUN_DEFAULT") or "wangunsari").strip().lower()
V17_ISI_LOG_SENSOR = (os.getenv("V17_ISI_LOG_SENSOR", "1").strip() != "0")
READ_API_KEY = (os.getenv("READ_API_KEY") or "").strip()
INGEST_API_KEY = (os.getenv("INGEST_API_KEY") or "").strip()

BESARAN = {
    # nama: (satuan, keterangan)
    "temp": ("°C", "Suhu udara (RK330-01)"),
    "hum": ("%", "Kelembapan relatif (RK330-01)"),
    "press": ("hPa", "Tekanan udara (RK330-01)"),
    "wind_speed": ("m/s", "Kecepatan angin rata-rata (RK100-02)"),
    "wind_max": ("m/s", "Angin/hembusan maksimum dalam interval (RK100-02)"),
    "wind_dir": ("°", "Arah angin rata-rata vektor (RK110-02)"),
    "rain": ("mm", "Curah hujan dalam interval (RK400-04)"),
    "solar": ("W/m²", "Radiasi matahari (RK200-04)"),
    "p_hujan": ("0-1", "Peluang hujan 3 jam (v1.7)"),
    "p_badai": ("0-1", "Peluang hujan lebat/badai 3 jam (v1.7)"),
    "indeks_bahaya": ("0-100", "Indeks bahaya FIS-0 (v1.7)"),
    "faktor_irigasi": ("x", "Faktor volume irigasi FIS-2 (v1.7)"),
}
URUTAN_STATUS = {"AMAN": 0, "WASPADA": 1, "BAHAYA": 2}


# --------------------------------------------------------------------------------------------
def _cek_kunci(kunci_wajib: str, api_key: Optional[str], x_api_key: Optional[str], untuk: str) -> None:
    if not kunci_wajib:
        return
    if (api_key or x_api_key or "").strip() != kunci_wajib:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=f"API key {untuk} tidak valid")


def kunci_baca(api_key: Optional[str] = Query(None), x_api_key: Optional[str] = Header(None, alias="X-API-Key")):
    _cek_kunci(READ_API_KEY, api_key, x_api_key, "baca")


def _f(v: Any) -> Optional[float]:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


def _stasiun(s: Optional[str]) -> str:
    s = (s or "").strip().lower()
    if s and not all(c.isalnum() or c in "-_" for c in s):
        raise HTTPException(status_code=400, detail="Nama stasiun hanya boleh huruf, angka, - dan _")
    return s[:40]


def _wib_dari_utc(utc: Optional[float]) -> Optional[datetime]:
    if utc is None or utc < 1.5e9 or utc > 4.1e9:
        return None
    return datetime.utcfromtimestamp(utc) + timedelta(hours=7)


# --------------------------------------------------------------------------------------------
# 1) INGEST v1.7 (ESP32)
# --------------------------------------------------------------------------------------------
@router.post("/api/v17/ingest")
def ingest_v17(paket: Dict[str, Any] = Body(...),
               stasiun: Optional[str] = Query(None),
               api_key: Optional[str] = Query(None),
               x_api_key: Optional[str] = Header(None, alias="X-API-Key"),
               db: Session = Depends(get_db)):
    """Menerima JSON persis seperti yang dicetak firmware v1.7 (fungsi jalankanInferensi)."""
    _cek_kunci(INGEST_API_KEY, api_key, x_api_key, "ingest")
    st = _stasiun(stasiun or paket.get("stasiun")) or V17_STASIUN_DEFAULT
    kini = now_wib()
    waktu = _wib_dari_utc(_f(paket.get("utc")))
    if waktu is None or abs((waktu - kini).total_seconds()) > 7 * 86400:
        waktu = kini            # jam ESP32 belum sinkron/aneh -> pakai waktu server
    status_v = str(paket.get("status") or "").upper()[:12] or None
    if status_v and status_v not in URUTAN_STATUS:
        status_v = None
    baris = V17Log(
        station=st, utc=int(_f(paket.get("utc")) or 0) or None, recorded_at=waktu,
        versi=str(paket.get("versi") or "1.7")[:20],
        T=_f(paket.get("T")), RH=_f(paket.get("RH")), P=_f(paket.get("P")),
        gust=_f(paket.get("gust")), hujan_1j=_f(paket.get("hujan_1j")),
        vpd=_f(paket.get("vpd")), et0_24j=_f(paket.get("et0_24j")), et0_rasio=_f(paket.get("et0_rasio")),
        p_hujan=_f(paket.get("p_hujan")), p_badai=_f(paket.get("p_badai")), p_klim=_f(paket.get("p_klim")),
        p_ml=_f(paket.get("p_ml")), p_fis=_f(paket.get("p_fis")),
        indeks_bahaya=_f(paket.get("indeks_bahaya")), status=status_v,
        faktor_irigasi=_f(paket.get("faktor_irigasi")),
        kurangi_irigasi=bool(paket.get("kurangi_irigasi")) if "kurangi_irigasi" in paket else None,
        saran_lahan=str(paket.get("saran_lahan") or "")[:60] or None,
        sirene=bool(paket.get("sirene")) if "sirene" in paket else None,
        qc=int(_f(paket.get("qc")) or 0),
        hujan_total=_f(paket.get("hujan_total")),
        raw_json=json.dumps(paket, ensure_ascii=False)[:20000],
    )
    db.add(baris)
    # Agar tampilan LIVE & grafik sensor juga terisi dari ESP32 (tanpa data logger terpisah)
    if V17_ISI_LOG_SENSOR:
        T = _f(paket.get("s_T")) if _f(paket.get("s_T")) is not None else _f(paket.get("T"))
        RH = _f(paket.get("s_RH")) if _f(paket.get("s_RH")) is not None else _f(paket.get("RH"))
        P = _f(paket.get("s_P")) if _f(paket.get("s_P")) is not None else _f(paket.get("P"))
        if T is not None and RH is not None and P is not None:
            angin = _f(paket.get("s_angin")) or 0.0
            hujan_total = _f(paket.get("hujan_total")) or 0.0
            fz = compute_weather_fuzzy(temp=T, hum=RH, press=P, wind_speed=angin,
                                       rain=_f(paket.get("hujan_1j")) or 0.0, solar=_f(paket.get("s_rad")) or 0.0)
            db.add(SensorLog(temp=T, hum=RH, press=P, wind_speed=angin, wind_dir=_f(paket.get("s_arah")) or 0.0,
                             rain=hujan_total, solar=_f(paket.get("s_rad")) or 0.0,
                             fuzzy_score=fz["score"], fuzzy_status=fz["status"], recorded_at=waktu,
                             station=st, gust=_f(paket.get("gust"))))
    db.commit()
    _CACHE.clear()
    return {"status": "ok", "stasiun": st, "id": baris.id, "waktu_wib": waktu.isoformat()}


def _v17_dict(r: V17Log) -> Dict[str, Any]:
    return {
        "stasiun": r.station, "waktu_wib": r.recorded_at.isoformat() if r.recorded_at else None,
        "usia_menit": round((now_wib() - r.recorded_at).total_seconds() / 60, 1) if r.recorded_at else None,
        "versi": r.versi,
        "p_hujan": r.p_hujan, "kurangi_irigasi": r.kurangi_irigasi, "faktor_irigasi": r.faktor_irigasi,
        "p_badai": r.p_badai, "indeks_bahaya": r.indeks_bahaya, "status": r.status, "sirene": r.sirene,
        "saran_lahan": r.saran_lahan, "vpd": r.vpd, "et0_24j": r.et0_24j, "et0_rasio": r.et0_rasio,
        "p_klim": r.p_klim, "qc": r.qc,
    }


@router.get("/api/v17/terbaru", dependencies=[Depends(kunci_baca)])
def v17_terbaru(stasiun: Optional[str] = Query(None), db: Session = Depends(get_db)):
    q = db.query(V17Log).filter(V17Log.p_hujan.isnot(None))     # paket lengkap terakhir
    st = _stasiun(stasiun)
    if st:
        q = q.filter(V17Log.station == st)
    r = q.order_by(V17Log.recorded_at.desc(), V17Log.id.desc()).first()
    if not r:
        return {"tersedia": False, "stasiun": st or None}
    d = _v17_dict(r)
    d["tersedia"] = True
    d["segar"] = d["usia_menit"] is not None and d["usia_menit"] <= 30
    return d


@router.get("/api/stasiun", dependencies=[Depends(kunci_baca)])
def daftar_stasiun(db: Session = Depends(get_db)):
    hasil: Dict[str, Dict[str, Any]] = {}
    for st, t, n in db.query(SensorLog.station, func.max(SensorLog.recorded_at), func.count(SensorLog.id)) \
            .group_by(SensorLog.station).all():
        hasil.setdefault(st, {"stasiun": st})
        hasil[st].update({"sensor_terakhir": t.isoformat() if t else None, "jumlah_sensor": n})
    for st, t, n in db.query(V17Log.station, func.max(V17Log.recorded_at), func.count(V17Log.id)) \
            .group_by(V17Log.station).all():
        hasil.setdefault(st, {"stasiun": st})
        hasil[st].update({"v17_terakhir": t.isoformat() if t else None, "jumlah_v17": n})
    daftar = sorted(hasil.values(), key=lambda d: (d["stasiun"] != STASIUN_UTAMA, d["stasiun"]))
    return {"utama": STASIUN_UTAMA, "stasiun": daftar}


# --------------------------------------------------------------------------------------------
# 2) AGREGASI RIWAYAT
# --------------------------------------------------------------------------------------------
_CACHE: Dict[str, Any] = {}
CACHE_DETIK = 30


def _interval_otomatis(jam: float) -> int:
    if jam <= 26:
        return 10
    if jam <= 24 * 8:
        return 60
    if jam <= 24 * 32:
        return 180
    return 1440


def _agregasi(sensor_rows: Iterable, v17_rows: Iterable, mulai: datetime, menit: int) -> List[Dict[str, Any]]:
    """Kelompokkan ke ember `menit`. Hujan = jumlah kenaikan positif penghitung kumulatif RK400.
    Arah angin = rata-rata vektor (sin/cos) agar 350° dan 10° tidak menjadi 180°."""
    ember: Dict[int, Dict[str, Any]] = {}
    lebar = menit * 60

    def e(t: datetime) -> Dict[str, Any]:
        k = int((t - mulai).total_seconds() // lebar)
        if k not in ember:
            ember[k] = {"n": 0, "temp": [], "hum": [], "press": [], "wind": [], "wmax": None, "ws": 0.0, "wc": 0.0, "ws0": 0.0, "wc0": 0.0,
                        "rain": 0.0, "solar": [], "p_hujan": [], "p_badai": [], "indeks": [], "faktor": [],
                        "status": None, "nv": 0}
        return ember[k]

    hujan_sblm = None
    for temp, hum, press, ws, wd, rain, solar, gust, t in sensor_rows:
        b = e(t)
        b["n"] += 1
        for kunci, v in (("temp", temp), ("hum", hum), ("press", press), ("wind", ws), ("solar", solar)):
            if v is not None:
                b[kunci].append(v)
        puncak = max([x for x in (ws, gust) if x is not None], default=None)
        if puncak is not None:
            b["wmax"] = puncak if b["wmax"] is None else max(b["wmax"], puncak)
        if wd is not None and ws is not None and ws > 0.2:     # arah tak bermakna saat angin hampir nol
            b["ws"] += math.sin(math.radians(wd)); b["wc"] += math.cos(math.radians(wd))
        if wd is not None:                                     # cadangan: semua bacaan baling-baling arah
            b["ws0"] += math.sin(math.radians(wd)); b["wc0"] += math.cos(math.radians(wd))
        if rain is not None:
            if hujan_sblm is not None and rain > hujan_sblm:
                naik = rain - hujan_sblm
                if naik < 200:                                   # abaikan lompatan tak wajar (reset/ganti logger)
                    b["rain"] += naik
            hujan_sblm = rain
    for p_h, p_b, idx, fak, st, t in v17_rows:
        b = e(t)
        b["nv"] += 1
        for kunci, v in (("p_hujan", p_h), ("p_badai", p_b), ("indeks", idx), ("faktor", fak)):
            if v is not None:
                b[kunci].append(v)
        if st in URUTAN_STATUS and (b["status"] is None or URUTAN_STATUS[st] > URUTAN_STATUS[b["status"]]):
            b["status"] = st

    rata = lambda xs: round(sum(xs) / len(xs), 3) if xs else None
    keluar = []
    for k in sorted(ember):
        b = ember[k]
        arah = None
        if b["ws"] or b["wc"]:
            arah = round((math.degrees(math.atan2(b["ws"], b["wc"])) + 360) % 360, 1)
        elif b["ws0"] or b["wc0"]:
            # angin terbaca 0 (tenang, atau sensor kecepatan rusak): pakai rata-rata arah baling-baling
            arah = round((math.degrees(math.atan2(b["ws0"], b["wc0"])) + 360) % 360, 1)
        keluar.append({
            "waktu": (mulai + timedelta(seconds=k * lebar)).isoformat(timespec="minutes"),
            "n": b["n"],
            "temp": rata(b["temp"]), "temp_min": min(b["temp"], default=None), "temp_max": max(b["temp"], default=None),
            "hum": rata(b["hum"]), "press": rata(b["press"]),
            "wind_speed": rata(b["wind"]), "wind_max": b["wmax"], "wind_dir": arah,
            "rain": round(b["rain"], 2) if b["n"] else None,
            "solar": rata(b["solar"]),
            "p_hujan": rata(b["p_hujan"]), "p_badai": rata(b["p_badai"]),
            "indeks_bahaya": rata(b["indeks"]), "faktor_irigasi": rata(b["faktor"]), "status": b["status"],
        })
    return keluar


def _ambil(db: Session, st: str, mulai: datetime, akhir: datetime, menit: int) -> List[Dict[str, Any]]:
    kunci = f"{st}|{mulai.isoformat()}|{akhir.isoformat()}|{menit}"
    c = _CACHE.get(kunci)
    if c and time.time() - c[0] < CACHE_DETIK:
        return c[1]
    # satu baris sebelum `mulai` agar kenaikan hujan pertama dalam jendela ikut terhitung
    awal_hujan = (db.query(SensorLog.rain).filter(SensorLog.station == st, SensorLog.recorded_at < mulai)
                  .order_by(SensorLog.recorded_at.desc()).first())
    srows = (db.query(SensorLog.temp, SensorLog.hum, SensorLog.press, SensorLog.wind_speed, SensorLog.wind_dir,
                      SensorLog.rain, SensorLog.solar, SensorLog.gust, SensorLog.recorded_at)
             .filter(SensorLog.station == st, SensorLog.recorded_at >= mulai, SensorLog.recorded_at < akhir)
             .order_by(SensorLog.recorded_at.asc(), SensorLog.id.asc()).yield_per(5000))
    vrows = (db.query(V17Log.p_hujan, V17Log.p_badai, V17Log.indeks_bahaya, V17Log.faktor_irigasi, V17Log.status,
                      V17Log.recorded_at)
             .filter(V17Log.station == st, V17Log.recorded_at >= mulai, V17Log.recorded_at < akhir)
             .order_by(V17Log.recorded_at.asc()).yield_per(5000))

    def dengan_awal():
        if awal_hujan is not None:
            yield (None, None, None, None, None, awal_hujan[0], None, None, mulai)
        yield from srows

    hasil = _agregasi(dengan_awal(), vrows, mulai, menit)
    # baris 'awal' hanya pembawa nilai hujan: jangan dihitung sebagai sampel
    if hasil and awal_hujan is not None and hasil[0]["waktu"] == mulai.isoformat(timespec="minutes"):
        hasil[0]["n"] -= 1
        if hasil[0]["n"] <= 0 and hasil[0]["p_hujan"] is None:
            hasil.pop(0)
    if len(_CACHE) > 200:
        _CACHE.clear()
    _CACHE[kunci] = (time.time(), hasil)
    return hasil


def _jendela(jam: Optional[float], dari: Optional[str], sampai: Optional[str], batas_hari: int):
    try:
        akhir = datetime.fromisoformat(sampai) if sampai else now_wib()
        if sampai and len(sampai) == 10:
            akhir += timedelta(days=1)                         # 'sampai' tanggal = inklusif
        mulai = datetime.fromisoformat(dari) if dari else akhir - timedelta(hours=jam or 24)
    except ValueError:
        raise HTTPException(status_code=400, detail="Format tanggal: YYYY-MM-DD atau YYYY-MM-DDTHH:MM (WIB)")
    if mulai >= akhir:
        raise HTTPException(status_code=400, detail="'dari' harus sebelum 'sampai'")
    if (akhir - mulai) > timedelta(days=batas_hari):
        raise HTTPException(status_code=400, detail=f"Rentang maksimum {batas_hari} hari per permintaan")
    return mulai, akhir


def _bulatkan_mulai(mulai: datetime, menit: int) -> datetime:
    """Ember sejajar jam bulat (mis. 10:00, 10:10 ...) agar mudah dibaca."""
    if menit >= 1440:
        return mulai.replace(hour=0, minute=0, second=0, microsecond=0)
    m = (mulai.hour * 60 + mulai.minute) // menit * menit
    return mulai.replace(hour=m // 60, minute=m % 60, second=0, microsecond=0)


@router.get("/api/data/riwayat", dependencies=[Depends(kunci_baca)])
def riwayat(stasiun: Optional[str] = Query(None), jam: float = Query(24, gt=0, le=24 * 31),
            dari: Optional[str] = None, sampai: Optional[str] = None,
            interval: Optional[int] = Query(None, ge=1, le=1440, description="menit per titik; kosong = otomatis"),
            db: Session = Depends(get_db)):
    st = _stasiun(stasiun) or STASIUN_UTAMA
    mulai, akhir = _jendela(jam, dari, sampai, 31)
    menit = interval or _interval_otomatis((akhir - mulai).total_seconds() / 3600)
    mulai = _bulatkan_mulai(mulai, menit)
    data = _ambil(db, st, mulai, akhir, menit)
    return {"stasiun": st, "dari": mulai.isoformat(timespec="minutes"), "sampai": akhir.isoformat(timespec="minutes"),
            "interval_menit": menit, "zona_waktu": "WIB (UTC+7)",
            "besaran": {k: {"satuan": v[0], "keterangan": v[1]} for k, v in BESARAN.items()},
            "jumlah_titik": len(data), "data": data}


KOLOM_EKSPOR = ["waktu", "n", "temp", "temp_min", "temp_max", "hum", "press", "wind_speed", "wind_max", "wind_dir",
                "rain", "solar", "p_hujan", "p_badai", "indeks_bahaya", "faktor_irigasi", "status"]


@router.get("/api/data/ekspor", dependencies=[Depends(kunci_baca)])
def ekspor(stasiun: Optional[str] = Query(None), dari: Optional[str] = None, sampai: Optional[str] = None,
           jam: float = Query(24 * 7, gt=0), interval: int = Query(10, ge=1, le=1440),
           format: str = Query("csv", pattern="^(csv|json)$"),
           mentah: bool = Query(False, description="true = setiap baris kiriman tanpa agregasi"),
           db: Session = Depends(get_db)):
    st = _stasiun(stasiun) or STASIUN_UTAMA
    mulai, akhir = _jendela(jam, dari, sampai, 31 if mentah else 400)
    nama = f"sws_{st}_{mulai:%Y%m%d}_{akhir:%Y%m%d}{'_mentah' if mentah else f'_{interval}menit'}"
    if mentah:
        kolom = ["waktu", "temp", "hum", "press", "wind_speed", "wind_dir", "rain_total", "solar", "gust"]
        rows = (db.query(SensorLog.recorded_at, SensorLog.temp, SensorLog.hum, SensorLog.press, SensorLog.wind_speed,
                         SensorLog.wind_dir, SensorLog.rain, SensorLog.solar, SensorLog.gust)
                .filter(SensorLog.station == st, SensorLog.recorded_at >= mulai, SensorLog.recorded_at < akhir)
                .order_by(SensorLog.recorded_at.asc()).yield_per(5000))
        data = [dict(zip(kolom, [r[0].isoformat(timespec="seconds")] + list(r[1:]))) for r in rows]
    else:
        kolom = KOLOM_EKSPOR
        data = _ambil(db, st, _bulatkan_mulai(mulai, interval), akhir, interval)
    if format == "json":
        return {"stasiun": st, "zona_waktu": "WIB (UTC+7)", "kolom": kolom, "data": data}
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=kolom, extrasaction="ignore")
    w.writeheader()
    for d in data:
        w.writerow({k: ("" if d.get(k) is None else d.get(k)) for k in kolom})
    return Response(content=buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{nama}.csv"'})


@router.get("/api/data/ringkasan", dependencies=[Depends(kunci_baca)])
def ringkasan(stasiun: Optional[str] = Query(None), db: Session = Depends(get_db)):
    """Ringkasan padat untuk dibaca otomatis: kondisi terkini + statistik 24 jam + keluaran v1.7 terakhir."""
    st = _stasiun(stasiun) or STASIUN_UTAMA
    akhir = now_wib()
    mulai = _bulatkan_mulai(akhir - timedelta(hours=24), 60)
    jam_an = _ambil(db, st, mulai, akhir, 60)
    terakhir = (db.query(SensorLog).filter(SensorLog.station == st)
                .order_by(SensorLog.recorded_at.desc(), SensorLog.id.desc()).first())

    def stat(k):
        xs = [d[k] for d in jam_an if d.get(k) is not None]
        return {"min": round(min(xs), 2), "rata": round(sum(xs) / len(xs), 2), "maks": round(max(xs), 2)} if xs else None

    v17 = v17_terbaru(stasiun=st, db=db)
    return {
        "stasiun": st, "dibuat_wib": akhir.isoformat(timespec="minutes"),
        "terkini": None if not terakhir else {
            "waktu_wib": terakhir.recorded_at.isoformat(timespec="seconds"),
            "usia_detik": int((akhir - terakhir.recorded_at).total_seconds()),
            "temp": terakhir.temp, "hum": terakhir.hum, "press": terakhir.press, "wind_speed": terakhir.wind_speed,
            "wind_dir": terakhir.wind_dir, "gust": terakhir.gust, "solar": terakhir.solar,
            "rain_total_kumulatif": terakhir.rain,
        },
        "statistik_24_jam": {
            "temp": stat("temp"), "hum": stat("hum"), "press": stat("press"), "wind_speed": stat("wind_speed"),
            "wind_max": max([d["wind_max"] for d in jam_an if d.get("wind_max") is not None], default=None),
            "rain_total_mm": round(sum(d["rain"] or 0 for d in jam_an), 2) if jam_an else None,
            "solar": stat("solar"), "jumlah_jam_berdata": sum(1 for d in jam_an if d["n"] > 0),
        },
        "v17_terakhir": v17,
        "per_jam_24": jam_an,
        "satuan": {k: v[0] for k, v in BESARAN.items()},
    }
