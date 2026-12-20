"""
Modul Logika Fuzzy (Fuzzy Inference System) UNIKOM Weather Station Dipatiukur
Menerima input dari 5 Sensor Rika RS485:
- RK330-01 : temp (°C), hum (%RH), press (hPa)
- RK100-02 : wind_speed (m/s)
- RK110-02 : wind_dir (°)
- RK400-04 : rain (mm)
- RK200-04 : solar (W/m²)
Menghasilkan skor keamanan cuaca (0 - 100%) dan rekomendasi aktivitas.
"""


def compute_weather_fuzzy(
    temp: float,
    hum: float,
    press: float,
    wind_speed: float,
    rain: float,
    solar: float
) -> dict:
    wind_kmh = wind_speed * 3.6

    # Derajat keanggotaan hujan (Kering, Gerimis, Lebat)
    mu_rain_high = min(1.0, max(0.0, (rain - 2.0) / 15.0))
    mu_rain_low = 1.0 - min(1.0, rain / 5.0)

    # Derajat keanggotaan angin (Tenang, Sedang, Kencang)
    mu_wind_high = min(1.0, max(0.0, (wind_kmh - 18.0) / 22.0))
    mu_wind_low = 1.0 - min(1.0, wind_kmh / 28.0)

    # Inferensi & Defuzzifikasi Tsukamoto/Sugeno Sederhana (0 - 100)
    danger_weight = max(mu_rain_high, mu_wind_high)
    safe_weight = min(mu_rain_low, mu_wind_low)

    raw_score = (safe_weight * 94.0) - (danger_weight * 68.0) + 18.0
    crisp_score = round(max(12.0, min(98.0, raw_score)), 1)

    if rain >= 5.0 or wind_kmh >= 35.0:
        status = "danger"
        headline_normal = "SIAPKAN PAYUNG / JAS HUJAN"
        headline_petani = "JANGAN JEMUR & SEMPROT"
    elif rain > 0.2 or wind_kmh >= 25.0:
        status = "warn"
        headline_normal = "HATI-HATI DI JALAN"
        headline_petani = "TUNDA SEMPROT OBAT"
    else:
        status = "safe"
        headline_normal = "NYAMAN BERAKTIVITAS"
        headline_petani = "AMAN JEMUR & KE SAWAH"

    return {
        "score": crisp_score,
        "status": status,
        "headline_normal": headline_normal,
        "headline_petani": headline_petani,
        "solar_optimal": solar >= 550 and hum <= 75
    }
