import html
import os
import re
import secrets
import smtplib
from datetime import datetime, timedelta
from email.message import EmailMessage
from typing import Dict, List, Optional
import bcrypt
from fastapi import FastAPI, Depends, Header, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import func, or_, text
from sqlalchemy.orm import Session

from database import Base, SessionLocal, engine, get_db
from models import User, SensorLog, PasswordResetOTP, V17Log, now_wib
from fuzzy_engine import compute_weather_fuzzy
from auth import (buat_token, pengguna_wajib, wajib_peran, pastikan_diri_sendiri, cek_batas_login,
                  catat_gagal_login, reset_gagal_login, JWT_SECRET_LEMAH)
import data_api
import v17_server
from data_api import STASIUN_UTAMA
STASIUN_LAB = (os.getenv("STASIUN_LAB") or "lab-dipatiukur").strip().lower()[:40]

app = FastAPI(
    title="UNIKOM Smart Weather Station Dipatiukur API - FastAPI + PostgreSQL + Fuzzy Logic",
    version="2.0.0"
)

# CORS: dasbor & API berada di domain yang sama (Nginx /api/), jadi CORS hanya untuk akses dari domain lain.
# Token dikirim lewat header Authorization (bukan cookie), sehingga allow_credentials tidak diperlukan.
_CORS = [o.strip() for o in (os.getenv("CORS_ORIGINS") or "*").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-API-Key"],
)
app.include_router(data_api.router)
DEV_ROLE = wajib_peran("dev")
SANDI_BAWAAN_AKTIF: List[str] = []


# ============================================================================
# SKEMA PYDANTIC (REQUEST & RESPONSE)
# ============================================================================
class LoginRequest(BaseModel):
    username: str
    password: str


class RegisterRequest(BaseModel):
    email: str
    username: str
    password: str
    push_enabled: bool = False


class AdminCreateRequest(BaseModel):
    name: str
    username: str
    password: str


class ProfileUpdateRequest(BaseModel):
    username: str
    name: Optional[str] = None
    avatar_url: Optional[str] = None
    clear_avatar: bool = False
    push_enabled: Optional[bool] = None


class PasswordChangeRequest(BaseModel):
    username: str
    current_password: str
    new_password: str


class AccountDeleteRequest(BaseModel):
    username: str
    password: str


class GoogleAuthRequest(BaseModel):
    credential: str


class ForgotPasswordRequest(BaseModel):
    email: str


class ResetPasswordRequest(BaseModel):
    email: str
    otp: str
    new_password: str


class UserResponse(BaseModel):
    id: int
    name: str
    username: str
    email: Optional[str] = None
    role: str
    avatar_url: Optional[str] = None
    push_enabled: bool = False
    created_at: Optional[datetime] = None
    access_token: Optional[str] = None      # JWT; dikirim balik sebagai "Authorization: Bearer <token>"

    class Config:
        from_attributes = True


def _dengan_token(user: User) -> "UserResponse":
    r = UserResponse.model_validate(user)
    r.access_token = buat_token(user)
    return r


class SensorPayload(BaseModel):
    temp: float
    hum: float
    press: float
    wind_speed: float
    wind_dir: float
    rain: float
    solar: float
    ok_thp: bool = True
    ok_wind: bool = True
    ok_dir: bool = True
    ok_rain: bool = True
    ok_solar: bool = True
    gust: Optional[float] = None


class DevInjectRequest(BaseModel):
    sensor: str  # 'thp' | 'wind' | 'dir' | 'rain' | 'solar'
    temp: Optional[float] = None
    hum: Optional[float] = None
    press: Optional[float] = None
    wind_speed: Optional[float] = None
    wind_dir: Optional[float] = None
    rain: Optional[float] = None
    solar: Optional[float] = None


# ============================================================================
# HELPER HASHING PASSWORD (BCRYPT)
# ============================================================================
def is_bcrypt_hash(value: str) -> bool:
    return isinstance(value, str) and value.startswith(("$2a$", "$2b$", "$2y$")) and len(value) >= 59


def hash_password(plain_password: str) -> str:
    return bcrypt.hashpw(plain_password.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("utf-8")


def verify_password(plain_password: str, stored_hash: str) -> bool:
    if not stored_hash:
        return False
    if is_bcrypt_hash(stored_hash):
        try:
            return bcrypt.checkpw(plain_password.encode("utf-8"), stored_hash.encode("utf-8"))
        except ValueError:
            return False
    return plain_password == stored_hash


# ============================================================================
# INISIALISASI TABEL POSTGRESQL, AKUN DEFAULT, & MIGRASI HASH BCRYPT
# ============================================================================
@app.on_event("startup")
def on_startup():
    try:
        Base.metadata.create_all(bind=engine)
        # Migrasi kolom profil, email, & google_id pada tabel users jika database sudah ada sebelumnya
        if engine.dialect.name == "postgresql":
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT"))
                conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS push_enabled BOOLEAN NOT NULL DEFAULT FALSE"))
                conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(120)"))
                conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id VARCHAR(128)"))
                conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email ON users (email)"))
                conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_google_id ON users (google_id)"))
                # v2: stasiun & hembusan angin pada log sensor (baris lama otomatis = stasiun utama)
                conn.execute(text(f"ALTER TABLE sensor_logs ADD COLUMN IF NOT EXISTS station VARCHAR(40) "
                                  f"NOT NULL DEFAULT '{STASIUN_UTAMA}'"))
                conn.execute(text("ALTER TABLE sensor_logs ADD COLUMN IF NOT EXISTS gust DOUBLE PRECISION"))
                conn.execute(text("ALTER TABLE sensor_logs ADD COLUMN IF NOT EXISTS sensor_ok INTEGER"))
                # Data uji lab sebelum alat dipindah ke lapangan: beri label stasiun tersendiri agar tidak
                # tercampur dengan data lapangan (riwayat, CSV, pelatihan ulang). Aman dijalankan berulang.
                tgl_pindah = (os.getenv("TANGGAL_PINDAH_LAPANGAN") or "").strip()
                if tgl_pindah:
                    try:
                        batas = datetime.strptime(tgl_pindah, "%Y-%m-%d %H:%M" if " " in tgl_pindah else "%Y-%m-%d")
                        hasil = conn.execute(text(
                            "UPDATE sensor_logs SET station = :lab WHERE station = :utama AND recorded_at < :batas"),
                            {"lab": STASIUN_LAB, "utama": STASIUN_UTAMA, "batas": batas})
                        if hasil.rowcount:
                            print(f"[STASIUN] {hasil.rowcount} baris sebelum {tgl_pindah} diberi label '{STASIUN_LAB}'.")
                    except ValueError:
                        print("[STASIUN] TANGGAL_PINDAH_LAPANGAN tidak dikenali (pakai YYYY-MM-DD atau 'YYYY-MM-DD HH:MM').")
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_sensor_logs_station_time "
                                  "ON sensor_logs (station, recorded_at)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_v17_logs_station_time ON v17_logs (station, recorded_at)"))

        db = next(get_db())
        # v2: TIDAK ada lagi kata sandi bawaan (dev123/admin123 dulu tercantum di kode publik).
        # Akun 'dev' dibuat hanya bila belum ada; sandinya dari DEFAULT_DEV_PASSWORD (>= 8 karakter)
        # atau dibuat acak dan dicetak SEKALI ke log server (lihat log container backend di Coolify).
        if not db.query(User).filter(User.username == "dev").first():
            dev_pwd = (os.getenv("DEFAULT_DEV_PASSWORD") or "").strip()
            if len(dev_pwd) < 8 or dev_pwd in ("dev123", "admin123"):
                dev_pwd = secrets.token_urlsafe(12)
                print(f"[KEAMANAN] Akun 'dev' dibuat dengan sandi acak: {dev_pwd}  -> segera login & ganti sandi.")
            db.add(User(name="Lead Developer AWS", username="dev", password_hash=hash_password(dev_pwd), role="dev"))
        # Peringatan bila akun lama masih memakai sandi bawaan yang dulu tercantum di kode
        SANDI_BAWAAN_AKTIF.clear()
        for uname, lama in (("dev", "dev123"), ("admin", "admin123")):
            u = db.query(User).filter(User.username == uname).first()
            if u and verify_password(lama, u.password_hash):
                SANDI_BAWAAN_AKTIF.append(uname)
        if SANDI_BAWAAN_AKTIF:
            print(f"[KEAMANAN] Akun {SANDI_BAWAAN_AKTIF} masih memakai sandi bawaan publik. SEGERA ganti sandinya.")
        # Migrasi otomatis password lama yang masih plaintext menjadi bcrypt hash
        migrated = 0
        for u in db.query(User).all():
            if u.password_hash and not is_bcrypt_hash(u.password_hash):
                u.password_hash = hash_password(u.password_hash)
                migrated += 1
        db.commit()
        if migrated:
            print(f"[SECURITY] {migrated} password lama berhasil dimigrasi ke hash bcrypt.")
    except Exception as exc:
        print(f"[INFO] PostgreSQL belum aktif ({exc}). Server tetap berjalan.")
    _mulai_v17_server()


