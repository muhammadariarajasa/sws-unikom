# Smart Weather Station UNIKOM — Pembaruan v2

Pembaruan ini menutup celah keamanan, menghubungkan sistem kecerdasan **v1.7** (ESP32) ke server, menambah **riwayat semua sensor**, dan menyediakan **API data** yang bisa dibaca otomatis. Database lama tidak perlu dihapus: kolom dan tabel baru dibuat otomatis saat server pertama kali dijalankan.

## 1. Ringkasan perubahan

| Bagian | Sebelum | Sesudah |
|---|---|---|
| Endpoint `/api/dev/*` dan `/api/users/*` | Bisa dipanggil siapa saja tanpa login (buat admin, hapus seluruh data sensor, ubah profil orang lain) | Wajib token JWT; `/api/dev/*` hanya peran `dev`; pengguna hanya bisa mengubah akunnya sendiri |
| Peran pengguna | Disimpan di browser (localStorage), bisa diubah sendiri | Diperiksa server dari database pada setiap permintaan |
| Kata sandi bawaan | `dev123` / `admin123` dibuat otomatis dan tertulis di kode dasbor (terbaca publik) | Dihapus dari kode; akun `dev` baru memakai `DEFAULT_DEV_PASSWORD` atau sandi acak di log; akun lama bersandi bawaan diberi peringatan |
| Login "offline" di browser | Sandi dicocokkan di browser bila server mati | Dihapus; login hanya lewat server (bcrypt) |
| Percobaan login | Tidak dibatasi | Maks. 8 gagal per IP per 15 menit |
| Hapus data sensor (Dev) | Satu klik menghapus seluruh tabel | Wajib `konfirmasi=HAPUS`, hanya satu stasiun, data v1.7 tidak ikut terhapus |
| Stasiun | Satu stasiun | Banyak stasiun (kolom `station`); data lama otomatis = `STASIUN_UTAMA` |
| Sistem kecerdasan | Fuzzy sederhana (hujan + angin) | + keluaran v1.7 dari ESP32: peluang hujan 3 jam, peluang badai, status AMAN/WASPADA/BAHAYA, faktor & saran irigasi |
| Riwayat | Hanya suhu per 3 jam | Semua besaran (suhu, RH, tekanan, angin rata-rata & maks., arah, hujan, radiasi) + peluang hujan/badai v1.7; rentang 24 jam / 7 hari / 30 hari |
| Ekspor & akses otomatis | Tidak ada | `/api/data/riwayat`, `/api/data/ekspor` (CSV/JSON), `/api/data/ringkasan`, `/api/stasiun`, `/api/v17/terbaru` |

Berkas baru: `aws-backend/auth.py`, `aws-backend/data_api.py`, `aws-dashboard/src/RiwayatModal.jsx`, `aws-backend/tests/uji_backend.py`, `integrasi_esp32/aws_fuzzy_v1.ino`.

## 2. Langkah deploy di Coolify (urut)

1. Isi **Environment Variables** berikut, lalu **Deploy**:
   - `JWT_SECRET_KEY` — wajib, minimal 32 karakter acak. Contoh membuatnya: `python -c "import secrets;print(secrets.token_urlsafe(48))"`.
   - `INGEST_API_KEY` — sangat disarankan. Kunci yang sama **harus** dipasang di data logger dan ESP32 (lihat langkah 4), kalau tidak kiriman data akan ditolak (401).
   - `STASIUN_UTAMA` — stasiun yang tampil di beranda = lokasi alat sekarang: `wangunsari` (bawaan).
   - `TANGGAL_PINDAH_LAPANGAN` — tanggal alat dipindah dari lab UNIKOM ke Wangunsari, mis. `2026-11-15`. Data sebelum tanggal itu otomatis diberi label `lab-dipatiukur` (data uji lab), sehingga tidak tercampur dengan data lapangan. Kosongkan bila tidak perlu.
   - `V17_STASIUN_DEFAULT` — mis. `wangunsari`.
   - Opsional: `READ_API_KEY` (kosong = data cuaca publik), `CORS_ORIGINS`, `DEFAULT_DEV_PASSWORD`.
