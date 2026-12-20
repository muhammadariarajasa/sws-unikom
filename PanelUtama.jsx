import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ShieldCheck, ShieldAlert, AlertTriangle, Sprout, Umbrella, Info, WifiOff, HelpCircle } from 'lucide-react';

// ============================================================================
// PANEL UTAMA BERANDA (v2.2): 3 keluaran sistem kecerdasan v1.7
//   1) Prakiraan hujan 3 jam ke depan  (berlaku sampai jam tertentu)
//   2) Peringatan dini cuaca ekstrem    (AMAN / WASPADA / BAHAYA / TIDAK TERSEDIA)
//   3) Saran irigasi tetes greenhouse    (bahasa tindakan + persen volume)
// Prinsip keselamatan: bila data prakiraan basi (> 30 menit) status TIDAK ditampilkan sebagai AMAN.
// ============================================================================

const BATAS_BASI_MENIT = 30;

const persen = (x) => {
  if (x === null || x === undefined) return '–';
  if (x < 0.005) return '<1%';
  if (x > 0.995) return '>99%';
  return `${Math.round(x * 100)}%`;
};

function jamWib(d) {
  return `${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}`;
}

function waktuData(iso) {
  // "2026-12-20T10:10:00.123" (WIB dari server) -> Date lokal dengan jam yang sama
  if (!iso) return null;
  const d = new Date(iso.slice(0, 19));
  return Number.isNaN(d.getTime()) ? null : d;
}

function judulHujan(p) {
  if (p < 0.25) return 'Kecil Kemungkinan Hujan';
  if (p < 0.5) return 'Mungkin Hujan';
  if (p < 0.75) return 'Kemungkinan Besar Hujan';
  return 'Hampir Pasti Hujan';
}

const STATUS = {
  AMAN: {
    teks: 'AMAN',
    saran: 'Tidak terdeteksi tanda cuaca ekstrem 3 jam ke depan',
    kotak: 'bg-emerald-400/20 border-emerald-200/50',
    huruf: 'text-emerald-100',
    Ikon: ShieldCheck
  },
  WASPADA: {
    teks: 'WASPADA',
    saran: 'Siapkan penutup ventilasi & amankan barang ringan',
    kotak: 'bg-amber-400/25 border-amber-200/60',
    huruf: 'text-amber-100',
    Ikon: AlertTriangle
  },
  BAHAYA: {
    teks: 'BAHAYA',
    saran: 'Amankan greenhouse & peralatan, hindari kerja di luar',
    kotak: 'bg-rose-500/30 border-rose-200/70',
    huruf: 'text-rose-100',
    Ikon: ShieldAlert
  }
};

// Bahasa tindakan untuk irigasi: gabungan keputusan peluang hujan (>= 25%) dan faktor volume FIS-2
function saranIrigasi(v) {
  const pct = Math.round((v.faktor_irigasi ?? 1) * 100);
  if (v.kurangi_irigasi) {
    return {
      aksi: 'TUNDA / KURANGI',
      pct,
      alasan: 'Hujan mungkin turun dalam 3 jam. Tunda penyiraman; bila tanaman tetap perlu air, siram sesuai persen di bawah.',
      kotak: 'bg-sky-400/25 border-sky-200/60'
    };
  }
  if (pct < 90) {
    return {
      aksi: 'KURANGI VOLUME',
      pct,
      alasan: 'Udara lembap dan penguapan rendah. Jadwal tetap, volume dikurangi.',
      kotak: 'bg-sky-400/15 border-sky-200/45'
    };
  }
  if (pct > 105) {
    return {
      aksi: 'TAMBAH VOLUME',
      pct,
      alasan: 'Udara kering dan penguapan tinggi. Jadwal tetap, volume ditambah.',
      kotak: 'bg-amber-400/15 border-amber-200/45'
    };
  }
  return { aksi: 'SESUAI JADWAL', pct, alasan: 'Siram seperti biasa.', kotak: 'bg-white/10 border-white/30' };
}

