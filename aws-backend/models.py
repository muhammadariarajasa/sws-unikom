from datetime import datetime, timedelta
from sqlalchemy import Boolean, Column, ForeignKey, Integer, String, Float, DateTime, Text
from database import Base


def now_wib() -> datetime:
    """Mengembalikan waktu lokal real-time Waktu Indonesia Barat (Asia/Jakarta, UTC+7)."""
    return datetime.utcnow() + timedelta(hours=7)


class User(Base):
    """
    Tabel Pengguna (PostgreSQL)
    Role yang didukung:
    - 'user'  : Pengguna biasa / warga (akses publik + login opsional)
    - 'admin' : Administrator stasiun (dikelola oleh Dev Mode)
    - 'dev'   : Developer Mode (akses penuh simulasi UI, RS485, & manajemen Admin)
    """
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    username = Column(String(60), unique=True, index=True, nullable=False)
    email = Column(String(120), unique=True, index=True, nullable=True)
    google_id = Column(String(128), unique=True, index=True, nullable=True)
    password_hash = Column(String(255), nullable=False)
    role = Column(String(20), default="user", index=True, nullable=False)
    avatar_url = Column(Text, nullable=True)
    push_enabled = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=now_wib)


class PasswordResetOTP(Base):
    """
    Tabel OTP 6 Digit Sekali Pakai untuk Reset Password (berlaku 5 menit, WIB)
    """
    __tablename__ = "password_reset_otps"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    email = Column(String(120), index=True, nullable=False)
    otp_hash = Column(String(255), nullable=False)
    attempts = Column(Integer, default=0, nullable=False)
    used = Column(Boolean, default=False, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=now_wib)


class SensorLog(Base):
    """
    Tabel Log Data Logger RS485 (5 Sensor Rika Modbus-RTU 9600 8N1)
    Disimpan ke PostgreSQL untuk pembacaan LIVE dan grafik ombak suhu per 3 jam (WIB)
    """
    __tablename__ = "sensor_logs"

    id = Column(Integer, primary_key=True, index=True)
    temp = Column(Float, nullable=False)        # RK330-01 (°C, -40..60)
    hum = Column(Float, nullable=False)         # RK330-01 (%RH, 0..100)
    press = Column(Float, nullable=False)       # RK330-01 (hPa, 300..1100)
    wind_speed = Column(Float, nullable=False)  # RK100-02 (m/s, 0..45)
    wind_dir = Column(Float, nullable=False)    # RK110-02 (0..360°)
    rain = Column(Float, nullable=False)        # RK400-04 (mm, 0.2mm/tip)
    solar = Column(Float, nullable=False)       # RK200-04 (W/m², 0..1500)
    fuzzy_score = Column(Float, default=90.0)   # Skor Defuzzifikasi (0..100%)
    fuzzy_status = Column(String(30), default="safe")
    recorded_at = Column(DateTime, default=now_wib, index=True)
    # v2 (integrasi v1.7): stasiun asal & hembusan angin maksimum (opsional)
    station = Column(String(40), default="dipatiukur", index=True, nullable=False)
    gust = Column(Float, nullable=True)         # RK100-02 hembusan maks. (m/s) - dikirim ESP32 v1.7
    # v2.4: status sensor saat baris dicatat (bit: 1=suhu/RH/tekanan 2=angin 4=arah 8=hujan 16=radiasi; 31=semua baik)
    sensor_ok = Column(Integer, nullable=True)


class V17Log(Base):
    """
    Keluaran sistem kecerdasan Smart Weather Station Multi-Fuzzy v1.7 (dihitung DI ESP32, dikirim tiap 10 menit).
    Satu baris = satu siklus inferensi 10 menit. Kolom kunci untuk grafik/ekspor; `raw_json` menyimpan
    seluruh paket asli agar tidak ada data yang hilang bila firmware menambah kolom di versi berikutnya.
    """
    __tablename__ = "v17_logs"

    id = Column(Integer, primary_key=True, index=True)
    station = Column(String(40), default="wangunsari", index=True, nullable=False)
    utc = Column(Integer, nullable=True)                 # detik epoch UTC dari ESP32
    recorded_at = Column(DateTime, default=now_wib, index=True)   # WIB
    versi = Column(String(20), nullable=True)
    # rata-rata 10 menit & fitur
    T = Column(Float); RH = Column(Float); P = Column(Float)
    gust = Column(Float); hujan_1j = Column(Float)
    vpd = Column(Float); et0_24j = Column(Float); et0_rasio = Column(Float)
    # keluaran kecerdasan
    p_hujan = Column(Float); p_badai = Column(Float); p_klim = Column(Float)
    p_ml = Column(Float); p_fis = Column(Float)
    indeks_bahaya = Column(Float)
    status = Column(String(12))                          # AMAN / WASPADA / BAHAYA
    faktor_irigasi = Column(Float)
    kurangi_irigasi = Column(Boolean)
    saran_lahan = Column(String(60))
    sirene = Column(Boolean)
    qc = Column(Integer)
    hujan_total = Column(Float)
    raw_json = Column(Text)