# ============================================================================
# v2.4: SISTEM KECERDASAN v1.7 DIJALANKAN DI SERVER (bila ESP32 belum memakai firmware v1.7)
# ============================================================================
V17_LAYANAN = None


def _mulai_v17_server():
    global V17_LAYANAN
    if (os.getenv("V17_SERVER", "1").strip() == "0") or V17_LAYANAN is not None:
        return
    sejak = None
    tgl = (os.getenv("V17_ISI_MUNDUR_SEJAK") or os.getenv("TANGGAL_PINDAH_LAPANGAN") or "").strip()
    if tgl:
        try:
            sejak = datetime.strptime(tgl, "%Y-%m-%d %H:%M" if " " in tgl else "%Y-%m-%d")
        except ValueError:
            sejak = None
    if sejak is None:
        sejak = now_wib() - timedelta(days=7)
    V17_LAYANAN = v17_server.LayananV17(SessionLocal, SensorLog, data_api.V17Log, STASIUN_UTAMA,
                                        isi_mundur_sejak=sejak)
    V17_LAYANAN.mulai()
    print(f"[V17-SERVER] dimulai untuk stasiun '{STASIUN_UTAMA}' (isi mundur sejak {sejak:%Y-%m-%d %H:%M}).")


@app.get("/api/hijriah")
def tanggal_hijriah(tanggal: Optional[str] = Query(None, description="YYYY-MM-DD; kosong = hari ini (WIB)")):
    """Tanggal Hijriah menurut tabel resmi Kalender Hijriah Indonesia (Kemenag) di kalender_hijriah.json.
    Di luar rentang tabel -> tersedia=false (dasbor tidak menampilkan apa pun, tidak menebak)."""
    import json as _json
    from datetime import date as _date
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "kalender_hijriah.json"), encoding="utf-8") as fh:
            kal = _json.load(fh)
        hari = _date.fromisoformat(tanggal) if tanggal else now_wib().date()
        if hari > _date.fromisoformat(kal["berlaku_sampai"]):
            return {"tersedia": False, "alasan": "di luar rentang kalender resmi yang tersimpan"}
        cocok = None
        for b in kal["awal_bulan"]:
            if _date.fromisoformat(b["tanggal"]) <= hari:
                cocok = b
        if cocok is None:
            return {"tersedia": False, "alasan": "di luar rentang kalender resmi yang tersimpan"}
        hari_ke = (hari - _date.fromisoformat(cocok["tanggal"])).days + 1
        if hari_ke > 30:
            return {"tersedia": False, "alasan": "tabel kalender tidak lengkap"}
        return {"tersedia": True, "tanggal_masehi": hari.isoformat(), "hari": hari_ke, "bulan": cocok["bulan"],
                "tahun": cocok["tahun"], "teks": f"{hari_ke} {cocok['bulan']} {cocok['tahun']} H", "sumber": kal["sumber"]}
    except Exception as e:  # noqa: BLE001
        return {"tersedia": False, "alasan": f"kalender tidak dapat dibaca ({type(e).__name__})"}


@app.get("/api/v17/server")
def status_v17_server():
    """Status mesin v1.7 di server (pemanasan / berjalan / galat) - tanpa data rahasia."""
    if V17_LAYANAN is None:
        return {"aktif": False, "pesan": "dimatikan (V17_SERVER=0)" if os.getenv("V17_SERVER", "1") == "0" else "belum mulai"}
    return {"stasiun": V17_LAYANAN.stasiun, "versi": v17_server.VERSI, **V17_LAYANAN.status}


# ============================================================================
# KONFIGURASI GOOGLE SIGN-IN & GMAIL SMTP (OTP RESET PASSWORD)
# ============================================================================
def _env_int(name: str, default: int) -> int:
    raw = (os.getenv(name) or "").strip()
    try:
        return int(raw) if raw else default
    except ValueError:
        return default


