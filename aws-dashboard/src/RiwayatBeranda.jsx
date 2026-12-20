import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Thermometer, Droplets, CloudRain, Wind, Compass, Gauge, Sun, Umbrella, Download } from 'lucide-react';

// ============================================================================
// RIWAYAT CUACA DI HALAMAN UTAMA (cukup digulir ke bawah)
// Gaya kurva putih lembut seperti gelombang suhu 3 jam di beranda.
// Data: GET /api/data/riwayat (agregasi server; hujan = jumlah per interval; arah = rata-rata vektor)
// ============================================================================

const RENTANG = [
  { jam: 24, label: '24 jam' },
  { jam: 168, label: '7 hari' },
  { jam: 720, label: '30 hari' }
];

const BESARAN = [
  { key: 'temp', label: 'Suhu', satuan: '°C', d: 1, Ikon: Thermometer },
  { key: 'hum', label: 'Kelembapan', satuan: '%', d: 0, Ikon: Droplets },
  { key: 'rain', label: 'Hujan', satuan: 'mm', d: 1, Ikon: CloudRain, jenis: 'batang' },
  { key: 'wind_speed', label: 'Angin', satuan: 'km/j', d: 0, Ikon: Wind, kali: 3.6 },
  { key: 'wind_dir', label: 'Arah Angin', satuan: '°', d: 0, Ikon: Compass, jenis: 'arah' },
  { key: 'press', label: 'Tekanan', satuan: 'hPa', d: 1, Ikon: Gauge },
  { key: 'solar', label: 'Radiasi', satuan: 'W/m²', d: 0, Ikon: Sun },
  { key: 'p_hujan', label: 'Peluang Hujan', satuan: '%', d: 0, Ikon: Umbrella, kali: 100, v17: true }
];

const ARAH = ['UTARA', 'TIMUR LAUT', 'TIMUR', 'TENGGARA', 'SELATAN', 'BARAT DAYA', 'BARAT', 'BARAT LAUT'];
const HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

const fmt = (v, d) =>
  v === null || v === undefined || Number.isNaN(v)
    ? '–'
    : Number(v).toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

function jamDari(iso) {
  return iso ? iso.slice(11, 16) : '';
}
function labelSumbu(iso, jam) {
  if (!iso) return '';
  if (jam <= 26) return jamDari(iso);
  const t = new Date(`${iso}:00`);
  const hari = HARI[t.getDay()];
  return jam <= 24 * 8 ? `${hari} ${iso.slice(8, 10)}` : `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}
function labelTitik(iso, jam) {
  if (!iso) return '';
  if (jam <= 26) return `PUKUL ${jamDari(iso)}`;
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${jamDari(iso)}`;
}

// Kurva halus tanpa "melampaui" data (monotone cubic / Fritsch-Carlson)
function jalurHalus(p) {
  if (p.length === 0) return '';
  if (p.length === 1) return `M${p[0][0]},${p[0][1]}`;
  const n = p.length;
  const dx = [];
  const m = [];
  for (let i = 0; i < n - 1; i += 1) {
    dx.push(p[i + 1][0] - p[i][0]);
    m.push((p[i + 1][1] - p[i][1]) / (dx[i] || 1));
  }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i += 1) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[n - 2]);
  for (let i = 0; i < n - 1; i += 1) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
    } else {
      const a = t[i] / m[i];
      const b = t[i + 1] / m[i];
      const s = a * a + b * b;
      if (s > 9) {
        const k = 3 / Math.sqrt(s);
        t[i] = k * a * m[i];
        t[i + 1] = k * b * m[i];
      }
    }
  }
  let d = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const h = dx[i] / 3;
    d += ` C${(p[i][0] + h).toFixed(1)},${(p[i][1] + t[i] * h).toFixed(1)} ${(p[i + 1][0] - h).toFixed(1)},${(
      p[i + 1][1] -
      t[i + 1] * h
    ).toFixed(1)} ${p[i + 1][0].toFixed(1)},${p[i + 1][1].toFixed(1)}`;
  }
  return d;
}

