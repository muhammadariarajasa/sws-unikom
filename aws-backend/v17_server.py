# -*- coding: utf-8 -*-
"""
Smart Weather Station Multi-Fuzzy v1.7 - DIJALANKAN DI SERVER (v2.4)

Port Python dari esp32/aws_fuzzy_v1/aws_core.h (kelas Stasiun + inferensi). Rumus, urutan fitur,
penanganan data kosong, dan kontrol kualitas sengaja dibuat SAMA dengan firmware, sehingga keluaran
server = keluaran ESP32 bila diberi data sensor yang sama (diuji: tests/uji_paritas_v17.py).

Alur:
  sensor_logs (data mentah logger RS485, tiap beberapa detik)
      -> QC (sama dengan firmware) -> blok 10 menit & 1 jam -> fitur -> FIS-1a + GBDT -> FIS-1b
      -> Platt -> p_hujan ; model badai -> FIS-0 (status) ; FIS-2 (faktor irigasi)
      -> v17_logs (versi "1.7-server")

Model diambil dari folder model_v17/ (params_tuned.json, model_ml.json, model_badai.json),
hasil pelatihan 04_latih_dan_tuning.py. Bila ESP32 sendiri mengirim paket v1.7, server tidak menghitung.
"""
from __future__ import annotations

import json
import math
import os
import threading
import time
import traceback
from datetime import datetime, timedelta
from typing import Dict, List, Optional

import numpy as np

NAN = float("nan")
DIR_MODEL = os.getenv("V17_DIR_MODEL") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "model_v17")
LAT = float(os.getenv("V17_LAT", "-6.8499998"))
LON = float(os.getenv("V17_LON", "107.60872"))
ELEVASI_M = float(os.getenv("V17_ELEVASI_M", "1250"))
KC = float(os.getenv("V17_KC", "1.0"))
AMBANG_TIP_MM = 0.2
VERSI = "1.7-server"
FITUR_ML = ["dd", "drh1", "drh3", "dT3", "p_anom", "ptend3", "kt", "siang", "hujan_kini",
            "hujan_3j", "vpd", "p_klim", "jam_sin", "jam_cos", "bulan_sin", "bulan_cos"]
SENTINEL = -999.0


def isnan(x) -> bool:
    return x is None or (isinstance(x, float) and math.isnan(x))


