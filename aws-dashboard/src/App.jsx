import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useSpring, useTransform } from 'framer-motion';
import PanelUtama from './PanelUtama.jsx';
import RiwayatBeranda from './RiwayatBeranda.jsx';
import {
  Sun,
  Sunset,
  Moon,
  Wind,
  CloudRain,
  Droplets,
  Sprout,
  User,
  CheckCircle2,
  X,
  Activity,
  Cpu,
  Compass,
  Gauge,
  MapPin,
  RotateCcw,
  LogIn,
  LogOut,
  Shield,
  UserPlus,
  Trash2,
  KeyRound,
  Wrench,
  Eye,
  EyeOff,
  Bell,
  BellOff,
  Sparkles,
  Settings,
  Camera,
  ChevronDown,
  Lock,
  Database,
  Send,
  ChartLine
} from 'lucide-react';

// ============================================================================
// SPESIFIKASI RESMI 5 SENSOR RIKA (SESUAI USER MANUAL V5.0)
// ============================================================================
const SCENARIOS = {
  cerah: {
    id: 'cerah',
    temp: 31.2,       // RK330-01 (°C)
    hum: 58.4,        // RK330-01 (%RH)
    press: 1012.8,    // RK330-01 (hPa)
    windSpeed: 3.0,   // RK100-02 (m/s) -> ~11 km/jam
    windDir: 45,      // RK110-02 (0-360°) -> Timur Laut
    rain: 0.0,        // RK400-04 (mm, kelipatan 0.2 mm)
    solar: 948        // RK200-04 (W/m², 0-1500 W/m²)
  },
  berangin: {
    id: 'berangin',
    temp: 27.6,
    hum: 72.0,
    press: 1005.2,
    windSpeed: 12.0,  // RK100-02 (m/s) -> ~43 km/jam
    windDir: 270,     // RK110-02 (270°) -> Barat
    rain: 1.6,        // 8 jungkitan (8 x 0.2 mm)
    solar: 420
  },
  hujan: {
    id: 'hujan',
    temp: 24.2,
    hum: 94.5,
    press: 1000.6,
    windSpeed: 8.5,   // ~31 km/jam
    windDir: 315,     // Barat Laut
    rain: 36.8,       // 184 jungkitan (184 x 0.2 mm)
    solar: 85
  }
};

function getCardinal(deg) {
  const dirs = ['U', 'TL', 'T', 'TG', 'S', 'BD', 'B', 'BL'];
  const full = [
    'Utara',
    'Timur Laut',
    'Timur',
    'Tenggara',
    'Selatan',
    'Barat Daya',
    'Barat',
    'Barat Laut'
  ];
  const idx = Math.round(((deg % 360) / 45)) % 8;
  return { short: dirs[idx], full: full[idx] };
}

function toHex16(val) {
  let intVal = Math.round(val);
  if (intVal < 0) intVal = 0x10000 + intVal;
  return '0x' + (intVal & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

function getWeatherTheme(data) {
  if (data.rain >= 5) return 'hujan';
  if (data.windSpeed >= 9) return 'berangin';
  return 'cerah';
}

// Evaluasi keputusan ramah semua usia (Bapak/Ibu tua hingga anak muda)
function evaluateUniversalDecision(data, userMode) {
  const kmh = data.windSpeed * 3.6;

  if (userMode === 'petani') {
    const jemur =
      data.rain > 0.2
        ? { title: 'Jemur Panen', verdict: 'ANGKAT', sub: 'Ada Hujan', status: 'danger', pct: 15 }
        : data.solar >= 550 && data.hum <= 75
        ? { title: 'Jemur Panen', verdict: 'AMAN', sub: 'Cepat Kering', status: 'safe', pct: 92 }
        : { title: 'Jemur Panen', verdict: 'LAMBAT', sub: 'Kurang Terik', status: 'warn', pct: 52 };

    const semprot =
      data.rain > 0.2 || kmh >= 25
        ? { title: 'Semprot Obat', verdict: 'TUNDA', sub: data.rain > 0.2 ? 'Lagi Hujan' : 'Angin Kencang', status: 'danger', pct: 18 }
        : kmh >= 15
        ? { title: 'Semprot Obat', verdict: 'HATI-HATI', sub: 'Angin Sedang', status: 'warn', pct: 55 }
        : { title: 'Semprot Obat', verdict: 'AMAN', sub: 'Angin Tenang', status: 'safe', pct: 90 };

    const parit =
      data.rain >= 20
        ? { title: 'Parit Sawah', verdict: 'BUKA AIR', sub: 'Hujan Lebat', status: 'danger', pct: 20 }
        : data.rain > 0.2
        ? { title: 'Parit Sawah', verdict: 'SIAGA', sub: 'Mulai Basah', status: 'warn', pct: 60 }
        : { title: 'Parit Sawah', verdict: 'NORMAL', sub: 'Tanah Aman', status: 'safe', pct: 95 };

    const score =
      data.rain >= 5 ? 16 : kmh >= 25 || data.rain > 0.2 ? 48 : data.solar >= 550 ? 92 : 76;

    const headline =
      data.rain >= 5
        ? { weather: 'Hujan Deras', action: 'JANGAN JEMUR & SEMPROT', status: 'danger' }
        : kmh >= 25
        ? { weather: 'Angin Kencang', action: 'TUNDA SEMPROT OBAT', status: 'warn' }
        : { weather: 'Cuaca Cerah', action: 'AMAN JEMUR & KE SAWAH', status: 'safe' };

    return { headline, cards: [jemur, semprot, parit], score };
  }

  // Mode Normal (Warga Perkotaan / Aktivitas Harian Simpel - Tanpa 3 Kotak Kegiatan)
  const score =
    data.rain >= 10 || kmh >= 35 ? 18 : data.rain > 0.2 || kmh >= 25 ? 52 : 92;

  const headline =
    data.rain >= 5
      ? { weather: 'Hujan Deras', action: 'SIAPKAN PAYUNG / JAS HUJAN', status: 'danger' }
      : kmh >= 25 || data.rain > 0.2
      ? { weather: 'Cuaca Berangin', action: 'HATI-HATI DI JALAN', status: 'warn' }
      : { weather: 'Cuaca Cerah', action: 'NYAMAN BERAKTIVITAS', status: 'safe' };

  return { headline, cards: [], score };
}

// ============================================================================
// KOMPONEN ANGKA ANIMASI HALUS (SPRING PHYSICS LEMBUT TANPA SENTAKAN)
// ============================================================================
function AnimatedNumber({ value, decimals = 0, className = '' }) {
  const spring = useSpring(value, { stiffness: 45, damping: 22, mass: 1 });
  const display = useTransform(spring, (latest) => latest.toFixed(decimals));

  useEffect(() => {
    spring.set(value);
  }, [value, spring]);

  return <motion.span className={`tabular-nums ${className}`}>{display}</motion.span>;
}

// ============================================================================
// KANVAS ATMOSFER (SIANG / SORE SUNSET / MALAM + HUJAN FULL LAYAR)
// ============================================================================
function AtmosphericCanvas({ theme, timeOfDay, windSpeed, rain }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let animId;

    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const onResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', onResize);

    // Bintang berkedip lembut saat Malam & tidak hujan deras
    const starCount = timeOfDay === 'malam' && theme !== 'hujan' ? 75 : 0;
    const stars = Array.from({ length: starCount }, () => ({
      x: Math.random() * width,
      y: Math.random() * height * 0.65,
      r: Math.random() * 1.4 + 0.4,
      phase: Math.random() * Math.PI * 2,
      speed: Math.random() * 0.03 + 0.01
    }));

    // Tetesan air di permukaan kaca (water beads) tersebar di seluruh layar
    const beadCount = theme === 'hujan' ? 85 : rain > 0 ? 32 : 0;
    const glassBeads = Array.from({ length: beadCount }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: Math.random() * 3.6 + 1.4,
      slip: Math.random() > 0.72 ? Math.random() * 0.35 + 0.08 : 0
    }));

    // Rintik hujan FULL SATU LAYAR (dengan kedalaman 3D / depth-of-field z)
    const streakCount = theme === 'hujan' ? 220 : rain > 0 ? 85 : 0;
    const rainStreaks = Array.from({ length: streakCount }, () => {
      const z = Math.random() * 0.8 + 0.2;
      return {
        x: Math.random() * (width + 300) - 100,
        y: Math.random() * height,
        z,
        len: (Math.random() * 28 + 18) * z,
        speed: (Math.random() * 8 + 13) * (0.55 + z * 0.65),
        alpha: (Math.random() * 0.38 + 0.16) * z
      };
    });

    // Garis hembusan angin di seluruh layar
    const windParticles = Array.from({ length: theme === 'berangin' ? 45 : 16 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      len: Math.random() * 95 + 45,
      speed: (Math.random() * 2.5 + 1.5) * (theme === 'berangin' ? 2.6 : 0.45),
      alpha: Math.random() * 0.25 + 0.07
    }));

    const render = () => {
      ctx.clearRect(0, 0, width, height);

      // 0. Bintang Malam
      if (starCount > 0) {
        stars.forEach((st) => {
          st.phase += st.speed;
          const op = 0.25 + ((Math.sin(st.phase) + 1) / 2) * 0.65;
          ctx.beginPath();
          ctx.fillStyle = `rgba(255, 255, 255, ${op})`;
          ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      // 1. Garis aliran angin
      windParticles.forEach((wp) => {
        const grad = ctx.createLinearGradient(wp.x, wp.y, wp.x + wp.len, wp.y);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        grad.addColorStop(0.5, `rgba(255, 255, 255, ${wp.alpha})`);
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.beginPath();
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.2;
        ctx.moveTo(wp.x, wp.y);
        ctx.lineTo(wp.x + wp.len, wp.y);
        ctx.stroke();

        wp.x += wp.speed;
        if (wp.x > width + 120) wp.x = -120;
      });

      // 2. Rintik hujan FULL SATU LAYAR
      if (streakCount > 0) {
        const drift = windSpeed * 0.25 + 2.4;
        rainStreaks.forEach((s) => {
          const dx = drift * (1.2 + s.z * 0.8);
          const x2 = s.x - dx;
          const y2 = s.y + s.len;

          const grad = ctx.createLinearGradient(s.x, s.y, x2, y2);
          grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
          grad.addColorStop(0.6, `rgba(224, 242, 254, ${s.alpha * 0.7})`);
          grad.addColorStop(1, `rgba(255, 255, 255, ${s.alpha})`);

          ctx.beginPath();
          ctx.strokeStyle = grad;
          ctx.lineWidth = 0.7 + s.z * 1.1;
          ctx.lineCap = 'round';
          ctx.moveTo(s.x, s.y);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          s.x -= dx * 0.42;
          s.y += s.speed;

          if (s.y > height + 40) {
            s.y = -40 - Math.random() * 60;
            s.x = Math.random() * (width + 320) - 80;
          }
          if (s.x < -120) {
            s.x = width + 120;
          }
        });
      }

      // 3. Tetesan air di permukaan kaca
      if (beadCount > 0) {
        glassBeads.forEach((b) => {
          ctx.save();
          ctx.beginPath();
          ctx.fillStyle = 'rgba(15, 23, 42, 0.2)';
          ctx.arc(b.x + 0.6, b.y + 1.2, b.r, 0, Math.PI * 2);
          ctx.fill();

          const radGrad = ctx.createRadialGradient(
            b.x - b.r * 0.35,
            b.y - b.r * 0.35,
            b.r * 0.1,
            b.x,
            b.y,
            b.r
          );
          radGrad.addColorStop(0, 'rgba(255, 255, 255, 0.82)');
          radGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.22)');
          radGrad.addColorStop(1, 'rgba(191, 219, 254, 0.05)');

          ctx.beginPath();
          ctx.fillStyle = radGrad;
          ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          if (b.slip > 0) {
            b.y += b.slip;
            if (b.y > height + 10) b.y = -10;
          }
        });
      }

      animId = requestAnimationFrame(render);
    };

    render();
    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', onResize);
    };
  }, [theme, timeOfDay, windSpeed, rain]);

  // Penentuan warna langit berdasarkan Waktu (Siang / Sore Sunset / Malam) & Cuaca
  let bgStyle = 'linear-gradient(135deg, #4377cc 0%, #6396e6 48%, #4c78be 100%)';

  if (timeOfDay === 'malam') {
    bgStyle =
      theme === 'hujan'
        ? 'linear-gradient(135deg, #060b16 0%, #0f172a 50%, #090e1a 100%)'
        : 'linear-gradient(135deg, #0b132b 0%, #1c2541 50%, #0f172a 100%)';
  } else if (timeOfDay === 'sore') {
    bgStyle =
      theme === 'hujan'
        ? 'linear-gradient(135deg, #2b2d42 0%, #4a3b5c 48%, #5c3c47 100%)'
        : theme === 'berangin'
        ? 'linear-gradient(135deg, #4a3f6b 0%, #9b5166 48%, #d97742 100%)'
        : 'linear-gradient(135deg, #3b4371 0%, #b85d63 42%, #e87a3e 78%, #f59e0b 100%)';
  } else {
    // Siang
    bgStyle =
      theme === 'hujan'
        ? 'linear-gradient(135deg, #273859 0%, #374f7a 48%, #22304d 100%)'
        : theme === 'berangin'
        ? 'linear-gradient(135deg, #436bb3 0%, #5d87ce 50%, #3f609d 100%)'
        : 'linear-gradient(135deg, #4377cc 0%, #6396e6 48%, #4c78be 100%)';
  }

  const ambientGlow =
    timeOfDay === 'sore'
      ? 'radial-gradient(circle, rgba(251,146,60,0.65), rgba(244,63,94,0.25) 55%, transparent 75%)'
      : timeOfDay === 'malam'
      ? 'radial-gradient(circle, rgba(56,189,248,0.18), transparent 70%)'
      : theme === 'cerah'
      ? 'radial-gradient(circle, rgba(254,240,138,0.7), transparent 70%)'
      : 'radial-gradient(circle, rgba(224,242,254,0.35), transparent 70%)';

  return (
    <div className="fixed inset-0 -z-10 overflow-hidden pointer-events-none">
      <div
        className="absolute inset-0 transition-all duration-1000"
        style={{ background: bgStyle }}
      />

      <div
        className="absolute -top-32 left-1/3 w-[700px] h-[500px] rounded-full blur-[130px] opacity-50 transition-all duration-1000"
        style={{ background: ambientGlow }}
      />

      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
    </div>
  );
}

// ============================================================================
// AWAN VOLUMETRIK 3D REALISTIS DI TENGAH LAYAR (VERSI SEBELUMNYA + PENCAHAYAAN SIANG/SORE/MALAM)
// ============================================================================
function VolumetricCloudCenterpiece({ theme, timeOfDay }) {
  const isDarkCloud = theme === 'hujan' || timeOfDay === 'malam';
  const isSunsetCloud = !isDarkCloud && timeOfDay === 'sore';

  // Warna gradasi tubuh awan menyesuaikan Siang / Sore Sunset / Malam & Hujan
  const topColor = isDarkCloud
    ? theme === 'hujan' && timeOfDay === 'malam'
      ? '#64748b'
      : '#cbd5e1'
    : isSunsetCloud
    ? '#fff7ed'
    : '#ffffff';

  const midColor = isDarkCloud
    ? theme === 'hujan' && timeOfDay === 'malam'
      ? '#475569'
      : '#94a3b8'
    : isSunsetCloud
    ? '#fed7aa'
    : '#f1f5f9';

  const bottomColor = isDarkCloud
    ? theme === 'hujan' && timeOfDay === 'malam'
      ? '#1e293b'
      : '#475569'
    : isSunsetCloud
    ? '#fb923c'
    : '#cbd5e1';

  const shadowColor = isDarkCloud
    ? '#0f172a'
    : isSunsetCloud
    ? '#9a3412'
    : '#94a3b8';

  const wispColor = isDarkCloud
    ? '#64748b'
    : isSunsetCloud
    ? '#fdba74'
    : '#e2e8f0';

  return (
    <div className="relative w-full max-w-[650px] h-[290px] sm:h-[350px] mx-auto flex items-center justify-center pointer-events-none select-none">
      {/* Glow Matahari / Bulan di Balik Awan */}
      <AnimatePresence mode="wait">
        {theme !== 'hujan' && timeOfDay === 'siang' && (
          <motion.div
            key="glow-siang"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ duration: 0.8 }}
            className="absolute -top-2 right-14 w-44 h-44 rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(254,249,195,0.98) 0%, rgba(253,224,71,0.6) 45%, rgba(251,191,36,0) 75%)',
              filter: 'blur(3px)'
            }}
          />
        )}

        {theme !== 'hujan' && timeOfDay === 'sore' && (
          <motion.div
            key="glow-sore"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ duration: 0.8 }}
            className="absolute top-2 right-12 w-48 h-48 rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(254,243,199,0.95) 0%, rgba(251,146,60,0.7) 45%, rgba(225,29,72,0) 75%)',
              filter: 'blur(3px)'
            }}
          />
        )}

        {timeOfDay === 'malam' && (
          <motion.div
            key="glow-malam"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: theme === 'hujan' ? 0.25 : 0.9, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ duration: 0.8 }}
            className="absolute -top-1 right-16 w-36 h-36 rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(241,245,249,0.95) 0%, rgba(148,163,184,0.45) 48%, rgba(71,85,105,0) 75%)',
              filter: 'blur(2px)'
            }}
          />
        )}
      </AnimatePresence>

      <svg
        viewBox="0 0 600 320"
        className="w-full h-full overflow-visible drop-shadow-[0_26px_36px_rgba(15,23,42,0.32)]"
      >
        <defs>
          <filter id="cumulus-realistic" x="-25%" y="-25%" width="150%" height="150%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.014"
              numOctaves="5"
              seed="11"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="38"
              xChannelSelector="R"
              yChannelSelector="G"
              result="displaced"
            />
            <feGaussianBlur in="displaced" stdDeviation="2.2" />
          </filter>

          <filter id="cumulus-wisp" x="-30%" y="-30%" width="160%" height="160%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.022"
              numOctaves="4"
              seed="24"
              result="noise"
            />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="48" />
            <feGaussianBlur stdDeviation="5.5" />
          </filter>

          <linearGradient id="cloudBodyGrad" x1="0%" y1="10%" x2="0%" y2="95%">
            <stop offset="0%" stopColor={topColor} stopOpacity="0.98" />
            <stop offset="58%" stopColor={midColor} stopOpacity="0.95" />
            <stop offset="100%" stopColor={bottomColor} stopOpacity="0.92" />
          </linearGradient>

          <radialGradient id="cloudShadowGrad" cx="50%" cy="65%" r="55%">
            <stop
              offset="0%"
              stopColor={shadowColor}
              stopOpacity={isDarkCloud ? '0.75' : '0.58'}
            />
            <stop offset="100%" stopColor={shadowColor} stopOpacity="0" />
          </radialGradient>
        </defs>

        <g filter="url(#cumulus-wisp)" className="animate-cloud-back" opacity="0.65">
          <ellipse cx="300" cy="175" rx="210" ry="52" fill={wispColor} />
          <circle cx="205" cy="150" r="65" fill={topColor} />
          <circle cx="385" cy="155" r="70" fill={midColor} />
        </g>

        <g filter="url(#cumulus-realistic)" className="animate-cloud-float">
          <ellipse cx="300" cy="185" rx="185" ry="48" fill="url(#cloudBodyGrad)" />
          <circle cx="215" cy="155" r="66" fill="url(#cloudBodyGrad)" />
          <circle cx="295" cy="125" r="82" fill={topColor} />
          <circle cx="378" cy="152" r="68" fill="url(#cloudBodyGrad)" />
          <circle cx="155" cy="182" r="45" fill="url(#cloudBodyGrad)" />
          <circle cx="438" cy="180" r="46" fill="url(#cloudBodyGrad)" />
          <ellipse cx="300" cy="202" rx="175" ry="34" fill="url(#cloudShadowGrad)" />
        </g>

        <g filter="url(#cumulus-wisp)" opacity="0.75">
          <ellipse cx="290" cy="205" rx="195" ry="26" fill={wispColor} />
        </g>
      </svg>
    </div>
  );
}