function Gelombang({ data, cfg, jam }) {
  const wadah = useRef(null);
  const [W, setW] = useState(900);
  const [hover, setHover] = useState(null);
  useEffect(() => {
    const el = wadah.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver((e) => {
      const w = Math.round(e[0].contentRect.width);
      if (w > 0) setW(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = 260;
  const kiri = 18;
  const kanan = 18;
  const atas = 64;
  const bawah = 40;
  const kali = cfg.kali || 1;
  const nilai = useMemo(
    () => data.map((d) => (d[cfg.key] === null || d[cfg.key] === undefined ? null : d[cfg.key] * kali)),
    [data, cfg.key, kali]
  );
  const idxAda = nilai.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0);
  const n = Math.max(data.length - 1, 1);
  const X = (i) => kiri + (i / n) * (W - kiri - kanan);

  let lo = 0;
  let hi = 1;
  if (idxAda.length) {
    const vs = idxAda.map((i) => nilai[i]);
    lo = Math.min(...vs);
    hi = Math.max(...vs);
  }
  if (cfg.jenis === 'batang' || cfg.key === 'solar' || cfg.key === 'wind_speed') lo = 0;
  if (cfg.key === 'p_hujan') {
    lo = 0;
    hi = 100;
  }
  if (cfg.jenis === 'batang') hi = Math.max(hi, 1);
  if (hi - lo < 1e-6) hi = lo + 1;
  const pad = cfg.key === 'p_hujan' || cfg.jenis === 'batang' ? 0 : (hi - lo) * 0.12;
  const Y = (v) => atas + (1 - (v - lo + pad) / (hi - lo + 2 * pad)) * (H - atas - bawah);

  // segmen (putus bila data kosong)
  const segmen = [];
  let cur = [];
  nilai.forEach((v, i) => {
    if (v === null) {
      if (cur.length) segmen.push(cur);
      cur = [];
    } else cur.push([X(i), Y(v)]);
  });
  if (cur.length) segmen.push(cur);

  // titik penanda: tertinggi, terendah, terakhir
  const penanda = [];
  if (idxAda.length && cfg.jenis !== 'arah') {
    const iMax = idxAda.reduce((a, b) => (nilai[b] > nilai[a] ? b : a));
    const iMin = idxAda.reduce((a, b) => (nilai[b] < nilai[a] ? b : a));
    const iAkhir = idxAda[idxAda.length - 1];
    const jauh = (a, b) => Math.abs(X(a) - X(b)) > 120;
    penanda.push({ i: iAkhir, teks: 'TERAKHIR', akhir: true });
    if (jauh(iMax, iAkhir)) penanda.push({ i: iMax, teks: cfg.jenis === 'batang' ? 'TERBASAH' : 'TERTINGGI' });
    if (cfg.jenis !== 'batang' && cfg.key !== 'p_hujan' && jauh(iMin, iAkhir) && jauh(iMin, iMax) && nilai[iMin] !== nilai[iMax]) {
      penanda.push({ i: iMin, teks: 'TERENDAH', bawah: true });
    }
  }

  const jumlahTick = Math.max(3, Math.min(8, Math.floor(W / 130)));
  const ticks = Array.from({ length: jumlahTick }, (_, k) => Math.round((k / (jumlahTick - 1)) * n));
  const lebarBatang = Math.max(2, ((W - kiri - kanan) / (data.length + 1)) * 0.7);
  const langkahPanah = Math.max(1, Math.ceil(data.length / Math.max(8, Math.floor(W / 46))));

  const geser = (clientX) => {
    const r = wadah.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.round(((clientX - r.left - kiri) / (r.width - kiri - kanan)) * n);
    setHover(Math.min(Math.max(i, 0), data.length - 1));
  };
  const hv = hover !== null && nilai[hover] !== null ? hover : null;
  const teksNilai = (i) =>
    cfg.jenis === 'arah'
      ? `${ARAH[Math.round(nilai[i] / 45) % 8]} ${fmt(nilai[i], 0)}°`
      : `${fmt(nilai[i], cfg.d)}${cfg.satuan === '°C' ? '°C' : ` ${cfg.satuan}`}`;

  return (
    <div
      ref={wadah}
      className="relative w-full select-none"
      onMouseMove={(e) => geser(e.clientX)}
      onMouseLeave={() => setHover(null)}
      onTouchMove={(e) => e.touches[0] && geser(e.touches[0].clientX)}
      onTouchEnd={() => setHover(null)}
    >
      {idxAda.length === 0 ? (
        <div style={{ height: H }} className="flex items-center justify-center text-sm font-semibold text-white/75">
          Belum ada data {cfg.label.toLowerCase()} pada rentang ini
        </div>
      ) : (
        <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} className="block overflow-visible">
          <defs>
            <linearGradient id={`isi-${cfg.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>

          {cfg.key === 'p_hujan' && (
            <g>
              <line x1={kiri} x2={W - kanan} y1={Y(25)} y2={Y(25)} stroke="rgba(255,255,255,0.55)" strokeDasharray="5 5" />
              <text x={kiri + 4} y={Y(25) - 6} textAnchor="start" fontSize="11" fontWeight="700" fill="rgba(255,255,255,0.85)">
                BATAS KURANGI IRIGASI 25%
              </text>
            </g>
          )}

          {cfg.jenis === 'batang' &&
            idxAda.map((i) =>
              nilai[i] > 0 ? (
                <rect
                  key={i}
                  x={X(i) - lebarBatang / 2}
                  y={Y(nilai[i])}
                  width={lebarBatang}
                  height={Math.max(1, Y(0) - Y(nilai[i]))}
                  rx={Math.min(4, lebarBatang / 2)}
                  fill="rgba(255,255,255,0.85)"
                />
              ) : null
            )}

          {cfg.jenis === 'arah' && (
            <g>
              <line x1={kiri} x2={W - kanan} y1={(atas + H - bawah) / 2} y2={(atas + H - bawah) / 2} stroke="rgba(255,255,255,0.25)" />
              {idxAda
                .filter((i) => i % langkahPanah === 0)
                .map((i) => (
                  <g key={i} transform={`translate(${X(i)},${(atas + H - bawah) / 2}) rotate(${nilai[i] + 180})`}>
                    <path d="M0,-15 L6,4 L0,0 L-6,4 Z" fill="rgba(255,255,255,0.92)" />
                  </g>
                ))}
            </g>
          )}

          {!cfg.jenis &&
            segmen.map((s, k) => {
              const d = jalurHalus(s);
              return (
                <g key={k}>
                  {s.length > 1 && (
                    <path d={`${d} L${s[s.length - 1][0]},${H - bawah} L${s[0][0]},${H - bawah} Z`} fill={`url(#isi-${cfg.key})`} />
                  )}
                  <path d={d} fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                </g>
              );
            })}

          {penanda.map((pt) => {
            const x = X(pt.i);
            const y = Y(nilai[pt.i]);
            // label di atas titik; untuk TERENDAH di bawah titik hanya bila masih ada ruang di atas sumbu waktu
            const ty = pt.bawah && y + 36 < H - bawah ? y + 24 : y - 28;
            const anchor = x < 70 ? 'start' : x > W - 70 ? 'end' : 'middle';
            return (
              <g key={`${pt.teks}-${pt.i}`}>
                <circle cx={x} cy={y} r={pt.akhir ? 7 : 5} fill={pt.akhir ? '#6ee7b7' : '#fde68a'} stroke="#fff" strokeWidth="2" />
                <text x={x} y={ty} textAnchor={anchor} fontSize="17" fontWeight="800" fill={pt.akhir ? '#a7f3d0' : '#fef3c7'}>
                  {teksNilai(pt.i)}
                </text>
                <text x={x} y={ty + 15} textAnchor={anchor} fontSize="11" fontWeight="700" letterSpacing="0.6" fill="rgba(255,255,255,0.9)">
                  {pt.teks} · {labelTitik(data[pt.i].waktu, jam)}
                </text>
              </g>
            );
          })}

          <line x1={kiri} x2={W - kanan} y1={H - bawah + 6} y2={H - bawah + 6} stroke="rgba(255,255,255,0.35)" />
          {ticks.map((i, k) => (
            <g key={k}>
              <line x1={X(i)} x2={X(i)} y1={H - bawah + 2} y2={H - bawah + 10} stroke="rgba(255,255,255,0.6)" />
              <text
                x={X(i)}
                y={H - 10}
                textAnchor={k === 0 ? 'start' : k === ticks.length - 1 ? 'end' : 'middle'}
                fontSize="13"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fill="rgba(255,255,255,0.85)"
              >
                {labelSumbu(data[i]?.waktu, jam)}
              </text>
            </g>
          ))}

          {hv !== null && (
            <g>
              <line x1={X(hv)} x2={X(hv)} y1={atas - 10} y2={H - bawah} stroke="rgba(255,255,255,0.7)" strokeDasharray="3 4" />
              {cfg.jenis !== 'arah' && cfg.jenis !== 'batang' && <circle cx={X(hv)} cy={Y(nilai[hv])} r="5" fill="#fff" />}
            </g>
          )}
        </svg>
      )}
      {hv !== null && (
        <div
          className="absolute top-0 -translate-x-1/2 pointer-events-none rounded-2xl glass-modal border border-white/25 px-3 py-1.5 text-center shadow-lg"
          style={{ left: Math.min(Math.max(X(hv), 70), W - 70) }}
        >
          <div className="text-base font-black tabular-nums">{teksNilai(hv)}</div>
          <div className="text-[10px] font-bold tracking-wider text-white/80">{labelTitik(data[hv].waktu, jam)}</div>
        </div>
      )}
    </div>
  );
}