export default function PanelUtama({ v17, arahAngin, anginKmh, catatanAngin, hujanKini, stasiunLain, onPilihStasiun }) {
  const [bantuan, setBantuan] = useState(false);
  const ada = Boolean(v17?.tersedia) && v17.p_hujan !== null && v17.p_hujan !== undefined;
  const basi = ada && !(v17.usia_menit !== null && v17.usia_menit <= BATAS_BASI_MENIT);
  const aktif = ada && !basi;
  const t0 = ada ? waktuData(v17.waktu_wib) : null;
  const berlaku = t0 ? new Date(t0.getTime() + 3 * 3600 * 1000) : null;
  const st = STATUS[v17?.status] || STATUS.AMAN;
  const indeks = aktif && v17.indeks_bahaya !== null && v17.indeks_bahaya !== undefined ? v17.indeks_bahaya : null;
  const posisiAman = indeks === null ? null : Math.max(2, Math.min(98, 100 - indeks)); // kanan = aman
  const irigasi = aktif ? saranIrigasi(v17) : null;

  const LabelPrakiraan = (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full glass-clear text-[11px] sm:text-xs font-bold uppercase tracking-wider text-white">
        <Umbrella className="w-3.5 h-3.5" />
        Prakiraan
        <motion.span
          animate={{ scale: [1, 1.08, 1] }}
          transition={{ duration: 1.8, repeat: Infinity }}
          className="px-2 py-0.5 rounded-md bg-amber-300 text-slate-900 font-black text-xs sm:text-sm shadow"
        >
          3 JAM
        </motion.span>
        ke depan
      </div>
      {berlaku && aktif && (
        <div className="px-2.5 py-1 rounded-full bg-amber-300/20 border border-amber-200/60 text-[11px] sm:text-xs font-bold text-amber-50">
          berlaku s.d. pukul {jamWib(berlaku)} WIB
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <AnimatePresence mode="wait">
        <motion.div
          key={aktif ? `v17-${judulHujan(v17.p_hujan)}` : basi ? 'basi' : 'terukur'}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.25 }}
          className="space-y-2.5"
        >
          {ada ? (
            LabelPrakiraan
          ) : (
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full glass-clear text-[11px] font-bold uppercase tracking-wider text-white/90">
              <Info className="w-3.5 h-3.5" /> Kondisi terukur saat ini
            </div>
          )}

          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight leading-[1.05] text-white text-legible">
            {aktif ? judulHujan(v17.p_hujan) : basi ? 'Prakiraan Tidak Tersedia' : hujanKini > 0.2 ? 'Sedang Hujan' : 'Tidak Hujan'}
          </h1>

          {aktif && (
            <div className="space-y-1.5 max-w-[440px]">
              <div className="flex items-baseline justify-between text-sm font-semibold text-white/90">
                <button
                  onClick={() => setBantuan((b) => !b)}
                  className="inline-flex items-center gap-1 underline decoration-dotted underline-offset-4 hover:text-white"
                  aria-expanded={bantuan}
                >
                  Peluang hujan <HelpCircle className="w-3.5 h-3.5" />
                </button>
                <span className="text-2xl font-black text-white tabular-nums">{persen(v17.p_hujan)}</span>
              </div>
              <div className="relative h-2.5 rounded-full bg-white/20 border border-white/25 overflow-hidden">
                <motion.div
                  animate={{ width: `${Math.round(v17.p_hujan * 100)}%` }}
                  transition={{ type: 'spring', stiffness: 60, damping: 20 }}
                  className="h-full rounded-full bg-gradient-to-r from-sky-200 to-white"
                />
              </div>
              <AnimatePresence>
                {bantuan && (
                  <motion.p
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="text-[12px] leading-snug text-white/90 glass-clear rounded-2xl px-3 py-2 overflow-hidden"
                  >
                    Peluang {persen(v17.p_hujan)} artinya: dari 100 kali kondisi cuaca seperti sekarang, sekitar{' '}
                    {Math.round(v17.p_hujan * 100)} kali turun hujan di lokasi stasiun dalam 3 jam berikutnya. Angka ini{' '}
                    <strong>bukan</strong> lamanya hujan dan <strong>bukan</strong> banyaknya hujan.
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
          )}

          {basi && (
            <div className="flex gap-2.5 items-start rounded-2xl bg-slate-900/30 border border-white/25 px-3.5 py-2.5 text-sm text-white/90 max-w-[440px]">
              <WifiOff className="w-5 h-5 shrink-0 mt-0.5" />
              <span>
                Data terakhir dari alat diterima {t0 ? `pukul ${jamWib(t0)} WIB` : ''} ({Math.round(v17.usia_menit)} menit lalu).
                Prakiraan dan status keamanan tidak ditampilkan sampai alat mengirim data lagi.
              </span>
            </div>
          )}

          <div className="text-xs sm:text-sm font-medium text-white/90 leading-relaxed space-y-0.5">
            <div>
              <span className="text-white/70">Saat ini (terukur) · </span>Angin:{' '}
              {catatanAngin ? (
                <strong className="text-amber-100" title={catatanAngin}>sensor kecepatan bermasalah (data tidak dipakai)</strong>
              ) : (
                <strong className="text-white">{arahAngin}, {anginKmh.toFixed(0)} km/jam</strong>
              )}
            </div>
            <div>
              Hujan: <strong className="text-white">{hujanKini.toFixed(1)} mm</strong> dalam 15 menit terakhir
            </div>
          </div>
        </motion.div>
      </AnimatePresence>

      {ada ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* --- Peringatan dini --- */}
          {aktif ? (
            <div className={`rounded-3xl border p-4 backdrop-blur-md ${st.kotak}`}>
              <div className="text-[11px] font-bold uppercase tracking-wider text-white/85">Peringatan dini</div>
              <div className={`mt-1 flex items-center gap-2 text-2xl font-black tracking-tight ${st.huruf}`}>
                <st.Ikon className="w-6 h-6" /> {st.teks}
              </div>
              <div className="text-[12px] font-medium text-white/90 leading-snug mt-1 min-h-[32px]">{st.saran}</div>
              {posisiAman !== null && (
                <div className="mt-2.5">
                  <div className="relative h-2 rounded-full bg-gradient-to-r from-rose-400/80 via-amber-300/80 to-emerald-300/85 border border-white/25">
                    <motion.div
                      animate={{ left: `calc(${posisiAman}% - 7px)` }}
                      transition={{ type: 'spring', stiffness: 55, damping: 20 }}
                      className="absolute -top-[3px] w-3.5 h-3.5 rounded-full bg-white shadow border-2 border-sky-700"
                    />
                  </div>
                  <div className="flex justify-between text-[10px] font-semibold text-white/75 mt-1">
                    <span>Bahaya</span>
                    <span>Waspada</span>
                    <span>Aman</span>
                  </div>
                </div>
              )}
              <div className="text-[11px] text-white/85 mt-1.5">Peluang badai/hujan lebat 3 jam: {persen(v17.p_badai)}</div>
            </div>
          ) : (
            <div className="rounded-3xl border border-white/30 bg-slate-900/25 p-4 backdrop-blur-md">
              <div className="text-[11px] font-bold uppercase tracking-wider text-white/85">Peringatan dini</div>
              <div className="mt-1 flex items-center gap-2 text-xl font-black tracking-tight text-white/90">
                <WifiOff className="w-6 h-6" /> TIDAK TERSEDIA
              </div>
              <div className="text-[12px] font-medium text-white/85 leading-snug mt-1">
                Data alat belum diperbarui. Pantau langit sendiri dan jangan menganggap kondisi aman.
              </div>
            </div>
          )}

          {/* --- Irigasi --- */}
          {aktif ? (
            <div className={`rounded-3xl border p-4 backdrop-blur-md ${irigasi.kotak}`}>
              <div className="text-[11px] font-bold uppercase tracking-wider text-white/85">Irigasi tetes greenhouse</div>
              <div className="mt-1 flex items-center gap-2 text-xl sm:text-2xl font-black tracking-tight text-white">
                <Sprout className="w-6 h-6 shrink-0" /> {irigasi.aksi}
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-3xl font-black tabular-nums">{irigasi.pct}%</span>
                <span className="text-[12px] text-white/90 leading-tight">dari volume siram biasa</span>
              </div>
              <div className="text-[12px] font-medium text-white/90 leading-snug mt-1">{irigasi.alasan}</div>
              <div className="text-[10px] text-white/70 leading-snug mt-1.5">
                Dihitung dari suhu, kelembapan udara, radiasi & peluang hujan. Kelembapan media tanam belum diukur.
              </div>
            </div>
          ) : (
            <div className="rounded-3xl border border-white/30 bg-slate-900/25 p-4 backdrop-blur-md">
              <div className="text-[11px] font-bold uppercase tracking-wider text-white/85">Irigasi tetes greenhouse</div>
              <div className="mt-1 text-xl font-black tracking-tight text-white/90">TIDAK TERSEDIA</div>
              <div className="text-[12px] font-medium text-white/85 leading-snug mt-1">Gunakan jadwal siram biasa.</div>
            </div>
          )}
        </div>
      ) : (
        <div className="glass-clear rounded-3xl p-4 flex gap-3 items-start text-sm text-white/90">
          <Info className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="space-y-2">
            <p>
              Prakiraan hujan 3 jam, peringatan dini, dan saran irigasi muncul otomatis setelah stasiun ini mengirim
              data dari ESP32 sistem kecerdasan v1.7.
            </p>
            {stasiunLain && (
              <button
                onClick={() => onPilihStasiun(stasiunLain)}
                className="rounded-full bg-white/20 hover:bg-white/30 px-3.5 py-1.5 text-xs font-bold"
              >
                Lihat prakiraan stasiun {stasiunLain.charAt(0).toUpperCase() + stasiunLain.slice(1)}
              </button>
            )}
          </div>
        </div>
      )}

      {aktif && v17.saran_lahan && (
        <div className="text-[12px] text-white/85">
          <span className="font-bold">Tanaman di lahan terbuka</span> (bukan greenhouse): {v17.saran_lahan}
        </div>
      )}

      {ada && (
        <div className="text-[11px] font-medium text-white/75">
          Data alat pukul {t0 ? jamWib(t0) : '–'} WIB ({Math.round(v17.usia_menit ?? 0)} menit lalu)
          {aktif && v17.qc ? ' · sebagian sensor sedang bermasalah, prakiraan memakai sensor yang tersedia' : ''} · Smart Weather
          Station Multi-Fuzzy{' '}
          {String(v17.versi || '1.7').endsWith('-server')
            ? `v${String(v17.versi).replace('-server', '')} (dihitung di server dari data sensor)`
            : `v${v17.versi || '1.7'} (dihitung di alat)`}
        </div>
      )}
    </div>
  );
}
