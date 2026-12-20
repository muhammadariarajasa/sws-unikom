# UNIKOM Weather Station — Dipatiukur

Sistem pemantauan cuaca otomatis (*Automatic Weather Station*) berbasis **React + Vite** (Frontend) dan **Python FastAPI + PostgreSQL** (Backend) untuk membaca serta menyajikan data dari **5 sensor Rika RS485 (Modbus-RTU 9600 8N1)** secara *real-time* beserta pendukung keputusan berbasis **Logika Fuzzy**.

> **Pembaruan v2 (Desember 2026):** keamanan login/peran di server, integrasi keluaran sistem kecerdasan v1.7 dari ESP32, riwayat semua sensor, serta API ekspor dan ringkasan data. Baca **[PERUBAHAN_V2.md](PERUBAHAN_V2.md)** sebelum deploy (ada Environment Variables baru yang wajib diisi). Untuk mencoba dulu di PC sendiri: **[PANDUAN_COBA_DI_PC.md](PANDUAN_COBA_DI_PC.md)** (klik dua kali `COBA_DI_PC_WINDOWS.bat`).

---

## Struktur Proyek

```text
AWS/
├── aws-dashboard/          # Frontend (React 19 + Vite + Tailwind CSS + Framer Motion)
│   ├── public/logo/        # Tempat file logo UNIKOM.png
│   ├── src/
│   │   ├── App.jsx         # UI Dashboard, Mode Normal/Petani/Dev/Admin, & Animasi Cuaca
│   │   └── index.css       # Styling glassmorphism & animasi CSS
│   └── package.json
├── aws-backend/            # Backend API (FastAPI + SQLAlchemy + PostgreSQL + Fuzzy)
│   ├── main.py             # Entrypoint FastAPI & REST API endpoints
│   ├── database.py         # Konfigurasi koneksi PostgreSQL
│   ├── models.py           # Model tabel users & sensor_logs
│   ├── fuzzy_engine.py     # Mesin Logika Fuzzy
│   ├── requirements.txt    # Daftar library Python
│   └── .env.example        # Template konfigurasi environment
├── .gitignore
└── README.md
```

### Daftar 5 Sensor Rika RS485 yang Didukung
1. **`RK330-01`** — Suhu Udara (`°C`), Kelembapan (`%RH`), dan Tekanan Barometrik (`hPa`)
2. **`RK100-02`** — Kecepatan Angin 3-Cup (`m/s` / `km/jam`)
3. **`RK110-02`** — Arah Angin (`0°–360°`)
4. **`RK400-04`** — Curah Hujan *Tipping Bucket* (`0.2 mm/tip`)
5. **`RK200-04`** — Radiasi Matahari / *Pyranometer* (`0–1500 W/m²`)

---

## Prasyarat di Perangkat Baru

Pastikan perangkat baru sudah terpasang:
- **Git**
- **Node.js** (disarankan v18 atau lebih baru) + `npm`
- **Python** (disarankan Python 3.9 – 3.12) + `pip`
- **PostgreSQL** (lokal atau server)

---

## Cara Instalasi & Menjalankan di Perangkat Baru

### 1. Clone Repository
```bash
git clone <URL_REPOSITORY_GITHUB_ANDA>
cd AWS
```

### 2. Siapkan Database PostgreSQL
Buat database baru bernama `aws_dipatiukur` di PostgreSQL (lewat `psql`, pgAdmin, atau DBeaver):
```sql
CREATE DATABASE aws_dipatiukur;
```

### 3. Setup & Jalankan Backend (`aws-backend`)

Masuk ke folder `aws-backend`:
```bash
cd aws-backend
```

Buat dan aktifkan *virtual environment* Python:
- **macOS / Linux:**
  ```bash
  python3 -m venv venv
  source venv/bin/activate
  ```
- **Windows (PowerShell):**
  ```powershell
  python -m venv venv
  .\venv\Scripts\Activate.ps1
  ```