2. Setelah server hidup, login sebagai `dev`, lalu **segera ganti sandi akun `dev` dan `admin`** lewat menu Akun. Kalau akun `dev` belum pernah ada, sandi awalnya tercetak sekali di log container backend.
3. Periksa daftar keamanan lewat `https://swsunikom.com/docs`:
   - jalankan `POST /api/auth/login` sebagai dev, lalu salin `access_token`;
   - buka `GET /api/dev/keamanan` → Try it out, lalu isi kolom `authorization` dengan `Bearer <token>`.

   Pastikan hasilnya `"aman": true`. Bagian `saran` menyebut apa yang masih kurang.
4. Pasang kunci ingest di pengirim data:
   - **Data logger RS485 + SIM7600 (lama):** tambahkan `&api_key=<INGEST_API_KEY>` di akhir URL `/api/weather/ingest?...`. Opsional `&gust=<m/s>`. Tanpa `&stasiun=`, data tercatat ke `STASIUN_UTAMA` (wangunsari).
   - **ESP32 v1.7:** lihat bagian 5.
5. Semua pengguna akan diminta login ulang satu kali, karena sesi lama tidak punya token.

> Bila ingin bertahap: biarkan `INGEST_API_KEY` kosong sampai logger diperbarui. Server tetap menerima data, tetapi `/api/dev/keamanan` akan terus memberi peringatan.

## 3. API data (untuk analisis, pelatihan ulang v2, dan pembacaan otomatis)

Semua waktu dalam **WIB**. Bila `READ_API_KEY` diisi, tambahkan `&api_key=...` atau header `X-API-Key`.

| Endpoint | Isi | Contoh |
|---|---|---|
| `GET /api/stasiun` | Daftar stasiun dan waktu data terakhir | `/api/stasiun` |
| `GET /api/data/ringkasan` | Kondisi terkini + statistik 24 jam + per jam + keluaran v1.7 terakhir | `/api/data/ringkasan?stasiun=wangunsari` |
| `GET /api/data/riwayat` | Riwayat teragregasi (otomatis 10 menit / 1 jam / 3 jam per titik), maks. 31 hari | `/api/data/riwayat?stasiun=wangunsari&jam=168` atau `&dari=2026-12-01&sampai=2026-12-07&interval=60` |
| `GET /api/data/ekspor` | Unduh CSV/JSON; teragregasi (maks. 400 hari) atau `mentah=true` (maks. 31 hari) | `/api/data/ekspor?stasiun=wangunsari&dari=2026-12-01&sampai=2026-12-31&interval=10` |
| `GET /api/v17/terbaru` | Keluaran v1.7 terakhir (peluang, status, irigasi) | `/api/v17/terbaru?stasiun=wangunsari` |
| `POST /api/v17/ingest` | Penerima paket ESP32 v1.7 (kunci ingest) | dipanggil oleh firmware |

Aturan agregasi:
- **Hujan** = jumlah kenaikan penghitung kumulatif RK400 dalam interval. Penurunan (reset logger) diabaikan.
- **Arah angin** = rata-rata vektor, sehingga 350° dan 10° menghasilkan sekitar 0°, bukan 180°. Arah diabaikan saat angin < 0,2 m/s.
- **Angin maks.** = nilai tertinggi dari kecepatan atau hembusan dalam interval.
- **Status** = status terburuk dalam interval.

## 4. Tampilan dasbor

- **Area utama beranda kini menampilkan 3 keluaran sistem kecerdasan v1.7:**
  1. prakiraan hujan 3 jam ke depan (judul besar dan peluang dalam %);
  2. status peringatan dini AMAN/WASPADA/BAHAYA, lengkap dengan saran tindakan dan peluang badai;
  3. saran irigasi tetes greenhouse NORMAL/KURANGI, dengan faktor volume.

  Skor **"Tingkat Keamanan Cuaca"** lama dihapus, karena nilainya ditulis tetap di kode (92/52/18) tanpa dasar perhitungan. Bila stasiun belum mengirim data v1.7, beranda hanya menampilkan kondisi terukur, disertai tombol menuju stasiun lain yang sudah punya prakiraan.