# ============================================================ model
class Model:
    def __init__(self, folder: str = DIR_MODEL):
        def baca(nama):
            with open(os.path.join(folder, nama), encoding="utf-8") as fh:
                return json.load(fh)
        self.params = baca("params_tuned.json")
        self.ml = baca("model_ml.json") if os.path.exists(os.path.join(folder, "model_ml.json")) else None
        self.badai = baca("model_badai.json") if os.path.exists(os.path.join(folder, "model_badai.json")) else None
        p = self.params
        self.inti = p.get("inti", "fis")
        self.pakai_badai = bool(p.get("pakai_badai")) and self.badai is not None
        self.biner = p.get("fitur_hujan") == "obs"
        self.ambang_irigasi = float(p.get("ambang_irigasi", p.get("ambang_hujan", 0.45)))
        self.klim = p.get("klimatologi_24x12")
        self.asal = folder
        if self.inti in ("gbdt", "logit", "hibrida") and self.ml is None:
            raise RuntimeError(f"params_tuned.json memakai inti '{self.inti}' tetapi model_ml.json tidak ada di {folder}")
        self._siapkan_pohon()

    # ---- fuzzy Sugeno orde-nol (identik fuzzy_core.py / fuzzy_engine.h)
    @staticmethod
    def _mu(c, x):
        n = len(c)
        if isnan(x):
            return [1.0 / n] * n
        if n == 3:
            lo = min(max((c[1] - x) / max(c[1] - c[0], 1e-9), 0.0), 1.0)
            hi = min(max((x - c[1]) / max(c[2] - c[1], 1e-9), 0.0), 1.0)
            return [lo, 1.0 - lo - hi, hi]
        hi = min(max((x - c[0]) / max(c[1] - c[0], 1e-9), 0.0), 1.0)
        return [1.0 - hi, hi]

    @classmethod
    def fis(cls, spec: dict, x: Dict[str, float]) -> float:
        mu = {}
        for nm, s in spec["input"].items():
            m = cls._mu(s["c"], x[nm])
            mu[nm] = dict(zip(s["terms"], m))
        num = den = 0.0
        for r in spec["rules"]:
            w = 1.0
            for nm, t in r["if"].items():
                w *= mu[nm][t]
            num += w * r["then"]
            den += w
        y = num / den if den > 1e-6 else spec["default"]
        lo, hi = spec.get("rentang_output", [-math.inf, math.inf])
        return float(min(max(y, lo), hi))

    # ---- GBDT / logit (identik ml_model.py; pohon dibandingkan dalam float32 seperti sklearn & ESP32)
    def _siapkan_pohon(self):
        self._pohon = {}
        for nama, m in (("ml", self.ml), ("badai", self.badai)):
            if m and m.get("jenis") == "gbdt":
                self._pohon[nama] = [(np.array(t["f"]), np.array(t["t"], np.float32), np.array(t["l"]),
                                      np.array(t["r"]), np.array(t["v"])) for t in m["pohon"]]

    def _prediksi(self, nama: str, m: dict, x: List[float]) -> float:
        if m["jenis"] == "logit":
            mu, sd, w = np.array(m["mu"]), np.array(m["sd"]), np.array(m["w"])
            z = np.nan_to_num((np.array(x, float) - mu) / sd)
            return float(1 / (1 + math.exp(-(w[0] + z @ w[1:]))))
        xs = np.array([SENTINEL if isnan(v) else v for v in x], np.float32)
        raw = 0.0
        for f, th, L, R, v in self._pohon[nama]:
            node = 0
            while L[node] != -1:
                node = L[node] if xs[f[node]] <= th[node] else R[node]
            raw += v[node]
        raw = m["init"] + m["laju"] * raw
        return float(1 / (1 + math.exp(-raw)))

    @staticmethod
    def _platt(p: float, a: float, b: float) -> float:
        q = min(max(p, 1e-4), 1 - 1e-4)
        return float(1 / (1 + math.exp(-(a * math.log(q / (1 - q)) + b))))

    def inferensi(self, f: dict) -> dict:
        p = self.params
        k = {}
        k["p_fis"] = self.fis(p["FIS1A"], {n: f[n] for n in p["FIS1A"]["input"]})
        xm = [f[n] for n in FITUR_ML]
        k["p_ml"] = self._prediksi("ml", self.ml, xm) if self.inti != "fis" else NAN
        if self.inti == "fis":
            pl = k["p_fis"]
        elif self.inti == "hibrida":
            pl = self.fis(p["FIS1B"], {"p_ml": k["p_ml"], "p_fis": k["p_fis"]})
        else:
            pl = k["p_ml"]
        if "platt_a" in p:
            pl = self._platt(pl, p["platt_a"], p["platt_b"])
        k["p_lokal"] = pl
        k["p_hujan"] = pl                                   # FIS-1c (fusi prakiraan digital) tidak dipakai v1.7
        if self.pakai_badai:
            q = self._prediksi("badai", self.badai, xm)
            k["p_badai"] = self._platt(q, self.badai["platt_a"], self.badai["platt_b"])
        else:
            k["p_badai"] = 0.0
        g = 0.0 if isnan(f["gust"]) else f["gust"]
        h = 0.0 if isnan(f["hujan_1j"]) else f["hujan_1j"]
        k["indeks_bahaya"] = self.fis(p["FIS0"], {"gust": g, "hujan_1j": h, "p_hujan": k["p_hujan"], "p_badai": k["p_badai"]})
        k["status"] = ("BAHAYA" if k["indeks_bahaya"] >= p["batas_bahaya"]
                       else ("WASPADA" if k["indeks_bahaya"] >= p["batas_waspada"] else "AMAN"))
        k["faktor_irigasi"] = self.fis(p["FIS2"], {"vpd": f["vpd"], "et0_rasio": f["et0_rasio"], "p_hujan": k["p_hujan"]})
        etc = f["et0_24j"] * KC
        hh = 0.0 if isnan(f["hujan_24j"]) else f["hujan_24j"]
        if not isnan(etc) and hh >= etc:
            k["saran_lahan"] = "Tunda (hujan 24 jam sudah mencukupi)"
        elif k["p_hujan"] >= self.ambang_irigasi:
            k["saran_lahan"] = "Tunda (hujan diperkirakan <3 jam)"
        elif not isnan(etc) and hh >= 0.5 * etc:
            k["saran_lahan"] = "Siram ringan"
        else:
            k["saran_lahan"] = "Siram normal"
        k["kurangi_irigasi"] = k["p_hujan"] >= self.ambang_irigasi
        return k


