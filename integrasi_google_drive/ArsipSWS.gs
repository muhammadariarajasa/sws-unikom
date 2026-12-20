/**
 * ============================================================================
 *  ARSIP OTOMATIS SMART WEATHER STATION UNIKOM -> GOOGLE DRIVE + GOOGLE SHEETS
 * ============================================================================
 *  Dijalankan oleh Google sendiri (Google Apps Script) dengan akun Google Bapak/Ibu.
 *  Setiap hari pukul 01.00-02.00 WIB, skrip ini:
 *    1. mengunduh data KEMARIN dari swsunikom.com (tiap 10 menit, semua sensor + prakiraan v1.7),
 *    2. menyimpannya sebagai berkas CSV di Google Drive:
 *         SWS UNIKOM - Arsip Data / <stasiun> / <tahun-bulan> / sws_<stasiun>_<tanggal>.csv
 *    3. menambah satu baris rekap harian (min/rata/maks suhu, total hujan, dll.) di Google Sheets
 *       "SWS UNIKOM - Rekap Harian" (satu lembar per stasiun).
 *
 *  CARA PASANG (ringkas; panduan lengkap ada di dokumen panduan):
 *    a. Buka https://script.google.com -> Proyek baru -> hapus isi, tempel seluruh berkas ini -> Simpan.
 *    b. Pilih fungsi `pasangJadwal` di bilah atas -> Jalankan -> beri izin (Review permissions -> Allow).
 *    c. Selesai. Untuk mengisi data hari-hari sebelumnya, jalankan `arsipMundur` (atur TANGGAL_MULAI_MUNDUR).
 *
 *  Skrip hanya MEMBACA data publik dari server (tidak bisa mengubah apa pun di server).
 * ============================================================================
 */

// ======================== PENGATURAN (boleh diubah) ========================
const ALAMAT_SERVER = 'https://swsunikom.com';        // alamat situs (tanpa garis miring di akhir)
const DAFTAR_STASIUN = ['wangunsari'];                // stasiun yang diarsipkan (tambah 'lab-dipatiukur' bila perlu)
const NAMA_FOLDER = 'SWS UNIKOM - Arsip Data';        // folder utama di Google Drive
const NAMA_SHEET = 'SWS UNIKOM - Rekap Harian';       // nama berkas Google Sheets rekap
const INTERVAL_MENIT = 10;                            // resolusi data CSV (10 = tiap 10 menit)
const READ_API_KEY = '';                              // isi hanya bila server memakai READ_API_KEY
const TANGGAL_MULAI_MUNDUR = '2026-12-07';            // untuk arsipMundur(): mulai dari tanggal ini
// ===========================================================================

const ZONA = 'Asia/Jakarta';

/** Jalankan SEKALI: memasang jadwal harian lalu langsung mengarsipkan data kemarin. */
function pasangJadwal() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'arsipHarian')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('arsipHarian').timeBased().everyDays(1).atHour(1).inTimezone(ZONA).create();
  arsipHarian();
  Logger.log('Jadwal terpasang: setiap hari pukul 01.00-02.00 WIB. Data kemarin sudah diarsipkan.');
}

/** Dipanggil otomatis setiap hari: arsipkan data kemarin untuk semua stasiun. */
function arsipHarian() {
  const kemarin = new Date(Date.now() - 24 * 3600 * 1000);
  const tanggal = Utilities.formatDate(kemarin, ZONA, 'yyyy-MM-dd');
  DAFTAR_STASIUN.forEach((st) => arsipSatuHari_(st, tanggal));
}

/** Jalankan manual bila ingin mengisi arsip hari-hari sebelumnya (mulai TANGGAL_MULAI_MUNDUR s.d. kemarin). */
function arsipMundur() {
  const mulai = new Date(TANGGAL_MULAI_MUNDUR + 'T00:00:00+07:00');
  const akhir = new Date(Date.now() - 24 * 3600 * 1000);
  const batasWaktu = Date.now() + 5 * 60 * 1000; // Apps Script membatasi ~6 menit per jalan
  for (let t = mulai; t <= akhir; t = new Date(t.getTime() + 24 * 3600 * 1000)) {
    if (Date.now() > batasWaktu) {
      Logger.log('Waktu hampir habis. Jalankan arsipMundur sekali lagi untuk melanjutkan (berkas yang sudah ada dilewati).');
      return;
    }
    const tanggal = Utilities.formatDate(t, ZONA, 'yyyy-MM-dd');
    DAFTAR_STASIUN.forEach((st) => arsipSatuHari_(st, tanggal, true));
  }
  Logger.log('Arsip mundur selesai.');
}