- **Pemilih stasiun** ada di bawah angka suhu (muncul bila ada lebih dari satu stasiun).
- **Riwayat Cuaca di halaman utama** (gulir ke bawah, atau klik tombol Riwayat di kanan atas):
  - kurva putih halus bergaya gelombang suhu, dengan penanda TERTINGGI, TERENDAH, dan TERAKHIR;
  - tab Suhu, Kelembapan, Hujan, Angin, Arah Angin (panah), Tekanan, Radiasi, dan Peluang Hujan (garis batas irigasi 25%);
  - rentang 24 jam / 7 hari / 30 hari, ringkasan min/rata/maks, dan tombol **Unduh data (CSV)**.

  Jendela pop-up Riwayat lama dihapus.
- **Label tekanan** kini dibandingkan dengan rata-rata 24 jam stasiun itu sendiri (Turun/Stabil/Naik). Sebelumnya ambangnya tetap untuk ketinggian Dipatiukur, sehingga stasiun dataran tinggi seperti Lembang selalu berlabel "Rendah".
- **ESP32 yang mengirim tanpa `&stasiun=`** tercatat ke `STASIUN_UTAMA` (bawaan `wangunsari`, lokasi alat sekarang). Batas OFFLINE otomatis 20 menit bila stasiun menerima paket v1.7 (dikirim tiap 10 menit).

### Perubahan v2.4 (sistem kecerdasan v1.7 dijalankan di server)

- Berkas baru `aws-backend/v17_server.py`: terjemahan Python dari `aws_core.h` (fitur 10 menit/1 jam, QC, FIS-1a, GBDT, FIS-1b, Platt, model badai, FIS-0, FIS-2). Diuji setara dengan firmware C++: 1.714 blok data uji, status peringatan identik 100%, fitur berbeda < 0,001. Peluang ML berbeda > 0,01 hanya pada 2,6% blok, karena ESP32 menghitung dengan presisi float32.
- Tiap menit server membaca data sensor baru stasiun utama, dan tiap blok 10 menit menulis satu baris `v17_logs` (versi `1.7-server`). Saat server dinyalakan, data 31 hari terakhir diputar ulang. Keluaran sejak `TANGGAL_PINDAH_LAPANGAN` (atau 7 hari terakhir) diisi mundur, sehingga tab Peluang Hujan langsung berisi riwayat.
- Bila ESP32 mengirim paket v1.7 sendiri (`/api/v17/ingest`), paket itu didahulukan: server tidak menulis blok yang sama.
- Logger lama tanpa data hembusan angin: hembusan diganti kecepatan angin sesaat (taksiran bawah). Penghitung hujan kumulatif diubah menjadi pertambahan; penurunan karena reset diabaikan.
- Model dibaca dari `aws-backend/model_v17/` (params_tuned.json, model_ml.json, model_badai.json). Bila berkas belum lengkap, mesin menunggu dan mencoba lagi tiap 10 menit; situs tetap berjalan.
- Status mesin: `GET /api/v17/server`. Matikan dengan `V17_SERVER=0`. Lokasi: `V17_LAT`, `V17_LON`, `V17_ELEVASI_M` (bawaan Wangunsari, 1250 m).
- Batas OFFLINE logger tetap 60 detik; hanya paket ESP32 v1.7 yang melonggarkannya menjadi 20 menit.
- **Sensor angin rusak dikenali otomatis.** Bila kecepatan angin 0,0 terus selama ≥ 1 jam siang terik (≥ 300 W/m²), server menandai sensor angin bermasalah. Kartu Angin menampilkan "Tidak ada data / Periksa kabel", panel utama tidak menulis "0 km/jam", dan tab Angin di Riwayat diberi peringatan. Mesin v1.7 tidak memakai angka 0 itu: ET0 memakai 2 m/s (anjuran FAO-56 untuk data angin kosong), dan FIS-0 berjalan tanpa hembusan. Tanda hilang sendiri begitu angin terbaca lagi. Angin 0 di malam hari (tenang) tidak dianggap rusak.
- Kolom baru `sensor_logs.sensor_ok` menyimpan status tiap sensor per baris (bit 1 suhu/RH/tekanan, 2 angin, 4 arah, 8 hujan, 16 radiasi). Ini untuk menyaring data rusak saat pelatihan ulang model.
- Riwayat dan ekspor **arah angin** tetap terisi walau kecepatan terbaca 0 (angin tenang atau sensor kecepatan rusak). Arah dirata-rata dari bacaan baling-baling saja. Sebelumnya arah dibuang bila kecepatan < 0,2 m/s, sehingga grafiknya kosong.
- **Tanggal Hijriah** di bawah tanggal Masehi, dari tabel resmi Kalender Hijriah Indonesia Kemenag (`aws-backend/kalender_hijriah.json`, 11 Nov 2026 – 31 Des 2027). Di luar rentang tabel, atau bila server tidak bisa dihubungi, tanggal Hijriah tidak ditampilkan. Bila Sidang Isbat menetapkan awal Ramadan, Syawal, atau Zulhijah berbeda, ubah baris bulan itu di berkas tersebut lalu Redeploy. Endpoint: `GET /api/hijriah`.

