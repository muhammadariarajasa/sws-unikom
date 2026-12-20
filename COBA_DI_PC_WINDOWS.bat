@echo off
chcp 65001 >nul
title Smart Weather Station UNIKOM - Coba di PC
cd /d "%~dp0"
set DC=docker compose -p swslokal -f docker-compose.yml -f docker-compose.lokal.yml

echo ============================================================
echo   Smart Weather Station UNIKOM v2 - Coba di PC sendiri
echo ============================================================
echo.

docker version >nul 2>&1
if errorlevel 1 (
  echo [!] Docker Desktop belum berjalan atau belum terpasang.
  echo     1. Pasang Docker Desktop dari https://www.docker.com/products/docker-desktop/
  echo     2. Buka Docker Desktop dan tunggu sampai tulisan "Engine running".
  echo     3. Klik dua kali berkas ini lagi.
  pause
  exit /b 1
)

echo [1/4] Menyiapkan dan menjalankan server. Pertama kali bisa 5-15 menit
echo       karena mengunduh bahan. Berikutnya hanya beberapa detik.
%DC% up -d --build
if errorlevel 1 (
  echo.
  echo [!] Gagal menjalankan. Foto/salin pesan di atas dan kirimkan ke Claude.
  pause
  exit /b 1
)

echo.
echo [2/4] Menunggu server siap...
set /a coba=0
:tunggu
set /a coba+=1
if %coba% gtr 60 (
  echo [!] Server belum siap setelah 5 menit. Kirim hasil perintah berikut ke Claude:
  echo     %DC% logs backend
  pause
  exit /b 1
)
timeout /t 5 /nobreak >nul
curl -fs http://localhost:8080/api/health >nul 2>&1
if errorlevel 1 goto tunggu

echo.
echo [3/4] Mengisi data contoh 7 hari (hanya pertama kali)...
%DC% exec -T backend python isi_data_contoh.py

echo.
echo [4/4] Membuka dasbor di browser: http://localhost:8080
start "" http://localhost:8080
echo.
echo ------------------------------------------------------------
echo  Login uji   : dev / cobalokal123
echo  Isi database: http://localhost:8081  (System: PostgreSQL, Server: db,
echo                Username: postgres, Password: postgres, Database: aws_dipatiukur)
echo  Menghentikan: tutup jendela ini, lalu klik HENTIKAN_UJI_WINDOWS.bat
echo ------------------------------------------------------------
echo.
echo Mengirim data "langsung" tiap 10 detik agar beranda berstatus ONLINE...
%DC% exec -T backend python isi_data_contoh.py --terus
pause