// ============================================================================
// WIDGET ANIMASI VISUAL MINI UNTUK KE-5 SENSOR RIKA DI KOLOM KANAN
// Menggantikan daftar teks dengan animasi hidup + kartu kaca transparan
// ============================================================================
function SensorMiniAnimation({ model, data }) {
  const cupDuration = Math.max(0.32, Math.min(3.6, 9 / Math.max(data.windSpeed, 0.5)));
  const rainPct = Math.min(92, (data.rain / 45) * 92);
  const solarRatio = Math.min(1, data.solar / 1500);
  const baroAngle = Math.max(-72, Math.min(72, ((data.press - 1010) / 20) * 72));

  // 1. RK100-02: Animasi Rotor 3-Mangkok Berputar + Aliran Angin
  if (model === 'RK100-02') {
    return (
      <div className="relative w-12 h-12 rounded-2xl bg-white/10 border border-white/25 flex items-center justify-center shrink-0 overflow-hidden">
        <svg
          viewBox="0 0 48 48"
          className="w-8 h-8 text-white animate-3cup"
          style={{ animationDuration: `${cupDuration}s` }}
        >
          <circle cx="24" cy="24" r="3.2" fill="#ffffff" />
          {[0, 120, 240].map((rot) => (
            <g key={rot} transform={`rotate(${rot} 24 24)`}>
              <line x1="24" y1="24" x2="24" y2="8" stroke="rgba(255,255,255,0.85)" strokeWidth="2.2" />
              <path d="M 19 8 A 5 5 0 0 1 29 8 Z" fill="#7dd3fc" />
            </g>
          ))}
        </svg>
      </div>
    );
  }

  // 2. RK110-02: Animasi Kompas & Jarum Vane Arah Angin 360° (Poros Presisi di Tengah Lingkaran)
  if (model === 'RK110-02') {
    return (
      <div className="relative w-12 h-12 rounded-2xl bg-white/10 border border-white/25 flex items-center justify-center shrink-0 overflow-hidden">
        {/* Ring Kompas & Huruf U */}
        <svg viewBox="0 0 52 52" className="w-10 h-10">
          <circle
            cx="26"
            cy="26"
            r="20"
            fill="none"
            stroke="rgba(255,255,255,0.32)"
            strokeWidth="1.4"
            strokeDasharray="2 3"
          />
          <text x="26" y="10.5" textAnchor="middle" className="fill-rose-300 text-[7px] font-black">
            U
          </text>
          <text x="43" y="28" textAnchor="middle" className="fill-white/55 text-[6px] font-bold">
            T
          </text>
          <text x="26" y="46" textAnchor="middle" className="fill-white/55 text-[6px] font-bold">
            S
          </text>
          <text x="9" y="28" textAnchor="middle" className="fill-white/55 text-[6px] font-bold">
            B
          </text>
        </svg>

        {/* Jarum Kompas Berputar Tepat di Poros Tengah (Tidak Keluar Lingkaran) */}
        <motion.div
          animate={{
            rotate:
              data.windSpeed > 8
                ? [data.windDir - 3, data.windDir + 3, data.windDir]
                : data.windDir
          }}
          transition={
            data.windSpeed > 8
              ? { duration: 0.6, repeat: Infinity, ease: 'easeInOut' }
              : { type: 'spring', stiffness: 75, damping: 14 }
          }
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <svg viewBox="0 0 52 52" className="w-10 h-10">
            <polygon points="26,13 23,26 29,26" fill="#fde047" />
            <polygon points="26,39 23.5,26 28.5,26" fill="rgba(255,255,255,0.45)" />
            <circle cx="26" cy="26" r="2.6" fill="#ffffff" />
          </svg>
        </motion.div>
      </div>
    );
  }

  // 3. RK400-04: Animasi Tabung Air Gelombang + Tetesan Hujan Jatuh
  if (model === 'RK400-04') {
    return (
      <div className="relative w-12 h-12 rounded-2xl bg-white/10 border border-white/25 flex items-center justify-center shrink-0 overflow-hidden">
        {/* Tetesan jatuh saat hujan */}
        {data.rain > 0 && (
          <div className="absolute inset-x-2 top-1 flex justify-around z-10">
            {[0, 0.35].map((delay, i) => (
              <motion.span
                key={i}
                animate={{ y: [0, 26], opacity: [0, 1, 0] }}
                transition={{ duration: 0.85, repeat: Infinity, delay }}
                className="w-1 h-2 rounded-full bg-sky-200"
              />
            ))}
          </div>
        )}

        {/* Air bergelombang naik-turun sesuai mm hujan */}
        <motion.div
          animate={{ height: `${Math.max(12, rainPct)}%` }}
          transition={{ type: 'spring', stiffness: 60, damping: 15 }}
          className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-sky-500/85 to-cyan-300/85"
        >
          <svg
            viewBox="0 0 120 12"
            preserveAspectRatio="none"
            className="absolute -top-1.5 left-0 w-[200%] h-2 text-cyan-200 animate-liquid-wave"
          >
            <path
              d="M0 6 Q 15 0, 30 6 T 60 6 T 90 6 T 120 6 L 120 12 L 0 12 Z"
              fill="currentColor"
            />
          </svg>
        </motion.div>

        <CloudRain className="w-5 h-5 text-white relative z-20 drop-shadow" />
      </div>
    );
  }

  // 4. RK200-04: Cincin Indikator Terpisah Jelas Mengelilingi Matahari di Tengah
  if (model === 'RK200-04') {
    return (
      <div className="relative w-12 h-12 rounded-2xl bg-white/10 border border-white/25 flex items-center justify-center shrink-0 overflow-hidden">
        {/* Ring Indikator Luar (Radius 19px, Berjarak Jelas dari Ikon Matahari) */}
        <svg viewBox="0 0 52 52" className="w-10 h-10 -rotate-90">
          <circle
            cx="26"
            cy="26"
            r="19"
            fill="none"
            stroke="rgba(255,255,255,0.2)"
            strokeWidth="3.2"
          />
          <motion.circle
            cx="26"
            cy="26"
            r="19"
            fill="none"
            stroke="#fde047"
            strokeWidth="3.2"
            strokeLinecap="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: Math.max(0.08, solarRatio) }}
            transition={{ type: 'spring', stiffness: 70, damping: 16 }}
          />
        </svg>

        {/* Ikon Matahari Berputar Halus Tepat di Tengah dengan Ruang Kosong di Sekelilingnya */}
        <motion.div
          animate={{
            scale: [0.95, 1.08, 0.95],
            rotate: 360
          }}
          transition={{
            scale: { duration: 2.4, repeat: Infinity, ease: 'easeInOut' },
            rotate: { duration: 22, repeat: Infinity, ease: 'linear' }
          }}
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <Sun className="w-4 h-4 text-amber-300 drop-shadow-[0_0_6px_rgba(253,224,71,0.85)]" />
        </motion.div>
      </div>
    );
  }

  // 5. RK330-01: Animasi Jarum Barometer Melengkung (Poros Presisi)
  return (
    <div className="relative w-12 h-12 rounded-2xl bg-white/10 border border-white/25 flex items-center justify-center shrink-0 overflow-hidden">
      <svg viewBox="0 0 52 52" className="w-10 h-10">
        <path
          d="M 8 36 A 18 18 0 0 1 44 36"
          fill="none"
          stroke="rgba(255,255,255,0.25)"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      </svg>
      <motion.div
        animate={{ rotate: baroAngle }}
        transition={{ type: 'spring', stiffness: 75, damping: 14 }}
        style={{ transformOrigin: '50% 68%' }}
        className="absolute inset-0 flex items-center justify-center pointer-events-none"
      >
        <svg viewBox="0 0 52 52" className="w-10 h-10">
          <line
            x1="26"
            y1="35"
            x2="26"
            y2="16"
            stroke="#6ee7b7"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx="26" cy="35" r="3" fill="#ffffff" />
        </svg>
      </motion.div>
    </div>
  );
}

// ============================================================================
// KOMPONEN UTAMA APLIKASI
// ============================================================================
const API_BASE = (
  import.meta.env.VITE_API_BASE ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')
).replace(/\/+$/, '');

// Menentukan waktu langit (Siang / Sore / Malam) otomatis dari jam lokal untuk tampilan LIVE user biasa
function getRealTimeOfDay(dateObj) {
  const hr = dateObj.getHours();
  if (hr >= 6 && hr < 16) return 'siang';
  if (hr >= 16 && hr < 18) return 'sore';
  return 'malam';
}