GOOGLE_CLIENT_ID = (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
SMTP_HOST = (os.getenv("SMTP_HOST") or "smtp.gmail.com").strip() or "smtp.gmail.com"
SMTP_PORT = _env_int("SMTP_PORT", 465)
SMTP_USER = (os.getenv("SMTP_USER") or "").strip()
SMTP_PASSWORD = (os.getenv("SMTP_PASSWORD") or "").strip()
SMTP_FROM_NAME = (os.getenv("SMTP_FROM_NAME") or "Smart Weather Station UNIKOM").strip() or "Smart Weather Station UNIKOM"
OTP_EXPIRE_MINUTES = 5
OTP_COOLDOWN_SECONDS = 60
OTP_MAX_ATTEMPTS = 5


def _send_otp_email_gmail(to_email: str, user_name: str, otp_code: str) -> None:
    if not SMTP_USER or not SMTP_PASSWORD:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Layanan pengiriman email (SMTP_USER / SMTP_PASSWORD) belum dikonfigurasi di server."
        )

    safe_name = html.escape(user_name or "Pengguna")

    msg = EmailMessage()
    msg["Subject"] = "[SWS UNIKOM] Password reset verification code"
    msg["From"] = f"{SMTP_FROM_NAME} <{SMTP_USER}>"
    msg["To"] = to_email

    plain_body = (
        f"Verifikasi reset password, {user_name}\n\n"
        f"Berikut adalah kode verifikasi Smart Weather Station UNIKOM Anda:\n\n"
        f"{otp_code}\n\n"
        f"Kode ini berlaku selama {OTP_EXPIRE_MINUTES} menit dan hanya dapat digunakan satu kali.\n"
        f"Jangan bagikan kode ini kepada siapa pun: tim kami tidak akan pernah meminta kode ini melalui telepon atau email.\n\n"
        f"Terima kasih,\n"
        f"Tim Smart Weather Station UNIKOM (https://swsunikom.com)\n\n"
        f"Anda menerima email ini karena ada permintaan kode verifikasi untuk akun Smart Weather Station UNIKOM Anda. "
        f"Jika bukan Anda yang meminta, silakan abaikan email ini."
    )
    html_body = f"""<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Kode Verifikasi Reset Password</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1f2328;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#ffffff;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:460px;">
          <tr>
            <td align="center" style="padding-bottom:16px;">
              <img src="https://swsunikom.com/logo/UNIKOM.png" alt="Smart Weather Station UNIKOM" width="44" height="44" style="display:block;border:0;border-radius:10px;" />
            </td>
          </tr>
          <tr>
            <td align="center" style="padding-bottom:20px;">
              <h1 style="margin:0;font-size:21px;font-weight:400;line-height:1.35;color:#1f2328;">
                Verifikasi reset password, <strong style="font-weight:600;">{safe_name}</strong>
              </h1>
            </td>
          </tr>
          <tr>
            <td style="border:1px solid #d0d7de;border-radius:8px;padding:24px;background-color:#ffffff;">
              <p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#1f2328;">
                Berikut adalah kode verifikasi reset password Smart Weather Station UNIKOM Anda:
              </p>
              <p style="margin:0 0 22px;text-align:center;font-size:30px;font-weight:600;letter-spacing:6px;line-height:1.2;color:#1f2328;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;user-select:all;-webkit-user-select:all;">
                {otp_code}
              </p>
              <p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:#1f2328;">
                Kode ini berlaku selama <strong>{OTP_EXPIRE_MINUTES} menit</strong> dan hanya dapat digunakan satu kali.
              </p>
              <p style="margin:0 0 18px;font-size:13px;line-height:1.5;color:#1f2328;">
                <strong>Jangan bagikan kode ini kepada siapa pun:</strong> tim kami tidak akan pernah meminta kode ini melalui telepon atau email.
              </p>
              <p style="margin:0;font-size:13px;line-height:1.5;color:#1f2328;">
                Terima kasih,<br />
                Tim Smart Weather Station UNIKOM
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding-top:18px;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#656d76;">
                Anda menerima email ini karena ada permintaan kode verifikasi reset password untuk akun Smart Weather Station UNIKOM Anda. Jika bukan Anda yang meminta, silakan abaikan email ini.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""
    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")

    try:
        if SMTP_PORT == 465:
            with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=15) as server:
                server.login(SMTP_USER, SMTP_PASSWORD)
                server.send_message(msg)
        else:
            with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15) as server:
                server.starttls()
                server.login(SMTP_USER, SMTP_PASSWORD)
                server.send_message(msg)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Gagal mengirim email OTP via Gmail SMTP: {exc}"
        )


def _generate_unique_username(db: Session, base_text: str) -> str:
    slug = re.sub(r"[^a-z0-9_]", "", base_text.lower().split("@")[0]) or "user"
    slug = slug[:40]
    candidate = slug
    counter = 1
    while db.query(User).filter(User.username == candidate).first():
        candidate = f"{slug}{counter}"
        counter += 1
    return candidate


# ============================================================================
# ENDPOINT AUTENTIKASI (LOGIN EMAIL/USERNAME, GOOGLE SIGN-IN, REGISTER, OTP RESET)
# ============================================================================
@app.get("/api/auth/config")
def get_auth_config():
    return {
        "google_client_id": GOOGLE_CLIENT_ID,
        "google_enabled": bool(GOOGLE_CLIENT_ID),
        "smtp_configured": bool(SMTP_USER and SMTP_PASSWORD),
        "otp_expire_minutes": OTP_EXPIRE_MINUTES
    }


@app.post("/api/auth/login", response_model=UserResponse)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    cek_batas_login(request)
    clean_identifier = payload.username.strip().lower()
    user = (
        db.query(User)
        .filter(or_(User.username == clean_identifier, User.email == clean_identifier))
        .first()
    )
    if not user or not verify_password(payload.password.strip(), user.password_hash):
        catat_gagal_login(request)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email / Username atau Password salah"
        )
    reset_gagal_login(request)
    return _dengan_token(user)


@app.post("/api/auth/google", response_model=UserResponse)
def login_with_google(payload: GoogleAuthRequest, db: Session = Depends(get_db)):
    """
    Verifikasi Google ID Token (Google Identity Services) dan login/buat akun otomatis.
    """
    if not GOOGLE_CLIENT_ID:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google Sign-In belum dikonfigurasi (GOOGLE_CLIENT_ID kosong di server)."
        )
    try:
        from google.oauth2 import id_token as google_id_token
        from google.auth.transport import requests as google_requests

        idinfo = google_id_token.verify_oauth2_token(
            payload.credential,
            google_requests.Request(),
            GOOGLE_CLIENT_ID
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token Google tidak valid atau sudah kedaluwarsa."
        )

    google_sub = str(idinfo.get("sub", "")).strip()
    google_email = str(idinfo.get("email", "")).strip().lower()
    google_name = str(idinfo.get("name") or google_email.split("@")[0]).strip()[:100]
    google_picture = idinfo.get("picture")

    if not google_email or not idinfo.get("email_verified"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Akun Google belum memiliki email terverifikasi."
        )

    user = (
        db.query(User)
        .filter(or_(User.google_id == google_sub, User.email == google_email))
        .first()
    )
    if user:
        if not user.google_id and google_sub:
            user.google_id = google_sub
        if not user.email:
            user.email = google_email
        if not user.avatar_url and google_picture:
            user.avatar_url = google_picture
        db.commit()
        db.refresh(user)
        return _dengan_token(user)

    new_username = _generate_unique_username(db, google_email)
    new_user = User(
        name=google_name,
        username=new_username,
        email=google_email,
        google_id=google_sub,
        password_hash=hash_password(secrets.token_hex(24)),
        role="user",
        avatar_url=google_picture,
        push_enabled=False
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    return _dengan_token(new_user)


@app.post("/api/auth/register", response_model=UserResponse)
def register_user(payload: RegisterRequest, db: Session = Depends(get_db)):
    """
    Registrasi pengguna umum (otomatis mendapatkan role 'user').
    Wajib menggunakan email @gmail.com (untuk reset password OTP) dan password minimal 8 karakter.
    """
    clean_email = payload.email.strip().lower()
    clean_username = payload.username.strip().lower()
    clean_password = payload.password.strip()

    if not clean_email.endswith("@gmail.com") or len(clean_email) <= len("@gmail.com") or " " in clean_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email tidak valid (wajib menggunakan @gmail.com)"
        )
    if len(clean_password) < 8:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password minimal harus 8 karakter"
        )

    existing_uname = db.query(User).filter(User.username == clean_username).first()
    if existing_uname:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Username sudah terdaftar"
        )
    existing_email = db.query(User).filter(User.email == clean_email).first()
    if existing_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Gmail tersebut sudah terdaftar. Silakan login atau gunakan Lupa Password."
        )

    new_user = User(
        name=payload.username.strip(),
        username=clean_username,
        email=clean_email,
        password_hash=hash_password(clean_password),
        role="user",
        push_enabled=bool(payload.push_enabled)
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    return _dengan_token(new_user)


@app.post("/api/auth/forgot-password")
def request_password_reset_otp(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    """
    Mengirim kode OTP 6 digit sekali pakai (berlaku 5 menit) ke alamat Gmail terdaftar.
    """
    clean_email = payload.email.strip().lower()
    if not clean_email.endswith("@gmail.com") or len(clean_email) <= len("@gmail.com"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Masukkan alamat Gmail yang valid (@gmail.com)"
        )

    user = db.query(User).filter(User.email == clean_email).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Gmail tersebut tidak terdaftar di sistem."
        )

    current_wib = now_wib()

    # Cooldown 60 detik agar tidak spam email OTP
    recent_otp = (
        db.query(PasswordResetOTP)
        .filter(PasswordResetOTP.user_id == user.id)
        .order_by(PasswordResetOTP.id.desc())
        .first()
    )
    if recent_otp and recent_otp.created_at:
        elapsed = (current_wib - recent_otp.created_at).total_seconds()
        if elapsed < OTP_COOLDOWN_SECONDS:
            wait_sec = max(1, int(OTP_COOLDOWN_SECONDS - elapsed))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Mohon tunggu {wait_sec} detik sebelum meminta kode OTP baru."
            )

    # Nonaktifkan OTP lama yang belum terpakai
    db.query(PasswordResetOTP).filter(
        PasswordResetOTP.user_id == user.id,
        PasswordResetOTP.used == False  # noqa: E712
    ).update({"used": True})

    otp_code = f"{secrets.randbelow(1_000_000):06d}"
    otp_row = PasswordResetOTP(
        user_id=user.id,
        email=clean_email,
        otp_hash=hash_password(otp_code),
        attempts=0,
        used=False,
        expires_at=current_wib + timedelta(minutes=OTP_EXPIRE_MINUTES),
        created_at=current_wib,
    )
    db.add(otp_row)
    db.commit()

    try:
        _send_otp_email_gmail(clean_email, user.name or user.username, otp_code)
    except HTTPException:
        # Rollback/hapus OTP jika pengiriman email gagal agar user tidak kena cooldown sia-sia
        db.delete(otp_row)
        db.commit()
        raise

    return {
        "status": "sent",
        "message": f"Kode OTP 6 digit telah dikirim ke {clean_email}. Berlaku selama {OTP_EXPIRE_MINUTES} menit.",
        "expires_in_seconds": OTP_EXPIRE_MINUTES * 60
    }


@app.post("/api/auth/reset-password")
def verify_otp_and_reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    """
    Verifikasi kode OTP 6 digit (sekali pakai, maksimal 5 menit, maksimal 5x salah)
    dan mengganti password akun dengan hash bcrypt baru.
    """
    clean_email = payload.email.strip().lower()
    clean_otp = payload.otp.strip()
    new_pwd = payload.new_password.strip()

    if len(clean_otp) != 6 or not clean_otp.isdigit():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Kode OTP harus berupa 6 digit angka."
        )
    if len(new_pwd) < 8:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password baru minimal harus 8 karakter."
        )

    user = db.query(User).filter(User.email == clean_email).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Akun dengan Gmail tersebut tidak ditemukan."
        )

    otp_row = (
        db.query(PasswordResetOTP)
        .filter(
            PasswordResetOTP.user_id == user.id,
            PasswordResetOTP.email == clean_email,
            PasswordResetOTP.used == False  # noqa: E712
        )
        .order_by(PasswordResetOTP.id.desc())
        .first()
    )
    if not otp_row:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Kode OTP tidak ditemukan atau sudah pernah digunakan. Minta kode OTP baru."
        )

    current_wib = now_wib()
    if otp_row.expires_at < current_wib:
        otp_row.used = True
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Kode OTP sudah kedaluwarsa (melebihi 5 menit). Silakan minta kode baru."
        )

    if otp_row.attempts >= OTP_MAX_ATTEMPTS:
        otp_row.used = True
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Terlalu banyak percobaan OTP salah (maks 5x). Silakan minta kode OTP baru."
        )

    if not verify_password(clean_otp, otp_row.otp_hash):
        otp_row.attempts += 1
        sisa = max(0, OTP_MAX_ATTEMPTS - otp_row.attempts)
        if sisa == 0:
            otp_row.used = True
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Kode OTP salah. Sisa percobaan: {sisa}."
        )

    # OTP valid! Ubah password & hanguskan OTP (sekali pakai)
    user.password_hash = hash_password(new_pwd)
    otp_row.used = True
    db.commit()

    return {
        "status": "ok",
        "message": "Password berhasil direset! Silakan login dengan password baru Anda."
    }


# ============================================================================
# ENDPOINT PROFIL & PENGATURAN AKUN (CHANGE NAME, AVATAR, PUSH, PASSWORD, DELETE)
# ============================================================================
@app.put("/api/users/profile", response_model=UserResponse)
def update_user_profile(payload: ProfileUpdateRequest, db: Session = Depends(get_db),
                        saya: User = Depends(pengguna_wajib)):
    pastikan_diri_sendiri(saya, payload.username)
    clean_username = payload.username.strip().lower()
    user = db.query(User).filter(User.username == clean_username).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Akun tidak ditemukan")

    if payload.name is not None:
        clean_name = payload.name.strip()
        if not clean_name:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Nama tidak boleh kosong")
        if len(clean_name) > 100:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Nama maksimal 100 karakter")
        user.name = clean_name

    if payload.clear_avatar:
        user.avatar_url = None
    elif payload.avatar_url is not None:
        if len(payload.avatar_url) > 600_000:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Ukuran foto terlalu besar (maksimal ~400 KB setelah kompresi)"
            )
        user.avatar_url = payload.avatar_url

    if payload.push_enabled is not None:
        user.push_enabled = bool(payload.push_enabled)

    db.commit()
    db.refresh(user)
    return user


@app.put("/api/users/password")
def change_user_password(payload: PasswordChangeRequest, db: Session = Depends(get_db),
                         saya: User = Depends(pengguna_wajib)):
    pastikan_diri_sendiri(saya, payload.username)
    clean_username = payload.username.strip().lower()
    user = db.query(User).filter(User.username == clean_username).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Akun tidak ditemukan")

    if not verify_password(payload.current_password.strip(), user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Password saat ini salah"
        )

    new_pwd = payload.new_password.strip()
    if len(new_pwd) < 8:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password baru minimal harus 8 karakter"
        )

    user.password_hash = hash_password(new_pwd)
    db.commit()
    if user.username in SANDI_BAWAAN_AKTIF:
        SANDI_BAWAAN_AKTIF.remove(user.username)
    return {"status": "ok", "message": "Password berhasil diperbarui"}


@app.delete("/api/users/account")
def delete_user_account(payload: AccountDeleteRequest, db: Session = Depends(get_db),
                        saya: User = Depends(pengguna_wajib)):
    pastikan_diri_sendiri(saya, payload.username)
    clean_username = payload.username.strip().lower()
    user = db.query(User).filter(User.username == clean_username).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Akun tidak ditemukan")

    if user.username == "dev" and user.role == "dev":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Akun utama Dev Mode tidak dapat dihapus demi akses sistem"
        )

    if not verify_password(payload.password.strip(), user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Password konfirmasi salah"
        )

    db.delete(user)
    db.commit()
    return {"status": "deleted", "username": clean_username}


# ============================================================================
# ENDPOINT KHUSUS DEV MODE: MANAJEMEN ROLE ADMIN
# (Hanya mengambil & menampilkan role == 'admin', TIDAK menampilkan user biasa)
# ============================================================================
@app.get("/api/dev/admins", response_model=List[UserResponse], dependencies=[Depends(DEV_ROLE)])
def list_admins_only(db: Session = Depends(get_db)):
    """
    Dev Mode hanya melihat daftar Admin (tidak memuat user normal agar ringan saat deploy).
    """
    return (
        db.query(User)
        .filter(User.role == "admin")
        .order_by(User.created_at.desc())
        .all()
    )


@app.post("/api/dev/admins", response_model=UserResponse, dependencies=[Depends(DEV_ROLE)])
def create_admin(payload: AdminCreateRequest, db: Session = Depends(get_db)):
    clean_username = payload.username.strip().lower()
    if len(payload.password.strip()) < 8:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Password admin minimal 8 karakter")
    existing = db.query(User).filter(User.username == clean_username).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Username sudah digunakan"
        )
    new_admin = User(
        name=payload.name.strip(),
        username=clean_username,
        password_hash=hash_password(payload.password.strip()),
        role="admin"
    )
    db.add(new_admin)
    db.commit()
    db.refresh(new_admin)
    return new_admin


@app.delete("/api/dev/admins/{admin_id}", dependencies=[Depends(DEV_ROLE)])
def delete_admin(admin_id: int, db: Session = Depends(get_db)):
    admin = db.query(User).filter(User.id == admin_id, User.role == "admin").first()
    if not admin:
        raise HTTPException(status_code=404, detail="Admin tidak ditemukan")
    db.delete(admin)
    db.commit()
    return {"status": "deleted", "id": admin_id}


# ============================================================================
# ENDPOINT HEALTH CHECK (VERIFIKASI BACKEND & KONEKSI POSTGRESQL)
# ============================================================================
@app.get("/api/health")
def health_check(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        return {
            "status": "ok",
            "database": "connected",
            "timezone": "Asia/Jakarta (WIB, UTC+7)",
            "timestamp": now_wib().isoformat()
        }
    except Exception as exc:
        return {
            "status": "degraded",
            "database": "disconnected",
            "detail": str(exc),
            "timezone": "Asia/Jakarta (WIB, UTC+7)",
            "timestamp": now_wib().isoformat()
        }


@app.get("/api/dev/keamanan", dependencies=[Depends(DEV_ROLE)])
def status_keamanan():
    """Daftar periksa keamanan untuk Dev Mode (tidak menampilkan nilai rahasia)."""
    cek = {
        "jwt_secret_kuat": not JWT_SECRET_LEMAH,
        "ingest_api_key_diisi": bool((os.getenv("INGEST_API_KEY") or "").strip()),
        "read_api_key_diisi": bool((os.getenv("READ_API_KEY") or "").strip()),
        "akun_dengan_sandi_bawaan": list(SANDI_BAWAAN_AKTIF),
        "cors_origins": _CORS,
    }
    saran = []
    if not cek["jwt_secret_kuat"]:
        saran.append("Isi JWT_SECRET_KEY dengan >= 32 karakter acak di Environment Variables Coolify.")
    if not cek["ingest_api_key_diisi"]:
        saran.append("Isi INGEST_API_KEY agar orang lain tidak bisa mengirim data palsu; isi kunci yang sama di logger/ESP32.")
    if cek["akun_dengan_sandi_bawaan"]:
        saran.append(f"Ganti sandi akun {cek['akun_dengan_sandi_bawaan']} (masih sandi bawaan publik).")
    return {"cek": cek, "aman": not saran, "saran": saran}


# Batas waktu (detik) tanpa kiriman data dari RS485 Data Logger sebelum dianggap OFFLINE
SENSOR_OFFLINE_TIMEOUT_SECONDS = _env_int("SENSOR_OFFLINE_TIMEOUT_SECONDS", 60)
# Rentang waktu (menit) untuk menghitung curah hujan real-time dari sensor akumulasi RK400-04
RAIN_WINDOW_MINUTES = _env_int("RAIN_WINDOW_MINUTES", 15)
# API Key opsional untuk melindungi endpoint /api/weather/ingest (kosong = terbuka untuk testing)
INGEST_API_KEY = (os.getenv("INGEST_API_KEY") or "").strip()

# Menyimpan status koneksi terakhir per sensor (5 Sensor Rika RS485)
LAST_SENSOR_HEALTH: Dict[str, bool] = {
    "thp": True,
    "wind": True,
    "dir": True,
    "rain": True,
    "solar": True,
}


def compute_realtime_rain_mm(
    db: Session,
    ref_wib: Optional[datetime] = None,
    pending_rain: Optional[float] = None,
    station: str = STASIUN_UTAMA,
) -> float:
    """
    Menghitung curah hujan REAL-TIME (mm) dalam RAIN_WINDOW_MINUTES terakhir (waktu WIB)
    dari nilai akumulasi sensor RK400-04 dengan menjumlahkan hanya kenaikan positif (delta > 0).
    Contoh: jika sensor diam di 26.0 -> 26.0 -> 26.0, hasilnya 0.0 mm (tidak sedang hujan).
    """
    ref_time = ref_wib or now_wib()
    cutoff = ref_time - timedelta(minutes=RAIN_WINDOW_MINUTES)
    rows = (
        db.query(SensorLog.rain)
        .filter(SensorLog.recorded_at >= cutoff, SensorLog.station == station)
        .order_by(SensorLog.recorded_at.asc(), SensorLog.id.asc())
        .all()
    )
    values = [float(r[0]) for r in rows]
    if pending_rain is not None:
        values.append(float(pending_rain))
    if len(values) < 2:
        return 0.0

    total_delta = 0.0
    for prev_val, curr_val in zip(values, values[1:]):
        diff = curr_val - prev_val
        if diff > 0:
            total_delta += diff
    return round(total_delta, 1)


def get_3hour_history_wib(db: Session, ref_wib: Optional[datetime] = None,
                          station: str = STASIUN_UTAMA) -> List[dict]:
    """
    Mengambil riwayat suhu nyata per slot 3 jam (WIB = Asia/Jakarta, UTC+7) selama 24 jam terakhir
    langsung dari tabel sensor_logs PostgreSQL (recorded_at sudah tersimpan dalam WIB).
    Slot yang belum memiliki data di database dikembalikan dengan temp=None, has_data=False (tanpa dummy).
    """
    current_wib = ref_wib or now_wib()

    latest_slot_hour = (current_wib.hour // 3) * 3
    latest_slot_wib = current_wib.replace(hour=latest_slot_hour, minute=0, second=0, microsecond=0)
    earliest_slot_wib = latest_slot_wib - timedelta(hours=21)

    rows = []
    try:
        rows = (
            db.query(SensorLog.temp, SensorLog.recorded_at)
            .filter(SensorLog.recorded_at >= earliest_slot_wib, SensorLog.station == station)
            .order_by(SensorLog.recorded_at.asc(), SensorLog.id.asc())
            .all()
        )
    except Exception:
        rows = []

    # Kelompokkan rekaman WIB ke dalam 8 bucket 3 jam (idx 0 = 21 jam lalu, idx 7 = slot saat ini)
    buckets: Dict[int, List[float]] = {i: [] for i in range(8)}
    for temp_val, rec_wib in rows:
        if rec_wib is None:
            continue
        diff_hours = (rec_wib - earliest_slot_wib).total_seconds() / 3600.0
        idx = int(diff_hours // 3)
        if 0 <= idx < 8:
            buckets[idx].append(float(temp_val))

    history = []
    for idx in range(8):
        slot_wib = earliest_slot_wib + timedelta(hours=idx * 3)
        slot_hour = slot_wib.hour
        vals = buckets[idx]
        if vals:
            # Untuk slot terbaru (paling kanan) pakai pembacaan terakhir; slot lampau pakai rata-rata slot
            temp_out = round(vals[-1], 1) if idx == 7 else round(sum(vals) / len(vals), 1)
            has_data = True
        else:
            temp_out = None
            has_data = False

        history.append({
            "slot_hour": slot_hour,
            "time": f"{slot_hour:02d}:00",
            "temp": temp_out,
            "has_data": has_data,
            "count": len(vals),
            "is_latest": idx == 7,
        })
    return history


def _check_ingest_api_key(api_key_query: Optional[str], x_api_key: Optional[str]) -> None:
    if not INGEST_API_KEY:
        return
    provided = (api_key_query or x_api_key or "").strip()
    if provided != INGEST_API_KEY:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="API Key ingest tidak valid"
        )


def _save_sensor_reading(
    db: Session,
    temp: float,
    hum: float,
    press: float,
    wind_speed: float,
    wind_dir: float,
    rain: float,
    solar: float,
    ok_thp: bool = True,
    ok_wind: bool = True,
    ok_dir: bool = True,
    ok_rain: bool = True,
    ok_solar: bool = True,
    station: str = STASIUN_UTAMA,
    gust: Optional[float] = None,
) -> dict:
    current_wib = now_wib()
    realtime_rain = (compute_realtime_rain_mm(db, ref_wib=current_wib, pending_rain=rain, station=station)
                     if ok_rain else 0.0)

    fuzzy = compute_weather_fuzzy(
        temp=temp,
        hum=hum,
        press=press,
        wind_speed=wind_speed,
        rain=realtime_rain,
        solar=solar
    )
    row = SensorLog(
        temp=temp,
        hum=hum,
        press=press,
        wind_speed=wind_speed,
        wind_dir=wind_dir,
        rain=rain,
        solar=solar,
        fuzzy_score=fuzzy["score"],
        fuzzy_status=fuzzy["status"],
        recorded_at=current_wib,
        station=station,
        gust=gust,
        sensor_ok=(1 if ok_thp else 0) | (2 if ok_wind else 0) | (4 if ok_dir else 0) | (8 if ok_rain else 0) | (16 if ok_solar else 0),
    )
    db.add(row)
    db.commit()
    db.refresh(row)

    data_api._CACHE.clear()
    if station != STASIUN_UTAMA:
        return {"status": "ok", "id": row.id, "stasiun": station, "fuzzy": fuzzy}
    LAST_SENSOR_HEALTH["thp"] = bool(ok_thp)
    LAST_SENSOR_HEALTH["wind"] = bool(ok_wind)
    LAST_SENSOR_HEALTH["dir"] = bool(ok_dir)
    LAST_SENSOR_HEALTH["rain"] = bool(ok_rain)
    LAST_SENSOR_HEALTH["solar"] = bool(ok_solar)
    online_count = sum(1 for v in LAST_SENSOR_HEALTH.values() if v)

    return {
        "status": "ok",
        "id": row.id,
        "recorded_at": row.recorded_at.isoformat() if row.recorded_at else current_wib.isoformat(),
        "online_count": online_count,
        "realtime_rain_mm": realtime_rain,
        "rain_total_mm": rain,
        "sensor_health": dict(LAST_SENSOR_HEALTH),
        "fuzzy": fuzzy
    }


# ============================================================================
# ENDPOINT KHUSUS DEV MODE: KONTROL DATABASE SENSOR & TESTING INJECT
# ============================================================================
@app.get("/api/dev/database/stats", dependencies=[Depends(DEV_ROLE)])
def get_dev_database_stats(db: Session = Depends(get_db)):
    total_rows = db.query(SensorLog).count()
    latest = (
        db.query(SensorLog)
        .order_by(SensorLog.id.desc())
        .first()
    )
    return {
        "total_sensor_logs": total_rows,
        "latest_id": latest.id if latest else None,
        "latest_recorded_at": latest.recorded_at.isoformat() if (latest and latest.recorded_at) else None,
        "timezone": "Asia/Jakarta (WIB)"
    }


@app.delete("/api/dev/database/sensors", dependencies=[Depends(DEV_ROLE)])
def reset_sensor_database(konfirmasi: str = Query("", description="harus 'HAPUS'"),
                          stasiun: Optional[str] = Query(None), db: Session = Depends(get_db)):
    """
    Menghapus data sensor SATU stasiun (default stasiun utama). Data penelitian berharga, jadi wajib
    konfirmasi=HAPUS dan hanya untuk peran dev. Keluaran v1.7 (v17_logs) TIDAK ikut terhapus.
    """
    if konfirmasi != "HAPUS":
        raise HTTPException(status_code=400, detail="Tambahkan ?konfirmasi=HAPUS untuk benar-benar menghapus data.")
    st = data_api._stasiun(stasiun) or STASIUN_UTAMA
    deleted_count = db.query(SensorLog).filter(SensorLog.station == st).delete()
    db.commit()
    data_api._CACHE.clear()

    for key in LAST_SENSOR_HEALTH:
        LAST_SENSOR_HEALTH[key] = False

    return {
        "status": "cleared",
        "deleted_rows": deleted_count,
        "message": f"Data sensor stasiun {st} ({deleted_count} baris) berhasil dihapus."
    }


@app.post("/api/dev/database/inject", dependencies=[Depends(DEV_ROLE)])
def dev_inject_single_sensor(payload: DevInjectRequest, db: Session = Depends(get_db)):
    """
    Mengirim 1 kali dummy data dari 1 sensor pilihan (thp | wind | dir | rain | solar)
    langsung ke tabel sensor_logs (PostgreSQL) untuk kebutuhan testing Dev Mode.
    """
    sensor_key = payload.sensor.strip().lower()
    valid_sensors = {"thp", "wind", "dir", "rain", "solar"}
    if sensor_key not in valid_sensors:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Sensor tidak valid. Pilih salah satu: thp, wind, dir, rain, solar."
        )

    latest = (
        db.query(SensorLog)
        .order_by(SensorLog.id.desc())
        .first()
    )

    # Gunakan pembacaan terakhir sebagai baseline agar sensor lain tetap konsisten
    base_temp = latest.temp if latest else 27.5
    base_hum = latest.hum if latest else 68.0
    base_press = latest.press if latest else 924.0
    base_wind = latest.wind_speed if latest else 1.2
    base_dir = latest.wind_dir if latest else 90.0
    base_rain = latest.rain if latest else 0.0
    base_solar = latest.solar if latest else 450.0

    # Timpa hanya sensor yang dipilih untuk testing inject
    if sensor_key == "thp":
        base_temp = payload.temp if payload.temp is not None else 28.6
        base_hum = payload.hum if payload.hum is not None else 66.5
        base_press = payload.press if payload.press is not None else 924.2
    elif sensor_key == "wind":
        base_wind = payload.wind_speed if payload.wind_speed is not None else 6.5
    elif sensor_key == "dir":
        base_dir = (payload.wind_dir if payload.wind_dir is not None else 135.0) % 360
    elif sensor_key == "rain":
        inject_delta = payload.rain if payload.rain is not None else 2.4
        # Jika tabel masih kosong, tambahkan baris baseline 0.0 sesaat sebelumnya agar delta langsung terbaca
        if not latest and inject_delta > 0:
            baseline_row = SensorLog(
                temp=base_temp,
                hum=base_hum,
                press=base_press,
                wind_speed=base_wind,
                wind_dir=base_dir,
                rain=0.0,
                solar=base_solar,
                fuzzy_score=94.0,
                fuzzy_status="safe",
                recorded_at=now_wib() - timedelta(seconds=2),
            )
            db.add(baseline_row)
            db.commit()
        base_rain = round(base_rain + max(0.0, inject_delta), 1)
    elif sensor_key == "solar":
        base_solar = payload.solar if payload.solar is not None else 880.0

    result = _save_sensor_reading(
        db=db,
        temp=base_temp,
        hum=base_hum,
        press=base_press,
        wind_speed=base_wind,
        wind_dir=base_dir,
        rain=base_rain,
        solar=base_solar,
        ok_thp=(sensor_key == "thp") or bool(LAST_SENSOR_HEALTH["thp"]),
        ok_wind=(sensor_key == "wind") or bool(LAST_SENSOR_HEALTH["wind"]),
        ok_dir=(sensor_key == "dir") or bool(LAST_SENSOR_HEALTH["dir"]),
        ok_rain=(sensor_key == "rain") or bool(LAST_SENSOR_HEALTH["rain"]),
        ok_solar=(sensor_key == "solar") or bool(LAST_SENSOR_HEALTH["solar"]),
    )
    result["injected_sensor"] = sensor_key
    return result


# ============================================================================
# ENDPOINT DATA LOGGER RS485 LIVE & LOGIKA FUZZY
# ============================================================================
_CEK_ANGIN = {}


def cek_sensor_angin(db: Session, st: str, kini: datetime) -> Optional[str]:
    """Kecepatan angin 0,0 terus-menerus sementara matahari bersinar = sensor/kabel angin hampir pasti rusak.
    Anemometer mangkuk (RK100-02) di lahan terbuka tidak mungkin diam total selama >= 1 jam siang hari
    bersinar matahari (>= 300 W/m2, ada konveksi). Hasil disimpan 5 menit."""
    kunci = st
    if kunci in _CEK_ANGIN and (kini - _CEK_ANGIN[kunci][0]).total_seconds() < 300:
        return _CEK_ANGIN[kunci][1]
    hasil = None
    try:
        sejak = kini - timedelta(hours=24)
        terakhir_bergerak = (db.query(func.max(SensorLog.recorded_at))
                             .filter(SensorLog.station == st, SensorLog.wind_speed > 0.05,
                                     SensorLog.recorded_at > kini - timedelta(days=60)).scalar())
        mulai = max(sejak, terakhir_bergerak) if terakhir_bergerak else sejak
        siang = (db.query(func.count(SensorLog.id))
                 .filter(SensorLog.station == st, SensorLog.recorded_at > mulai, SensorLog.solar >= 300).scalar()) or 0
        total = (db.query(func.count(SensorLog.id))
                 .filter(SensorLog.station == st, SensorLog.recorded_at > mulai).scalar()) or 0
        # >= 1 jam siang terang tanpa gerak sama sekali (pada ~30 detik/sampel = ~120 sampel; dibuat longgar: 60)
        if total >= 60 and siang >= 60:
            if terakhir_bergerak:
                hasil = (f"Kecepatan angin 0 terus sejak {terakhir_bergerak:%d/%m %H:%M} WIB walau siang hari "
                         f"terik. Sensor atau kabel angin kemungkinan rusak; periksa di lokasi.")
            else:
                hasil = ("Kecepatan angin selalu 0 dalam 24 jam terakhir walau siang hari terik. "
                         "Sensor atau kabel angin kemungkinan rusak; periksa di lokasi.")
    except Exception:
        hasil = None
    _CEK_ANGIN[kunci] = (kini, hasil)
    return hasil


@app.get("/api/weather/live")
def get_live_weather(stasiun: Optional[str] = Query(None), db: Session = Depends(get_db)):
    """
    Mengembalikan data pembacaan LIVE terbaru dari PostgreSQL (tabel sensor_logs)
    dengan curah hujan real-time (delta 15 menit terakhir, bukan akumulasi lama)
    serta status koneksi per sensor (semua timestamp dalam WIB / Asia/Jakarta).
    """
    st = data_api._stasiun(stasiun) or STASIUN_UTAMA
    # ESP32 v1.7 mengirim tiap 10 menit -> batas offline lebih longgar (20 menit) untuk stasiun yang
    # dalam 24 jam terakhir menerima paket v1.7, atau stasiun selain logger utama.
    try:
        pakai_v17 = db.query(data_api.V17Log.id).filter(
            data_api.V17Log.station == st, data_api.V17Log.versi != v17_server.VERSI,
            data_api.V17Log.recorded_at >= now_wib() - timedelta(hours=24)).first() is not None
    except Exception:
        pakai_v17 = False
    logger_lama = st == STASIUN_UTAMA and not pakai_v17
    batas_offline = SENSOR_OFFLINE_TIMEOUT_SECONDS if logger_lama else max(SENSOR_OFFLINE_TIMEOUT_SECONDS, 1200)
    latest = None
    try:
        latest = (
            db.query(SensorLog)
            .filter(SensorLog.station == st)
            .order_by(SensorLog.recorded_at.desc(), SensorLog.id.desc())
            .first()
        )
    except Exception:
        latest = None

    current_wib = now_wib()
    last_seen_seconds = None
    logger_active = False
    has_data = False

    if latest:
        has_data = True
        if latest.recorded_at:
            last_seen_seconds = max(0, int((current_wib - latest.recorded_at).total_seconds()))
            logger_active = last_seen_seconds <= batas_offline
        realtime_rain = compute_realtime_rain_mm(db, ref_wib=current_wib, station=st) if logger_active else 0.0
        sensors = {
            "temp": latest.temp,
            "hum": latest.hum,
            "press": latest.press,
            "wind_speed": latest.wind_speed,
            "wind_dir": latest.wind_dir,
            "rain": realtime_rain,
            "rain_total": latest.rain,
            "solar": latest.solar
        }
        source = "POSTGRESQL_LIVE_LOGGER" if logger_active else "POSTGRESQL_STALE_DATA"
        ts = latest.recorded_at.isoformat() if latest.recorded_at else current_wib.isoformat()
    else:
        sensors = {
            "temp": 0.0,
            "hum": 0.0,
            "press": 924.0,
            "wind_speed": 0.0,
            "wind_dir": 0.0,
            "rain": 0.0,
            "rain_total": 0.0,
            "solar": 0.0
        }
        source = "RS485_OFFLINE_NO_DATA"
        ts = current_wib.isoformat()

    if logger_active:
        sensor_health = (dict(LAST_SENSOR_HEALTH) if logger_lama
                         else {k: True for k in LAST_SENSOR_HEALTH})
    else:
        sensor_health = {
            "thp": False,
            "wind": False,
            "dir": False,
            "rain": False,
            "solar": False,
        }
    catatan_sensor = {}
    if logger_active:
        cek = cek_sensor_angin(db, st, current_wib)
        if cek:
            sensor_health["wind"] = False
            catatan_sensor["wind"] = cek
    online_count = sum(1 for v in sensor_health.values() if v)
    sensors_online = online_count > 0

    fuzzy = compute_weather_fuzzy(
        temp=sensors["temp"],
        hum=sensors["hum"],
        press=sensors["press"],
        wind_speed=sensors["wind_speed"],
        rain=sensors["rain"],
        solar=sensors["solar"]
    )
    history_3h = get_3hour_history_wib(db, ref_wib=current_wib, station=st)

    return {
        "source": source,
        "has_data": has_data,
        "sensors_online": sensors_online,
        "online_count": online_count,
        "sensor_health": sensor_health,
        "catatan_sensor": catatan_sensor,
        "last_seen_seconds": last_seen_seconds,
        "offline_timeout_seconds": batas_offline,
        "stasiun": st,
        "rain_window_minutes": RAIN_WINDOW_MINUTES,
        "sensors": sensors,
        "history_3h": history_3h,
        "fuzzy": fuzzy,
        "timestamp": ts
    }


@app.get("/api/weather/ingest")
def ingest_rs485_via_get(
    temp: float = Query(...),
    hum: float = Query(...),
    press: float = Query(...),
    wind_speed: float = Query(...),
    wind_dir: float = Query(...),
    rain: float = Query(...),
    solar: float = Query(...),
    ok_thp: int = Query(1),
    ok_wind: int = Query(1),
    ok_dir: int = Query(1),
    ok_rain: int = Query(1),
    ok_solar: int = Query(1),
    gust: Optional[float] = Query(None),
    stasiun: Optional[str] = Query(None),
    api_key: Optional[str] = Query(None),
    x_api_key: Optional[str] = Header(None, alias="X-API-Key"),
    db: Session = Depends(get_db),
):
    """
    Endpoint HTTP GET (ramah untuk modem 4G SIM7600 AT+HTTPACTION=0)
    untuk menerima data 5 Sensor Rika RS485 & menyimpannya ke PostgreSQL.
    """
    _check_ingest_api_key(api_key, x_api_key)
    return _save_sensor_reading(
        db=db,
        temp=temp,
        hum=hum,
        press=press,
        wind_speed=wind_speed,
        wind_dir=wind_dir,
        rain=rain,
        solar=solar,
        ok_thp=bool(ok_thp),
        ok_wind=bool(ok_wind),
        ok_dir=bool(ok_dir),
        ok_rain=bool(ok_rain),
        ok_solar=bool(ok_solar),
        station=data_api._stasiun(stasiun) or STASIUN_UTAMA,
        gust=gust,
    )


@app.post("/api/weather/ingest")
def ingest_rs485_logger(
    payload: SensorPayload,
    stasiun: Optional[str] = Query(None),
    api_key: Optional[str] = Query(None),
    x_api_key: Optional[str] = Header(None, alias="X-API-Key"),
    db: Session = Depends(get_db),
):
    """
    Endpoint HTTP POST JSON untuk menerima kiriman data periodik dari RS485 Data Logger
    & menyimpannya ke PostgreSQL.
    """
    _check_ingest_api_key(api_key, x_api_key)
    return _save_sensor_reading(
        db=db,
        temp=payload.temp,
        hum=payload.hum,
        press=payload.press,
        wind_speed=payload.wind_speed,
        wind_dir=payload.wind_dir,
        rain=payload.rain,
        solar=payload.solar,
        ok_thp=payload.ok_thp,
        ok_wind=payload.ok_wind,
        ok_dir=payload.ok_dir,
        ok_rain=payload.ok_rain,
        ok_solar=payload.ok_solar,
        station=data_api._stasiun(stasiun) or STASIUN_UTAMA,
        gust=payload.gust,
    )
