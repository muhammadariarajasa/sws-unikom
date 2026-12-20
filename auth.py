"""
Autentikasi & otorisasi (JWT Bearer) - Smart Weather Station UNIKOM.

Sebelumnya peran (user/admin/dev) hanya disimpan di browser, sehingga endpoint /api/dev/* dan
/api/users/* bisa dipanggil siapa saja. Modul ini membuat server yang memeriksa:
  - login/register/google mengembalikan `access_token` (JWT, berlaku ACCESS_TOKEN_EXPIRE_MINUTES)
  - endpoint terlindungi memakai header  Authorization: Bearer <token>
  - peran diambil dari DATABASE pada setiap permintaan (bukan dari token), jadi pencabutan peran langsung berlaku
"""
import os
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional

from fastapi import Depends, Header, HTTPException, Request, status
from jose import JWTError, jwt
from sqlalchemy.orm import Session

from database import get_db
from models import User

_SECRET_ENV = (os.getenv("JWT_SECRET_KEY") or "").strip()
_SECRET_LEMAH = {"", "aws-dipatiukur-rika-rs485-super-secret-key", "GANTI_SECRET_KEY_ACAK_PANJANG"}
if _SECRET_ENV in _SECRET_LEMAH or len(_SECRET_ENV) < 32:
    # Kunci bawaan/terlalu pendek = siapa pun bisa memalsukan token. Pakai kunci acak per proses
    # (semua sesi logout saat server restart) dan beri peringatan agar admin mengisi JWT_SECRET_KEY.
    JWT_SECRET = secrets.token_urlsafe(48)
    JWT_SECRET_LEMAH = True
    print("[KEAMANAN] JWT_SECRET_KEY kosong/bawaan/kurang dari 32 karakter -> memakai kunci acak sementara. "
          "Isi JWT_SECRET_KEY (>=32 karakter acak) di Environment Variables agar sesi bertahan saat restart.")
else:
    JWT_SECRET = _SECRET_ENV
    JWT_SECRET_LEMAH = False

JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
try:
    TOKEN_MENIT = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "1440"))
except ValueError:
    TOKEN_MENIT = 1440


def buat_token(user: User) -> str:
    kini = datetime.now(timezone.utc)
    data = {"sub": str(user.id), "usr": user.username, "iat": int(kini.timestamp()),
            "exp": int((kini + timedelta(minutes=TOKEN_MENIT)).timestamp())}
    return jwt.encode(data, JWT_SECRET, algorithm=JWT_ALGORITHM)


def _ambil_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    bagian = authorization.split(" ", 1)
    if len(bagian) == 2 and bagian[0].lower() == "bearer" and bagian[1].strip():
        return bagian[1].strip()
    return None


def pengguna_opsional(authorization: Optional[str] = Header(None),
                      db: Session = Depends(get_db)) -> Optional[User]:
    token = _ambil_token(authorization)
    if not token:
        return None
    try:
        data = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        uid = int(data.get("sub", "0"))
    except (JWTError, ValueError):
        return None
    return db.query(User).filter(User.id == uid).first()


def pengguna_wajib(user: Optional[User] = Depends(pengguna_opsional)) -> User:
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED,
                            detail="Silakan login terlebih dahulu (sesi tidak ada atau sudah berakhir).",
                            headers={"WWW-Authenticate": "Bearer"})
    return user


def wajib_peran(*peran: str):
    def _cek(user: User = Depends(pengguna_wajib)) -> User:
        if user.role not in peran:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                                detail="Akun Anda tidak memiliki hak akses untuk fitur ini.")
        return user
    return _cek


def pastikan_diri_sendiri(user: User, username: str) -> None:
    """Pengguna hanya boleh mengubah akunnya sendiri (Dev boleh semua)."""
    if user.role != "dev" and user.username != username.strip().lower():
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="Anda hanya dapat mengubah akun Anda sendiri.")


# ---------------- Pembatas percobaan login (sederhana, per IP, dalam memori) ----------------
_GAGAL: Dict[str, List[float]] = {}
BATAS_GAGAL = 8            # percobaan gagal
JENDELA_DETIK = 15 * 60    # dalam 15 menit


def _ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for", "")
    return (fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "?")) or "?"


def cek_batas_login(request: Request) -> None:
    kini = time.time()
    daftar = [t for t in _GAGAL.get(_ip(request), []) if kini - t < JENDELA_DETIK]
    _GAGAL[_ip(request)] = daftar
    if len(daftar) >= BATAS_GAGAL:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail="Terlalu banyak percobaan login gagal. Coba lagi dalam 15 menit.")


def catat_gagal_login(request: Request) -> None:
    _GAGAL.setdefault(_ip(request), []).append(time.time())


def reset_gagal_login(request: Request) -> None:
    _GAGAL.pop(_ip(request), None)