# ============================================================ psikrometri & matahari (identik aws_core.h)
def esat(T):
    return 0.6108 * math.exp(17.27 * T / (T + 237.3))


def titik_embun(T, RH):
    rh = min(max(RH, 1.0), 100.0)
    g = math.log(rh / 100.0) + 17.27 * T / (237.3 + T)
    return 237.3 * g / (17.27 - g)


def vpd(T, RH):
    rh = min(max(RH, 0.0), 100.0)
    return max(esat(T) * (1 - rh / 100.0), 0.0)


def _tanggal_utc(utc: int):
    d = datetime(1970, 1, 1) + timedelta(seconds=int(utc))
    return d.year, d.month, d.day, d.timetuple().tm_yday


def geometri(utc: int, lat: float, lon: float):
    doy = _tanggal_utc(utc)[3]
    det = utc % 86400
    jam = det / 3600.0
    g = 2 * math.pi / 365 * (doy - 1 + (jam - 12) / 24)
    eqt = 229.18 * (0.000075 + 0.001868 * math.cos(g) - 0.032077 * math.sin(g)
                    - 0.014615 * math.cos(2 * g) - 0.040849 * math.sin(2 * g))
    dek = (0.006918 - 0.399912 * math.cos(g) + 0.070257 * math.sin(g) - 0.006758 * math.cos(2 * g)
           + 0.000907 * math.sin(2 * g) - 0.002697 * math.cos(3 * g) + 0.00148 * math.sin(3 * g))
    tst = jam * 60 + eqt + 4 * lon
    ha = math.radians(tst / 4 - 180)
    la = math.radians(lat)
    cz = math.sin(la) * math.sin(dek) + math.cos(la) * math.cos(dek) * math.cos(ha)
    cz = min(max(cz, -1.0), 1.0)
    elev = 90 - math.degrees(math.acos(cz))
    dr = 1 + 0.033 * math.cos(2 * math.pi * doy / 365)
    return elev, cz, dr


def rso_wm2(utc_akhir: int, lat, lon, elev_m):
    elev, cz, dr = geometri(utc_akhir - 1800, lat, lon)
    ra = 1367 * dr * max(cz, 0.0)
    return (0.75 + 2e-5 * elev_m) * ra, elev


def et0_jam(T, RH, u10, rs_wm2, p_hpa, elev_matahari, rasio, elev_m):
    u2 = u10 * 4.87 / math.log(67.8 * 10 - 5.42)
    rs = rs_wm2 * 0.0036
    r = min(max(rasio, 0.25), 1.0)
    f_awan = max(1.35 * r - 0.35, 0.05)
    es = esat(T)
    ea = es * min(max(RH, 0.0), 100.0) / 100
    rns = 0.77 * rs
    tk = T + 273.16
    rnl = 2.043e-10 * tk ** 4 * (0.34 - 0.14 * math.sqrt(max(ea, 0.0))) * f_awan
    rn = rns - rnl
    G = 0.1 * rn if elev_matahari > 0 else 0.5 * rn
    delta = 4098 * es / (T + 237.3) ** 2
    p_kpa = 101.3 * ((293 - 0.0065 * elev_m) / 293) ** 5.26 if isnan(p_hpa) else p_hpa / 10
    gamma = 0.000665 * p_kpa
    et0 = (0.408 * delta * (rn - G) + gamma * (37 / (T + 273)) * u2 * (es - ea)) / (delta + gamma * (1 + 0.34 * u2))
    return max(et0, 0.0)


# ============================================================ stasiun (identik kelas Stasiun di aws_core.h)
class _Akum:
    __slots__ = ("id", "sT", "sRH", "sP", "sU", "sG", "hujan", "gmax", "n", "nP", "nU", "nG", "nSemua")

    def __init__(self, i=-1):
        self.id = i; self.sT = self.sRH = self.sP = self.sU = self.sG = 0.0; self.hujan = 0.0
        self.gmax = NAN; self.n = self.nP = self.nU = self.nG = self.nSemua = 0

    def tambah(self, T, RH, P, u, g, ghi, h):
        self.nSemua += 1
        if not isnan(T) and not isnan(RH):
            self.sT += T; self.sRH += RH; self.n += 1
        if not isnan(P):
            self.sP += P; self.nP += 1
        if not isnan(u):
            self.sU += u; self.nU += 1
        if not isnan(ghi):
            self.sG += ghi; self.nG += 1
        if not isnan(h):
            self.hujan += h
        if not isnan(g) and (isnan(self.gmax) or g > self.gmax):
            self.gmax = g

    def rata(self):
        return (self.sT / self.n if self.n else NAN, self.sRH / self.n if self.n else NAN,
                self.sP / self.nP if self.nP else NAN, self.sU / self.nU if self.nU else NAN,
                self.sG / self.nG if self.nG else NAN)