export default function RiwayatBeranda({ apiBase, stasiun, catatanSensor }) {
  const [jam, setJam] = useState(24);
  const [pilih, setPilih] = useState('temp');
  const [riwayat, setRiwayat] = useState(null);

  useEffect(() => {
    if (!stasiun) return undefined;
    let batal = false;
    const muat = () =>
      fetch(`${apiBase}/api/data/riwayat?stasiun=${encodeURIComponent(stasiun)}&jam=${jam}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => !batal && j && setRiwayat(j))
        .catch(() => {});
    muat();
    const t = setInterval(muat, 60000);
    return () => {
      batal = true;
      clearInterval(t);
    };
  }, [apiBase, stasiun, jam]);

  const data = riwayat?.data || [];
  const adaV17 = data.some((d) => d.p_hujan !== null && d.p_hujan !== undefined);
  const daftar = BESARAN.filter((b) => !b.v17 || adaV17);
  const cfg = daftar.find((b) => b.key === pilih) || daftar[0];
  const kali = cfg.kali || 1;
  const vs = data.map((d) => d[cfg.key]).filter((v) => v !== null && v !== undefined).map((v) => v * kali);
  const ringkas =
    cfg.jenis === 'batang'
      ? [
          ['Total hujan', `${fmt(vs.reduce((a, b) => a + b, 0), 1)} mm`],
          ['Terbasah per titik', `${fmt(vs.length ? Math.max(...vs) : null, 1)} mm`],
          ['Titik berhujan', `${vs.filter((v) => v > 0).length} dari ${vs.length}`]
        ]
      : cfg.jenis === 'arah'
        ? [['Arah terakhir', vs.length ? `${ARAH[Math.round(vs[vs.length - 1] / 45) % 8]} (${fmt(vs[vs.length - 1], 0)}°)` : '–']]
        : [
            ['Terendah', `${fmt(vs.length ? Math.min(...vs) : null, cfg.d)} ${cfg.satuan}`],
            ['Rata-rata', `${fmt(vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null, cfg.d)} ${cfg.satuan}`],
            ['Tertinggi', `${fmt(vs.length ? Math.max(...vs) : null, cfg.d)} ${cfg.satuan}`]
          ];
  const urlUnduh = `${apiBase}/api/data/ekspor?stasiun=${encodeURIComponent(stasiun || '')}&jam=${jam}&interval=${jam <= 26 ? 10 : 60}`;

  return (
    <section id="riwayat" className="space-y-4 scroll-mt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white text-legible">Riwayat Cuaca</h2>
          <p className="text-xs sm:text-sm text-white/85 font-medium">
            Pilih jenis data di bawah. Arahkan atau sentuh grafik untuk melihat nilai pada jam tertentu.
          </p>
        </div>
        <div className="flex items-center gap-1.5 glass-pill rounded-full p-1">
          {RENTANG.map((r) => (
            <button
              key={r.jam}
              onClick={() => setJam(r.jam)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition ${
                jam === r.jam ? 'bg-white text-sky-900 shadow-sm' : 'text-white/90 hover:bg-white/15'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
        {daftar.map((b) => {
          const aktif = b.key === cfg.key;
          return (
            <button
              key={b.key}
              onClick={() => setPilih(b.key)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs sm:text-sm font-bold border transition ${
                aktif ? 'bg-white text-sky-900 border-white shadow' : 'glass-clear text-white border-white/25 hover:bg-white/15'
              }`}
            >
              <b.Ikon className="w-4 h-4" /> {b.label}
            </button>
          );
        })}
      </div>

      <motion.div
        key={`${cfg.key}-${jam}`}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="glass-clear rounded-[28px] px-3 sm:px-6 pt-4 pb-2"
      >
        {cfg.key === 'wind_speed' && catatanSensor?.wind && (
          <div className="mb-2 rounded-2xl bg-amber-400/20 border border-amber-200/50 px-3 py-2 text-[12px] font-semibold text-amber-50">
            {catatanSensor.wind} Angka 0 pada grafik ini bukan angin tenang.
          </div>
        )}
        <Gelombang data={data} cfg={cfg} jam={jam} />
      </motion.div>

      <div className="flex flex-wrap items-stretch gap-2.5">
        {ringkas.map(([k, v]) => (
          <div key={k} className="glass-clear rounded-2xl px-4 py-2.5 min-w-[140px]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-white/80">{k}</div>
            <div className="text-lg font-black tabular-nums">{v}</div>
          </div>
        ))}
        <a
          href={urlUnduh}
          className="ml-auto self-center inline-flex items-center gap-1.5 rounded-full glass-pill px-4 py-2 text-xs font-bold hover:bg-white/20"
        >
          <Download className="w-4 h-4" /> Unduh data (CSV)
        </a>
      </div>
      <div className="text-[10px] text-white/55 text-right">Dasbor v2.4 · Smart Weather Station UNIKOM</div>
    </section>
  );
}