Install seluruh dependensi dari `requirements.txt`:
```bash
pip install -r requirements.txt
```

Salin file `.env.example` menjadi `.env`, lalu sesuaikan username/password PostgreSQL Anda:
- **macOS / Linux:**
  ```bash
  cp .env.example .env
  ```
- **Windows:**
  ```powershell
  copy .env.example .env
  ```
Edit isi `.env` pada baris `DATABASE_URL`:
```env
DATABASE_URL=postgresql://postgres:PASSWORD_POSTGRES_ANDA@localhost:5432/aws_dipatiukur
```

Jalankan server FastAPI:
```bash
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```
Server API akan aktif di `http://localhost:8000` (dokumentasi API otomatis tersedia di `http://localhost:8000/docs`).

---

### 4. Setup & Jalankan Frontend (`aws-dashboard`)

Buka terminal baru, lalu masuk ke folder `aws-dashboard`:
```bash
cd aws-dashboard
```

Install seluruh dependensi Node.js:
```bash
npm install
```

*(Opsional)* Letakkan file logo universitas di:
```text
aws-dashboard/public/logo/UNIKOM.png
```
*(Disarankan PNG transparan ukuran `256x256 px` atau `512x512 px`).*

Jalankan server pengembangan Vite:
```bash
npm run dev
```
Buka browser dan akses URL yang muncul di terminal (biasanya `http://localhost:5173`).

Untuk *build* versi produksi:
```bash
npm run build
```

---

## Deployment di VPS dengan Coolify (Docker Compose)

Proyek ini sudah dilengkapi `docker-compose.yml`, `aws-backend/Dockerfile`, dan `aws-dashboard/Dockerfile` (Nginx + reverse proxy `/api/`) sehingga dapat di-deploy dalam satu stack di **Coolify**:

1. Di dashboard **Coolify**, klik **+ Add Resource → Public / Private Git Repository**.
2. Masukkan URL repository GitHub ini (`branch: main`), lalu pilih **Build Pack: Docker Compose** (`docker-compose.yml`).
3. Pada menu **Environment Variables** Coolify, disarankan mengatur variabel produksi berikut:
   ```env
   POSTGRES_USER=postgres
   POSTGRES_PASSWORD=GANTI_PASSWORD_KUAT
   POSTGRES_DB=aws_dipatiukur
   JWT_SECRET_KEY=GANTI_SECRET_KEY_ACAK_PANJANG
   SENSOR_OFFLINE_TIMEOUT_SECONDS=60
   ```
4. Pada daftar service Compose, isi **Domains** (contoh `https://aws.domainanda.com`) **hanya pada service `frontend`** (port `80`). Service `backend` dan `db` cukup berjalan di jaringan internal Docker.
5. Klik **Deploy**. Coolify akan otomatis membangun image, membuat volume PostgreSQL persisten, menerbitkan SSL HTTPS, dan mengaktifkan *auto-deploy* setiap kali ada `git push`.

---

## Catatan Hak Akses (RBAC + ABAC)

- **Pengunjung / User Biasa**: Langsung melihat tampilan cuaca *LIVE* (riwayat per 3 jam). Tombol **Login** di pojok kanan atas bersifat opsional; pendaftaran user baru wajib menggunakan email `@gmail.com` dan password minimal 8 karakter.
- **Role Admin**: Didaftarkan melalui **Dev Mode** (*Kelola Admin*), sandi minimal 8 karakter. Memiliki akses tombol **Green House**.
- **Semua pengunjung**: Tombol **Riwayat** (grafik semua sensor, prakiraan v1.7, unduh CSV).
- Hak akses diperiksa **di server** (token JWT), bukan hanya di tampilan.
- **Role Dev Mode**: Memiliki akses penuh ke *Dev Simulator* (Mode Normal/Petani, Siang/Sore/Malam, Cuaca, Diagnostik RS485, dan manajemen Role Admin).