// ------------------------------------------------------------------------------------------------
function arsipSatuHari_(stasiun, tanggal, lewatiBilaAda) {
  const folder = folderTujuan_(stasiun, tanggal.slice(0, 7));
  const namaBerkas = 'sws_' + stasiun + '_' + tanggal + '.csv';
  const lama = folder.getFilesByName(namaBerkas);
  if (lewatiBilaAda && lama.hasNext()) return;

  let url = ALAMAT_SERVER + '/api/data/ekspor?stasiun=' + encodeURIComponent(stasiun) +
    '&dari=' + tanggal + '&sampai=' + tanggal + '&interval=' + INTERVAL_MENIT + '&format=csv';
  if (READ_API_KEY) url += '&api_key=' + encodeURIComponent(READ_API_KEY);
  const resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  if (resp.getResponseCode() !== 200) {
    Logger.log('Gagal mengambil ' + stasiun + ' ' + tanggal + ': HTTP ' + resp.getResponseCode() + ' ' +
      resp.getContentText().slice(0, 200));
    return;
  }
  const teks = resp.getContentText();
  const baris = Utilities.parseCsv(teks);
  if (baris.length <= 1) {
    Logger.log('Tidak ada data ' + stasiun + ' pada ' + tanggal + ' (dilewati).');
    return;
  }
  while (lama.hasNext()) lama.next().setTrashed(true); // ganti berkas lama bila dijalankan ulang
  folder.createFile(namaBerkas, teks, MimeType.CSV);
  tulisRekap_(stasiun, tanggal, baris);
  Logger.log('Tersimpan ' + namaBerkas + ' (' + (baris.length - 1) + ' baris).');
}

function tulisRekap_(stasiun, tanggal, baris) {
  const kepala = baris[0];
  const kol = (nama) => kepala.indexOf(nama);
  const angka = (nama) =>
    baris.slice(1).map((r) => parseFloat(r[kol(nama)])).filter((v) => !isNaN(v));
  const rata = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : '');
  const min = (xs) => (xs.length ? Math.min.apply(null, xs) : '');
  const maks = (xs) => (xs.length ? Math.max.apply(null, xs) : '');
  const jumlah = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) : '');
  const bulat = (v, d) => (v === '' ? '' : Math.round(v * Math.pow(10, d)) / Math.pow(10, d));

  const suhu = angka('temp');
  const statusKol = kol('status');
  const status = statusKol < 0 ? [] : baris.slice(1).map((r) => r[statusKol]).filter((s) => s);
  const terburuk = status.indexOf('BAHAYA') >= 0 ? 'BAHAYA' : status.indexOf('WASPADA') >= 0 ? 'WASPADA' :
    status.length ? 'AMAN' : '';
  const ph = angka('p_hujan');

  const isi = [
    tanggal,
    bulat(min(suhu), 1), bulat(rata(suhu), 1), bulat(maks(suhu), 1),
    bulat(rata(angka('hum')), 0),
    bulat(jumlah(angka('rain')), 1),
    bulat(maks(angka('wind_max')), 1),
    bulat(rata(angka('press')), 1),
    bulat(rata(angka('solar')), 0),
    ph.length ? bulat(maks(ph) * 100, 0) : '',
    terburuk,
    baris.length - 1
  ];
  const sheet = lembarStasiun_(stasiun);
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    const t = data[i][0] instanceof Date ? Utilities.formatDate(data[i][0], ZONA, 'yyyy-MM-dd') : String(data[i][0]);
    if (t === tanggal) {
      sheet.getRange(i + 1, 1, 1, isi.length).setValues([isi]);
      return;
    }
  }
  sheet.appendRow(isi);
}

function lembarStasiun_(stasiun) {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('ID_SHEET_REKAP');
  let ss = null;
  if (id) {
    try {
      ss = SpreadsheetApp.openById(id);
    } catch (e) {
      ss = null;
    }
  }
  if (!ss) {
    ss = SpreadsheetApp.create(NAMA_SHEET);
    DriveApp.getFileById(ss.getId()).moveTo(folderUtama_());
    props.setProperty('ID_SHEET_REKAP', ss.getId());
  }
  let sh = ss.getSheetByName(stasiun);
  if (!sh) {
    sh = ss.insertSheet(stasiun);
    sh.appendRow(['Tanggal', 'Suhu min (°C)', 'Suhu rata (°C)', 'Suhu maks (°C)', 'RH rata (%)', 'Hujan total (mm)',
      'Angin maks (m/s)', 'Tekanan rata (hPa)', 'Radiasi rata (W/m²)', 'Peluang hujan maks (%)',
      'Status terburuk', 'Jumlah titik data']);
    sh.setFrozenRows(1);
    sh.getRange('1:1').setFontWeight('bold');
    const bawaan = ss.getSheetByName('Sheet1') || ss.getSheetByName('Lembar1');
    if (bawaan && ss.getSheets().length > 1) ss.deleteSheet(bawaan);
  }
  return sh;
}

function folderUtama_() {
  return ambilAtauBuat_(DriveApp.getRootFolder(), NAMA_FOLDER);
}

function folderTujuan_(stasiun, bulan) {
  return ambilAtauBuat_(ambilAtauBuat_(folderUtama_(), stasiun), bulan);
}

function ambilAtauBuat_(induk, nama) {
  const it = induk.getFoldersByName(nama);
  return it.hasNext() ? it.next() : induk.createFolder(nama);
}
