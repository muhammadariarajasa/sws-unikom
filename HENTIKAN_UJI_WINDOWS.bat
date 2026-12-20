@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Menghentikan server uji (data tetap tersimpan untuk percobaan berikutnya)...
docker compose -p swslokal -f docker-compose.yml -f docker-compose.lokal.yml down
echo.
echo Selesai. Untuk menghapus SEMUA data uji juga, jalankan:
echo   docker compose -p swslokal -f docker-compose.yml -f docker-compose.lokal.yml down -v
pause