### Perubahan v2.3 (lokasi alat: Wangunsari)

- Stasiun utama bawaan kini **`wangunsari`** (sebelumnya `dipatiukur`). Data ESP32 yang dikirim tanpa `&stasiun=` tercatat sebagai Wangunsari.
- Pengaturan baru **`TANGGAL_PINDAH_LAPANGAN`** (mis. `2026-11-15`): data sebelum tanggal itu diberi label `lab-dipatiukur`, data sesudahnya Wangunsari.
- Batas OFFLINE stasiun utama otomatis 20 menit bila menerima paket v1.7 (dikirim tiap 10 menit). Sebelumnya 60 detik, sehingga beranda akan selalu tampak OFFLINE.
- Judul tab browser dan koordinat halaman diubah ke Wangunsari, Lembang (-6.8500, 107.6087).
- Data contoh untuk uji di PC hanya Wangunsari; sisa data contoh 'dipatiukur' dihapus otomatis dari database uji.
- Skrip Google Drive hanya mengarsipkan `wangunsari`.

### Perubahan v2.2 (tampilan beranda)

- **Gelombang suhu 3-jam lama di bawah hero dihapus.** Isinya (suhu 24 jam terakhir) sama dengan tab Suhu di Riwayat Cuaca, sehingga dua grafik suhu membingungkan; label jam-tetap seperti "Terik Siang" juga tidak berasal dari data. Animasi latar (langit malam, hujan, awan) tetap.
- Label **PRAKIRAAN 3 JAM** disorot kuning dan diberi keterangan **"berlaku s.d. pukul HH.MM WIB"** (waktu data + 3 jam).
- Bila data alat **lebih dari 30 menit** tidak diperbarui: judul "Prakiraan Tidak Tersedia", peringatan dini **TIDAK TERSEDIA** (bukan AMAN), irigasi "gunakan jadwal biasa".
- Peluang di bawah 0,5% ditulis **"<1%"**, bukan "0%".
- Tombol **(?)** di "Peluang hujan" menjelaskan arti persen peluang.
- Kartu irigasi memakai bahasa tindakan: SESUAI JADWAL / KURANGI VOLUME / TAMBAH VOLUME / TUNDA-KURANGI, ditambah **"76% dari volume siram biasa"** dan keterangan input yang dipakai. Sebelumnya tertulis "NORMAL" sekaligus "×0,76", yang tampak bertentangan.
- Satu stasiun saja: lokasi bawaan kini **Wangunsari** (alat sudah dipindah dari lab UNIKOM Dipatiukur). Data contoh untuk uji di PC juga hanya Wangunsari.
- Label "Kelembapan udara" dan "Tekanan Udara (di lokasi)" untuk menghindari salah baca sebagai kelembapan tanah atau tekanan muka laut.

## 4b. Arsip otomatis ke Google Drive

`integrasi_google_drive/ArsipSWS.gs` adalah Google Apps Script yang berjalan di akun Google pemilik, tanpa server tambahan. Setiap hari pukul 01.00–02.00 WIB, skrip ini:
- menyimpan data kemarin per stasiun sebagai CSV tiap 10 menit ke Drive, di `SWS UNIKOM - Arsip Data/<stasiun>/<tahun-bulan>/`;
- menambah satu baris rekap harian di Google Sheets `SWS UNIKOM - Rekap Harian`.

