# Panduan Mencoba Smart Weather Station v2 di PC Sendiri

Panduan ini untuk mencoba situs di komputer sendiri sebelum dipasang di swsunikom.com. Situs berjalan di PC, terisi data contoh 7 hari, dan **tidak mengubah apa pun** di server sungguhan.

## Yang dibutuhkan (sekali saja)

1. Windows 10/11 64-bit (atau macOS / Linux), RAM minimal 8 GB, ruang kosong sekitar 6 GB, dan internet.
2. **Docker Desktop**, unduh gratis di https://www.docker.com/products/docker-desktop/.
   - Pasang dengan pilihan bawaan. Bila diminta memasang atau memperbarui **WSL**, setujui, lalu restart PC.
   - Buka Docker Desktop, lewati atau tutup ajakan login, dan tunggu sampai di pojok kiri bawah tertulis **Engine running** (hijau).
   - Bila muncul pesan bahwa *virtualization* belum aktif, fitur virtualisasi perlu dinyalakan di BIOS. Minta bantuan teknisi kampus atau tanyakan ke Claude.

## Menjalankan

1. Ekstrak `swsunikom_v2.zip`, misalnya ke `C:\SWS`.
2. Pastikan Docker Desktop sudah **Engine running**.
3. Klik dua kali **`COBA_DI_PC_WINDOWS.bat`**. Di macOS/Linux, jalankan `./coba_di_pc.sh`.
   - Percobaan pertama makan waktu 5–15 menit, karena Docker mengunduh dan merakit bahan. Berikutnya hanya beberapa detik.
   - Bila Windows bertanya soal izin jaringan (firewall), pilih **Allow**.
4. Browser terbuka otomatis di **http://localhost:8080**. Biarkan jendela hitam tetap terbuka, karena jendela itu mengirim data "langsung" setiap 10 detik.

## Yang bisa dicoba

| Coba ini | Yang seharusnya terlihat |
|---|---|
| Beranda | Prakiraan 3 jam stasiun **Wangunsari** (data contoh): judul besar peluang hujan, kotak **Peringatan dini** dan **Irigasi tetes** |
| Gulir ke bawah (atau tombol **Riwayat**) | Bagian **Riwayat Cuaca**: pilih Suhu, Hujan, Angin, Arah Angin, Peluang Hujan, dll.; ganti 24 jam / 7 hari / 30 hari; sentuh grafik untuk melihat nilai |
| **Unduh data (CSV)** | Berkas data yang bisa dibuka di Excel |
| Login **dev / cobalokal123** | Menu Kelola Admin, Green House, Database |
| Login dengan **dev / dev123** | **Ditolak**, karena sandi lama memang sudah tidak berlaku |
| http://localhost:8080/api/data/ringkasan?stasiun=wangunsari | Ringkasan data dalam format JSON (yang nanti bisa dibaca Claude) |
| http://localhost:8080/docs | Daftar semua API |
| http://localhost:8081 | Isi database (Adminer). Isi: System **PostgreSQL**, Server **db**, Username **postgres**, Password **postgres**, Database **aws_dipatiukur** |

## Menghentikan

Tutup jendela hitam, lalu klik dua kali **`HENTIKAN_UJI_WINDOWS.bat`**. Data uji tetap tersimpan untuk percobaan berikutnya. Untuk menghapus semua data uji, jalankan perintah yang tertulis di jendela tersebut.

## Bila ada masalah

| Gejala | Penyebab & solusi |
|---|---|
| "Docker Desktop belum berjalan" | Buka Docker Desktop, tunggu **Engine running**, lalu ulangi |
| Pesan `port is already allocated` / port 8080 dipakai | Ada program lain memakai port 8080. Ubah `"8080:80"` menjadi `"8090:80"` di `docker-compose.lokal.yml`, lalu buka http://localhost:8090. Ganti juga `8080` di dalam berkas `.bat` |
| Tampilan berantakan tanpa warna | Internet terputus. Tampilan memuat gaya (Tailwind) dari internet |
| Lainnya | Salin atau foto seluruh isi jendela hitam, lalu kirimkan ke Claude |

Catatan: login Google dan pengiriman OTP lewat email tidak aktif dalam uji lokal, karena belum diberi kunci Google/Gmail. Selebihnya berjalan seperti di server.