class Stasiun:
    NB, NJ, NH = 24, 168, 30

    def __init__(self, model: Model, lat=LAT, lon=LON, elev_m=ELEVASI_M):
        self.m = model; self.lat = lat; self.lon = lon; self.elev = elev_m
        self.rasio = 0.7
        self.bin: Dict[int, dict] = {}; self.jam: Dict[int, dict] = {}; self.hari: Dict[int, dict] = {}
        self.akB = _Akum(); self.akJ = _Akum()

    # --- sama dengan tambahSampel()
    def tambah_sampel(self, utc, T, RH, P, u10, gust, ghi, hujan_mm):
        idB, idJ = utc // 600, utc // 3600
        if self.akB.id != idB:
            if self.akB.id >= 0:
                self._tutup_bin()
            self.akB = _Akum(idB)
        if self.akJ.id != idJ:
            if self.akJ.id >= 0:
                self._tutup_jam()
            self.akJ = _Akum(idJ)
        self.akB.tambah(T, RH, P, u10, gust, ghi, hujan_mm)
        self.akJ.tambah(T, RH, P, u10, gust, ghi, hujan_mm)

    def _ambil_jam(self, i):
        return self.jam.get(i)

    def _klim_tekanan(self, idJ):
        v = [self.jam[idJ - 24 * k]["P"] for k in range(1, 8) if idJ - 24 * k in self.jam and not isnan(self.jam[idJ - 24 * k]["P"])]
        if len(v) >= 4:
            return sum(v) / len(v)
        v = [self.jam[idJ - i]["P"] for i in range(1, 25) if idJ - i in self.jam and not isnan(self.jam[idJ - i]["P"])]
        return sum(v) / len(v) if len(v) >= 12 else NAN

    def _tutup_bin(self):
        a = self.akB
        if a.nSemua == 0:
            return
        T, RH, P, u, ghi = a.rata()
        tc = a.id * 600.0 + 300.0
        hc = math.floor((tc - 1800.0) / 3600.0)
        k0, k1 = self._klim_tekanan(hc), self._klim_tekanan(hc + 1)
        w = (tc - (hc * 3600.0 + 1800.0)) / 3600.0
        klim = (k0 + w * (k1 - k0)) if (not isnan(k0) and not isnan(k1)) else (k1 if isnan(k0) else k0)
        self.bin[a.id] = {"T": T, "RH": RH, "P": P, "u10": u, "ghi": ghi, "rain": a.hujan, "gust": a.gmax,
                          "panom": (P - klim) if (not isnan(P) and not isnan(klim)) else NAN}
        for i in [i for i in self.bin if i <= a.id - self.NB]:
            del self.bin[i]

    def _tutup_jam(self):
        a = self.akJ
        if a.nSemua == 0:
            return
        T, RH, P, u, ghi = a.rata()
        rso, elm = rso_wm2((a.id + 1) * 3600, self.lat, self.lon, self.elev)
        if elm > 15 and rso > 1 and not isnan(ghi):
            self.rasio = ghi / rso
        et0 = 0.0 if (isnan(T) or isnan(RH) or isnan(ghi)) else \
            et0_jam(T, RH, 2.0 if isnan(u) else u, ghi, P, elm, self.rasio, self.elev)
        self.jam[a.id] = {"T": T, "RH": RH, "P": P, "rain": a.hujan, "et0": et0}
        for i in [i for i in self.jam if i <= a.id - self.NJ]:
            del self.jam[i]
        idH = a.id // 24
        h = self.hari.get(idH)
        if h is None:
            h = self.hari[idH] = {"et0": 0.0, "nJam": 0}
        h["et0"] += et0; h["nJam"] += 1
        for i in [i for i in self.hari if i <= idH - self.NH]:
            del self.hari[i]

    # --- sama dengan hitung(): fitur dari blok 10 menit terakhir yang lengkap + inferensi
    def hitung(self, utc: int) -> Optional[dict]:
        id0 = utc // 600 - 1
        b0 = self.bin.get(id0)
        if b0 is None:
            return None
        b18, b6 = self.bin.get(id0 - 18), self.bin.get(id0 - 6)
        f = {"T": b0["T"], "RH": b0["RH"], "P": b0["P"]}
        f["dd"] = NAN if (isnan(f["T"]) or isnan(f["RH"])) else f["T"] - titik_embun(f["T"], f["RH"])
        f["drh1"] = f["RH"] - b6["RH"] if b6 else NAN
        f["drh3"] = f["RH"] - b18["RH"] if b18 else NAN
        f["dT3"] = f["T"] - b18["T"] if b18 else NAN
        f["p_anom"] = b0["panom"]
        f["ptend3"] = (b0["panom"] - b18["panom"]) if (b18 and not isnan(b0["panom"]) and not isnan(b18["panom"])) else NAN
        hujan = ghi = 0.0; gmax = NAN; n = nGhi = 0; h3 = 0.0; n3 = 0
        for i in range(18):
            b = self.bin.get(id0 - i)
            if not b:
                continue
            h3 += b["rain"]; n3 += 1
            if i < 6:
                hujan += b["rain"]; n += 1
                if not isnan(b["ghi"]):
                    ghi += b["ghi"]; nGhi += 1
                if not isnan(b["gust"]) and (isnan(gmax) or b["gust"] > gmax):
                    gmax = b["gust"]
        f["hujan_1j"] = hujan * 6 / n if n >= 4 else NAN
        f["hujan_kini"] = f["hujan_1j"]
        f["hujan_3j"] = h3 * 18 / n3 if n3 >= 12 else NAN
        if self.m.biner:
            f["hujan_kini"] = NAN if isnan(f["hujan_kini"]) else (1.0 if f["hujan_kini"] >= AMBANG_TIP_MM else 0.0)
            f["hujan_3j"] = NAN if isnan(f["hujan_3j"]) else (1.0 if f["hujan_3j"] >= AMBANG_TIP_MM else 0.0)
        f["gust"] = gmax
        rso, elm = rso_wm2((id0 + 1) * 600, self.lat, self.lon, self.elev)
        f["siang"] = 1.0 if elm > 10 else 0.0
        f["kt"] = min(max((ghi / nGhi) / max(rso, 1e-6), 0.0), 1.2) if (nGhi >= 4 and elm > 10) else NAN
        jam_wib = int(((utc % 86400) // 3600 + 7) % 24)
        bl = _tanggal_utc(utc)[1]
        f["jam_sin"], f["jam_cos"] = math.sin(2 * math.pi * jam_wib / 24), math.cos(2 * math.pi * jam_wib / 24)
        f["bulan_sin"], f["bulan_cos"] = math.sin(2 * math.pi * (bl - 1) / 12), math.cos(2 * math.pi * (bl - 1) / 12)
        f["p_klim"] = float(self.m.klim[jam_wib][bl - 1]) if self.m.klim else NAN
        f["vpd"] = NAN if (isnan(f["T"]) or isnan(f["RH"])) else vpd(f["T"], f["RH"])
        idJ = utc // 3600
        sh = se = 0.0; nh = 0
        for i in range(1, 25):
            j = self.jam.get(idJ - i)
            if j:
                sh += j["rain"]; se += j["et0"]; nh += 1
        f["hujan_24j"] = sh if nh >= 18 else NAN
        f["et0_24j"] = se * 24 / nh if nh >= 20 else NAN
        hari = [h["et0"] for h in self.hari.values() if h["nJam"] >= 20]
        f["et0_rasio"] = f["et0_24j"] / (sum(hari) / len(hari)) if (len(hari) >= 10 and not isnan(f["et0_24j"])) else NAN
        k = self.m.inferensi(f)
        return {"fitur": f, "keluaran": k}


# ============================================================ kontrol kualitas (identik kontrolKualitas() firmware)
class QC:
    """Rentang wajar, lompatan suhu, RH sedikit >100, dan sensor macet (nilai identik >3 jam -> NaN)."""
    BATAS_MACET_DETIK = 3 * 3600

    SAMPEL_SIANG_ANGIN_MATI = 60     # ~30-60 menit siang terik (>= 300 W/m2) tanpa gerak sama sekali

    def __init__(self):
        self.t_lalu = NAN
        self.macet = {"T": [NAN, None], "RH": [NAN, None], "P": [NAN, None]}
        self.angin_nol_siang = 0       # jumlah sampel siang terik selama angin 0 berturut-turut
        self.angin_rusak = False

    def _cek_macet(self, nama, v, utc):
        if isnan(v):
            return False
        m = self.macet[nama]
        if v == m[0] and m[1] is not None:
            return utc - m[1] > self.BATAS_MACET_DETIK
        m[0], m[1] = v, utc
        return False

    def _cek_angin(self, d):
        """Anemometer yang membaca 0,0 terus sementara matahari terik = sensor/kabel rusak (bukan angin tenang).
        Tambahan server; firmware tidak memerlukannya karena ESP32 v1.7 membaca status Modbus langsung."""
        u = d["u"]
        if isnan(u):
            return
        if u > 0.05:
            self.angin_nol_siang = 0
            self.angin_rusak = False
            return
        if not isnan(d["ghi"]) and d["ghi"] >= 300:
            self.angin_nol_siang += 1
            if self.angin_nol_siang >= self.SAMPEL_SIANG_ANGIN_MATI:
                self.angin_rusak = True

    def terapkan(self, d: dict, hujan_mm: float, interval_s: float, utc: int, sensor_ok: Optional[int] = None):
        q = 0
        if sensor_ok is not None:            # status Modbus dari logger: sensor tidak menjawab -> data kosong
            if not sensor_ok & 1:
                d["T"] = d["RH"] = d["P"] = NAN
            if not sensor_ok & 2:
                d["u"] = d["g"] = NAN
            if not sensor_ok & 4:
                d["arah"] = NAN
            if not sensor_ok & 16:
                d["ghi"] = NAN
        self._cek_angin(d)
        if self.angin_rusak:
            q |= 8; d["u"] = NAN; d["g"] = NAN
        luar = lambda v, lo, hi: (not isnan(v)) and (v < lo or v > hi)  # noqa: E731
        if luar(d["T"], -5, 45) or (not isnan(self.t_lalu) and not isnan(d["T"]) and abs(d["T"] - self.t_lalu) > 3):
            q |= 1; d["T"] = NAN
        if not isnan(d["T"]):
            self.t_lalu = d["T"]
        if not isnan(d["RH"]) and 100 < d["RH"] <= 103:
            d["RH"] = 100.0
        if luar(d["RH"], 1, 100):
            q |= 2; d["RH"] = NAN
        if luar(d["P"], 600, 1100):
            q |= 4; d["P"] = NAN
        if luar(d["u"], 0, 60) or luar(d["g"], 0, 75):
            q |= 8; d["u"] = NAN; d["g"] = NAN
        if luar(d["arah"], 0, 360):
            q |= 16; d["arah"] = NAN
        if luar(d["ghi"], -5, 1500):
            q |= 32; d["ghi"] = NAN
        if not isnan(d["ghi"]) and d["ghi"] < 0:
            d["ghi"] = 0.0
        if hujan_mm > max(interval_s, 1.0) / 3600.0 * 600.0:   # > 600 mm/jam = mustahil
            q |= 64; hujan_mm = 0.0
        mT, mP = self._cek_macet("T", d["T"], utc), self._cek_macet("P", d["P"], utc)
        mRH = False if (not isnan(d["RH"]) and d["RH"] >= 99) else self._cek_macet("RH", d["RH"], utc)
        if mT:
            d["T"] = NAN
        if mRH:
            d["RH"] = NAN
        if mP:
            d["P"] = NAN
        if mT or mRH or mP:
            q |= 128
        return d, hujan_mm, q


# ============================================================ pelari di server
def _f(v):
    return NAN if v is None else float(v)


def _bulat(v, n=4):
    return None if isnan(v) else round(float(v), n)


class PelariStasiun:
    """Menyuapkan baris sensor_logs (urut waktu) ke Stasiun; menghasilkan keluaran tiap blok 10 menit baru."""

    def __init__(self, model: Model, nama: str):
        self.nama = nama
        self.st = Stasiun(model)
        self.qc = QC()
        self.hujan_lalu = None
        self.utc_lalu = None
        self.id_bin_lalu = -1
        self.id_terakhir = 0
        self.qc_terakhir = 0
        self.sampel_terakhir = None

    def suapkan(self, baris) -> List[dict]:
        """baris: objek SensorLog. Kembalikan daftar hasil inferensi (0 atau 1)."""
        self.id_terakhir = max(self.id_terakhir, baris.id)
        utc = int((baris.recorded_at - timedelta(hours=7) - datetime(1970, 1, 1)).total_seconds())
        if self.utc_lalu is not None and utc <= self.utc_lalu:
            return []
        hujan_kum = _f(baris.rain)
        if isnan(hujan_kum) or self.hujan_lalu is None or isnan(self.hujan_lalu):
            dh = 0.0
        else:
            dh = hujan_kum - self.hujan_lalu
            if dh < 0:                  # penghitung direset (logger dinyalakan ulang)
                dh = 0.0
        if not isnan(hujan_kum):
            self.hujan_lalu = hujan_kum
        interval = (utc - self.utc_lalu) if self.utc_lalu is not None else 30.0
        self.utc_lalu = utc
        u = _f(baris.wind_speed)
        g = _f(getattr(baris, "gust", None))
        if isnan(g):
            g = u                       # logger lama tanpa hembusan: pakai kecepatan sesaat (taksiran bawah)
        d = {"T": _f(baris.temp), "RH": _f(baris.hum), "P": _f(baris.press), "u": u, "g": g,
             "arah": _f(baris.wind_dir), "ghi": _f(baris.solar)}
        if getattr(baris, "sensor_ok", None) is not None and not baris.sensor_ok & 8:
            dh = 0.0
        d, dh, q = self.qc.terapkan(d, dh, interval, utc, getattr(baris, "sensor_ok", None))
        self.qc_terakhir = q
        self.st.tambah_sampel(utc, d["T"], d["RH"], d["P"], d["u"], d["g"], d["ghi"], dh)
        self.sampel_terakhir = (baris, d)
        id_bin = utc // 600
        baru = self.id_bin_lalu >= 0 and id_bin != self.id_bin_lalu
        self.id_bin_lalu = id_bin
        if not baru:
            return []
        h = self.st.hitung(utc)
        if h is None:
            return []
        h["utc"] = (utc // 600) * 600          # akhir blok 10 menit yang baru ditutup
        h["qc"] = q
        h["hujan_total"] = hujan_kum
        return [h]


def baris_v17(h: dict, stasiun: str, V17Log):
    f, k = h["fitur"], h["keluaran"]
    waktu = datetime(1970, 1, 1) + timedelta(seconds=h["utc"] + 7 * 3600)
    raw = {"utc": h["utc"], "versi": VERSI, "inti": "hibrida ML-fuzzy (server)",
           **{n: _bulat(v) for n, v in f.items()},
           **{n: (_bulat(v) if isinstance(v, float) else v) for n, v in k.items()}}
    return V17Log(
        station=stasiun, utc=h["utc"], recorded_at=waktu, versi=VERSI,
        T=_bulat(f["T"], 2), RH=_bulat(f["RH"], 1), P=_bulat(f["P"], 1), gust=_bulat(f["gust"], 2),
        hujan_1j=_bulat(f["hujan_1j"], 2), vpd=_bulat(f["vpd"], 3), et0_24j=_bulat(f["et0_24j"], 2),
        et0_rasio=_bulat(f["et0_rasio"], 3), p_hujan=_bulat(k["p_hujan"]), p_badai=_bulat(k["p_badai"]),
        p_klim=_bulat(f["p_klim"]), p_ml=_bulat(k["p_ml"]), p_fis=_bulat(k["p_fis"]),
        indeks_bahaya=_bulat(k["indeks_bahaya"], 1), status=k["status"], faktor_irigasi=_bulat(k["faktor_irigasi"], 3),
        kurangi_irigasi=bool(k["kurangi_irigasi"]), saran_lahan=k["saran_lahan"], sirene=False, qc=int(h["qc"]),
        hujan_total=_bulat(h["hujan_total"], 2), raw_json=json.dumps(raw, ensure_ascii=False))


class LayananV17:
    """Thread latar: tiap menit membaca data sensor baru dan menulis keluaran v1.7 tiap 10 menit."""

    def __init__(self, SessionLocal, SensorLog, V17Log, stasiun: str, hari_pemanasan: int = 31,
                 isi_mundur_sejak: Optional[datetime] = None, interval_s: int = 60):
        self.SessionLocal, self.SensorLog, self.V17Log = SessionLocal, SensorLog, V17Log
        self.stasiun = stasiun
        self.hari_pemanasan = hari_pemanasan
        self.isi_mundur_sejak = isi_mundur_sejak
        self.interval_s = interval_s
        self.model: Optional[Model] = None
        self.pelari: Optional[PelariStasiun] = None
        self.status = {"aktif": False, "pesan": "belum mulai", "ditulis": 0, "terakhir": None}
        self._henti = threading.Event()

    # ---- ESP32 v1.7 asli didahulukan: bila ada paketnya 20 menit terakhir, server tidak menulis
    def _ada_esp32(self, db, waktu):
        V = self.V17Log
        return db.query(V.id).filter(V.station == self.stasiun, V.versi != VERSI,
                                     V.recorded_at >= waktu - timedelta(minutes=20),
                                     V.recorded_at <= waktu + timedelta(minutes=5)).first() is not None

    def _sudah_ada(self, db, waktu):
        V = self.V17Log
        return db.query(V.id).filter(V.station == self.stasiun, V.recorded_at > waktu - timedelta(minutes=5),
                                     V.recorded_at < waktu + timedelta(minutes=5)).first() is not None

    def _proses(self, db, baris_list, boleh_tulis_sebelum: Optional[datetime]):
        tulis = 0
        for b in baris_list:
            for h in self.pelari.suapkan(b):
                waktu = datetime(1970, 1, 1) + timedelta(seconds=h["utc"] + 7 * 3600)
                if boleh_tulis_sebelum is not None and waktu < boleh_tulis_sebelum:
                    continue
                if self._sudah_ada(db, waktu) or self._ada_esp32(db, waktu):
                    continue
                db.add(baris_v17(h, self.stasiun, self.V17Log))
                tulis += 1
                self.status["terakhir"] = waktu.isoformat()
            if tulis and tulis % 200 == 0:
                db.commit()
        db.commit()
        return tulis

    def _ambil(self, db, sejak_id=None, sejak_waktu=None, batas=5000):
        S = self.SensorLog
        q = db.query(S).filter(S.station == self.stasiun)
        if sejak_id is not None:
            q = q.filter(S.id > sejak_id)
        if sejak_waktu is not None:
            q = q.filter(S.recorded_at >= sejak_waktu)
        return q.order_by(S.recorded_at.asc(), S.id.asc()).limit(batas).all()

    def mulai_ulang(self, db, sekarang: datetime):
        """Pemanasan: putar ulang data 31 hari terakhir (anomali tekanan butuh 7 hari, rasio ET0 butuh 10 hari)."""
        self.model = Model()
        self.pelari = PelariStasiun(self.model, self.stasiun)
        sejak = sekarang - timedelta(days=self.hari_pemanasan)
        tulis_sejak = self.isi_mundur_sejak or (sekarang - timedelta(minutes=30))
        total = 0
        id_akhir = None
        waktu_akhir = sejak
        while True:
            S = self.SensorLog
            q = db.query(S).filter(S.station == self.stasiun, S.recorded_at >= waktu_akhir)
            if id_akhir is not None:
                q = q.filter(~((S.recorded_at == waktu_akhir) & (S.id <= id_akhir)))
            data = q.order_by(S.recorded_at.asc(), S.id.asc()).limit(5000).all()
            if not data:
                break
            total += self._proses(db, data, tulis_sejak)
            waktu_akhir, id_akhir = data[-1].recorded_at, data[-1].id
        return total

    def langkah(self, db):
        data = self._ambil(db, sejak_id=self.pelari.id_terakhir)
        return self._proses(db, data, None) if data else 0

    def jalan(self):
        from models import now_wib
        time.sleep(5)
        while not self._henti.is_set():
            db = self.SessionLocal()
            try:
                if self.pelari is None:
                    self.status["pesan"] = "pemanasan (memutar ulang data 31 hari)"
                    n = self.mulai_ulang(db, now_wib())
                    self.status.update(aktif=True, pesan=f"berjalan; model dari {self.model.asal}")
                    self.status["ditulis"] += n
                    print(f"[V17-SERVER] aktif untuk stasiun '{self.stasiun}': {n} keluaran ditulis saat pemanasan.")
                else:
                    self.status["ditulis"] += self.langkah(db)
            except Exception as e:  # noqa: BLE001
                db.rollback()
                self.status["pesan"] = f"galat: {e}"
                print("[V17-SERVER] galat:", e)
                traceback.print_exc()
                if self.model is None or self.pelari is None:
                    self._henti.wait(600)        # galat saat pemanasan (mis. model tidak ada): coba lagi 10 menit
            finally:
                db.close()
            self._henti.wait(self.interval_s)

    def mulai(self):
        t = threading.Thread(target=self.jalan, name="v17-server", daemon=True)
        t.start()
        return t

    def berhenti(self):
        self._henti.set()