Fungsi `arsipMundur` mengisi tanggal-tanggal sebelumnya. Skrip hanya membaca endpoint publik `/api/data/ekspor`, sehingga **baru bisa dipakai setelah v2 terpasang di swsunikom.com** (Google tidak bisa menjangkau `localhost`).

## 5. Integrasi ESP32 v1.7

Ganti `aws_fuzzy_v1.ino` di folder firmware v1.7 dengan `integrasi_esp32/aws_fuzzy_v1.ino` (v1.7.1). Model dan perhitungan tidak berubah; hanya pengiriman yang ditambah. Lalu isi tiga baris ini:

```cpp
const char* URL_DASHBOARD = "https://swsunikom.com/api/v17/ingest?stasiun=wangunsari";
const char* API_KEY_SERVER = "<sama dengan INGEST_API_KEY>";
```

- ESP32 mengirim satu paket JSON setiap 10 menit, berisi rata-rata sensor, nilai sesaat, dan semua keluaran v1.7.
- Bila internet putus, paket disimpan di antrean RAM (maks. 36 paket, sekitar 6 jam) lalu dikirim susulan, maks. 6 per siklus. Server mencatat paket susulan pada jam aslinya (field `utc`).
- Kiriman ESP32 juga mengisi `sensor_logs` stasiun itu (`V17_ISI_LOG_SENSOR=1`), sehingga beranda dan grafik sensor stasiun tersebut ikut terisi.
- Status "online" untuk stasiun ESP32 memakai batas 20 menit, karena kirimannya per 10 menit.

## 6. Pengujian yang sudah dilakukan

- **Backend:** 37 uji otomatis (`aws-backend/tests/uji_backend.py`) dengan PostgreSQL 16 sungguhan, semuanya lulus. Uji dimulai dari database versi lama (skema lama, akun `dev123/admin123`, data lama) lalu menjalankan versi baru di atasnya. Yang diuji:
  - migrasi kolom;
  - deteksi sandi bawaan;
  - 401 untuk semua endpoint dev/pengguna tanpa token atau dengan token palsu;
  - 403 untuk pengguna biasa;
  - larangan mengubah akun orang lain;
  - pembatas login;
  - ketepatan agregasi (total hujan 24,0 mm dari data sintetis 24,0 mm; rata-rata vektor arah angin);
  - ekspor CSV/JSON, ringkasan, multi-stasiun, kunci ingest dan kunci baca, serta hapus per stasiun.
- **Frontend:**
  - `oxlint` tanpa peringatan dan `vite build` berhasil;
  - diuji di Chrome: login dev, token tersimpan, sandi lama ditolak, daftar admin termuat dari server;
  - modal Riwayat di desktop 1440 px dan HP 390 px.
- **Firmware:**
  - dikompilasi dengan ArduinoJson asli pada simulasi;
  - antrean diuji dengan 40 kegagalan kirim berturut-turut (paket menumpuk lalu terkirim habis);
  - paket JSON asli firmware dikirim ke server dan terbaca utuh.

## 7. Saran lanjutan (belum dikerjakan)

1. **Tailwind dari CDN** (`cdn.tailwindcss.com`) tidak disarankan untuk produksi: lambat dan bergantung pada pihak ketiga. Sebaiknya Tailwind dipasang sebagai dependensi build (Vite + `@tailwindcss/vite`).
2. **Verifikasi sertifikat HTTPS di ESP32.** Saat ini `setInsecure()` dipakai; bisa diganti `setCACert()` dengan sertifikat akar Let's Encrypt.
3. **Cadangan database terjadwal** (fitur backup PostgreSQL di Coolify), karena data ini menjadi bahan pelatihan v2.
4. **Adminer.** Pastikan tidak diberi domain publik, atau hapus service-nya bila tidak dipakai.
5. **Token di localStorage.** Cukup untuk tahap ini; untuk keamanan lebih tinggi bisa dipindah ke cookie `HttpOnly`.