export default function App() {
  // State Autentikasi & Role: null (Pengunjung Publik) | { name, username, role: 'user' | 'admin' | 'dev' }
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = localStorage.getItem('aws_dipatiukur_current_user');
      if (saved) {
        const parsed = JSON.parse(saved);
        // v2: sesi wajib memiliki access_token dari server (sesi lama tanpa token -> login ulang)
        if (parsed && typeof parsed.username === 'string' && typeof parsed.role === 'string' && parsed.access_token) {
          return parsed;
        }
      }
    } catch {
      // ignore storage error
    }
    return null;
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authTab, setAuthTab] = useState('login'); // 'login' | 'register' | 'forgot'
  const [authForm, setAuthForm] = useState({ email: '', username: '', password: '' });
  const [authError, setAuthError] = useState('');
  const [googleClientId, setGoogleClientId] = useState(import.meta.env.VITE_GOOGLE_CLIENT_ID || '');
  const [googleLoading, setGoogleLoading] = useState(false);
  const googleBtnRef = useRef(null);
  const [forgotStep, setForgotStep] = useState('email'); // 'email' | 'otp'
  const [forgotForm, setForgotForm] = useState({
    email: '',
    otp: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotFeedback, setForgotFeedback] = useState(null);
  const [otpCountdown, setOtpCountdown] = useState(0);
  const [otpResendCooldown, setOtpResendCooldown] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [pushConfirmOpen, setPushConfirmOpen] = useState(false);
  const [authToast, setAuthToast] = useState(null); // { type: 'login'|'register', title, subtitle, role, pushEnabled }
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [accountTab, setAccountTab] = useState('profile'); // 'profile' | 'setting'
  const [profileForm, setProfileForm] = useState({ name: '', avatarUrl: null, pushEnabled: false });
  const [profileFeedback, setProfileFeedback] = useState(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [showAccountPwd, setShowAccountPwd] = useState({
    current: false,
    next: false,
    confirm: false,
    deleteAcc: false
  });
  const [passwordFeedback, setPasswordFeedback] = useState(null);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [deleteConfirmStep, setDeleteConfirmStep] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteFeedback, setDeleteFeedback] = useState(null);
  const [deleteProcessing, setDeleteProcessing] = useState(false);
  const avatarInputRef = useRef(null);

  // State Pop-up Khusus Dev Mode: Database Sensor (Reset Fresh & Testing Inject 1 dari 5 Sensor)
  const [dbModalOpen, setDbModalOpen] = useState(false);
  const [dbStats, setDbStats] = useState({ total_sensor_logs: null, latest_id: null, latest_recorded_at: null });
  const [dbBusy, setDbBusy] = useState(false);
  const [dbFeedback, setDbFeedback] = useState(null);
  const [dbResetConfirm, setDbResetConfirm] = useState(false);
  const [injectSensor, setInjectSensor] = useState('thp'); // 'thp' | 'wind' | 'dir' | 'rain' | 'solar'
  const [injectValues, setInjectValues] = useState({
    temp: '28.5',
    hum: '67.0',
    press: '924.2',
    wind_speed: '6.5',
    wind_dir: '135',
    rain: '2.4',
    solar: '880'
  });

  // State Sidebar Khusus Dev Mode untuk Kelola Role Admin (Tanpa Menampilkan User Normal)
  const [adminSidebarOpen, setAdminSidebarOpen] = useState(false);
  // v2: daftar admin hanya diambil dari server (Dev Mode). Tidak ada lagi akun/sandi bawaan di browser.
  const [adminList, setAdminList] = useState([]);
  // Dipertahankan agar kode tampilan lama tetap jalan; TIDAK dipakai untuk autentikasi.
  const [registeredUsers, setRegisteredUsers] = useState([]);

  const [newAdminForm, setNewAdminForm] = useState({ name: '', username: '', password: '' });
  const [adminMsg, setAdminMsg] = useState('');

  // State Pop-up Hampir Satu Layar "Green House" Khusus Role Admin (RBAC + ABAC)
  const [greenHouseOpen, setGreenHouseOpen] = useState(false);
  // v2: stasiun yang ditampilkan (kosong = stasiun utama server), daftar stasiun, dan keluaran v1.7 terakhir
  const [namaStasiun, setNamaStasiun] = useState(''); // dari payload.stasiun (/api/weather/live)
  const [stasiunPilihan, setStasiunPilihan] = useState('');
  const [daftarStasiun, setDaftarStasiun] = useState([]);
  const [v17, setV17] = useState(null);
  const [tekananRata24, setTekananRata24] = useState(null);
  const [hijriah, setHijriah] = useState(null);       // v2.4: tanggal Hijriah resmi Kemenag (null = tidak ditampilkan)
  const [catatanSensor, setCatatanSensor] = useState({}); // v2.4: catatan kerusakan sensor dari server

  // Kontrol Simulasi (Hanya dapat diubah saat currentUser?.role === 'dev')
  const [userMode, setUserMode] = useState('normal'); // 'normal' | 'petani'
  const [scenario, setScenario] = useState('live');   // 'live' | 'cerah' | 'berangin' | 'hujan'
  const [timeOfDay, setTimeOfDay] = useState('siang'); // 'siang' | 'sore' | 'malam'
  const [data, setData] = useState({
    id: 'live',
    temp: 0.0,
    hum: 0.0,
    press: 924.0,
    windSpeed: 0.0,
    windDir: 0,
    rain: 0.0,
    rainTotal: 0.0,
    solar: 0
  });
  const [activeSensor, setActiveSensor] = useState('RK100-02');
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Status koneksi nyata dari RS485 Data Logger (ONLINE per sensor hanya jika ada kiriman data terbaru ke backend)
  const [sensorStatus, setSensorStatus] = useState({
    online: false,
    onlineCount: 0,
    health: { thp: false, wind: false, dir: false, rain: false, solar: false },
    lastSeenSeconds: null,
    timeoutSeconds: 60,
    source: 'RS485_OFFLINE_NO_DATA'
  });
  // State fallback logo apabila file /logo/UNIKOM.png belum diganti dengan gambar asli
  const [logoError, setLogoError] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const isDev = currentUser?.role === 'dev';
  const isAdmin = currentUser?.role === 'admin';

  // Sinkronisasi sesi user yang sedang login ke localStorage agar tetap login saat halaman di-refresh
  useEffect(() => {
    try {
      if (currentUser) {
        localStorage.setItem('aws_dipatiukur_current_user', JSON.stringify(currentUser));
      } else {
        localStorage.removeItem('aws_dipatiukur_current_user');
      }
    } catch {
      // ignore
    }
  }, [currentUser]);

  // v2: hapus sisa daftar akun+sandi yang dulu disimpan di localStorage browser
  useEffect(() => {
    try {
      localStorage.removeItem('aws_dipatiukur_admins');
      localStorage.removeItem('aws_dipatiukur_users');
    } catch {
      // ignore
    }
  }, []);

  // v2: semua permintaan ke endpoint terlindungi membawa token JWT; 401 = sesi berakhir -> logout
  const authFetch = useCallback(
    async (url, opts = {}) => {
      const headers = { ...(opts.headers || {}) };
      if (currentUser?.access_token) headers.Authorization = `Bearer ${currentUser.access_token}`;
      const res = await fetch(url, { ...opts, headers });
      if (res.status === 401 && currentUser) setCurrentUser(null);
      return res;
    },
    [currentUser]
  );

  useEffect(() => {
    const clock = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(clock);
  }, []);

  // Muat daftar Admin dari FastAPI PostgreSQL jika terbuka di Dev Mode
  useEffect(() => {
    if (!isDev || !adminSidebarOpen) return;
    const muatAdmin = async () => {
      try {
        const res = await authFetch(`${API_BASE}/api/dev/admins`);
        const rows = res.ok ? await res.json() : null;
        if (Array.isArray(rows)) setAdminList(rows);
      } catch {
        // server tidak terjangkau: daftar tetap seperti sebelumnya
      }
    };
    muatAdmin();
  }, [isDev, adminSidebarOpen, authFetch]);

  const handleScenarioChange = (nextScenario) => {
    setScenario(nextScenario);
    if (nextScenario !== 'live' && SCENARIOS[nextScenario]) {
      setData(SCENARIOS[nextScenario]);
    }
  };

  const handleResetRain = (e) => {
    e.stopPropagation();
    setData((prev) => ({ ...prev, rain: 0.0 }));
  };

  // Mode LIVE & Pemantauan Status Koneksi RS485 Data Logger:
  // Memantau /api/weather/live untuk status ONLINE/OFFLINE sensor, dan memperbarui data saat mode LIVE
  useEffect(() => {
    const effectiveScenario = isDev ? scenario : 'live';
    let tick = 0;

    const pollLiveWeather = () => {
      tick += 1;
      fetch(`${API_BASE}/api/weather/live${stasiunPilihan ? `?stasiun=${encodeURIComponent(stasiunPilihan)}` : ''}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((payload) => {
          if (payload && payload.sensors) {
            const isOnline = Boolean(payload.sensors_online);
            const fallbackHealth = {
              thp: isOnline,
              wind: isOnline,
              dir: isOnline,
              rain: isOnline,
              solar: isOnline
            };
            const health = payload.sensor_health
              ? {
                  thp: Boolean(payload.sensor_health.thp),
                  wind: Boolean(payload.sensor_health.wind),
                  dir: Boolean(payload.sensor_health.dir),
                  rain: Boolean(payload.sensor_health.rain),
                  solar: Boolean(payload.sensor_health.solar)
                }
              : fallbackHealth;
            const onlineCount =
              typeof payload.online_count === 'number'
                ? payload.online_count
                : Object.values(health).filter(Boolean).length;

            setSensorStatus({
              online: onlineCount > 0,
              onlineCount,
              health,
              lastSeenSeconds:
                typeof payload.last_seen_seconds === 'number' ? payload.last_seen_seconds : null,
              timeoutSeconds: payload.offline_timeout_seconds ?? 60,
              source: payload.source || 'RS485_OFFLINE_NO_DATA'
            });
            setCatatanSensor(payload.catatan_sensor && typeof payload.catatan_sensor === 'object' ? payload.catatan_sensor : {});
            if (typeof payload.stasiun === 'string' && payload.stasiun) {
              setNamaStasiun(payload.stasiun);
            }
            if (effectiveScenario === 'live') {
              setData({
                id: 'live',
                temp: payload.sensors.temp,
                hum: payload.sensors.hum,
                press: payload.sensors.press,
                windSpeed: payload.sensors.wind_speed,
                windDir: payload.sensors.wind_dir,
                rain: payload.sensors.rain,
                rainTotal:
                  typeof payload.sensors.rain_total === 'number'
                    ? payload.sensors.rain_total
                    : payload.sensors.rain,
                solar: payload.sensors.solar
              });
            }
          } else {
            throw new Error('Live endpoint invalid');
          }
        })
        .catch(() => {
          setSensorStatus((prev) => ({
            ...prev,
            online: false,
            onlineCount: 0,
            health: { thp: false, wind: false, dir: false, rain: false, solar: false },
            source: 'BACKEND_UNREACHABLE'
          }));
        });
    };

    pollLiveWeather();
    const timer = setInterval(pollLiveWeather, 3500);

    return () => clearInterval(timer);
  }, [scenario, isDev, stasiunPilihan]);

  // v2: daftar stasiun (untuk pemilih lokasi) - diperbarui tiap 5 menit
  useEffect(() => {
    const muat = () =>
      fetch(`${API_BASE}/api/stasiun`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => j && Array.isArray(j.stasiun) && setDaftarStasiun(j.stasiun))
        .catch(() => {});
    muat();
    const t = setInterval(muat, 300000);
    return () => clearInterval(t);
  }, []);

  // v2: keluaran sistem kecerdasan v1.7 untuk stasiun yang sedang ditampilkan - tiap 60 detik
  useEffect(() => {
    if (!namaStasiun) return undefined;
    let batal = false;
    const muat = () =>
      fetch(`${API_BASE}/api/v17/terbaru?stasiun=${encodeURIComponent(namaStasiun)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => !batal && setV17(j))
        .catch(() => {});
    const muatTekanan = () =>
      fetch(`${API_BASE}/api/data/ringkasan?stasiun=${encodeURIComponent(namaStasiun)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => !batal && setTekananRata24(j?.statistik_24_jam?.press?.rata ?? null))
        .catch(() => {});
    muat();
    muatTekanan();
    const t = setInterval(muat, 60000);
    const t2 = setInterval(muatTekanan, 300000);
    return () => {
      batal = true;
      clearInterval(t);
      clearInterval(t2);
    };
  }, [namaStasiun]);

  // v2.4: tanggal Hijriah dari tabel resmi Kemenag di server; gagal/di luar tabel -> tidak ditampilkan
  useEffect(() => {
    let batal = false;
    const muat = () =>
      fetch(`${API_BASE}/api/hijriah`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => !batal && setHijriah(j && j.tersedia ? j : null))
        .catch(() => !batal && setHijriah(null));
    muat();
    const t = setInterval(muat, 30 * 60 * 1000);
    return () => {
      batal = true;
      clearInterval(t);
    };
  }, []);

  // Auto-dismiss notifikasi toast login/register setelah 4.5 detik
  useEffect(() => {
    if (!authToast) return;
    const t = setTimeout(() => setAuthToast(null), 4500);
    return () => clearTimeout(t);
  }, [authToast]);

  // Muat konfigurasi Google Sign-In dari backend (/api/auth/config)
  useEffect(() => {
    fetch(`${API_BASE}/api/auth/config`)
      .then((res) => (res.ok ? res.json() : null))
      .then((cfg) => {
        if (cfg && typeof cfg.google_client_id === 'string' && cfg.google_client_id) {
          setGoogleClientId(cfg.google_client_id);
        }
      })
      .catch(() => {
        // ignore if offline
      });
  }, []);

  // Hitung mundur 5 menit masa berlaku OTP & cooldown 60 detik kirim ulang
  const hasActiveOtpTimer = otpCountdown > 0 || otpResendCooldown > 0;
  useEffect(() => {
    if (!hasActiveOtpTimer) return;
    const timer = setInterval(() => {
      setOtpCountdown((prev) => (prev > 0 ? prev - 1 : 0));
      setOtpResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActiveOtpTimer]);

  // Kirim permintaan OTP 6 digit reset password ke Gmail (berlaku 5 menit)
  const handleRequestForgotOtp = async (e) => {
    if (e) e.preventDefault();
    setForgotFeedback(null);
    const cleanEmail = forgotForm.email.trim().toLowerCase();
    if (!cleanEmail.endsWith('@gmail.com') || cleanEmail.length <= '@gmail.com'.length) {
      setForgotFeedback({ type: 'error', text: 'Masukkan alamat Gmail terdaftar (@gmail.com).' });
      return;
    }

    setForgotBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail })
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        setForgotStep('otp');
        setOtpCountdown(body?.expires_in_seconds || 300);
        setOtpResendCooldown(60);
        setForgotFeedback({
          type: 'success',
          text: body?.message || `Kode OTP 6 digit dikirim ke ${cleanEmail} (berlaku 5 menit).`
        });
      } else {
        setForgotFeedback({ type: 'error', text: body?.detail || 'Gagal mengirim kode OTP.' });
      }
    } catch {
      setForgotFeedback({ type: 'error', text: 'Tidak dapat terhubung ke server.' });
    }
    setForgotBusy(false);
  };

  // Verifikasi OTP 6 digit sekali pakai & simpan password baru
  const handleVerifyForgotOtp = async (e) => {
    e.preventDefault();
    setForgotFeedback(null);

    const cleanEmail = forgotForm.email.trim().toLowerCase();
    const cleanOtp = forgotForm.otp.trim();
    const newPwd = forgotForm.newPassword.trim();
    const confPwd = forgotForm.confirmPassword.trim();

    if (cleanOtp.length !== 6 || !/^\d{6}$/.test(cleanOtp)) {
      setForgotFeedback({ type: 'error', text: 'Masukkan 6 digit angka kode OTP dari Gmail Anda.' });
      return;
    }
    if (newPwd.length < 8) {
      setForgotFeedback({ type: 'error', text: 'Password baru minimal harus 8 karakter.' });
      return;
    }
    if (newPwd !== confPwd) {
      setForgotFeedback({ type: 'error', text: 'Konfirmasi password baru tidak cocok.' });
      return;
    }

    setForgotBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          otp: cleanOtp,
          new_password: newPwd
        })
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        setAuthTab('login');
        setAuthForm({ email: '', username: cleanEmail, password: '' });
        setForgotStep('email');
        setForgotForm({ email: '', otp: '', newPassword: '', confirmPassword: '' });
        setOtpCountdown(0);
        setOtpResendCooldown(0);
        setForgotFeedback(null);
        setAuthToast({
          id: Date.now(),
          type: 'login',
          title: 'Password Berhasil Direset',
          subtitle: 'Silakan login menggunakan password baru Anda',
          role: 'Keamanan'
        });
      } else {
        setForgotFeedback({ type: 'error', text: body?.detail || 'Verifikasi OTP gagal.' });
      }
    } catch {
      setForgotFeedback({ type: 'error', text: 'Tidak dapat terhubung ke server.' });
    }
    setForgotBusy(false);
  };

  const triggerAuthSuccess = (userObj, isRegister = false, pushEnabled = false) => {
    setCurrentUser(userObj);
    setAuthModalOpen(false);
    setPushConfirmOpen(false);
    setShowPassword(false);
    setAuthForm({ email: '', username: '', password: '' });

    const roleLabel =
      userObj.role === 'dev'
        ? 'Dev Mode'
        : userObj.role === 'admin'
          ? 'Admin Stasiun'
          : 'Pengguna';

    const title = isRegister
      ? `Registrasi Berhasil, ${userObj.name || userObj.username}!`
      : `Selamat Datang, ${userObj.name || userObj.username}!`;
    const subtitle = isRegister
      ? pushEnabled
        ? 'Akun terdaftar • Notifikasi peringatan cuaca aktif'
        : 'Akun terdaftar dan otomatis masuk ke dashboard'
      : `Berhasil masuk sebagai ${roleLabel}`;

    setAuthToast({
      id: Date.now(),
      type: isRegister ? 'register' : 'login',
      title,
      subtitle,
      role: roleLabel,
      pushEnabled
    });

    // Kirim Native Browser Push Notification jika browser sudah memberi izin
    try {
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        new Notification(title, {
          body: subtitle,
          icon: '/logo/UNIKOM.png'
        });
      }
    } catch {
      // ignore if browser blocks Notification constructor
    }
  };

  // Render tombol resmi Google Sign-In saat modal Login dibuka
  useEffect(() => {
    if (!authModalOpen || authTab !== 'login' || !googleClientId) return;
    const container = googleBtnRef.current;
    if (!container) return;

    const initGoogleButton = () => {
      if (typeof window === 'undefined' || !window.google?.accounts?.id) return false;
      container.innerHTML = '';
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (response) => {
          if (!response?.credential) return;
          setGoogleLoading(true);
          setAuthError('');
          try {
            const res = await fetch(`${API_BASE}/api/auth/google`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ credential: response.credential })
            });
            const dataRes = await res.json().catch(() => null);
            if (res.ok && dataRes) {
              triggerAuthSuccess(dataRes, false, Boolean(dataRes.push_enabled));
            } else {
              setAuthError(dataRes?.detail || 'Login dengan Google gagal.');
            }
          } catch {
            setAuthError('Tidak dapat terhubung ke server untuk login Google.');
          }
          setGoogleLoading(false);
        }
      });
      window.google.accounts.id.renderButton(container, {
        theme: 'filled_black',
        size: 'large',
        shape: 'pill',
        width: 320,
        text: 'signin_with',
        locale: 'id'
      });
      return true;
    };

    if (!initGoogleButton()) {
      const retry = setInterval(() => {
        if (initGoogleButton()) clearInterval(retry);
      }, 400);
      return () => clearInterval(retry);
    }
  }, [authModalOpen, authTab, googleClientId]);

  // Eksekusi proses Login / Register ke Backend FastAPI PostgreSQL (atau fallback lokal)
  const executeAuthRequest = async (mode, pushEnabled = false) => {

    // 1. Coba verifikasi ke Backend FastAPI PostgreSQL terlebih dahulu
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const requestBody =
        mode === 'register' ? { ...authForm, push_enabled: pushEnabled } : authForm;
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody)
      });

      if (res.ok) {
        const userObj = await res.json();
        triggerAuthSuccess(userObj, mode === 'register', pushEnabled);
        return;
      } else {
        const errData = await res.json().catch(() => null);
        setPushConfirmOpen(false);
        setAuthError(
          mode === 'login'
            ? 'Username atau Password salah'
            : errData?.detail || 'Registrasi gagal'
        );
        return;
      }
    } catch {
      // v2: tidak ada lagi login "offline" dengan sandi tertanam di kode (dulu dev123/admin123 terbaca publik)
      setPushConfirmOpen(false);
      setAuthError('Server tidak dapat dihubungi. Periksa koneksi internet lalu coba lagi.');
    }
  };

  // Handler Konfirmasi Push Notification saat Register
  const handleConfirmRegisterPush = async (allowPush) => {
    let pushGranted = false;
    if (allowPush) {
      try {
        if (typeof window !== 'undefined' && 'Notification' in window) {
          const perm =
            Notification.permission === 'granted'
              ? 'granted'
              : await Notification.requestPermission();
          pushGranted = perm === 'granted';
        }
      } catch {
        pushGranted = false;
      }
      try {
        localStorage.setItem('aws_dipatiukur_push_pref', pushGranted ? 'granted' : 'requested');
      } catch {
        // ignore
      }
    } else {
      try {
        localStorage.setItem('aws_dipatiukur_push_pref', 'declined');
      } catch {
        // ignore
      }
    }
    await executeAuthRequest('register', pushGranted);
  };

  // Handler Login & Register (Validasi Ketat RBAC + ABAC ke FastAPI PostgreSQL & Database Terdaftar)
  // User atau password asal yang tidak terdaftar di database TIDAK BISA LOGIN.
  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');

    const email = (authForm.email || '').trim().toLowerCase();
    const uname = authForm.username.trim().toLowerCase();
    const pwd = authForm.password.trim();

    if (!uname || !pwd || (authTab === 'register' && !email)) {
      setAuthError('Mohon lengkapi semua kolom.');
      return;
    }

    // Validasi khusus saat Register User (Email wajib @gmail.com & Password minimal 8 karakter)
    if (authTab === 'register') {
      const isValidGmail =
        email.endsWith('@gmail.com') &&
        email.length > '@gmail.com'.length &&
        !email.includes(' ');
      if (!isValidGmail) {
        setAuthError('Email salah! Wajib menggunakan @gmail.com');
        return;
      }
      if (pwd.length < 8) {
        setAuthError('Password minimal harus 8 karakter');
        return;
      }
      // Tampilkan dialog konfirmasi Push Notification sebelum menyelesaikan regis
      setPushConfirmOpen(true);
      return;
    }

    // Validasi login sepenuhnya dilakukan server (sandi di-hash bcrypt, peran dari database)

    await executeAuthRequest('login', false);
  };

  const handleLogout = () => {
    setLogoutConfirmOpen(false);
    setProfileMenuOpen(false);
    setAccountModalOpen(false);
    setCurrentUser(null);
    setAdminSidebarOpen(false);
    setGreenHouseOpen(false);
    setDrawerOpen(false);
    setDbModalOpen(false);
    setUserMode('normal');
    setScenario('live');
  };

  // Muat ringkasan tabel sensor_logs untuk pop-up Database Dev Mode
  const loadDbStats = async () => {
    try {
      const res = await authFetch(`${API_BASE}/api/dev/database/stats`);
      if (res.ok) {
        const info = await res.json();
        setDbStats(info);
      }
    } catch {
      // ignore offline
    }
  };

  const openDbModal = () => {
    setDbFeedback(null);
    setDbResetConfirm(false);
    setDbModalOpen(true);
    loadDbStats();
  };

  // 1. Hapus seluruh data sensor (sensor_logs) dari ID 1 hingga saat ini agar fresh
  const handleResetSensorDb = async () => {
    setDbBusy(true);
    setDbFeedback(null);
    try {
      const res = await authFetch(`${API_BASE}/api/dev/database/sensors?konfirmasi=HAPUS`, { method: 'DELETE' });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        setDbResetConfirm(false);
        setDbFeedback({
          type: 'success',
          text: body?.message || 'Seluruh database sensor berhasil dihapus dan ID direset ke 1.'
        });
        setData({
          id: 'live',
          temp: 0.0,
          hum: 0.0,
          press: 924.0,
          windSpeed: 0.0,
          windDir: 0,
          rain: 0.0,
          rainTotal: 0.0,
          solar: 0
        });
        setHistory3h([]);
        setSensorStatus((prev) => ({
          ...prev,
          online: false,
          onlineCount: 0,
          health: { thp: false, wind: false, dir: false, rain: false, solar: false },
          lastSeenSeconds: null,
          source: 'RS485_OFFLINE_NO_DATA'
        }));
        setAuthToast({
          id: Date.now(),
          type: 'login',
          title: 'Database Sensor Direset',
          subtitle: 'Semua baris sensor_logs dihapus dan urutan ID mulai dari 1',
          role: 'Dev Mode'
        });
        await loadDbStats();
      } else {
        setDbFeedback({ type: 'error', text: body?.detail || 'Gagal menghapus database sensor.' });
      }
    } catch {
      setDbFeedback({ type: 'error', text: 'Tidak dapat terhubung ke server backend.' });
    }
    setDbBusy(false);
  };

  // 2. Testing Inject 1x dummy data untuk 1 dari 5 sensor pilihan
  const handleDevInjectSensor = async (e) => {
    e.preventDefault();
    setDbBusy(true);
    setDbFeedback(null);

    const payload = { sensor: injectSensor };
    if (injectSensor === 'thp') {
      payload.temp = parseFloat(injectValues.temp);
      payload.hum = parseFloat(injectValues.hum);
      payload.press = parseFloat(injectValues.press);
    } else if (injectSensor === 'wind') {
      payload.wind_speed = parseFloat(injectValues.wind_speed);
    } else if (injectSensor === 'dir') {
      payload.wind_dir = parseFloat(injectValues.wind_dir);
    } else if (injectSensor === 'rain') {
      payload.rain = parseFloat(injectValues.rain);
    } else if (injectSensor === 'solar') {
      payload.solar = parseFloat(injectValues.solar);
    }

    try {
      const res = await authFetch(`${API_BASE}/api/dev/database/inject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        const sensorNames = {
          thp: 'RK330-01B (Suhu, Lembap & Tekanan)',
          wind: 'RK100-02 (Kecepatan Angin)',
          dir: 'RK110-02 (Arah Angin)',
          rain: 'RK400-04 (Curah Hujan)',
          solar: 'RK200-04 (Radiasi Matahari)'
        };
        setDbFeedback({
          type: 'success',
          text: `Berhasil inject 1x data ${sensorNames[injectSensor]} (ID #${body?.id}, WIB: ${body?.recorded_at?.replace('T', ' ').slice(0, 19) || 'tercatat'}).`
        });
        setAuthToast({
          id: Date.now(),
          type: 'login',
          title: 'Testing Inject Berhasil',
          subtitle: `1x data ${sensorNames[injectSensor]} tersimpan ke PostgreSQL`,
          role: 'Dev Mode'
        });
        await loadDbStats();
      } else {
        setDbFeedback({ type: 'error', text: body?.detail || 'Gagal inject data dummy.' });
      }
    } catch {
      setDbFeedback({ type: 'error', text: 'Tidak dapat terhubung ke server backend.' });
    }
    setDbBusy(false);
  };

  // Buka popup Profile / Setting dari dropdown profile header
  const openAccountModal = (tab = 'profile') => {
    if (!currentUser) return;
    setProfileMenuOpen(false);
    setAccountTab(tab);
    setProfileForm({
      name: currentUser.name || currentUser.username || '',
      avatarUrl: currentUser.avatar_url || null,
      pushEnabled: Boolean(currentUser.push_enabled)
    });
    setProfileFeedback(null);
    setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    setPasswordFeedback(null);
    setShowAccountPwd({ current: false, next: false, confirm: false, deleteAcc: false });
    setDeleteConfirmStep(false);
    setDeletePassword('');
    setDeleteFeedback(null);
    setAccountModalOpen(true);
  };

  // Kompres dan ubah foto profil menjadi data URL ringan (maks 240x240)
  const handleAvatarFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setProfileFeedback({ type: 'error', text: 'File harus berupa gambar (PNG/JPG/WebP).' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSize = 240;
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const compressed = canvas.toDataURL('image/jpeg', 0.85);
          setProfileForm((prev) => ({ ...prev, avatarUrl: compressed }));
          setProfileFeedback(null);
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  // Simpan perubahan Profile (Nama, Foto Profil, & Status Push Notification)
  const persistProfileUpdate = async ({ nextName, nextAvatarUrl, clearAvatar = false, nextPush }) => {
    if (!currentUser) return false;
    const cleanName = (nextName ?? profileForm.name).trim();
    if (!cleanName) {
      setProfileFeedback({ type: 'error', text: 'Nama tidak boleh kosong.' });
      return false;
    }

    setProfileSaving(true);
    setProfileFeedback(null);
    let updatedUser = {
      ...currentUser,
      name: cleanName,
      avatar_url: clearAvatar ? null : (nextAvatarUrl !== undefined ? nextAvatarUrl : profileForm.avatarUrl),
      push_enabled: nextPush !== undefined ? Boolean(nextPush) : Boolean(profileForm.pushEnabled)
    };

    try {
      const res = await authFetch(`${API_BASE}/api/users/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: currentUser.username,
          name: cleanName,
          avatar_url: clearAvatar ? null : (nextAvatarUrl !== undefined ? nextAvatarUrl : profileForm.avatarUrl),
          clear_avatar: clearAvatar,
          push_enabled: nextPush !== undefined ? Boolean(nextPush) : Boolean(profileForm.pushEnabled)
        })
      });

      if (res.ok) {
        updatedUser = { ...(await res.json()), access_token: currentUser.access_token };
      } else {
        const errData = await res.json().catch(() => null);
        setProfileFeedback({ type: 'error', text: errData?.detail || 'Gagal menyimpan profil.' });
        setProfileSaving(false);
        return false;
      }
    } catch {
      setProfileFeedback({ type: 'error', text: 'Server tidak dapat dihubungi. Profil belum tersimpan.' });
      setProfileSaving(false);
      return false;
    }

    setCurrentUser(updatedUser);
    if (updatedUser.role === 'admin') {
      setAdminList((prev) =>
        prev.map((a) =>
          a.username.toLowerCase() === updatedUser.username.toLowerCase()
            ? { ...a, name: updatedUser.name }
            : a
        )
      );
    } else if (updatedUser.role === 'user') {
      setRegisteredUsers((prev) =>
        prev.map((u) =>
          u.username.toLowerCase() === updatedUser.username.toLowerCase()
            ? { ...u, name: updatedUser.name }
            : u
        )
      );
    }

    setProfileSaving(false);
    setProfileFeedback({ type: 'success', text: 'Profil berhasil diperbarui.' });
    return true;
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    const ok = await persistProfileUpdate({
      nextName: profileForm.name,
      nextAvatarUrl: profileForm.avatarUrl,
      clearAvatar: profileForm.avatarUrl === null,
      nextPush: profileForm.pushEnabled
    });
    if (ok) {
      setAuthToast({
        id: Date.now(),
        type: 'login',
        title: 'Profil Disimpan',
        subtitle: `Perubahan profil untuk ${profileForm.name.trim()} telah aktif`,
        role: currentUser?.role === 'dev' ? 'Dev Mode' : currentUser?.role === 'admin' ? 'Admin Stasiun' : 'Pengguna'
      });
    }
  };

  // Toggle Enable/Disable Push Notification langsung di Profile
  const handleTogglePushNotification = async () => {
    const nextState = !profileForm.pushEnabled;
    if (nextState) {
      try {
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission !== 'granted') {
          await Notification.requestPermission();
        }
      } catch {
        // ignore browser permission block
      }
    }
    try {
      localStorage.setItem('aws_dipatiukur_push_pref', nextState ? 'granted' : 'disabled');
    } catch {
      // ignore
    }
    setProfileForm((prev) => ({ ...prev, pushEnabled: nextState }));
    const ok = await persistProfileUpdate({
      nextName: profileForm.name || currentUser?.name,
      nextAvatarUrl: profileForm.avatarUrl,
      clearAvatar: profileForm.avatarUrl === null,
      nextPush: nextState
    });
    if (ok) {
      setProfileFeedback({
        type: 'success',
        text: nextState
          ? 'Push Notification diaktifkan (notifikasi fuzzy cuaca akan menyusul).'
          : 'Push Notification dinonaktifkan.'
      });
    }
  };

  // Handler Ganti Password di Tab Setting
  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    setPasswordFeedback(null);

    const curPwd = passwordForm.currentPassword.trim();
    const newPwd = passwordForm.newPassword.trim();
    const confPwd = passwordForm.confirmPassword.trim();

    if (!curPwd || !newPwd || !confPwd) {
      setPasswordFeedback({ type: 'error', text: 'Lengkapi seluruh kolom password.' });
      return;
    }
    if (newPwd.length < 8) {
      setPasswordFeedback({ type: 'error', text: 'Password baru minimal harus 8 karakter.' });
      return;
    }
    if (newPwd !== confPwd) {
      setPasswordFeedback({ type: 'error', text: 'Konfirmasi password baru tidak cocok.' });
      return;
    }

    setPasswordSaving(true);
    try {
      const res = await authFetch(`${API_BASE}/api/users/password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: currentUser.username,
          current_password: curPwd,
          new_password: newPwd
        })
      });

      if (res.ok) {
        if (currentUser.role === 'admin') {
          setAdminList((prev) =>
            prev.map((a) =>
              a.username.toLowerCase() === currentUser.username.toLowerCase()
                ? a
                : a
            )
          );
        } else if (currentUser.role === 'user') {
          setRegisteredUsers((prev) =>
            prev.map((u) =>
              u.username.toLowerCase() === currentUser.username.toLowerCase()
                ? u
                : u
            )
          );
        }
        setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
        setPasswordFeedback({ type: 'success', text: 'Password berhasil diperbarui & terenkripsi bcrypt.' });
        setAuthToast({
          id: Date.now(),
          type: 'login',
          title: 'Password Diperbarui',
          subtitle: 'Gunakan password baru Anda saat login berikutnya',
          role: currentUser.role === 'dev' ? 'Dev Mode' : currentUser.role === 'admin' ? 'Admin Stasiun' : 'Pengguna'
        });
        setPasswordSaving(false);
        return;
      } else {
        const errData = await res.json().catch(() => null);
        setPasswordFeedback({ type: 'error', text: errData?.detail || 'Gagal mengganti password.' });
        setPasswordSaving(false);
        return;
      }
    } catch {
      // Fallback jika backend offline
    }

    setPasswordFeedback({ type: 'error', text: 'Tidak dapat terhubung ke server untuk mengganti password.' });
    setPasswordSaving(false);
  };

  // Handler Hapus Akun di Tab Setting
  const handleDeleteAccount = async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    setDeleteFeedback(null);

    if (!deletePassword.trim()) {
      setDeleteFeedback({ type: 'error', text: 'Masukkan password Anda untuk konfirmasi penghapusan akun.' });
      return;
    }

    setDeleteProcessing(true);
    try {
      const res = await authFetch(`${API_BASE}/api/users/account`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: currentUser.username,
          password: deletePassword.trim()
        })
      });

      if (res.ok) {
        const deletedUsername = currentUser.username;
        if (currentUser.role === 'admin') {
          setAdminList((prev) =>
            prev.filter((a) => a.username.toLowerCase() !== deletedUsername.toLowerCase())
          );
        } else if (currentUser.role === 'user') {
          setRegisteredUsers((prev) =>
            prev.filter((u) => u.username.toLowerCase() !== deletedUsername.toLowerCase())
          );
        }
        setDeleteProcessing(false);
        handleLogout();
        setAuthToast({
          id: Date.now(),
          type: 'login',
          title: 'Akun Dihapus',
          subtitle: `Akun @${deletedUsername} telah dihapus permanen dari sistem`,
          role: 'Selesai'
        });
        return;
      } else {
        const errData = await res.json().catch(() => null);
        setDeleteFeedback({ type: 'error', text: errData?.detail || 'Gagal menghapus akun.' });
        setDeleteProcessing(false);
        return;
      }
    } catch {
      // Fallback error koneksi
    }

    setDeleteFeedback({ type: 'error', text: 'Tidak dapat terhubung ke server untuk menghapus akun.' });
    setDeleteProcessing(false);
  };

  // Handler Tambah Role Admin di Sidebar Dev Mode (Menyimpan password agar Admin tersebut langsung bisa Login di halaman yang sama)
  const handleAddAdmin = async (e) => {
    e.preventDefault();
    setAdminMsg('');
    const cleanName = newAdminForm.name.trim();
    const cleanUname = newAdminForm.username.trim().toLowerCase();
    const cleanPwd = newAdminForm.password.trim();

    if (!cleanName || !cleanUname || !cleanPwd) {
      setAdminMsg('Lengkapi nama, username, dan password admin.');
      return;
    }

    if (
      cleanUname === 'dev' ||
      adminList.some((a) => a.username.toLowerCase() === cleanUname) ||
      registeredUsers.some((u) => u.username.toLowerCase() === cleanUname)
    ) {
      setAdminMsg('Username sudah terpakai. Gunakan username lain.');
      return;
    }

    try {
      const res = await authFetch(`${API_BASE}/api/dev/admins`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newAdminForm)
      });
      if (res.ok) {
        const created = await res.json();
        setAdminList((prev) => [created, ...prev]);
        setNewAdminForm({ name: '', username: '', password: '' });
        setAdminMsg(`Admin @${cleanUname} berhasil didaftarkan & siap digunakan login.`);
        return;
      }
      const err = await res.json().catch(() => null);
      setAdminMsg(err?.detail || 'Gagal mendaftarkan admin.');
    } catch {
      setAdminMsg('Server tidak dapat dihubungi. Admin belum didaftarkan.');
    }
  };

  const handleRemoveAdmin = async (id) => {
    try {
      const res = await authFetch(`${API_BASE}/api/dev/admins/${id}`, { method: 'DELETE' });
      if (res.ok) setAdminList((prev) => prev.filter((a) => a.id !== id));
    } catch {
      setAdminMsg('Server tidak dapat dihubungi. Admin belum dihapus.');
    }
  };

  // Jika bukan Dev Mode, paksa tampilan ke Mode Normal & Waktu Real-Time
  const effectiveUserMode = isDev ? userMode : 'normal';
  const effectiveTimeOfDay = isDev ? timeOfDay : getRealTimeOfDay(now);

  const theme = getWeatherTheme(data);
  const decision = evaluateUniversalDecision(data, effectiveUserMode);
  const windKmh = data.windSpeed * 3.6;
  const anginRusak = Boolean(catatanSensor && catatanSensor.wind);
  const windCard = getCardinal(data.windDir);
  const rainTips = Math.round(data.rain / 0.2);

  const timeFormatted = now.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit'
  });
  const dateDay = now.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short'
  });
  const dateYear = now.getFullYear();

  // ==========================================================================
  // KELIMA SENSOR RIKA DALAM BENTUK KARTU VISUAL ANIMASI TRANSPARAN (MINIM TEKS)
  // Menggunakan nilai numerik murni (numVal) agar seluruh angka bertransisi spring halus
  // ==========================================================================
  const selisihTekanan = tekananRata24 === null || !data.press ? null : data.press - tekananRata24;
  const fiveAnimatedCards = [
    {
      model: 'RK100-02',
      label: 'Angin',
      numVal: anginRusak ? null : windKmh,
      decimals: 1,
      textVal: anginRusak ? 'Tidak ada data' : null,
      unit: anginRusak ? '' : 'km/j',
      badge: anginRusak ? 'Periksa kabel' : windKmh < 15 ? 'Tenang' : windKmh < 30 ? 'Sedang' : 'Kencang',
      status: anginRusak ? 'danger' : windKmh < 15 ? 'safe' : windKmh < 30 ? 'warn' : 'danger',
      pct: anginRusak ? 0 : Math.min(100, (windKmh / 45) * 100),
      Icon: Wind
    },
    {
      model: 'RK110-02',
      label: 'Arah',
      numVal: null,
      decimals: 0,
      textVal: windCard.full,
      unit: `${Math.round(data.windDir)}°`,
      badge: windCard.short,
      status: 'safe',
      pct: (data.windDir / 360) * 100,
      Icon: Compass
    },
    {
      model: 'RK400-04',
      label: 'Hujan',
      numVal: data.rain,
      decimals: 1,
      textVal: null,
      unit: 'mm',
      badge: data.rain === 0 ? 'Kering' : data.rain < 10 ? 'Gerimis' : 'Lebat',
      status: data.rain === 0 ? 'safe' : data.rain < 10 ? 'warn' : 'danger',
      pct: Math.min(100, (data.rain / 40) * 100),
      canReset: data.rain > 0,
      Icon: CloudRain
    },
    {
      model: 'RK200-04',
      label: 'Surya',
      numVal: data.solar,
      decimals: 0,
      textVal: null,
      unit: 'W/m²',
      badge: data.solar >= 550 ? 'Terik' : data.solar >= 250 ? 'Cukup' : 'Redup',
      status: data.solar >= 550 ? 'safe' : data.solar >= 250 ? 'warn' : 'danger',
      pct: Math.min(100, (data.solar / 1500) * 100),
      Icon: Sun
    },
    {
      model: 'RK330-01',
      label: 'Tekanan',
      numVal: data.press,
      decimals: 1,
      textVal: null,
      unit: 'hPa',
      // v2: dibandingkan dengan rata-rata 24 jam stasiun itu sendiri (berlaku di ketinggian mana pun).
      // Turun > 2 hPa dari rata-rata = tanda cuaca bisa berubah; tanpa data 24 jam dianggap stabil.
      badge: selisihTekanan === null ? 'Stabil' : selisihTekanan <= -2 ? 'Turun' : selisihTekanan >= 2 ? 'Naik' : 'Stabil',
      status: selisihTekanan !== null && selisihTekanan <= -2 ? 'warn' : 'safe',
      pct: Math.min(100, Math.max(10, 50 + (selisihTekanan || 0) * 10)),
      Icon: Gauge
    }
  ];

  // Format Frame Modbus RTU 9600 8N1 sesuai alamat slave nyata di RS485 Data Logger
  const modbusFrames = [
    {
      healthKey: 'thp',
      slave: 'ID 0x05',
      model: 'RK330-01B',
      title: 'Suhu, Lembap & Tekanan Udara',
      spec: '-40..60°C • 0..100%RH • 300..1100hPa',
      rxData: `${toHex16(data.temp * 10)} ${toHex16(data.hum * 10)} ${toHex16(data.press * 10)}`,
      parsed: `${data.temp.toFixed(1)}°C | ${data.hum.toFixed(1)}% | ${data.press.toFixed(1)}hPa`
    },
    {
      healthKey: 'wind',
      slave: 'ID 0x03',
      model: 'RK100-02',
      title: 'Kecepatan Angin (3-Cup Carbon)',
      spec: '0..45 m/s • Threshold <0.5 m/s',
      rxData: toHex16(data.windSpeed * 10),
      parsed: `${data.windSpeed.toFixed(1)} m/s (${windKmh.toFixed(1)} km/jam)`
    },
    {
      healthKey: 'dir',
      slave: 'ID 0x01',
      model: 'RK110-02',
      title: 'Arah Angin (Low-Inertia Vane)',
      spec: '0..360° • Resolusi 1° • Akurasi ±3°',
      rxData: toHex16(data.windDir),
      parsed: `${Math.round(data.windDir)}° (${windCard.full})`
    },
    {
      healthKey: 'rain',
      slave: 'ID 0x06',
      model: 'RK400-04',
      title: 'Curah Hujan (Tipping Bucket Ø200mm)',
      spec: 'Resolusi 0.2 mm/tip • Real-time 15 menit terakhir',
      rxData: toHex16((data.rainTotal ?? data.rain) * 10),
      parsed: `${data.rain.toFixed(1)} mm (${rainTips} tip) • Total: ${(data.rainTotal ?? data.rain).toFixed(1)} mm`
    },
    {
      healthKey: 'solar',
      slave: 'ID 0x04',
      model: 'RK200-04',
      title: 'Radiasi Matahari (Pyranometer)',
      spec: '0..1500 W/m² • Spektrum 300-1100nm',
      rxData: toHex16(data.solar),
      parsed: `${Math.round(data.solar)} W/m²`
    }
  ];

  return (
    <div className="min-h-screen w-full text-white flex flex-col justify-between relative overflow-hidden">
      {/* Latar Belakang Atmosfer (Siang / Sore Sunset / Malam + Tetesan Air) */}
      <AtmosphericCanvas
        theme={theme}
        timeOfDay={effectiveTimeOfDay}
        windSpeed={data.windSpeed}
        rain={data.rain}
      />

      {/* ==================== HEADER RESPONSIF: RAPIH DI USER NORMAL MAUPUN DEV MODE ==================== */}
      <header className="w-full max-w-[1400px] mx-auto px-4 sm:px-10 pt-4 sm:pt-7 z-20 space-y-3">
        {/* BARIS 1: Kiri (Logo + Brand + Waktu & Tanggal) | Kanan (Kelola Admin & Login/Profil di Pojok Kanan Atas) */}
        <div className="flex items-center justify-between gap-3">
          {/* Kiri: Brand UNIKOM + Waktu & Tanggal (Tidak Pernah Tertimpa Tombol Simulasi) */}
          <div className="flex items-center gap-3 sm:gap-6 min-w-0">
            <div className="flex items-center gap-3 sm:gap-3.5 min-w-0">
              {!logoError ? (
                <img
                  src="/logo/UNIKOM.png"
                  alt="Logo UNIKOM"
                  onError={() => setLogoError(true)}
                  className="w-11 h-11 sm:w-14 sm:h-14 object-contain drop-shadow-md shrink-0"
                />
              ) : (
                <span className="font-black text-xs sm:text-sm text-white tracking-tight shrink-0">
                  UNIKOM
                </span>
              )}
              <div className="min-w-0">
                <h1 className="font-bold text-sm sm:text-lg tracking-tight text-white block leading-tight truncate">
                  Smart Weather Station
                </h1>
                <span className="text-[10px] sm:text-[11px] text-white/80 block truncate">
                  UNIKOM | Pantauan Cuaca Terkini
                </span>
              </div>
            </div>

            {/* Waktu & Tanggal di Sebelah Kanan Nama Stasiun (Tampil Konsisten baik User Normal maupun Dev Mode) */}
            <div className="hidden md:flex items-center gap-4 sm:gap-5 pl-4 border-l border-white/20 shrink-0">
              <div className="flex items-baseline gap-1.5">
                <span className="text-xl sm:text-2xl font-semibold tracking-tight tabular-nums">
                  {timeFormatted}
                </span>
                <span className="text-xs font-semibold text-white/80">WIB</span>
              </div>

              <div className="flex flex-col leading-tight">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-lg sm:text-xl font-semibold">{dateDay}</span>
                  <span className="text-xs text-white/80">{dateYear}</span>
                </div>
                {hijriah && (
                  <span className="text-[11px] font-semibold text-white/85" title={`Sumber: ${hijriah.sumber}`}>
                    {hijriah.teks}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Kanan: Tombol Green House (Role Admin & Dev Mode) | Tombol Kelola Admin (Dev Mode) | Login / Profil (Pojok Kanan Atas) */}
          <div className="flex items-center gap-2.5 shrink-0">
            {/* Tombol Khusus Role ADMIN & DEV MODE (RBAC + ABAC): Green House */}
            <button
              onClick={() => document.getElementById('riwayat')?.scrollIntoView({ behavior: 'smooth' })}
              className="glass-pill rounded-full px-3.5 py-2 flex items-center gap-1.5 hover:bg-sky-400/25 transition shadow-sm border border-sky-300/50"
              aria-label="Riwayat cuaca dan prakiraan"
            >
              <ChartLine className="w-4 h-4 text-sky-200" />
              <span className="text-xs font-bold text-sky-50 hidden sm:inline">Riwayat</span>
            </button>

            {(isAdmin || isDev) && (
              <button
                onClick={() => setGreenHouseOpen(true)}
                className="glass-pill rounded-full px-3.5 py-2 flex items-center gap-1.5 hover:bg-emerald-400/25 transition shadow-sm border border-emerald-300/50"
              >
                <Sprout className="w-4 h-4 text-emerald-300" />
                <span className="text-xs font-bold text-emerald-100">
                  Green House
                </span>
              </button>
            )}

            {isDev && (
              <button
                onClick={() => setAdminSidebarOpen(true)}
                className="glass-pill rounded-full px-3.5 py-2 flex items-center gap-1.5 hover:bg-white/25 transition shadow-sm border border-amber-300/50"
              >
                <Shield className="w-4 h-4 text-amber-200" />
                <span className="text-xs font-bold text-amber-100">
                  Kelola Admin
                </span>
              </button>
            )}

            {!currentUser ? (
              <button
                onClick={() => {
                  setAuthTab('login');
                  setAuthError('');
                  setAuthModalOpen(true);
                }}
                className="glass-pill rounded-full px-4 py-2 flex items-center gap-2 hover:bg-white/25 transition shadow-md"
              >
                <LogIn className="w-4 h-4 text-white" />
                <span className="text-xs sm:text-sm font-bold">Login</span>
              </button>
            ) : (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((prev) => !prev)}
                  className="glass-pill rounded-full pl-2 pr-3 py-1 flex items-center gap-2 hover:bg-white/25 transition shadow-md"
                >
                  {currentUser.avatar_url ? (
                    <img
                      src={currentUser.avatar_url}
                      alt={currentUser.name}
                      className="w-7 h-7 rounded-full object-cover border border-white/40 shrink-0"
                    />
                  ) : (
                    <div className="w-7 h-7 rounded-full bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                      <User className="w-3.5 h-3.5 text-white" />
                    </div>
                  )}
                  <div className="text-left">
                    <div className="text-xs font-bold text-white leading-tight max-w-[100px] sm:max-w-[140px] truncate">
                      {currentUser.name}
                    </div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-200 leading-tight">
                      {currentUser.role === 'dev'
                        ? 'DEV MODE'
                        : currentUser.role === 'admin'
                        ? 'ADMIN'
                        : 'USER'}
                    </div>
                  </div>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-white/80 transition-transform ${
                      profileMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {/* Dropdown Menu Profil (Profile, Setting, Logout) */}
                <AnimatePresence>
                  {profileMenuOpen && (
                    <>
                      <div
                        onClick={() => setProfileMenuOpen(false)}
                        className="fixed inset-0 z-30"
                      />
                      <motion.div
                        initial={{ opacity: 0, y: -8, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -8, scale: 0.96 }}
                        transition={{ duration: 0.15 }}
                        className="absolute right-0 mt-2 w-52 z-40 rounded-2xl glass-modal border border-white/20 p-1.5 text-white shadow-2xl"
                      >
                        <div className="px-3 py-2 border-b border-white/10 mb-1">
                          <p className="text-xs font-bold text-white truncate">{currentUser.name}</p>
                          <p className="text-[10px] text-white/65 truncate font-mono-tabular">
                            @{currentUser.username}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => openAccountModal('profile')}
                          className="w-full px-3 py-2 rounded-xl text-xs font-semibold text-white/90 hover:bg-white/15 flex items-center gap-2.5 transition text-left"
                        >
                          <User className="w-4 h-4 text-sky-300" />
                          <span>Profile</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openAccountModal('setting')}
                          className="w-full px-3 py-2 rounded-xl text-xs font-semibold text-white/90 hover:bg-white/15 flex items-center gap-2.5 transition text-left"
                        >
                          <Settings className="w-4 h-4 text-amber-200" />
                          <span>Setting</span>
                        </button>

                        <div className="my-1 border-t border-white/10" />

                        <button
                          type="button"
                          onClick={() => {
                            setProfileMenuOpen(false);
                            setLogoutConfirmOpen(true);
                          }}
                          className="w-full px-3 py-2 rounded-xl text-xs font-bold text-rose-300 hover:bg-rose-500/20 flex items-center gap-2.5 transition text-left"
                        >
                          <LogOut className="w-4 h-4" />
                          <span>Logout</span>
                        </button>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>
            )}
          </div>
        </div>

        {/* Waktu & Tanggal Khusus Layar HP (< 768px) */}
        <div className="flex md:hidden items-center gap-3 pl-1">
          <div className="flex items-baseline gap-1">
            <span className="text-lg font-semibold tracking-tight tabular-nums">
              {timeFormatted}
            </span>
            <span className="text-[11px] font-semibold text-white/80">WIB</span>
          </div>
          <span className="text-white/35">•</span>
          <div className="flex items-baseline gap-1">
            <span className="text-base font-semibold">{dateDay}</span>
            <span className="text-[11px] text-white/80">{dateYear}</span>
            {hijriah && <span className="text-[11px] font-semibold text-white/85">• {hijriah.teks}</span>}
          </div>
        </div>

        {/* BARIS 2 KHUSUS DEV MODE: TOOLBAR SIMULASI TERPISAH YANG RAPIH & TIDAK MENUMPUK JUDUL */}
        {isDev && (
          <div className="glass-clear rounded-2xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5">
            {/* Kiri Toolbar Dev: Mode Pengguna & Status RS485 */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-200 bg-amber-400/20 border border-amber-300/35 px-2.5 py-1 rounded-full">
                DEV SIMULATOR
              </span>

              <div className="glass-pill rounded-full p-1 flex items-center gap-1">
                {[
                  { id: 'normal', label: 'Mode Normal', Icon: User },
                  { id: 'petani', label: 'Mode Petani', Icon: Sprout }
                ].map(({ id, label, Icon }) => {
                  const active = userMode === id;
                  return (
                    <button
                      key={id}
                      onClick={() => setUserMode(id)}
                      className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1.5 transition-all ${
                        active
                          ? 'bg-white text-sky-900 shadow-sm'
                          : 'text-white/85 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                onClick={() => setDrawerOpen(true)}
                className="glass-pill rounded-full px-3 py-1.5 flex items-center gap-1.5 hover:bg-white/25 transition shadow-sm"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    sensorStatus.onlineCount === 5
                      ? 'bg-emerald-300 animate-ping'
                      : sensorStatus.onlineCount > 0
                        ? 'bg-amber-300 animate-pulse'
                        : 'bg-rose-400'
                  }`}
                />
                <Cpu className="w-3.5 h-3.5 text-white" />
                <span className="text-xs font-bold">
                  RS485 ({sensorStatus.onlineCount}/5)
                </span>
              </button>

              <button
                onClick={openDbModal}
                className="glass-pill rounded-full px-3 py-1.5 flex items-center gap-1.5 hover:bg-white/25 transition shadow-sm border border-sky-300/40"
              >
                <Database className="w-3.5 h-3.5 text-sky-200" />
                <span className="text-xs font-bold text-sky-100">Database</span>
              </button>
            </div>

            {/* Kanan Toolbar Dev: Simulasi Waktu (Siang/Sore/Malam) & Cuaca (LIVE/Cerah/Berangin/Hujan) */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="glass-pill rounded-full p-1 flex items-center gap-1">
                {[
                  { id: 'siang', label: 'Siang', Icon: Sun },
                  { id: 'sore', label: 'Sore', Icon: Sunset },
                  { id: 'malam', label: 'Malam', Icon: Moon }
                ].map(({ id, label, Icon }) => {
                  const active = timeOfDay === id;
                  return (
                    <button
                      key={id}
                      onClick={() => setTimeOfDay(id)}
                      className={`px-2.5 py-1 rounded-full text-xs font-bold flex items-center gap-1 transition-all ${
                        active
                          ? 'bg-white text-sky-900 shadow-sm'
                          : 'text-white/85 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="glass-pill rounded-full p-1 flex items-center gap-1">
                {[
                  { id: 'live', label: 'LIVE', Icon: Activity },
                  { id: 'cerah', label: 'Cerah', Icon: Sun },
                  { id: 'berangin', label: 'Berangin', Icon: Wind },
                  { id: 'hujan', label: 'Hujan', Icon: CloudRain }
                ].map(({ id, label, Icon }) => {
                  const active = scenario === id;
                  return (
                    <button
                      key={id}
                      onClick={() => handleScenarioChange(id)}
                      className={`px-2.5 py-1 rounded-full text-xs font-bold flex items-center gap-1 transition-all ${
                        active
                          ? 'bg-white text-sky-900 shadow-sm'
                          : 'text-white/85 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </header>

      {/* ==================== KONTEN UTAMA 3 KOLOM ==================== */}
      <main className="w-full max-w-[1400px] mx-auto px-5 sm:px-10 my-auto py-4 grid grid-cols-1 lg:grid-cols-12 items-center gap-7 z-10">
        {/* ---------- KOLOM KIRI (4 Kolom): Kesimpulan Besar + 3 Kegiatan Utama + Bar Keamanan ---------- */}
        <div className="lg:col-span-4 space-y-6">
          {/* v2: 3 keluaran sistem kecerdasan v1.7 (menggantikan judul & skor keamanan contoh lama) */}
          <PanelUtama
            v17={v17}
            arahAngin={windCard.full}
            anginKmh={windKmh}
            catatanAngin={catatanSensor && catatanSensor.wind}
            hujanKini={data.rain}
            stasiunLain={
              v17 && !v17.tersedia
                ? (daftarStasiun.find((x) => x.v17_terakhir && x.stasiun !== namaStasiun) || {}).stasiun
                : undefined
            }
            onPilihStasiun={setStasiunPilihan}
          />

          {/* 3 Kotak Keputusan Kegiatan Transparan (Hanya Ditampilkan pada Mode Petani di Dev Mode) */}
          <AnimatePresence>
            {effectiveUserMode === 'petani' && decision.cards.length > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.25 }}
                className="grid grid-cols-3 gap-3.5 pt-1 overflow-hidden"
              >
                {decision.cards.map((card) => {
                  const barColor =
                    card.status === 'safe'
                      ? 'bg-emerald-300'
                      : card.status === 'warn'
                      ? 'bg-amber-300'
                      : 'bg-rose-400';

                  const textColor =
                    card.status === 'safe'
                      ? 'text-emerald-200'
                      : card.status === 'warn'
                      ? 'text-amber-200'
                      : 'text-rose-200';

                  return (
                    <div
                      key={card.title}
                      className="glass-clear rounded-2xl p-3 space-y-1.5"
                    >
                      <div className="text-xs font-semibold text-white/85">
                        {card.title}
                      </div>
                      <div className={`text-lg sm:text-xl font-black tracking-tight ${textColor}`}>
                        {card.verdict}
                      </div>
                      <div className="text-[11px] font-medium text-white/80">
                        {card.sub}
                      </div>
                      <div className="w-full h-1.5 bg-white/20 rounded-full overflow-hidden mt-1">
                        <motion.div
                          animate={{ width: `${card.pct}%` }}
                          transition={{ duration: 0.5 }}
                          className={`h-full rounded-full ${barColor}`}
                        />
                      </div>
                    </div>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>

        </div>

        {/* ---------- KOLOM TENGAH (4 Kolom): Awan 3D Fotorealistis ---------- */}
        <div className="lg:col-span-4 flex flex-col items-center justify-center">
          <VolumetricCloudCenterpiece theme={theme} timeOfDay={effectiveTimeOfDay} />
        </div>

        {/* ---------- KOLOM KANAN (4 Kolom): Suhu Besar + KARTU ANIMASI TRANSPARAN 5 SENSOR ---------- */}
        <div className="lg:col-span-4 flex flex-col items-start lg:items-end space-y-5">
          {/* Blok Suhu Utama & Kelembapan (Sensor RK330-01) */}
          <div className="w-full max-w-[360px] flex items-center justify-between">
            <div className="space-y-2">
              {/* Animasi Mini Termometer & Tetesan Air Kelembapan */}
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full glass-clear text-xs font-bold text-white">
                <motion.span
                  animate={{ scale: [1, 1.15, 1] }}
                  transition={{ duration: 2.2, repeat: Infinity }}
                  className="w-2 h-2 rounded-full bg-emerald-300"
                />
                <span>Suhu & Lembap</span>
              </div>

              {/* Ring Animasi Kelembapan */}
              <div className="flex items-center gap-2.5 pt-0.5">
                <div className="relative w-10 h-10 flex items-center justify-center">
                  <svg viewBox="0 0 40 40" className="w-full h-full -rotate-90">
                    <circle cx="20" cy="20" r="16" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="3.5" />
                    <motion.circle
                      cx="20"
                      cy="20"
                      r="16"
                      fill="none"
                      stroke="#7dd3fc"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      animate={{ pathLength: Math.min(1, data.hum / 100) }}
                      transition={{ type: 'spring', stiffness: 45, damping: 20 }}
                    />
                  </svg>
                  <Droplets className="w-3.5 h-3.5 text-sky-200 absolute" />
                </div>
                <div>
                  <div className="text-base font-extrabold leading-none flex items-baseline">
                    <AnimatedNumber value={data.hum} decimals={0} />
                    <span>%</span>
                  </div>
                  <div className="text-[11px] text-white/75">Kelembapan udara</div>
                </div>
              </div>
            </div>

            {/* Angka Suhu Super Besar */}
            <div className="text-right">
              <div className="flex items-start justify-end leading-none">
                <AnimatedNumber
                  value={data.temp}
                  decimals={1}
                  className="text-6xl sm:text-7xl font-bold tracking-tighter text-white text-legible"
                />
                <span className="text-2xl sm:text-3xl font-semibold text-white/90 ml-1 mt-1">
                  °C
                </span>
              </div>
              <div className="mt-1.5 text-xs font-bold uppercase tracking-wider text-white/85 flex items-center justify-end gap-1">
                <MapPin className="w-3.5 h-3.5" />
                {daftarStasiun.length > 1 ? (
                  <select
                    value={namaStasiun}
                    onChange={(e) => setStasiunPilihan(e.target.value)}
                    aria-label="Pilih stasiun"
                    className="bg-transparent outline-none uppercase font-bold cursor-pointer"
                  >
                    {daftarStasiun.map((x) => (
                      <option key={x.stasiun} value={x.stasiun} className="text-slate-900">
                        {x.stasiun}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span>{namaStasiun || '–'}</span>
                )}
              </div>
            </div>
          </div>

          {/* AREA 5 KARTU ANIMASI TRANSPARAN DENGAN UKURAN FIXED (TANPA KAPSUL VERTIKAL) */}
          <div className="w-full max-w-[360px]">
            <div className="grid grid-cols-2 gap-2.5">
              {fiveAnimatedCards.map((card, idx) => {
                const isSelected = activeSensor === card.model;
                const isFullWidth = idx === 4; // Kartu ke-5 merentang 2 kolom agar rapi & simetris
                const isTwoWordValue = card.textVal ? card.textVal.includes(' ') : false;

                const statusPillCls =
                  card.status === 'safe'
                    ? 'bg-emerald-400/25 text-emerald-100 border-emerald-300/40'
                    : card.status === 'warn'
                    ? 'bg-amber-400/30 text-amber-100 border-amber-300/50'
                    : 'bg-rose-500/35 text-rose-100 border-rose-300/50';

                const barFillCls =
                  card.status === 'safe'
                    ? 'bg-emerald-300'
                    : card.status === 'warn'
                    ? 'bg-amber-300'
                    : 'bg-rose-400';

                return (
                  <motion.div
                    key={card.model}
                    whileHover={{ y: -2, scale: 1.01 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => setActiveSensor(card.model)}
                    className={`cursor-pointer rounded-2xl p-3 transition-all duration-500 overflow-hidden ${
                      isFullWidth
                        ? 'col-span-2 h-[74px] flex items-center justify-between gap-3'
                        : 'h-[112px] flex flex-col justify-between'
                    } ${isSelected ? 'glass-clear-active' : 'glass-clear hover:bg-white/12'}`}
                  >
                    {/* Bagian Atas: Animasi Visual Hidup + Badge Singkat 1 Kata */}
                    <div className={`flex items-center justify-between gap-2 ${isFullWidth ? 'w-full' : ''}`}>
                      <div className="flex items-center gap-2.5">
                        <SensorMiniAnimation model={card.model} data={data} />
                        {isFullWidth && (
                          <div>
                            <div className="text-[11px] font-semibold text-white/80">
                              {card.label} Udara (di lokasi)
                            </div>
                            <div className="flex items-baseline gap-1">
                              <AnimatedNumber
                                value={card.numVal}
                                decimals={card.decimals}
                                className="text-xl font-black tabular-nums text-white text-legible"
                              />
                              <span className="text-xs font-bold text-white/80">
                                {card.unit}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border whitespace-nowrap transition-colors duration-500 ${statusPillCls}`}
                        >
                          {card.badge}
                        </span>
                        {card.canReset && (
                          <button
                            onClick={handleResetRain}
                            title="Reset Hujan"
                            className="p-1 rounded-full bg-white/20 hover:bg-white/35 text-white transition"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Bagian Bawah: Angka Singkat & Bar Visual (Ukuran Tetap, Transisi Halus) */}
                    {!isFullWidth && (
                      <div className="space-y-1.5 pt-0.5">
                        <div className="flex items-baseline justify-between gap-1.5">
                          <span className="text-[11px] font-semibold text-white/80 shrink-0">
                            {card.label}
                          </span>
                          <div className="flex items-baseline justify-end gap-1 min-w-0">
                            {card.numVal !== null ? (
                              <AnimatedNumber
                                value={card.numVal}
                                decimals={card.decimals}
                                className="text-base sm:text-lg font-black tabular-nums text-white text-legible whitespace-nowrap leading-none"
                              />
                            ) : (
                              <span
                                className={`font-black tabular-nums text-white text-legible whitespace-nowrap leading-none ${
                                  isTwoWordValue ? 'text-xs sm:text-[13px]' : 'text-base sm:text-lg'
                                }`}
                              >
                                {card.textVal}
                              </span>
                            )}
                            <span className="text-[10px] font-bold text-white/80 whitespace-nowrap shrink-0">
                              {card.unit}
                            </span>
                          </div>
                        </div>

                        {/* Bar Indikator Visual */}
                        <div className="w-full h-1 bg-white/20 rounded-full overflow-hidden">
                          <motion.div
                            animate={{ width: `${Math.max(8, card.pct)}%` }}
                            transition={{ type: 'spring', stiffness: 45, damping: 20 }}
                            className={`h-full rounded-full ${barFillCls}`}
                          />
                        </div>
                      </div>
                    )}
                  </motion.div>
                );
              })}
            </div>
          </div>
        </div>
      </main>

      {/* ==================== v2: RIWAYAT SEMUA SENSOR DI HALAMAN UTAMA ====================
          (menggantikan gelombang suhu 3-jam lama agar tidak ada dua grafik suhu yang membingungkan) */}
      <div className="w-full max-w-[1400px] mx-auto px-4 sm:px-10 pt-6 pb-16 z-10 relative">
        <RiwayatBeranda apiBase={API_BASE} stasiun={namaStasiun} catatanSensor={catatanSensor} />
      </div>

      {/* ==================== ANIMASI NOTIFIKASI LOGIN & REGISTER BERHASIL (POJOK KANAN BAWAH) ==================== */}
      <AnimatePresence>
        {authToast && (
          <motion.div
            key={authToast.id}
            initial={{ opacity: 0, x: 40, y: 12, scale: 0.95 }}
            animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 40, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 360, damping: 26 }}
            className="fixed bottom-5 right-5 z-[70] w-[calc(100vw-2.5rem)] max-w-[380px] rounded-2xl glass-modal border border-emerald-300/35 px-4 py-3.5 text-white shadow-2xl overflow-hidden"
          >
            <div className="flex items-start gap-3">
              <motion.div
                initial={{ scale: 0, rotate: -35 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: 'spring', stiffness: 420, damping: 18, delay: 0.08 }}
                className="w-10 h-10 rounded-xl bg-emerald-400/20 border border-emerald-300/40 flex items-center justify-center shrink-0"
              >
                {authToast.type === 'register' ? (
                  <Sparkles className="w-5 h-5 text-emerald-300" />
                ) : (
                  <CheckCircle2 className="w-5 h-5 text-emerald-300" />
                )}
              </motion.div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-xs font-extrabold text-white truncate">{authToast.title}</p>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-200 border border-emerald-300/30">
                    {authToast.role}
                  </span>
                </div>
                <p className="text-[11px] text-white/80 mt-0.5 leading-snug">{authToast.subtitle}</p>
              </div>

              <button
                onClick={() => setAuthToast(null)}
                className="p-1 rounded-full bg-white/10 hover:bg-white/20 transition shrink-0"
                title="Tutup notifikasi"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Progress bar animasi otomatis hilang */}
            <motion.div
              initial={{ scaleX: 1 }}
              animate={{ scaleX: 0 }}
              transition={{ duration: 4.5, ease: 'linear' }}
              style={{ transformOrigin: 'left' }}
              className="absolute bottom-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-400 via-sky-400 to-emerald-300"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================== MODAL KONFIRMASI PUSH NOTIFICATION SAAT REGISTER (PRESISI DI TENGAH) ==================== */}
      <AnimatePresence>
        {pushConfirmOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setPushConfirmOpen(false)}
              className="fixed inset-0 z-[60] bg-slate-950/70 backdrop-blur-sm"
            />
            <div className="fixed inset-0 z-[65] flex items-center justify-center p-4 pointer-events-none">
              <motion.div
                initial={{ opacity: 0, scale: 0.9, y: 16 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 16 }}
                transition={{ type: 'spring', stiffness: 360, damping: 26 }}
                className="pointer-events-auto w-full max-w-[400px] rounded-3xl glass-modal border border-sky-300/30 p-6 text-white shadow-2xl"
              >
                <div className="flex flex-col items-center text-center">
                  <motion.div
                    animate={{ rotate: [0, -14, 14, -10, 10, 0] }}
                    transition={{ duration: 1.1, repeat: Infinity, repeatDelay: 2.2 }}
                    className="w-14 h-14 rounded-2xl bg-sky-400/20 border border-sky-300/40 flex items-center justify-center mb-3 shadow-lg"
                  >
                    <Bell className="w-7 h-7 text-sky-300" />
                  </motion.div>

                  <h3 className="text-base font-extrabold text-white">
                    Aktifkan Push Notification Cuaca?
                  </h3>
                  <p className="text-xs text-white/80 mt-2 leading-relaxed">
                    Izinkan <span className="font-semibold text-white">Smart Weather Station UNIKOM</span> mengirim
                    notifikasi peringatan dini secara real-time saat terjadi hujan lebat, angin kencang,
                    atau perubahan cuaca ekstrem.
                  </p>

                  <div className="w-full mt-5 space-y-2">
                    <button
                      type="button"
                      onClick={() => handleConfirmRegisterPush(true)}
                      className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-400 to-emerald-400 text-slate-950 text-xs font-extrabold shadow-lg hover:brightness-110 transition flex items-center justify-center gap-2"
                    >
                      <Bell className="w-4 h-4" />
                      Izinkan Notifikasi &amp; Lanjut Daftar
                    </button>

                    <button
                      type="button"
                      onClick={() => handleConfirmRegisterPush(false)}
                      className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white/90 transition"
                    >
                      Nanti Saja, Tetap Daftar
                    </button>

                    <button
                      type="button"
                      onClick={() => setPushConfirmOpen(false)}
                      className="w-full py-1.5 text-[11px] font-semibold text-white/60 hover:text-white transition"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>

      {/* ==================== MODAL LOGIN & REGISTER (POJOK KANAN ATAS) ==================== */}
      <AnimatePresence>
        {authModalOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setAuthModalOpen(false)}
              className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: -15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: -15 }}
              className="fixed top-20 right-5 sm:right-10 z-50 w-[92vw] max-w-[390px] rounded-3xl glass-modal p-6 text-white shadow-2xl"
            >
              <div className="flex items-center justify-between pb-3 border-b border-white/15">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-sky-300" />
                  <span className="text-sm font-bold">
                    {authTab === 'login'
                      ? 'Masuk Akun SWS UNIKOM'
                      : authTab === 'register'
                        ? 'Daftar Pengguna Baru'
                        : 'Reset Password (OTP 6 Digit)'}
                  </span>
                </div>
                <button
                  onClick={() => setAuthModalOpen(false)}
                  className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Switcher Tab Login / Register */}
              {authTab !== 'forgot' && (
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-white/10 mt-4">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('login');
                      setAuthError('');
                    }}
                    className={`py-2 rounded-xl text-xs font-bold transition ${
                      authTab === 'login' ? 'bg-white text-slate-900 shadow' : 'text-white/75 hover:text-white'
                    }`}
                  >
                    Login
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('register');
                      setAuthError('');
                    }}
                    className={`py-2 rounded-xl text-xs font-bold transition ${
                      authTab === 'register' ? 'bg-white text-slate-900 shadow' : 'text-white/75 hover:text-white'
                    }`}
                  >
                    Register
                  </button>
                </div>
              )}

              {authTab === 'forgot' ? (
                <div className="mt-4 space-y-3">
                  {forgotStep === 'email' ? (
                    <form onSubmit={handleRequestForgotOtp} className="space-y-3">
                      <p className="text-[11px] text-white/75 leading-relaxed">
                        Masukkan alamat <strong className="text-white">Gmail</strong> yang terdaftar saat registrasi. Kami akan mengirim kode OTP 6 digit sekali pakai (berlaku 5 menit).
                      </p>
                      <div>
                        <label className="text-[11px] font-semibold text-white/80 block mb-1">
                          Gmail Terdaftar
                        </label>
                        <input
                          type="email"
                          placeholder="Contoh: nama@gmail.com"
                          value={forgotForm.email}
                          onChange={(e) => setForgotForm((p) => ({ ...p, email: e.target.value }))}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-sky-300"
                        />
                      </div>

                      {forgotFeedback && (
                        <p
                          className={`text-xs font-semibold rounded-xl px-3 py-2 border ${
                            forgotFeedback.type === 'success'
                              ? 'text-emerald-200 bg-emerald-500/20 border-emerald-400/35'
                              : 'text-rose-300 bg-rose-500/20 border-rose-400/30'
                          }`}
                        >
                          {forgotFeedback.text}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={forgotBusy}
                        className="w-full py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 font-extrabold text-xs tracking-wide transition shadow-lg"
                      >
                        {forgotBusy ? 'Mengirim OTP...' : 'Kirim Kode OTP 6 Digit'}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleVerifyForgotOtp} className="space-y-3">
                      <div className="flex items-center justify-between text-[11px] px-3 py-2 rounded-xl bg-sky-400/15 border border-sky-300/30">
                        <span className="text-sky-100 truncate">OTP ke: <strong>{forgotForm.email}</strong></span>
                        <span className="font-mono-tabular font-extrabold text-amber-200 shrink-0 ml-2">
                          {otpCountdown > 0
                            ? `${String(Math.floor(otpCountdown / 60)).padStart(2, '0')}:${String(otpCountdown % 60).padStart(2, '0')}`
                            : 'Habis'}
                        </span>
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-white/80 block mb-1">
                          Kode OTP (6 Digit)
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="000000"
                          value={forgotForm.otp}
                          onChange={(e) =>
                            setForgotForm((p) => ({
                              ...p,
                              otp: e.target.value.replace(/\D/g, '').slice(0, 6)
                            }))
                          }
                          className="w-full px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/20 text-center text-base font-extrabold tracking-[0.45em] font-mono-tabular text-white placeholder:text-white/35 focus:outline-none focus:border-sky-300"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-white/80 block mb-1">
                          Password Baru (Minimal 8 Karakter)
                        </label>
                        <input
                          type="password"
                          placeholder="Minimal 8 karakter"
                          value={forgotForm.newPassword}
                          onChange={(e) =>
                            setForgotForm((p) => ({ ...p, newPassword: e.target.value }))
                          }
                          className="w-full px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-sky-300"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-white/80 block mb-1">
                          Konfirmasi Password Baru
                        </label>
                        <input
                          type="password"
                          placeholder="Ulangi password baru"
                          value={forgotForm.confirmPassword}
                          onChange={(e) =>
                            setForgotForm((p) => ({ ...p, confirmPassword: e.target.value }))
                          }
                          className="w-full px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-sky-300"
                        />
                      </div>

                      {forgotFeedback && (
                        <p
                          className={`text-xs font-semibold rounded-xl px-3 py-2 border ${
                            forgotFeedback.type === 'success'
                              ? 'text-emerald-200 bg-emerald-500/20 border-emerald-400/35'
                              : 'text-rose-300 bg-rose-500/20 border-rose-400/30'
                          }`}
                        >
                          {forgotFeedback.text}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={forgotBusy}
                        className="w-full py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-slate-950 font-extrabold text-xs tracking-wide transition shadow-lg"
                      >
                        {forgotBusy ? 'Memverifikasi...' : 'Verifikasi OTP & Reset Password'}
                      </button>

                      <div className="flex items-center justify-between text-[11px] pt-1">
                        <button
                          type="button"
                          disabled={forgotBusy || otpResendCooldown > 0}
                          onClick={handleRequestForgotOtp}
                          className="font-semibold text-sky-300 hover:text-sky-200 disabled:text-white/40 transition"
                        >
                          {otpResendCooldown > 0
                            ? `Kirim ulang (${otpResendCooldown} dtk)`
                            : 'Kirim Ulang OTP'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setForgotStep('email');
                            setForgotFeedback(null);
                          }}
                          className="text-white/65 hover:text-white transition"
                        >
                          Ganti Gmail
                        </button>
                      </div>
                    </form>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('login');
                      setForgotStep('email');
                      setForgotFeedback(null);
                      setAuthError('');
                    }}
                    className="w-full py-1.5 text-[11px] font-semibold text-white/70 hover:text-white transition"
                  >
                    Kembali ke Login
                  </button>
                </div>
              ) : (
                <form onSubmit={handleAuthSubmit} className="mt-4 space-y-3">
                  {authTab === 'register' && (
                    <div>
                      <label className="text-[11px] font-semibold text-white/80 block mb-1">
                        Gmail (@gmail.com, untuk reset password OTP)
                      </label>
                      <input
                        type="text"
                        placeholder="Contoh: nama@gmail.com"
                        value={authForm.email}
                        onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-sky-300"
                      />
                    </div>
                  )}

                  <div>
                    <label className="text-[11px] font-semibold text-white/80 block mb-1">
                      {authTab === 'login' ? 'Email atau Username' : 'Username'}
                    </label>
                    <input
                      type="text"
                      placeholder={
                        authTab === 'login'
                          ? 'nama@gmail.com atau username'
                          : 'Masukkan username'
                      }
                      value={authForm.username}
                      onChange={(e) => setAuthForm({ ...authForm, username: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-sky-300"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-semibold text-white/80">
                        Password
                      </label>
                      {authTab === 'login' && (
                        <button
                          type="button"
                          onClick={() => {
                            setAuthTab('forgot');
                            setForgotStep('email');
                            setForgotFeedback(null);
                            setAuthError('');
                            setForgotForm({
                              email: authForm.username.includes('@') ? authForm.username : '',
                              otp: '',
                              newPassword: '',
                              confirmPassword: ''
                            });
                          }}
                          className="text-[11px] font-semibold text-sky-300 hover:text-sky-200 transition"
                        >
                          Lupa Password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        placeholder={authTab === 'register' ? 'Minimal 8 karakter' : 'Masukkan password'}
                        value={authForm.password}
                        onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                        className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-sky-300"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        title={showPassword ? 'Sembunyikan Password' : 'Lihat Password'}
                        className="absolute inset-y-0 right-2.5 flex items-center text-white/65 hover:text-white transition"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {authError && (
                    <p className="text-xs font-semibold text-rose-300 bg-rose-500/20 border border-rose-400/30 rounded-xl px-3 py-2">
                      {authError}
                    </p>
                  )}

                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs tracking-wide transition shadow-lg"
                  >
                    {authTab === 'login' ? 'Masuk Sekarang' : 'Daftar & Lihat Cuaca'}
                  </button>

                  {authTab === 'login' && (
                    <div className="pt-2 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-px bg-white/15" />
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
                          atau
                        </span>
                        <div className="flex-1 h-px bg-white/15" />
                      </div>

                      {googleClientId ? (
                        <div className="flex flex-col items-center">
                          <div ref={googleBtnRef} className="flex justify-center w-full min-h-[42px]" />
                          {googleLoading && (
                            <p className="text-[11px] text-sky-200 mt-1">Memverifikasi akun Google...</p>
                          )}
                        </div>
                      ) : (
                        <p className="text-[11px] text-center text-white/55 bg-white/5 border border-white/10 rounded-xl px-3 py-2">
                          Sign in with Google siap aktif setelah <code className="text-sky-200">GOOGLE_CLIENT_ID</code> diisi di Coolify.
                        </p>
                      )}
                    </div>
                  )}
                </form>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ==================== POP-UP PROFILE & SETTING AKUN ==================== */}
      <AnimatePresence>
        {accountModalOpen && currentUser && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setAccountModalOpen(false)}
              className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm"
            />
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94, y: 12 }}
                transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                className="pointer-events-auto w-full max-w-[430px] max-h-[90vh] overflow-y-auto rounded-3xl glass-modal border border-white/20 p-6 text-white shadow-2xl"
              >
                <div className="flex items-center justify-between pb-3 border-b border-white/15">
                  <div className="flex items-center gap-2">
                    {accountTab === 'profile' ? (
                      <User className="w-4 h-4 text-sky-300" />
                    ) : (
                      <Settings className="w-4 h-4 text-amber-200" />
                    )}
                    <span className="text-sm font-bold">
                      {accountTab === 'profile' ? 'Profil Akun' : 'Pengaturan Akun'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAccountModalOpen(false)}
                    className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 transition"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Switcher Tab Profile / Setting (serupa modal Login/Register) */}
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-white/10 mt-4">
                  <button
                    type="button"
                    onClick={() => {
                      setAccountTab('profile');
                      setPasswordFeedback(null);
                      setDeleteFeedback(null);
                    }}
                    className={`py-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                      accountTab === 'profile'
                        ? 'bg-white text-slate-900 shadow'
                        : 'text-white/75 hover:text-white'
                    }`}
                  >
                    <User className="w-3.5 h-3.5" />
                    Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountTab('setting');
                      setProfileFeedback(null);
                    }}
                    className={`py-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                      accountTab === 'setting'
                        ? 'bg-white text-slate-900 shadow'
                        : 'text-white/75 hover:text-white'
                    }`}
                  >
                    <Settings className="w-3.5 h-3.5" />
                    Setting
                  </button>
                </div>

                {accountTab === 'profile' ? (
                  <form onSubmit={handleSaveProfile} className="mt-4 space-y-4">
                    {/* 1. Change Photo Profile */}
                    <div className="flex items-center gap-4 p-3.5 rounded-2xl bg-white/8 border border-white/15">
                      <div className="relative shrink-0">
                        {profileForm.avatarUrl ? (
                          <img
                            src={profileForm.avatarUrl}
                            alt={profileForm.name || currentUser.name}
                            className="w-16 h-16 rounded-2xl object-cover border border-white/30 shadow-md"
                          />
                        ) : (
                          <div className="w-16 h-16 rounded-2xl bg-sky-400/20 border border-sky-300/35 flex items-center justify-center">
                            <User className="w-7 h-7 text-sky-200" />
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => avatarInputRef.current?.click()}
                          title="Ganti Foto Profil"
                          className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-sky-400 hover:bg-sky-300 text-slate-950 flex items-center justify-center shadow-lg transition"
                        >
                          <Camera className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-white truncate">
                          @{currentUser.username}
                        </p>
                        <p className="text-[11px] text-white/65 mt-0.5">
                          Format JPG / PNG / WebP
                        </p>
                        <div className="flex flex-wrap items-center gap-2 mt-2">
                          <button
                            type="button"
                            onClick={() => avatarInputRef.current?.click()}
                            className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-bold text-white transition"
                          >
                            Pilih Foto
                          </button>
                          {profileForm.avatarUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setProfileForm((prev) => ({ ...prev, avatarUrl: null }))
                              }
                              className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-[11px] font-bold text-rose-200 transition"
                            >
                              Hapus Foto
                            </button>
                          )}
                        </div>
                        <input
                          ref={avatarInputRef}
                          type="file"
                          accept="image/*"
                          onChange={handleAvatarFileChange}
                          className="hidden"
                        />
                      </div>
                    </div>

                    {/* 2. Change Name */}
                    <div>
                      <label className="text-[11px] font-semibold text-white/80 block mb-1">
                        Nama Tampilan
                      </label>
                      <input
                        type="text"
                        placeholder="Masukkan nama lengkap"
                        value={profileForm.name}
                        onChange={(e) =>
                          setProfileForm((prev) => ({ ...prev, name: e.target.value }))
                        }
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-sky-300"
                      />
                    </div>

                    {/* 3. Enable / Disable Push Notification */}
                    <div className="p-3.5 rounded-2xl bg-white/8 border border-white/15 flex items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                            profileForm.pushEnabled
                              ? 'bg-emerald-400/20 text-emerald-300'
                              : 'bg-white/10 text-white/60'
                          }`}
                        >
                          {profileForm.pushEnabled ? (
                            <Bell className="w-4 h-4" />
                          ) : (
                            <BellOff className="w-4 h-4" />
                          )}
                        </div>
                        <div>
                          <p className="text-xs font-bold text-white">Push Notification</p>
                          <p className="text-[11px] text-white/65 leading-snug mt-0.5">
                            Peringatan cuaca berbasis Logika Fuzzy (segera terhubung)
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleTogglePushNotification}
                        disabled={profileSaving}
                        aria-pressed={profileForm.pushEnabled}
                        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                          profileForm.pushEnabled ? 'bg-emerald-400' : 'bg-white/20'
                        }`}
                      >
                        <span
                          className={`block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                            profileForm.pushEnabled ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    {profileFeedback && (
                      <p
                        className={`text-xs font-semibold rounded-xl px-3 py-2 border ${
                          profileFeedback.type === 'success'
                            ? 'text-emerald-200 bg-emerald-500/20 border-emerald-400/35'
                            : 'text-rose-300 bg-rose-500/20 border-rose-400/30'
                        }`}
                      >
                        {profileFeedback.text}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={profileSaving}
                      className="w-full py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 font-extrabold text-xs tracking-wide transition shadow-lg"
                    >
                      {profileSaving ? 'Menyimpan...' : 'Simpan Perubahan Profil'}
                    </button>
                  </form>
                ) : (
                  <div className="mt-4 space-y-5">
                    {/* 1. Change Password */}
                    <form onSubmit={handleChangePassword} className="space-y-3">
                      <div className="flex items-center gap-2">
                        <Lock className="w-3.5 h-3.5 text-sky-300" />
                        <h4 className="text-xs font-extrabold uppercase tracking-wider text-white/90">
                          Ganti Password
                        </h4>
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-white/75 block mb-1">
                          Password Saat Ini
                        </label>
                        <div className="relative">
                          <input
                            type={showAccountPwd.current ? 'text' : 'password'}
                            placeholder="Masukkan password saat ini"
                            value={passwordForm.currentPassword}
                            onChange={(e) =>
                              setPasswordForm((prev) => ({
                                ...prev,
                                currentPassword: e.target.value
                              }))
                            }
                            className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-sky-300"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setShowAccountPwd((p) => ({ ...p, current: !p.current }))
                            }
                            className="absolute inset-y-0 right-2.5 flex items-center text-white/65 hover:text-white"
                          >
                            {showAccountPwd.current ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-white/75 block mb-1">
                          Password Baru (Minimal 8 Karakter)
                        </label>
                        <div className="relative">
                          <input
                            type={showAccountPwd.next ? 'text' : 'password'}
                            placeholder="Minimal 8 karakter"
                            value={passwordForm.newPassword}
                            onChange={(e) =>
                              setPasswordForm((prev) => ({ ...prev, newPassword: e.target.value }))
                            }
                            className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-sky-300"
                          />
                          <button
                            type="button"
                            onClick={() => setShowAccountPwd((p) => ({ ...p, next: !p.next }))}
                            className="absolute inset-y-0 right-2.5 flex items-center text-white/65 hover:text-white"
                          >
                            {showAccountPwd.next ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-white/75 block mb-1">
                          Konfirmasi Password Baru
                        </label>
                        <div className="relative">
                          <input
                            type={showAccountPwd.confirm ? 'text' : 'password'}
                            placeholder="Ulangi password baru"
                            value={passwordForm.confirmPassword}
                            onChange={(e) =>
                              setPasswordForm((prev) => ({
                                ...prev,
                                confirmPassword: e.target.value
                              }))
                            }
                            className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-sky-300"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setShowAccountPwd((p) => ({ ...p, confirm: !p.confirm }))
                            }
                            className="absolute inset-y-0 right-2.5 flex items-center text-white/65 hover:text-white"
                          >
                            {showAccountPwd.confirm ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      {passwordFeedback && (
                        <p
                          className={`text-xs font-semibold rounded-xl px-3 py-2 border ${
                            passwordFeedback.type === 'success'
                              ? 'text-emerald-200 bg-emerald-500/20 border-emerald-400/35'
                              : 'text-rose-300 bg-rose-500/20 border-rose-400/30'
                          }`}
                        >
                          {passwordFeedback.text}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={passwordSaving}
                        className="w-full py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 font-extrabold text-xs tracking-wide transition shadow-lg"
                      >
                        {passwordSaving ? 'Memperbarui...' : 'Perbarui Password'}
                      </button>
                    </form>

                    {/* 2. Delete Account */}
                    <div className="pt-4 border-t border-white/15 space-y-2.5">
                      <div className="flex items-center gap-2 text-rose-300">
                        <Trash2 className="w-3.5 h-3.5" />
                        <h4 className="text-xs font-extrabold uppercase tracking-wider">
                          Hapus Akun
                        </h4>
                      </div>

                      {currentUser.username === 'dev' && currentUser.role === 'dev' ? (
                        <p className="text-[11px] text-white/65 bg-white/5 border border-white/10 rounded-xl px-3 py-2.5 leading-relaxed">
                          Akun utama <strong className="text-white">Dev Mode</strong> tidak dapat dihapus demi menjaga akses sistem. Anda tetap dapat mengganti nama dan password di atas.
                        </p>
                      ) : !deleteConfirmStep ? (
                        <div className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-rose-500/10 border border-rose-400/25">
                          <p className="text-[11px] text-white/75 leading-snug">
                            Menghapus akun akan menghapus akses login Anda secara permanen.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteConfirmStep(true);
                              setDeleteFeedback(null);
                            }}
                            className="px-3 py-2 rounded-xl bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/40 text-[11px] font-extrabold text-rose-200 transition shrink-0"
                          >
                            Hapus Akun
                          </button>
                        </div>
                      ) : (
                        <form
                          onSubmit={handleDeleteAccount}
                          className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/35 space-y-2.5"
                        >
                          <p className="text-[11px] text-rose-100 font-semibold leading-snug">
                            Konfirmasi penghapusan akun <strong>@{currentUser.username}</strong> dengan memasukkan password Anda:
                          </p>
                          <div className="relative">
                            <input
                              type={showAccountPwd.deleteAcc ? 'text' : 'password'}
                              placeholder="Password konfirmasi"
                              value={deletePassword}
                              onChange={(e) => setDeletePassword(e.target.value)}
                              className="w-full pl-3.5 pr-10 py-2 rounded-xl bg-black/30 border border-rose-300/35 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-rose-300"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setShowAccountPwd((p) => ({ ...p, deleteAcc: !p.deleteAcc }))
                              }
                              className="absolute inset-y-0 right-2.5 flex items-center text-white/65 hover:text-white"
                            >
                              {showAccountPwd.deleteAcc ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>

                          {deleteFeedback && (
                            <p className="text-xs font-semibold text-rose-200 bg-rose-500/25 border border-rose-400/35 rounded-xl px-3 py-2">
                              {deleteFeedback.text}
                            </p>
                          )}

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteConfirmStep(false);
                                setDeletePassword('');
                                setDeleteFeedback(null);
                              }}
                              className="py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white transition"
                            >
                              Batal
                            </button>
                            <button
                              type="submit"
                              disabled={deleteProcessing}
                              className="py-2 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-60 text-xs font-extrabold text-white transition shadow-lg"
                            >
                              {deleteProcessing ? 'Menghapus...' : 'Ya, Hapus Akun'}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  </div>
                )}
              </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>

      {/* ==================== MODAL KONFIRMASI LOGOUT ==================== */}
      <AnimatePresence>
        {logoutConfirmOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setLogoutConfirmOpen(false)}
              className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 12 }}
              className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none"
            >
              <div className="w-full max-w-[360px] rounded-3xl glass-modal p-6 text-white shadow-2xl border border-white/25 pointer-events-auto text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-400/40 flex items-center justify-center mx-auto">
                  <LogOut className="w-6 h-6 text-rose-300" />
                </div>

                <div className="space-y-1.5">
                  <h3 className="text-base font-extrabold text-white">
                    Konfirmasi Keluar Akun
                  </h3>
                  <p className="text-xs text-white/75 leading-relaxed">
                    Apakah Anda yakin ingin keluar (Logout) dari akun <strong className="text-white">{currentUser?.name}</strong>?
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setLogoutConfirmOpen(false)}
                    className="py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white transition"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-xs font-extrabold text-white transition shadow-lg"
                  >
                    Ya, Logout
                  </button>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ==================== POP-UP HAMPIR SATU LAYAR "GREEN HOUSE" KHUSUS ROLE ADMIN & DEV MODE ==================== */}
      <AnimatePresence>
        {(isAdmin || isDev) && greenHouseOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setGreenHouseOpen(false)}
              className="fixed inset-0 z-40 bg-slate-950/70 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 20 }}
              transition={{ type: 'spring', stiffness: 300, damping: 28 }}
              className="fixed inset-4 sm:inset-8 md:inset-12 z-50 rounded-3xl glass-modal border border-emerald-300/30 shadow-2xl flex flex-col justify-between p-6 sm:p-10 text-white overflow-hidden"
            >
              {/* Header Pop-up Green House */}
              <div className="flex items-center justify-between pb-4 border-b border-white/15">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-400/20 border border-emerald-300/40 flex items-center justify-center">
                    <Sprout className="w-5 h-5 text-emerald-300" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                      Green House Control & Monitoring System
                    </h2>
                    <p className="text-xs text-white/65">
                      Smart Weather Station UNIKOM • Akses Khusus Role Admin
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => setGreenHouseOpen(false)}
                  className="p-2 rounded-full bg-white/10 hover:bg-white/20 transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Konten Tengah: UNDER MAINTENANCE */}
              <div className="my-auto flex flex-col items-center justify-center text-center px-4">
                <motion.div
                  animate={{ rotate: [0, -10, 10, -10, 0] }}
                  transition={{ duration: 2.5, repeat: Infinity, ease: 'easeInOut' }}
                  className="w-20 h-20 sm:w-24 sm:h-24 rounded-3xl bg-amber-400/20 border-2 border-amber-300/45 flex items-center justify-center mb-6 shadow-[0_0_50px_rgba(251,191,36,0.25)]"
                >
                  <Wrench className="w-10 h-10 sm:w-12 sm:h-12 text-amber-300" />
                </motion.div>

                <span className="px-3.5 py-1 rounded-full bg-amber-400/20 border border-amber-300/40 text-amber-200 text-xs font-extrabold uppercase tracking-widest mb-3">
                  Modul Admin Green House
                </span>

                <h1 className="text-3xl sm:text-5xl md:text-6xl font-black tracking-tight text-white text-legible">
                  UNDER MAINTENANCE
                </h1>

                <p className="mt-3 text-xs sm:text-sm text-white/75 max-w-md leading-relaxed">
                  Sistem kendali dan telemetri <strong>Green House</strong> untuk Role Admin saat ini sedang dalam tahap pengembangan dan integrasi perangkat keras.
                </p>

                <button
                  onClick={() => setGreenHouseOpen(false)}
                  className="mt-7 px-6 py-2.5 rounded-full bg-white text-slate-900 hover:bg-sky-100 font-extrabold text-xs sm:text-sm transition shadow-lg"
                >
                  Kembali ke Dashboard Cuaca
                </button>
              </div>

              {/* Footer Pop-up */}
              <div className="pt-4 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 text-xs text-white/60">
                <span>Login Sebagai: <strong className="text-white">{currentUser?.name}</strong> (@{currentUser?.username})</span>
                <span className="text-emerald-300 font-bold uppercase tracking-wider">
                  RBAC + ABAC Verified • Role: {isDev ? 'DEV MODE' : 'ADMIN'}
                </span>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ==================== SIDEBAR KHUSUS DEV MODE: MANAJEMEN ROLE ADMIN ==================== */}
      {/* Hanya menampilkan & menambah daftar Admin (Tidak memuat User Normal agar tetap ringan) */}
      <AnimatePresence>
        {isDev && adminSidebarOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setAdminSidebarOpen(false)}
              className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm"
            />
            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              className="fixed top-0 right-0 bottom-0 z-50 w-[92vw] max-w-[400px] glass-modal p-6 text-white shadow-2xl flex flex-col justify-between"
            >
              <div className="space-y-5 overflow-y-auto pr-1">
                {/* Header Sidebar */}
                <div className="flex items-center justify-between pb-3.5 border-b border-white/15">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center">
                      <Shield className="w-5 h-5 text-amber-300" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-white">
                        Manajemen Role Admin
                      </h2>
                      <p className="text-[11px] text-white/65">
                        Dev Mode • PostgreSQL Role Manager
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setAdminSidebarOpen(false)}
                    className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 transition"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Form Tambah Admin Baru */}
                <form
                  onSubmit={handleAddAdmin}
                  className="p-4 rounded-2xl bg-white/5 border border-white/15 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
                    <UserPlus className="w-4 h-4" />
                    <span>Tambah Admin Stasiun Baru</span>
                  </div>

                  <div>
                    <label className="text-[11px] text-white/75 block mb-1">
                      Nama Admin
                    </label>
                    <input
                      type="text"
                      placeholder="Misal: Admin UNIKOM Dipatiukur"
                      value={newAdminForm.name}
                      onChange={(e) => setNewAdminForm({ ...newAdminForm, name: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-amber-300"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] text-white/75 block mb-1">
                      Username Admin
                    </label>
                    <input
                      type="text"
                      placeholder="username_admin"
                      value={newAdminForm.username}
                      onChange={(e) => setNewAdminForm({ ...newAdminForm, username: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-amber-300"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] text-white/75 block mb-1">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        type={showAdminPassword ? 'text' : 'password'}
                        placeholder="Minimal 6 karakter"
                        value={newAdminForm.password}
                        onChange={(e) => setNewAdminForm({ ...newAdminForm, password: e.target.value })}
                        className="w-full pl-3 pr-9 py-2 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-amber-300"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminPassword((prev) => !prev)}
                        title={showAdminPassword ? 'Sembunyikan Password' : 'Lihat Password'}
                        className="absolute inset-y-0 right-2.5 flex items-center text-white/65 hover:text-white transition"
                      >
                        {showAdminPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  {adminMsg && (
                    <p className="text-[11px] font-semibold text-emerald-300 bg-emerald-500/15 border border-emerald-400/30 rounded-xl px-3 py-1.5">
                      {adminMsg}
                    </p>
                  )}

                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs transition shadow"
                  >
                    + Simpan Role Admin
                  </button>
                </form>

                {/* Daftar Khusus Role Admin (Tanpa Menampilkan User Biasa) */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-bold text-white/85">
                    <span>Daftar Akun Role Admin</span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 text-[11px]">
                      {adminList.length} Admin
                    </span>
                  </div>

                  <p className="text-[11px] text-white/55 leading-relaxed">
                    Menampilkan khusus pemegang akses <strong>Role Admin</strong>. Akun pengunjung/user umum tidak ditampilkan agar sistem tetap cepat saat produksi.
                  </p>

                  <div className="space-y-2 pt-1">
                    {adminList.map((adm) => (
                      <div
                        key={adm.id}
                        className="p-3 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="text-xs font-bold text-white">{adm.name}</div>
                          <div className="text-[11px] text-white/70 font-mono-tabular">
                            @{adm.username} • <span className="text-amber-300 uppercase">ADMIN</span>
                          </div>
                        </div>
                        <button
                          onClick={() => handleRemoveAdmin(adm.id)}
                          title="Hapus Role Admin"
                          className="p-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/40 text-rose-200 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-white/15 text-[11px] text-white/60 flex items-center justify-between">
                <span>Database: PostgreSQL</span>
                <span className="text-emerald-300 font-semibold">FastAPI Ready</span>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* ==================== MODAL DATABASE SENSOR & TESTING INJECT (KHUSUS DEV MODE) ==================== */}
      <AnimatePresence>
        {isDev && dbModalOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setDbModalOpen(false)}
              className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm"
            />
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94, y: 12 }}
                transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                className="pointer-events-auto w-full max-w-[460px] max-h-[90vh] overflow-y-auto rounded-3xl glass-modal border border-white/20 p-6 text-white shadow-2xl space-y-5"
              >
                <div className="flex items-center justify-between pb-3 border-b border-white/15">
                  <div>
                    <div className="flex items-center gap-2">
                      <Database className="w-4 h-4 text-sky-300" />
                      <span className="text-sm font-bold">Kontrol Database Sensor (WIB)</span>
                    </div>
                    <p className="text-[11px] text-white/70 mt-0.5 font-mono-tabular">
                      Tabel sensor_logs: {dbStats.total_sensor_logs ?? '...'} baris
                      {dbStats.latest_id ? ` | ID terakhir #${dbStats.latest_id}` : ' | Kosong'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDbModalOpen(false)}
                    className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 transition"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* 1. TESTING INJECT (1 DARI 5 SENSOR) */}
                <form onSubmit={handleDevInjectSensor} className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Send className="w-3.5 h-3.5 text-emerald-300" />
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-white/90">
                        Testing Inject (1x Dummy Data)
                      </h4>
                    </div>
                    <span className="text-[10px] font-semibold text-sky-200 bg-sky-400/15 px-2 py-0.5 rounded-full">
                      Zona Waktu WIB
                    </span>
                  </div>

                  {/* Pilihan 1 dari 5 Sensor Rika */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {[
                      { id: 'thp', slave: '0x05', label: 'RK330-01B (Suhu/RH/Tekanan)' },
                      { id: 'wind', slave: '0x03', label: 'RK100-02 (Kec. Angin)' },
                      { id: 'dir', slave: '0x01', label: 'RK110-02 (Arah Angin)' },
                      { id: 'rain', slave: '0x06', label: 'RK400-04 (Curah Hujan)' },
                      { id: 'solar', slave: '0x04', label: 'RK200-04 (Radiasi Surya)' }
                    ].map((s) => {
                      const active = injectSensor === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setInjectSensor(s.id);
                            setDbFeedback(null);
                          }}
                          className={`px-3 py-2 rounded-xl text-left border text-[11px] font-bold transition flex items-center justify-between gap-2 ${
                            active
                              ? 'bg-sky-400/25 border-sky-300/60 text-white shadow'
                              : 'bg-white/5 border-white/15 text-white/75 hover:bg-white/10'
                          }`}
                        >
                          <span className="truncate">{s.label}</span>
                          <span className="font-mono-tabular text-[10px] text-sky-200 shrink-0">
                            {s.slave}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Input Nilai Dummy Sesuai Sensor Terpilih */}
                  <div className="p-3.5 rounded-2xl bg-white/8 border border-white/15 space-y-2.5">
                    {injectSensor === 'thp' && (
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="text-[10px] font-semibold text-white/75 block mb-1">
                            Suhu (°C)
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            value={injectValues.temp}
                            onChange={(e) => setInjectValues((p) => ({ ...p, temp: e.target.value }))}
                            className="w-full px-2.5 py-2 rounded-xl bg-black/25 border border-white/20 text-xs text-white font-mono-tabular focus:outline-none focus:border-sky-300"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-semibold text-white/75 block mb-1">
                            Lembap (%RH)
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            value={injectValues.hum}
                            onChange={(e) => setInjectValues((p) => ({ ...p, hum: e.target.value }))}
                            className="w-full px-2.5 py-2 rounded-xl bg-black/25 border border-white/20 text-xs text-white font-mono-tabular focus:outline-none focus:border-sky-300"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-semibold text-white/75 block mb-1">
                            Tekanan (hPa)
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            value={injectValues.press}
                            onChange={(e) => setInjectValues((p) => ({ ...p, press: e.target.value }))}
                            className="w-full px-2.5 py-2 rounded-xl bg-black/25 border border-white/20 text-xs text-white font-mono-tabular focus:outline-none focus:border-sky-300"
                          />
                        </div>
                      </div>
                    )}

                    {injectSensor === 'wind' && (
                      <div>
                        <label className="text-[10px] font-semibold text-white/75 block mb-1">
                          Kecepatan Angin (m/s, 0..45)
                        </label>
                        <input
                          type="number"
                          step="0.1"
                          value={injectValues.wind_speed}
                          onChange={(e) => setInjectValues((p) => ({ ...p, wind_speed: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl bg-black/25 border border-white/20 text-xs text-white font-mono-tabular focus:outline-none focus:border-sky-300"
                        />
                      </div>
                    )}

                    {injectSensor === 'dir' && (
                      <div>
                        <label className="text-[10px] font-semibold text-white/75 block mb-1">
                          Arah Angin (Derajat 0..360)
                        </label>
                        <input
                          type="number"
                          step="1"
                          value={injectValues.wind_dir}
                          onChange={(e) => setInjectValues((p) => ({ ...p, wind_dir: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl bg-black/25 border border-white/20 text-xs text-white font-mono-tabular focus:outline-none focus:border-sky-300"
                        />
                      </div>
                    )}

                    {injectSensor === 'rain' && (
                      <div>
                        <label className="text-[10px] font-semibold text-white/75 block mb-1">
                          Tambahan Curah Hujan Real-time (mm)
                        </label>
                        <input
                          type="number"
                          step="0.2"
                          min="0"
                          value={injectValues.rain}
                          onChange={(e) => setInjectValues((p) => ({ ...p, rain: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl bg-black/25 border border-white/20 text-xs text-white font-mono-tabular focus:outline-none focus:border-sky-300"
                        />
                      </div>
                    )}

                    {injectSensor === 'solar' && (
                      <div>
                        <label className="text-[10px] font-semibold text-white/75 block mb-1">
                          Radiasi Matahari (W/m², 0..1500)
                        </label>
                        <input
                          type="number"
                          step="10"
                          min="0"
                          value={injectValues.solar}
                          onChange={(e) => setInjectValues((p) => ({ ...p, solar: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl bg-black/25 border border-white/20 text-xs text-white font-mono-tabular focus:outline-none focus:border-sky-300"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={dbBusy}
                      className="w-full py-2.5 rounded-xl bg-gradient-to-r from-sky-400 to-emerald-400 hover:brightness-110 disabled:opacity-60 text-slate-950 font-extrabold text-xs tracking-wide transition shadow-lg flex items-center justify-center gap-2"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {dbBusy ? 'Mengirim...' : 'Inject 1x Dummy Data ke Database'}
                    </button>
                  </div>
                </form>

                {dbFeedback && (
                  <p
                    className={`text-xs font-semibold rounded-xl px-3 py-2 border ${
                      dbFeedback.type === 'success'
                        ? 'text-emerald-200 bg-emerald-500/20 border-emerald-400/35'
                        : 'text-rose-300 bg-rose-500/20 border-rose-400/30'
                    }`}
                  >
                    {dbFeedback.text}
                  </p>
                )}

                {/* 2. HAPUS DATABASE SENSOR (RESET FRESH DARI ID 1) */}
                <div className="pt-4 border-t border-white/15 space-y-2.5">
                  <div className="flex items-center gap-2 text-rose-300">
                    <Trash2 className="w-3.5 h-3.5" />
                    <h4 className="text-xs font-extrabold uppercase tracking-wider">
                      Hapus Database Sensor
                    </h4>
                  </div>

                  {!dbResetConfirm ? (
                    <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-rose-500/10 border border-rose-400/25">
                      <p className="text-[11px] text-white/80 leading-snug">
                        Menghapus seluruh baris di tabel <strong className="text-white">sensor_logs</strong> dari ID 1 sampai saat ini dan mereset urutan ID kembali ke 1 (fresh).
                      </p>
                      <button
                        type="button"
                        disabled={dbBusy}
                        onClick={() => {
                          setDbResetConfirm(true);
                          setDbFeedback(null);
                        }}
                        className="px-3 py-2 rounded-xl bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/40 text-[11px] font-extrabold text-rose-200 transition shrink-0"
                      >
                        Hapus Semua
                      </button>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/40 space-y-3">
                      <p className="text-[11px] text-rose-100 font-semibold leading-snug">
                        Yakin ingin menghapus seluruh data sensor ({dbStats.total_sensor_logs ?? 0} baris) dan memulai ulang dari ID 1? Tindakan ini tidak dapat dibatalkan.
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setDbResetConfirm(false)}
                          className="py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white transition"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          disabled={dbBusy}
                          onClick={handleResetSensorDb}
                          className="py-2 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-60 text-xs font-extrabold text-white transition shadow-lg"
                        >
                          {dbBusy ? 'Menghapus...' : 'Ya, Hapus & Reset ID 1'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>

      {/* ==================== MODAL TEKNIS MODBUS RTU 5 SENSOR RIKA ==================== */}
      <AnimatePresence>
        {drawerOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setDrawerOpen(false)}
              className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="fixed bottom-5 right-5 z-50 w-[92vw] max-w-[460px] rounded-3xl glass-modal p-5 text-white shadow-2xl"
            >
              <div className="flex items-center justify-between pb-3 border-b border-white/15">
                <div>
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-sky-300" />
                    <span className="text-sm font-bold">
                      Data Langsung 5 Sensor Rika (RS485 Modbus-RTU)
                    </span>
                  </div>
                  <p className="text-[11px] text-white/70 mt-0.5 font-mono-tabular">
                    Baudrate: 9600 bps • Data: 8 bits • Stop: 1 bit • Parity: None
                  </p>
                  <p
                    className={`text-[11px] mt-1 font-semibold ${
                      sensorStatus.online ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {sensorStatus.online
                      ? `Logger Aktif • Data masuk ${sensorStatus.lastSeenSeconds ?? 0} detik lalu`
                      : sensorStatus.lastSeenSeconds !== null
                        ? `Logger Offline • Terakhir kirim ${sensorStatus.lastSeenSeconds} detik lalu (batas ${sensorStatus.timeoutSeconds} dtk)`
                        : 'Logger Offline • Belum ada data masuk dari sensor RS485'}
                  </p>
                </div>
                <button
                  onClick={() => setDrawerOpen(false)}
                  className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="mt-3 space-y-2.5 max-h-[65vh] overflow-y-auto pr-1">
                {modbusFrames.map((f) => {
                  const isSensorOnline = Boolean(sensorStatus.health?.[f.healthKey]);
                  return (
                    <div
                      key={f.model}
                      className={`p-3 rounded-2xl border space-y-1 ${
                        isSensorOnline
                          ? 'bg-white/10 border-white/15'
                          : 'bg-white/5 border-rose-400/20'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md bg-sky-400/20 text-sky-200 font-mono-tabular text-[11px] font-bold">
                            {f.slave}
                          </span>
                          <span className="text-xs font-extrabold text-white">
                            {f.model}
                          </span>
                          <span className="text-xs text-white/80">• {f.title}</span>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            isSensorOnline
                              ? 'bg-emerald-400/20 text-emerald-300'
                              : 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
                          }`}
                        >
                          {isSensorOnline ? 'ONLINE' : 'OFFLINE'}
                        </span>
                      </div>

                      <div className="text-[11px] text-white/70">{f.spec}</div>

                      <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular">
                        <span className="text-amber-200 bg-black/30 px-2 py-0.5 rounded">
                          HEX: {isSensorOnline ? f.rxData : '--'}
                        </span>
                        <span className={isSensorOnline ? 'font-bold text-white' : 'text-white/50 italic'}>
                          {isSensorOnline ? f.parsed : 'Sensor offline / menunggu data...'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
