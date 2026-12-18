// src/AtletaDashboard.jsx — NOA Athlete Dashboard v5 — Estilo Garmin/TrainingPeaks
import { useState, useEffect, useRef, memo, useCallback } from 'react'
import GraficoActividadStreams from './GraficoActividadStreams'
import SeccionRace from './SeccionRace'
import SeccionRoute from './SeccionRoute'
import SeccionTecnica from './SeccionTecnica'
import { TwinAtleta } from './SeccionTwin'
import NoahFuel from './NoahFuel'
import SeccionTests from './SeccionTests'
import AlertaPopup from './AlertaPopup'
import AlertasCard from './AlertasCard'
import axios from 'axios'
import {
  LineChart, Line, BarChart, Bar, AreaChart, Area, XAxis, YAxis, Tooltip,
  ResponsiveContainer, CartesianGrid, ReferenceLine, Cell
} from 'recharts'
import { Heart,
  Footprints, Bike as BikeIcon, Waves, Calendar, CalendarDays, BarChart3, TrendingUp, TrendingDown,
  Target, Flag, FlaskConical, CheckCircle2, XCircle, AlertTriangle, Zap, Ruler,
  HeartPulse, Flame, Activity, RotateCw, Satellite, ClipboardList, User, BatteryFull,
  BatteryLow, Moon, GlassWater, Brain, ChevronLeft, ChevronRight, Banana, Minus, Check, Scale, LogOut,
  UserCircle, MessageCircle, Send, ChevronDown, Home, Clock } from 'lucide-react'
import InicioHome from './InicioHome'
import RegistroDiario from './RegistroDiario'
import CicloMenstrual from './CicloMenstrual'
import PantallaNoah from './PantallaNoah'
import SeccionAnalisis from './SeccionAnalisis'
import EficienciaMetabolica from './EficienciaMetabolica'
import HistoriaNoah from './HistoriaNoah'
import { NOAH, FONT } from './noahTheme'

// API — en la PC/celular de casa (red local) sigue usando el puerto 5000,
// como ya funcionaba. En Vercel (1 sola dirección para front y backend)
// no hay puerto separado: todo entra por /api en el mismo dominio. El
// navegador ya sabe en qué dirección está parado — solo se le pregunta.
const esLocal = window.location.hostname === "localhost" || window.location.hostname.startsWith("192.168.")
const API = esLocal
  ? `http://${window.location.hostname}:5000/api`
  : "/api"

// authFetch — wrapper de fetch que agrega el token de sesión guardado por
// el login (mismo localStorage que usa App.js) a cada petición. Reemplaza
// los usos de fetch() nativo en este archivo, que no pasan por el
// interceptor de axios definido en App.js. Si el backend responde 401
// (sesión vencida/inválida), limpia la sesión y manda a /login.
function authFetch(url, options = {}) {
  let token = null
  try {
    const raw = localStorage.getItem('noah_sesion')
    token = raw ? JSON.parse(raw)?.token : null
  } catch {}
  const headers = { ...(options.headers || {}) }
  if (token) headers['Authorization'] = `Bearer ${token}`
  return fetch(url, { ...options, headers }).then(res => {
    if (res.status === 401) {
      try { localStorage.removeItem('noah_sesion') } catch {}
      if (!window.location.pathname.startsWith('/login')) window.location.href = '/login'
    }
    return res
  })
}

// ── PALETA NOAH v6 — armónica y reducida ───────────────────────────────────
// Un único acento (violeta) + 4 colores semánticos fijos (éxito/alerta/peligro/info).
// Las zonas de entrenamiento usan una escala secuencial del mismo acento en vez
// de colores arbitrarios sin relación entre sí. Todo color usado en el archivo
// debe salir de este objeto — no se permiten hex sueltos en los componentes.
const NOAH_C = {
  pageBg:  '#0A0F1E',
  cardBg:  'transparent',
  cardBg2: 'transparent',
  headerBg:'rgba(10,15,30,0.92)',
  border:  'rgba(255,255,255,0.08)',
  border2: 'rgba(255,255,255,0.13)',
  ink:     'rgba(255,255,255,0.92)',
  ink2:    'rgba(255,255,255,0.70)',
  ink3:    'rgba(255,255,255,0.45)',
  ink4:    'rgba(255,255,255,0.28)',

  // Acento único de marca (violeta) — todo lo "interactivo/destacado" usa esta familia
  accent:  '#8B5CF6', accentL: 'rgba(139,92,246,0.14)', accentDim: '#6D28D9',

  // Deportes — derivados del acento, no colores nuevos sin relación
  run:     '#A78BFA', runL: 'rgba(167,139,250,0.14)',
  bike:    '#F59E0B', bikeL: 'rgba(245,158,11,0.12)',
  swim:    '#38BDF8', swimL: 'rgba(56,189,248,0.12)',

  // Métricas de carga
  ctl:     '#8B5CF6', atl: '#F87171',
  tsbPos:  '#34D399', tsbNeg: '#F87171', tsbNeu: '#F59E0B',
  hrv:     '#A78BFA',

  // 4 colores semánticos — ÚNICOS en toda la app para estos significados
  success: '#34D399', successL: 'rgba(52,211,153,0.14)',
  warning: '#F59E0B', warningL: 'rgba(245,158,11,0.14)',
  danger:  '#F87171', dangerL:  'rgba(248,113,113,0.14)',
  info:    '#60A5FA', infoL:    'rgba(96,165,250,0.12)',
  amber:   '#F59E0B', // alias retro-compatible

  // Estados de sesión — mapeados a los 4 semánticos (no colores nuevos)
  done:    '#34D399', doneL: 'rgba(52,211,153,0.14)',
  miss:    '#F87171', missL: 'rgba(248,113,113,0.14)',
  partial: '#F59E0B', partialL: 'rgba(245,158,11,0.14)',
  planned: '#60A5FA', plannedL: 'rgba(96,165,250,0.12)',

  // Zonas — escala secuencial de un solo eje cromático (frío→cálido), no arcoíris suelto
  z1:'#94A3B8', z2:'#5EEAD4', z3:'#F59E0B', z4:'#FB923C', z5:'#F87171', z6:'#C084FC',
  bz1:'#BAE6FD', bz2:'#5EEAD4', bz3:'#38BDF8', bz4:'#8B5CF6', bz5:'#A78BFA', bz6:'#C084FC', bz7:'#F87171',
}

// ── SISTEMA DE DISEÑO PREMIUM v2 — glassmorphism, glow, profundidad ─────────
// Tokens reutilizables para que toda la app tenga la misma identidad visual:
// tarjetas que "flotan" del fondo, blur real, sombras con color del propio
// acento (no solo negro plano), y gradientes sutiles en vez de superficies lisas.
const DS = {
  // Vidrio esmerilado — para tarjetas, modales, headers flotantes
  glass: (tint = 'rgba(255,255,255,0.06)') => ({
    background: tint,
    backdropFilter: 'blur(18px) saturate(140%)',
    WebkitBackdropFilter: 'blur(18px) saturate(140%)',
    border: '1px solid rgba(255,255,255,0.10)',
  }),
  // Tarjeta elevada con sombra de profundidad + leve glow interior (borde superior luminoso)
  cardElevated: (glowColor = null) => ({
    background: 'linear-gradient(165deg, rgba(255,255,255,0.07) 0%, rgba(255,255,255,0.02) 100%)',
    border: '1px solid rgba(255,255,255,0.09)',
    borderRadius: 16,
    boxShadow: glowColor
      ? `0 12px 32px -8px rgba(0,0,0,0.45), 0 0 32px -12px ${glowColor}55, inset 0 1px 0 rgba(255,255,255,0.06)`
      : '0 12px 32px -8px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.06)',
  }),
  // Botón primario premium — gradiente + glow del color de acento + leve elevación al hover (vía clase)
  btnPrimary: (color) => ({
    background: `linear-gradient(135deg, ${color}, ${color}CC)`,
    border: 'none',
    borderRadius: 12,
    color: '#fff',
    fontWeight: 700,
    boxShadow: `0 6px 20px -4px ${color}77, inset 0 1px 0 rgba(255,255,255,0.25)`,
    transition: 'transform 0.15s ease, box-shadow 0.15s ease',
  }),
  btnGhost: () => ({
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid rgba(255,255,255,0.10)',
    borderRadius: 12,
    color: 'rgba(255,255,255,0.75)',
    fontWeight: 600,
  }),
  // Fondo de página con profundidad — gradiente radial sutil + textura de ruido implícita por capas
  pageBackground: {
    background: `
      radial-gradient(circle at 15% 0%, rgba(167,139,250,0.10) 0%, transparent 45%),
      radial-gradient(circle at 85% 15%, rgba(56,189,248,0.08) 0%, transparent 45%),
      radial-gradient(circle at 50% 100%, rgba(52,211,153,0.06) 0%, transparent 50%),
      #0A0F1E
    `,
    minHeight: '100vh',
  },
  // Glow de texto para títulos destacados (números grandes tipo CTL/TSS)
  textGlow: (color) => ({
    color,
    textShadow: `0 0 24px ${color}66, 0 0 4px ${color}33`,
  }),
  // Separador con gradiente (en vez de línea sólida plana)
  dividerGradient: {
    height: 1,
    background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.12), transparent)',
    border: 'none',
  },
}

const ZONA_COLORS = {
  Z1:NOAH_C.z1, Z2:NOAH_C.z2, Z3:NOAH_C.z3, Z4:NOAH_C.z4, Z5:NOAH_C.z5, Z6:NOAH_C.z6, 'Z1-Z2':NOAH_C.z2,
  BZ1:NOAH_C.bz1, BZ2:NOAH_C.bz2, BZ3:NOAH_C.bz3, BZ4:NOAH_C.bz4, BZ5:NOAH_C.bz5, BZ6:NOAH_C.bz6, BZ7:NOAH_C.bz7,
}
// Etiqueta del eje Y para run/swim, donde el valor numérico representa el
// nivel de zona (1=Z1 ... 6=Z6), no watts directos.
const ZONA_COLORS_LABEL = {0:'', 1:'Z1', 2:'Z2', 3:'Z3', 4:'Z4', 5:'Z5', 6:'Z6'}

// ── Render de markdown liviano para las respuestas del chat de NOAH ──────────
// Entiende **negrita**, *cursiva*, `code`, titulos (#), viñetas (- * •),
// listas numeradas (1.), tablas estilo | a | b | y separadores ---. No agrega
// dependencias (parser propio). Ante algo raro, nunca tira: muestra el texto.
function _mdInline(txt) {
  if (txt == null) return null
  const out = []
  let rest = String(txt)
  let key = 0
  const re = /(\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`)/
  let m
  while ((m = rest.match(re))) {
    const idx = m.index
    if (idx > 0) out.push(rest.slice(0, idx))
    if (m[2] != null) out.push(<strong key={key++} style={{ fontWeight:700, color:'#fff' }}>{m[2]}</strong>)
    else if (m[3] != null) out.push(<em key={key++}>{m[3]}</em>)
    else if (m[4] != null) out.push(<code key={key++} style={{ background:'rgba(255,255,255,0.08)', padding:'1px 5px', borderRadius:4, fontSize:'0.92em' }}>{m[4]}</code>)
    rest = rest.slice(idx + m[0].length)
  }
  if (rest) out.push(rest)
  return out
}

function MarkdownLite({ texto }) {
  const raw = String(texto == null ? '' : texto).replace(/\r/g, '')
  const lines = raw.split('\n')
  const isRow = (l) => l.trim().startsWith('|') && l.indexOf('|', 1) > 0
  const isSep = (l) => l.includes('-') && /^\s*\|?[\s:|-]+\|?\s*$/.test(l)
  const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (isRow(line) && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = cells(line); const rows = []; let j = i + 2
      while (j < lines.length && isRow(lines[j])) { rows.push(cells(lines[j])); j++ }
      blocks.push({ type: 'table', head, rows }); i = j; continue
    }
    if (line.match(/^\s*[-*•]\s+/) || line.match(/^\s*\d+\.\s+/)) {
      const items = []
      while (i < lines.length) {
        const b = lines[i].match(/^\s*[-*•]\s+(.*)$/)
        const n = lines[i].match(/^\s*(\d+)\.\s+(.*)$/)
        if (b) { items.push({ t: b[1] }); i++ }
        else if (n) { items.push({ t: n[2], n: n[1] }); i++ }
        else break
      }
      blocks.push({ type: 'list', items }); continue
    }
    const mh = line.match(/^\s*(#{1,4})\s+(.*)$/)
    if (mh) { blocks.push({ type: 'h', level: mh[1].length, text: mh[2] }); i++; continue }
    if (/^\s*---+\s*$/.test(line)) { blocks.push({ type: 'hr' }); i++; continue }
    if (line.trim() === '') { i++; continue }
    const para = [line]; i++
    while (i < lines.length && lines[i].trim() !== '' && !isRow(lines[i]) &&
           !lines[i].match(/^\s*[-*•]\s+/) && !lines[i].match(/^\s*\d+\.\s+/) &&
           !lines[i].match(/^\s*#{1,4}\s+/) && !/^\s*---+\s*$/.test(lines[i])) {
      para.push(lines[i]); i++
    }
    blocks.push({ type: 'p', text: para.join(' ') })
  }
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
      {blocks.map((b, bi) => {
        if (b.type === 'table') return (
          <div key={bi} style={{ overflowX:'auto', margin:'2px 0' }}>
            <table style={{ borderCollapse:'collapse', width:'100%', fontSize:12.5 }}>
              <thead><tr>{b.head.map((h, hi) => (
                <th key={hi} style={{ textAlign:'left', padding:'6px 8px', color:'#C4B5FD', fontWeight:700,
                  borderBottom:'1px solid rgba(255,255,255,0.18)', whiteSpace:'nowrap' }}>{_mdInline(h)}</th>
              ))}</tr></thead>
              <tbody>{b.rows.map((r, ri) => (
                <tr key={ri}>{r.map((c, ci) => (
                  <td key={ci} style={{ padding:'6px 8px', borderBottom:'1px solid rgba(255,255,255,0.06)',
                    color:'rgba(255,255,255,0.88)', verticalAlign:'top' }}>{_mdInline(c)}</td>
                ))}</tr>
              ))}</tbody>
            </table>
          </div>
        )
        if (b.type === 'list') return (
          <div key={bi} style={{ display:'flex', flexDirection:'column', gap:4 }}>
            {b.items.map((it, ii) => (
              <div key={ii} style={{ display:'flex', gap:8, alignItems:'flex-start' }}>
                <span style={{ color:'#8B5CF6', fontWeight:700, flexShrink:0, minWidth:it.n ? 16 : 8 }}>{it.n ? it.n + '.' : '•'}</span>
                <span style={{ flex:1 }}>{_mdInline(it.t)}</span>
              </div>
            ))}
          </div>
        )
        if (b.type === 'h') return (
          <div key={bi} style={{ fontWeight:700, color:'#fff', fontSize: b.level <= 2 ? 15 : 14, marginTop:2 }}>{_mdInline(b.text)}</div>
        )
        if (b.type === 'hr') return <div key={bi} style={{ height:1, background:'rgba(255,255,255,0.12)', margin:'2px 0' }}/>
        return <div key={bi} style={{ lineHeight:1.5 }}>{_mdInline(b.text)}</div>
      })}
    </div>
  )
}

// Iconos de deporte — wrappers de Lucide con la misma interfaz {size,color}
// que usaban los SVG caseros, para no romper los call-sites existentes.
const IconRun  = ({ size=18, color='currentColor' }) => <Footprints size={size} color={color} strokeWidth={2} />
const IconBike = ({ size=18, color='currentColor' }) => <BikeIcon   size={size} color={color} strokeWidth={2} />
const IconSwim = ({ size=18, color='currentColor' }) => <Waves      size={size} color={color} strokeWidth={2.2} />

const SPORT = {
  running:  { color: NOAH_C.run,  light: NOAH_C.runL,  Icon: IconRun,  label: 'Running',  short: 'RUN'  },
  cycling:  { color: NOAH_C.bike, light: NOAH_C.bikeL, Icon: IconBike, label: 'Ciclismo', short: 'BIKE' },
  swimming: { color: NOAH_C.swim, light: NOAH_C.swimL, Icon: IconSwim, label: 'Natación', short: 'SWIM' },
}

const ESTADO = {
  done:    { color: NOAH_C.success, light: NOAH_C.successL, label: 'Completada',   icon: CheckCircle2 },
  miss:    { color: NOAH_C.danger,  light: NOAH_C.dangerL,   label: 'No realizada', icon: XCircle },
  partial: { color: NOAH_C.warning, light: NOAH_C.warningL,  label: 'Modificada',   icon: AlertTriangle },
  planned: { color: NOAH_C.planned, light: NOAH_C.plannedL,  label: 'Planificada',  icon: Minus },
  rest:    { color: NOAH_C.ink4,    light: '#F3F4F6',   label: 'Descanso',     icon: Minus },
}

function hoyKey() { return new Date().toISOString().slice(0, 10) }
function fmtDist(km) {
  // Garmin CSV guarda en metros cuando distance_km tiene valores >500
  if (!km) return '--'
  const real = km > 500 ? km / 1000 : km
  return real >= 1 ? `${real.toFixed(2)} km` : `${Math.round(real*1000)} m`
}
function fmtPaceStr(pace) {
  if (!pace) return '--'
  const m = Math.floor(pace), s = Math.round((pace-m)*60)
  return `${m}:${String(s).padStart(2,'0')} /km`
}
function getDiaKey(f) { return f ? f.slice(0, 10) : null }
// ¿Hay una sesión prescripta exigente (TSS >= 70) al día siguiente de
// `fecha`? Se usa para avisarle a la recomendación de nutrición
// post-entreno si conviene cargar carbohidratos fuerte en las próximas 4h
// o alcanza con una comida normal -- antes este dato nunca se calculaba y
// la recomendación siempre daba el mensaje genérico "depende".
function hayExigenteManana(sesiones, fecha) {
  if (!sesiones?.length || !fecha) return false
  const manana = new Date(fecha + 'T12:00:00')
  manana.setDate(manana.getDate() + 1)
  const mananaKey = manana.toISOString().slice(0, 10)
  return sesiones.some(s => getDiaKey(s.fecha) === mananaKey && (s.tss || 0) >= 70)
}
function fmtPace(p) {
  if (!p) return '--'
  const m = Math.floor(p), s = Math.round((p - m) * 60)
  return `${m}:${String(s).padStart(2, '0')}`
}
function fmtDur(d) {
  if (!d) return '--'
  return d < 1 ? `${Math.round(d * 60)}"` : `${Math.round(d)}'`
}
function getEstado(s) {
  if (!s) return 'rest'
  if (s.completada === true || s.estado === 'done') return 'done'
  if (s.estado === 'partial' || s.completada === 'partial') return 'partial'
  const fk = getDiaKey(s.fecha)
  if (fk && fk < hoyKey() && !s.completada) return 'miss'
  return 'planned'
}

// ── Icono compacto de deporte — reemplaza el patrón emoji running/cycling/swim ──
function SportIcon({ sport, size = 13, color }) {
  const s = SPORT[sport] || SPORT.running
  const Icon = s.Icon
  return <Icon size={size} color={color || s.color} />
}

// ── Sport Tag — ícono SVG + texto "RUN / BIKE / SWIM" ─────────────────────────
function SportTag({ sport, size = 'sm' }) {
  const s = SPORT[sport] || SPORT.running
  const { Icon } = s
  const isSm = size === 'sm'
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5,
      padding: isSm ? '3px 9px' : '5px 12px',
      borderRadius: 6, fontSize: isSm ? 11 : 12, fontWeight: 700,
      color: s.color, background: s.light,
      border: `1px solid ${s.color}33`,
      whiteSpace: 'nowrap',
    }}>
      <Icon size={isSm ? 13 : 15} color={s.color} />
      {s.short}
    </span>
  )
}

function EstadoTag({ estado }) {
  const e = ESTADO[estado] || ESTADO.planned
  const Icon = e.icon
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      padding: '3px 9px', borderRadius: 6, fontSize: 11, fontWeight: 600,
      color: e.color, background: e.light, border: `1px solid ${e.color}33`,
    }}>
      <Icon size={12} color={e.color} /> {e.label}
    </span>
  )
}

function MetricPill({ label, value, unit, color }) {
  return (
    <div style={{
      position: 'relative',
      background: `linear-gradient(150deg, rgba(255,255,255,0.085) 0%, rgba(255,255,255,0.025) 65%)`,
      backdropFilter: 'blur(16px) saturate(150%)', WebkitBackdropFilter: 'blur(16px) saturate(150%)',
      border: `1px solid rgba(255,255,255,0.10)`,
      borderRadius: 13, padding: '12px 15px', minWidth: 75, flex: 1,
      boxShadow: `0 10px 28px -6px rgba(0,0,0,0.5), 0 0 22px -6px ${color}30, inset 0 1px 0 rgba(255,255,255,0.10), inset 0 -1px 0 rgba(0,0,0,0.15)`,
      overflow: 'hidden',
    }}>
      {/* Línea de acento superior con glow, en vez de borde sólido plano */}
      <div style={{ position:'absolute', top:0, left:'8%', right:'8%', height:2.5,
        background: `linear-gradient(90deg, transparent, ${color}, transparent)`,
        boxShadow: `0 0 8px ${color}` }} />
      <div style={{ fontSize: 9, fontWeight: 700, color: 'rgba(255,255,255,0.42)',
        letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 5 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color: color,
        lineHeight: 1, textShadow: `0 0 16px ${color}70, 0 0 4px ${color}40` }}>{value ?? '--'}</div>
      {unit && <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.35)', marginTop: 3 }}>{unit}</div>}
    </div>
  )
}

function ScoreBadge({ score, color, label }) {
  const col = color === 'verde' ? NOAH_C.done : color === 'rojo' ? NOAH_C.miss : color === 'naranja' ? NOAH_C.partial : NOAH_C.tsbNeu
  const pct = score != null ? Math.round(score * 100) : null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
      <div style={{
        width: 72, height: 72, borderRadius: '50%', position: 'relative',
        background: `conic-gradient(${col} ${(pct||0)*3.6}deg, #E5E7EB 0deg)`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        boxShadow: `0 0 0 3px white, 0 3px 10px ${col}28`,
      }}>
        <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'white', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <span style={{ fontSize: 17, fontWeight: 800, color: col, lineHeight: 1 }}>{pct ?? '--'}</span>
          <span style={{ fontSize: 8, color: NOAH_C.ink4, fontWeight: 600, letterSpacing: 0.5 }}>SCORE</span>
        </div>
      </div>
      <span style={{ fontSize: 10, fontWeight: 700, color: col, textTransform: 'uppercase', letterSpacing: 0.5 }}>{label}</span>
    </div>
  )
}

function ProgressBar({ label, value, max, color, unit }) {
  const pct = Math.min(100, Math.round(((value||0)/max)*100))
  return (
    <div style={{ marginBottom: 13 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
        <span style={{ fontSize: 12, color: NOAH_C.ink3, fontWeight: 500 }}>{label}</span>
        <span style={{ fontSize: 12, fontWeight: 700, color }}>{value?.toFixed?.(1) ?? value}{unit}</span>
      </div>
      <div style={{ height: 5, background: '#E5E7EB', borderRadius: 99, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${pct}%`, background: `linear-gradient(90deg, ${color}88, ${color})`, borderRadius: 99 }} />
      </div>
    </div>
  )
}

// Cache simple de zonas por atleta+deporte — evita refetchear en cada render
const _zonasCacheAtleta = {}
function useZonasAtletaDash(atletaId, sport) {
  const [zonas, setZonas] = useState(null)
  useEffect(() => {
    if (!atletaId || !sport) return
    const key = `${atletaId}-${sport}`
    if (_zonasCacheAtleta[key]) { setZonas(_zonasCacheAtleta[key]); return }
    authFetch(`${API}/atletas/${atletaId}/zonas/${sport}`)
      .then(r => r.json())
      .then(r => { _zonasCacheAtleta[key] = r.data; setZonas(r.data) })
      .catch(() => {})
  }, [atletaId, sport])
  return zonas
}

// Texto resumen del plan, tal como lo armó/editó el coach:
// "30' Z1 + 4×5' Z3 (pausa 3' activa) + 10' Z1"
function resumenTextoPlan(bloques) {
  return bloques.map(b => {
    const dur = fmtDur(b.duracion_min)
    const base = b.repeticiones > 1 ? `${b.repeticiones}×${dur} ${b.zona}` : `${dur} ${b.zona}`
    if (b.pausa_min > 0 && b.repeticiones > 1) {
      const tipoPausa = b.pausa_activa === false ? 'pasiva' : 'activa'
      return `${base} (pausa ${fmtDur(b.pausa_min)} ${tipoPausa})`
    }
    return base
  }).join(' + ')
}

function WorkoutChart({ sesion, atletaId, mostrarGrafico = true, graphBleed = 0 }) {
  const sport = sesion?.sport || 'running'
  const zonas = useZonasAtletaDash(atletaId, sport)
  if (!sesion?.bloques?.length) return null
  const sc = SPORT[sport] || SPORT.running

  // Construir el perfil de la sesión en el tiempo: eje X = minuto acumulado,
  // eje Y = watts reales (bike) o nivel de zona (run/swim, ya que el pace
  // varía por bloque pero no tenemos pace punto-a-punto). Cada bloque genera
  // 2 puntos (inicio y fin a la misma altura) para que el área quede "escalonada"
  // y se vea como un perfil de potencia real, no una curva suavizada falsa.
  const ORDEN_ZONA = {Z1:1,Z2:2,Z3:3,Z4:4,Z5:5,Z6:6,BZ1:1,BZ2:2,BZ3:3,BZ4:4,BZ5:5,BZ6:6,BZ7:7}
  const esBike = sport === 'cycling'

  let tAcum = 0
  const perfil = []
  perfil.push({ t:0, valor:0, zona:sesion.bloques[0]?.zona, esPausa:false })

  sesion.bloques.forEach(b => {
    const reps = b.repeticiones || 1
    const durBloqueMin = b.duracion_min < 1 ? b.duracion_min : b.duracion_min
    const valorTrabajo = esBike ? (((b.watts_min||0)+(b.watts_max||0))/2 || ORDEN_ZONA[b.zona]*40)
                                  : ORDEN_ZONA[b.zona] || 1
    const valorPausa = esBike ? 0 : 0.5

    for (let r = 0; r < reps; r++) {
      perfil.push({ t:tAcum, valor:valorTrabajo, zona:b.zona, esPausa:false,
        watts_min:b.watts_min, watts_max:b.watts_max, pace:b.pace_ref })
      tAcum += durBloqueMin
      perfil.push({ t:tAcum, valor:valorTrabajo, zona:b.zona, esPausa:false,
        watts_min:b.watts_min, watts_max:b.watts_max, pace:b.pace_ref })

      if (b.pausa_min > 0 && r < reps - 1) {
        perfil.push({ t:tAcum, valor:valorPausa, zona:'pausa', esPausa:true, activa:b.pausa_activa!==false })
        tAcum += b.pausa_min
        perfil.push({ t:tAcum, valor:valorPausa, zona:'pausa', esPausa:true, activa:b.pausa_activa!==false })
      }
    }
  })

  // Referencia de zona del atleta — SIN HR, según deporte: watts (bike), pace (run/swim)
  // La zona de referencia es la de MAYOR INTENSIDAD (el trabajo real), no la
  // de mayor duración — el calentamiento Z1 suele durar más que el bloque de
  // trabajo, pero la referencia útil para el atleta es la zona que entrena.
  const zonaPrincipal = sesion.bloques.reduce((max,b) =>
    (ORDEN_ZONA[b.zona]||0) > (ORDEN_ZONA[max]||0) ? b.zona : max, sesion.bloques[0]?.zona)
  const zonaKey = zonaPrincipal?.replace('BZ','Z')
  const zInfo = zonas && typeof zonas==='object' && !Array.isArray(zonas) ? zonas.zonas?.[zonaKey] : null
  const tsbAtleta = zonas?.tsb
  const sugerenciaPisoTecho = tsbAtleta != null
    ? (tsbAtleta >= 0 ? 'Conviene trabajar al techo de la zona — buena frescura.'
       : tsbAtleta >= -15 ? 'Trabajar en el centro de la zona — fatiga moderada.'
       : 'Conviene trabajar al piso de la zona — fatiga acumulada.')
    : null

  const refZonaStr = zInfo
    ? (esBike ? `${zInfo.w_min ?? '?'}–${zInfo.w_max ?? '?'}W` : null)
    : null

  const yMax = esBike ? Math.max(...perfil.map(p=>p.valor), 50) * 1.15 : 7

  return (
    <div>
      {/* Resumen del plan — una línea legible */}
      <div style={{ fontSize:13, fontWeight:600, color:NOAH.ink, marginBottom:4, lineHeight:1.5 }}>
        {resumenTextoPlan(sesion.bloques)}
      </div>
      <div style={{ fontSize:11, color:NOAH.ink45, marginBottom:mostrarGrafico?14:10 }}>
        ⏱ {Math.round(sesion.duracion)} min total · TSS {sesion.tss}
      </div>

      {mostrarGrafico && (
        <div style={{
          background:'linear-gradient(165deg, #1C211C 0%, #13160F 100%)',
          borderRadius:20, padding:'16px 14px 8px', marginBottom:12,
          marginLeft:-graphBleed, marginRight:-graphBleed,
          border:'1px solid rgba(255,255,255,0.08)',
          boxShadow:'0 14px 34px -18px rgba(41,45,41,0.55)',
        }}>
          <ResponsiveContainer width="100%" height={170}>
            <AreaChart data={perfil} margin={{top:4,right:4,left:-18,bottom:0}}>
              <defs>
                <linearGradient id={`grad-area-${sport}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={sc.color} stopOpacity={0.85}/>
                  <stop offset="100%" stopColor={sc.color} stopOpacity={0.08}/>
                </linearGradient>
                <filter id="areaGlow" x="-20%" y="-20%" width="140%" height="140%">
                  <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor={sc.color} floodOpacity="0.5"/>
                </filter>
              </defs>
              <CartesianGrid strokeDasharray="2 4" stroke="rgba(255,255,255,0.06)" vertical={false} />
              <XAxis dataKey="t" type="number" domain={[0, 'dataMax']}
                tick={{ fill:'rgba(255,255,255,0.45)', fontSize:10 }} axisLine={false} tickLine={false}
                tickFormatter={v=>`${Math.round(v)}'`} />
              <YAxis domain={[0, yMax]} tick={{ fill:'rgba(255,255,255,0.35)', fontSize:10 }}
                axisLine={false} tickLine={false}
                tickFormatter={v => esBike ? `${Math.round(v)}W` : (ZONA_COLORS_LABEL[Math.round(v)]||'')} />
              <Tooltip
                contentStyle={{ background:'#1A1F2E', border:'1px solid rgba(255,255,255,0.1)', borderRadius:10,
                  fontSize:12, boxShadow:'0 8px 24px rgba(0,0,0,0.4)', color:'#fff' }}
                itemStyle={{ color:'#fff' }}
                labelFormatter={v => `min ${Math.round(v)}`}
                formatter={(v,n,props) => {
                  const d = props.payload
                  if (d.esPausa) return [d.activa?'Pausa activa':'Pausa pasiva', '']
                  const ref = esBike && d.watts_min ? `${d.watts_min}–${d.watts_max}W`
                    : sport==='swimming'&&d.pace ? `${fmtPace(d.pace)}/100m`
                    : d.pace ? `${fmtPace(d.pace)}/km` : ''
                  return [ref || d.zona, d.zona]
                }}
              />
              <Area type="stepAfter" dataKey="valor" stroke={sc.color} strokeWidth={2.5}
                fill={`url(#grad-area-${sport})`} filter="url(#areaGlow)" isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Referencia de zona del atleta — SOLO watts/pace, nunca HR */}
      {(refZonaStr || sugerenciaPisoTecho) && (
        <div style={{ fontSize:11, color:NOAH.ink70, marginBottom:10, padding:'8px 12px',
          background:NOAH.surfaceAlt, borderRadius:10, border:`1px solid ${NOAH.border}` }}>
          {refZonaStr && <span>Referencia {zonaPrincipal}: <b style={{color:NOAH.salvia}}>{refZonaStr}</b></span>}
          {refZonaStr && sugerenciaPisoTecho && <span> · </span>}
          {sugerenciaPisoTecho && <span style={{fontStyle:'italic'}}>{sugerenciaPisoTecho}</span>}
        </div>
      )}

      {/* Nutrición — estilo app (salvia), no naranja */}
      {sesion.descripcion && sesion.descripcion.includes('Nutrición:') && (
        <div style={{ padding:'10px 13px', background:'rgba(120,134,107,0.10)',
          border:`1px solid rgba(120,134,107,0.30)`, borderRadius:12, fontSize:12, color:NOAH.ink70, lineHeight:1.5,
          display:'flex', alignItems:'flex-start', gap:7 }}>
          <Banana size={14} color={NOAH.salvia} style={{flexShrink:0, marginTop:1}}/>
          <span><b style={{color:NOAH.salvia}}>Nutrición sugerida:</b> {sesion.descripcion.split('Nutrición:')[1].trim()}</span>
        </div>
      )}
    </div>
  )
}

function SesionCard({ sesion, expandida, onToggle, esHoy, atletaId, prescId }) {
  const estado = getEstado(sesion)
  const e = ESTADO[estado]
  const s = SPORT[sesion?.sport||'running']
  const borderLeft = estado==='done'?NOAH_C.done:estado==='miss'?NOAH_C.miss:estado==='partial'?NOAH_C.partial:esHoy?s.color:NOAH_C.border2

  // ── Enviar a Garmin — sube esta sesión prescripta al reloj del atleta ──
  const [gEstado, setGEstado] = useState(null)   // null | 'load' | 'ok' | 'err'
  const [gMsg, setGMsg] = useState('')
  const puedeEnviarGarmin = prescId != null && sesion?.sesion_num != null && atletaId
  const enviarGarmin = async () => {
    if (gEstado === 'load') return
    setGEstado('load'); setGMsg('')
    try {
      const r = await authFetch(
        `${API}/atletas/${atletaId}/prescripcion/${prescId}/sesion/${sesion.sesion_num}/push_garmin`,
        { method: 'POST' }
      )
      const j = await r.json().catch(() => ({}))
      if (r.ok && j?.data?.workoutId) {
        setGEstado('ok')
        setGMsg(j.data.agendado ? 'Enviado a tu Garmin y agendado ✓' : 'Enviado a tu Garmin ✓')
      } else {
        setGEstado('err')
        setGMsg(j?.error || 'No se pudo enviar')
      }
    } catch (err) {
      setGEstado('err'); setGMsg(String(err?.message || err))
    }
  }
  return (
    <div style={{ borderLeft:`3px solid ${borderLeft}` }}>
      <div onClick={onToggle} style={{ padding:'10px 0 10px 13px', cursor:'pointer', display:'flex', alignItems:'center', gap:12 }}>
        {/* Ícono deporte con label */}
        <div style={{ width:44, height:44, borderRadius:8, flexShrink:0, background:s.light, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:2 }}>
          <s.Icon size={16} color={s.color} />
          <span style={{ fontSize:8, fontWeight:800, color:s.color, letterSpacing:0.8 }}>{s.short}</span>
        </div>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontSize:14, fontWeight:600, color:NOAH_C.ink, marginBottom:3, lineHeight:1.2 }}>{sesion.nombre}</div>
          <div style={{ fontSize:11, color:NOAH_C.ink3, display:'flex', gap:10, flexWrap:'wrap' }}>
            {sesion.duracion && <span style={{display:'inline-flex',alignItems:'center',gap:3}}><Clock size={11} /> {Math.round(sesion.duracion)} min</span>}
            {sesion.tss && <span>TSS {sesion.tss}</span>}
            {sesion.sport==='cycling' && sesion.watts_min ? <span>{sesion.watts_min}–{sesion.watts_max}W</span>
              : sesion.sport==='swimming' && sesion.pace_ref ? <span>{fmtPace(sesion.pace_ref)}/100m</span>
              : sesion.pace_ref ? <span>{fmtPace(sesion.pace_ref)}/km</span> : null}
          </div>
        </div>
        <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:5, flexShrink:0 }}>
          <SportTag sport={sesion.sport||'running'} />
          <EstadoTag estado={estado} />
        </div>
        <span style={{ fontSize:12, color:NOAH_C.ink4, transform:expandida?'rotate(180deg)':'none', transition:'transform 0.2s', marginLeft:4 }}>▾</span>
      </div>
      {expandida && (
        <div style={{ borderTop:`1px solid ${NOAH_C.border}`, padding:'14px 0 14px 13px' }}>
          {/* Enviar a Garmin — baja el entrenamiento al reloj del atleta */}
          {puedeEnviarGarmin && (
            <div style={{ marginBottom:14, display:'flex', alignItems:'center', gap:10, flexWrap:'wrap' }}>
              <button onClick={enviarGarmin} disabled={gEstado==='load'}
                style={{ display:'inline-flex', alignItems:'center', gap:7, padding:'8px 14px',
                  borderRadius:999, cursor:gEstado==='load'?'wait':'pointer',
                  border:`1px solid ${s.color}`, background:gEstado==='ok'?s.color:'transparent',
                  color:gEstado==='ok'?'#fff':s.color, fontSize:12, fontWeight:700,
                  opacity:gEstado==='load'?0.7:1 }}>
                <Send size={13}/>
                {gEstado==='load' ? 'Enviando…' : gEstado==='ok' ? 'Enviado' : 'Enviar a Garmin'}
              </button>
              {gMsg && (
                <span style={{ fontSize:11.5, fontWeight:600,
                  color:gEstado==='err'?NOAH_C.danger:NOAH_C.success }}>{gMsg}</span>
              )}
            </div>
          )}
          <WorkoutChart sesion={sesion} atletaId={atletaId} mostrarGrafico={false} />
          {/* Actividad realizada si la sesión ya pasó */}
          {getDiaKey(sesion.fecha) <= hoyKey() && atletaId && (
            <div style={{marginTop:14}}>
              <div style={{height:1,background:NOAH_C.border,marginBottom:14}}/>
              <div style={{fontSize:10,fontWeight:600,color:NOAH_C.ink4,letterSpacing:1,
                textTransform:'uppercase',marginBottom:10}}>Lo que hiciste</div>
              <ActividadRealizada sesionPresc={sesion} atletaId={atletaId} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function SemanaCompleta({ presc, atletaId, sesionExpandida, setSesionExpandida }) {
  const [actsSemana, setActsSemana] = useState({})

  // Calcular inicio de la semana actual (lunes)
  const hoy = hoyKey()
  const hoyDate = new Date(hoy+'T12:00:00')
  const diaSemana = hoyDate.getDay() || 7  // 1=lun, 7=dom
  const lunesActual = new Date(hoyDate)
  lunesActual.setDate(hoyDate.getDate() - diaSemana + 1)
  const domingoActual = new Date(lunesActual)
  domingoActual.setDate(lunesActual.getDate() + 6)
  const desdeStr = lunesActual.toISOString().slice(0,10)
  const hastaStr = domingoActual.toISOString().slice(0,10)

  // Cargar actividades reales de la semana actual
  useEffect(() => {
    if (!atletaId) return
    authFetch(`${API}/atletas/${atletaId}/actividades_rango?desde=${desdeStr}&hasta=${hastaStr}`)
      .then(r=>r.json()).then(r=>setActsSemana(r.data?.actividades||{})).catch(()=>{})
  }, [atletaId, desdeStr])

  // Filtrar sesiones al rango de la semana actual -- antes se tomaban
  // TODAS las sesiones de la prescripcion activa (si abarcaba varias
  // semanas / mesociclo, se acumulaban semanas viejas en este tab).
  const sesiones = (presc?.prescripcion?.sesiones || []).filter(s => {
    const fk = getDiaKey(s.fecha)
    return fk && fk >= desdeStr && fk <= hastaStr
  })
  const porDia = {}
  sesiones.forEach(s => { const fk = getDiaKey(s.fecha)||'sin-fecha'; if(!porDia[fk])porDia[fk]=[]; porDia[fk].push(s) })

  // Agregar días de la semana actual que no están en la prescripción pero tienen actividad
  Object.keys(actsSemana).forEach(f => { if(!porDia[f]) porDia[f] = [] })

  // Si no hay nada esta semana, mostrar la prescripción activa
  const dias = Object.keys(porDia).length > 0
    ? Object.keys(porDia).sort()
    : []

  if (!dias.length) return (
    <div style={{ textAlign:'center', padding:48, color:NOAH_C.ink3, fontSize:14 }}>Sin planificación para esta semana</div>
  )

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
      {dias.map(fk => {
        const sesDia = porDia[fk]
        const esHoy = fk===hoy
        const esPasado = fk<hoy
        const sc0 = SPORT[sesDia[0]?.sport||'running']
        const fkDate = fk!=='sin-fecha' ? new Date(fk+'T12:00:00') : null
        const diaNombre = fkDate ? fkDate.toLocaleDateString('es-AR',{weekday:'long',day:'numeric',month:'short'}) : 'Sin fecha'
        return (
          <div key={fk}>
            <div style={{ padding:'6px 2px', borderBottom:`1px solid ${esHoy?sc0.color+'40':NOAH_C.border}`, display:'flex', alignItems:'center', gap:10, marginBottom:10 }}>
              <span style={{ fontSize:11, fontWeight:700, letterSpacing:0.8, textTransform:'uppercase', color:esHoy?sc0.color:esPasado?NOAH_C.ink4:NOAH_C.ink3 }}>{diaNombre}</span>
              {esHoy && <span style={{ fontSize:9, fontWeight:700, color:sc0.color, background:sc0.light, borderRadius:99, padding:'2px 7px', border:`1px solid ${sc0.color}33` }}>HOY</span>}
              <div style={{ flex:1 }} />
              <span style={{ fontSize:11, color:NOAH_C.ink4 }}>TSS {sesDia.reduce((a,s)=>a+(s.tss||0),0)}</span>
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
              {sesDia.map((s,i) => (
                <SesionCard key={i} sesion={s} esHoy={esHoy}
                  atletaId={atletaId}
                  prescId={presc?.prescripcion?.id}
                  expandida={sesionExpandida===`${fk}-${i}`}
                  onToggle={() => setSesionExpandida(sesionExpandida===`${fk}-${i}`?null:`${fk}-${i}`)}
                />
              ))}
              {/* Actividades reales del día sin prescripción -- colapsable, boton verde solido */}
              {sesDia.length===0 && (actsSemana[fk]||[]).map((act,i)=>{
                const keyExpand = `${fk}-real-${i}`
                const abierta = sesionExpandida===keyExpand
                return (
                <div key={i} style={{background:NOAH_C.cardBg,borderRadius:10,
                  border:`1px solid ${NOAH_C.border}`,overflow:'hidden'}}>
                  <button
                    onClick={()=>setSesionExpandida(abierta?null:keyExpand)}
                    style={{width:'100%',display:'flex',alignItems:'center',gap:10,
                      padding:'12px 16px',border:'none',cursor:'pointer',
                      background:`linear-gradient(90deg, ${NOAH_C.success}30, ${NOAH_C.success}1c)`,
                      color:NOAH_C.ink,textAlign:'left'}}>
                    <SportTag sport={act.sport||'running'}/>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13,fontWeight:700,color:NOAH_C.success,display:'flex',alignItems:'center',gap:6}}>
                        <CheckCircle2 size={13}/> {SPORT[act.sport]?.label||act.sport} · Realizada
                      </div>
                      <div style={{fontSize:11,color:NOAH_C.ink3}}>
                        
                      </div>
                    </div>
                    <span style={{fontSize:12,color:NOAH_C.ink3,transform:abierta?'rotate(180deg)':'none',transition:'transform 0.2s'}}>▾</span>
                  </button>
                  {abierta && (
                    <div style={{padding:'14px 16px',background:NOAH_C.cardBg2,borderTop:`1px solid ${NOAH_C.border}`}}>
                      <ActividadRealizada sesionPresc={{fecha:fk,sport:act.sport}} atletaId={atletaId}/>
                    </div>
                  )}
                </div>
                )
              })}
            </div>
          </div>
        )
      })}
      {presc.prescripcion && (
        <div style={{ background:`linear-gradient(135deg,${NOAH_C.headerBg},#1F2937)`, borderRadius:12, padding:'14px 20px', display:'flex', gap:12, alignItems:'center', flexWrap:'wrap', boxShadow:'0 4px 12px rgba(0,0,0,0.12)' }}>
          {[['TSS Semana',presc.prescripcion.tss_total,NOAH_C.run],['Fase',presc.prescripcion.fase,'#fff'],['Generado',presc.prescripcion.fecha_generada,'#6B7280']].map(([l,v,col]) => (
            <div key={l}><div style={{ fontSize:9, color:'#6B7280', fontWeight:600, textTransform:'uppercase', letterSpacing:1.5, marginBottom:4 }}>{l}</div><div style={{ fontSize:20, fontWeight:700, color:col }}>{v}</div></div>
          ))}
        </div>
      )}

      {/* Cerebro NOAH */}
      {presc.cerebro && presc.cerebro.sistemas && (
        <div style={{ background:'linear-gradient(135deg,#0F172A,#1E293B)', borderRadius:12, padding:'16px 20px', marginTop:12, boxShadow:'0 4px 12px rgba(0,0,0,0.12)' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:12 }}>
            <div style={{ fontSize:10, color:'#06B6D4', fontWeight:700, letterSpacing:1.5, textTransform:'uppercase' }}>🧠 Cerebro NOAH</div>
            {presc.cerebro.readiness && (
              <div style={{
                fontSize:10, fontWeight:700, padding:'3px 10px', borderRadius:20,
                background: presc.cerebro.readiness === 'alto' ? 'rgba(16,185,129,0.15)' : presc.cerebro.readiness === 'medio' ? 'rgba(245,158,11,0.15)' : 'rgba(239,68,68,0.15)',
                color: presc.cerebro.readiness === 'alto' ? '#10B981' : presc.cerebro.readiness === 'medio' ? '#F59E0B' : '#EF4444',
              }}>
                Readiness: {presc.cerebro.readiness}
              </div>
            )}
          </div>
          <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginBottom:12 }}>
            {Object.entries(presc.cerebro.sistemas).map(([sys, val]) => {
              const color = val >= 80 ? '#10B981' : val >= 60 ? '#F59E0B' : '#EF4444'
              return (
                <div key={sys} style={{ flex:'1 1 80px', textAlign:'center', padding:'8px 4px', borderRadius:8, background:'rgba(255,255,255,0.03)', border:'1px solid rgba(255,255,255,0.06)' }}>
                  <div style={{ fontSize:8, color:'rgba(255,255,255,0.4)', fontWeight:600, textTransform:'uppercase', marginBottom:4 }}>{sys}</div>
                  <div style={{ fontSize:18, fontWeight:800, color }}>{typeof val === 'number' ? val : '--'}</div>
                </div>
              )
            })}
          </div>
          {presc.cerebro.limitante && (
            <div style={{ fontSize:11, color:'rgba(255,255,255,0.6)', lineHeight:1.6 }}>
              <strong style={{ color:'#A78BFA' }}>Limitante:</strong> {presc.cerebro.limitante}
              {presc.cerebro.foco && <span> · <strong style={{ color:'#06B6D4' }}>Foco:</strong> {presc.cerebro.foco}</span>}
            </div>
          )}
          {presc.cerebro.explicacion && (
            <div style={{ fontSize:10, color:'rgba(255,255,255,0.4)', marginTop:6, lineHeight:1.5 }}>{presc.cerebro.explicacion}</div>
          )}
        </div>
      )}
    </div>
  )
}



// ── Esta Semana (v2) — sección autónoma marfil ──────────────────────────────
const SEM_SP = {
  running:  { c:'#E65B45', l:'rgba(230,91,69,0.12)',   Icon:IconRun,  short:'RUN',  label:'Running'  },
  cycling:  { c:'#78866B', l:'rgba(120,134,107,0.12)', Icon:IconBike, short:'BIKE', label:'Ciclismo' },
  swimming: { c:'#4F8CC9', l:'rgba(79,140,201,0.12)',  Icon:IconSwim, short:'SWIM', label:'Natación' },
}
const SEM_EST = {
  done:    { c:'#4E9E6B', l:'rgba(78,158,107,0.14)', label:'Completada',   icon:CheckCircle2 },
  miss:    { c:'#E65B45', l:'rgba(230,91,69,0.12)',  label:'No realizada', icon:XCircle },
  partial: { c:'#E0A43C', l:'rgba(224,164,60,0.14)', label:'Modificada',   icon:AlertTriangle },
  planned: { c:'rgba(41,45,41,0.45)', l:'rgba(41,45,41,0.06)', label:'Planificada', icon:Minus },
  rest:    { c:'rgba(41,45,41,0.4)',  l:'rgba(41,45,41,0.05)', label:'Descanso',    icon:Minus },
}
function SemSportPill({ sport }) {
  const s = SEM_SP[sport] || SEM_SP.running
  return (
    <span style={{ display:'inline-flex', alignItems:'center', gap:5, padding:'3px 9px', borderRadius:7,
      fontSize:11, fontWeight:800, color:s.c, background:s.l, border:`1px solid ${s.c}33`, whiteSpace:'nowrap' }}>
      <s.Icon size={13} color={s.c} />{s.short}
    </span>
  )
}
function SemEstadoPill({ estado }) {
  const e = SEM_EST[estado] || SEM_EST.planned
  return (
    <span style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'3px 9px', borderRadius:7,
      fontSize:10.5, fontWeight:700, color:e.c, background:e.l, border:`1px solid ${e.c}33` }}>
      <e.icon size={12} color={e.c} />{e.label}
    </span>
  )
}
function SemSesionCard({ sesion, expandida, onToggle, esHoy, atletaId, prescId }) {
  const estado = getEstado(sesion)
  const s = SEM_SP[sesion?.sport||'running'] || SEM_SP.running
  const accent = estado==='done'?SEM_EST.done.c : estado==='miss'?SEM_EST.miss.c : estado==='partial'?SEM_EST.partial.c : esHoy?s.c : 'rgba(41,45,41,0.12)'

  // ── Enviar a Garmin — sube esta sesión prescripta al reloj del atleta ──
  const [gEstado, setGEstado] = useState(null)   // null | 'load' | 'ok' | 'err'
  const [gMsg, setGMsg] = useState('')
  const puedeEnviarGarmin = prescId != null && sesion?.sesion_num != null && atletaId
  const enviarGarmin = async () => {
    if (gEstado === 'load') return
    setGEstado('load'); setGMsg('')
    try {
      const r = await authFetch(
        `${API}/atletas/${atletaId}/prescripcion/${prescId}/sesion/${sesion.sesion_num}/push_garmin`,
        { method: 'POST' }
      )
      const j = await r.json().catch(() => ({}))
      if (r.ok && j?.data?.workoutId) {
        setGEstado('ok'); setGMsg(j.data.agendado ? 'Enviado a Garmin y agendado ✓' : 'Enviado a Garmin ✓')
      } else { setGEstado('err'); setGMsg(j?.error || 'No se pudo enviar') }
    } catch (err) { setGEstado('err'); setGMsg(String(err?.message || err)) }
  }
  return (
    <div style={{ background:NOAH.surface, border:`1px solid ${NOAH.border}`, borderLeft:`3px solid ${accent}`,
      borderRadius:14, boxShadow:NOAH.shadow, overflow:'hidden' }}>
      <div onClick={onToggle} style={{ padding:'12px 14px', cursor:'pointer', display:'flex', alignItems:'center', gap:12 }}>
        <div style={{ width:44, height:44, borderRadius:10, flexShrink:0, background:s.l, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:2 }}>
          <s.Icon size={16} color={s.c} />
          <span style={{ fontSize:8, fontWeight:800, color:s.c, letterSpacing:0.8 }}>{s.short}</span>
        </div>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontSize:14, fontWeight:700, color:NOAH.ink, marginBottom:3, lineHeight:1.2 }}>{sesion.nombre}</div>
          <div style={{ fontSize:11, color:'rgba(41,45,41,0.55)', display:'flex', gap:10, flexWrap:'wrap' }}>
            {sesion.duracion && <span style={{display:'inline-flex',alignItems:'center',gap:3}}><Clock size={11} /> {Math.round(sesion.duracion)} min</span>}
            {sesion.tss && <span>TSS {sesion.tss}</span>}
            {sesion.sport==='cycling' && sesion.watts_min ? <span>{sesion.watts_min}–{sesion.watts_max}W</span>
              : sesion.sport==='swimming' && sesion.pace_ref ? <span>{fmtPace(sesion.pace_ref)}/100m</span>
              : sesion.pace_ref ? <span>{fmtPace(sesion.pace_ref)}/km</span> : null}
          </div>
        </div>
        <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:5, flexShrink:0 }}>
          <SemSportPill sport={sesion.sport||'running'} />
          <SemEstadoPill estado={estado} />
        </div>
        <span style={{ fontSize:12, color:'rgba(41,45,41,0.4)', transform:expandida?'rotate(180deg)':'none', transition:'transform 0.2s', marginLeft:2 }}>▾</span>
      </div>
      {expandida && (
        <div style={{ borderTop:'1px solid rgba(41,45,41,0.08)', padding:'14px', background:'rgba(243,240,232,0.5)' }}>
          {/* Enviar a Garmin — baja el entrenamiento al reloj del atleta */}
          {puedeEnviarGarmin && (
            <div style={{ marginBottom:14, display:'flex', alignItems:'center', gap:10, flexWrap:'wrap' }}>
              <button onClick={enviarGarmin} disabled={gEstado==='load'}
                style={{ display:'inline-flex', alignItems:'center', gap:7, padding:'8px 14px',
                  borderRadius:999, cursor:gEstado==='load'?'wait':'pointer',
                  border:`1px solid ${s.c}`, background:gEstado==='ok'?s.c:'transparent',
                  color:gEstado==='ok'?'#fff':s.c, fontSize:12, fontWeight:700, fontFamily:FONT.base,
                  opacity:gEstado==='load'?0.7:1 }}>
                <Send size={13}/>
                {gEstado==='load' ? 'Enviando…' : gEstado==='ok' ? 'Enviado' : 'Enviar a Garmin'}
              </button>
              {gMsg && <span style={{ fontSize:11.5, fontWeight:600, color:gEstado==='err'?'#C0392B':'#1F806D' }}>{gMsg}</span>}
            </div>
          )}
          <WorkoutChart sesion={sesion} atletaId={atletaId} mostrarGrafico={false} />
          {getDiaKey(sesion.fecha) <= hoyKey() && atletaId && (
            <div style={{marginTop:14}}>
              <div style={{height:1,background:'rgba(41,45,41,0.08)',marginBottom:14}}/>
              <div style={{fontSize:10,fontWeight:700,color:'rgba(41,45,41,0.45)',letterSpacing:1,textTransform:'uppercase',marginBottom:10}}>Lo que hiciste</div>
              <ActividadRealizada sesionPresc={sesion} atletaId={atletaId} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function SemanaSection({ atletaId }) {
  const id = atletaId || 1
  const [presc, setPresc] = useState(null)
  const [actsSemana, setActsSemana] = useState({})
  const [exp, setExp] = useState(null)

  const hoy = hoyKey()
  const hoyDate = new Date(hoy+'T12:00:00')
  const diaSemana = hoyDate.getDay() || 7
  const lunes = new Date(hoyDate); lunes.setDate(hoyDate.getDate()-diaSemana+1)
  const domingo = new Date(lunes); domingo.setDate(lunes.getDate()+6)
  const desdeStr = lunes.toISOString().slice(0,10)
  const hastaStr = domingo.toISOString().slice(0,10)

  useEffect(() => {
    if (!id) return
    axios.get(`${API}/atletas/${id}/prescripcion`).then(r=>setPresc(r.data.data)).catch(()=>{})
    authFetch(`${API}/atletas/${id}/actividades_rango?desde=${desdeStr}&hasta=${hastaStr}`)
      .then(r=>r.json()).then(r=>setActsSemana(r.data?.actividades||{})).catch(()=>{})
  }, [id, desdeStr])

  const sesiones = (presc?.prescripcion?.sesiones || []).filter(s => {
    const fk = getDiaKey(s.fecha); return fk && fk>=desdeStr && fk<=hastaStr
  })
  const porDia = {}
  sesiones.forEach(s => { const fk=getDiaKey(s.fecha)||'sin-fecha'; (porDia[fk]=porDia[fk]||[]).push(s) })
  Object.keys(actsSemana).forEach(f => { if(!porDia[f]) porDia[f]=[] })
  const dias = Object.keys(porDia).sort()

  if (presc && !dias.length) return (
    <div style={{ textAlign:'center', padding:48, color:'rgba(41,45,41,0.5)', fontSize:14, fontFamily:FONT.base }}>Sin planificación para esta semana</div>
  )

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16, fontFamily:FONT.base }}>
      {dias.map(fk => {
        const sesDia = porDia[fk]
        const esHoy = fk===hoy
        const esPasado = fk<hoy
        const sc0 = SEM_SP[sesDia[0]?.sport||'running'] || SEM_SP.running
        const fkDate = fk!=='sin-fecha' ? new Date(fk+'T12:00:00') : null
        const diaNombre = fkDate ? fkDate.toLocaleDateString('es-AR',{weekday:'long',day:'numeric',month:'short'}) : 'Sin fecha'
        return (
          <div key={fk}>
            <div style={{ padding:'4px 2px 8px', display:'flex', alignItems:'center', gap:10,
              borderBottom:`1px solid ${esHoy?sc0.c+'40':'rgba(41,45,41,0.08)'}` }}>
              <span style={{ fontSize:11, fontWeight:800, letterSpacing:0.8, textTransform:'uppercase',
                color:esHoy?sc0.c:esPasado?'rgba(41,45,41,0.4)':'rgba(41,45,41,0.6)' }}>{diaNombre}</span>
              {esHoy && <span style={{ fontSize:9, fontWeight:800, color:sc0.c, background:sc0.l, borderRadius:99, padding:'2px 8px', border:`1px solid ${sc0.c}33` }}>HOY</span>}
              <div style={{ flex:1 }} />
              <span style={{ fontSize:11, color:'rgba(41,45,41,0.4)', fontFamily:FONT.mono }}>TSS {sesDia.reduce((a,s)=>a+(s.tss||0),0)}</span>
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:10, marginTop:10 }}>
              {sesDia.map((s,i)=>(
                <SemSesionCard key={i} sesion={s} esHoy={esHoy} atletaId={id}
                  prescId={presc?.prescripcion?.id}
                  expandida={exp===`${fk}-${i}`} onToggle={()=>setExp(exp===`${fk}-${i}`?null:`${fk}-${i}`)} />
              ))}
              {sesDia.length===0 && (actsSemana[fk]||[]).map((act,i)=>{
                const k=`${fk}-real-${i}`; const ab=exp===k
                return (
                  <div key={i} style={{ background:NOAH.surface, border:`1px solid ${NOAH.border}`, borderLeft:`3px solid ${SEM_EST.done.c}`, borderRadius:14, boxShadow:NOAH.shadow, overflow:'hidden' }}>
                    <button onClick={()=>setExp(ab?null:k)} style={{ width:'100%', display:'flex', alignItems:'center', gap:10, padding:'12px 14px', border:'none', cursor:'pointer', background:'transparent', color:NOAH.ink, textAlign:'left', fontFamily:FONT.base }}>
                      <SemSportPill sport={act.sport||'running'} />
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:13, fontWeight:700, color:SEM_EST.done.c, display:'flex', alignItems:'center', gap:6 }}>
                          <CheckCircle2 size={13}/> {(SEM_SP[act.sport]?.label)||act.sport} · Realizada
                        </div>
                      </div>
                      <span style={{ fontSize:12, color:'rgba(41,45,41,0.4)', transform:ab?'rotate(180deg)':'none', transition:'transform 0.2s' }}>▾</span>
                    </button>
                    {ab && (
                      <div style={{ padding:'14px', background:'rgba(243,240,232,0.5)', borderTop:'1px solid rgba(41,45,41,0.08)' }}>
                        <ActividadRealizada sesionPresc={{fecha:fk,sport:act.sport}} atletaId={id}/>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}

      {presc?.prescripcion && (
        <div style={{ background:NOAH.surface, border:`1px solid ${NOAH.border}`, borderRadius:16, boxShadow:NOAH.shadow, padding:'14px 18px', display:'flex', gap:18, alignItems:'center', flexWrap:'wrap' }}>
          {[['TSS Semana',presc.prescripcion.tss_total,'#E65B45'],['Fase',presc.prescripcion.fase,NOAH.ink],['Generado',presc.prescripcion.fecha_generada,'rgba(41,45,41,0.4)']].map(([l,v,col])=>(
            <div key={l}>
              <div style={{ fontSize:9, color:'rgba(41,45,41,0.45)', fontWeight:700, textTransform:'uppercase', letterSpacing:1.2, marginBottom:4 }}>{l}</div>
              <div style={{ fontSize:20, fontWeight:800, color:col, fontFamily:FONT.mono }}>{v}</div>
            </div>
          ))}
        </div>
      )}

      {presc?.cerebro?.sistemas && (
        <div style={{ background:NOAH.surface, border:`1px solid ${NOAH.border}`, borderRadius:16, boxShadow:NOAH.shadow, padding:'16px 18px' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:14 }}>
            <div style={{ fontSize:10, color:'#4F8CC9', fontWeight:800, letterSpacing:1.4, textTransform:'uppercase', display:'flex', alignItems:'center', gap:6 }}><Brain size={13} color="#4F8CC9" /> Cerebro NOAH</div>
            {presc.cerebro.readiness && (() => {
              const rd = presc.cerebro.readiness
              const col = rd==='alto'?'#4E9E6B':rd==='medio'?'#E0A43C':'#E65B45'
              return <div style={{ fontSize:10, fontWeight:800, padding:'3px 10px', borderRadius:99, background:`${col}1f`, color:col, border:`1px solid ${col}3a` }}>Readiness: {rd}</div>
            })()}
          </div>
          <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginBottom:presc.cerebro.limitante?12:0 }}>
            {Object.entries(presc.cerebro.sistemas).map(([sys,val])=>{
              const col = val>=80?'#4E9E6B':val>=60?'#E0A43C':'#E65B45'
              return (
                <div key={sys} style={{ flex:'1 1 80px', textAlign:'center', padding:'9px 4px', borderRadius:12, background:'rgba(243,240,232,0.6)', border:'1px solid rgba(41,45,41,0.07)' }}>
                  <div style={{ fontSize:8, color:'rgba(41,45,41,0.45)', fontWeight:700, textTransform:'uppercase', marginBottom:4 }}>{sys}</div>
                  <div style={{ fontSize:18, fontWeight:800, color:col, fontFamily:FONT.mono }}>{typeof val==='number'?val:'--'}</div>
                </div>
              )
            })}
          </div>
          {presc.cerebro.limitante && (
            <div style={{ fontSize:11, color:'rgba(41,45,41,0.7)', lineHeight:1.6 }}>
              <strong style={{ color:'#E65B45' }}>Limitante:</strong> {presc.cerebro.limitante}
              {presc.cerebro.foco && <span> · <strong style={{ color:'#4F8CC9' }}>Foco:</strong> {presc.cerebro.foco}</span>}
            </div>
          )}
          {presc.cerebro.explicacion && (
            <div style={{ fontSize:10, color:'rgba(41,45,41,0.45)', marginTop:6, lineHeight:1.5 }}>{presc.cerebro.explicacion}</div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Curva de Periodización (vista atleta — simplificada) ──────────────────────
function CurvaPeriodizacionAtleta({ atletaId }) {
  const [data, setData] = useState(null)

  useEffect(() => {
    if (!atletaId) return
    authFetch(`${API}/atletas/${atletaId}/periodizacion`)
      .then(r => r.json())
      .then(r => setData(r.data))
      .catch(() => {})
  }, [atletaId])

  if (!data) return <div style={{ color:NOAH_C.ink3, fontSize:12 }}>Cargando...</div>

  const FASE_COLOR = { A:'#6366f1', T:'#f59e0b', R:'#ef4444', Taper:NOAH_C.success }
  const FASE_LABEL = { A:'Acumulación', T:'Transformación', R:'Realización', Taper:'Taper' }
  const FASE_DESC  = {
    A:     'Base aeróbica. Construís el motor.',
    T:     'Velocidad específica. El motor trabaja fuerte.',
    R:     'Pico de rendimiento. Llegás al máximo.',
    Taper: 'Descansás para llegar fresco a la carrera.',
  }

  const W=800, H=200, PL=40, PR=16, PT=16, PB=32
  const GW=W-PL-PR, GH=H-PT-PB
  const todos = [
    ...data.historico.map(p=>({...p,real:p.ctl,proy:null})),
    ...data.proyectado.map(p=>({...p,real:null,proy:p.ctl})),
  ]
  const max_ctl = Math.max(...todos.map(p=>p.real||p.proy||0), data.ctl_objetivo||80)*1.1
  const xScale = f => PL+((new Date(f)-new Date(data.historico[0].fecha))/(new Date(data.carrera.fecha)-new Date(data.historico[0].fecha)))*GW
  const yScale = c => PT+GH-((c)/(max_ctl))*GH
  const pathR = todos.filter(p=>p.real!==null).map((p,i)=>`${i===0?'M':'L'}${xScale(p.fecha)},${yScale(p.real)}`).join(' ')
  const pathP = todos.filter(p=>p.proy!==null).map((p,i)=>`${i===0?'M':'L'}${xScale(p.fecha)},${yScale(p.proy)}`).join(' ')

  return (
    <div>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ borderRadius:8 }}>
        {data.fases.map((f,i) => (
          <rect key={i} x={xScale(f.desde)} y={PT}
            width={Math.max(1,xScale(f.hasta)-xScale(f.desde))} height={GH}
            fill={FASE_COLOR[f.fase]} opacity={0.1} />
        ))}
        {data.fases.map((f,i) => (
          <text key={i} x={(xScale(f.desde)+xScale(f.hasta))/2} y={PT+14}
            textAnchor="middle"
            style={{ fontSize:11, fontWeight:'bold', fill:FASE_COLOR[f.fase] }}>
            {f.fase}
          </text>
        ))}
        {pathR&&<path d={pathR} fill="none" stroke="#94a3b8" strokeWidth={2}/>}
        {pathP&&<path d={pathP} fill="none" stroke={FASE_COLOR[data.fases[0]?.fase]||'#6366f1'}
          strokeWidth={2.5} strokeDasharray="6,3"/>}
        <line x1={xScale(new Date().toISOString().slice(0,10))}
          x2={xScale(new Date().toISOString().slice(0,10))}
          y1={PT} y2={PT+GH} stroke="#ffffff" strokeWidth={1} opacity={0.3}/>
        <line x1={xScale(data.carrera.fecha)} x2={xScale(data.carrera.fecha)}
          y1={PT} y2={PT+GH} stroke={NOAH_C.success} strokeWidth={2}/>
        <g transform={`translate(${xScale(data.carrera.fecha)-15}, ${PT-2})`}>
          <Flag size={12} color={NOAH_C.success} strokeWidth={2.2}/>
        </g>
      </svg>
      <div style={{ display:'flex', gap:8, marginTop:12, flexWrap:'wrap' }}>
        {data.fases.map((f,i) => (
          <div key={i} style={{ flex:1, minWidth:0, padding:'10px 12px',
            borderRadius:8, background:`${FASE_COLOR[f.fase]}11`,
            border:`1px solid ${FASE_COLOR[f.fase]}33` }}>
            <div style={{ fontSize:12, fontWeight:700, color:FASE_COLOR[f.fase] }}>
              {f.fase} — {FASE_LABEL[f.fase]}
            </div>
            <div style={{ fontSize:11, color:NOAH_C.ink3, marginTop:3 }}>{FASE_DESC[f.fase]}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Comparación prescripto vs realizado ──────────────────────────────────────
function ComparacionMetrica({ label, prescripto, realizado, unidad, invert=false }) {
  if (!prescripto || !realizado) return null
  const diff = realizado - prescripto
  const pct  = Math.round((diff / prescripto) * 100)
  const ok   = Math.abs(pct) <= 10  // dentro del 10% = cumplió
  const mas  = invert ? diff < 0 : diff > 0
  const color = ok ? NOAH_C.success : mas ? NOAH_C.warning : NOAH_C.danger
  const Icon  = ok ? Check : mas ? TrendingUp : TrendingDown

  return (
    <div style={{ flex:1, minWidth:80, background:NOAH_C.cardBg2, borderRadius:10,
      padding:'10px 12px', border:`1px solid ${ok?NOAH_C.success+'33':NOAH_C.border}`,
      borderTop:`3px solid ${color}` }}>
      <div style={{ fontSize:10, color:NOAH_C.ink4, fontWeight:600, textTransform:'uppercase',
        letterSpacing:0.8, marginBottom:6 }}>{label}</div>
      <div style={{ display:'flex', alignItems:'baseline', gap:6 }}>
        <span style={{ fontSize:22, fontWeight:800, color }}>{realizado?.toFixed?.(0)??realizado}</span>
        <span style={{ fontSize:11, color:NOAH_C.ink4 }}>{unidad}</span>
      </div>
      <div style={{ fontSize:11, color:NOAH_C.ink3, marginTop:4, display:'flex', gap:4, alignItems:'center' }}>
        <span>Prescripto: {prescripto?.toFixed?.(0)??prescripto} {unidad}</span>
        <span style={{ color, fontWeight:700, display:'flex', alignItems:'center', gap:2 }}><Icon size={12}/> {Math.abs(pct)}%</span>
      </div>
    </div>
  )
}

function SesionRealizada({ sesionReal, sesionPresc, sport }) {
  if (!sesionReal) return null
  const s = SPORT[sport||'running']

  const tssReal  = sesionReal.tss_total
  const tssPresc = sesionPresc?.tss
  const durReal  = sesionReal.duration_min
  const durPresc = sesionPresc?.duracion
  const hrReal   = sesionReal.hr_avg
  const hrPresc  = sesionPresc?.hr_max ? (sesionPresc.hr_min + sesionPresc.hr_max) / 2 : null

  // Evaluación global
  let eval_global, eval_color, eval_icon, eval_msg
  if (!tssReal) {
    eval_global = 'sin_datos'; eval_color = NOAH_C.ink4
    eval_icon = ClipboardList; eval_msg = 'Sin datos suficientes'
  } else if (!tssPresc) {
    eval_global = 'ok'; eval_color = NOAH_C.success
    eval_icon = Check; eval_msg = 'Sesión registrada'
  } else {
    const pct = (tssReal - tssPresc) / tssPresc * 100
    if (Math.abs(pct) <= 10) {
      eval_global = 'ok'; eval_color = NOAH_C.success
      eval_icon = Check; eval_msg = 'Cumpliste la prescripción'
    } else if (pct > 10) {
      eval_global = 'mas'; eval_color = NOAH_C.warning
      eval_icon = TrendingUp; eval_msg = `Hiciste ${Math.round(pct)}% más de lo prescripto`
    } else {
      eval_global = 'menos'; eval_color = NOAH_C.danger
      eval_icon = TrendingDown; eval_msg = `Hiciste ${Math.round(Math.abs(pct))}% menos de lo prescripto`
    }
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
      {/* Header resultado */}
      <div style={{ background:`linear-gradient(135deg, ${eval_color}18, ${eval_color}08)`,
        borderRadius:12, padding:'16px 20px',
        border:`1px solid ${eval_color}33`, borderLeft:`4px solid ${eval_color}`,
        display:'flex', alignItems:'center', gap:16 }}>
        <div style={{ width:52, height:52, borderRadius:'50%',
          background:eval_color, display:'flex', alignItems:'center',
          justifyContent:'center', color:'#fff',
          flexShrink:0 }}>
          <eval_icon size={24} strokeWidth={2.2}/>
        </div>
        <div>
          <div style={{ fontSize:16, fontWeight:700, color:NOAH_C.ink }}>{eval_msg}</div>
          <div style={{ fontSize:12, color:NOAH_C.ink3, marginTop:4 }}>
            {sesionReal.fecha} · {s.label}
          </div>
        </div>
      </div>

      {/* Métricas comparación */}
      <div style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
        <ComparacionMetrica label="TSS" prescripto={tssPresc} realizado={tssReal} unidad="" />
        <ComparacionMetrica label="Duración" prescripto={durPresc} realizado={durReal} unidad="min" />
        {hrReal && <ComparacionMetrica label="HR promedio" prescripto={hrPresc} realizado={hrReal} unidad="bpm" invert={true} />}
        {sesionReal.pace && sesionPresc?.bloques?.[1]?.pace_ref && (
          <ComparacionMetrica label="Pace" prescripto={sesionPresc.bloques[1].pace_ref * 60}
            realizado={sesionReal.pace * 60} unidad="min/km" invert={true} />
        )}
      </div>

      {/* Datos reales detallados */}
      <div style={{ background:NOAH_C.cardBg, borderRadius:12, padding:16,
        border:`1px solid ${NOAH_C.border}` }}>
        <div style={{ fontSize:10, fontWeight:600, color:NOAH_C.ink4, letterSpacing:1,
          textTransform:'uppercase', marginBottom:12 }}>Datos reales Garmin</div>
        <div style={{ display:'flex', gap:20, flexWrap:'wrap' }}>
          {[
            [Activity, 'Duración', durReal ? `${Math.round(durReal)} min` : '--'],
            [HeartPulse, 'HR prom', hrReal ? `${Math.round(hrReal)} bpm` : '--'],
            [Zap, 'TSS', tssReal ? tssReal.toFixed(1) : '--'],
            [Ruler, 'Distancia', sesionReal.distance_km ? `${sesionReal.distance_km.toFixed(1)} km` : '--'],
            [Footprints, 'Pace', sesionReal.pace ? `${Math.floor(sesionReal.pace)}:${String(Math.round((sesionReal.pace%1)*60)).padStart(2,'0')} /km` : '--'],
            [BikeIcon, 'NP', sesionReal.np_watts ? `${sesionReal.np_watts}W` : null],
          ].filter(([,,v]) => v).map(([Icon, label, val]) => (
            <div key={label}>
              <div style={{ fontSize:11, color:NOAH_C.ink4, display:'flex', alignItems:'center', gap:4 }}><Icon size={12}/> {label}</div>
              <div style={{ fontSize:16, fontWeight:700, color:NOAH_C.ink, marginTop:2 }}>{val}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}



// ── Vista de actividad realizada — estilo Garmin/TrainingPeaks ───────────────
function NutricionPost({ atletaId, fecha, proxima24h }) {
  const [nut, setNut] = useState(null)
  const [abierto, setAbierto] = useState(false)

  useEffect(() => {
    if (!atletaId || !fecha) return
    const q = proxima24h != null ? `&proxima_24h=${proxima24h}` : ''
    authFetch(`${API}/atletas/${atletaId}/nutricion_post?fecha=${fecha}${q}`)
      .then(r=>r.json())
      .then(r=>setNut(r.data))
      .catch(()=>setNut(null))
  }, [atletaId, fecha, proxima24h])

  if (!nut || nut.sin_actividad) return null

  if (nut.sin_datos_atleta) return (
    <div style={{ marginTop:12, padding:'10px 14px', background:NOAH_C.warningL,
      border:`1px solid ${NOAH_C.warning}40`, borderRadius:8, fontSize:12, color:NOAH_C.warning,
      display:'flex', alignItems:'flex-start', gap:6 }}>
      <AlertTriangle size={13} style={{flexShrink:0, marginTop:1}}/> {nut.mensaje}
    </div>
  )

  if (!nut.recuperacion) return null

  const r = nut.recuperacion
  // Color propio para esta card (no NOAH_C.success): ese verde se usa en
  // el resto de la app para "completado / buena señal" -- reutilizarlo acá
  // confundía nutrición con un estado de cumplimiento. Celeste, en línea
  // con el ícono de hidratación.
  const NUT_COLOR = '#38BDF8'
  // Recomendación de recuperación COMPLETA pero ORDENADA en secciones (según lo
  // que gastó la sesión): qué comer en la ventana, hidratación (agua+electrolitos),
  // fruta/snack y qué hacer durante la próxima según duración/intensidad. Todo con
  // datos reales del backend (nut.recuperacion / nut.reposicion / nut.durante).
  const rep   = nut.reposicion || {}
  const fcho  = (r.fuentes_cho || []).slice(0,3).join(' · ')
  const fprot = (r.fuentes_proteina || []).slice(0,3).join(' · ')
  const fele  = (rep.fuentes_electrolitos || []).slice(0,3).join(' · ')
  const ffru  = (rep.frutas || []).slice(0,3).join(' · ')

  const secs = []
  if (r.cho_recuperacion_g_total_4h || r.proteina_g_por_toma) secs.push({
    Ic: Flame, color:NOAH.salvia, label:'Comer en la ventana (0–2 h)',
    body: (<>
      {r.cho_recuperacion_g_total_4h ? <><b style={{color:'#292D29'}}>{r.cho_recuperacion_g_total_4h} g de hidratos</b> en las próximas 4 h</> : null}
      {(r.cho_recuperacion_g_total_4h && r.proteina_g_por_toma) ? ' + ' : null}
      {r.proteina_g_por_toma ? <><b style={{color:'#292D29'}}>{r.proteina_g_por_toma} g de proteína</b> por toma</> : null}.
      {(fcho || fprot) && <div style={{opacity:0.7, marginTop:2, fontSize:11}}>{[fcho, fprot].filter(Boolean).join('  ·  ')}</div>}
    </>)
  })
  if (rep.liquido_a_reponer_ml || rep.sodio_mg) secs.push({
    Ic: GlassWater, color:NOAH.azul, label:'Hidratación',
    body: (<>
      Reponé <b style={{color:'#292D29'}}>{rep.liquido_a_reponer_ml || '--'} ml</b>{rep.sodio_mg > 0 ? <> + <b style={{color:'#292D29'}}>{rep.sodio_mg} mg de sodio</b></> : null} en las próximas horas.
      {fele && <div style={{opacity:0.7, marginTop:2, fontSize:11}}>Electrolitos: {fele}</div>}
    </>)
  })
  if (ffru) secs.push({ Ic: Banana, color:NOAH.salvia, label:'Fruta / snack rápido', body: ffru })
  if (nut.durante?.texto_corto) secs.push({
    Ic: Zap, color:'#78866B', label:'Durante la próxima sesión de este tipo', body: nut.durante.texto_corto
  })

  return (
    <div style={{ marginTop:12, borderRadius:16, overflow:'hidden',
      background:NOAH.surface, border:`1px solid ${NOAH.border}`, boxShadow:NOAH.shadow }}>
      {/* Header — desplegable (colapsado por defecto) */}
      <button onClick={()=>setAbierto(o=>!o)} style={{
        display:'flex', alignItems:'center', gap:10, width:'100%',
        padding:'13px 15px', background:'transparent', border:'none',
        cursor:'pointer', textAlign:'left', fontFamily:FONT.base }}>
        <div style={{ width:30, height:30, borderRadius:9, flexShrink:0, display:'grid', placeItems:'center',
          background:`${NOAH.salvia}1A`, border:`1px solid ${NOAH.salvia}33` }}>
          <GlassWater size={16} color={NOAH.salvia}/>
        </div>
        <span style={{ fontWeight:800, fontSize:13.5, color:NOAH.ink }}>Recuperación post-entreno</span>
        <span style={{ marginLeft:'auto', fontSize:9, fontWeight:700, color:NOAH.ink45, textTransform:'uppercase', letterSpacing:'0.5px' }}>según lo gastado</span>
        <ChevronRight size={16} color={NOAH.ink45}
          style={{ transform: abierto ? 'rotate(90deg)' : 'none', transition:'transform 0.2s', flexShrink:0 }}/>
      </button>

      {abierto && (
        <div style={{ padding:'0 15px 12px' }}>
          {secs.map((s,i)=>(
            <div key={i} style={{ display:'flex', gap:10, padding:'10px 0', borderTop:`1px solid ${NOAH.borderSoft}` }}>
              <div style={{ width:26, height:26, borderRadius:8, flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', background:`${s.color}1f`, border:`1px solid ${s.color}3a` }}>
                <s.Ic size={14} color={s.color}/>
              </div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontSize:9.5, fontWeight:800, color:s.color, textTransform:'uppercase', letterSpacing:'0.5px', marginBottom:3 }}>{s.label}</div>
                <div style={{ fontSize:12, color:NOAH.ink70, lineHeight:1.5 }}>{s.body}</div>
              </div>
            </div>
          ))}
          {r.cho_mensaje && (
            <div style={{ marginTop:9, paddingTop:9, borderTop:`1px solid ${NOAH.borderSoft}`, fontSize:10.5, color:NOAH.ink45, fontStyle:'italic' }}>{r.cho_mensaje}</div>
          )}
        </div>
      )}
    </div>
  )
}


function ActividadRealizada({ sesionPresc, atletaId }) {
  const [actividades, setActividades] = useState([])
  const [cargando, setCargando]       = useState(false)

  const fecha = sesionPresc?.fecha?.slice(0,10)

  useEffect(() => {
    if (!atletaId || !fecha) return
    setCargando(true)
    authFetch(`${API}/atletas/${atletaId}/actividades_dia?fecha=${fecha}&exacto=true`)
      .then(r=>r.json())
      .then(r=>{ setActividades(r.data?.actividades||[]); setCargando(false) })
      .catch(()=>setCargando(false))
  }, [atletaId, fecha])

  // Filtrar por deporte de la sesión prescripta — si el día tiene varias
  // actividades (ej: nadó Y corrió el mismo día), cada SesionCard debe
  // mostrar SOLO la actividad real de SU propio deporte, no todas las del
  // día. Antes esto mezclaba: la tarjeta de Swim podía mostrar el gráfico
  // de Running si ambas ocurrieron el mismo día.
  const sportPresc = sesionPresc?.sport
  const actividadesFiltradas = sportPresc
    ? actividades.filter(a => a.sport === sportPresc)
    : actividades

  if (cargando) return (
    <div style={{padding:'16px 0',color:NOAH_C.ink3,fontSize:12,display:'flex',alignItems:'center',gap:6}}>
      <RotateCw size={13} className="noah-spin"/> Cargando actividades...
    </div>
  )
  if (!actividadesFiltradas.length) return (
    <div style={{padding:'16px 0',color:NOAH_C.ink3,fontSize:12,display:'flex',alignItems:'center',gap:8}}>
      <Satellite size={16}/>
      <span>Sin actividad Garmin para este día. Sincronizá para ver los datos.</span>
    </div>
  )

  return (
    <div style={{display:'flex',flexDirection:'column',gap:16}}>
      {actividadesFiltradas.map((act, idx) => (
        <ActividadCard key={act.sesion_id || act.id || `${fecha}-${idx}`} act={act} sesionPresc={sesionPresc} atletaId={atletaId}/>
      ))}
    </div>
  )
}





// ── Gráfico de actividad con curvas reales ───────────────────────────────────
// ── Gráfico de actividad con curvas reales — PREMIUM ESMERILADO ──────────────
// Eje Y izq: FC (bpm) — curva violeta bezier, Eje Y der: pace/watts/swolf
// Columnas de fondo coloreadas por zona, línea LTHR amber, hover tooltip
// ── GraficoActividad → GraficoActividadStreams ────────────────────────────────
const GraficoActividad = memo(function GraficoActividad({ act, laps, sport, lthr = 162, sesionId, atletaId, css, paceUmbral }) {
  return (
    <GraficoActividadStreams
      act={act}
      laps={laps || []}
      sport={sport}
      lthr={lthr}
      sesionId={sesionId || act?.sesion_id}
      atletaId={atletaId}
      height={210}
      css={css}
      paceUmbral={paceUmbral}
    />
  )
}, (prev, next) => (
  prev.sesionId === next.sesionId &&
  prev.atletaId === next.atletaId &&
  prev.lthr     === next.lthr     &&
  prev.sport    === next.sport
))


const ActividadCard = memo(function ActividadCard({ act, sesionPresc, atletaId }) {
  // memo con comparador: solo re-renderiza si cambia la actividad concreta
  // sesionPresc se recrea en cada render del padre — no debe causar remount
  const [expandido, setExpandido] = useState(false)
  const laps  = act.laps || []
  const sport = (act.sport || 'running').toLowerCase()
  const s     = SPORT[sport] || SPORT.running
  const LTHR  = sesionPresc?.lthr || (sport==='cycling' ? 155 : 162)
  const zonas = useZonasAtletaDash(atletaId, sport)
  const cssVal = sport === 'swimming' ? zonas?.css : null
  const paceUmbralVal = sport === 'running' ? zonas?.pace_umbral : null

  const distKm = act.distance_km > 500 ? act.distance_km/1000 : act.distance_km

  const tssR = act.tss_total
  const tssP = sesionPresc?.tss
  const pct  = tssP && tssR ? Math.round((tssR-tssP)/tssP*100) : null
  const cumplColor = !sesionPresc ? NOAH_C.danger
    : pct===null ? NOAH_C.ink3
    : Math.abs(pct)<=15 ? NOAH_C.success
    : Math.abs(pct)<=40 ? NOAH_C.warning
    : NOAH_C.danger
  const cumplLabel = !sesionPresc ? 'Sin prescripción'
    : pct===null ? 'Sin TSS'
    : Math.abs(pct)<=15 ? 'Cumplida'
    : pct>15 ? `+${pct}% sobre`
    : `${Math.abs(pct)}% bajo`

  return (
    <div style={{ paddingTop:10 }}>

      {/* Header -- icono del deporte + cumplimiento */}
      <div style={{padding:'0 2px 12px',display:'flex',alignItems:'center',gap:12}}>
        <div style={{width:40,height:40,borderRadius:10,background:s.light,
          display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:1,flexShrink:0}}>
          <s.Icon size={17} color={s.color}/>
          <span style={{fontSize:7.5,fontWeight:800,color:s.color}}>{s.short}</span>
        </div>
        <div style={{flex:1}}>
          <div style={{fontSize:13,fontWeight:700,color:s.color}}>
            {s.label}
          </div>
        </div>
      </div>

      {/* Métricas se muestran en GraficoActividadStreams — sin duplicar */}

      {/* Gráfico premium */}
      <div style={{padding:'12px 4px',borderBottom:`1px solid ${NOAH_C.border}`}}>
        <GraficoActividad act={act} laps={laps} sport={sport} lthr={LTHR}
          sesionId={act.sesion_id || act.id} atletaId={atletaId}
          css={cssVal} paceUmbral={paceUmbralVal}/>
      </div>

      {/* NOAH ROUTE — mapa GPS de la actividad */}
      <div style={{padding:'12px 4px',borderBottom:`1px solid ${NOAH_C.border}`}}>
        <SeccionRoute sesionId={act.sesion_id || act.id} atletaId={atletaId} sport={sport} />
      </div>

      {/* Reserva energética — MISMO panel para los 3 deportes.
          run/swim -> glucógeno+D-bal+energía ; bike -> W'bal (su motor). */}
      <EnergyReserveTimeline atletaId={atletaId} sesionId={act.sesion_id || act.id} act={act} sport={sport} />

      {/* Torque, cuadrantes y curva de potencia — análisis extra de ciclismo
          (el W'bal ya vive arriba, en el panel unificado). */}
      {sport === 'cycling' && (
        <TorqueWbalBotones
          atletaId={atletaId}
          sesionId={act.sesion_id || act.id}
          ftp={act.ftp || 200}
          cadenciaOptima={85}
        />
      )}


    </div>
  )
}, (prev, next) =>
  // Solo re-renderiza si cambia la actividad real — no por sesionPresc recreado
  (prev.act?.sesion_id || prev.act?.id) === (next.act?.sesion_id || next.act?.id) &&
  prev.atletaId === next.atletaId
)

// ── MiniCalendarioAtleta — versión para el dashboard del atleta (fondo claro) ─
function MiniCalendarioAtleta({ fechaSeleccionada, onSelect, actividades7dias }) {
  const hoy  = hoyKey()
  const dias = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000)
    dias.push(d.toISOString().slice(0, 10))
  }
  const DIAS_CORTO = ['D','L','M','M','J','V','S']
  const sportColors = { running: NOAH_C.run, cycling: NOAH_C.bike, swimming: NOAH_C.swim }

  return (
    <div style={{ display:'flex', gap:5, alignItems:'center' }}>
      {dias.map(dia => {
        const actsDia = (actividades7dias || {})[dia] || []
        const esHoy   = dia === hoy
        const esSel   = dia === fechaSeleccionada
        const dObj    = new Date(dia + 'T12:00:00')

        return (
          <div key={dia} onClick={() => onSelect && onSelect(dia)} style={{
            flex:1, borderRadius:10, cursor: onSelect ? 'pointer' : 'default',
            padding:'7px 4px', textAlign:'center',
            background: esSel
              ? `linear-gradient(135deg, ${NOAH_C.accent}22, ${NOAH_C.accent}0D)`
              : NOAH_C.cardBg2,
            border: esSel ? `1px solid ${NOAH_C.accent}55` : `1px solid ${NOAH_C.border}`,
            boxShadow: esSel ? `0 2px 8px ${NOAH_C.accent}30` : 'none',
            transition: 'all 0.15s',
          }}>
            <div style={{ fontSize:9, color: esSel ? NOAH_C.run : NOAH_C.ink4,
              fontWeight:700, textTransform:'uppercase', letterSpacing:0.5, marginBottom:2 }}>
              {DIAS_CORTO[dObj.getDay()]}
            </div>
            <div style={{ fontSize:15, fontWeight:700,
              color: esSel ? '#fff' : NOAH_C.ink3 }}>
              {dObj.getDate()}
            </div>
            {esHoy && !esSel && (
              <div style={{width:4,height:4,borderRadius:'50%',background:NOAH_C.accent,margin:'2px auto 0'}}/>
            )}
            <div style={{ display:'flex', justifyContent:'center', gap:2, marginTop:4, minHeight:6 }}>
              {actsDia.map((a, i) => (
                <div key={i} style={{
                  width:5, height:5, borderRadius:'50%',
                  background: sportColors[a.sport] || NOAH_C.ink4,
                }}/>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}


function SesionDelDia({ atletaId, presc }) {
  const hoy = hoyKey()
  const [acts, setActs]   = useState(null)
  const [acts7, setActs7] = useState({})
  // "Mi Sesión" arranca mostrando HOY, pero el atleta puede tocar otro día
  // del mini-calendario de 7 días para ver ese día en particular — a
  // diferencia del bug viejo, esto nunca pasa "solo" (sin que el usuario
  // lo toque) y siempre muestra el detalle del día exacto que se pidió,
  // sin mezclar actividades de otro día.
  const [fechaSel, setFechaSel] = useState(hoy)

  useEffect(() => {
    if (!atletaId) return
    setActs(null)
    setActs7({})
    const desde = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10)
    const hasta  = new Date().toISOString().slice(0, 10)
    authFetch(`${API}/atletas/${atletaId}/actividades_rango?desde=${desde}&hasta=${hasta}`)
      .then(r => r.json())
      .then(r => {
        const map = r.data?.actividades || {}
        setActs7(map)
        setActs(map[fechaSel] ?? map[hoy] ?? [])
      })
      .catch(() => { setActs7({}); setActs([]) })
  }, [atletaId])

  // Cuando el atleta toca otro día del mini-calendario, usar lo que ya
  // está en caché (acts7) — no hace falta otro fetch, ya lo trajimos arriba.
  useEffect(() => {
    if (acts7[fechaSel] !== undefined) setActs(acts7[fechaSel])
  }, [fechaSel, acts7])

  const sesiones = presc?.prescripcion?.sesiones || []
  const sesDelDia = sesiones.filter(s => getDiaKey(s.fecha) === fechaSel)

  const esHoySel = fechaSel === hoy
  const diasAtras = Math.round((new Date(hoy) - new Date(fechaSel)) / 86400000)
  const labelActividad = esHoySel ? 'Lo que hiciste hoy'
    : diasAtras === 1 ? 'Lo que hiciste ayer'
    : `Lo que hiciste el ${new Date(fechaSel+'T12:00:00').toLocaleDateString('es-AR',{day:'numeric',month:'short'})}`
  const labelPrescripcion = esHoySel ? 'Prescripción de hoy' : 'Prescripción de ese día'

  return (
    <div style={{display:'flex',flexDirection:'column',gap:20}}>

      {/* Mini calendario 7 días — ahora navegable: tocar otro día muestra SU detalle */}
      <MiniCalendarioAtleta
        fechaSeleccionada={fechaSel}
        onSelect={setFechaSel}
        actividades7dias={acts7}
      />

      {acts === null && (
        <div style={{padding:24,textAlign:'center',color:NOAH_C.ink3}}>Cargando...</div>
      )}

      {/* Actividades del día seleccionado */}
      {acts !== null && acts.length > 0 && (
        <div>
          {acts.map((act,i) => (
            <div key={act.sesion_id || act.id || `act-${act.fecha}-${act.sport}`} style={{marginBottom:i<acts.length-1?16:0}}>
              <ActividadCard
                act={act}
                sesionPresc={sesDelDia.find(s=>s.sport===act.sport)||null}
                atletaId={atletaId}
              />
            </div>
          ))}
        </div>
      )}

      {/* Nutricion post-entreno -- solo tiene sentido si hubo actividad ese día.
          Le pasamos si hay una sesión exigente al día siguiente (ya la
          tenemos en `sesiones`, la prescripción de la semana) para que el
          backend pueda dar una recomendación de CHO concreta en vez del
          mensaje genérico "depende" que daba antes (nunca se le mandaba
          este dato). */}
      {acts !== null && acts.length > 0 && (
        <NutricionPost atletaId={atletaId} fecha={fechaSel} proxima24h={hayExigenteManana(sesiones, fechaSel)} />
      )}

      {/* Sin actividad ese día */}
      {acts !== null && acts.length === 0 && (
        <div style={{padding:'24px 20px',background:NOAH_C.cardBg2,borderRadius:12,
          border:`1px solid ${NOAH_C.border}`,textAlign:'center'}}>
          <Satellite size={28} color={NOAH_C.ink4} style={{marginBottom:8}}/>
          <div style={{fontSize:14,fontWeight:600,color:NOAH_C.ink,marginBottom:4}}>
            {esHoySel ? 'Sin actividad registrada hoy' : 'Sin actividad registrada ese día'}
          </div>
          <div style={{fontSize:12,color:NOAH_C.ink3}}>
            Sincronizá Garmin para ver el entrenamiento.
          </div>
        </div>
      )}

      {/* Prescripción del día seleccionado */}
      {sesDelDia.length > 0 && (
        <div>
          <div style={{fontSize:11,fontWeight:700,color:NOAH_C.ink4,textTransform:'uppercase',
            letterSpacing:1,marginBottom:12,display:'flex',alignItems:'center',gap:5}}>
            <ClipboardList size={12}/> {labelPrescripcion}
          </div>
          {sesDelDia.map((ses,i) => (
            <div key={i} style={{
              borderTop:`2px solid ${SPORT[ses.sport]?.color||NOAH_C.run}`,paddingTop:14,
              marginBottom:i<sesDelDia.length-1?20:0}}>
              <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:12}}>
                <SportTag sport={ses.sport}/>
                <div>
                  <div style={{fontSize:16,fontWeight:700,color:NOAH_C.ink}}>{ses.nombre}</div>
                  <div style={{fontSize:12,color:NOAH_C.ink3}}>
                    {new Date(ses.fecha+'T12:00:00').toLocaleDateString('es-AR',
                      {weekday:'long',day:'numeric',month:'long'})}
                    {' · '}{Math.round(ses.duracion)}min · TSS {ses.tss}
                  </div>
                </div>
              </div>
              <WorkoutChart sesion={ses} atletaId={atletaId} />
            </div>
          ))}
        </div>
      )}

      {/* Sin nada ese día */}
      {acts !== null && acts.length === 0 && sesDelDia.length === 0 && (
        <div style={{padding:40,textAlign:'center',color:NOAH_C.ink3,fontSize:14}}>
          Sin actividad ni sesión planificada {esHoySel ? 'para hoy' : 'para ese día'}.<br/>
          <span style={{fontSize:12,opacity:0.7}}>Sincronizá Garmin o generá un ciclo nuevo.</span>
        </div>
      )}
    </div>
  )
}


function MiSesion({ presc, atletaId }) {
  const [actHoy, setActHoy] = useState(null)
  const sesiones = presc?.prescripcion?.sesiones || []
  const hoy = hoyKey()
  const ayer = new Date(Date.now()-86400000).toISOString().slice(0,10)

  // Buscar actividad real de hoy o ayer (independiente de prescripción)
  useEffect(() => {
    if (!atletaId) return
    // Buscar actividad real de hoy
    authFetch(`${API}/atletas/${atletaId}/actividad_detalle?fecha=${hoy}&sport=running`)
      .then(r=>r.json()).then(r=>{
        if (r.data?.actividad) { setActHoy({fecha:hoy, ...r.data}) }
        else {
          // Si no hay hoy, buscar ayer
          authFetch(`${API}/atletas/${atletaId}/ultima_actividad`)
            .then(r2=>r2.json()).then(r2=>{
              if (r2.data?.actividad) setActHoy({fecha:r2.data.actividad.fecha, esUltima:true, actividad:r2.data.actividad})
            }).catch(()=>{})
        }
      }).catch(()=>{})
  }, [atletaId, hoy])

  // Sesiones de hoy o la más próxima
  const sesHoy = sesiones.filter(s => getDiaKey(s.fecha) === hoy)
  const sesFuturas = sesiones.filter(s => getDiaKey(s.fecha) > hoy)
  const sesMostrar = sesHoy.length > 0 ? sesHoy : sesFuturas.slice(0,1)

  // Si no hay sesión prescripta hoy pero hay actividad real → mostrarla
  if (!sesMostrar.length) return (
    <div style={{display:'flex',flexDirection:'column',gap:16}}>
      {actHoy ? (
        <div style={{background:NOAH_C.cardBg,borderRadius:12,padding:20,border:`1px solid ${NOAH_C.border}`}}>
          <div style={{fontSize:10,fontWeight:600,color:NOAH_C.ink4,letterSpacing:1,
            textTransform:'uppercase',marginBottom:12}}>
            {actHoy.esAyer ? 'Última actividad — ayer' : 'Actividad de hoy'}
          </div>
          {(actHoy.actividades||[]).map((act,i)=>(
            <div key={i} style={{marginBottom:i<actHoy.actividades.length-1?16:0}}>
              <ActividadCard key={act.sesion_id || act.id} act={act} sesionPresc={null} atletaId={atletaId}/>
            </div>
          ))}
        </div>
      ) : (
        <div style={{padding:32,textAlign:'center',color:NOAH_C.ink3,fontSize:13}}>
          Sin sesiones planificadas para hoy. Generá un ciclo nuevo.
        </div>
      )}
    </div>
  )

  return (
    <div style={{display:'flex',flexDirection:'column',gap:16}}>
      {sesMostrar.map((ses,i) => (
        <div key={i} style={{background:NOAH_C.cardBg,borderRadius:12,padding:20,
          border:`1px solid ${NOAH_C.border}`}}>
          <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:14}}>
            <SportTag sport={ses.sport}/>
            <div>
              <div style={{fontSize:17,fontWeight:700,color:NOAH_C.ink}}>{ses.nombre}</div>
              <div style={{fontSize:12,color:NOAH_C.ink3}}>
                {new Date(ses.fecha+'T12:00:00').toLocaleDateString('es-AR',{weekday:'long',day:'numeric',month:'long'})}
                {' · '}{Math.round(ses.duracion)}min · TSS {ses.tss}
              </div>
            </div>
          </div>

          {/* Plan de la sesión */}
          <WorkoutChart sesion={ses} atletaId={atletaId} />

          {/* Actividad real si la fecha ya pasó */}
          {getDiaKey(ses.fecha) <= hoy && (
            <div>
              <div style={{height:1,background:NOAH_C.border,margin:'16px 0'}}/>
              <div style={{fontSize:10,fontWeight:600,color:NOAH_C.ink4,letterSpacing:1,
                textTransform:'uppercase',marginBottom:12}}>Lo que hiciste</div>
              <ActividadRealizada sesionPresc={ses} atletaId={atletaId} />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// ── Zonas tables ──────────────────────────────────────────────────────────────
// Colores de zona estándar (fisiológicos) — se mantienen; solo el texto pasa a grafito.
const ZONA_COLS = ['#6366F1','#3B82F6','#22C55E','#EAB308','#F97316','#EF4444']
const Z_INK = '#292D29', Z_INK2 = 'rgba(41,45,41,0.58)', Z_INK3 = 'rgba(41,45,41,0.5)', Z_BORDER = 'rgba(41,45,41,0.08)'

function ZonaRow({ z, zColor, sub, right, rightSub }) {
  return (
    <div style={{
      padding:'13px 16px', borderBottom:`1px solid ${Z_BORDER}`,
      display:'flex', justifyContent:'space-between', alignItems:'center',
      borderLeft:`4px solid ${zColor}`, background:`${zColor}12`,
    }}>
      <div>
        <span style={{fontWeight:800, color:zColor, marginRight:8, fontSize:14}}>{z.zona}</span>
        <span style={{fontWeight:600, color:Z_INK}}>{z.nombre}</span>
        {sub != null && <div style={{fontSize:11, color:Z_INK2, marginTop:3}}>{sub}</div>}
      </div>
      <div style={{textAlign:'right'}}>
        <div style={{fontSize:14, fontWeight:700, color:zColor}}>{right || '--'}</div>
        {rightSub != null && <div style={{fontSize:11, color:Z_INK3}}>{rightSub}</div>}
      </div>
    </div>
  )
}

function ZonaRec({ rec }) {
  if (!rec) return null
  return (
    <div style={{
      padding:'10px 14px', borderRadius:10, marginBottom:12,
      background:`${rec.color}12`, border:`1px solid ${rec.color}30`,
      display:'flex', alignItems:'center', gap:8,
    }}>
      <div style={{width:8,height:8,borderRadius:'50%',background:rec.color,flexShrink:0}}/>
      <span style={{fontSize:12,color:Z_INK2}}>{rec.msg}</span>
    </div>
  )
}

function ZonasRunningTable({ zonas, lthr }) {
  const _raw = zonas?.zonas || zonas?.data?.zonas || zonas
  const lista = Array.isArray(_raw)
    ? _raw
    : (_raw && typeof _raw === 'object')
      ? Object.entries(_raw).map(([zona, d]) => ({zona, ...d}))
      : null
  const rec = zonas?.recomendacion || zonas?.data?.recomendacion

  if (!lista?.length) return (
    <div style={{color:Z_INK3,fontSize:12,padding:'12px 0'}}>
      Sin datos de zonas running
      {!lthr && <div style={{fontSize:11,color:'rgba(41,45,41,0.4)',marginTop:4}}>Configurá el LTHR en el perfil del atleta</div>}
    </div>
  )

  return (
    <div style={{display:'flex',flexDirection:'column',gap:0}}>
      <ZonaRec rec={rec} />
      {lista.map((z, i) => {
        const zColor = z.color || ZONA_COLS[i] || '#E65B45'
        const pace_rango = z.pace_rango || (z.pace_min && z.pace_max ? `${z.pace_min} – ${z.pace_max} /km` : null)
        return (
          <ZonaRow key={i} z={{...z, zona: z.zona || `Z${i+1}`}} zColor={zColor}
            sub={`VO2: ${z.vo2_pct} · Lactato: ${z.lactato}`}
            right={pace_rango} rightSub={`HR ${z.hr_min||'--'}–${z.hr_max||'--'} bpm`} />
        )
      })}
    </div>
  )
}

function ZonasCyclingTable({ zonas }) {
  const _raw = zonas?.zonas || zonas?.data?.zonas || zonas
  const lista = Array.isArray(_raw)
    ? _raw
    : (_raw && typeof _raw === 'object')
      ? Object.entries(_raw).map(([zona, d]) => ({zona, ...d}))
      : null
  const rec = zonas?.recomendacion || zonas?.data?.recomendacion

  if (!lista?.length) return (
    <div style={{color:Z_INK3,fontSize:12,padding:'12px 0'}}>Sin datos de zonas ciclismo</div>
  )

  return (
    <div style={{display:'flex',flexDirection:'column',gap:0}}>
      <ZonaRec rec={rec} />
      {lista.map((z, i) => {
        const zColor = z.color || ZONA_COLS[i] || '#78866B'
        return (
          <ZonaRow key={i} z={{...z, zona: z.zona || `Z${i+1}`}} zColor={zColor}
            sub={z.pct_ftp}
            right={z.w_rango} rightSub={`HR ${z.hr_min||'--'}–${z.hr_max||'--'} · ${z.wkg_min||'--'} W/kg`} />
        )
      })}
    </div>
  )
}

function ZonasSwimTable({ zonas }) {
  const _raw = zonas?.zonas || zonas?.data?.zonas || zonas
  const lista = Array.isArray(_raw) ? _raw : (_raw && typeof _raw === "object") ? Object.entries(_raw).map(([zona,d])=>({zona,...d})) : null
  if (!lista?.length) return <div style={{color:Z_INK3,fontSize:12,padding:'12px 0'}}>Sin datos de zonas natación</div>

  return (
    <div style={{display:'flex',flexDirection:'column',gap:0}}>
      {lista.map((z,i)=>{
        const zColor = z.color || ZONA_COLS[i] || '#4F8CC9'
        const right = z.pace_rango || ((z.pace_100m_min||z.pace_min) ? `${z.pace_100m_min||z.pace_min} – ${z.pace_100m_max||z.pace_max}` : null)
        return (
          <ZonaRow key={i} z={z} zColor={zColor}
            sub={z.descripcion}
            right={right} rightSub={`HR ${z.hr_min||'--'}–${z.hr_max||'--'} bpm`} />
        )
      })}
    </div>
  )
}




// ── Mis Zonas (v2) — sección autónoma, trae sus propios datos ───────────────
function SeccionZonas({ atletaId }) {
  const id = atletaId || 1
  const [atleta, setAtleta]   = useState(null)
  const [zRun, setZRun]       = useState(null)
  const [zBike, setZBike]     = useState(null)
  const [zSwim, setZSwim]     = useState(null)
  const [estado, setEstado]   = useState(null)
  const [sub, setSub]         = useState('running')

  useEffect(() => {
    if (!id) return
    axios.get(`${API}/atletas/${id}`).then(r => setAtleta(r.data.data)).catch(()=>{})
    axios.get(`${API}/atletas/${id}/zonas/running`).then(r=>setZRun(r.data.data)).catch(()=>{})
    axios.get(`${API}/atletas/${id}/zonas/cycling`).then(r=>setZBike(r.data.data)).catch(()=>{})
    axios.get(`${API}/atletas/${id}/zonas/swimming`).then(r=>setZSwim(r.data.data)).catch(()=>{})
    axios.get(`${API}/atletas/${id}/estado`).then(r=>setEstado(r.data.data)).catch(()=>{})
  }, [id])

  const SP = {
    running:  { label:'Running',  color:'#E65B45', light:'rgba(230,91,69,0.12)',   Icon:IconRun },
    cycling:  { label:'Ciclismo', color:'#78866B', light:'rgba(120,134,107,0.12)', Icon:IconBike },
    swimming: { label:'Natación', color:'#4F8CC9', light:'rgba(79,140,201,0.12)',  Icon:IconSwim },
  }
  const sp = SP[sub]
  const css = zSwim?.css
  const umbral = {
    running:  atleta?.lthr_run != null ? <>LTHR <b style={{color:SP.running.color}}>{atleta.lthr_run}</b> bpm</> : null,
    cycling:  zBike?.ftp != null ? <>FTP <b style={{color:SP.cycling.color}}>{zBike.ftp}</b> W</> : null,
    swimming: css ? <>CSS <b style={{color:SP.swimming.color}}>{`${Math.floor(css)}:${String(Math.round((css%1)*60)).padStart(2,'0')}`}</b> /100m</> : null,
  }[sub]

  // Banner adaptativo según TSB (misma lógica), colores v2
  const tsb = estado?.estado?.tsb
  let banner = null
  if (tsb != null) {
    if (tsb > 10) banner = { color:'#78866B', icon:CheckCircle2, msg:`Forma óptima (TSB ${tsb?.toFixed(1)}) — Podés entrenar en zonas altas con seguridad.` }
    else if (tsb < -20) banner = { color:'#E65B45', icon:AlertTriangle, msg:`Alta fatiga acumulada (TSB ${tsb?.toFixed(1)}) — Priorizá Z1-Z2. Evitá umbrales y VO2max.` }
    else if (tsb < -10) banner = { color:'#E0A43C', icon:Zap, msg:`En carga (TSB ${tsb?.toFixed(1)}) — Tolerás Z3-Z4 pero moderá el volumen en Z5-Z6.` }
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:14, fontFamily:FONT.base }}>
      {banner && (
        <div style={{ padding:'11px 15px', borderRadius:14, background:`${banner.color}16`,
          border:`1px solid ${banner.color}3a`, display:'flex', alignItems:'center', gap:10 }}>
          <banner.icon size={20} color={banner.color} style={{flexShrink:0}}/>
          <div>
            <div style={{fontSize:12,fontWeight:800,color:banner.color,marginBottom:2}}>Recomendación según tu estado</div>
            <div style={{fontSize:12,color:'rgba(41,45,41,0.7)'}}>{banner.msg}</div>
          </div>
        </div>
      )}

      {/* Selector de deporte — chips flotando */}
      <div style={{ display:'flex', gap:8 }}>
        {Object.entries(SP).map(([id2, s]) => {
          const sel = sub===id2
          return (
            <button key={id2} onClick={()=>setSub(id2)} style={{
              padding:'8px 16px', fontSize:12, fontWeight:sel?800:600, fontFamily:FONT.base,
              color:sel?s.color:'rgba(41,45,41,0.5)', background:sel?s.light:'rgba(251,250,246,0.7)',
              border:`1.5px solid ${sel?s.color+'55':'rgba(41,45,41,0.1)'}`, borderRadius:999,
              cursor:'pointer', display:'flex', alignItems:'center', gap:6, transition:'all 0.15s' }}>
              <s.Icon size={14} color={s.color} />
              {s.label}
            </button>
          )
        })}
      </div>

      {/* Tarjeta marfil con la tabla de zonas del deporte activo */}
      <div style={{ background:NOAH.surface, border:`1px solid ${NOAH.border}`, borderRadius:16,
        boxShadow:NOAH.shadow, overflow:'hidden' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center',
          padding:'15px 16px', borderBottom:`1px solid rgba(41,45,41,0.07)` }}>
          <div style={{ display:'flex', alignItems:'center', gap:9 }}>
            <sp.Icon size={18} color={sp.color} />
            <span style={{ fontSize:16, fontWeight:800, color:NOAH.ink }}>Zonas {sp.label}</span>
          </div>
          {umbral && <div style={{ fontSize:13, color:'rgba(41,45,41,0.5)' }}>{umbral}</div>}
        </div>
        {sub==='running'  && <ZonasRunningTable zonas={zRun} lthr={atleta?.lthr_run} />}
        {sub==='cycling'  && <ZonasCyclingTable zonas={zBike} />}
        {sub==='swimming' && <ZonasSwimTable zonas={zSwim} />}
      </div>
    </div>
  )
}

// ── HANNA LIFE — Gráfico de vitalidad autonómica ────────────────────────────
function HannaLifeGrafico({ atletaId, modo = 'dark' }) {
  const [data, setData]   = useState(null)
  const [hover, setHover] = useState(null)
  const [dias, setDias]   = useState(90)
  const [bioIdx, setBioIdx] = useState(0) // carrusel de biomarcadores: 0=HANNA LIFE, 1=Carga, 2=Riesgo viral, 3=ACWR, 4=Monotonía
  const bioTouchRef = useRef(null)
  const [riesgoLesion, setRiesgoLesion] = useState(null)
  const [verMetodo, setVerMetodo] = useState(false)

  useEffect(() => {
    if (!atletaId) return
    authFetch(`${API}/atletas/${atletaId}/hanna_life?dias=${dias}`)
      .then(r=>r.json()).then(r=>setData(r.data)).catch(()=>{})
  }, [atletaId, dias])

  useEffect(() => {
    if (!atletaId) return
    authFetch(`${API}/atletas/${atletaId}/riesgo_lesion?dias=${dias}`)
      .then(r=>r.json()).then(r=>setRiesgoLesion(r.data)).catch(()=>{})
  }, [atletaId, dias])

  const isDark = modo === 'dark'
  const bg     = isDark ? 'rgba(8,8,20,0.6)'  : '#FFFFFF'
  const brdr   = isDark ? 'rgba(255,255,255,0.08)' : '#E5E7EB'
  const txt    = isDark ? 'rgba(255,255,255,0.88)'  : '#111827'
  const txt2   = isDark ? 'rgba(255,255,255,0.45)'  : '#6B7280'
  const txt3   = isDark ? 'rgba(255,255,255,0.25)'  : '#9CA3AF'

  if (!data) return <div style={{padding:24,textAlign:'center',color:txt2}}>Cargando HANNA LIFE...</div>

  const pts = (data.puntos||[]).filter(p=>p.hanna_life!=null)
  const hoy = data.hanna_hoy || (pts.length ? pts[pts.length-1] : {})

  const NIVEL_COLOR = {
    'Óptimo':'#00E676','Bueno':'#2E90FF','Moderado':'#FFD23F',
    'Bajo':'#FF6D00','Crítico':'#FF1744'
  }
  const nColor  = NIVEL_COLOR[hoy.hanna_nivel] || NOAH_C.ink3
  const rColor  = (hoy.riesgo_viral||0)>=60 ? NOAH_C.danger : (hoy.riesgo_viral||0)>=30 ? NOAH_C.warning : NOAH_C.success
  const semaforo = (hoy.hanna_life||0)>=55
    ? {color:NOAH_C.success, icon:BatteryFull, txt:'Puede cargar'}
    : (hoy.hanna_life||0)>=40
    ? {color:NOAH_C.warning, icon:Zap,         txt:'Carga reducida'}
    : {color:NOAH_C.danger,  icon:BatteryLow,  txt:'Solo recuperación'}

  if (!pts.length) return (
    <div style={{padding:24,textAlign:'center',color:txt2,fontSize:12}}>
      Sin datos. Corré: <code>python noah_hanna_life.py --atleta {atletaId} --todo</code>
    </div>
  )

  // ── Proyección 7 días ────────────────────────────────────────────────────
  const genProyeccion = () => {
    if (pts.length < 5) return []
    const ultimos = pts.slice(-7)
    const hl      = hoy.hanna_life || 50
    const tsb     = hoy.hanna_scores?.tsb || 0
    const sleep   = hoy.hanna_scores?.sueno || 50
    const stress  = hoy.hanna_scores?.stress || 50
    // Tendencia: pendiente de los últimos 7 días
    const vals = ultimos.map(p=>p.hanna_life)
    const trend = vals.length > 1 ? (vals[vals.length-1] - vals[0]) / vals.length : 0
    // Proyección: si TSB muy negativo, baja; si buena recuperación, sube
    const factor = tsb < -15 ? -0.8 : tsb > 5 ? 0.3 : 0
    const proy = []
    let cur = hl
    for (let i=1; i<=7; i++) {
      cur = Math.max(10, Math.min(100, cur + (trend * 0.3) + factor + (Math.random()-0.5)*1.5))
      const d = new Date(); d.setDate(d.getDate()+i)
      proy.push({ fecha: d.toISOString().slice(0,10), hl: Math.round(cur*10)/10, proy: true })
    }
    return proy
  }
  const proyeccion = genProyeccion()

  // ── Narrativa inteligente ────────────────────────────────────────────────
  const genNarrativa = () => {
    const hl    = hoy.hanna_life || 0
    const hrv   = hoy.hrv || 0
    const tsb   = hoy.hanna_scores?.tsb || 0
    const sleep = hoy.hanna_scores?.sueno || 50
    const stress= hoy.hanna_scores?.stress || 50
    const rv    = hoy.riesgo_viral || 0
    const frases = []

    // Estado general
    if (hl >= 75) frases.push(`Tu HANNA LIFE es ${hl.toFixed(0)} — sistema autónomo en condiciones óptimas.`)
    else if (hl >= 55) frases.push(`Tu HANNA LIFE es ${hl.toFixed(0)} — estado aceptable, podés entrenar con carga moderada.`)
    else if (hl >= 40) frases.push(`Tu HANNA LIFE es ${hl.toFixed(0)} — hay señales de fatiga acumulada. Reducí la carga.`)
    else frases.push(`Tu HANNA LIFE es ${hl.toFixed(0)} — sistema autónomo comprometido. Priorizar recuperación.`)

    // HRV
    if (hrv > 0) {
      if (hrv < 25) frases.push(`HRV de ${hrv.toFixed(0)}ms es bajo — posible sobrecarga autonómica o mala calidad de sueño.`)
      else if (hrv < 40) frases.push(`HRV de ${hrv.toFixed(0)}ms es moderado — el sistema nervioso autónomo está respondiendo.`)
      else frases.push(`HRV de ${hrv.toFixed(0)}ms es bueno — parasimpático activo, buena recuperación.`)
    }

    // TSB / carga
    if (tsb < -20) frases.push(`TSB ${tsb.toFixed(0)}: carga muy alta. Riesgo de lesión si continuás en zonas 5-6.`)
    else if (tsb < -10) frases.push(`TSB ${tsb.toFixed(0)}: en carga. Tolerás Z3-Z4 pero moderá volumen en zonas altas.`)
    else if (tsb > 10) frases.push(`TSB ${tsb.toFixed(0)}: buena frescura. Podés atacar entrenamientos de calidad.`)

    // Sueño
    if (sleep < 40) frases.push(`Calidad de sueño baja (${sleep.toFixed(0)}/100). Intentá llegar a 7-8h de sueño reparador.`)

    // Riesgo viral
    if (rv >= 50) frases.push(`Riesgo viral ${rv.toFixed(0)}% — RMSSD bajo. Si hay síntomas, no entrenar.`)
    else if (rv >= 30) frases.push(`Riesgo viral moderado (${rv.toFixed(0)}%). Monitoreá síntomas en las próximas 48h.`)

    // Proyección
    const pFinal = proyeccion[proyeccion.length-1]
    if (pFinal) {
      if (pFinal.hl < hl - 5) frases.push(`Proyección a 7 días: tendencia a la baja (${pFinal.hl.toFixed(0)}). Revisá la carga semanal.`)
      else if (pFinal.hl > hl + 3) frases.push(`Proyección a 7 días: tendencia favorable (${pFinal.hl.toFixed(0)}) si mantenés buena recuperación.`)
    }

    return frases
  }
  const narrativa = genNarrativa()

  // ── SVG ──────────────────────────────────────────────────────────────────
  const allPts = [...pts, ...proyeccion.map((p,i)=>({
    ...p, hanna_life: p.hl, hanna_nivel: p.hl>=75?'Óptimo':p.hl>=55?'Bueno':p.hl>=40?'Moderado':p.hl>=25?'Bajo':'Crítico'
  }))]

  const W=780, H=232, PT=24, PR=24, PB=32, PL=44
  const iW=W-PL-PR, iH=H-PT-PB
  const n = allPts.length

  const hannaVals = pts.map(p=>p.hanna_life)
  const baseline  = hannaVals.length>7 ? hannaVals.slice(-30).reduce((a,b)=>a+b,0)/Math.min(30,hannaVals.length) : 65
  const minY = Math.max(10, Math.min(30, ...hannaVals.filter(Boolean)) - 5)
  const maxY = Math.min(100, Math.max(80, ...hannaVals.filter(Boolean)) + 5)
  const xs = i => PL + (i/Math.max(n-1,1)) * iW
  const ys = v => PT + iH - ((v-minY)/(maxY-minY||1)) * iH
  const xHist = PL + (pts.length-1)/Math.max(n-1,1) * iW  // línea divisora hoy/proyección

  const step = Math.max(1, Math.floor(n/8))
  const xLabels = allPts.reduce((acc,p,i)=>{ if(i%step===0) acc.push({i,label:p.fecha.slice(5),proy:p.proy}); return acc }, [])

  const handleMouse = e => {
    const rect = e.currentTarget.getBoundingClientRect()
    const mx = (e.clientX-rect.left)*(W/rect.width)
    setHover(Math.max(0,Math.min(n-1,Math.round((mx-PL)/iW*(n-1)))))
  }

  const umbral = baseline * 0.88

  // ── Alineación ACWR por FECHA — arregla la curva incompleta/corrida en los
  // atletas cuyo histórico de ACWR tiene distinta longitud que HANNA LIFE.
  // Si el histórico trae fecha, se matchea por fecha con la curva de HL; si no,
  // se alinea a la derecha (último ACWR = hoy). Así la curva llega siempre a HOY.
  const _acwrHist = riesgoLesion?.historico_acwr || []
  const _fechaToIdx = {}
  pts.forEach((p,i)=>{ if(p.fecha) _fechaToIdx[p.fecha]=i })
  const acwrIdx = (h,j)=>{
    if (h && h.fecha && _fechaToIdx[h.fecha]!=null) return _fechaToIdx[h.fecha]
    return pts.length - _acwrHist.length + j
  }
  const _acwrByIdx = {}
  _acwrHist.forEach((h,j)=>{ _acwrByIdx[acwrIdx(h,j)] = h })

  return (
    <div style={{display:'flex',flexDirection:'column',gap:14}}>

      {/* Carrusel de biomarcadores — centro grande/protagonista, laterales chicas/borrosas (mismo criterio que el carrusel de tabs) */}
      {(() => {
        const nivelColor = { bajo:NOAH_C.success, optima:NOAH_C.success, moderado:NOAH_C.warning,
          atencion:NOAH_C.warning, alto:NOAH_C.danger }
        const bios = [
          { key:'hanna', color:nColor },
          { key:'carga', color:semaforo.color },
          { key:'viral', color:rColor },
          { key:'acwr', color: nivelColor[riesgoLesion?.acwr?.nivel_riesgo] || NOAH_C.ink3 },
          { key:'monotonia', color: nivelColor[riesgoLesion?.monotonia_strain?.nivel_riesgo] || NOAH_C.ink3 },
        ]
        const nB = bios.length
        const goToBio = (i) => setBioIdx(((i % nB) + nB) % nB)
        const idxPrev = (bioIdx - 1 + nB) % nB
        const idxNext = (bioIdx + 1) % nB

        const onTouchStart = (e) => { bioTouchRef.current = e.touches[0].clientX }
        const onTouchEnd = (e) => {
          if (bioTouchRef.current == null) return
          const dx = e.changedTouches[0].clientX - bioTouchRef.current
          if (dx > 40) goToBio(bioIdx - 1)
          else if (dx < -40) goToBio(bioIdx + 1)
          bioTouchRef.current = null
        }

        // Contenido interno de cada tarjeta (compacto para lateral, completo para centro)
        const BioContent = ({ k, color, compact }) => {
          if (k === 'hanna') {
            if (compact) return (
              <>
                <div style={{fontSize:8,fontWeight:700,color,textTransform:'uppercase',letterSpacing:1,marginBottom:2}}>HANNA LIFE</div>
                <div style={{fontSize:22,fontWeight:900,color,lineHeight:1,letterSpacing:-1}}>{hoy.hanna_life?.toFixed(0)||'--'}</div>
              </>
            )
            const hlv = hoy.hanna_life || 0
            const _l28 = (hannaVals || []).slice(-28).filter(v => v != null)
            const bmin = _l28.length ? Math.min(..._l28) : null
            const bmax = _l28.length ? Math.max(..._l28) : null
            const RR=52, SWW=9, CCc=2*Math.PI*RR, off=CCc*(1-Math.max(0,Math.min(100,hlv))/100)
            return (
              <>
                <div style={{position:'relative',width:126,height:126,margin:'0 auto'}}>
                  <svg width="126" height="126" viewBox="0 0 126 126">
                    <defs>
                      <linearGradient id={`hlr_${atletaId}`} x1="0" y1="1" x2="1" y2="0">
                        <stop offset="0%" stopColor={color} stopOpacity="0.4"/>
                        <stop offset="100%" stopColor={color} stopOpacity="1"/>
                      </linearGradient>
                    </defs>
                    <circle cx="63" cy="63" r={RR} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth={SWW}/>
                    {bmin != null && bmax != null && (
                      <circle cx="63" cy="63" r={RR} fill="none" stroke={color} strokeOpacity="0.30" strokeWidth={SWW}
                        strokeDasharray={`${(bmax-bmin)/100*CCc} ${CCc}`} strokeDashoffset={-(bmin/100)*CCc}
                        transform="rotate(-90 63 63)"/>
                    )}
                    <circle cx="63" cy="63" r={RR} fill="none" stroke={`url(#hlr_${atletaId})`} strokeWidth={SWW} strokeLinecap="round"
                      strokeDasharray={CCc} strokeDashoffset={off} transform="rotate(-90 63 63)"
                      style={{filter:`drop-shadow(0 0 10px ${color})`,transition:'stroke-dashoffset .8s ease'}}/>
                  </svg>
                  <div style={{position:'absolute',inset:0,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center'}}>
                    <div style={{fontSize:8,fontWeight:800,color,textTransform:'uppercase',letterSpacing:1.4}}>HANNA LIFE</div>
                    <div style={{fontSize:40,fontWeight:900,color:'#fff',lineHeight:1,letterSpacing:-1}}>{hlv.toFixed(0)}</div>
                    <div style={{fontSize:11,color:txt2,marginTop:1}}>{hoy.hanna_nivel||'--'}</div>
                  </div>
                </div>
                {bmin != null && bmax != null && (
                  <div style={{fontSize:9.5,color:txt3,marginTop:6}}>Base 28d · <b style={{color:txt2}}>{Math.round(bmin)}</b>–<b style={{color:txt2}}>{Math.round(bmax)}</b></div>
                )}
                <div style={{display:'flex',gap:7,marginTop:12,flexWrap:'wrap',justifyContent:'center'}}>
                  {[
                    ['HRV', hoy.hrv_ms ? Math.round(hoy.hrv_ms)+'ms' : null, NOAH_C.run],
                    ['FC',  hoy.hr_reposo ? Math.round(hoy.hr_reposo)+'bpm' : null, NOAH_C.success],
                    ['Stress', hoy.stress != null ? Math.round(hoy.stress) : null, NOAH_C.warning],
                    ['Sueño', hoy.sleep_h ? hoy.sleep_h.toFixed(1)+'h' : null, '#60A5FA'],
                    ['SpO2', hoy.spo2 ? hoy.spo2.toFixed(0)+'%' : null, NOAH_C.bike],
                    ['TSB', hoy.hanna_scores?.tsb != null ? hoy.hanna_scores.tsb.toFixed(0) : null,
                      (hoy.hanna_scores?.tsb||0) > 0 ? NOAH_C.success : (hoy.hanna_scores?.tsb||0) < -10 ? NOAH_C.danger : '#94A3B8'],
                  ].map(([l,v,c])=> v != null ? (
                    <div key={l} style={{textAlign:'center',minWidth:30}}>
                      <div style={{fontSize:12,fontWeight:700,color:c}}>{v}</div>
                      <div style={{fontSize:8,color:txt3}}>{l}</div>
                    </div>
                  ) : null)}
                </div>
              </>
            )
          }
          if (k === 'carga') return (
            <>
              <semaforo.icon size={compact?20:38} color={color} strokeWidth={1.8}/>
              <div style={{fontSize:compact?10:14,fontWeight:700,color,textAlign:'center',marginTop:compact?4:8}}>{semaforo.txt}</div>
              {!compact && (
                <div style={{fontSize:11,color:txt2,textAlign:'center',marginTop:4}}>
                  {(hoy.hanna_life||0)>=55?'Sistema preparado':'Priorizar recuperación'}
                </div>
              )}
            </>
          )
          if (k === 'viral') return (
            <>
              <div style={{fontSize:compact?8:9,fontWeight:700,color,textTransform:'uppercase',letterSpacing:1,marginBottom:compact?2:4}}>
                Riesgo viral
              </div>
              <div style={{fontSize:compact?22:40,fontWeight:900,color,lineHeight:1,letterSpacing:-1}}>
                {hoy.riesgo_viral?.toFixed(0)||'0'}%
              </div>
              {!compact && (
                <>
                  <div style={{fontSize:12,color:txt2,marginTop:4,textTransform:'capitalize'}}>
                    {hoy.riesgo_viral_nivel||'bajo'}
                  </div>
                  <div style={{fontSize:10,color:txt2,marginTop:8,display:'flex',alignItems:'center',gap:5,textAlign:'left'}}>
                    {(hoy.riesgo_viral||0)>=60 ? <><AlertTriangle size={12} color={NOAH_C.danger}/> Descanso. Ver médico si hay síntomas.</>
                    :(hoy.riesgo_viral||0)>=30 ? <><Zap size={12} color={NOAH_C.warning}/> Reducir carga. Monitorear.</>
                    : <><CheckCircle2 size={12} color={NOAH_C.success}/> Sin señales de alerta.</>}
                  </div>
                  {hoy.riesgo_viral_alertas?.map((a,i)=>(
                    <div key={i} style={{fontSize:9,color:a.nivel==='alto'?NOAH_C.danger:NOAH_C.warning,marginTop:2}}>▸ {a.msg}</div>
                  ))}
                </>
              )}
            </>
          )
          // ACWR — riesgo mecánico de lesión por carga aguda vs crónica (Gabbett 2016).
          // Indicador independiente de HANNA LIFE/riesgo viral — no se fusiona con ellos.
          if (k === 'acwr') {
            const a = riesgoLesion?.acwr
            if (!a?.disponible) return (
              <>
                <Scale size={compact?20:34} color={color} strokeWidth={1.8}/>
                {!compact && <div style={{fontSize:11,color:txt2,textAlign:'center',marginTop:8}}>Historial insuficiente</div>}
              </>
            )
            return (
              <>
                <div style={{fontSize:compact?8:9,fontWeight:700,color,textTransform:'uppercase',letterSpacing:1,marginBottom:compact?2:4}}>
                  ACWR
                </div>
                <div style={{fontSize:compact?22:40,fontWeight:900,color,lineHeight:1,letterSpacing:-1}}>
                  {a.acwr?.toFixed(2)}
                </div>
                {!compact && (
                  <>
                    <div style={{fontSize:12,color:txt2,marginTop:4,textTransform:'capitalize'}}>
                      {a.zona?.replace('_',' ')}
                    </div>
                    <div style={{fontSize:10,color:txt2,marginTop:8,lineHeight:1.4,textAlign:'left'}}>
                      {a.mensaje}
                    </div>
                  </>
                )}
              </>
            )
          }
          // Monotonía/Strain — variación de carga día a día (Foster 1998).
          // También independiente — no se mezcla con los otros indicadores.
          const m = riesgoLesion?.monotonia_strain
          if (!m?.disponible) return (
            <>
              <Waves size={compact?20:34} color={color} strokeWidth={1.8}/>
              {!compact && <div style={{fontSize:11,color:txt2,textAlign:'center',marginTop:8}}>Historial insuficiente</div>}
            </>
          )
          return (
            <>
              <div style={{fontSize:compact?8:9,fontWeight:700,color,textTransform:'uppercase',letterSpacing:1,marginBottom:compact?2:4}}>
                Monotonía
              </div>
              <div style={{fontSize:compact?22:40,fontWeight:900,color,lineHeight:1,letterSpacing:-1}}>
                {m.monotonia_maxima ? '>2.0' : m.monotonia?.toFixed(1)}
              </div>
              {!compact && (
                <>
                  <div style={{fontSize:12,color:txt2,marginTop:4}}>
                    {m.strain ? `Strain ${m.strain.toFixed(0)}` : ''}
                  </div>
                  <div style={{fontSize:10,color:txt2,marginTop:8,lineHeight:1.4,textAlign:'left'}}>
                    {m.mensaje}
                  </div>
                </>
              )}
            </>
          )
        }

        const BioCard = ({ idx, pos }) => {
          const b = bios[idx]
          const isCenter = pos === 0
          return (
            <div
              key={b.key}
              onClick={() => !isCenter && goToBio(idx)}
              onTouchStart={isCenter ? onTouchStart : undefined}
              onTouchEnd={isCenter ? onTouchEnd : undefined}
              style={{
                flexShrink: 0,
                width: isCenter ? 320 : 72,
                minHeight: isCenter ? 300 : 120,
                padding: isCenter ? '16px 14px' : '10px 8px',
                borderRadius: 16,
                border: '1px solid rgba(255,255,255,0.08)',
                background: isCenter
                  ? 'linear-gradient(160deg, rgba(20,28,50,0.92), rgba(11,17,32,0.96))'
                  : 'transparent',
                boxShadow: isCenter ? '0 16px 38px -16px rgba(0,0,0,0.6)' : 'none',
                opacity: isCenter ? 1 : 0.45,
                filter: isCenter ? 'none' : 'blur(0.5px)',
                transform: isCenter ? 'scale(1) translateY(0)' : 'scale(0.8) translateY(8px)',
                transition: 'all 0.3s cubic-bezier(.22,.68,0,1.15)',
                display: 'flex', flexDirection:'column', alignItems: 'center', justifyContent: 'center',
                textAlign: 'center',
                cursor: isCenter ? 'default' : 'pointer',
                userSelect: 'none', touchAction: isCenter ? 'pan-y' : 'auto',
                zIndex: isCenter ? 2 : 1,
              }}
            >
              <BioContent k={b.key} color={isCenter?b.color:'rgba(255,255,255,0.4)'} compact={!isCenter}/>
            </div>
          )
        }

        return (
          <div>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:6, minHeight:336 }}>
              <button onClick={()=>goToBio(bioIdx-1)} aria-label="Biomarcador anterior" style={{
                width:26, height:26, borderRadius:'50%', flexShrink:0,
                background:'rgba(255,255,255,0.06)', border:`1px solid ${NOAH_C.border2}`,
                color:NOAH_C.ink2, display:'flex', alignItems:'center', justifyContent:'center',
                cursor:'pointer',
              }}>
                <ChevronLeft size={14}/>
              </button>

              <BioCard idx={idxPrev} pos={-1}/>
              <BioCard idx={bioIdx} pos={0}/>
              <BioCard idx={idxNext} pos={1}/>

              <button onClick={()=>goToBio(bioIdx+1)} aria-label="Biomarcador siguiente" style={{
                width:26, height:26, borderRadius:'50%', flexShrink:0,
                background:'rgba(255,255,255,0.06)', border:`1px solid ${NOAH_C.border2}`,
                color:NOAH_C.ink2, display:'flex', alignItems:'center', justifyContent:'center',
                cursor:'pointer',
              }}>
                <ChevronRight size={14}/>
              </button>
            </div>

            <div style={{display:'flex',justifyContent:'center',gap:6,marginTop:10}}>
              {bios.map((b,i) => (
                <button key={b.key} onClick={()=>goToBio(i)} style={{
                  width: i===bioIdx ? 18 : 6,
                  height: 6, borderRadius: 99, border: 'none', cursor: 'pointer',
                  background: i===bioIdx ? b.color : 'rgba(255,255,255,0.15)',
                  transition: 'all 0.25s ease', padding: 0,
                }}/>
              ))}
            </div>
          </div>
        )
      })()}

      {/* Narrativa inteligente */}
      {narrativa.length>0&&(
        <div style={{
          padding:'18px 20px',borderRadius:14,
          background:isDark?'rgba(99,102,241,0.08)':'#F0F0FF',
          border:`1px solid ${isDark?'rgba(99,102,241,0.2)':'#C7D2FE'}`,
          backdropFilter:'blur(8px)',
        }}>
          <div style={{fontSize:13,fontWeight:700,color:isDark?'#A5B4FC':'#4F46E5',
            textTransform:'uppercase',letterSpacing:0.8,marginBottom:12,display:'flex',alignItems:'center',gap:6}}>
            <Brain size={16}/> Análisis NOAH
          </div>
          <div style={{display:'flex',flexDirection:'column',gap:10}}>
            {narrativa.map((f,i)=>(
              <div key={i} style={{fontSize:14,color:isDark?'rgba(255,255,255,0.85)':'#374151',
                lineHeight:1.6,paddingLeft:12,borderLeft:`2px solid ${isDark?'rgba(99,102,241,0.4)':'#818CF8'}`}}>
                {f}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Selector días */}
      <div style={{display:'flex',gap:5,alignItems:'center'}}>
        <span style={{fontSize:10,color:txt3}}>Período:</span>
        {[30,60,90,180].map(d=>(
          <button key={d} onClick={()=>setDias(d)} style={{
            padding:'3px 9px',borderRadius:5,cursor:'pointer',fontSize:10,
            border:`1px solid ${dias===d?NOAH_C.run:brdr}`,
            background:dias===d?'rgba(167,139,250,0.18)':'transparent',
            color:dias===d?NOAH_C.run:txt3,
          }}>{d}d</button>
        ))}
        <span style={{fontSize:9,color:txt3,marginLeft:6}}>{pts.length} días con datos</span>
      </div>

      {/* ACWR — etiqueta destacada arriba (ya no perdido dentro del gráfico) */}
      {riesgoLesion?.acwr?.disponible && (() => {
        const a = riesgoLesion.acwr
        const zc = {bajo:NOAH_C.success,optima:NOAH_C.success,moderado:NOAH_C.warning,atencion:NOAH_C.warning,alto:NOAH_C.danger}[a.nivel_riesgo] || NOAH_C.bike
        return (
          <div style={{display:'flex',alignItems:'center',gap:8,marginTop:2}}>
            <span style={{width:14,height:0,borderTop:`2px dashed ${NOAH_C.bike}`,display:'inline-block'}}/>
            <span style={{fontSize:12,fontWeight:800,color:NOAH_C.bike}}>ACWR {a.acwr?.toFixed(2)}</span>
            <span style={{fontSize:9,fontWeight:700,color:zc,textTransform:'uppercase',letterSpacing:0.5,
              padding:'2px 8px',borderRadius:20,background:`${zc}1e`}}>{(a.zona||a.nivel_riesgo||'').replace('_',' ')}</span>
          </div>
        )
      })()}

      {/* Gráfico */}
      <div style={{background:'transparent',padding:'6px 0'}}>
        <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}
          style={{display:'block',width:'100%',height:'auto',cursor:'crosshair'}}
          onMouseMove={handleMouse} onMouseLeave={()=>setHover(null)}>

          <defs>
            <linearGradient id={`gHL_${atletaId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={nColor} stopOpacity={isDark?"0.25":"0.15"}/>
              <stop offset="100%" stopColor={nColor} stopOpacity="0"/>
            </linearGradient>
          </defs>

          {/* Zonas de color de fondo */}
          {[[80,100,NOAH_C.success],[65,80,NOAH_C.info],[50,65,NOAH_C.warning],[35,50,'#F97316'],[minY,35,NOAH_C.danger]].map(([a,b,c])=>(
            <rect key={a} x={PL} y={ys(Math.min(b,maxY))} width={iW}
              height={Math.max(0,ys(Math.max(a,minY))-ys(Math.min(b,maxY)))}
              fill={c} opacity={isDark?0.05:0.04}/>
          ))}

          {/* Zona de riesgo */}
          {pts.map((p,i)=>{
            if(i===0||!pts[i-1]) return null
            if(p.hanna_life<umbral||pts[i-1].hanna_life<umbral)
              return <rect key={i} x={xs(i-1)} y={ys(umbral)}
                width={xs(i)-xs(i-1)} height={Math.max(0,PT+iH-ys(umbral))}
                fill="#EF444415"/>
            return null
          })}

          {/* Grid */}
          {[35,50,65,80].filter(v=>v>=minY&&v<=maxY).map(v=>(
            <line key={v} x1={PL} y1={ys(v)} x2={W-PR} y2={ys(v)}
              stroke={isDark?'rgba(255,255,255,0.05)':'rgba(0,0,0,0.05)'} strokeWidth="1"/>
          ))}

          {/* Líneas de referencia */}
          <line x1={PL} y1={ys(umbral)} x2={W-PR} y2={ys(umbral)}
            stroke={NOAH_C.danger} strokeWidth="1" strokeDasharray="3,3" opacity={0.35}/>
          <line x1={PL} y1={ys(baseline)} x2={W-PR} y2={ys(baseline)}
            stroke={NOAH_C.warning} strokeWidth="1.5" strokeDasharray="8,4" opacity={0.65}/>
          <foreignObject x={W-PR-28} y={ys(baseline)-15} width="14" height="14">
            <User size={11} color={NOAH_C.warning}/>
          </foreignObject>
          <text x={W-PR-12} y={ys(baseline)-4} textAnchor="end" fontSize="9"
            fill={NOAH_C.warning} opacity={0.8}>{baseline.toFixed(0)}</text>

          {/* Divisor HOY/PROYECCIÓN */}
          {proyeccion.length>0&&(
            <>
              <line x1={xHist} y1={PT} x2={xHist} y2={PT+iH}
                stroke={isDark?'rgba(255,255,255,0.2)':'rgba(0,0,0,0.15)'}
                strokeWidth="1.5" strokeDasharray="4,3"/>
              <text x={xHist+4} y={PT+10} fontSize="8"
                fill={isDark?'rgba(255,255,255,0.4)':'#9CA3AF'}>HOY</text>
              <text x={xHist+4} y={PT+20} fontSize="8"
                fill={isDark?'rgba(167,139,250,0.7)':NOAH_C.ctl}>→ proyección</text>
            </>
          )}

          {/* Área bajo histórico */}
          {pts.length>1&&(
            <path
              d={pts.map((p,i)=>`${i===0?'M':'L'}${xs(i).toFixed(1)},${ys(p.hanna_life).toFixed(1)}`).join(' ')
                +` L${xs(pts.length-1)},${PT+iH} L${xs(0)},${PT+iH} Z`}
              fill={`url(#gHL_${atletaId})`}/>
          )}

          {/* Curva histórica — segmentos coloreados */}
          {pts.slice(1).map((p,i)=>{
            const c=NIVEL_COLOR[p.hanna_nivel]||'#6B7280'
            return p.hanna_life!=null&&pts[i].hanna_life!=null
              ? <line key={i}
                  x1={xs(i).toFixed(1)} y1={ys(pts[i].hanna_life).toFixed(1)}
                  x2={xs(i+1).toFixed(1)} y2={ys(p.hanna_life).toFixed(1)}
                  stroke={c} strokeWidth="3" strokeLinecap="round" opacity="0.92"/>
              : null
          })}

          {/* Curva proyectada — línea punteada */}
          {proyeccion.length>1&&(
            <path
              d={proyeccion.map((p,i)=>`${i===0?'M':'L'}${xs(pts.length-1+i).toFixed(1)},${ys(p.hl).toFixed(1)}`).join(' ')}
              fill="none" stroke={isDark?'rgba(167,139,250,0.6)':'#818CF8'}
              strokeWidth="2" strokeDasharray="6,4"/>
          )}

          {/* Puntos históricos */}
          {pts.map((p,i)=>{
            const c=NIVEL_COLOR[p.hanna_nivel]||'#6B7280'
            const isH=hover===i
            return p.hrv
              ? <circle key={i} cx={xs(i)} cy={ys(p.hanna_life)} r={isH?6:2.5}
                  fill={c} stroke={isDark?'rgba(255,255,255,0.4)':'white'} strokeWidth="1.5"/>
              : <circle key={i} cx={xs(i)} cy={ys(p.hanna_life)} r={isH?5:2}
                  fill="none" stroke={c} strokeWidth="1.5"/>
          })}

          {/* Zonas de referencia ACWR (Gabbett 2016) — igual criterio que el
              baseline/umbral de HANNA LIFE: dos líneas finas marcando los
              límites documentados de la zona óptima (0.8-1.3) y el umbral
              de riesgo alto (1.5), para poder leer "dónde estoy" sin tener
              que memorizar la escala normalizada. */}
          {(() => {
            const hist = riesgoLesion?.historico_acwr || []
            if (hist.length < 2) return null
            const acwrMin = 0.5, acwrMax = 1.8
            const normY = v => minY + ((v-acwrMin)/(acwrMax-acwrMin)) * (maxY-minY)
            return (
              <g opacity={0.55}>
                <line x1={PL} y1={normY(0.8)} x2={W-PR} y2={normY(0.8)}
                  stroke={NOAH_C.bike} strokeWidth="0.75" strokeDasharray="2,3"/>
                <line x1={PL} y1={normY(1.5)} x2={W-PR} y2={normY(1.5)}
                  stroke={NOAH_C.danger} strokeWidth="0.75" strokeDasharray="2,3"/>
                <text x={PL+2} y={normY(0.8)-3} fontSize="7" fill={NOAH_C.bike} opacity={0.8}>0.8 óptimo</text>
                <text x={PL+2} y={normY(1.5)-3} fontSize="7" fill={NOAH_C.danger} opacity={0.8}>1.5 riesgo alto</text>
              </g>
            )
          })()}

          {/* Curva de ACWR — riesgo de lesión mecánica (Gabbett 2016), independiente
              de HANNA LIFE. Se dibuja en el MISMO lienzo pero normalizada a la
              escala visual del eje (no se suma ni promedia con HANNA LIFE en
              ningún momento — solo comparten coordenadas de pantalla para que
              se puedan comparar visualmente sin abrir un segundo gráfico).
              Trazo punteado + más fino + suavizado, para que nunca compita
              visualmente con la línea sólida de HANNA LIFE. */}
          {(() => {
            const hist = _acwrHist
            if (hist.length < 2) return null
            const acwrMin = 0.5, acwrMax = 1.8
            const normY = v => minY + ((v-acwrMin)/(acwrMax-acwrMin)) * (maxY-minY)
            // Alineado por FECHA (acwrIdx): la curva llega hasta HOY y no queda
            // cortada aunque el histórico tenga otra longitud que HANNA LIFE.
            const validos = hist.map((h,j) => h.acwr!=null ? {i:acwrIdx(h,j), v:h.acwr} : null)
              .filter(Boolean).filter(p => p.i>=0 && p.i<n).sort((a,b)=>a.i-b.i)
            if (validos.length < 2) return null
            let d = `M${xs(validos[0].i).toFixed(1)},${normY(validos[0].v).toFixed(1)}`
            for (let k=1; k<validos.length; k++) {
              const p0 = validos[k-1], p1 = validos[k]
              const x0=xs(p0.i), y0=normY(p0.v), x1=xs(p1.i), y1=normY(p1.v)
              const cp1x = x0+(x1-x0)*0.4, cp2x = x1-(x1-x0)*0.4
              d += ` C${cp1x.toFixed(1)},${y0.toFixed(1)} ${cp2x.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`
            }
            const fin = validos[validos.length-1]
            return (
              <g>
                <path d={d} fill="none" stroke={NOAH_C.bike} strokeWidth="1.6"
                  strokeDasharray="5,4" strokeLinecap="round" opacity="0.7"/>
                <circle cx={xs(fin.i)} cy={normY(fin.v)} r={3}
                  fill={NOAH_C.bike} stroke={isDark?'rgba(255,255,255,0.4)':'white'} strokeWidth="1.2"/>
              </g>
            )
          })()}

          {/* Puntos proyectados */}
          {proyeccion.map((p,i)=>(
            <circle key={`p${i}`} cx={xs(pts.length-1+i)} cy={ys(p.hl)} r={2}
              fill="none" stroke={isDark?'rgba(167,139,250,0.6)':'#818CF8'} strokeWidth="1.5"
              strokeDasharray="2,2"/>
          ))}

          {/* Tooltip hover */}
          {hover!=null&&hover<allPts.length&&(()=>{
            const p   = allPts[hover]
            const col = NIVEL_COLOR[p.hanna_nivel]||'#6B7280'
            const tx  = Math.min(xs(hover)+10, W-PR-150)
            const ty  = PT+2
            const isProy = !!p.proy
            // Valor de ACWR del mismo día — se busca por índice en el histórico,
            // que está alineado 1:1 con allPts (mismo período/cantidad de días).
            const acwrPunto = _acwrByIdx[hover]
            const boxH = isProy ? 70 : (acwrPunto?.acwr!=null ? 108 : 95)
            return <>
              <line x1={xs(hover)} y1={PT} x2={xs(hover)} y2={PT+iH}
                stroke={isDark?'rgba(255,255,255,0.12)':'rgba(0,0,0,0.07)'} strokeWidth="1"/>
              <rect x={tx} y={ty} width={145} height={boxH} rx={8}
                fill={isDark?'rgba(8,8,20,0.97)':'rgba(255,255,255,0.97)'}
                stroke={col} strokeWidth="1.5"/>
              <text x={tx+8} y={ty+13} fontSize="9" fill={txt3}>{p.fecha}{isProy?' (proyección)':''}</text>
              <text x={tx+8} y={ty+27} fontSize="13" fontWeight="800" fill={col}>
                {(p.hanna_life||p.hl)?.toFixed(0)} — {p.hanna_nivel}
              </text>
              {!isProy&&<>
                {p.hrv&&<text x={tx+8} y={ty+41} fontSize="10" fill="#A78BFA" fontWeight="600">HRV: {p.hrv?.toFixed(1)}ms</text>}
                {p.bb&&<text x={tx+8} y={ty+54} fontSize="10" fill={txt2}>BB: {Math.round(p.bb)}</text>}
                {p.sleep&&<text x={tx+8} y={ty+67} fontSize="10" fill={txt2}>Sueño: {p.sleep?.toFixed(1)}h</text>}
                <text x={tx+8} y={ty+80} fontSize="9" fill={p.riesgo_viral>30?NOAH_C.danger:NOAH_C.success}>
                  Riesgo viral: {p.riesgo_viral?.toFixed(0)||'0'}%
                </text>
                {acwrPunto?.acwr!=null && (
                  <text x={tx+8} y={ty+93} fontSize="10" fill={NOAH_C.bike} fontWeight="700">
                    ACWR: {acwrPunto.acwr}
                  </text>
                )}
              </>}
            </>
          })()}

          {/* Íconos eje Y */}
          <foreignObject x={PL-13} y={ys(90)-7} width="14" height="14"><BatteryFull size={12} color={NOAH_C.success}/></foreignObject>
          <foreignObject x={PL-13} y={ys(55)-7} width="14" height="14"><Zap size={11} color={NOAH_C.info}/></foreignObject>
          <foreignObject x={PL-13} y={ys(25)-7} width="14" height="14"><BatteryLow size={12} color={NOAH_C.danger}/></foreignObject>

          {/* Eje X */}
          {xLabels.map(({i,label,proy})=>(
            <text key={i} x={xs(i)} y={H-PB+16} textAnchor="middle" fontSize="10"
              fill={proy?(isDark?'rgba(167,139,250,0.6)':'#818CF8'):txt3}
              fontStyle={proy?'italic':'normal'}>{label}</text>
          ))}
        </svg>
      </div>

      {/* Leyenda simplificada */}
      <div style={{display:'flex',gap:12,flexWrap:'wrap',alignItems:'center'}}>
        {Object.entries(NIVEL_COLOR).map(([nivel,color])=>(
          <div key={nivel} style={{display:'flex',alignItems:'center',gap:4}}>
            <div style={{width:11,height:3,background:color,borderRadius:1}}/>
            <span style={{fontSize:10,color:txt2}}>{nivel}</span>
          </div>
        ))}
        <span style={{fontSize:10,color:txt3,display:'inline-flex',alignItems:'center',gap:4}}>
          <span style={{width:14,height:0,borderTop:`2px dashed ${NOAH_C.bike}`,display:'inline-block'}}/> ACWR
        </span>
        <span style={{fontSize:10,color:txt3}}>— real · ◦ proyección</span>
      </div>

      {/* Metodología colapsable (libera ruido visual) */}
      <div>
        <button onClick={()=>setVerMetodo(v=>!v)} style={{
          display:'inline-flex',alignItems:'center',gap:5,cursor:'pointer',
          background:'transparent',border:'none',padding:0,fontSize:10,color:txt3}}>
          <span style={{fontSize:11}}>ⓘ</span> Cómo se calcula {verMetodo?'▲':'▼'}
        </button>
        {verMetodo && (
          <div style={{fontSize:9.5,color:txt3,marginTop:6,lineHeight:1.5,fontStyle:'italic'}}>
            HANNA LIFE = HRV×25% + FC×15% + Stress×10% + Sueño dur×15% + Sueño cal×15% + TSB×15% + Monotonía×5%
            · Riesgo viral basado en RMSSD (Buchheit 2014, Tedesco 2023)
            · ACWR (Gabbett 2016): carga aguda 7d / crónica 28d.
          </div>
        )}
      </div>
    </div>
  )
}


function HannaLife3D({ atletaId, modo = 'light' }) {
  const [data, setData]   = useState(null)
  const [rotY, setRotY]   = useState(30)   // rotación Y (mouse drag)
  const [drag, setDrag]   = useState(null)
  const [hover, setHover] = useState(null)

  useEffect(() => {
    if (!atletaId) return
    authFetch(`${API}/atletas/${atletaId}/hanna_life?dias=60`)
      .then(r=>r.json()).then(r=>setData(r.data)).catch(()=>{})
  }, [atletaId])

  const isDark = modo === 'dark'
  const bg   = isDark ? '#0f0f1a' : '#F8FAFC'
  const txt  = isDark ? 'rgba(255,255,255,0.85)' : '#1E293B'
  const txt2 = isDark ? 'rgba(255,255,255,0.4)'  : '#64748B'
  const grid = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'

  // ── Proyección 3D isométrica ───────────────────────────────────────────────
  const W=720, H=340
  const CX=360, CY=200  // centro de proyección
  const SCALE = { x:6, y:1.6, z:0.7 }

  const toScreen = (xi, yi, zi) => {
    // Rotación Y paramétrica
    const rad = rotY * Math.PI / 180
    const rx = xi * Math.cos(rad) - zi * Math.sin(rad)
    const rz = xi * Math.sin(rad) + zi * Math.cos(rad)
    return {
      sx: CX + rx * SCALE.x,
      sy: CY - yi * SCALE.y - rz * SCALE.z
    }
  }

  // ── Drag para rotar ────────────────────────────────────────────────────────
  const onMouseDown = (e) => setDrag(e.clientX)
  const onMouseMove = (e) => {
    if (drag === null) return
    setRotY(r => Math.max(-60, Math.min(60, r + (e.clientX - drag) * 0.3)))
    setDrag(e.clientX)
  }
  const onMouseUp = () => setDrag(null)

  if (!data) return (
    <div style={{padding:40,textAlign:'center',color:txt2,fontSize:13}}>
      Cargando HANNA LIFE 3D...
    </div>
  )

  const pts = (data.puntos||[]).filter(p=>p.hanna_life!=null)
  if (pts.length < 3) return (
    <div style={{padding:40,textAlign:'center',color:txt2,fontSize:13}}>
      Sin suficientes datos para el gráfico 3D.<br/>
      Corré: <code>python noah_hanna_life.py --atleta {atletaId} --todo</code>
    </div>
  )

  const n = pts.length
  const NIVEL_COLOR = {
    'Óptimo':NOAH_C.success,'Bueno':NOAH_C.info,
    'Moderado':NOAH_C.warning,'Bajo':'#F97316','Crítico':NOAH_C.danger
  }

  // Normalizar datos
  const hannaVals  = pts.map(p=>p.hanna_life||0)
  const stressVals = pts.map(p=>p.stress||50)
  const maxStress  = Math.max(...stressVals, 1)

  // Baseline poblacional por edad/sexo (ya viene en el endpoint como referencia)
  const baselinePob  = 65  // HANNA LIFE referencia población activa
  // Baseline personal: media móvil 30d del atleta
  const baselinePerso = hannaVals.length > 5
    ? hannaVals.slice(0, Math.min(30, hannaVals.length)).reduce((a,b)=>a+b,0) / Math.min(30,hannaVals.length)
    : baselinePob

  // Puntos de la curva 3D
  // xi = índice de tiempo (0..n-1)
  // yi = HANNA LIFE (0..100)
  // zi = stress normalizado (0..10)
  const screenPts = pts.map((p,i) => ({
    ...toScreen(i, p.hanna_life||0, (p.stress||50)/maxStress*10),
    hanna: p.hanna_life,
    stress: p.stress,
    nivel: p.hanna_nivel,
    fecha: p.fecha,
    i,
  }))

  // Baseline poblacional line
  const basePobPts = [0, n-1].map(i => toScreen(i, baselinePob, 0))
  // Baseline personal line
  const basePersoPts = [0, n-1].map(i => toScreen(i, baselinePerso, 0))

  // Grid del piso (eje Y=0)
  const gridLines = []
  for (let xi=0; xi<=n-1; xi+=Math.max(1,Math.floor(n/8))) {
    const p0 = toScreen(xi, 0, 0)
    const p1 = toScreen(xi, 0, 10)
    gridLines.push(<line key={`gx${xi}`} x1={p0.sx} y1={p0.sy} x2={p1.sx} y2={p1.sy} stroke={grid} strokeWidth="1"/>)
  }
  for (let zi=0; zi<=10; zi+=2) {
    const p0 = toScreen(0, 0, zi)
    const p1 = toScreen(n-1, 0, zi)
    gridLines.push(<line key={`gz${zi}`} x1={p0.sx} y1={p0.sy} x2={p1.sx} y2={p1.sy} stroke={grid} strokeWidth="1"/>)
  }

  // Líneas verticales desde la curva al piso (sombra)
  const shadows = screenPts.map((sp,i) => {
    const floor = toScreen(i, 0, (pts[i].stress||50)/maxStress*10)
    return <line key={`s${i}`} x1={sp.sx} y1={sp.sy} x2={floor.sx} y2={floor.sy}
      stroke={NIVEL_COLOR[sp.nivel]||'#6B7280'} strokeWidth="0.5" opacity={0.2}/>
  })

  // Path principal de la curva
  const pathMain = screenPts.map((sp,i)=>`${i===0?'M':'L'}${sp.sx.toFixed(1)},${sp.sy.toFixed(1)}`).join(' ')

  // Path baseline poblacional
  const pathPob = basePobPts.map((p,i)=>`${i===0?'M':'L'}${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(' ')
  // Path baseline personal
  const pathPerso = basePersoPts.map((p,i)=>`${i===0?'M':'L'}${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(' ')

  // Eje Y — iconos de salud
  const yAxisPts = [
    { yi: 85, icon: BatteryFull, label: 'Óptimo',   color: NOAH_C.success },
    { yi: baselinePob, icon: Zap, label: 'Referencia', color: NOAH_C.info },
    { yi: baselinePerso, icon: User, label: 'Tu baseline', color: NOAH_C.warning },
    { yi: 25, icon: BatteryLow, label: 'Alerta',   color: NOAH_C.danger },
  ]

  // Punto hover
  const hoverPt = hover !== null ? screenPts[hover] : null

  return (
    <div style={{display:'flex',flexDirection:'column',gap:12}}>

      {/* Header */}
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:8}}>
        <div>
          <div style={{fontSize:13,fontWeight:700,color:txt}}>HANNA LIFE — Vista 3D</div>
          <div style={{fontSize:11,color:txt2}}>
            Eje X: tiempo · Eje Y: vitalidad · Eje Z: estrés fisiológico · Arrastrá para rotar
          </div>
        </div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          {[
            {label:'── Curva real', color: isDark?'white':'#1E293B'},
            {label:'╌╌ Ref. poblacional', color:NOAH_C.info},
            {label:'╌╌ Tu baseline', color:NOAH_C.warning},
          ].map(({label,color})=>(
            <div key={label} style={{fontSize:10,color,display:'flex',alignItems:'center',gap:4}}>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* SVG 3D */}
      <div style={{background:bg,borderRadius:12,border:`1px solid ${isDark?'rgba(255,255,255,0.08)':'#E2E8F0'}`,
        overflow:'hidden',cursor:drag!==null?'grabbing':'grab',userSelect:'none'}}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}
          style={{display:'block',maxWidth:'100%'}}
          onMouseDown={onMouseDown} onMouseMove={onMouseMove}
          onMouseUp={onMouseUp} onMouseLeave={onMouseUp}>

          {/* Grid piso */}
          {gridLines}

          {/* Sombras */}
          {shadows}

          {/* Zona de riesgo — debajo del baseline personal */}
          <defs>
            <linearGradient id="riesgoGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={NOAH_C.danger} stopOpacity="0.0"/>
              <stop offset="100%" stopColor={NOAH_C.danger} stopOpacity="0.15"/>
            </linearGradient>
          </defs>

          {/* Baseline poblacional */}
          <path d={pathPob} fill="none" stroke={NOAH_C.info} strokeWidth="1.5"
            strokeDasharray="8,4" opacity={0.7}/>
          {/* Label baseline pob */}
          {basePobPts[1] && (
            <g transform={`translate(${basePobPts[1].sx+2},${basePobPts[1].sy-6})`}>
              <foreignObject width="14" height="14"><Zap size={11} color={NOAH_C.info}/></foreignObject>
              <text x={15} y={11} fontSize="10" fill={NOAH_C.info} opacity={0.8}>{baselinePob.toFixed(0)}</text>
            </g>
          )}

          {/* Baseline personal */}
          <path d={pathPerso} fill="none" stroke={NOAH_C.warning} strokeWidth="1.5"
            strokeDasharray="5,3" opacity={0.8}/>
          {basePersoPts[1] && (
            <g transform={`translate(${basePersoPts[1].sx+2},${basePersoPts[1].sy-6})`}>
              <foreignObject width="14" height="14"><User size={11} color={NOAH_C.warning}/></foreignObject>
              <text x={15} y={11} fontSize="10" fill={NOAH_C.warning} opacity={0.9}>{baselinePerso.toFixed(0)}</text>
            </g>
          )}

          {/* Curva principal — segmentos coloreados por nivel */}
          {screenPts.slice(1).map((sp,i)=>{
            const prev = screenPts[i]
            const color = NIVEL_COLOR[sp.nivel] || '#6B7280'
            return <line key={i}
              x1={prev.sx} y1={prev.sy} x2={sp.sx} y2={sp.sy}
              stroke={color} strokeWidth="2.5" opacity={0.9}
              strokeLinecap="round"/>
          })}

          {/* Puntos en la curva */}
          {screenPts.map((sp,i)=>(
            <circle key={i} cx={sp.sx} cy={sp.sy}
              r={hover===i?6:2.5}
              fill={NIVEL_COLOR[sp.nivel]||'#6B7280'}
              stroke={hover===i?(isDark?'white':'#1E293B'):'none'}
              strokeWidth="1.5"
              style={{cursor:'pointer'}}
              onMouseEnter={()=>setHover(i)}
              onMouseLeave={()=>setHover(null)}
            />
          ))}

          {/* Iconos eje Y */}
          {yAxisPts.map(({yi,icon:AxisIcon,label,color})=>{
            const p = toScreen(-2, yi, 0)
            return (
              <g key={label}>
                <foreignObject x={p.sx-15} y={p.sy-7} width="14" height="14">
                  <AxisIcon size={12} color={color}/>
                </foreignObject>
                <text x={p.sx+2} y={p.sy+5} fontSize="9" fill={color} opacity={0.7}>{yi.toFixed(0)}</text>
              </g>
            )
          })}

          {/* Tooltip hover */}
          {hoverPt && hover !== null && (
            <g>
              <rect x={Math.min(hoverPt.sx+10,W-140)} y={hoverPt.sy-60}
                width={130} height={70} rx={8}
                fill={isDark?'rgba(15,15,26,0.95)':'rgba(255,255,255,0.97)'}
                stroke={NIVEL_COLOR[hoverPt.nivel]||'#6B7280'} strokeWidth="1.5"/>
              <text x={Math.min(hoverPt.sx+16,W-134)} y={hoverPt.sy-44}
                fontSize="9" fill={txt2}>{hoverPt.fecha}</text>
              <text x={Math.min(hoverPt.sx+16,W-134)} y={hoverPt.sy-30}
                fontSize="12" fontWeight="700" fill={NIVEL_COLOR[hoverPt.nivel]}>
                HANNA {hoverPt.hanna?.toFixed(0)} — {hoverPt.nivel}
              </text>
              <text x={Math.min(hoverPt.sx+16,W-134)} y={hoverPt.sy-16}
                fontSize="10" fill={txt2}>
                Stress: {hoverPt.stress?.toFixed(0)||'--'}
              </text>
              {/* Indicador zona */}
              <text x={Math.min(hoverPt.sx+16,W-134)} y={hoverPt.sy-3}
                fontSize="10" fill={
                  (hoverPt.hanna||0) >= baselinePob ? NOAH_C.success :
                  (hoverPt.hanna||0) >= baselinePerso ? NOAH_C.warning : NOAH_C.danger
                } fontWeight="600">
                {(hoverPt.hanna||0) >= baselinePob ? '▲ Sobre referencia' :
                 (hoverPt.hanna||0) >= baselinePerso ? '◆ En tu baseline' : '▼ Bajo tu baseline'}
              </text>
            </g>
          )}

          {/* Eje tiempo — etiquetas */}
          {pts.filter((_,i)=>i===0||i===Math.floor(n/2)||i===n-1).map((p,i)=>{
            const idx = i===0?0:i===1?Math.floor(n/2):n-1
            const sp = toScreen(idx, 0, 0)
            return (
              <text key={i} x={sp.sx} y={sp.sy+14} textAnchor="middle"
                fontSize="9" fill={txt2}>{pts[idx]?.fecha?.slice(5)||''}</text>
            )
          })}

          {/* Label rotación */}
          <text x={W-8} y={16} textAnchor="end" fontSize="9" fill={txt2} opacity={0.5}>
            ↔ {rotY.toFixed(0)}°
          </text>
        </svg>
      </div>

      {/* Leyenda niveles */}
      <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
        {Object.entries(NIVEL_COLOR).map(([nivel,color])=>(
          <div key={nivel} style={{display:'flex',alignItems:'center',gap:5}}>
            <div style={{width:10,height:10,borderRadius:'50%',background:color}}/>
            <span style={{fontSize:10,color:txt2}}>{nivel}</span>
          </div>
        ))}
        <div style={{fontSize:10,color:txt2,marginLeft:8,opacity:0.6}}>
          · Eje Z (profundidad) = estrés fisiológico
        </div>
      </div>

      {/* Interpretación */}
      <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
        {[
          {icon:BatteryFull,label:'Sobre referencia poblacional',desc:'Vitalidad óptima',color:NOAH_C.success},
          {icon:Zap,label:'En línea con referencia',desc:'Nivel saludable normal',color:NOAH_C.info},
          {icon:User,label:'En tu baseline personal',desc:'Tu estado típico',color:NOAH_C.warning},
          {icon:BatteryLow,label:'Bajo tu baseline',desc:'Riesgo de enfermedad o sobrecarga',color:NOAH_C.danger},
        ].map(({icon:Icon,label,desc,color})=>(
          <div key={label} style={{display:'flex',gap:8,alignItems:'flex-start',
            padding:'8px 12px',borderRadius:8,background:`${color}10`,
            border:`1px solid ${color}25`,flex:'1 1 180px'}}>
            <Icon size={16} color={color} style={{flexShrink:0,marginTop:1}}/>
            <div>
              <div style={{fontSize:11,fontWeight:600,color}}>{label}</div>
              <div style={{fontSize:10,color:txt2}}>{desc}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}


function PeriodizacionChart({ id }) {
  const [data, setData] = useState(null)
  useEffect(() => {
    if (!id) return
    authFetch(`${API}/atletas/${id}/periodizacion`)
      .then(r => r.json()).then(r => setData(r.data)).catch(() => {})
  }, [id])
  if (!data) return <div style={{textAlign:'center',padding:32,color:NOAH_C.ink4,fontSize:13}}>Cargando...</div>
  const COLORES = {'A':NOAH_C.ctl,'T':NOAH_C.warning,'R':NOAH_C.danger,'TAPER':NOAH_C.success}
  const LABELS = {'A':'Acumulación','T':'Transformación','R':'Realización','TAPER':'Taper'}
  const hist = data?.historico || []
  const proy = data?.proyectado || []
  const todos = [...hist,...proy]
  if (!todos.length) return <div style={{padding:20,color:NOAH_C.ink4}}>Sin datos de planificación aún</div>
  const ctls = todos.map(p=>p.ctl)
  const minC = Math.max(0,Math.min(...ctls)-5), maxC = Math.max(...ctls)+10
  const W=680,H=220,PT=24,PR=20,PB=30,PL=44
  const iW=W-PL-PR, iH=H-PT-PB
  const xs = i => PL+(i/Math.max(todos.length-1,1))*iW
  const ys = v => PT+iH-((v-minC)/(maxC-minC||1))*iH
  // Usar fases del endpoint si están disponibles
  const fasesData = data?.fases || []
  const bandas = fasesData.length > 0
    ? fasesData.map(f => {
        const iS = todos.findIndex(p => p.fecha >= f.desde)
        const iE = todos.reduce((last, p, i) => p.fecha <= f.hasta ? i : last, iS)
        return { fase: f.fase, xS: Math.max(0,iS), xE: Math.max(0,iE), color: f.color }
      }).filter(b => b.xS >= 0)
    : (() => {
        const bs=[];let cur=null
        proy.forEach((p,i)=>{const xi=hist.length+i;if(!cur||cur.fase!==p.fase){if(cur)bs.push(cur);cur={fase:p.fase,xS:xi,xE:xi}}else{cur.xE=xi}});if(cur)bs.push(cur)
        return bs
      })()
  const pH = hist.map((p,i)=>`${i===0?"M":"L"}${xs(i).toFixed(1)},${ys(p.ctl).toFixed(1)}`).join(" ")
  const pP = proy.map((p,i)=>{const xi=hist.length+i;return `${i===0?"M":"L"}${xs(xi).toFixed(1)},${ys(p.ctl).toFixed(1)}`}).join(" ")
  const xU = hist.length>0?xs(hist.length-1):PL
  const yO = ys(data.ctl_objetivo)
  return (
    <div style={{display:"flex",flexDirection:"column",gap:12}}>
      <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
        {["A","T","R","TAPER"].map(f=>(
          <div key={f} style={{display:"flex",alignItems:"center",gap:5}}>
            <div style={{width:12,height:12,borderRadius:3,background:COLORES[f]}}/>
            <span style={{fontSize:11,color:NOAH_C.ink3}}>{LABELS[f]}</span>
          </div>
        ))}
      </div>
      <div style={{overflowX:"auto"}}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{display:"block",maxWidth:"100%"}}>
          {bandas.map((b,i)=>(
            <rect key={i} x={xs(b.xS)} y={PT} width={Math.max(2,xs(b.xE)-xs(b.xS))} height={iH} fill={b.color||COLORES[b.fase]||'#888'} opacity={0.15}/>
          ))}
          {bandas.map((b,i)=>(
            <text key={i} x={(xs(b.xS)+xs(b.xE))/2} y={PT+13} textAnchor="middle" fontSize="11" fill={b.color||COLORES[b.fase]||'#888'} fontWeight="800">{b.fase}</text>
          ))}
          <line x1={PL} y1={yO} x2={W-PR} y2={yO} stroke="#555" strokeWidth="1" strokeDasharray="4,3"/>
          <text x={W-PR-2} y={yO-4} textAnchor="end" fontSize="9" fill="#555">CTL obj {data.ctl_objetivo}</text>
          <line x1={xU} y1={PT} x2={xU} y2={PT+iH} stroke="rgba(255,255,255,0.2)" strokeWidth="1" strokeDasharray="3,3"/>
          <text x={xU+3} y={PT+10} fontSize="9" fill="rgba(255,255,255,0.35)">hoy</text>
          <line x1={xs(todos.length-1)} y1={PT} x2={xs(todos.length-1)} y2={PT+iH} stroke="#10B981" strokeWidth="1.5" opacity={0.8}/>
          <text x={xs(todos.length-1)-3} y={PT+11} textAnchor="end" fontSize="10" fill="#10B981" fontWeight="700">carrera</text>
          {hist.length>1&&<path d={pH} fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="2"/>}
          {proy.length>1&&<path d={pP} fill="none" stroke="white" strokeWidth="2.5" opacity={0.9}/>}
          {hist.length>0&&<circle cx={xs(hist.length-1)} cy={ys(hist[hist.length-1]?.ctl||0)} r={5} fill="#8B5CF6" stroke="white" strokeWidth="2"/>}
          {[minC,Math.round((minC+maxC)/2),maxC].map(v=>(
            <text key={v} x={PL-5} y={ys(v)+4} textAnchor="end" fontSize="9" fill="#666">{Math.round(v)}</text>
          ))}
        </svg>
      </div>
      <div style={{display:"flex",gap:16,flexWrap:"wrap",fontSize:12,color:NOAH_C.ink3}}>
        <span>carrera: <b style={{color:NOAH_C.ink}}>{data.carrera_nombre}</b> {data.carrera_fecha}</span>
        <span>CTL: <b style={{color:NOAH_C.ink}}>{data.ctl_actual}</b> → <b style={{color:NOAH_C.ink}}>{data.ctl_objetivo}</b></span>
        <span>Taper: <b style={{color:"#10B981"}}>-{data.taper_reduccion_pct}%</b></span>
      </div>
    </div>
  )
}



// ══════════════════════════════════════════════════════════════════════════════
// CalendarioMensual — vista mensual estilo Garmin
// ══════════════════════════════════════════════════════════════════════════════
function CalendarioMensual({ atletaId, presc, dark = true }) {
  const hoy = hoyKey()
  const [mesOffset, setMesOffset] = useState(0)
  const [actsMes, setActsMes]     = useState({})
  const [cargando, setCargando]   = useState(false)
  const [diaDetalle, setDiaDetalle] = useState(null)
  const [actExpandida, setActExpandida] = useState(null)

  const fechaRef  = new Date(); fechaRef.setDate(1); fechaRef.setMonth(fechaRef.getMonth() + mesOffset)
  const anio      = fechaRef.getFullYear()
  const mes       = fechaRef.getMonth()
  const primerDia = new Date(anio, mes, 1)
  const ultimoDia = new Date(anio, mes + 1, 0)
  const nombreMes = primerDia.toLocaleDateString('es-AR', { month:'long', year:'numeric' })

  useEffect(() => {
    if (!atletaId) return
    setCargando(true); setActsMes({})
    const desde = primerDia.toISOString().slice(0, 10)
    const hasta  = ultimoDia.toISOString().slice(0, 10)
    authFetch(`${API}/atletas/${atletaId}/actividades_rango?desde=${desde}&hasta=${hasta}`)
      .then(r => r.json())
      .then(r => { setActsMes(r.data?.actividades || {}); setCargando(false) })
      .catch(() => { setActsMes({}); setCargando(false) })
  }, [atletaId, mesOffset])

  const [prescInt, setPrescInt] = useState(null)
  useEffect(() => {
    if (presc || !atletaId) return
    axios.get(`${API}/atletas/${atletaId}/prescripcion`).then(r=>setPrescInt(r.data.data)).catch(()=>{})
  }, [atletaId, presc])
  const prescUse = presc || prescInt
  const SC = { running: '#E65B45', cycling: '#78866B', swimming: '#4F8CC9' }
  const CAL_INK = '#292D29', CAL_AZUL = '#4F8CC9'
  const DIAS = ['D','L','M','M','J','V','S']

  const dow = (f) => new Date(f+'T12:00:00').getDay()
  const offset = dow(`${anio}-${String(mes+1).padStart(2,'0')}-01`)
  const celdas = Math.ceil((offset + ultimoDia.getDate())/7)*7
  const grilla = Array.from({length:celdas}, (_,i) => {
    const d = i - offset + 1
    return (d<1||d>ultimoDia.getDate()) ? null :
      `${anio}-${String(mes+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`
  })
  const semanas = Array.from({length:grilla.length/7}, (_,i) => grilla.slice(i*7,i*7+7))

  return (
    <div style={{ background:NOAH.surface, border:`1px solid ${NOAH.border}`, borderRadius:16, boxShadow:NOAH.shadow, overflow:'hidden', fontFamily:FONT.base }}>

      {/* Header */}
      <div style={{ display:'flex', alignItems:'center', padding:'14px 16px', gap:12 }}>
        <button onClick={() => setMesOffset(m => m-1)} style={{
          background:'transparent', border:'none', color:CAL_AZUL, fontSize:18, cursor:'pointer', padding:'4px 8px',
        }}>‹</button>
        <div style={{ flex:1, textAlign:'center', fontSize:15, fontWeight:800, color:CAL_INK,
          textTransform:'capitalize' }}>{nombreMes}</div>
        <button onClick={() => setMesOffset(m => m+1)} style={{
          background:'transparent', border:'none', color:CAL_AZUL, fontSize:18, cursor:'pointer', padding:'4px 8px',
        }}>›</button>
      </div>

      {/* Días de la semana */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', padding:'0 8px 6px' }}>
        {DIAS.map((d,i) => (
          <div key={i} style={{ textAlign:'center', fontSize:11, fontWeight:700,
            color:'rgba(41,45,41,0.4)', padding:'2px 0' }}>{d}</div>
        ))}
      </div>

      {cargando && <div style={{ padding:30, textAlign:'center', color:'rgba(41,45,41,0.35)', fontSize:12 }}>Cargando...</div>}

      {/* Semanas */}
      {!cargando && semanas.map((sem, si) => (
        <div key={si} style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', padding:'0 4px', gap:2 }}>
          {sem.map((fecha, di) => {
            if (!fecha) return <div key={di} />
            const acts   = actsMes[fecha] || []
            const esHoy  = fecha === hoy
            const selec  = diaDetalle === fecha
            const num    = new Date(fecha+'T12:00:00').getDate()

            // Agrupar actividades por deporte
            const deportes = {}
            acts.forEach(a => {
              const sp = a.sport || 'other'
              if (!deportes[sp]) deportes[sp] = { tss: 0, dur: 0, n: 0 }
              deportes[sp].tss += (a.tss_total || 0)
              deportes[sp].dur += (a.duration_min || 0)
              deportes[sp].n++
            })

            return (
              <div key={di} onClick={() => setDiaDetalle(selec ? null : fecha)} style={{
                minHeight: 72, padding:'4px 3px', borderRadius:10, cursor:'pointer',
                background: selec ? 'rgba(79,140,201,0.14)' : esHoy ? 'rgba(79,140,201,0.07)' : 'rgba(41,45,41,0.03)',
                border: esHoy ? '1px solid rgba(79,140,201,0.45)' : selec ? '1px solid rgba(79,140,201,0.35)' : '1px solid rgba(41,45,41,0.06)',
                transition: 'all 0.15s',
              }}>
                {/* Número del día */}
                <div style={{ fontSize:12, fontWeight: esHoy ? 800 : 600, marginBottom:4,
                  color: esHoy ? CAL_AZUL : fecha > hoy ? 'rgba(41,45,41,0.3)' : 'rgba(41,45,41,0.75)',
                  textAlign:'center',
                }}>{num}</div>

                {/* Barras de actividades por deporte (estilo Garmin) */}
                <div style={{ display:'flex', flexDirection:'column', gap:2 }}>
                  {Object.entries(deportes).map(([sp, data]) => {
                    const color = SC[sp] || '#78866B'
                    const intense = data.tss > 60
                    return (
                      <div key={sp} style={{
                        height: intense ? 6 : 4,
                        borderRadius: 2,
                        background: color,
                        opacity: intense ? 0.95 : 0.55,
                        boxShadow: intense ? `0 0 4px ${color}55` : 'none',
                      }} />
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      ))}

      {/* Detalle día */}
      {diaDetalle && (() => {
        const acts = actsMes[diaDetalle] || []
        const sesiones = prescUse?.prescripcion?.sesiones || []
        const pres = sesiones.filter(s => getDiaKey(s.fecha) === diaDetalle)
        const label = new Date(diaDetalle+'T12:00:00').toLocaleDateString('es-AR', {weekday:'long', day:'numeric', month:'long'})

        return (
          <div style={{ margin:'4px 10px 10px', padding:'12px 14px', borderRadius:12,
            background:'rgba(243,240,232,0.7)', border:'1px solid rgba(41,45,41,0.08)' }}>
            <div style={{ fontSize:12, fontWeight:800, color:CAL_AZUL,
              marginBottom:10, textTransform:'capitalize' }}>{label}</div>

            {acts.length === 0 && pres.length === 0 && (
              <div style={{ fontSize:12, color:'rgba(41,45,41,0.4)' }}>Sin actividad</div>
            )}

            {acts.map((a, i) => {
              const col = SC[a.sport] || '#78866B'
              const dk = (a.distance_km > 500 ? a.distance_km/1000 : a.distance_km)?.toFixed(1)
              const sid = a.sesion_id || a.id
              const abierta = actExpandida === sid
              return (
                <div key={i}>
                  <div onClick={() => setActExpandida(abierta ? null : sid)}
                    style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 0', cursor:'pointer',
                    borderBottom: i < acts.length-1 ? '1px solid rgba(41,45,41,0.07)' : 'none' }}>
                    <div style={{ width:4, height:28, borderRadius:2, background:col }} />
                    <div style={{ flex:1 }}>
                      <div style={{ fontSize:12, fontWeight:700, color:CAL_INK, display:'flex', alignItems:'center', gap:6 }}>
                        <SportIcon sport={a.sport} size={13} color={col} />
                        {a.sport === 'running' ? 'Run' : a.sport === 'cycling' ? 'Bike' : 'Swim'}
                      </div>
                      <div style={{ fontSize:10, color:'rgba(41,45,41,0.5)', marginTop:2 }}>
                      {Math.round(a.duration_min || 0)}min · {dk}km · TSS {Math.round(a.tss_total || 0)}
                      </div>
                    </div>
                    <ChevronDown size={16} color="rgba(41,45,41,0.3)"
                      style={{ transform: abierta ? 'rotate(180deg)' : 'none', transition:'transform 0.2s' }} />
                  </div>
                  {abierta && (
                    <div style={{ padding:'8px 0 12px' }}>
                      <GraficoActividad act={a} laps={a.laps} sport={a.sport}
                        sesionId={sid} atletaId={atletaId} lthr={162} />
                    </div>
                  )}
                </div>
              )
            })}

            {pres.filter(s => !acts.some(a => a.sport === s.sport)).map((s, i) => (
              <div key={i} style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 0', opacity:0.65 }}>
                <div style={{ width:4, height:28, borderRadius:2, background:SC[s.sport]||'#78866B', opacity:0.5 }} />
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:'rgba(41,45,41,0.55)' }}>
                    {s.nombre || s.sport}
                  </div>
                  <div style={{ fontSize:10, color:'rgba(41,45,41,0.4)' }}>Planificado · {Math.round(s.duracion)}min</div>
                </div>
              </div>
            ))}
          </div>
        )
      })()}
    </div>
  )
}


// ── PMC del atleta — estilo 2026, con carreras integradas ────────────────────
function ModeloBanisterAtleta({ atletaId }) {
  const [data, setData]       = useState(null)
  const [carreras, setCarreras] = useState([])
  const [deporte, setDeporte] = useState('todos')
  const [hover, setHover]     = useState(null)
  const svgRef                = useRef(null)
  const deporteTouchRef        = useRef(null)

  useEffect(() => {
    if (!atletaId) return
    authFetch(`${API}/atletas/${atletaId}/fases`)
      .then(r => r.json()).then(r => {
        setData(r.data)
        if (r.data?.carreras) setCarreras(r.data.carreras)
      }).catch(() => {})
    authFetch(`${API}/atletas/${atletaId}/carreras`)
      .then(r => r.json()).then(r => setCarreras(prev =>
        r.data?.carreras?.length ? r.data.carreras : prev
      )).catch(() => {})
  }, [atletaId])

  if (!data) return (
    <div style={{padding:32,textAlign:'center',color:'rgba(255,255,255,0.3)',fontSize:13}}>
      Calculando proyección...
    </div>
  )

  const deportes = Object.keys(data.deportes || {})
  const esTodos  = deporte === 'todos'
  // En modo "todos" se usa como serie base el deporte con más histórico
  // (igual criterio que el resto de fases/carreras/ejes), y además se
  // superponen las curvas de CTL de cada deporte para poder compararlas.
  const deporteBase = esTodos
    ? deportes.reduce((best, dep) => {
        const len = data.deportes?.[dep]?.hist?.length || 0
        const bestLen = data.deportes?.[best]?.hist?.length || 0
        return len > bestLen ? dep : best
      }, deportes[0])
    : deporte
  const d = data.deportes?.[deporteBase]
  if (!d) return null

  // ── Paleta brillante (prompt Parte 2) ────────────────────────────────────
  const P = {
    ctl:    '#4F8CC9',   // azul (fitness/CTL)
    atl:    '#E65B45',   // coral (fatiga/ATL)
    tsb:    '#78866B',   // salvia (forma/TSB)
    tsb_bg: 'rgba(120,134,107,0.10)',
    fases: {
      A:    'rgba(79,140,201,0.10)',   // azul
      T:    'rgba(251,191,36,0.10)',   // ámbar
      R:    'rgba(239,68,68,0.10)',    // rojo
      Taper:'rgba(16,185,129,0.10)',  // verde
      'Taper-B':'rgba(251,191,36,0.07)',
      'Taper-C':'rgba(156,163,175,0.06)',
      Recuperacion:'rgba(156,163,175,0.05)',
      Carrera:'rgba(255,255,255,0.04)',
    },
    carreras: { A:'#EF4444', B:'#F59E0B', C:'#6366F1', D:'#6B7280' },
  }

  const SPORT_C = { running:'#E65B45', cycling:'#78866B', swimming:'#4F8CC9' }
  const hist  = d.hist || [], proy = d.proy || []
  const todos = [...hist, ...proy]
  if (!todos.length) return null

  // Series CTL de cada deporte, alineadas por índice para el modo comparación.
  // Se usan tal cual vienen del backend (no se interpola ni se rellena),
  // así que si un deporte tiene menos historial su línea es más corta.
  const seriesPorDeporte = esTodos
    ? deportes.map(dep => {
        const dd = data.deportes?.[dep]
        return { dep, color: SPORT_C[dep] || P.ctl,
          hist: dd?.hist || [], proy: dd?.proy || [] }
      }).filter(s => s.hist.length + s.proy.length > 0)
    : []

  const W=680, H=280, PT=36, PB=44, PL=50, PR=32
  const iW=W-PL-PR, iH=H-PT-PB

  const ctlV = todos.map(p=>p.ctl||0)
  const atlV = todos.map(p=>p.atl||0)
  const tsbV = todos.map(p=>p.tsb||0)
  // En modo comparación, el rango Y debe cubrir también el CTL de los otros
  // deportes — si no, una curva con CTL más alto se saldría del gráfico.
  const ctlVExtra = esTodos
    ? seriesPorDeporte.flatMap(s => [...s.hist, ...s.proy].map(p => p.ctl||0))
    : []
  const maxY = Math.max(...ctlV, ...atlV, ...ctlVExtra)+12
  const minY = Math.min(...tsbV)-10
  const rY   = maxY-minY||1

  const xs = i => PL+(i/Math.max(todos.length-1,1))*iW
  const ys = v => PT+iH-((v-minY)/rY)*iH
  const y0 = ys(0)

  // Curva suavizada con bezier — xsFn permite usar una escala X distinta
  // (necesario para superponer series de otros deportes con distinta
  // cantidad de días de histórico, alineadas por fecha en vez de índice)
  const mkSmooth = (arr, key, off=0, xsFn=xs) => {
    if (arr.length < 2) return ''
    const pts = arr.map((p,i) => [xsFn(i+off), ys(p[key]||0)])
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
    for (let i=1; i<pts.length; i++) {
      const cp1x = pts[i-1][0] + (pts[i][0]-pts[i-1][0])*0.4
      const cp1y = pts[i-1][1]
      const cp2x = pts[i][0] - (pts[i][0]-pts[i-1][0])*0.4
      const cp2y = pts[i][1]
      d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${pts[i][0].toFixed(1)},${pts[i][1].toFixed(1)}`
    }
    return d
  }
  const mkArea = (arr, key, off=0) => {
    if (arr.length < 2) return ''
    const path = mkSmooth(arr, key, off)
    const lastX = xs(arr.length-1+off).toFixed(1)
    const firstX = xs(off).toFixed(1)
    return `${path} L${lastX},${y0.toFixed(1)} L${firstX},${y0.toFixed(1)} Z`
  }

  // Bandas de fases (agrupadas) — ahora recorre TODO el rango (histórico +
  // proyección), no solo el futuro. El backend ahora etiqueta cada día
  // histórico con su fase real (A/T/R/Taper) según las fechas del macrociclo
  // vigente, así que se puede ver desde cuándo se estableció el plan hasta
  // el objetivo de carrera, no solo lo que queda por venir. Los días sin
  // fase asignada (anteriores al inicio del macrociclo actual, o sin carrera
  // definida) simplemente no generan banda — quedan sin pintar.
  const bandas = []
  let cur = null
  todos.forEach((p,i) => {
    const faseRaw = p.fase
    const fase = !faseRaw ? null
               : faseRaw.startsWith('Taper') ? 'Taper'
               : faseRaw === 'Recuperacion' ? 'Recuperacion'
               : faseRaw === 'Carrera' ? 'Carrera'
               : faseRaw
    if (fase == null) {
      if (cur) { bandas.push(cur); cur = null }
      return
    }
    if (!cur || cur.fase !== fase) {
      if (cur) bandas.push(cur)
      cur = {fase, xS: i, xE: i}
    } else { cur.xE = i }
  })
  if (cur) bandas.push(cur)

  const step   = (maxY-minY)>80?20:(maxY-minY)>40?10:5
  const yTicks = []
  for(let v=Math.ceil(minY/step)*step; v<=maxY; v+=step) yTicks.push(v)

  const xLabels = todos.reduce((acc,p,i) => {
    if(i%Math.max(1,Math.floor(todos.length/8))===0) acc.push({i, label:(p.f||'').slice(5)})
    return acc
  },[])

  const handleMouse = e => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    const mx  = (e.clientX-rect.left)*(W/rect.width)
    const idx = Math.max(0, Math.min(todos.length-1, Math.round((mx-PL)/iW*(todos.length-1))))
    setHover({i:idx, x:xs(idx), p:todos[idx]})
  }

  const xHoy    = xs(hist.length-1)
  const actual  = hist[hist.length-1]||{}
  const faseAct = actual.fase || proy[0]?.fase || 'A'
  const faseLabel = faseAct.startsWith('Taper')?'Taper'
    : faseAct==='R'?'Realización':faseAct==='T'?'Transformación':'Acumulación'
  const tsbCol  = (actual.tsb||0)>5?P.tsb:(actual.tsb||0)<-15?P.atl:'#FFB454'
  const sc      = esTodos ? { Icon: BarChart3 } : (SPORT[deporte]||SPORT.running)

  return (
    <div style={{
      borderRadius:0, overflow:'visible',
      background:'transparent',
    }}>
      <style>{`
        @keyframes pmc-pulse { 0%,100%{opacity:1;r:5} 50%{opacity:0.5;r:8} }
        .pmc-hoy-dot { animation: pmc-pulse 2s ease-in-out infinite; }
        @media (prefers-reduced-motion) { .pmc-hoy-dot { animation: none; } }
      `}</style>

      {/* Header glassmorphism */}
      <div style={{
        padding:'14px 20px',
        background:`linear-gradient(90deg,${SPORT_C[deporte]||P.ctl}12,transparent)`,
        backdropFilter:'blur(20px)',
        borderBottom:'1px solid rgba(255,255,255,0.07)',
        display:'flex', alignItems:'center', gap:10, flexWrap:'wrap',
      }}>
        <sc.Icon size={15} color={SPORT_C[deporte]||P.ctl} style={{flexShrink:0}}/>
        <span style={{fontSize:13,fontWeight:800,color:'rgba(255,255,255,0.92)',letterSpacing:-0.3}}>
          Performance Management Chart
        </span>
        <div style={{
          padding:'3px 10px', borderRadius:99, fontSize:10, fontWeight:700,
          background:`rgba(79,140,201,0.15)`, color:P.ctl,
          border:`1px solid rgba(79,140,201,0.3)`,
        }}>
          {faseLabel}
        </div>
      </div>

      {/* Selector de deporte — carrusel 3D: centro grande, laterales chicas/esfumadas */}
      {(() => {
        const opciones = [
          { id:'todos', label:'Todo', Icon:BarChart3, color:P.ctl },
          ...deportes.map(dep => ({
            id:dep, label:dep.charAt(0).toUpperCase()+dep.slice(1),
            Icon:(SPORT[dep]||SPORT.running).Icon, color:SPORT_C[dep]||P.ctl,
          })),
        ]
        const n = opciones.length
        const activeIdx = Math.max(0, opciones.findIndex(o => o.id === deporte))
        const goTo = (i) => setDeporte(opciones[((i%n)+n)%n].id)
        const idxPrev = (activeIdx-1+n)%n
        const idxNext = (activeIdx+1)%n

        const onTouchStart = (e) => { deporteTouchRef.current = e.touches[0].clientX }
        const onTouchEnd = (e) => {
          if (deporteTouchRef.current == null) return
          const dx = e.changedTouches[0].clientX - deporteTouchRef.current
          if (dx > 40) goTo(activeIdx-1)
          else if (dx < -40) goTo(activeIdx+1)
          deporteTouchRef.current = null
        }

        const OpCard = ({ idx, pos }) => {
          const o = opciones[idx]
          const isCenter = pos === 0
          return (
            <div
              key={o.id}
              onClick={() => !isCenter && goTo(idx)}
              onTouchStart={isCenter ? onTouchStart : undefined}
              onTouchEnd={isCenter ? onTouchEnd : undefined}
              style={{
                flexShrink:0, width:isCenter?108:72,
                padding:isCenter?'7px 14px':'6px 6px',
                borderRadius:10,
                border:`1.5px solid ${isCenter?o.color+'80':'rgba(255,255,255,0.08)'}`,
                background:isCenter?`${o.color}1E`:'transparent',
                boxShadow:isCenter?`0 6px 18px -4px ${o.color}40`:'none',
                opacity:isCenter?1:0.4, filter:isCenter?'none':'blur(0.4px)',
                transform:isCenter?'scale(1)':'scale(0.82)',
                transition:'all 0.25s cubic-bezier(.22,.68,0,1.15)',
                display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                cursor:isCenter?'default':'pointer', userSelect:'none',
                touchAction:isCenter?'pan-y':'auto',
              }}
            >
              <o.Icon size={isCenter?13:11} color={isCenter?o.color:'rgba(255,255,255,0.35)'}/>
              {isCenter && <span style={{fontSize:11,fontWeight:700,color:o.color}}>{o.label}</span>}
            </div>
          )
        }

        return (
          <div style={{ padding:'8px 10px', display:'flex', flexDirection:'column', gap:6,
            borderBottom:'1px solid rgba(255,255,255,0.05)' }}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:6, minHeight:130 }}>
              <button onClick={()=>goTo(activeIdx-1)} aria-label="Deporte anterior" style={{
                width:22, height:22, borderRadius:'50%', flexShrink:0,
                background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.12)',
                color:'rgba(255,255,255,0.5)', display:'flex', alignItems:'center', justifyContent:'center',
                cursor:'pointer',
              }}>
                <ChevronLeft size={12}/>
              </button>
              <OpCard idx={idxPrev} pos={-1}/>
              <OpCard idx={activeIdx} pos={0}/>
              <OpCard idx={idxNext} pos={1}/>
              <button onClick={()=>goTo(activeIdx+1)} aria-label="Deporte siguiente" style={{
                width:22, height:22, borderRadius:'50%', flexShrink:0,
                background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.12)',
                color:'rgba(255,255,255,0.5)', display:'flex', alignItems:'center', justifyContent:'center',
                cursor:'pointer',
              }}>
                <ChevronRight size={12}/>
              </button>
            </div>
            <div style={{display:'flex',justifyContent:'center',gap:5}}>
              {opciones.map((o,i) => (
                <button key={o.id} onClick={()=>goTo(i)} title={o.label} style={{
                  width:i===activeIdx?14:5, height:5, borderRadius:99, border:'none', cursor:'pointer',
                  background:i===activeIdx?o.color:'rgba(255,255,255,0.15)',
                  transition:'all 0.25s ease', padding:0,
                }}/>
              ))}
            </div>
          </div>
        )
      })()}

      {/* KPI cards glassmorphism — grid fijo de 3 columnas, siempre en una sola fila */}
      <div style={{padding:'10px 16px',display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:6,
        borderBottom:'1px solid rgba(255,255,255,0.05)'}}>
        {[
          {label:'CTL',sub:'Fitness',  val:actual.ctl?.toFixed(1)||'--', color:P.ctl,   icon:TrendingUp},
          {label:'ATL',sub:'Fatiga',   val:actual.atl?.toFixed(1)||'--', color:P.atl,   icon:Flame},
          {label:'TSB',sub:'Forma',    val:actual.tsb?.toFixed(1)||'--', color:tsbCol,  icon:BatteryFull},
        ].map(m=>(
          <div key={m.label} style={{
            padding:'8px 8px', borderRadius:10,
            background:'rgba(255,255,255,0.03)',
            backdropFilter:'blur(16px)',
            border:`1px solid ${m.color}25`,
            boxShadow:`0 2px 10px ${m.color}10`,
            textAlign:'center',
          }}>
            <div style={{fontSize:8,fontWeight:700,color:'rgba(255,255,255,0.35)',
              textTransform:'uppercase',letterSpacing:1,marginBottom:3,
              display:'flex',alignItems:'center',justifyContent:'center',gap:3}}>
              <m.icon size={9} color={m.color}/> {m.label}
            </div>
            <div style={{fontSize:19,fontWeight:800,color:m.color,
              fontVariantNumeric:'tabular-nums',letterSpacing:-0.5}}>
              {m.val}
            </div>
            <div style={{fontSize:8,color:'rgba(255,255,255,0.3)',marginTop:1}}>{m.sub}</div>
          </div>
        ))}
      </div>

      {/* Gráfico SVG */}
      <div style={{padding:'8px 0 0',position:'relative'}}>
        <svg ref={svgRef} width="100%" viewBox={`0 0 ${W} ${H}`}
          onMouseMove={handleMouse} onMouseLeave={()=>setHover(null)}
          style={{display:'block',cursor:'crosshair'}}>
          <defs>
            {/* Gradientes de área */}
            <linearGradient id={`gCTL_${atletaId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%"   stopColor={P.ctl} stopOpacity="0.30"/>
              <stop offset="70%"  stopColor={P.ctl} stopOpacity="0.06"/>
              <stop offset="100%" stopColor={P.ctl} stopOpacity="0.00"/>
            </linearGradient>
            <linearGradient id={`gTSBp_${atletaId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%"   stopColor={P.tsb} stopOpacity="0.25"/>
              <stop offset="100%" stopColor={P.tsb} stopOpacity="0.00"/>
            </linearGradient>
            <linearGradient id={`gTSBn_${atletaId}`} x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%"   stopColor={P.atl} stopOpacity="0.18"/>
              <stop offset="100%" stopColor={P.atl} stopOpacity="0.00"/>
            </linearGradient>
            {/* Glow filters */}
            <filter id={`glCTL_${atletaId}`} x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3" result="b"/>
              <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
            <filter id={`glTSB_${atletaId}`} x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.5" result="b"/>
              <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>

          {/* Fondo del gráfico */}
          <rect x={PL} y={PT} width={iW} height={iH}
            fill="rgba(255,255,255,0.012)" rx={4}/>

          {/* Grid horizontal */}
          {yTicks.map(v=>(
            <line key={v} x1={PL} y1={ys(v)} x2={PL+iW} y2={ys(v)}
              stroke="rgba(255,255,255,0.05)" strokeWidth="1"/>
          ))}

          {/* Zona óptima TSB */}
          <rect x={PL} y={ys(20)} width={iW} height={Math.max(0,ys(5)-ys(20))}
            fill="rgba(45,227,167,0.05)"/>
          <line x1={PL} y1={ys(20)} x2={PL+iW} y2={ys(20)}
            stroke="rgba(45,227,167,0.2)" strokeWidth="1" strokeDasharray="4,4"/>
          <line x1={PL} y1={ys(5)} x2={PL+iW} y2={ys(5)}
            stroke="rgba(45,227,167,0.12)" strokeWidth="1" strokeDasharray="4,4"/>

          {/* Línea de cero */}
          <line x1={PL} y1={y0} x2={PL+iW} y2={y0}
            stroke="rgba(255,255,255,0.12)" strokeWidth="1.5"/>

          {/* Bandas de fases — fondo muy sutil, la identificación real es la
              barra superior de color sólido + el texto, no el área completa */}
          {bandas.map((b,i) => {
            const col = P.fases[b.fase] || 'rgba(255,255,255,0.05)'
            // Color sólido fuerte para barra superior y texto — independiente
            // del alfa tenue del fondo, así no depende de reemplazos de string
            const colFuerte = {
              A:'#818CF8', T:'#FBBF24', R:'#F87171', Taper:'#34D399',
              'Taper-B':'#FBBF24', 'Taper-C':'#9CA3AF', Recuperacion:'#9CA3AF', Carrera:'#fff',
            }[b.fase] || '#9CA3AF'
            const bW  = Math.max(2, xs(b.xE)-xs(b.xS)+iW/Math.max(todos.length-1,1))
            const lbl = b.fase==='A'?'Acumulación':b.fase==='T'?'Transformación'
              :b.fase==='R'?'Realización':b.fase==='Taper'?'Taper'
              :b.fase==='Recuperacion'?'Rec.':''
            return (
              <g key={i}>
                <rect x={xs(b.xS)} y={PT} width={bW} height={iH} fill={col} rx={2}/>
                {b.fase !== 'Recuperacion' && b.fase !== 'Carrera' && (
                  <>
                    <rect x={xs(b.xS)} y={PT} width={bW} height={2.5} fill={colFuerte} opacity={0.85}/>
                    {bW > 50 && (
                      <text x={xs(b.xS)+bW/2} y={PT+14} textAnchor="middle"
                        fontSize="9" fontWeight="800" fill={colFuerte}>
                        {b.fase}
                      </text>
                    )}
                    {bW > 80 && lbl && (
                      <text x={xs(b.xS)+bW/2} y={PT+24} textAnchor="middle"
                        fontSize="7" fill={colFuerte} opacity={0.7}>
                        {lbl}
                      </text>
                    )}
                  </>
                )}
              </g>
            )
          })}

          {/* Marcadores de carreras */}
          {carreras.filter(c=>c.estado!=='cancelada').map((c,i) => {
            if (!c.fecha || !todos.length) return null
            const fechaC = new Date(c.fecha+'T00:00:00')
            const fechaI = new Date((todos[0]?.f||'')+'T00:00:00')
            const fechaF = new Date((todos[todos.length-1]?.f||'')+'T00:00:00')
            const total  = fechaF - fechaI
            if (total <= 0) return null
            const ratio  = (fechaC - fechaI) / total
            if (ratio < 0 || ratio > 1.01) return null
            const xC  = PL + ratio * iW
            const col = P.carreras[c.prioridad] || P.carreras.D
            return (
              <g key={i}>
                <line x1={xC} y1={PT} x2={xC} y2={PT+iH}
                  stroke={col} strokeWidth="1.2" strokeDasharray="3,3" opacity="0.65"/>
                {/* Chip/pill con prioridad */}
                <rect x={xC-10} y={PT-20} width={20} height={14} rx={7}
                  fill={col} opacity="0.9"/>
                <text x={xC} y={PT-10} textAnchor="middle" fontSize="8"
                  fontWeight="800" fill="white">{c.prioridad}</text>
                {/* Nombre abajo */}
                <text x={xC} y={PT+iH+12} textAnchor="middle" fontSize="6.5"
                  fill={col} opacity="0.7">
                  {(c.nombre||'').slice(0,12)}
                </text>
              </g>
            )
          })}

          {/* Áreas relleno */}
          {hist.length>1 && <path d={mkArea(hist,'ctl')}
            fill={`url(#gCTL_${atletaId})`}/>}
          {hist.length>1 && <path
            d={`${mkSmooth(hist.filter(p=>p.tsb>=0), 'tsb')} L${xs(hist.length-1)},${y0} L${xs(0)},${y0} Z`}
            fill={`url(#gTSBp_${atletaId})`}/>}

          {/* Curvas ATL — trazo sólido (sin punteado, para no confundir con CTL/TSB) */}
          {hist.length>1 && <path d={mkSmooth(hist,'atl')} fill="none"
            stroke={P.atl} strokeWidth="2.2" opacity="0.9"/>}
          {proy.length>1 && <path d={mkSmooth(proy,'atl',hist.length)} fill="none"
            stroke={P.atl} strokeWidth="1.6" opacity="0.45" strokeDasharray="4,5"/>}

          {/* Curvas CTL — la más gruesa (línea principal), glow sutil para destacar sin saturar */}
          {hist.length>1 && <path d={mkSmooth(hist,'ctl')} fill="none"
            stroke={P.ctl} strokeWidth="3" filter={`url(#glCTL_${atletaId})`}/>}
          {proy.length>1 && <path d={mkSmooth(proy,'ctl',hist.length)} fill="none"
            stroke={P.ctl} strokeWidth="2" opacity="0.55" strokeDasharray="8,4"/>}

          {/* Nota: la comparacion de CTL por deporte se saco de aca (eran 6
              lineas extra encima de las 6 ya existentes -- demasiado saturado).
              Esa vista ahora vive en el panel de Proyeccion Multideporte. */}

          {/* Curvas TSB — la más fina (línea secundaria), trazo sólido */}
          {hist.length>1 && <path d={mkSmooth(hist,'tsb')} fill="none"
            stroke={P.tsb} strokeWidth="1.8" opacity="0.95"/>}
          {proy.length>1 && <path d={mkSmooth(proy,'tsb',hist.length)} fill="none"
            stroke={P.tsb} strokeWidth="1.4" opacity="0.5" strokeDasharray="5,4"/>}

          {/* Línea y punto HOY */}
          <line x1={xHoy} y1={PT} x2={xHoy} y2={PT+iH}
            stroke="rgba(255,255,255,0.3)" strokeWidth="1.5" strokeDasharray="3,3"/>
          <circle cx={xHoy} cy={ys(actual.ctl||0)} r={5} className="pmc-hoy-dot"
            fill={P.ctl} stroke="white" strokeWidth="2.5"/>
          <text x={xHoy-5} y={PT+10} textAnchor="end" fontSize="9"
            fill="rgba(255,255,255,0.6)" fontWeight="700">HOY</text>
          <text x={xHoy+5} y={ys(actual.ctl||0)-7} textAnchor="start"
            fontSize="9" fill={P.ctl} fontWeight="700">CTL {actual.ctl?.toFixed(1)}</text>
          <circle cx={xHoy} cy={ys(actual.tsb||0)} r={4}
            fill={tsbCol} stroke="white" strokeWidth="2"/>
          <text x={xHoy+5} y={ys(actual.tsb||0)+12} textAnchor="start"
            fontSize="9" fill={tsbCol} fontWeight="700">TSB {actual.tsb?.toFixed(1)}</text>

          {/* Crosshair + tooltip hover */}
          {hover && (
            <g>
              <line x1={hover.x} y1={PT} x2={hover.x} y2={PT+iH}
                stroke="rgba(255,255,255,0.2)" strokeWidth="1"/>
              <circle cx={hover.x} cy={ys(hover.p.ctl||0)} r={4}
                fill={P.ctl} stroke="white" strokeWidth="2"/>
              <circle cx={hover.x} cy={ys(hover.p.atl||0)} r={3}
                fill={P.atl} stroke="white" strokeWidth="1.5"/>
              <circle cx={hover.x} cy={ys(hover.p.tsb||0)} r={3}
                fill={P.tsb} stroke="white" strokeWidth="1.5"/>
              {/* Tooltip glass */}
              {(() => {
                const tx = hover.x > W*0.65 ? hover.x-145 : hover.x+10
                const ty = PT+4
                const fase = hover.p.fase || ''
                const faseCol = P.fases[fase] ? fase === 'A' ? '#818CF8'
                  : fase === 'T' ? '#FCD34D' : fase === 'R' ? NOAH_C.danger
                  : fase.startsWith('Taper') ? NOAH_C.success : 'rgba(255,255,255,0.5)'
                  : 'rgba(255,255,255,0.5)'
                return (
                  <g>
                    <rect x={tx} y={ty} width={138} height={70} rx={10}
                      fill="rgba(8,9,20,0.92)" stroke="rgba(255,255,255,0.1)" strokeWidth="1"/>
                    <text x={tx+10} y={ty+14} fontSize="9" fill="rgba(255,255,255,0.4)">
                      {hover.p.f} {fase && `· ${fase}`}
                    </text>
                    <text x={tx+10} y={ty+30} fontSize="11" fontWeight="700" fill={P.ctl}>
                      CTL {hover.p.ctl?.toFixed(1)}
                    </text>
                    <text x={tx+70} y={ty+30} fontSize="11" fontWeight="700" fill={P.atl}>
                      ATL {hover.p.atl?.toFixed(1)}
                    </text>
                    <text x={tx+10} y={ty+48} fontSize="11" fontWeight="700"
                      fill={hover.p.tsb>=0?P.tsb:P.atl}>
                      TSB {hover.p.tsb?.toFixed(1)}
                    </text>
                    {hover.p.tss_p && (
                      <text x={tx+70} y={ty+48} fontSize="10" fill="rgba(255,255,255,0.4)">
                        TSS {hover.p.tss_p?.toFixed(0)}
                      </text>
                    )}
                  </g>
                )
              })()}
            </g>
          )}

          {/* Ejes */}
          {yTicks.map(v=>(
            <text key={v} x={PL-6} y={ys(v)+4} textAnchor="end"
              fontSize="9" fill="rgba(255,255,255,0.25)">{v}</text>
          ))}
          {xLabels.map(({i,label})=>(
            <text key={i} x={xs(i)} y={H-PB+14} textAnchor="middle"
              fontSize="8.5" fill="rgba(255,255,255,0.25)">{label}</text>
          ))}
        </svg>
      </div>

      {/* Leyenda */}
      <div style={{
        padding:'8px 20px 14px',
        display:'flex', gap:16, flexWrap:'wrap', alignItems:'center',
        borderTop:'1px solid rgba(255,255,255,0.05)',
      }}>
        {(esTodos
          ? seriesPorDeporte.map(s => ({
              color:s.color,
              label:`CTL ${SPORT[s.dep]?.label || s.dep}`,
              dash:false,
            }))
          : [
              {color:P.ctl,  label:'CTL — Fitness',  dash:false},
              {color:P.atl,  label:'ATL — Fatiga',   dash:true},
              {color:P.tsb,  label:'TSB — Forma',    dash:false},
              {color:'rgba(45,227,167,0.4)', label:'Zona óptima TSB', dash:true},
            ]
        ).map(l=>(
          <div key={l.label} style={{display:'flex',alignItems:'center',gap:5}}>
            <svg width={22} height={8}>
              <line x1={0} y1={4} x2={22} y2={4}
                stroke={l.color} strokeWidth={l.dash?1.5:2.5}
                strokeDasharray={l.dash?'5,3':'none'} opacity="0.9"/>
            </svg>
            <span style={{fontSize:10,color:'rgba(255,255,255,0.4)'}}>{l.label}</span>
          </div>
        ))}
        <span style={{marginLeft:'auto',fontSize:10,color:'rgba(255,255,255,0.2)'}}>
          {hist.length}d hist · {proy.length}d proy · hover para detalle
        </span>
      </div>
    </div>
  )
}




// ── SyncBar — dots de estado bio/actividad ───────────────────────────────────
function SyncBar({ syncStatus, onSyncBio, onSyncAct, bioLoading, actLoading }) {
  const bioDias = syncStatus?.bio_dias_atras
  const actDias = syncStatus?.act_dias_atras
  const Dot = ({ label, esHoy, dias, loading, onClick }) => {
    const color = esHoy ? NOAH_C.success : (dias != null && dias < 2) ? NOAH_C.warning : NOAH_C.danger
    const txt   = esHoy ? 'hoy' : dias < 999 ? `hace ${dias}d` : 'sin datos'
    return (
      <div style={{display:'flex',alignItems:'center',gap:4}}>
        <div style={{width:6,height:6,borderRadius:'50%',background:color,boxShadow:`0 0 5px ${color}`}}/>
        <span style={{fontSize:9,color:'rgba(255,255,255,0.45)'}}>{label}:</span>
        <span style={{fontSize:9,fontWeight:700,color,minWidth:44,whiteSpace:'nowrap'}}>{txt}</span>
        <button onClick={onClick} disabled={loading} style={{
          padding:'1px 6px',borderRadius:3,fontSize:8,fontWeight:700,flexShrink:0,
          border:`1px solid ${color}40`,background:`${color}12`,
          color:loading?'rgba(255,255,255,0.2)':color,
          cursor:loading?'default':'pointer',
        }}>{loading?'…':'↻'}</button>
      </div>
    )
  }
  return (
    <div style={{display:'flex',alignItems:'center',gap:12,padding:'4px 16px',
      background:'rgba(255,255,255,0.015)',
      borderBottom:'1px solid rgba(255,255,255,0.05)',flexWrap:'wrap'}}>
      <span style={{fontSize:8,color:'rgba(255,255,255,0.25)',fontWeight:600,
        textTransform:'uppercase',letterSpacing:0.8,display:'flex',alignItems:'center',gap:3}}>
        <Satellite size={9}/> sync
      </span>
      <Dot label="Bio" esHoy={syncStatus?.bio_es_hoy} dias={bioDias}
        loading={bioLoading} onClick={onSyncBio}/>
      <Dot label="Actividad" esHoy={syncStatus?.act_es_hoy} dias={actDias}
        loading={actLoading} onClick={onSyncAct}/>
    </div>
  )
}


// ── TorqueWbalBotones — análisis de ciclismo bajo demanda en el atleta ──────
function TorqueWbalBotones({ atletaId, sesionId, ftp = 200, cadenciaOptima = 85 }) {
  const [vista,      setVista]   = useState(null) // null | 'torque' | 'wbal'
  const [data,       setData]    = useState(null)
  const [cargando,   setCargando] = useState(false)

  const cargar = async () => {
    if (data) return  // ya cargado, no volver a pedir
    setCargando(true)
    try {
      const r = await authFetch(`${API}/atletas/${atletaId}/sesiones/${sesionId}/torque_wbal`)
      const d = await r.json()
      setData(d.data || d)
    } catch {}
    setCargando(false)
  }

  const toggle = (v) => {
    if (vista === v) { setVista(null); return }
    setVista(v)
    if (!data) cargar()
  }

  const Q_COLOR = { Q1:'#F97316', Q2:'#EF4444', Q3:'#22C55E', Q4:'#3B82F6' }
  const torque_umbral = Math.round((9.549 * ftp) / cadenciaOptima)
  const { samples=[], cuadrantes={}, metricas={}, curva_potencia={} } = data || {}

  const step1 = Math.max(1, Math.floor(samples.length / 1200))
  const scatterData = samples
    .filter((_,i) => i % step1 === 0 && samples[i].cadence > 0)
    .map(s => ({ x: s.cadence, y: s.torque, w: s.wbal_pct }))

  // Rango de ejes calculado a partir de los datos reales de ESTA sesión (antes
  // estaba fijo en 40-130 RPM: cualquier punto fuera de ese rango quedaba con
  // coordenadas fuera del viewBox y el SVG lo recortaba -- invisible, aunque
  // contara en el total de puntos mostrado).
  const cadMin = scatterData.length ? Math.min(...scatterData.map(d => d.x)) : 40
  const cadMax = scatterData.length ? Math.max(...scatterData.map(d => d.x)) : 130
  const cadRange = Math.max(1, cadMax - cadMin)
  const torqueMax = scatterData.length ? Math.max(...scatterData.map(d => d.y), torque_umbral * 2) : torque_umbral * 2

  const step2 = Math.max(1, Math.floor(samples.length / 350))
  const lineData = samples
    .filter((_,i) => i % step2 === 0)
    .map(s => ({ t: Math.round(s.ts_s / 60), wbal: s.wbal_pct, torque: s.torque }))

  return (
    <div style={{
      borderRadius: 22, overflow: 'hidden',
      background: 'linear-gradient(165deg, #1C211C 0%, #13160F 100%)',
      border: '1px solid rgba(255,255,255,0.08)',
      boxShadow: '0 22px 48px -18px rgba(41,45,41,0.55), inset 0 1px 0 rgba(255,255,255,0.08)',
      padding:'16px 14px 18px',
    }}>
      {/* Sin título: la isla oscura flota sola (filas de navegación compactas). */}
      <div style={{ display:'flex', flexDirection:'column', gap:6, marginBottom: vista ? 14 : 0 }}>
        {[['torque', Zap, 'Torque']].map(([v, Icon, label]) => (
          <button key={v} onClick={() => toggle(v)} style={{
            display:'flex', alignItems:'center', gap:10, width:'100%',
            padding:'10px 12px', borderRadius:12, fontSize:13, fontWeight:600,
            background: vista===v ? 'rgba(56,189,248,0.10)' : 'rgba(255,255,255,0.03)',
            border:`1px solid ${vista===v ? 'rgba(56,189,248,0.35)' : 'rgba(255,255,255,0.07)'}`,
            color: vista===v ? '#38BDF8' : 'rgba(255,255,255,0.75)',
            cursor:'pointer', transition:'all 0.15s', textAlign:'left',
          }}>
            <Icon size={15} color={vista===v ? '#38BDF8' : 'rgba(255,255,255,0.4)'}/>
            <span style={{ flex:1 }}>{cargando && !data && vista===v ? 'Calculando...' : label}</span>
            <span style={{ fontSize:10, color:'rgba(255,255,255,0.3)' }}>Ver análisis</span>
            <ChevronRight size={14} color="rgba(255,255,255,0.3)"
              style={{ transform: vista===v ? 'rotate(90deg)' : 'none', transition:'transform 0.2s' }}/>
          </button>
        ))}
      </div>

      {/* Curva de potencia + NP/Joules/VI -- siempre visible */}
      {data && (metricas?.np_watts || metricas?.trabajo_kj) && (
        <div style={{ marginBottom:14 }}>
          <div style={{ display:'flex', gap:8, marginBottom:10, flexWrap:'wrap' }}>
            {[
              { label:'NP (Potencia Normalizada)', value: metricas?.np_watts ? `${metricas.np_watts}W` : '--', color:'#3B82F6' },
              { label:'Trabajo total', value: metricas?.trabajo_kj ? `${Math.round(metricas.trabajo_kj)}kJ` : '--', color:'#F97316' },
              { label:'Variability Index', value: metricas?.variability_index ? metricas.variability_index.toFixed(2) : '--', color:'#9DB089' },
            ].map(({label,value,color}) => (
              <div key={label} style={{ flex:1, minWidth:0, background:`${color}12`, borderRadius:8,
                padding:'8px 12px', border:`1px solid ${color}25` }}>
                <div style={{ fontSize:10, color:NOAH_C.ink3 }}>{label}</div>
                <div style={{ fontSize:16, fontWeight:800, color }}>{value}</div>
              </div>
            ))}
          </div>
          <div style={{ fontSize:11, color:NOAH_C.ink3, marginBottom:6, fontWeight:600 }}>
            Curva de potencia — mejor esfuerzo sostenido
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(6,1fr)', gap:6 }}>
            {[
              ['5s', curva_potencia['5s']], ['30s', curva_potencia['30s']],
              ['1min', curva_potencia['1min']], ['3min', curva_potencia['3min']],
              ['5min', curva_potencia['5min']], ['20min', curva_potencia['20min']],
            ].map(([dur, watts]) => (
              <div key={dur} style={{ textAlign:'center', background:'rgba(255,255,255,0.04)',
                borderRadius:8, padding:'8px 4px' }}>
                <div style={{ fontSize:9, color:NOAH_C.ink3 }}>{dur}</div>
                <div style={{ fontSize:14, fontWeight:800, color:'#fff' }}>
                  {watts ? `${Math.round(watts)}W` : '--'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Gráfico de cuadrantes */}
      {vista === 'torque' && (
        <div>
          {!data && cargando && (
            <div style={{ textAlign:'center', padding:20, color:NOAH_C.ink3, fontSize:12 }}>
              Calculando Torque...
            </div>
          )}
          {data && scatterData.length === 0 && (
            <div style={{ textAlign:'center', padding:20, color:NOAH_C?.ink3 || 'rgba(255,255,255,0.4)', fontSize:12 }}>
              📡 Sin datos de cadencia para esta sesión — el sensor de cadencia
              no registró datos, así que no se puede calcular el análisis por cuadrantes.
            </div>
          )}
          {data && scatterData.length > 0 && (
            <>
              {/* Métricas rápidas */}
              <div style={{ display:'flex', gap:8, marginBottom:12, flexWrap:'wrap' }}>
                {[
                  { label:'Q2 (veneno)', value:`${cuadrantes?.Q2??'--'}%`, color:'#EF4444' },
                  { label:'NME', value:metricas?.nme?metricas.nme.toFixed(1):'--', color:'#3B82F6' },
                  { label:'CP (potencia crítica)', value:metricas?.cp_usado?`${Math.round(metricas.cp_usado)}W`:'--', color:'#F97316' },
                  { label:"W' (capacidad anaeróbica)", value:metricas?.w_prime_usado?`${Math.round(metricas.w_prime_usado/1000)}kJ`:'--', color:'#9DB089' },
                ].map(({ label, value, color }) => (
                  <div key={label} style={{ flex:1, background:`${color}12`, borderRadius:8,
                    padding:'8px 12px', border:`1px solid ${color}25` }}>
                    <div style={{ fontSize:10, color:NOAH_C.ink3 }}>{label}</div>
                    <div style={{ fontSize:18, fontWeight:800, color }}>{value}</div>
                  </div>
                ))}
              </div>
              <div style={{ fontSize:11, color:NOAH_C.ink3, marginBottom:6 }}>
                Cadencia (RPM) vs Torque (N·m) · {scatterData.length} puntos
              </div>
              <svg width="100%" viewBox="0 0 300 200" style={{ background:'rgba(255,255,255,0.02)', borderRadius:8 }}>
                {scatterData.map((d, i) => {
                  const cx = ((d.x - cadMin) / cadRange) * 280 + 10
                  const cy = 190 - (Math.min(1, d.y / torqueMax) * 180)
                  const alta_fuerza = d.y > torque_umbral
                  const alta_cad   = d.x >= cadenciaOptima
                  const q = alta_fuerza && alta_cad ? 'Q1'
                          : alta_fuerza && !alta_cad ? 'Q2'
                          : !alta_fuerza && !alta_cad ? 'Q3' : 'Q4'
                  return <circle key={i} cx={Math.max(2,Math.min(298,cx))} cy={Math.max(5,Math.min(195,cy))} r={2}
                    fill={Q_COLOR[q]} fillOpacity={0.6}/>
                })}
                {/* Líneas de referencia */}
                <line x1={((cadenciaOptima-cadMin)/cadRange)*280+10} y1="0"
                  x2={((cadenciaOptima-cadMin)/cadRange)*280+10} y2="200"
                  stroke="rgba(255,255,255,0.2)" strokeDasharray="3 3"/>
                <line x1="0" y1={190-(Math.min(1, torque_umbral/torqueMax)*180)}
                  x2="300" y2={190-(Math.min(1, torque_umbral/torqueMax)*180)}
                  stroke="rgba(255,255,255,0.2)" strokeDasharray="3 3"/>
                {/* Labels ejes */}
                <text x="5" y="10" fill="rgba(255,255,255,0.3)" fontSize="8">N·m↑</text>
                <text x="260" y="198" fill="rgba(255,255,255,0.3)" fontSize="8">RPM→</text>
                <text x="5" y="198" fill="rgba(255,255,255,0.3)" fontSize="7">{Math.round(cadMin)}</text>
                <text x="240" y="198" fill="rgba(255,255,255,0.3)" fontSize="7">{Math.round(cadMax)} rpm</text>
              </svg>
              {/* Leyenda */}
              <div style={{ display:'grid', gridTemplateColumns:'repeat(2,1fr)', gap:4, marginTop:8 }}>
                {Object.entries({Q1:'Explosivo',Q2:'⚠ Veneno triatlón',Q3:'Recuperación',Q4:'Eficiencia cardio'}).map(([q,desc]) => (
                  <div key={q} style={{ display:'flex', alignItems:'center', gap:5, fontSize:10, color:NOAH_C.ink3 }}>
                    <div style={{ width:7,height:7,borderRadius:'50%',background:Q_COLOR[q],flexShrink:0 }}/>
                    <span><b style={{color:Q_COLOR[q]}}>{q} {cuadrantes?.[q]}%</b> {desc}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Gráfico W'bal */}
      {vista === 'wbal' && (
        <div>
          {!data && cargando && (
            <div style={{ textAlign:'center', padding:20, color:NOAH_C.ink3, fontSize:12 }}>
              Calculando W'bal...
            </div>
          )}
          {data && lineData.length > 0 && (
            <>
              <div style={{ display:'flex', gap:8, marginBottom:12 }}>
                <div style={{ flex:1, background:'rgba(34,197,94,0.1)', borderRadius:8, padding:'8px 12px', border:'1px solid rgba(34,197,94,0.25)' }}>
                  <div style={{ fontSize:10, color:NOAH_C.ink3 }}>W'bal final</div>
                  <div style={{ fontSize:18, fontWeight:800, color:'#22C55E' }}>{metricas?.wbal_final_pct??'--'}%</div>
                </div>
                <div style={{ flex:1, background:'rgba(249,115,22,0.1)', borderRadius:8, padding:'8px 12px', border:'1px solid rgba(249,115,22,0.25)' }}>
                  <div style={{ fontSize:10, color:NOAH_C.ink3 }}>Vaciados críticos</div>
                  <div style={{ fontSize:18, fontWeight:800, color:'#F97316' }}>{metricas?.vaciados_criticos??'--'}</div>
                </div>
              </div>
              <div style={{ fontSize:11, color:NOAH_C.ink3, marginBottom:6 }}>
                Verde = W'bal (%) · Línea punteada = límite crítico 30%
              </div>
              <svg width="100%" viewBox="0 0 300 120" style={{ background:'rgba(255,255,255,0.02)', borderRadius:8 }}>
                {/* Zona crítica */}
                <rect x="0" y={120-(30/100*110)} width="300" height={30/100*110}
                  fill="rgba(239,68,68,0.06)"/>
                {/* Línea crítica */}
                <line x1="0" y1={120-(30/100*110)} x2="300" y2={120-(30/100*110)}
                  stroke="#EF4444" strokeOpacity={0.4} strokeDasharray="4 3"/>
                {/* W'bal path */}
                {lineData.length > 1 && (
                  <polyline
                    points={lineData.map((d, i) =>
                      `${(i / (lineData.length-1)) * 290 + 5},${120 - (Math.max(0,Math.min(100,d.wbal)) / 100) * 110}`
                    ).join(' ')}
                    fill="none" stroke="#22C55E" strokeWidth="2" strokeLinejoin="round"/>
                )}
                <text x="5" y="10" fill="rgba(255,255,255,0.3)" fontSize="8">100%</text>
                <text x="5" y={120-(30/100*110)-3} fill="#EF4444" fontSize="7" opacity="0.6">30%</text>
                <text x="5" y="118" fill="rgba(255,255,255,0.3)" fontSize="8">0%</text>
              </svg>
              {metricas?.vaciados_criticos > 0 && (
                <div style={{ marginTop:8, padding:'8px 12px', borderRadius:8,
                  background:'rgba(239,68,68,0.08)', border:'1px solid rgba(239,68,68,0.2)',
                  fontSize:11, color:'#FCA5A5', display:'flex', alignItems:'flex-start', gap:6 }}>
                  <Zap size={13} style={{flexShrink:0,marginTop:1}} /><span>{metricas.vaciados_criticos} vaciado{metricas.vaciados_criticos>1?'s':''} crítico{metricas.vaciados_criticos>1?'s':''} —
                  {cuadrantes?.Q2 > 15 ? ` Elevá la cadencia, pasaste ${cuadrantes.Q2}% en Q2.` : ' Revisá los picos de esfuerzo.'}</span>
                </div>
              )}
              {metricas?.vaciados_criticos === 0 && (
                <div style={{ marginTop:8, padding:'8px 12px', borderRadius:8,
                  background:'rgba(34,197,94,0.08)', border:'1px solid rgba(34,197,94,0.2)',
                  fontSize:11, color:'#86EFAC' }}>
                  ✓ Excelente gestión de energía — W' siempre sobre el 30%.
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}


// ── DistribucionEntrenamiento — "Distribución del entrenamiento" ────────────
// MISMA lógica y MISMOS datos que antes (tiempo real, % sobre el total y
// desglose de intensidad por deporte, sin comparación contra objetivo).
// Lo único que cambia acá es la presentación: layout horizontal centrado,
// tres módulos simétricos con glass muy sutil, colores de disciplina fijos
// e intensos, etiquetas de zona completas (Endurance / FTP / VO₂) y
// tipografía Inter con jerarquía tiempo → % → intensidad.
function DistribucionEntrenamiento({ atletaId }) {
  const [data, setData] = useState(null)
  const [dias, setDias] = useState(28)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!atletaId) return
    setLoading(true)
    authFetch(`${API}/atletas/${atletaId}/distribucion_entrenamiento?dias=${dias}`)
      .then(r => r.json())
      .then(r => { setData(r.data || null); setLoading(false) })
      .catch(() => setLoading(false))
  }, [atletaId, dias])

  if (loading && !data) return null
  if (!data || data.sin_datos) return null

  const fmtHM = (horas) => {
    const totalMin = Math.round((horas || 0) * 60)
    const hh = Math.floor(totalMin / 60)
    const mm = totalMin % 60
    if (hh <= 0) return `${mm}m`
    return `${hh}h ${String(mm).padStart(2, '0')}m`
  }

  // Mezcla un hex con blanco/negro para obtener variantes de luminosidad de
  // UN mismo color de disciplina (nunca colores nuevos por zona).
  const mixHex = (hex, target, amt) => {
    const p = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
    const [r1, g1, b1] = p(hex.replace('#', ''))
    const [r2, g2, b2] = p(target.replace('#', ''))
    const m = (a, b) => Math.round(a + (b - a) * amt)
    return `#${[m(r1, r2), m(g1, g2), m(b1, b2)].map(v => v.toString(16).padStart(2, '0')).join('')}`
  }
  const lighten = (hex, amt) => mixHex(hex, '#ffffff', amt)
  const darken  = (hex, amt) => mixHex(hex, '#000000', amt)

  // Paleta fija de disciplina (independiente de NOAH_C para no afectar el
  // resto del dashboard, que usa esos tokens en otros lados).
  const SPORT_META = {
    cycling:  { label: 'Bike', base: '#19BFFF' },
    running:  { label: 'Run',  base: '#9B6CFF' },
    swimming: { label: 'Swim', base: '#19D3AE' },
  }

  const sports = ['cycling', 'running', 'swimming']
    .map(key => ({
      key,
      label: SPORT_META[key].label,
      base:  SPORT_META[key].base,
      pct:   data.deporte?.[key]?.pct   ?? 0,
      horas: data.deporte?.[key]?.horas ?? 0,
      zonas: data.intensidad_por_deporte?.[key] ?? null,
    }))
    .filter(s => s.pct > 0 || s.horas > 0)

  if (!sports.length) return null

  // ── Microinterpretación — una sola frase, solo si aporta algo ───────────
  let frase = null
  const dominante = [...sports].sort((a, b) => b.pct - a.pct)[0]
  if (dominante && dominante.pct >= 45) {
    frase = `${dominante.label} concentra el ${dominante.pct}% de tu tiempo de entrenamiento.`
  } else {
    const altaIntensidad = sports
      .filter(s => s.zonas && s.zonas.vo2 >= 18)
      .sort((a, b) => b.zonas.vo2 - a.zonas.vo2)[0]
    if (altaIntensidad) {
      frase = `Tu ${altaIntensidad.label} acumula ${altaIntensidad.zonas.vo2}% de VO₂ en los últimos ${dias} días.`
    }
  }

  const RING = 112, CX = RING / 2, CY = RING / 2, R = 42, STROKE = 8
  const circ = 2 * Math.PI * R
  const FF = "'Inter', system-ui, -apple-system, sans-serif"

  function AnilloDeporte({ s }) {
    const z = s.zonas
    const cEnd = lighten(s.base, 0.38)
    const cFtp = s.base
    const cVo2 = darken(s.base, 0.16)
    return (
      <div style={{ position:'relative', width:RING, height:RING }}>
        <div style={{
          position:'absolute', inset:8, borderRadius:'50%',
          background:`radial-gradient(circle, ${s.base}35 0%, transparent 72%)`,
          filter:'blur(9px)', pointerEvents:'none',
        }} />
        <svg viewBox={`0 0 ${RING} ${RING}`} style={{ width:RING, height:RING, position:'relative' }}>
          <circle cx={CX} cy={CY} r={R} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={STROKE} />
          {z ? (() => {
            const eF = (z.endurance || 0) / 100
            const tF = (z.threshold || 0) / 100
            const vF = (z.vo2 || 0) / 100
            const seg = (frac, offsetFrac, color, glow) => (
              <circle cx={CX} cy={CY} r={R} fill="none"
                stroke={color} strokeWidth={STROKE} strokeLinecap="butt"
                strokeDasharray={`${frac * circ} ${circ}`}
                strokeDashoffset={-(offsetFrac * circ)}
                transform={`rotate(-90 ${CX} ${CY})`}
                style={{
                  transition:'stroke-dasharray 0.6s cubic-bezier(.4,0,.2,1), stroke-dashoffset 0.6s cubic-bezier(.4,0,.2,1)',
                  filter: glow ? `drop-shadow(0 0 4px ${color}90)` : 'none',
                }} />
            )
            return (
              <>
                {seg(eF, 0, cEnd, false)}
                {seg(tF, eF, cFtp, false)}
                {seg(vF, eF + tF, cVo2, true)}
              </>
            )
          })() : (
            <circle cx={CX} cy={CY} r={R} fill="none" stroke={`${s.base}45`} strokeWidth={STROKE} />
          )}
        </svg>
        <div style={{
          position:'absolute', inset:0, display:'flex', flexDirection:'column',
          alignItems:'center', justifyContent:'center', pointerEvents:'none', fontFamily:FF,
        }}>
          <span style={{ fontSize:17, fontWeight:600, letterSpacing:'-0.02em', color:'#fff', lineHeight:1.1 }}>
            {fmtHM(s.horas)}
          </span>
          <span style={{ fontSize:11.5, fontWeight:500, letterSpacing:'0.02em', color:'rgba(255,255,255,0.5)', marginTop:3 }}>
            {s.pct}%
          </span>
        </div>
      </div>
    )
  }

  function FilaZona({ label, val, color }) {
    if (val == null) return null
    return (
      <div style={{ width:'100%' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', fontFamily:FF }}>
          <span style={{ fontSize:11.5, fontWeight:500, letterSpacing:'0.02em', color:'rgba(255,255,255,0.58)' }}>{label}</span>
          <span style={{ fontSize:12, fontWeight:600, letterSpacing:'-0.01em', color:'rgba(255,255,255,0.92)' }}>{val}%</span>
        </div>
        <div style={{ width:'100%', height:3, borderRadius:2, background:'rgba(255,255,255,0.07)', marginTop:4, overflow:'hidden' }}>
          <div style={{
            width:`${Math.max(0, Math.min(100, val))}%`, height:'100%', borderRadius:2, background:color,
            transition:'width 0.6s cubic-bezier(.4,0,.2,1)',
          }} />
        </div>
      </div>
    )
  }

  return (
    <div style={{ padding:'8px 16px 12px', fontFamily:FF }}>
      <div style={{ maxWidth:1040, margin:'0 auto' }}>
        {/* Header */}
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', marginBottom:16, padding:'0 4px' }}>
          <span style={{ fontSize:11.5, fontWeight:600, color:'rgba(255,255,255,0.4)',
            letterSpacing:'0.08em', textTransform:'uppercase' }}>Distribución del entrenamiento</span>
          <div style={{ display:'flex', gap:12, fontSize:11.5, fontWeight:600 }}>
            {[7, 28, 42].map(d => (
              <span key={d} onClick={() => setDias(d)} style={{
                cursor:'pointer', color: dias === d ? '#fff' : 'rgba(255,255,255,0.3)',
                transition:'color 0.25s ease',
              }}>{d}d</span>
            ))}
          </div>
        </div>

        {/* Tres módulos: flex-wrap centrado (no grid). Cada módulo tiene
            ancho fijo, así en desktop entran los 3 en una fila centrada, y
            si el ancho no alcanza (mobile) se arma automáticamente 2
            arriba + 1 abajo -ambas filas centradas-, o 1 sola centrada si
            solo hay un deporte con datos. */}
        <div style={{
          display:'flex', flexWrap:'wrap', justifyContent:'center', alignItems:'flex-start',
          gap:'20px 16px',
        }}>
          {sports.map((s, idx) => (
            <div key={s.key} className="noah-distrib-mod" style={{
              width:160, flexShrink:0, flexGrow:0, display:'flex', flexDirection:'column', alignItems:'center',
              gap:12, padding:'18px 14px 16px', borderRadius:22,
              background:'rgba(255,255,255,0.03)', border:'1px solid rgba(255,255,255,0.07)',
              backdropFilter:'blur(20px)', WebkitBackdropFilter:'blur(20px)',
              boxShadow:'inset 0 1px 0 rgba(255,255,255,0.04)',
              animation:`noah-distrib-in 0.5s cubic-bezier(.4,0,.2,1) both`,
              animationDelay:`${idx * 70}ms`,
            }}>
              <span style={{ fontSize:12.5, fontWeight:600, letterSpacing:'0.04em',
                color:s.base, textTransform:'uppercase' }}>{s.label}</span>

              <AnilloDeporte s={s} />

              <div style={{ display:'flex', flexDirection:'column', gap:8, width:'100%', marginTop:2 }}>
                {s.zonas ? (
                  <>
                    <FilaZona label="Endurance" val={s.zonas.endurance} color={lighten(s.base, 0.38)} />
                    <FilaZona label="FTP"       val={s.zonas.threshold} color={s.base} />
                    <FilaZona label="VO₂"       val={s.zonas.vo2}       color={darken(s.base, 0.16)} />
                  </>
                ) : (
                  <span style={{ fontSize:11, color:'rgba(255,255,255,0.32)', textAlign:'center' }}>
                    Sin datos de zona
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Microinterpretación */}
        {frase && (
          <div style={{ marginTop:16, padding:'0 4px', fontSize:11.5, color:'rgba(255,255,255,0.42)', lineHeight:1.4 }}>
            {frase}
          </div>
        )}
      </div>

      <style>{`
        @keyframes noah-distrib-in { from { opacity:0; transform:translateY(6px) scale(0.98); } to { opacity:1; transform:translateY(0) scale(1); } }
        .noah-distrib-mod { transition: box-shadow 0.3s ease, transform 0.3s ease, background 0.3s ease; }
        .noah-distrib-mod:hover { background: rgba(255,255,255,0.045); box-shadow: 0 0 0 1px rgba(255,255,255,0.05), 0 8px 24px -8px rgba(0,0,0,0.35); transform: translateY(-1px); }
      `}</style>
    </div>
  )
}


// ══════════════════════════════════════════════════════════════════════════════
// PANTALLAS OPCIÓN 1 — Entreno (Mi Sesión) + grupos con sub-tabs.
// Solo presentación. Reutiliza los gráficos científicos existentes (streams,
// mapa, reserva energética, torque) INTACTOS, enmarcados en tarjetas marfil —
// cero riesgo de perder función. Nada de lógica ni datos se modifica.
// ══════════════════════════════════════════════════════════════════════════════
// Vidrio esmerilado real: superficie marfil translúcida + blur, para que el fondo
// con color se vea difuminado detrás. Borde claro arriba y sombra suave dan profundidad.
const o1card = (extra = {}) => ({
  background: 'linear-gradient(160deg, rgba(251,250,246,0.78), rgba(243,240,232,0.66))',
  backdropFilter: 'blur(22px) saturate(1.35)', WebkitBackdropFilter: 'blur(22px) saturate(1.35)',
  border: '1px solid rgba(255,255,255,0.55)', borderRadius: 18,
  boxShadow: '0 1px 2px rgba(41,45,41,0.04), 0 12px 30px -18px rgba(41,45,41,0.26), inset 0 1px 0 rgba(255,255,255,0.5)',
  ...extra,
})
const o1eyebrow = { fontFamily: FONT.base, fontSize: 10.5, fontWeight: 800, letterSpacing: 1.2, textTransform: 'uppercase', color: NOAH.ink45 }
const DEP_O1 = { running: NOAH.coral, cycling: NOAH.salvia, swimming: NOAH.azul }

// ISLA OSCURA (Opción C): los gráficos científicos de Mi Sesión viven sobre un
// grafito cálido derivado del Grafito #292D29 de la paleta — marfil y grafito son
// los dos polos del MISMO sistema. Flotan como islas oscuras sobre el chrome marfil.
// Mismo estilo que GraficoActividadStreams (isla autónoma) para que todas coincidan.
const o1dark = (extra = {}) => ({
  background: 'linear-gradient(165deg, #1C211C 0%, #13160F 100%)',
  border: '1px solid rgba(255,255,255,0.08)', borderRadius: 22,
  boxShadow: '0 22px 48px -18px rgba(41,45,41,0.55), inset 0 1px 0 rgba(255,255,255,0.08)',
  overflow: 'hidden',
  ...extra,
})

function EnRediseno({ nombre, onAbrir }) {
  return (
    <div style={{ ...o1card({ padding: '38px 22px', textAlign: 'center' }) }}>
      <div style={{ width: 46, height: 46, borderRadius: 14, margin: '0 auto 14px', display: 'grid', placeItems: 'center', background: 'rgba(120,134,107,0.1)' }}>
        <Activity size={22} color={NOAH.salvia} strokeWidth={2.2} />
      </div>
      <div style={{ fontFamily: FONT.base, fontSize: 16, fontWeight: 800, color: NOAH.ink, letterSpacing: -0.3 }}>{nombre}</div>
      <div style={{ fontFamily: FONT.base, fontSize: 12.5, color: NOAH.ink45, marginTop: 6, lineHeight: 1.5 }}>
        En rediseño al nuevo estilo.<br />Mientras tanto podés abrir la versión actual.
      </div>
      {onAbrir && (
        <button onClick={onAbrir} style={{
          marginTop: 16, padding: '9px 18px', borderRadius: 999, cursor: 'pointer',
          fontFamily: FONT.base, fontSize: 12.5, fontWeight: 700, color: '#fff',
          background: NOAH.grafito, border: 'none', boxShadow: '0 6px 16px -6px rgba(41,45,41,0.4)',
        }}>Abrir versión actual →</button>
      )}
    </div>
  )
}

function MiniCalMarfil({ fechaSel, onSelect, acts7 }) {
  const hoy = hoyKey()
  const dias = []
  for (let i = 6; i >= 0; i--) dias.push(new Date(Date.now() - i * 86400000).toISOString().slice(0, 10))
  const DIAS = ['D', 'L', 'M', 'M', 'J', 'V', 'S']
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      {dias.map(d => {
        const acts = (acts7 || {})[d] || []
        const esHoy = d === hoy, esSel = d === fechaSel
        const o = new Date(d + 'T12:00:00')
        return (
          <button key={d} onClick={() => onSelect(d)} style={{
            flex: 1, borderRadius: 14, cursor: 'pointer', padding: '9px 2px', textAlign: 'center',
            background: esSel ? NOAH.grafito : NOAH.surface,
            border: `1px solid ${esSel ? NOAH.grafito : NOAH.border}`,
            boxShadow: esSel ? '0 6px 16px -6px rgba(41,45,41,0.4)' : 'none', transition: 'all .15s',
          }}>
            <div style={{ fontFamily: FONT.base, fontSize: 9.5, fontWeight: 700, letterSpacing: 0.5, color: esSel ? 'rgba(255,255,255,0.7)' : NOAH.ink45 }}>{DIAS[o.getDay()]}</div>
            <div style={{ fontFamily: FONT.mono, fontSize: 16, fontWeight: 700, marginTop: 1, color: esSel ? '#fff' : NOAH.ink }}>{o.getDate()}</div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 3, marginTop: 4, minHeight: 6 }}>
              {esHoy && !esSel && <div style={{ width: 4, height: 4, borderRadius: 9, background: NOAH.coral }} />}
              {acts.map((a, i) => <div key={i} style={{ width: 5, height: 5, borderRadius: 9, background: esSel ? 'rgba(255,255,255,0.8)' : (DEP_O1[a.sport] || NOAH.ink45) }} />)}
            </div>
          </button>
        )
      })}
    </div>
  )
}

function ActividadCardV2({ act, sesionPresc, atletaId }) {
  const sport = (act.sport || 'running').toLowerCase()
  const s = SPORT[sport] || SPORT.running
  const LTHR = sesionPresc?.lthr || (sport === 'cycling' ? 155 : 162)
  const zonas = useZonasAtletaDash(atletaId, sport)
  const cssVal = sport === 'swimming' ? zonas?.css : null
  const paceUmbralVal = sport === 'running' ? zonas?.pace_umbral : null
  const tssR = act.tss_total, tssP = sesionPresc?.tss
  const pct = tssP && tssR ? Math.round((tssR - tssP) / tssP * 100) : null
  const cumpl = !sesionPresc ? { c: NOAH.coral, t: 'Sin prescripción' }
    : pct === null ? { c: NOAH.ink45, t: 'Sin TSS' }
    : Math.abs(pct) <= 15 ? { c: NOAH.salvia, t: 'Cumplida' }
    : pct > 15 ? { c: NOAH.coral, t: `+${pct}% sobre` }
    : { c: NOAH.azul, t: `${Math.abs(pct)}% bajo` }
  const depColor = DEP_O1[sport] || NOAH.coral
  const sid = act.sesion_id || act.id

  // Lenguaje visual: cada elemento FLOTA directo sobre el fondo (como los chips
  // de fechas). Sin contenedor grande que los envuelva, sin títulos de sección.
  // Una sola capa de vidrio esmerilado por elemento.
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Chip del deporte (flotante) + estado */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: 9, padding: '7px 15px 7px 8px', borderRadius: 999,
          background: 'linear-gradient(160deg, rgba(251,250,246,0.82), rgba(243,240,232,0.70))',
          backdropFilter: 'blur(18px) saturate(1.3)', WebkitBackdropFilter: 'blur(18px) saturate(1.3)',
          border: '1px solid rgba(255,255,255,0.6)', boxShadow: '0 8px 20px -14px rgba(41,45,41,0.3)',
        }}>
          <span style={{ width: 30, height: 30, borderRadius: 9, background: `${depColor}1A`, display: 'grid', placeItems: 'center' }}>
            <s.Icon size={16} color={depColor} />
          </span>
          <span style={{ fontFamily: FONT.base, fontSize: 14.5, fontWeight: 800, color: NOAH.ink, letterSpacing: -0.2 }}>{s.label}</span>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', padding: '7px 13px', borderRadius: 999, background: `${cumpl.c}1A`, border: `1px solid ${cumpl.c}3D` }}>
          <span style={{ fontFamily: FONT.mono, fontSize: 11, fontWeight: 700, color: cumpl.c }}>{cumpl.t}</span>
        </div>
      </div>

      {/* Streams — isla oscura propia (se auto-estila), flota directo sin marco */}
      <GraficoActividad act={act} laps={act.laps || []} sport={sport} lthr={LTHR} sesionId={sid} atletaId={atletaId} css={cssVal} paceUmbral={paceUmbralVal} />

      {/* Recorrido GPS — el mapa ya trae su propia superficie, flota directo */}
      <SeccionRoute sesionId={sid} atletaId={atletaId} sport={sport} />

      {/* Reserva energética — se auto-gestiona (trigger marfil + panel oscuro propio), flota directa */}
      <EnergyReserveTimeline atletaId={atletaId} sesionId={sid} act={act} sport={sport} />

      {/* Torque / W'bal (ciclismo) — se auto-gestiona como isla oscura, flota directo */}
      {sport === 'cycling' && (
        <TorqueWbalBotones atletaId={atletaId} sesionId={sid} ftp={act.ftp || 200} cadenciaOptima={85} />
      )}
    </div>
  )
}

function SesionDelDiaV2({ atletaId, presc }) {
  const hoy = hoyKey()
  const [acts, setActs] = useState(null)
  const [acts7, setActs7] = useState({})
  const [fechaSel, setFechaSel] = useState(hoy)

  useEffect(() => {
    if (!atletaId) return
    setActs(null); setActs7({})
    const desde = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10)
    const hasta = new Date().toISOString().slice(0, 10)
    authFetch(`${API}/atletas/${atletaId}/actividades_rango?desde=${desde}&hasta=${hasta}`)
      .then(r => r.json())
      .then(r => { const map = r.data?.actividades || {}; setActs7(map); setActs(map[fechaSel] ?? map[hoy] ?? []) })
      .catch(() => { setActs7({}); setActs([]) })
  }, [atletaId]) // eslint-disable-line
  useEffect(() => { if (acts7[fechaSel] !== undefined) setActs(acts7[fechaSel]) }, [fechaSel, acts7])

  const sesiones = presc?.prescripcion?.sesiones || []
  const sesDelDia = sesiones.filter(se => getDiaKey(se.fecha) === fechaSel)
  const esHoySel = fechaSel === hoy
  const diasAtras = Math.round((new Date(hoy) - new Date(fechaSel)) / 86400000)
  const labelPresc = esHoySel ? 'Prescripción de hoy' : 'Prescripción de ese día'
  const fechaTxt = new Date(fechaSel + 'T12:00:00').toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <div style={{ ...o1eyebrow, marginBottom: 4 }}>{esHoySel ? 'Hoy' : diasAtras === 1 ? 'Ayer' : 'Día seleccionado'}</div>
        <div style={{ fontFamily: FONT.base, fontSize: 22, fontWeight: 800, color: NOAH.ink, letterSpacing: -0.6, textTransform: 'capitalize', lineHeight: 1.1 }}>{fechaTxt}</div>
      </div>

      <MiniCalMarfil fechaSel={fechaSel} onSelect={setFechaSel} acts7={acts7} />

      {acts === null && <div style={{ ...o1card({ padding: 26, textAlign: 'center' }), fontFamily: FONT.base, fontSize: 12.5, color: NOAH.ink45 }}>Cargando…</div>}

      {acts !== null && acts.length > 0 && acts.map((act, i) => (
        <ActividadCardV2 key={act.sesion_id || act.id || i} act={act} sesionPresc={sesDelDia.find(se => se.sport === act.sport) || null} atletaId={atletaId} />
      ))}

      {acts !== null && acts.length > 0 && (
        <div style={{ ...o1card({ padding: 4, overflow: 'hidden' }) }}>
          <NutricionPost atletaId={atletaId} fecha={fechaSel} proxima24h={hayExigenteManana(sesiones, fechaSel)} />
        </div>
      )}

      {acts !== null && acts.length === 0 && (
        <div style={{ ...o1card({ padding: '28px 20px', textAlign: 'center' }) }}>
          <Satellite size={26} color={NOAH.ink45} style={{ marginBottom: 8 }} />
          <div style={{ fontFamily: FONT.base, fontSize: 14, fontWeight: 700, color: NOAH.ink }}>{esHoySel ? 'Sin actividad registrada hoy' : 'Sin actividad ese día'}</div>
          <div style={{ fontFamily: FONT.base, fontSize: 12, color: NOAH.ink45, marginTop: 3 }}>Sincronizá Garmin para ver el entrenamiento.</div>
        </div>
      )}

      {sesDelDia.length > 0 && (
        <div style={{ ...o1card({ padding: '16px 12px' }) }}>
          <div style={{ ...o1eyebrow, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}><ClipboardList size={13} /> {labelPresc}</div>
          {sesDelDia.map((ses, i) => {
            const SI = (SPORT[ses.sport] || SPORT.running).Icon
            const col = DEP_O1[ses.sport] || NOAH.coral
            return (
              <div key={i} style={{ marginTop: i ? 18 : 0, paddingTop: i ? 16 : 0, borderTop: i ? `1px solid ${NOAH.border}` : 'none' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                  <div style={{ width: 34, height: 34, borderRadius: 10, background: `${col}1A`, display: 'grid', placeItems: 'center' }}><SI size={16} color={col} /></div>
                  <div>
                    <div style={{ fontFamily: FONT.base, fontSize: 15, fontWeight: 700, color: NOAH.ink }}>{ses.nombre}</div>
                    <div style={{ fontFamily: FONT.base, fontSize: 11.5, color: NOAH.ink45 }}>{Math.round(ses.duracion)}min · TSS {ses.tss}</div>
                  </div>
                </div>
                <WorkoutChart sesion={ses} atletaId={atletaId} graphBleed={12} />
              </div>
            )
          })}
        </div>
      )}

      {acts !== null && acts.length === 0 && sesDelDia.length === 0 && (
        <div style={{ ...o1card({ padding: '34px 20px', textAlign: 'center' }), fontFamily: FONT.base, fontSize: 13, color: NOAH.ink45 }}>
          Sin actividad ni sesión planificada {esHoySel ? 'para hoy' : 'para ese día'}.
        </div>
      )}
    </div>
  )
}

function GrupoEntreno({ atletaId, presc, goNav, onInicio, onAsistente, abrir }) {
  const [sub, setSub] = useState('hoy')
  const subtabs = [{ id: 'hoy', label: 'Hoy' }, { id: 'semana', label: 'Semana' }, { id: 'calendario', label: 'Calendario' }, { id: 'plan', label: 'Planificación' }]
  return (
    <PantallaNoah title="Entreno" onBack={onInicio} navActivo="entreno" onNav={goNav} onAsistente={onAsistente} subtabs={subtabs} subActivo={sub} onSub={setSub}
      foto="/assets/hero_entreno.jpg" heroEyebrow="Entrenamiento" heroTitulo="Tu sesión de hoy">
      {sub === 'hoy' && <SesionDelDiaV2 atletaId={atletaId} presc={presc} />}
      {sub === 'semana' && <SemanaSection atletaId={atletaId} />}
      {sub === 'calendario' && <CalendarioMensual atletaId={atletaId} />}
      {sub === 'plan' && (
        <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
          <div>
            <div style={{ fontSize:16, fontWeight:800, color:NOAH.ink, display:'flex', alignItems:'center', gap:8, fontFamily:FONT.base }}>
              <TrendingUp size={17} color={NOAH.coral}/> Planificación A/T/R/Taper
            </div>
            <div style={{ fontSize:13, color:NOAH.ink70, marginTop:4, fontFamily:FONT.base }}>Tu curva de CTL proyectada hacia la carrera.</div>
          </div>
          <div style={{ ...o1dark({ padding:'18px 8px' }) }}>
            <ModeloBanisterAtleta atletaId={atletaId} />
          </div>
          <div style={{ ...o1dark({ padding:'16px 14px' }) }}>
            <ProyeccionMultideporte atletaId={atletaId} />
          </div>
        </div>
      )}
    </PantallaNoah>
  )
}

function GrupoRendimiento({ atletaId, goNav, onInicio, onAsistente, abrir, initialSub }) {
  const [sub, setSub] = useState(['bio', 'metabolica', 'zonas', 'tests', 'tecnica'].includes(initialSub) ? initialSub : 'bio')
  const subtabs = [{ id: 'bio', label: 'Biomarcadores' }, { id: 'metabolica', label: 'VO2' }, { id: 'zonas', label: 'Zonas' }, { id: 'tests', label: 'Tests' }, { id: 'tecnica', label: 'Técnica' }]
  // Hero por sub-pestaña: foto propia (de nuestros assets) + título relevante.
  const HEROES = {
    bio:        { foto: '/assets/hero_analisis.jpg', eyebrow: 'Rendimiento', titulo: 'Tu estado de hoy' },
    metabolica: { foto: '/assets/hero_entreno.jpg',  eyebrow: 'Metabólico',  titulo: 'Tu VO2 y cómo asimilás' },
    zonas:      { foto: '/assets/hero_entreno.jpg',  eyebrow: 'Zonas',        titulo: 'Tus rangos de entrenamiento' },
    tests:      { foto: '/assets/hero_perfil.jpg',   eyebrow: 'Evaluaciones', titulo: 'Tests de umbral' },
    tecnica:    { foto: '/assets/hero_analisis.jpg', eyebrow: 'Técnica',      titulo: 'Tu biomecánica' },
  }
  const h = HEROES[sub] || HEROES.bio
  return (
    <PantallaNoah title="Análisis" onBack={onInicio} navActivo="analisis" onNav={goNav} onAsistente={onAsistente} subtabs={subtabs} subActivo={sub} onSub={setSub}
      foto={h.foto} heroEyebrow={h.eyebrow} heroTitulo={h.titulo}>
      {sub === 'bio' && <SeccionAnalisis atletaId={atletaId} />}
      {sub === 'metabolica' && <EficienciaMetabolica atletaId={atletaId} />}
      {sub === 'zonas' && <SeccionZonas atletaId={atletaId} />}
      {sub === 'tests' && <SeccionTests atletaId={atletaId} modoAtleta={true} />}
      {sub === 'tecnica' && <SeccionTecnica atletaId={atletaId} />}
    </PantallaNoah>
  )
}

function GrupoPerfil({ atletaId, goNav, onInicio, onAsistente, abrir, initialSub }) {
  const [sub, setSub] = useState(['perfil', 'race', 'twin'].includes(initialSub) ? initialSub : 'perfil')
  const subtabs = [{ id: 'perfil', label: 'Perfil' }, { id: 'race', label: 'Race' }, { id: 'twin', label: 'Mi Twin' }]
  const HEROES = {
    perfil: { foto: '/assets/hero_perfil.jpg',  eyebrow: 'Perfil',      titulo: 'Tu cuenta' },
    race:   { foto: '/assets/hero_entreno.jpg', eyebrow: 'Competición', titulo: 'Tus carreras' },
    twin:   { foto: '/assets/hero_analisis.jpg',eyebrow: 'Digital Twin', titulo: 'Tu gemelo de datos' },
  }
  const h = HEROES[sub] || HEROES.perfil
  return (
    <PantallaNoah title="Perfil" onBack={onInicio} navActivo="perfil" onNav={goNav} onAsistente={onAsistente} subtabs={subtabs} subActivo={sub} onSub={setSub}
      foto={h.foto} heroEyebrow={h.eyebrow} heroTitulo={h.titulo}>
      {sub === 'perfil' && <SeccionPerfil atletaId={atletaId} />}
      {sub === 'race' && <SeccionRace atletaId={atletaId} modoAtleta={true} />}
      {sub === 'twin' && <div style={{ ...o1dark({ padding:'16px 14px' }) }}><TwinAtleta atletaId={atletaId} /></div>}
    </PantallaNoah>
  )
}

export default function AtletaDashboard({ atletaId }) {
  const [atleta, setAtleta]       = useState(null)
  const [estado, setEstado]       = useState(null)
  const [presc, setPresc]         = useState(null)
  const [zonasRun, setZonasRun]   = useState(null)
  const [zonasBike, setZonasBike] = useState(null)
  const [zonasSwim, setZonasSwim] = useState(null)
  const [health, setHealth]       = useState(null)
  const [diag, setDiag]           = useState(null)
  const [tab, setTab]             = useState('inicio')
  const [fotoAtleta, setFotoAtleta] = useState(null) // data URL de la foto propia
  const [accesoSub, setAccesoSub] = useState(null)   // subtab inicial al entrar por accesos de Inicio
  const [verPerfilV1, setVerPerfilV1] = useState(false) // "abrir versión actual" del Perfil
  const [activeTabIdx, setActiveTabIdx] = useState(0)
  const tabsTrackRef = useRef(null)
  const touchXRef = useRef(null)
  const [subTabZonas, setSubTabZonas] = useState('running')
  const [sesionExp, setSesionExp] = useState(null)
  const [syncLoading, setSyncLoading]   = useState(false)
  const [syncBioLoading, setSyncBioLoad] = useState(false)
  const [syncStatus, setSyncStatus]     = useState(null)
  const [syncResult, setSyncResult]     = useState(null)  // resultado del último sync
  const [metricaIdx, setMetricaIdx] = useState(0) // carrusel de métricas CTL/ATL/TSB/HRV/etc
  const metricaTouchRef = useRef(null)
  const [actReal, setActReal]           = useState(null)  // actividad real del día
  const [ultimaAct, setUltimaAct] = useState(null)
  const [wahooStatus, setWahooStatus] = useState(null) // 'ok'|'error'|null

  const id = atletaId || 1

  // ── Inicio (Opción 1): distribución semanal + resumen HANNA para la home ──
  const [inicioDistrib, setInicioDistrib] = useState(null)
  const [hannaResumen, setHannaResumen]   = useState(null)
  useEffect(() => {
    if (!id) return
    authFetch(`${API}/atletas/${id}/distribucion_entrenamiento?dias=28`).then(r=>r.json()).then(r=>setInicioDistrib(r.data||null)).catch(()=>{})
    authFetch(`${API}/atletas/${id}/hanna_life?dias=90`).then(r=>r.json()).then(r=>setHannaResumen(r.data||null)).catch(()=>{})
  }, [id])

  // Handlers de sincronización para la home (misma lógica que el SyncBar)
  const handleSyncBio = async () => {
    setSyncBioLoad(true); setSyncResult(null)
    try {
      const r = await axios.post(`${API}/atletas/${id}/sincronizar`, {modo:'bio'})
      const bio = r.data.data
      const detalles = [bio?.body_battery&&`BB:${bio.body_battery}`, bio?.hr_reposo&&`FC:${bio.hr_reposo}`, bio?.sleep_h&&`Sueño:${bio.sleep_h}h`, bio?.hrv_ms&&`HRV:${bio.hrv_ms}ms`].filter(Boolean).join(' · ')
      setSyncResult({tipo:'bio', ok:bio?.exito, msg: bio?.exito ? `Bio actualizado${detalles?' — '+detalles:''}` : 'Sin datos nuevos'})
      axios.get(`${API}/atletas/${id}/sync_status`).then(r2=>setSyncStatus(r2.data.data)).catch(()=>{})
      axios.get(`${API}/atletas/${id}/estado`).then(r2=>setEstado(r2.data.data)).catch(()=>{})
    } catch { setSyncResult({tipo:'bio', ok:false, msg:'Error'}) }
    setSyncBioLoad(false)
  }
  const handleSyncAct = async () => {
    setSyncLoading(true); setSyncResult(null)
    try {
      const r = await axios.post(`${API}/atletas/${id}/sincronizar`, {modo:'actividad'})
      const nueva = (r.data.data?.output||'').includes('nueva')
      setSyncResult({tipo:'actividad', ok:r.data.data?.exito, msg: nueva ? 'Actividad descargada' : 'Sin actividades nuevas'})
      axios.get(`${API}/atletas/${id}/sync_status`).then(r2=>setSyncStatus(r2.data.data)).catch(()=>{})
      if (nueva) axios.get(`${API}/atletas/${id}/estado`).then(r2=>setEstado(r2.data.data)).catch(()=>{})
    } catch { setSyncResult({tipo:'actividad', ok:false, msg:'Error'}) }
    setSyncLoading(false)
  }

  // --- Subir foto de perfil: redimensiona en el navegador (canvas) y sube ---
  const handleSubirFoto = () => {
    const inp = document.createElement('input')
    inp.type = 'file'; inp.accept = 'image/*'
    inp.onchange = () => {
      const file = inp.files && inp.files[0]
      if (!file) return
      const reader = new FileReader()
      reader.onload = (ev) => {
        const img = new Image()
        img.onload = () => {
          const LADO = 400
          const min = Math.min(img.width, img.height)
          const sx = (img.width - min) / 2, sy = (img.height - min) / 2
          const cv = document.createElement('canvas')
          cv.width = LADO; cv.height = LADO
          const ctx = cv.getContext('2d')
          ctx.drawImage(img, sx, sy, min, min, 0, 0, LADO, LADO)
          const dataUrl = cv.toDataURL('image/jpeg', 0.82)
          setFotoAtleta(dataUrl)   // optimista
          authFetch(`${API}/atletas/${id}/foto`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ data_url: dataUrl }),
          }).catch(() => {})
        }
        img.src = ev.target.result
      }
      reader.readAsDataURL(file)
    }
    inp.click()
  }

  // --- Wahoo connection status ---
  useEffect(() => {
    if (String(id) !== '4') return
    fetch(`${API}/atletas/4/wahoo/status`)
      .then(r => r.ok ? r.json() : { status:'error' })
      .then(d => setWahooStatus(d.data?.status === 'ok' ? 'ok' : 'error'))
      .catch(() => setWahooStatus('error'))
  }, [id])

  // Refrescar la prescripción cada vez que el atleta cambia de pestaña —
  // si el coach editó algo mientras el atleta tenía el dashboard abierto,
  // sin esto seguiría viendo los datos viejos hasta recargar toda la página.
  useEffect(() => {
    if (!id) return
    axios.get(`${API}/atletas/${id}/prescripcion`).then(r=>setPresc(r.data.data)).catch(()=>{})
  }, [tab, id])

  // Polling liviano en background — por si el coach edita mientras el
  // atleta sigue en la misma pestaña sin cambiar de sección.
  useEffect(() => {
    if (!id) return
    const interval = setInterval(() => {
      axios.get(`${API}/atletas/${id}/prescripcion`).then(r=>setPresc(r.data.data)).catch(()=>{})
    }, 45000)
    return () => clearInterval(interval)
  }, [id])

  useEffect(() => {
    axios.get(`${API}/atletas/${id}`).then(r => {
      setAtleta(r.data.data)
      const dep = r.data.data?.deporte_ppal||'running'
      // Siempre cargar los 3 deportes — se muestra solo lo que tiene datos
      axios.get(`${API}/atletas/${id}/zonas/running`).then(r2=>setZonasRun(r2.data.data)).catch(()=>{})
      axios.get(`${API}/atletas/${id}/zonas/cycling`).then(r2=>setZonasBike(r2.data.data)).catch(()=>{})
      axios.get(`${API}/atletas/${id}/zonas/swimming`).then(r2=>setZonasSwim(r2.data.data)).catch(()=>{})
    }).catch(()=>{})
    axios.get(`${API}/atletas/${id}/estado`).then(r=>setEstado(r.data.data)).catch(()=>{})
    axios.get(`${API}/atletas/${id}/prescripcion`).then(r=>setPresc(r.data.data)).catch(()=>{})
    axios.get(`${API}/atletas/${id}/foto`).then(r=>{ if (r.data?.data?.foto) setFotoAtleta(r.data.data.foto) }).catch(()=>{})
    // ── Auto-sync al cargar: baja días perdidos en background ──────────────
    axios.get(`${API}/atletas/${id}/sync_status`).then(async r => {
      const st = r.data.data
      setSyncStatus(st)

      const bioDias = st?.bio_dias_atras ?? 999
      const actDias = st?.act_dias_atras ?? 999

      // Si hay datos de más de 1 día atrás → UNA sola llamada de sync
      if (bioDias > 1 || actDias > 1) {
        authFetch(`${API}/atletas/${id}/sincronizar`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({ modo: 'todo' })
        })
        .then(r2=>r2.json())
        .then(() => {
          axios.get(`${API}/atletas/${id}/estado`).then(r3=>setEstado(r3.data.data)).catch(()=>{})
          axios.get(`${API}/atletas/${id}/sync_status`).then(r3=>setSyncStatus(r3.data.data)).catch(()=>{})
          axios.get(`${API}/atletas/${id}/prescripcion`).then(r3=>setPresc(r3.data.data)).catch(()=>{})
          axios.get(`${API}/atletas/${id}/ultima_actividad`).then(r3=>setActReal(r3.data.data?.actividad)).catch(()=>{})
        })
        .catch(()=>{})
      }
    }).catch(()=>{})
    axios.get(`${API}/atletas/${id}/ultima_actividad`).then(r=>setActReal(r.data.data?.actividad)).catch(()=>{})
    axios.get(`${API}/atletas/${id}/ultima_actividad`).then(r=>setUltimaAct(r.data.data?.actividad)).catch(()=>{})
    axios.get(`${API}/atletas/${id}/health`).then(r=>setHealth(r.data.data)).catch(()=>{})
    axios.get(`${API}/atletas/${id}/diagnostico`).then(r=>setDiag(r.data.data)).catch(()=>{})
  }, [id])

  const deporte  = atleta?.deporte_ppal||'running'
  const ctl      = estado?.estado?.ctl
  const atl      = estado?.estado?.atl
  const tsb      = estado?.estado?.tsb
  const hrv_ms      = estado?.estado?.hrv_ms
  const sleep       = estado?.estado?.sleep_h
  const recovery    = estado?.estado?.recovery
  const body_battery = estado?.estado?.body_battery
  const stress_avg   = estado?.estado?.stress
  const hr_reposo    = estado?.estado?.hr_reposo
  const tsbColor = tsb>5?NOAH_C.tsbPos:tsb<-15?NOAH_C.tsbNeg:NOAH_C.tsbNeu
  const hoyStr   = new Date().toLocaleDateString('es-AR',{weekday:'long',day:'numeric',month:'long'})
  const ctlData  = (estado?.training||[]).slice(-42).map(d=>({f:d.d?.slice(5),CTL:d.ctl,ATL:d.atl,TSB:d.tsb}))
  const semanas  = diag?.carrera_fecha ? Math.round((new Date(diag.carrera_fecha)-new Date())/(7*24*3600*1000)) : null
  const deporteLabel = deporte==='triatlon'?'Triatlón':SPORT[deporte]?.label||'Running'

  const tabs = [
    {id:'hoy',           label:'Mi Sesión',     icon: Footprints},
    {id:'semana',        label:'Esta Semana',   icon: CalendarDays},
    {id:'metricas',      label:'Métricas',      icon: BarChart3},
    {id:'calendario',    label:'Calendario',    icon: Calendar},
    {id:'periodizacion', label:'Planificación', icon: TrendingUp},
    {id:'zonas',         label:'Mis Zonas',     icon: Target},
    {id:'race',          label:'Race',          icon: Flag},
    {id:'tests',         label:'Tests',         icon: FlaskConical},
    {id:'tecnica',       label:'Técnica',       icon: Target},
    {id:'twin',          label:'Mi Twin',       icon: Brain},
    {id:'fuel',          label:'Nutrición',     icon: Flame},
    {id:'perfil',        label:'Perfil',        icon: UserCircle},
    {id:'asistente',     label:'Asistente',     icon: MessageCircle},
    {id:'inicio',        label:'Inicio',        icon: Home},
  ]
  const zonasSubTabs = [
    {id:'running',  label:'Running',  show: true},
    {id:'cycling',  label:'Ciclismo', show: true},
    {id:'swimming', label:'Natación', show: true},
  ].filter(t => t.show)

  // ── Pantallas interiores rediseñadas: cada una independiente, en su cáscara ──
  const goNav = (idN) => { setVerPerfilV1(false); setAccesoSub(null); setTab({ inicio: 'inicio', entreno: 'entreno', analisis: 'analisis', perfil: 'perfil' }[idN] || 'inicio') }
  if (tab === 'fuel') {
    return (
      <PantallaNoah title="Nutrición" onBack={() => setTab('inicio')}
        navActivo="" onNav={goNav} onAsistente={() => setTab('asistente')}
        foto="/assets/hero_nutricion.jpg" heroEyebrow="Nutrición" heroTitulo="Tu plan de hoy">
        <NoahFuel atletaId={id} />
      </PantallaNoah>
    )
  }
  // ── Grupo ENTRENO (Hoy / Semana / Calendario / Planificación) ──
  if (tab === 'entreno') {
    return <GrupoEntreno atletaId={id} presc={presc} goNav={goNav}
      onInicio={() => setTab('inicio')} onAsistente={() => setTab('asistente')} abrir={setTab} />
  }
  // ── Grupo ANÁLISIS (Biomarcadores / Zonas / Tests / Técnica) ──
  if (tab === 'analisis' || tab === 'metricas') {
    return <GrupoRendimiento atletaId={id} goNav={goNav} initialSub={accesoSub}
      onInicio={() => setTab('inicio')} onAsistente={() => setTab('asistente')} abrir={setTab} />
  }
  // ── Grupo PERFIL (Perfil / Race / Mi Twin). "Abrir versión actual" del Perfil
  //    levanta el flag para caer a la pantalla real (logout/ajustes) sin loop. ──
  if (tab === 'perfil' && !verPerfilV1) {
    return <GrupoPerfil atletaId={id} goNav={goNav} initialSub={accesoSub}
      onInicio={() => { setVerPerfilV1(false); setTab('inicio') }} onAsistente={() => setTab('asistente')}
      abrir={(t) => { if (t === 'perfil') setVerPerfilV1(true); else setTab(t) }} />
  }
  if (tab === 'asistente') {
    return <PantallaAsistente atletaId={id} nombre={atleta?.nombre} onBack={() => setTab('inicio')} />
  }

  // ── Inicio (Opción 1) como pantalla propia (no toca el dashboard actual) ──
  if (tab === 'inicio') {
    const mapDep = { swim: 'swimming', bike: 'cycling', run: 'running' }
    const semana = Object.fromEntries(['swim','bike','run'].map(k => {
      const dep = inicioDistrib?.deporte?.[mapDep[k]]
      const z   = inicioDistrib?.intensidad_por_deporte?.[mapDep[k]] || null
      return [k, dep ? { horas: dep.horas, pct: dep.pct, zonas: z } : null]
    }))
    const hoyH = hannaResumen?.hanna_hoy || (hannaResumen?.puntos?.length ? hannaResumen.puntos[hannaResumen.puntos.length-1] : null)
    const hannaProp = hoyH ? {
      valor: hoyH.hanna_life != null ? Math.round(hoyH.hanna_life*10)/10 : null,
      nivel: hoyH.hanna_nivel || null,
      hrv: hoyH.hrv ?? null,
      tsb: hoyH.hanna_scores?.tsb ?? null,
      sueno: hoyH.hanna_scores?.sueno ?? null,
      riesgo_viral: hoyH.riesgo_viral ?? null,
    } : null
    const goAcceso = (idA) => {
      const m = { entrenamiento:['entreno',null], analisis:['analisis','bio'], evaluaciones:['analisis','tests'], tecnica:['analisis','tecnica'], competicion:['perfil','race'], twin:['perfil','twin'], bienestar:['fuel',null] }[idA] || ['entreno', null]
      setVerPerfilV1(false); setAccesoSub(m[1]); setTab(m[0])
    }
    const goNav    = (idN) => { setVerPerfilV1(false); setAccesoSub(null); setTab({ inicio:'inicio', entreno:'entreno', analisis:'analisis', perfil:'perfil' }[idN] || 'inicio') }
    return <>
      <AlertaPopup atletaId={id} />
      <InicioHome
        atleta={{ nombre: atleta?.nombre, foto: fotoAtleta || atleta?.foto, sexo: atleta?.sexo }}
        semana={semana} hanna={hannaProp}
        syncStatus={syncStatus} bioLoading={syncBioLoading} actLoading={syncLoading}
        onSyncBio={handleSyncBio} onSyncAct={handleSyncAct}
        onAcceso={goAcceso} onNav={goNav} navActivo="inicio"
        onAsistente={() => setTab('asistente')} onSubirFoto={handleSubirFoto}
        bienestarSlot={<>
          <RegistroDiario atletaId={id} />
          {atleta?.sexo === 'F' && <CicloMenstrual atletaId={id} />}
        </>}
      />
    </>
  }

  return (
    <div style={{ maxWidth:'100vw', overflowX:'hidden', minHeight:'100vh', background:`
        radial-gradient(circle at 12% -5%, rgba(167,139,250,0.13) 0%, transparent 42%),
        radial-gradient(circle at 88% 8%, rgba(56,189,248,0.10) 0%, transparent 42%),
        radial-gradient(circle at 50% 105%, rgba(52,211,153,0.07) 0%, transparent 50%),
        linear-gradient(145deg, #0A0A0F 0%, #0D0D14 55%, #080810 100%)
      `, fontFamily:'Inter, system-ui, -apple-system, sans-serif' }}>
      <AlertaPopup atletaId={id} />
      <style>{`
        .hero-bg-img { background-color: #0A0A12; }
        @media (max-width: 640px) {
          /* FIX: antes el contenedor tenia aspect-ratio fijo + overflow:hidden,
             y recortaba abajo los botones azules (Sincronizar Bio / Actividad)
             cuando el contenido era mas alto que la imagen. Ahora el alto lo
             manda el contenido y nada se corta. */
          .hero-container { min-height: 0 !important; aspect-ratio: auto !important; overflow: visible !important; }
          .hero-bg-img {
            background-size: cover !important;
            background-position: center !important;
            background-repeat: no-repeat !important;
          }
          .hero-content { min-height: 240px !important; height: auto !important; }
        }
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { background: #0A0F1E !important; }
        button { font-family: inherit; }
        ::-webkit-scrollbar { width: 4px; height: 4px; }
        ::-webkit-scrollbar-track { background: rgba(255,255,255,0.02); }
        ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.10); border-radius: 4px; }
        ::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.18); }

        /* ── Tab carrusel real — una sola tarjeta activa, transición suave al cambiar ── */
        @keyframes noah-header-in { from{opacity:0;transform:translateY(-8px)} to{opacity:1;transform:translateY(0)} }
        @keyframes noah-tab-pop { from{opacity:0;transform:scale(0.92)} to{opacity:1;transform:scale(1)} }
        .noah-tab-active-card {
          cursor: default;
          animation: noah-tab-pop 0.22s cubic-bezier(.22,.68,0,1.15);
        }
        @keyframes noah-spin-kf { to { transform: rotate(360deg); } }
        .noah-spin { animation: noah-spin-kf 0.9s linear infinite; }

        /* ── Header glow text ── */
        .noah-logo-letter {
          text-shadow: 0 0 20px currentColor, 0 0 40px currentColor;
          animation: noah-header-in 0.6s ease both;
        }
        .noah-athlete-name {
          text-shadow: 0 2px 12px rgba(255,255,255,0.15);
        }
        .noah-sync-btn {
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          transition: all 0.2s ease;
        }
        .noah-sync-btn:hover {
          background: rgba(255,255,255,0.18) !important;
          transform: translateY(-1px);
          box-shadow: 0 4px 14px rgba(0,0,0,0.3);
        }
      `}</style>

      {/* HEADER estilo Garmin — imagen hero grande (30%), nombre prominente,
          botones azules, logo arriba. Logica de sync identica. */}
      <div className="hero-container" style={{ position:'relative', overflow:'hidden', minHeight:'50vh' }}>
        {/* Imagen hero */}
        <div className="hero-bg-img" style={{
          position:'absolute', inset:0,
          backgroundImage:'url(/assets/noah_banner_header.png)',
          backgroundSize:'cover',
          backgroundPosition:'center 25%',
          backgroundRepeat:'no-repeat',
          filter:'saturate(1.05)',
        }}/>
        {/* Overlay de abajo hacia arriba — negro abajo, transparente arriba */}
        <div style={{
          position:'absolute', inset:0,
          background:'linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.30) 30%, transparent 60%)',
        }}/>
        {/* Contenido */}
        <div className="hero-content" style={{ position:'relative', zIndex:1, display:'flex', flexDirection:'column', minHeight:'85vh' }}>
          {/* Logout arriba -- se saco el logo "noah" que quedaba superpuesto sobre el banner */}
          <div style={{ display:'flex', justifyContent:'flex-end', alignItems:'center', padding:'12px 16px' }}>
            <button onClick={() => {
              try {
                const raw = localStorage.getItem('noah_sesion')
                const s = raw ? JSON.parse(raw) : null
                if (s?.token) authFetch(`${API}/logout`, { method:'POST' }).catch(()=>{})
              } catch {}
              localStorage.removeItem('noah_sesion')
              window.location.href = '/login'
            }} title="Cerrar sesión" style={{
              width:34, height:34, borderRadius:'50%', flexShrink:0,
              background:'rgba(255,255,255,0.18)', border:'1.5px solid rgba(255,255,255,0.85)',
              boxShadow:'0 0 10px rgba(255,255,255,0.35)',
              color:'#fff', display:'flex', alignItems:'center', justifyContent:'center',
              cursor:'pointer',
            }}>
              <LogOut size={14}/>
            </button>
          </div>

          {/* Espacio flexible empuja el nombre hacia abajo */}
          <div style={{ flex:1 }}/>

          {/* Nombre + fecha + alerta + botones abajo */}
          <div style={{ padding:'0 16px 16px' }}>
            <div className="noah-athlete-name" style={{
              fontSize:24, fontWeight:800, color:'#fff',
              textShadow:'0 2px 8px rgba(0,0,0,0.7)',
              marginBottom:2,
            }}>
              {atleta?.nombre||'...'}
            </div>
            <div style={{ fontSize:12, color:'rgba(255,255,255,0.55)', marginBottom:12 }}>
              {deporteLabel} · {hoyStr}
            </div>
            {syncStatus?.alerta && (() => {
              const _bd = (syncStatus.bio_dias_atras != null && syncStatus.bio_dias_atras < 999) ? syncStatus.bio_dias_atras : 0
              const _ad = (syncStatus.act_dias_atras != null && syncStatus.act_dias_atras < 999) ? syncStatus.act_dias_atras : 0
              const _d = (syncStatus.dias_sin_sync != null) ? syncStatus.dias_sin_sync : Math.max(_bd, _ad)
              return (
              <div style={{ fontSize:10, color:'#FCA5A5', background:'rgba(239,68,68,0.12)',
                padding:'4px 10px', borderRadius:7, border:'1px solid rgba(239,68,68,0.2)',
                display:'inline-flex', alignItems:'center', gap:5, width:'fit-content', maxWidth:'100%',
                whiteSpace:'nowrap', marginBottom:10 }}>
                <AlertTriangle size={11} style={{flexShrink:0}}/> {_d > 0 ? `Sin sync hace ${_d}d` : 'Sincronización pendiente'}
              </div>
              )
            })()}
            <div style={{ display:'flex', gap:8, flexWrap:'wrap', paddingBottom:8 }}>
              <button className="noah-sync-btn" onClick={async () => {
                setSyncBioLoad(true); setSyncResult(null)
                try {
                  const r = await axios.post(`${API}/atletas/${id}/sincronizar`, {modo:'bio'})
                  const bio = r.data.data
                  const detalles = [bio?.body_battery&&`BB:${bio.body_battery}`,bio?.hr_reposo&&`FC:${bio.hr_reposo}`,bio?.sleep_h&&`Sueño:${bio.sleep_h}h`,bio?.hrv_ms&&`HRV:${bio.hrv_ms}ms`].filter(Boolean).join(' · ')
                  setSyncResult({tipo:'bio', ok:bio?.exito, msg: bio?.exito ? `Biomarcadores actualizados${detalles?' — '+detalles:''}` : 'Sin datos nuevos de Garmin'})
                  axios.get(`${API}/atletas/${id}/estado`).then(r2=>setEstado(r2.data.data)).catch(()=>{})
                  axios.get(`${API}/atletas/${id}/sync_status`).then(r2=>setSyncStatus(r2.data.data)).catch(()=>{})
                } catch { setSyncResult({tipo:'bio', ok:false, msg:'Error al sincronizar'}) }
                setSyncBioLoad(false)
              }} disabled={syncBioLoading} style={{
                flex:'1 1 45%', minWidth:0, padding:'10px 12px', borderRadius:10, fontSize:12, fontWeight:700,
                background:'#007AFF', color:'#fff', border:'none', cursor:'pointer',
                display:'flex', alignItems:'center', justifyContent:'center', gap:6,
                boxShadow:'0 4px 14px rgba(0,122,255,0.45)',
              }}>
                {syncBioLoading ? <RotateCw size={13} className="noah-spin"/> : <Moon size={13}/>} Sincronizar Bio
              </button>
              <button className="noah-sync-btn" onClick={async () => {
                setSyncLoading(true); setSyncResult(null)
                try {
                  const r = await axios.post(`${API}/atletas/${id}/sincronizar`, {modo:'actividad'})
                  const out = r.data.data?.output || ''
                  const nueva = out.includes('nueva') || out.includes('guardado')
                  setSyncResult({tipo:'actividad', ok:r.data.data?.exito, nueva, msg: nueva ? 'Actividad descargada' : 'Sin actividades nuevas'})
                  if (nueva) {
                    axios.get(`${API}/atletas/${id}/estado`).then(r2=>setEstado(r2.data.data)).catch(()=>{})
                    axios.get(`${API}/atletas/${id}/ultima_actividad`).then(r2=>setActReal(r2.data.data?.actividad)).catch(()=>{})
                    axios.get(`${API}/atletas/${id}/sync_status`).then(r2=>setSyncStatus(r2.data.data)).catch(()=>{})
                  }
                } catch { setSyncResult({tipo:'actividad', ok:false, msg:'Error al sincronizar'}) }
                setSyncLoading(false)
              }} disabled={syncLoading} style={{
                flex:'1 1 45%', minWidth:0, padding:'10px 12px', borderRadius:10, fontSize:12, fontWeight:700,
                background:'#007AFF', color:'#fff', border:'none', cursor:'pointer',
                display:'flex', alignItems:'center', justifyContent:'center', gap:6,
                boxShadow:'0 4px 14px rgba(0,122,255,0.45)',
              }}>
                {syncLoading ? <RotateCw size={13} className="noah-spin"/> : <Footprints size={13}/>} Actividad
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Dots de estado sync */}
      <SyncBar
        syncStatus={syncStatus}
        onSyncBio={async () => {
          setSyncBioLoad(true); setSyncResult(null)
          try {
            const r = await axios.post(`${API}/atletas/${id}/sincronizar`, {modo:'bio'})
            const bio = r.data.data
            const detalles = [bio?.body_battery&&`BB:${bio.body_battery}`, bio?.hr_reposo&&`FC:${bio.hr_reposo}`, bio?.sleep_h&&`Sueño:${bio.sleep_h}h`, bio?.hrv_ms&&`HRV:${bio.hrv_ms}ms`].filter(Boolean).join(' · ')
            setSyncResult({tipo:'bio', ok:bio?.exito, msg: bio?.exito ? `Bio actualizado${detalles?' — '+detalles:''}` : 'Sin datos nuevos'})
            axios.get(`${API}/atletas/${id}/sync_status`).then(r2=>setSyncStatus(r2.data.data)).catch(()=>{})
            axios.get(`${API}/atletas/${id}/estado`).then(r2=>setEstado(r2.data.data)).catch(()=>{})
          } catch { setSyncResult({tipo:'bio', ok:false, msg:'Error'}) }
          setSyncBioLoad(false)
        }}
        onSyncAct={async () => {
          setSyncLoading(true); setSyncResult(null)
          try {
            const r = await axios.post(`${API}/atletas/${id}/sincronizar`, {modo:'actividad'})
            const nueva = (r.data.data?.output||'').includes('nueva')
            setSyncResult({tipo:'actividad', ok:r.data.data?.exito, msg: nueva ? 'Actividad descargada' : 'Sin actividades nuevas'})
            axios.get(`${API}/atletas/${id}/sync_status`).then(r2=>setSyncStatus(r2.data.data)).catch(()=>{})
            if (nueva) axios.get(`${API}/atletas/${id}/estado`).then(r2=>setEstado(r2.data.data)).catch(()=>{})
          } catch { setSyncResult({tipo:'actividad', ok:false, msg:'Error'}) }
          setSyncLoading(false)
        }}
        bioLoading={syncBioLoading}
        actLoading={syncLoading}
      />

      {/* Wahoo sync — solo atleta 4 */}
      {String(id) === '4' && (
        <div style={{ padding:'0 16px 6px', textAlign:'right' }}>
          <button onClick={async () => {
            try {
              const r = await axios.get(`${API}/atletas/${id}/wahoo/authorize_url`)
              const url = r.data?.data?.url
              if (url) window.location.href = url
              else alert('No se pudo generar el link de Wahoo.')
            } catch { alert('Error conectando Wahoo.') }
          }} style={{
            background:'#fff', border:'none', cursor:'pointer', borderRadius:6,
            fontSize:12, color:'#111', padding:'5px 14px', fontWeight:700,
          }}>
            {wahooStatus && <span style={{color:wahooStatus==='ok'?'#22C55E':'#EF4444',fontSize:10,marginRight:4}}>●</span>}Wahoo
          </button>
        </div>
      )}

      {/* SYNC RESULT */}
      {syncResult && (
        <div style={{
          background: syncResult.ok ? NOAH_C.successL : NOAH_C.dangerL,
          borderBottom: `1px solid ${syncResult.ok ? NOAH_C.success+'30' : NOAH_C.danger+'30'}`,
          padding:'8px 16px', display:'flex', alignItems:'center', gap:10
        }}>
          {syncResult.ok ? <CheckCircle2 size={14} color={NOAH_C.success}/> : <XCircle size={14} color={NOAH_C.danger}/>}
          <span style={{fontSize:12, color: syncResult.ok ? NOAH_C.success : NOAH_C.danger, fontWeight:600}}>
            {syncResult.msg}
          </span>
          {syncResult.nueva && (
            <span style={{fontSize:11, color:'rgba(255,255,255,0.5)', marginLeft:4}}>
              · La actividad aparece en "Mi Sesión"
            </span>
          )}
          <button onClick={()=>setSyncResult(null)}
            style={{marginLeft:'auto',background:'none',border:'none',color:'rgba(255,255,255,0.3)',cursor:'pointer',fontSize:16}}>×</button>
        </div>
      )}

      {/* STATUS BAR — sin bandeja de fondo propia: los botones (HANNA LIFE,
          Objetivo, CTL/ATL/TSB) flotan directo sobre el fondo general de
          la pantalla. Cada boton conserva su propio estilo/sombra. */}
      <div style={{ padding:'14px 16px' }}>

        {/* Fila 1 — bloques especiales: HANNA LIFE + objetivo de carrera, lado a lado */}
        <div style={{ display:'flex', gap:10, marginBottom:10 }}>
          {(() => {
            const hannaColor = {'Óptimo':NOAH_C.success,'Bueno':NOAH_C.info,'Moderado':NOAH_C.warning,'Bajo':'#F97316','Crítico':NOAH_C.danger}[estado?.estado?.hanna_nivel] || '#6B7280'
            return (
              <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center' }}>
                <div style={{
                  width:86, height:86, borderRadius:'50%',
                  border:`2.5px solid ${hannaColor}`,
                  boxShadow:`0 0 16px ${hannaColor}40`,
                  display:'flex', alignItems:'center', justifyContent:'center',
                }}>
                  <div style={{fontSize:22,fontWeight:800,color:hannaColor,lineHeight:1}}>
                    {estado?.estado?.hanna_life?.toFixed(0)||'--'}
                  </div>
                </div>
                <div style={{fontSize:9,fontWeight:700,color:'rgba(255,255,255,0.5)',textTransform:'uppercase',letterSpacing:0.8,marginTop:6}}>HANNA LIFE</div>
                <div style={{fontSize:10,color:'rgba(255,255,255,0.55)',fontWeight:600}}>{estado?.estado?.hanna_nivel||'sin datos'}</div>
              </div>
            )
          })()}
          {semanas && (
            <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center' }}>
              <div style={{
                width:86, height:86, borderRadius:'50%',
                border:`2.5px solid ${NOAH_C.run}`,
                boxShadow:`0 0 16px ${NOAH_C.run}40`,
                display:'flex', alignItems:'center', justifyContent:'center',
              }}>
                <div style={{ fontSize:20, fontWeight:800, color:NOAH_C.run, lineHeight:1 }}>{semanas}<span style={{fontSize:10,fontWeight:600}}> sem</span></div>
              </div>
              <div style={{ fontSize:9,fontWeight:700,color:'rgba(255,255,255,0.5)',textTransform:'uppercase',letterSpacing:0.8,marginTop:6 }}>Objetivo</div>
              <div style={{ fontSize:9, color:'rgba(255,255,255,0.55)', marginTop:1, maxWidth:110, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', textAlign:'center' }}>{diag?.carrera}</div>
            </div>
          )}
        </div>

        {/* Fila 2 — métricas en carrusel 3D: una protagonista al centro, el resto chicas y esfumadas a los costados */}
        {(() => {
          const metricas = [
            { id:'ctl', label:'CTL', value:ctl?.toFixed(0), unit:'fitness', color:NOAH_C.ctl },
            { id:'atl', label:'ATL', value:atl?.toFixed(0), unit:'fatiga', color:NOAH_C.atl },
            { id:'tsb', label:'TSB', value:tsb?.toFixed(1), unit:'frescura', color:tsbColor },
            { id:'hrv', label:estado?.estado?.hrv_es_estimado ? 'HRV (est.)' : 'HRV',
              value:hrv_ms ? Math.round(hrv_ms) : '--', unit:'ms', color:NOAH_C.hrv },
            { id:'bb', label:'Body Battery', value:body_battery ? Math.round(body_battery) : '--', unit:'/100',
              color:body_battery>70?NOAH_C.done:body_battery>40?NOAH_C.amber:NOAH_C.miss },
            { id:'sleep', label:'Sueño', value:sleep ? sleep.toFixed(1) : '--', unit:'h', color:NOAH_C.ink3 },
            { id:'stress', label:'Stress', value:stress_avg ? Math.round(stress_avg) : '--', unit:'/100',
              color:stress_avg<25?NOAH_C.done:stress_avg<50?NOAH_C.amber:NOAH_C.miss },
          ]
          const n = metricas.length
          const goTo = (i) => setMetricaIdx(((i%n)+n)%n)
          const idxPrev = (metricaIdx-1+n)%n
          const idxNext = (metricaIdx+1)%n

          const onTouchStart = (e) => { metricaTouchRef.current = e.touches[0].clientX }
          const onTouchEnd = (e) => {
            if (metricaTouchRef.current == null) return
            const dx = e.changedTouches[0].clientX - metricaTouchRef.current
            if (dx > 40) goTo(metricaIdx-1)
            else if (dx < -40) goTo(metricaIdx+1)
            metricaTouchRef.current = null
          }

          const MetCard = ({ idx, pos }) => {
            const m = metricas[idx]
            const isCenter = pos === 0
            const size = isCenter ? 92 : 58
            return (
              <div
                key={m.id}
                onClick={() => !isCenter && goTo(idx)}
                onTouchStart={isCenter ? onTouchStart : undefined}
                onTouchEnd={isCenter ? onTouchEnd : undefined}
                style={{
                  flex: isCenter ? '1 1 auto' : '0 0 auto',
                  display:'flex', flexDirection:'column', alignItems:'center',
                  opacity: isCenter ? 1 : 0.4,
                  transform: isCenter ? 'scale(1)' : 'scale(0.92)',
                  transition: 'all 0.28s cubic-bezier(.22,.68,0,1.15)',
                  cursor: isCenter ? 'default' : 'pointer',
                  userSelect: 'none', touchAction: isCenter ? 'pan-y' : 'auto',
                }}
              >
                <div style={{
                  width:size, height:size, borderRadius:'50%',
                  border: `${isCenter?2.5:1.5}px solid ${isCenter ? m.color : 'rgba(255,255,255,0.15)'}`,
                  boxShadow: isCenter ? `0 0 16px ${m.color}40` : 'none',
                  display:'flex', alignItems:'center', justifyContent:'center',
                }}>
                  <div style={{fontSize:isCenter?22:13,fontWeight:800,
                    color:isCenter?m.color:'rgba(255,255,255,0.4)',
                    fontVariantNumeric:'tabular-nums',letterSpacing:-0.5,lineHeight:1}}>
                    {m.value ?? '--'}
                  </div>
                </div>
                <div style={{fontSize:isCenter?9:7.5,fontWeight:700,
                  color:isCenter?'rgba(255,255,255,0.5)':'rgba(255,255,255,0.3)',
                  textTransform:'uppercase',letterSpacing:0.6,marginTop:6,
                  whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',maxWidth:size+20}}>
                  {m.label}
                </div>
                {isCenter && <div style={{fontSize:9,color:'rgba(255,255,255,0.35)'}}>{m.unit}</div>}
              </div>
            )
          }

          return (
            <div>
              <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                <button onClick={()=>goTo(metricaIdx-1)} aria-label="Métrica anterior" style={{
                  width:24, height:24, borderRadius:'50%', flexShrink:0,
                  background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.12)',
                  color:'rgba(255,255,255,0.5)', display:'flex', alignItems:'center', justifyContent:'center',
                  cursor:'pointer',
                }}>
                  <ChevronLeft size={13}/>
                </button>
                <MetCard idx={idxPrev} pos={-1}/>
                <MetCard idx={metricaIdx} pos={0}/>
                <MetCard idx={idxNext} pos={1}/>
                <button onClick={()=>goTo(metricaIdx+1)} aria-label="Métrica siguiente" style={{
                  width:24, height:24, borderRadius:'50%', flexShrink:0,
                  background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.12)',
                  color:'rgba(255,255,255,0.5)', display:'flex', alignItems:'center', justifyContent:'center',
                  cursor:'pointer',
                }}>
                  <ChevronRight size={13}/>
                </button>
              </div>
              <div style={{display:'flex',justifyContent:'center',gap:5,marginTop:8}}>
                {metricas.map((m,i) => (
                  <button key={m.id} onClick={()=>goTo(i)} title={m.label} style={{
                    width:i===metricaIdx?16:5, height:5, borderRadius:99, border:'none', cursor:'pointer',
                    background:i===metricaIdx?m.color:'rgba(255,255,255,0.15)',
                    transition:'all 0.25s ease', padding:0,
                  }}/>
                ))}
              </div>
            </div>
          )
        })()}
      </div>


      {/* TRAINING DISTRIBUTION ALIGNMENT */}
      <DistribucionEntrenamiento atletaId={id} />

      {/* TABS — carrusel real 3D: centro grande, laterales chicas/borrosas, navegable por swipe/flecha/tap-lateral/dot */}
      {(() => {
        const n = tabs.length
        const goTo = (i) => {
          const next = ((i % n) + n) % n
          setActiveTabIdx(next)
          setTab(tabs[next].id)
        }
        const idxPrev = (activeTabIdx - 1 + n) % n
        const idxNext = (activeTabIdx + 1) % n

        const onTouchStart = (e) => { touchXRef.current = e.touches[0].clientX }
        const onTouchEnd = (e) => {
          if (touchXRef.current == null) return
          const dx = e.changedTouches[0].clientX - touchXRef.current
          if (dx > 40) goTo(activeTabIdx - 1)
          else if (dx < -40) goTo(activeTabIdx + 1)
          touchXRef.current = null
        }

        // Tarjeta — pos: -1 lateral izq, 0 centro activo, 1 lateral der
        const TabCard = ({ idx, pos }) => {
          const t = tabs[idx]
          const isCenter = pos === 0
          return (
            <div
              key={t.id}
              onClick={() => !isCenter && goTo(idx)}
              onTouchStart={isCenter ? onTouchStart : undefined}
              onTouchEnd={isCenter ? onTouchEnd : undefined}
              style={{
                flexShrink: 0,
                width: isCenter ? 'min(168px, 44vw)' : 'min(96px, 24vw)',
                padding: isCenter ? '12px 18px' : '10px 8px',
                borderRadius: 16,
                border: `1px solid ${isCenter ? NOAH_C.accent+'55' : 'rgba(255,255,255,0.08)'}`,
                background: isCenter
                  ? `linear-gradient(135deg, ${NOAH_C.accent}2A, ${NOAH_C.accent}0D)`
                  : 'transparent',
                boxShadow: isCenter
                  ? `0 14px 36px -10px rgba(0,0,0,0.6), 0 0 28px -6px ${NOAH_C.accent}40, inset 0 1px 0 rgba(255,255,255,0.10)`
                  : 'none',
                opacity: isCenter ? 1 : 0.45,
                filter: isCenter ? 'none' : 'blur(0.5px)',
                transform: isCenter ? 'scale(1) translateY(0)' : 'scale(0.82) translateY(8px)',
                transition: 'all 0.3s cubic-bezier(.22,.68,0,1.15)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isCenter?10:6,
                cursor: isCenter ? 'default' : 'pointer',
                userSelect: 'none', touchAction: isCenter ? 'pan-y' : 'auto',
                zIndex: isCenter ? 2 : 1,
              }}
            >
              <t.icon size={isCenter?20:14} color={isCenter?NOAH_C.run:'rgba(255,255,255,0.35)'} strokeWidth={2.1}/>
              {isCenter && (
                <span style={{ fontSize:14, fontWeight:800, color:'#fff', letterSpacing:0.3, whiteSpace:'nowrap' }}>
                  {t.label}
                </span>
              )}
            </div>
          )
        }

        return (
          <div style={{
            background: 'rgba(10,15,30,0.88)',
            backdropFilter: 'blur(24px)',
            WebkitBackdropFilter: 'blur(24px)',
            borderBottom: '1px solid rgba(255,255,255,0.07)',
            position: 'sticky', top: 0, zIndex: 50,
            padding: '14px 10px 12px',
          }}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:8, overflow:'hidden', maxWidth:'100%' }}>
              <button onClick={()=>goTo(activeTabIdx-1)} aria-label="Tab anterior" style={{
                width:28, height:28, borderRadius:'50%', flexShrink:0,
                background:'rgba(255,255,255,0.06)', border:`1px solid ${NOAH_C.border2}`,
                color:NOAH_C.ink2, display:'flex', alignItems:'center', justifyContent:'center',
                cursor:'pointer',
              }}>
                <ChevronLeft size={15}/>
              </button>

              <TabCard idx={idxPrev} pos={-1}/>
              <TabCard idx={activeTabIdx} pos={0}/>
              <TabCard idx={idxNext} pos={1}/>

              <button onClick={()=>goTo(activeTabIdx+1)} aria-label="Tab siguiente" style={{
                width:28, height:28, borderRadius:'50%', flexShrink:0,
                background:'rgba(255,255,255,0.06)', border:`1px solid ${NOAH_C.border2}`,
                color:NOAH_C.ink2, display:'flex', alignItems:'center', justifyContent:'center',
                cursor:'pointer',
              }}>
                <ChevronRight size={15}/>
              </button>
            </div>

            {/* Dots de progreso */}
            <div style={{display:'flex',justifyContent:'center',gap:6,marginTop:10}}>
              {tabs.map((t,i) => (
                <button key={t.id} onClick={()=>goTo(i)} title={t.label} style={{
                  width: i===activeTabIdx ? 20 : 6,
                  height: 6, borderRadius: 99, border: 'none', cursor: 'pointer',
                  background: i===activeTabIdx ? NOAH_C.accent : 'rgba(255,255,255,0.15)',
                  transition: 'all 0.25s ease', padding: 0,
                }}/>
              ))}
            </div>
          </div>
        )
      })()}

      {/* CONTENT */}
      <div style={{ padding:'20px 12px', maxWidth:'100%', overflowX:'hidden', minHeight:'60vh' }}>
        {tab==='hoy' && <SesionDelDia atletaId={id} presc={presc} />}
        {tab==='semana' && <SemanaCompleta presc={presc} atletaId={id} sesionExpandida={sesionExp} setSesionExpandida={setSesionExp} />}

        {tab==='calendario' && (
          <CalendarioMensual
            atletaId={id}
            presc={presc}
            dark={true}
          />
        )}
        {tab==='periodizacion' && (
          <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
            <div style={{ fontSize:16, fontWeight:700, color:NOAH_C.ink, display:'flex', alignItems:'center', gap:8 }}>
              <TrendingUp size={17}/> Planificación A/T/R/Taper
            </div>
            <div style={{ fontSize:13, color:NOAH_C.ink3 }}>
              Tu curva de CTL proyectada hacia la carrera.
            </div>
            <div style={{ background:NOAH_C.cardBg, borderRadius:12, padding:'20px 4px' }}>
              <ModeloBanisterAtleta atletaId={id} />
            </div>

            <ProyeccionMultideporte atletaId={id} />
          </div>
        )}

        {tab==='metricas' && (
          <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
            {/* HANNA LIFE — hero, siempre visible */}
            <div style={{background:NOAH_C.cardBg,borderRadius:16,padding:'14px 18px',border:`1px solid ${NOAH_C.border}`}}>
              <HannaLifeGrafico atletaId={id} modo="dark" />
            </div>

            {/* ALERTAS de carga / intensidad / zonas */}
            <AlertasCard atletaId={id} />

            {/* Módulos "puerta" — información progresiva, cerrados por defecto */}
            <ModuloMetrica title="Cumplimiento" subtitle="Tu constancia en el plan" meta="30 días" Icon={CheckCircle2} accent="#22D3EE">
              <ResumenCumplimiento atletaId={id} />
            </ModuloMetrica>

            <ModuloMetrica title="Carga de entrenamiento" subtitle="CTL / ATL / TSB" meta="Ver detalle" Icon={BarChart3} accent="#A855F7">
              <CtlPorDeporteAtleta atletaId={id} />
            </ModuloMetrica>

            <ModuloMetrica title="Forma atlética" subtitle="Tendencia y proyección" meta="42 días" Icon={Zap} accent="#34D399">
              <div style={{ paddingTop:6 }}>
                <ResponsiveContainer width="100%" height={200}>
                  <LineChart data={ctlData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="f" tick={{ fill:NOAH_C.ink4, fontSize:10 }} />
                    <YAxis tick={{ fill:NOAH_C.ink4, fontSize:10 }} />
                    <Tooltip contentStyle={{ background:'#0F1428', border:`1px solid ${NOAH_C.border2}`, borderRadius:8, fontSize:12, color:NOAH_C.ink }}
                      labelStyle={{ color:NOAH_C.ink2 }} itemStyle={{ color:NOAH_C.ink }}/>
                    <Line type="monotone" dataKey="CTL" stroke={NOAH_C.ctl} dot={false} strokeWidth={2.5} />
                    <Line type="monotone" dataKey="ATL" stroke={NOAH_C.atl} dot={false} strokeWidth={2} />
                    <Line type="monotone" dataKey="TSB" stroke={NOAH_C.tsbPos} dot={false} strokeWidth={1.5} strokeDasharray="4 3" />
                    <ReferenceLine y={0} stroke={NOAH_C.border2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ModuloMetrica>

            <ModuloMetrica title="Recuperación" subtitle="Sueño, HRV y estrés" meta="Ver detalle" Icon={Moon} accent="#F59E0B">
              <div style={{ paddingTop:6 }}>
                {[{label:'CTL — Fitness',value:ctl,max:120,color:NOAH_C.ctl},{label:'Recovery Score',value:recovery,max:100,color:NOAH_C.done,unit:'/100'},{label:'Horas de sueño',value:sleep,max:9,color:NOAH_C.hrv,unit:'h'}].map(r=><ProgressBar key={r.label} {...r} />)}
              </div>
            </ModuloMetrica>

            <ModuloMetrica title="Sistema nervioso" subtitle="Equilibrio y respuesta" meta="Ver detalle" Icon={Brain} accent="#F472B6">
              <div style={{ paddingTop:6 }}>
                {[{label:'HRV (ms)',value:hrv_ms?Math.round(hrv_ms):null,max:100,color:NOAH_C.hrv,unit:' ms'},
                  {label:'Body Battery',value:body_battery?Math.round(body_battery):null,max:100,color:body_battery>70?NOAH_C.done:body_battery>40?NOAH_C.amber:NOAH_C.miss,unit:'/100'},
                  {label:'Stress',value:stress_avg?Math.round(stress_avg):null,max:100,color:stress_avg<25?NOAH_C.done:stress_avg<50?NOAH_C.amber:NOAH_C.miss,unit:'/100'},
                  {label:'TSB — Frescura',value:Math.max(0,(tsb||0)+30),max:60,color:tsbColor}].map(r=><ProgressBar key={r.label} {...r} />)}
                <div style={{ marginTop:8, padding:'10px 12px', background:NOAH_C.cardBg2, borderRadius:8, border:`1px solid ${NOAH_C.border}` }}>
                  <div style={{ fontSize:10, color:NOAH_C.ink4, fontWeight:600, textTransform:'uppercase', letterSpacing:1 }}>HANNA LIFE</div>
                  <div style={{ fontSize:16, fontWeight:700, color:NOAH_C.run, marginTop:3 }}>{estado?.estado?.hanna_life?.toFixed(0)||'--'} — {estado?.estado?.hanna_nivel||'sin datos'}</div>
                </div>
              </div>
            </ModuloMetrica>
          </div>
        )}

                {tab==='race' && (
        <SeccionRace atletaId={atletaId} modoAtleta={true} />
      )}

      {tab==='tecnica'&&<SeccionTecnica atletaId={id} />}

      {tab==='twin' && <TwinAtleta atletaId={id} />}

      {tab==='fuel' && <NoahFuel atletaId={id} />}

        {tab==='tests' && (
        <SeccionTests atletaId={atletaId} modoAtleta={true} />
      )}

      {tab==='perfil' && (
        <SeccionPerfil atletaId={atletaId} />
      )}

      {tab==='asistente' && (
        <SeccionAsistente atletaId={atletaId} nombre={atleta?.nombre} />
      )}

      {tab==='zonas' && (
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
            {/* Banner adaptativo según TSB actual */}
            {(() => {
              const tsb = estado?.estado?.tsb
              const ctl = estado?.estado?.ctl
              if (tsb == null) return null
              let banner = null
              if (tsb > 10) {
                banner = { color:NOAH_C.success, bg:NOAH_C.successL, border:NOAH_C.success+'40',
                  icon:CheckCircle2, msg:`Forma óptima (TSB ${tsb?.toFixed(1)}) — Podés entrenar en zonas altas con seguridad.` }
              } else if (tsb < -20) {
                banner = { color:NOAH_C.danger, bg:NOAH_C.dangerL, border:NOAH_C.danger+'40',
                  icon:AlertTriangle, msg:`Alta fatiga acumulada (TSB ${tsb?.toFixed(1)}) — Priorizá Z1-Z2. Evitá umbrales y VO2max.` }
              } else if (tsb < -10) {
                banner = { color:NOAH_C.warning, bg:NOAH_C.warningL, border:NOAH_C.warning+'40',
                  icon:Zap, msg:`En carga (TSB ${tsb?.toFixed(1)}) — Tolerás Z3-Z4 pero moderá el volumen en Z5-Z6.` }
              }
              if (!banner) return null
              return (
                <div style={{ padding:'10px 16px', borderRadius:10,
                  background:banner.bg, border:`1px solid ${banner.border}`,
                  display:'flex', alignItems:'center', gap:10 }}>
                  <banner.icon size={20} color={banner.color} style={{flexShrink:0}}/>
                  <div>
                    <div style={{fontSize:12,fontWeight:700,color:banner.color,marginBottom:2}}>
                      Recomendación según tu estado actual
                    </div>
                    <div style={{fontSize:12,color:NOAH_C.ink2}}>{banner.msg}</div>
                  </div>
                </div>
              )
            })()}
            {zonasSubTabs.length>1 && (
              <div style={{ display:'flex', gap:6 }}>
                {zonasSubTabs.map(t => {
                  const sp = SPORT[t.id]
                  const sel = subTabZonas===t.id
                  return (
                    <button key={t.id} onClick={()=>setSubTabZonas(t.id)} style={{ padding:'7px 16px', fontSize:12, fontWeight:sel?600:400, color:sel?sp.color:NOAH_C.ink3, background:sel?sp.light:'transparent', border:`1.5px solid ${sel?sp.color+'44':NOAH_C.border}`, borderRadius:8, cursor:'pointer', display:'flex', alignItems:'center', gap:6 }}>
                      <sp.Icon size={14} color={sp.color} />
                      {t.label}
                    </button>
                  )
                })}
              </div>
            )}
            {subTabZonas==='running' && <div style={{ background:NOAH_C.cardBg, borderRadius:12, padding:20, border:`1px solid ${NOAH_C.border}` }}><div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:14 }}><div style={{ display:'flex', alignItems:'center', gap:8 }}><IconRun size={18} color={NOAH_C.run} /><span style={{ fontSize:16, fontWeight:700, color:NOAH_C.ink }}>Zonas Running</span></div><div style={{ fontSize:13, color:NOAH_C.ink3 }}>LTHR <b style={{ color:NOAH_C.run }}>{atleta?.lthr_run}</b> bpm</div></div><ZonasRunningTable zonas={zonasRun} lthr={atleta?.lthr_run} /></div>}
            {subTabZonas==='cycling' && <div style={{ background:NOAH_C.cardBg, borderRadius:12, padding:20, border:`1px solid ${NOAH_C.border}` }}><div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:14 }}><div style={{ display:'flex', alignItems:'center', gap:8 }}><IconBike size={18} color={NOAH_C.bike} /><span style={{ fontSize:16, fontWeight:700, color:NOAH_C.ink }}>Zonas Ciclismo</span></div><div style={{ fontSize:13, color:NOAH_C.ink3 }}>FTP <b style={{ color:NOAH_C.bike }}>{zonasBike?.ftp}</b>W</div></div><ZonasCyclingTable zonas={zonasBike} /></div>}
            {subTabZonas==='swimming' && <div style={{ background:NOAH_C.cardBg, borderRadius:12, padding:20, border:`1px solid ${NOAH_C.border}` }}><div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:14 }}><div style={{ display:'flex', alignItems:'center', gap:8 }}><IconSwim size={18} color={NOAH_C.swim} /><span style={{ fontSize:16, fontWeight:700, color:NOAH_C.ink }}>Zonas Natación</span></div><div style={{ fontSize:13, color:NOAH_C.ink3 }}>CSS <b style={{ color:NOAH_C.swim }}>{zonasSwim?.css ? `${Math.floor(zonasSwim.css)}:${String(Math.round((zonasSwim.css%1)*60)).padStart(2,'0')}` : '--'}</b> /100m</div></div><ZonasSwimTable zonas={zonasSwim} /></div>}
          </div>
        )}
      </div>
    </div>
  )
}


function ModuloMetrica({ title, subtitle, meta, Icon, accent = NOAH_C.run, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen)
  const gid = 'wv_' + String(title).replace(/[^a-zA-Z]/g, '')
  return (
    <div style={{
      position: 'relative', borderRadius: 18, overflow: 'hidden',
      border: `1px solid ${accent}55`,
      background: `linear-gradient(135deg, ${accent}16 0%, rgba(10,14,26,0.86) 46%, rgba(10,14,26,0.96) 100%)`,
      boxShadow: open
        ? `0 16px 40px -16px rgba(0,0,0,0.6), 0 0 34px -10px ${accent}55, inset 0 1px 0 rgba(255,255,255,0.05)`
        : `0 10px 26px -14px rgba(0,0,0,0.5), 0 0 18px -11px ${accent}44, inset 0 1px 0 rgba(255,255,255,0.04)`,
      transition: 'all .25s ease',
    }}>
      {/* ondas de fondo tenues (decorativo, tintadas al acento) */}
      <svg viewBox="0 0 400 120" preserveAspectRatio="none"
        style={{ position: 'absolute', right: 0, bottom: 0, width: '64%', height: '100%', opacity: 0.55, pointerEvents: 'none' }}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={accent} stopOpacity="0" />
            <stop offset="100%" stopColor={accent} stopOpacity="0.6" />
          </linearGradient>
        </defs>
        <path d="M0,78 C80,58 120,100 200,76 C280,54 330,96 400,70" fill="none" stroke={`url(#${gid})`} strokeWidth="1.5" />
        <path d="M0,96 C70,80 130,112 210,92 C290,74 340,110 400,86" fill="none" stroke={`url(#${gid})`} strokeWidth="1" opacity="0.6" />
      </svg>

      <div onClick={() => setOpen(o => !o)} style={{
        position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', gap: 14,
        padding: '16px 18px', cursor: 'pointer', userSelect: 'none',
      }}>
        <div style={{
          width: 46, height: 46, borderRadius: '50%', flexShrink: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: `radial-gradient(circle at 30% 30%, ${accent}3d, ${accent}12)`,
          border: `1px solid ${accent}66`,
          boxShadow: `0 0 18px -4px ${accent}88, inset 0 0 10px -4px ${accent}66`,
        }}>
          <Icon size={20} color={accent} strokeWidth={2} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#fff', letterSpacing: 0.4, textTransform: 'uppercase' }}>{title}</div>
          {subtitle && <div style={{ fontSize: 11.5, color: NOAH_C.ink3, marginTop: 2 }}>{subtitle}</div>}
        </div>
        {meta && !open && <span style={{ fontSize: 11.5, color: NOAH_C.ink2, fontWeight: 600, marginRight: 4, whiteSpace: 'nowrap' }}>{meta}</span>}
        <ChevronRight size={20} color={accent}
          style={{ flexShrink: 0, transform: open ? 'rotate(90deg)' : 'none', transition: 'transform .25s ease' }} />
      </div>
      {open && <div style={{ position: 'relative', zIndex: 1, padding: '2px 16px 16px' }}>{children}</div>}
    </div>
  )
}


function ResumenCumplimiento({ atletaId }) {
  const [data, setData]       = useState(null)
  const [loading, setLoading] = useState(true)
  const [dias, setDias]       = useState(30)

  useEffect(() => {
    if (!atletaId) return
    setLoading(true)
    authFetch(`${API}/atletas/${atletaId}/resumen_cumplimiento?dias=${dias}`)
      .then(r => r.json())
      .then(r => { setData(r.data); setLoading(false) })
      .catch(() => setLoading(false))
  }, [atletaId, dias])

  if (loading) return (
    <div style={{background:NOAH_C.cardBg,borderRadius:12,padding:20,border:`1px solid ${NOAH_C.border}`,
      textAlign:'center',color:NOAH_C.ink3,fontSize:12}}>Cargando resumen...</div>
  )
  if (!data) return null

  const pct = data.pct_horas
  const pctColor = pct == null ? NOAH_C.ink3 : pct >= 90 ? NOAH_C.done : pct >= 70 ? NOAH_C.amber : NOAH_C.miss

  return (
    <div style={{background:NOAH_C.cardBg,borderRadius:12,padding:20,border:`1px solid ${NOAH_C.border}`}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:14}}>
        <div style={{fontSize:11,fontWeight:600,color:NOAH_C.ink3,letterSpacing:0.8,textTransform:'uppercase'}}>
          Cumplimiento — {data.periodo_dias} días
        </div>
        <select value={dias} onChange={e=>setDias(Number(e.target.value))} style={{
          padding:'4px 8px', borderRadius:6, border:`1px solid ${NOAH_C.border}`,
          background:NOAH_C.cardBg2, color:NOAH_C.ink, fontSize:11,
        }}>
          <option value={7}>7 días</option>
          <option value={30}>30 días</option>
          <option value={90}>90 días</option>
        </select>
      </div>

      <div style={{display:'flex',alignItems:'baseline',gap:8,marginBottom:4}}>
        <span style={{fontSize:28,fontWeight:800,color:pctColor}}>{pct != null ? `${pct}%` : '--'}</span>
        <span style={{fontSize:12,color:NOAH_C.ink3}}>de las horas prescriptas</span>
      </div>
      <div style={{fontSize:11,color:NOAH_C.ink4,marginBottom:16}}>
        {data.horas_realizadas}h realizadas de {data.horas_prescriptas}h planificadas
      </div>

      <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:10}}>
        {[
          {label:'Completadas', value:data.sesiones_completadas, color:NOAH_C.done},
          {label:'No realizadas', value:data.sesiones_no_realizadas, color:NOAH_C.miss},
          {label:'Extra (no planificadas)', value:data.sesiones_extra, color:NOAH_C.amber},
        ].map(({label,value,color}) => (
          <div key={label} style={{background:NOAH_C.cardBg2,borderRadius:8,padding:'10px 12px',
            border:`1px solid ${NOAH_C.border}`,textAlign:'center'}}>
            <div style={{fontSize:20,fontWeight:800,color}}>{value}</div>
            <div style={{fontSize:9,color:NOAH_C.ink4,marginTop:2,lineHeight:1.3}}>{label}</div>
          </div>
        ))}
      </div>
    </div>
  )
}


function CtlPorDeporteAtleta({ atletaId }) {
  const [data, setData]       = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!atletaId) return
    setLoading(true)
    authFetch(`${API}/atletas/${atletaId}/ctl_por_deporte`)
      .then(r => r.json())
      .then(r => { setData(r.data); setLoading(false) })
      .catch(() => setLoading(false))
  }, [atletaId])

  if (loading) return (
    <div style={{textAlign:'center',color:NOAH_C.ink3,fontSize:12,padding:'12px 0'}}>Cargando...</div>
  )
  if (!data) return null

  const DEPORTES = [
    {key:'running',  label:'🏃 Running',  color:NOAH_C.run || '#8B5CF6'},
    {key:'cycling',  label:'🚴 Ciclismo', color:NOAH_C.bike || '#38BDF8'},
    {key:'swimming', label:'🏊 Natación', color:NOAH_C.swim || '#34D399'},
  ]

  const conDatos = DEPORTES.filter(d => data[d.key])
  if (conDatos.length === 0) return null

  return (
    <div>
      <div style={{ fontSize:11, fontWeight:600, color:NOAH_C.ink3, letterSpacing:0.8, textTransform:'uppercase', marginBottom:14 }}>
        CTL / ATL / TSB por deporte
      </div>
      <div style={{display:'grid',gridTemplateColumns:`repeat(${conDatos.length},1fr)`,gap:18}}>
        {conDatos.map(({key,label,color}) => {
          const d = data[key]
          const tsbColor = d.tsb>5?NOAH_C.done:d.tsb<-15?NOAH_C.miss:NOAH_C.amber
          return (
            <div key={key} style={{borderTop:`2px solid ${color}`,paddingTop:10}}>
              <div style={{fontSize:12,fontWeight:700,color,marginBottom:8}}>{label}</div>
              <div style={{display:'flex',flexDirection:'column',gap:4}}>
                <div style={{display:'flex',justifyContent:'space-between'}}>
                  <span style={{fontSize:11,color:NOAH_C.ink3}}>CTL</span>
                  <span style={{fontSize:12,fontWeight:700,color:NOAH_C.ink}}>{d.ctl}</span>
                </div>
                <div style={{display:'flex',justifyContent:'space-between'}}>
                  <span style={{fontSize:11,color:NOAH_C.ink3}}>ATL</span>
                  <span style={{fontSize:12,fontWeight:700,color:NOAH_C.ink}}>{d.atl}</span>
                </div>
                <div style={{display:'flex',justifyContent:'space-between'}}>
                  <span style={{fontSize:11,color:NOAH_C.ink3}}>TSB</span>
                  <span style={{fontSize:12,fontWeight:700,color:tsbColor}}>{d.tsb}</span>
                </div>
              </div>
              <div style={{fontSize:9,color:NOAH_C.ink4,marginTop:8}}>
                {d.total_sesiones} sesiones · últ. {d.ultima_fecha_con_datos}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}


function ProyeccionMultideporte({ atletaId }) {
  const [data, setData]       = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!atletaId) return
    setLoading(true)
    authFetch(`${API}/atletas/${atletaId}/proyeccion_multideporte`)
      .then(r => r.json())
      .then(r => { setData(r.data); setLoading(false) })
      .catch(() => setLoading(false))
  }, [atletaId])

  if (loading) return (
    <div style={{textAlign:'center',color:NOAH_C.ink3,fontSize:12,padding:'12px 0'}}>Calculando proyección...</div>
  )
  if (!data || data.msg) return (
    <div style={{textAlign:'center',color:NOAH_C.ink3,fontSize:12,padding:'12px 0'}}>
      {data?.msg || 'Sin datos de proyección todavía'}
    </div>
  )

  const DEPORTES = [
    {key:'running',  label:'Running',  color:'#E65B45'},
    {key:'cycling',  label:'Ciclismo', color:'#78866B'},
    {key:'swimming', label:'Natación', color:'#4F8CC9'},
  ]
  const conDatos = DEPORTES.filter(d => data[d.key])
  if (conDatos.length === 0) return null

  return (
    <div>
      <div style={{ fontSize:11, fontWeight:600, color:NOAH_C.ink3, letterSpacing:0.8, textTransform:'uppercase', marginBottom:6 }}>
        Proyección hacia la carrera — por disciplina
      </div>
      <div style={{ fontSize:11, color:NOAH_C.ink4, marginBottom:16 }}>
        Fecha límite de carga = último día para seguir sumando antes de tener que empezar a bajar (taper)
      </div>
      <div style={{display:'flex',flexDirection:'column',gap:20}}>
        {conDatos.map(({key,label,color}) => {
          const d = data[key]
          return (
            <div key={key} style={{borderTop:`2px solid ${color}`,paddingTop:12}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:6}}>
                <span style={{fontSize:12,fontWeight:700,color}}>{label}</span>
                {!d.invariantes_ok && (
                  <span style={{fontSize:9,fontWeight:700,color:NOAH_C.miss,background:`${NOAH_C.miss}18`,padding:'2px 7px',borderRadius:99}}>⚠ revisar</span>
                )}
              </div>
              <div style={{display:'flex',gap:16,flexWrap:'wrap',fontSize:11,color:NOAH_C.ink3,marginBottom:6}}>
                <span>CTL actual <b style={{color:NOAH_C.ink}}>{d.ctl_actual ?? '--'}</b></span>
                <span>CTL pico <b style={{color:NOAH_C.ink}}>{d.ctl_pico ?? '--'}</b></span>
                <span>TSB en carrera <b style={{color:NOAH_C.ink}}>{d.tsb_carrera_A ?? '--'}</b></span>
              </div>
              <div style={{fontSize:12,fontWeight:700,color:NOAH_C.amber}}>
                📅 Fecha límite de carga: {d.fecha_inicio_taper || '--'}
              </div>
              {d.notas?.length > 0 && (
                <div style={{marginTop:6,display:'flex',flexDirection:'column',gap:2}}>
                  {d.notas.map((n,i) => (
                    <div key={i} style={{fontSize:10,color:n.startsWith('⚠')?NOAH_C.miss:NOAH_C.ink4}}>{n}</div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}




// ── Reserva energética (RUN/SWIM) — reproducción fiel de la referencia:
//    un único gráfico con las TRES curvas reales del backend
//    (glucógeno cian · D-bal dorado · energía magenta), panel de reservas
//    al final, fila de datos de sesión, tabs de navegación y bloque de
//    explicaciones. NO se toca el backend ni las fórmulas: todo sale de
//    /dbal_running (samples.glyc_pct/dbal_pct/energia_pct, metricas.*).
const ER_C = {
  bg:    '#0A0F1E',
  gluc:  '#2DE2F0',   // cian eléctrico
  dbal:  '#FDE047',   // amarillo limpio (no naranja)
  ener:  '#F472B6',   // magenta
  crit:  '#FF5470',   // rojo SOLO para la zona crítica 30%
}
// Catálogo de TODAS las series posibles (se eligen según deporte).
const ER_ALLSERIES = {
  gluc: { key:'glyc_pct',    id:'gluc', label:'Glucógeno', color:ER_C.gluc, Icon:Flame },
  dbal: { key:'dbal_pct',    id:'dbal', label:'D-bal',     color:ER_C.dbal, Icon:Zap },
  ener: { key:'energia_pct', id:'ener', label:'Energía',   color:ER_C.ener, Icon:BatteryFull },
  wbal: { key:'wbal_pct',    id:'wbal', label:"W'bal",     color:ER_C.dbal, Icon:Zap },
}
// Config por deporte: mismo panel visual, datos reales de cada motor.
// run/swim -> glucógeno+D-bal+energía ; bike -> W'bal (no tiene glucógeno).
const ER_SPORT = {
  running:  { ep:'dbal_running',  seriesIds:['gluc','dbal','ener'], paceKey:'pace',      paceUnit:'/km',   hasReadiness:true,  badge:'ESTIMACIÓN', subt:'Evolución de las reservas durante la sesión' },
  swimming: { ep:'dbal_swimming', seriesIds:['gluc','dbal','ener'], paceKey:'pace_100m', paceUnit:'/100m', hasReadiness:true,  badge:'ESTIMACIÓN', subt:'Evolución de las reservas durante la sesión' },
  cycling:  { ep:'torque_wbal',   seriesIds:['wbal'],               paceKey:null,        powerKey:'power', cadKey:'cadence',   hasReadiness:false, badge:"MODELO W′BAL", subt:"Evolución de tu W'bal (reserva anaeróbica) durante la sesión" },
}

function EnergyReserveTimeline({ atletaId, sesionId, act, sport='running' }) {
  const cfg = ER_SPORT[sport] || ER_SPORT.running
  const SER = cfg.seriesIds.map(id => ER_ALLSERIES[id])
  const [open, setOpen] = useState(false)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [hIdx, setHIdx] = useState(null)
  const [tab, setTab] = useState('resumen')

  const load = async () => {
    if (data) return
    setLoading(true)
    try {
      const r = await authFetch(`${API}/atletas/${atletaId}/sesiones/${sesionId}/${cfg.ep}`)
      const d = await r.json()
      setData(d.data || d)
    } catch {}
    setLoading(false)
  }

  useEffect(() => { setData(null); setOpen(false); setTab('resumen'); setHIdx(null) }, [sesionId, sport])
  const toggle = () => { setOpen(o => !o); if (!data) load() }

  const { samples=[], metricas={} } = data || {}
  // torque_wbal no manda 'disponible'; se deriva de que haya muestras.
  const disponible = data ? (data.disponible === true || (data.disponible === undefined && samples.length > 0)) : false
  const step = Math.max(1, Math.floor(samples.length / 440))
  const pts = samples.filter((_,i) => i % step === 0)
  const maxT = pts.length > 0 ? (pts[pts.length-1].ts_s || 1) : 1
  const fmtT = s => { const m=Math.floor(s/60), h=Math.floor(m/60); return h>0?`${h}:${String(m%60).padStart(2,'0')}`:`${m}:${String(Math.round(s%60)).padStart(2,'0')}` }
  const fP = p => { if(!p) return '--'; return `${Math.floor(p)}:${String(Math.round((p%1)*60)).padStart(2,'0')}` }

  // Geometría del gráfico único (0-100% en Y, tiempo real en X)
  const W=680, PL=40, PR=56, PT=16, PB=26, H=300
  const iW=W-PL-PR, iH=H-PT-PB
  const x = t => PL + (maxT>0 ? (t/maxT) : 0)*iW
  const y = v => PT + iH - (Math.max(0,Math.min(100,v))/100)*iH
  const ticks = Array.from({length:7},(_,i)=>Math.round(maxT*i/6))

  // Paths de las curvas reales del deporte
  const mkArr = key => pts.map(p=>({t:p.ts_s, v:p[key]})).filter(o=>o.v!=null)
  const mkP   = arr => arr.length>1 ? arr.map((o,i)=>`${i?'L':'M'}${x(o.t).toFixed(1)} ${y(o.v).toFixed(1)}`).join(' ') : ''
  const mkArea= arr => arr.length>1 ? mkP(arr)+` L${x(arr[arr.length-1].t).toFixed(1)} ${y(0).toFixed(1)} L${x(arr[0].t).toFixed(1)} ${y(0).toFixed(1)} Z` : ''

  // Valores finales reales por serie
  const lastPt = pts.length ? pts[pts.length-1] : null
  const finalOf = key => lastPt && lastPt[key]!=null ? Math.round(lastPt[key]) : null

  // Datos de sesión (reales; nada inventado) — adaptados por deporte
  const avgOf = key => { const a=pts.map(p=>p[key]).filter(v=>v!=null); return a.length ? a.reduce((x,y)=>x+y,0)/a.length : null }
  const avgHr   = avgOf('hr')!=null ? Math.round(avgOf('hr')) : null
  const avgPace = cfg.paceKey ? avgOf(cfg.paceKey) : null
  const avgPow  = cfg.powerKey ? (avgOf(cfg.powerKey)!=null?Math.round(avgOf(cfg.powerKey)):null) : null
  const avgCad  = cfg.cadKey ? (avgOf(cfg.cadKey)!=null?Math.round(avgOf(cfg.cadKey)):null) : null
  const durMin  = metricas.duracion_min!=null ? metricas.duracion_min : (maxT/60)
  const distKm  = act && act.distance_km!=null ? Number(act.distance_km) : null
  const csPace  = metricas.cs_pace!=null ? metricas.cs_pace : metricas.css_min100
  const readiness = metricas.readiness
  const glycGast  = metricas.glyc_consumido_g!=null ? Math.round(metricas.glyc_consumido_g) : null
  const npW       = metricas.np_watts

  const hP = hIdx!=null && hIdx<pts.length ? pts[hIdx] : null
  const onMouse = e => {
    const r = e.currentTarget.getBoundingClientRect()
    const ratio = (e.clientX-r.left-(PL*(r.width/W))) / (iW*(r.width/W))
    const idx = Math.round(ratio*(pts.length-1))
    if(idx>=0 && idx<pts.length) setHIdx(idx); else setHIdx(null)
  }

  // Tabs dinámicos según deporte (navegación, no duplican cifras)
  const tabs = [{id:'resumen',label:'Resumen'}, ...SER.map(s=>({id:s.id,label:s.label})),
    (sport==='cycling' ? {id:'pot',label:'Potencia'} : {id:'css',label: sport==='swimming'?'CSS':'Ritmo crítico'}),
    ...(cfg.hasReadiness ? [{id:'ready',label:'Readiness'}] : [])]
  const SUMMARY_TABS = ['resumen','css','pot','ready']
  const emph = s => SUMMARY_TABS.includes(tab) || tab===s.id

  const fmtDur = m => { const h=Math.floor(m/60), mm=Math.round(m%60); return h>0?`${h}h ${mm}m`:`${mm}m` }
  const statsRow = sport==='cycling'
    ? [['Duración', durMin!=null?fmtDur(durMin):'--'], ['Distancia', distKm!=null?`${distKm.toFixed(1)} km`:'--'], ['Potencia prom.', avgPow!=null?`${avgPow} W`:'--'], ['Cadencia prom.', avgCad!=null?`${avgCad} rpm`:'--']]
    : [['Duración', durMin!=null?fmtDur(durMin):'--'], ['Distancia', distKm!=null?`${distKm.toFixed(1)} km`:'--'], ['Ritmo prom.', avgPace?`${fP(avgPace)}${cfg.paceUnit}`:'--'], ['FC prom.', avgHr!=null?`${avgHr} bpm`:'--']]

  return (
    <div style={{
      borderRadius: 22, overflow: 'hidden',
      background: 'linear-gradient(165deg, #1C211C 0%, #13160F 100%)',
      border: '1px solid rgba(255,255,255,0.08)',
      boxShadow: '0 22px 48px -18px rgba(41,45,41,0.55), inset 0 1px 0 rgba(255,255,255,0.08)',
      padding:'14px',
    }}>
      {/* Sin título: isla oscura que flota sola. */}
      <button onClick={toggle} style={{
        display:'flex', alignItems:'center', gap:10, width:'100%',
        padding:'11px 13px', borderRadius:12, fontSize:13, fontWeight:700,
        background: open ? 'rgba(120,134,107,0.16)' : 'rgba(255,255,255,0.03)',
        border:`1px solid ${open ? 'rgba(120,134,107,0.45)' : 'rgba(255,255,255,0.07)'}`,
        color: open ? '#C5D1B8' : 'rgba(255,255,255,0.85)',
        cursor:'pointer', transition:'all 0.15s', textAlign:'left',
      }}>
        <BatteryFull size={15} color={open ? '#9DB089' : '#E65B45'}/>
        <span style={{ flex:1 }}>{loading ? 'Calculando...' : 'Reserva energética'}</span>
        <span style={{ fontSize:10, fontWeight:600, color:'rgba(255,255,255,0.4)' }}>Ver análisis</span>
        <ChevronRight size={14} color="rgba(255,255,255,0.4)"
          style={{ transform: open ? 'rotate(90deg)' : 'none', transition:'transform 0.2s' }}/>
      </button>

      {open && data && disponible && (
        <div style={{marginTop:14, padding:'2px'}}>
          <style>{`
            .er-main{display:flex;flex-direction:column;gap:14px}
            .er-chart{width:100%}
            .er-reserves{width:100%;display:flex;flex-direction:column;gap:8px}
            .er-rescards{display:flex;flex-direction:row;gap:10px}
            .er-rescards>div{flex:1;min-width:0}
            .er-resnum{font-size:26px;font-weight:800;line-height:1;letter-spacing:-0.5px}
            @media(max-width:560px){
              .er-rescards{gap:7px}
              .er-rescards>div{padding:9px 8px}
              .er-resnum{font-size:18px}
            }
          `}</style>

          {/* Título de sección */}
          <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:16, padding:'0 2px'}}>
            <div style={{width:40,height:40,borderRadius:12,display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,
              background:`linear-gradient(135deg, ${SER[0].color}2e, ${SER[SER.length-1].color}2e)`,border:'1px solid rgba(255,255,255,0.12)',boxShadow:`0 0 18px -6px ${SER[0].color}`}}>
              <BatteryFull size={20} color={SER[0].color}/>
            </div>
            <div>
              <div style={{fontSize:20,fontWeight:800,color:'#F3F4F6',letterSpacing:'-0.4px'}}>Reserva energética</div>
              <div style={{fontSize:11.5,color:'rgba(255,255,255,0.45)',marginTop:2,fontWeight:500}}>{cfg.subt}</div>
            </div>
          </div>

          {/* Lectura del punto (fija) */}
          <div style={{fontSize:11.5, minHeight:20, marginBottom:12, padding:'7px 11px', borderRadius:9,
            background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.08)'}}>
            {hP ? <span style={{color:'rgba(255,255,255,0.85)'}}>min <b style={{color:'#fff'}}>{fmtT(hP.ts_s)}</b>
                   {SER.map(s=><span key={s.id}> · {s.label} <b style={{color:s.color}}>{hP[s.key]!=null?Math.round(hP[s.key]):'--'}%</b></span>)}
                   {cfg.paceKey && hP[cfg.paceKey]!=null?<> · Ritmo <b style={{color:'#fff'}}>{fP(hP[cfg.paceKey])}{cfg.paceUnit}</b></>:null}
                   {cfg.powerKey && hP[cfg.powerKey]!=null?<> · Potencia <b style={{color:'#fff'}}>{Math.round(hP[cfg.powerKey])} W</b></>:null}
                   {cfg.cadKey && hP[cfg.cadKey]!=null?<> · Cad <b style={{color:'#fff'}}>{Math.round(hP[cfg.cadKey])} rpm</b></>:null}
                   {hP.hr!=null?<> · FC <b style={{color:'#fff'}}>{hP.hr} bpm</b></>:null}</span>
                 : <span style={{color:'rgba(255,255,255,0.4)'}}>Pasá el cursor por el gráfico para leer cada momento.</span>}
          </div>

          {/* Área principal: gráfico (3 curvas) + panel RESERVAS AL FINAL */}
          <div className="er-main">
            {/* GRÁFICO */}
            <div className="er-chart">
              <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{display:'block'}} onMouseMove={onMouse} onMouseLeave={()=>setHIdx(null)}>
                <defs>
                  {SER.map(s=>(
                    <linearGradient key={s.id} id={`erG_${s.id}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={s.color} stopOpacity="0.22"/>
                      <stop offset="70%" stopColor={s.color} stopOpacity="0.04"/>
                      <stop offset="100%" stopColor={s.color} stopOpacity="0"/>
                    </linearGradient>
                  ))}
                  <filter id="erGlow" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="3.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
                </defs>

                {/* zona crítica <30% */}
                <rect x={PL} y={y(30)} width={iW} height={(PT+iH)-y(30)} fill="rgba(255,84,112,0.07)"/>
                <line x1={PL} y1={y(30)} x2={W-PR} y2={y(30)} stroke="rgba(255,84,112,0.6)" strokeDasharray="5 4" strokeWidth="1.1"/>
                <text x={W-PR} y={y(30)-5} textAnchor="end" fontSize="12" fontWeight="700" fill={ER_C.crit}>Zona crítica &lt;30%</text>

                {/* grilla + ejes */}
                {[0,25,50,75,100].map(v=><line key={v} x1={PL} y1={y(v)} x2={W-PR} y2={y(v)} stroke="rgba(255,255,255,0.05)"/>)}
                {[0,25,50,75,100].map(v=><text key={v} x={PL-6} y={y(v)+4} textAnchor="end" fontSize="11.5" fill="rgba(255,255,255,0.42)">{v}%</text>)}
                {ticks.map(t=><text key={t} x={x(t)} y={H-6} textAnchor="middle" fontSize="11.5" fill="rgba(255,255,255,0.42)">{fmtT(t)}</text>)}

                {/* áreas (solo curvas resaltadas) */}
                {SER.map(s=>{ const a=mkArr(s.key); const ar=mkArea(a); return (emph(s)&&ar)?<path key={'a'+s.id} d={ar} fill={`url(#erG_${s.id})`}/>:null })}

                {/* curvas: glow + línea nítida */}
                {SER.map(s=>{ const a=mkArr(s.key); const p=mkP(a); if(!p) return null; const on=emph(s)
                  return <g key={'l'+s.id} opacity={on?1:0.14}>
                    {on && <path d={p} fill="none" stroke={s.color} strokeWidth="5.5" opacity="0.5" filter="url(#erGlow)" strokeLinejoin="round" strokeLinecap="round"/>}
                    <path d={p} fill="none" stroke={s.color} strokeWidth={on?2.4:1.4} strokeLinejoin="round" strokeLinecap="round"/>
                  </g> })}

                {/* etiquetas numéricas finales alineadas con cada curva */}
                {SER.map(s=>{ const fv=finalOf(s.key); if(fv==null||!emph(s)) return null
                  return <g key={'t'+s.id}>
                    <rect x={W-PR+3} y={y(fv)-10} width="52" height="20" rx="5" fill={`${s.color}22`} stroke={s.color} strokeWidth="0.9"/>
                    <text x={W-PR+29} y={y(fv)+4} textAnchor="middle" fontSize="12" fontWeight="800" fill={s.color}>{fv}%</text>
                  </g> })}

                {/* cursor */}
                {hP && <>
                  <line x1={x(hP.ts_s)} y1={PT} x2={x(hP.ts_s)} y2={PT+iH} stroke="rgba(255,255,255,0.28)" strokeDasharray="3 3"/>
                  {SER.map(s=> (emph(s)&&hP[s.key]!=null) ? <circle key={'c'+s.id} cx={x(hP.ts_s)} cy={y(hP[s.key])} r="4" fill={s.color} stroke={ER_C.bg} strokeWidth="2"/> : null)}
                </>}
              </svg>

              {/* leyenda */}
              <div style={{display:'flex',flexWrap:'wrap',gap:14,marginTop:8,padding:'0 2px'}}>
                {SER.map(s=>(
                  <span key={s.id} style={{fontSize:11,fontWeight:700,display:'flex',alignItems:'center',gap:6,color:emph(s)?'rgba(255,255,255,0.9)':'rgba(255,255,255,0.35)'}}>
                    <s.Icon size={13} color={emph(s)?s.color:'rgba(255,255,255,0.35)'}/>
                    <span style={{width:16,height:3,borderRadius:2,background:s.color,boxShadow:emph(s)?`0 0 8px ${s.color}`:'none'}}/>{s.label}
                  </span>
                ))}
                <span style={{fontSize:9,color:'rgba(255,255,255,0.35)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:6,padding:'2px 8px',letterSpacing:'0.4px',fontWeight:600,marginLeft:'auto'}}>{cfg.badge}</span>
              </div>
            </div>

            {/* PANEL RESERVAS AL FINAL */}
            <div className="er-reserves">
              <div style={{fontSize:9.5,color:'rgba(255,255,255,0.42)',letterSpacing:'1px',textTransform:'uppercase',fontWeight:800}}>Reservas al final</div>
              <div className="er-rescards">
              {SER.map(s=>{ const fv=finalOf(s.key); const crit=fv!=null&&fv<30
                return (
                  <div key={s.id} style={{padding:'11px 13px',borderRadius:13,background:`linear-gradient(180deg, ${s.color}14, rgba(255,255,255,0.015))`,border:`1px solid ${s.color}3a`}}>
                    <div style={{display:'flex',alignItems:'center',gap:7,marginBottom:6}}>
                      <s.Icon size={14} color={s.color}/>
                      <span style={{fontSize:10.5,fontWeight:700,color:'rgba(255,255,255,0.72)',letterSpacing:'0.3px'}}>{s.label}</span>
                    </div>
                    <div className="er-resnum" style={{color:s.color}}>{fv!=null?`${fv}%`:'--'}</div>
                    <div style={{height:5,borderRadius:3,marginTop:8,background:'rgba(255,255,255,0.08)',overflow:'hidden'}}>
                      <div style={{height:'100%',width:`${fv!=null?Math.max(0,Math.min(100,fv)):0}%`,background:s.color,boxShadow:`0 0 6px ${s.color}`,borderRadius:3}}/>
                    </div>
                    {crit && <div style={{fontSize:9,color:ER_C.crit,fontWeight:700,marginTop:5}}>zona crítica</div>}
                  </div>
                ) })}
              </div>
            </div>
          </div>

          {/* Fila de datos de la sesión */}
          <div style={{display:'flex',flexWrap:'wrap',gap:0,marginTop:16,borderRadius:13,overflow:'hidden',border:'1px solid rgba(255,255,255,0.08)',background:'rgba(255,255,255,0.025)'}}>
            {statsRow.map(([l,v],i)=>(
              <div key={i} style={{flex:'1 1 110px',padding:'11px 14px',borderLeft:i?'1px solid rgba(255,255,255,0.07)':'none'}}>
                <div style={{fontSize:9,color:'rgba(255,255,255,0.4)',letterSpacing:'0.6px',textTransform:'uppercase',fontWeight:700}}>{l}</div>
                <div style={{fontSize:16,fontWeight:800,color:'#EEF2F6',marginTop:3,letterSpacing:'-0.3px'}}>{v}</div>
              </div>
            ))}
          </div>

          {/* Tabs de navegación */}
          <div style={{display:'flex',flexWrap:'wrap',gap:6,marginTop:16,marginBottom:14}}>
            {tabs.map(t=>{ const sel=tab===t.id; const sc = ER_ALLSERIES[t.id]?ER_ALLSERIES[t.id].color:'#7DD3FC'
              return (
                <button key={t.id} onClick={()=>setTab(t.id)} style={{
                  padding:'7px 13px',borderRadius:10,fontSize:11.5,fontWeight:700,cursor:'pointer',transition:'all 0.15s',
                  background: sel?`${sc}1c`:'rgba(255,255,255,0.03)',
                  border:`1px solid ${sel?`${sc}70`:'rgba(255,255,255,0.08)'}`,
                  color: sel?sc:'rgba(255,255,255,0.6)',
                  boxShadow: sel?`0 0 14px -4px ${sc}`:'none',
                }}>{t.label}</button>
              ) })}
          </div>

          {/* Panel inferior de explicaciones */}
          <div style={{display:'flex',flexWrap:'wrap',gap:0,borderRadius:14,overflow:'hidden',border:'1px solid rgba(255,255,255,0.08)',background:'rgba(255,255,255,0.02)'}}>
            {(() => {
              const blocksRunSwim = {
                resumen: [
                  { c:ER_C.gluc, ic:Flame, t:'Glucógeno', tag:'ESTIMACIÓN', d:`Combustible de hidratos en músculo e hígado. Empezaste con ~${metricas.glyc_inicio_pct!=null?Math.round(metricas.glyc_inicio_pct):100}% y terminaste en ${finalOf('glyc_pct')??'--'}%.` },
                  { c:ER_C.dbal, ic:Zap, t:'D-bal', tag:'MODELO', d:`Capacidad anaeróbica disponible (D′ de tu perfil CS/D′). Baja SOLO cuando vas por encima de tu ritmo crítico y se recupera al aflojar.` },
                  { c:ER_C.ener, ic:BatteryFull, t:'Energía', tag:'DERIVADA', d:`Índice combinado (25% D-bal + 75% glucógeno). Resumen general, no una medición directa.` },
                  { c:ER_C.crit, ic:AlertTriangle, t:'Zona crítica <30%', tag:null, d:`Por debajo del 30% el rendimiento cae: hay que dosificar o reponer. La línea roja la marca en el gráfico.` },
                ],
                gluc: [
                  { c:ER_C.gluc, ic:Flame, t:'Glucógeno', tag:'ESTIMACIÓN', d:`Reserva de hidratos. Gastaste ≈${glycGast??'--'} g (${glycGast!=null?glycGast*4:'--'} kcal) y quedaste en ${finalOf('glyc_pct')??'--'}%.` },
                  { c:ER_C.crit, ic:AlertTriangle, t:'Zona crítica <30%', tag:null, d:`Si la curva cian cruza la línea roja conviene ingerir hidratos durante la actividad.` },
                ],
                dbal: [
                  { c:ER_C.dbal, ic:Zap, t:'D-bal', tag:'MODELO', d:`Balance de D′ (capacidad anaeróbica). Mínimo de la sesión: ${metricas.dbal_min_pct!=null?Math.round(metricas.dbal_min_pct):'--'}%. Se vacía en los picos por encima del ritmo crítico y se rellena al bajar la intensidad.` },
                  { c:'#7DD3FC', ic:Activity, t:'Cómo leerlo', tag:null, d:`Si se mantiene en 100% es que fue todo por debajo de tu ritmo crítico (rodaje fácil): no tocaste la reserva anaeróbica.` },
                ],
                ener: [
                  { c:ER_C.ener, ic:BatteryFull, t:'Energía', tag:'DERIVADA', d:`Índice combinado (25% D-bal + 75% glucógeno). Terminaste en ${finalOf('energia_pct')??'--'}%. Es un resumen, no una medición fisiológica directa.` },
                  { c:ER_C.crit, ic:AlertTriangle, t:'Limitación', tag:null, d:`Al ser una combinación de dos estimaciones, usala como tendencia general, no como valor exacto.` },
                ],
                css: [
                  { c:'#7DD3FC', ic:Activity, t:sport==='swimming'?'CSS (velocidad crítica)':'Ritmo crítico (CS)', tag:'MODELO', d:`Ritmo sostenible estimado de tu perfil ${sport==='swimming'?'CSS':'CS/D′'}: ${csPace?`${fP(csPace)}${cfg.paceUnit}`:'--'}. Es el umbral que podés aguantar largo.` },
                  { c:'#fff', ic:sport==='swimming'?Waves:Footprints, t:'Tu sesión', tag:null, d:`Ritmo promedio de hoy: ${avgPace?`${fP(avgPace)}${cfg.paceUnit}`:'--'}. Comparalo con el umbral para ver cuán exigente fue.` },
                ],
                ready: [
                  { c:'#4ADE80', ic:HeartPulse, t:'Readiness', tag:'HANNA LIFE', d:`Disponibilidad de arranque: ${readiness!=null?Math.round(readiness):'--'}%. Ajusta las reservas iniciales según tu descanso y carga reciente.` },
                  { c:'#7DD3FC', ic:Activity, t:'Cómo influye', tag:null, d:`Con readiness bajo, las curvas parten de un nivel menor: menos margen antes de la zona crítica.` },
                ],
              }
              const blocksCycling = {
                resumen: [
                  { c:ER_C.dbal, ic:Zap, t:"W'bal", tag:"MODELO", d:`Reserva anaeróbica (W′, Skiba 2012) sobre tu potencia crítica (CP). Se vacía cuando pedaleás por encima de CP y se recupera al aflojar. Terminaste en ${finalOf('wbal_pct')??'--'}%.` },
                  { c:ER_C.crit, ic:AlertTriangle, t:'Zona crítica <30%', tag:null, d:`Por debajo del 30% de W′ estás cerca del límite: cada pique extra cuesta mucho más. La línea roja lo marca.` },
                  { c:'#7DD3FC', ic:Activity, t:'Cómo leerlo', tag:null, d:`Si se mantiene cerca de 100% fue rodaje por debajo de tu CP; las caídas marcan los esfuerzos fuertes y la recuperación al bajar.` },
                ],
                wbal: [
                  { c:ER_C.dbal, ic:Zap, t:"W'bal", tag:'MODELO', d:`Balance de W′ (Skiba). En bici la reserva de energía se mide así — no con glucógeno. Mínimo de hoy marca cuánto apretaste por encima de tu potencia crítica.` },
                  { c:'#7DD3FC', ic:Activity, t:'Cómo influye', tag:null, d:`Cada esfuerzo sobre CP baja W′; al aflojar se rellena. Vaciarlo seguido acerca la fatiga.` },
                ],
                pot: [
                  { c:'#7DD3FC', ic:Activity, t:'Potencia', tag:'MEDICIÓN', d:`NP (potencia normalizada): ${npW?`${npW} W`:'--'}. Potencia promedio: ${avgPow!=null?`${avgPow} W`:'--'}.` },
                  { c:'#fff', ic:BikeIcon, t:'Tu sesión', tag:null, d:`Cadencia promedio: ${avgCad!=null?`${avgCad} rpm`:'--'}. El detalle de torque y cuadrantes está en el panel de abajo.` },
                ],
              }
              const blocks = sport==='cycling' ? blocksCycling : blocksRunSwim
              return (blocks[tab]||blocks.resumen).map((b,i)=>(
                <div key={i} style={{flex:'1 1 200px',minWidth:180,padding:'13px 15px',borderLeft:i?'1px solid rgba(255,255,255,0.06)':'none'}}>
                  <div style={{display:'flex',alignItems:'center',gap:7,marginBottom:6}}>
                    <b.ic size={14} color={b.c}/>
                    <span style={{fontSize:12,fontWeight:800,color:'#F3F4F6'}}>{b.t}</span>
                    {b.tag && <span style={{marginLeft:'auto',fontSize:8,color:'rgba(255,255,255,0.4)',border:'1px solid rgba(255,255,255,0.12)',borderRadius:5,padding:'1px 6px',letterSpacing:'0.4px',fontWeight:700}}>{b.tag}</span>}
                  </div>
                  <div style={{fontSize:11.5,color:'rgba(255,255,255,0.6)',lineHeight:1.5,fontWeight:500}}>{b.d}</div>
                </div>
              ))
            })()}
          </div>
        </div>
      )}
      {open && data && !data.disponible && <div style={{marginTop:12,padding:14,color:'rgba(255,255,255,0.35)',fontSize:12,textAlign:'center'}}>{data.msg}</div>}
      {open && !data && loading && <div style={{marginTop:12,padding:16,color:'rgba(255,255,255,0.35)',fontSize:12,textAlign:'center'}}>Calculando...</div>}
    </div>
  )
}


// ── SeccionPerfil — "Glass Emerald": todo lo que NOAH aprendió del atleta,
// resuelto con visualizaciones (anillo, donut, curva, medallas, chips,
// timeline) en vez de párrafos. Paleta e identidad SOLO de esta sección
// (no se toca NOAH_C global, que usan el resto de las pantallas). Usa
// exactamente los mismos campos que ya devuelve /perfil -- ningún dato
// nuevo, ningún valor inventado. Donde el backend no tiene datos todavía
// (campo.disponible === false, o no existe granularidad para una
// visualización -- ej. heatmap diario), se muestra un estado "NOAH está
// aprendiendo" en vez de "no hay suficientes datos".
// Paleta v2 oficial sobre isla grafito (perfil = tablero de datos premium del
// atleta, mismo lenguaje de islas oscuras que Mi Sesión / Técnica).
const GE = {
  bg:     '#13160F',
  glass:  '#1C211C',
  green:  '#9DB089',   // salvia (favorable / protagonista)
  cyan:   '#4F8CC9',   // azul (secundario)
  glow:   '#B8C7A8',   // salvia claro (acento suave)
  text:   '#F3F0E8',   // marfil
  text2:  'rgba(243,240,232,0.60)',
  text3:  'rgba(243,240,232,0.40)',
  danger: '#E65B45',   // coral (alerta)
  warn:   '#E0A43C',   // ámbar (atención)
  border: 'rgba(255,255,255,0.09)',
}

function SeccionPerfil({ atletaId }) {
  const [perfil, setPerfil] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [montado, setMontado] = useState(false)

  useEffect(() => {
    authFetch(`${API}/atletas/${atletaId}/perfil`)
      .then(r => r.json())
      .then(r => { setPerfil(r.data || null); setCargando(false) })
      .catch(() => setCargando(false))
  }, [atletaId])

  useEffect(() => { const t = setTimeout(() => setMontado(true), 30); return () => clearTimeout(t) }, [])

  // ── Datos fisicos editables (conectado con coach via PUT /atletas/:id) ──
  const [fisico, setFisico] = useState({ peso_kg:'', altura_cm:'', edad:'', sexo:'', objetivo_nutricional:'mantener' })
  const [editando, setEditando] = useState(false)
  const [guardandoF, setGuardandoF] = useState(false)
  const [guardadoF, setGuardadoF] = useState(false)

  useEffect(() => {
    authFetch(`${API}/atletas/${atletaId}`)
      .then(r => r.json())
      .then(r => { const a = r.data || r; setFisico({
        peso_kg: a.peso_kg || '', altura_cm: a.altura_cm || '',
        edad: a.edad || '', sexo: a.sexo || '',
        objetivo_nutricional: a.objetivo_nutricional || 'mantener' }) })
      .catch(() => {})
  }, [atletaId])

  const guardarFisico = async () => {
    setGuardandoF(true)
    try {
      await authFetch(`${API}/atletas/${atletaId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          peso_kg: fisico.peso_kg ? Number(fisico.peso_kg) : null,
          altura_cm: fisico.altura_cm ? Number(fisico.altura_cm) : null,
          edad: fisico.edad ? Number(fisico.edad) : null,
          sexo: fisico.sexo || null,
          objetivo_nutricional: fisico.objetivo_nutricional || 'mantener',
        }),
      })
      setGuardadoF(true); setEditando(false)
      setTimeout(() => setGuardadoF(false), 2000)
    } catch (e) { alert('Error guardando: ' + e.message) }
    setGuardandoF(false)
  }

  // ── Primitivas visuales ──────────────────────────────────────────────
  const Panel = ({ children, span, style, i=0 }) => (
    <div style={{
      gridColumn: span || 'auto',
      background: 'linear-gradient(165deg, #1C211C, #13160F)',
      border: `1px solid ${GE.border}`, borderRadius: 28,
      padding: '22px 22px 20px', position: 'relative', overflow: 'hidden',
      boxShadow: '0 10px 34px -14px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.04)',
      opacity: montado ? 1 : 0, transform: montado ? 'translateY(0)' : 'translateY(10px)',
      transition: `opacity 0.5s cubic-bezier(.4,0,.2,1) ${i*60}ms, transform 0.5s cubic-bezier(.4,0,.2,1) ${i*60}ms`,
      ...style,
    }}>{children}</div>
  )

  const PanelTitle = ({ children, Icon }) => (
    <div style={{ display:'flex', alignItems:'center', gap:7, marginBottom:16 }}>
      {Icon && <Icon size={13} color={GE.text2}/>}
      <span style={{ fontSize:10.5, fontWeight:600, color:GE.text2,
        textTransform:'uppercase', letterSpacing:'0.08em' }}>{children}</span>
    </div>
  )

  const Aprendiendo = ({ motivo }) => (
    <div style={{ display:'flex', alignItems:'flex-start', gap:10, padding:'6px 2px' }}>
      <Brain size={19} color={GE.glow} style={{ opacity:0.7, flexShrink:0, marginTop:1 }}/>
      <div>
        <div style={{ fontSize:12.5, fontWeight:600, color:GE.text }}>NOAH está aprendiendo</div>
        <div style={{ fontSize:10.5, color:GE.text2, marginTop:2, lineHeight:1.4 }}>
          {motivo || 'Necesita algunas sesiones más para desbloquear este análisis.'}
        </div>
      </div>
    </div>
  )

  // Explicación corta debajo de cada panel: qué mide, por qué importa,
  // cómo se lee. Sin esto, un número como "ACWR 1.29" no le dice nada a
  // nadie -- la explicación es tan parte del dato como el número mismo.
  const Nota = ({ children }) => (
    <div style={{ fontSize:10.5, color:GE.text3, lineHeight:1.55, marginTop:14,
      paddingTop:12, borderTop:`1px solid ${GE.border}` }}>{children}</div>
  )

  const Chip = ({ Icon, label, value, sub, color=GE.green, empty }) => (
    <div style={{
      display:'flex', alignItems:'center', gap:10, padding: empty ? '9px 12px' : '11px 13px',
      borderRadius:16, background:'rgba(255,255,255,0.03)', border:`1px solid ${GE.border}`, minWidth:0,
    }}>
      {empty ? (
        <>
          <Brain size={14} color={GE.text3} style={{ flexShrink:0 }}/>
          <span style={{ fontSize:10.5, color:GE.text3 }}>{label} — en aprendizaje</span>
        </>
      ) : (
        <>
          <div style={{ width:32, height:32, borderRadius:11, flexShrink:0, display:'flex',
            alignItems:'center', justifyContent:'center', background:`${color}1F` }}>
            <Icon size={16} color={color}/>
          </div>
          <div style={{ minWidth:0 }}>
            <div style={{ fontSize:9.5, fontWeight:600, color:GE.text2, textTransform:'uppercase',
              letterSpacing:'0.03em', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{label}</div>
            <div style={{ fontSize:14.5, fontWeight:700, letterSpacing:'-0.01em', color:GE.text, marginTop:1 }}>{value}</div>
            {sub && <div style={{ fontSize:9.5, color:GE.text3, marginTop:1 }}>{sub}</div>}
          </div>
        </>
      )}
    </div>
  )

  // Anillo grande respirando -- Hero
  const RingHero = ({ pct, color }) => {
    const R = 78, C = 2*Math.PI*R
    const p = Math.max(0, Math.min(100, pct ?? 0))
    return (
      <div style={{ position:'relative', width:176, height:176, flexShrink:0 }}>
        <div className="ge-breathe" style={{
          position:'absolute', inset:-6, borderRadius:'50%',
          background:`radial-gradient(circle, ${color}45 0%, transparent 68%)`, filter:'blur(14px)',
        }}/>
        <svg viewBox="0 0 176 176" style={{ width:176, height:176, position:'relative' }}>
          <circle cx="88" cy="88" r={R} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="10"/>
          <circle cx="88" cy="88" r={R} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round"
            strokeDasharray={`${(montado?p:0)/100*C} ${C}`} transform="rotate(-90 88 88)"
            style={{ transition:'stroke-dasharray 1.1s cubic-bezier(.4,0,.2,1)', filter:`drop-shadow(0 0 8px ${color}90)` }}/>
        </svg>
        <div style={{ position:'absolute', inset:0, display:'flex', flexDirection:'column',
          alignItems:'center', justifyContent:'center' }}>
          <span style={{ fontSize:34, fontWeight:700, letterSpacing:'-0.03em', color:GE.text, lineHeight:1 }}>{Math.round(p)}%</span>
        </div>
      </div>
    )
  }

  // Donut de 3 sectores -- Cómo entrena
  const Donut = ({ segs }) => {
    const R = 52, C = 2*Math.PI*R
    let acc = 0
    return (
      <svg viewBox="0 0 130 130" style={{ width:130, height:130 }}>
        <circle cx="65" cy="65" r={R} fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="14"/>
        {segs.map((s,i) => {
          const frac = (montado ? s.val : 0) / 100
          const el = (
            <circle key={i} cx="65" cy="65" r={R} fill="none" stroke={s.color} strokeWidth="14" strokeLinecap="butt"
              strokeDasharray={`${frac*C} ${C}`} strokeDashoffset={-(acc/100)*C}
              transform="rotate(-90 65 65)"
              style={{ transition:`stroke-dasharray 0.9s cubic-bezier(.4,0,.2,1) ${i*90}ms` }}/>
          )
          acc += s.val
          return el
        })}
      </svg>
    )
  }

  // Curva con glow + área degradada -- Evolución de la carga
  const GlowCurve = ({ valores, color=GE.green }) => {
    const idx = valores.map((v,i)=>({v,i})).filter(p=>p.v!=null)
    if (idx.length < 2) return null
    const vals = idx.map(p=>p.v)
    const min = Math.min(...vals), max = Math.max(...vals), rango = (max-min) || 1
    const W = 320, H = 92
    const pts = idx.map(({v,i}) => ({
      x: (i/(valores.length-1))*W,
      y: H - ((v-min)/rango)*(H-16) - 8,
    }))
    const path = pts.map((p,i) => `${i===0?'M':'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
    const area = `${path} L${pts[pts.length-1].x.toFixed(1)},${H} L0,${H} Z`
    const last = pts[pts.length-1]
    const gid = `ge-area-${color.replace('#','')}`
    return (
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width:'100%', height:H }}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.35"/>
            <stop offset="100%" stopColor={color} stopOpacity="0"/>
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${gid})`} style={{ opacity: montado?1:0, transition:'opacity 0.8s ease 0.2s' }}/>
        <path d={path} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
          style={{ filter:`drop-shadow(0 0 5px ${color}80)`,
            strokeDasharray: 500, strokeDashoffset: montado ? 0 : 500, transition:'stroke-dashoffset 1s cubic-bezier(.4,0,.2,1)' }}/>
        <circle cx={last.x} cy={last.y} r="4" fill={color} style={{ filter:`drop-shadow(0 0 6px ${color})` }}/>
        <circle className="ge-breathe" cx={last.x} cy={last.y} r="4" fill="none" stroke={color} strokeWidth="1.5" opacity="0.5"/>
      </svg>
    )
  }

  const Medalla = ({ Icon, valor, sub, color }) => (
    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:8, textAlign:'center' }}>
      <div style={{ position:'relative', width:56, height:56 }}>
        <div style={{ position:'absolute', inset:-4, borderRadius:'50%',
          background:`radial-gradient(circle, ${color}40 0%, transparent 70%)`, filter:'blur(6px)' }}/>
        <div style={{ position:'relative', width:56, height:56, borderRadius:'50%',
          background:'rgba(255,255,255,0.04)', border:`1.5px solid ${color}80`,
          display:'flex', alignItems:'center', justifyContent:'center' }}>
          <Icon size={22} color={color}/>
        </div>
      </div>
      <div style={{ fontSize:15, fontWeight:700, letterSpacing:'-0.01em', color:GE.text }}>{valor}</div>
      <div style={{ fontSize:9.5, color:GE.text2 }}>{sub}</div>
    </div>
  )

  // Wireframe deportivo -- decorativo, no representa datos
  const WireframeAtleta = ({ color=GE.glow }) => (
    <svg viewBox="0 0 90 110" width="72" height="88" style={{ opacity:0.55, flexShrink:0 }}>
      <g fill="none" stroke={color} strokeWidth="2" strokeLinecap="round">
        <circle cx="45" cy="14" r="9"/>
        <path d="M45 23 L45 58"/>
        <path d="M45 32 L25 46"/>
        <path d="M45 32 L68 24"/>
        <path d="M45 58 L28 100"/>
        <path d="M45 58 L64 96"/>
        <path d="M28 100 L20 100"/>
        <path d="M64 96 L72 100"/>
      </g>
    </svg>
  )

  const Timeline = ({ items }) => {
    const total = items.reduce((a,r) => a + r.dias, 0) || 1
    return (
      <div>
        <div style={{ display:'flex', width:'100%', height:8, borderRadius:4, overflow:'hidden', gap:2 }}>
          {items.map((r,i) => (
            <div key={i} style={{ width:`${(r.dias/total)*100}%`, minWidth:6, background:GE.danger,
              opacity: 0.55 + 0.45*(r.dias/Math.max(...items.map(x=>x.dias))),
              transition:`width 0.7s cubic-bezier(.4,0,.2,1) ${i*70}ms` }}/>
          ))}
        </div>
        <div style={{ display:'flex', flexWrap:'wrap', gap:'6px 16px', marginTop:12 }}>
          {items.map((r,i) => (
            <div key={i} style={{ display:'flex', alignItems:'center', gap:6 }}>
              <div style={{ width:6, height:6, borderRadius:'50%', background:GE.danger, flexShrink:0 }}/>
              <span style={{ fontSize:11, color:GE.text2 }}>{r.inicio} → {r.fin}</span>
              <span style={{ fontSize:11, fontWeight:700, color:GE.text }}>{r.dias}d</span>
            </div>
          ))}
        </div>
      </div>
    )
  }

  const styleTag = (
    <style>{`
      @keyframes gePulse { 0%,100% { opacity:0.55; transform:scale(1); } 50% { opacity:0.9; transform:scale(1.06); } }
      .ge-breathe { animation: gePulse 3.2s ease-in-out infinite; }
    `}</style>
  )

  if (cargando) {
    return (
      <div style={{ padding:'40px 0', display:'flex', flexDirection:'column', alignItems:'center', gap:10 }}>
        {styleTag}
        <div className="ge-breathe" style={{ width:14, height:14, borderRadius:'50%', background:GE.glow }}/>
        <span style={{ fontSize:11.5, color:GE.text2 }}>Analizando historial...</span>
      </div>
    )
  }

  if (!perfil || perfil.no_calculado) {
    return (
      <div style={{ padding:'6px 4px' }}>
        {styleTag}
        <Panel span="1/-1" style={{ padding:'20px 22px' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom: editando ? 16 : 10 }}>
            <PanelTitle Icon={Activity}>Datos físicos</PanelTitle>
            {!editando ? (
              <button onClick={()=>setEditando(true)} style={{
                padding:'5px 14px', borderRadius:20, border:`1px solid ${GE.border}`,
                background:'rgba(157,176,137,0.12)', color:GE.glow, fontSize:11, fontWeight:600, cursor:'pointer' }}>
                {guardadoF ? 'Guardado' : 'Editar'}
              </button>
            ) : (
              <button onClick={guardarFisico} disabled={guardandoF} style={{
                padding:'5px 14px', borderRadius:20, border:'none',
                background:GE.glow, color:'#13160F', fontSize:11, fontWeight:700, cursor:'pointer' }}>
                {guardandoF ? 'Guardando...' : 'Guardar'}
              </button>
            )}
          </div>
          {!editando ? (
            <div style={{ display:'flex', gap:24, flexWrap:'wrap' }}>
              {[['Peso', fisico.peso_kg, 'kg'],['Altura', fisico.altura_cm, 'cm'],
                ['Edad', fisico.edad, 'años'],['Sexo', fisico.sexo==='M'?'M':fisico.sexo==='F'?'F':'—', ''],
                ['Objetivo', {mantener:'Mantener',bajar:'Bajar grasa',subir:'Ganar músculo'}[fisico.objetivo_nutricional]||'Mantener', '']].map(([l,v,u])=>(
                <div key={l}>
                  <div style={{ fontSize:9.5, color:GE.text2, textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:3 }}>{l}</div>
                  <div style={{ fontSize:22, fontWeight:800, color:GE.text }}>{v||'—'}<span style={{fontSize:11, color:GE.text2, fontWeight:600}}> {u}</span></div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display:'flex', gap:12, flexWrap:'wrap' }}>
              {[['peso_kg','Peso (kg)','72'],['altura_cm','Altura (cm)','175'],['edad','Edad','35']].map(([k,ph,ex])=>(
                <input key={k} type="number" placeholder={ph+' ej:'+ex} value={fisico[k]}
                  onChange={e=>setFisico(f=>({...f,[k]:e.target.value}))} style={{
                  flex:'1 1 100px', padding:'10px 12px', borderRadius:12, border:`1px solid ${GE.border}`,
                  background:'rgba(255,255,255,0.03)', color:GE.text, fontSize:14 }} />
              ))}
              <select value={fisico.sexo} onChange={e=>setFisico(f=>({...f,sexo:e.target.value}))} style={{
                flex:'1 1 100px', padding:'10px 12px', borderRadius:12, border:`1px solid ${GE.border}`,
                background:'rgba(255,255,255,0.03)', color:GE.text, fontSize:14 }}>
                <option value="">Sexo</option><option value="M">Masculino</option><option value="F">Femenino</option>
              </select>
            </div>
          )}
        </Panel>

        <Panel style={{ textAlign:'center', padding:'36px 24px' }}>
          <div className="ge-breathe" style={{ display:'inline-flex', width:52, height:52, borderRadius:'50%',
            background:'rgba(157,176,137,0.14)', alignItems:'center', justifyContent:'center', marginBottom:14 }}>
            <Brain size={26} color={GE.glow}/>
          </div>
          <div style={{ fontSize:16, fontWeight:700, color:GE.text }}>NOAH está aprendiendo</div>
          <div style={{ fontSize:12, color:GE.text2, marginTop:6 }}>
            Necesita algunas sesiones más de este atleta para desbloquear su perfil.
          </div>
        </Panel>
      </div>
    )
  }

  const { patron_semanal, distribucion_zonas, mejores_marcas, punto_quiebre_tsb, consistencia, predicciones_ml,
    acwr, progreso_tecnico, marca_con_contexto, rachas_fatiga, volumen_historico, sesiones_anomalas,
    umbral_tss_tecnica, dias_recuperacion, disciplina_mas_desgaste, fase_actual, rendimiento_por_dia,
    firma_recuperacion, analisis_random_forest } = perfil

  const semaforoColor = predicciones_ml?.semaforo === 'verde' ? GE.green
    : predicciones_ml?.semaforo === 'rojo' ? GE.danger : GE.warn
  const heroPct = predicciones_ml?.prob_buena_absorcion_pct
    ?? (predicciones_ml?.prob_riesgo_sobrecarga_pct != null ? 100 - predicciones_ml.prob_riesgo_sobrecarga_pct : null)

  const medallas = [
    mejores_marcas?.mejor_ritmo_5min_run    && { Icon: Footprints, valor: mejores_marcas.mejor_ritmo_5min_run, sub: 'Run · 5 min', color: GE.green },
    mejores_marcas?.mejor_potencia_5min     && { Icon: BikeIcon,   valor: `${mejores_marcas.mejor_potencia_5min}W`, sub: 'Bike · 5 min', color: GE.cyan },
    mejores_marcas?.mejor_potencia_20min    && { Icon: BikeIcon,   valor: `${mejores_marcas.mejor_potencia_20min}W`, sub: 'Bike · 20 min', color: GE.cyan },
    mejores_marcas?.mejor_ritmo_5min_swim   && { Icon: Waves,      valor: mejores_marcas.mejor_ritmo_5min_swim, sub: 'Swim · 5 min', color: GE.glow },
  ].filter(Boolean)

  return (
    <div style={{ padding:'4px 2px 20px' }}>
      {styleTag}

      {/* ── HERO NARRATIVO: "Tu historia NOAH" (resumen visual, arriba de todo) ── */}
      <HistoriaNoah perfil={perfil} />

      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(260px, 1fr))', gap:16 }}>

        {/* Datos físicos editables (conectado con coach) */}
        <Panel span="1 / -1" style={{ padding:'20px 22px' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom: editando ? 16 : 10 }}>
            <PanelTitle Icon={Activity}>Datos físicos</PanelTitle>
            {!editando ? (
              <button onClick={()=>setEditando(true)} style={{
                padding:'5px 14px', borderRadius:20, border:`1px solid ${GE.border}`,
                background:'rgba(157,176,137,0.12)', color:GE.glow, fontSize:11, fontWeight:600, cursor:'pointer' }}>
                {guardadoF ? 'Guardado' : 'Editar'}
              </button>
            ) : (
              <button onClick={guardarFisico} disabled={guardandoF} style={{
                padding:'5px 14px', borderRadius:20, border:'none',
                background:GE.glow, color:'#13160F', fontSize:11, fontWeight:700, cursor:'pointer' }}>
                {guardandoF ? 'Guardando...' : 'Guardar'}
              </button>
            )}
          </div>
          {!editando ? (
            <div style={{ display:'flex', gap:24, flexWrap:'wrap' }}>
              {[['Peso', fisico.peso_kg, 'kg'],['Altura', fisico.altura_cm, 'cm'],
                ['Edad', fisico.edad, 'años'],['Sexo', fisico.sexo==='M'?'M':fisico.sexo==='F'?'F':'—', '']].map(([l,v,u])=>(
                <div key={l}>
                  <div style={{ fontSize:9.5, color:GE.text2, textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:3 }}>{l}</div>
                  <div style={{ fontSize:22, fontWeight:800, color:GE.text }}>{v||'—'}<span style={{fontSize:11, color:GE.text2, fontWeight:600}}> {u}</span></div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display:'flex', gap:12, flexWrap:'wrap' }}>
              {[['peso_kg','Peso kg','72'],['altura_cm','Altura cm','175'],['edad','Edad','35']].map(([k,ph,ex])=>(
                <input key={k} type="number" placeholder={ph+' ej:'+ex} value={fisico[k]}
                  onChange={e=>setFisico(f=>({...f,[k]:e.target.value}))} style={{
                  flex:'1 1 100px', padding:'10px 12px', borderRadius:12, border:`1px solid ${GE.border}`,
                  background:'rgba(255,255,255,0.03)', color:GE.text, fontSize:14 }} />
              ))}
              <select value={fisico.sexo} onChange={e=>setFisico(f=>({...f,sexo:e.target.value}))} style={{
                flex:'1 1 100px', padding:'10px 12px', borderRadius:12, border:`1px solid ${GE.border}`,
                background:'rgba(255,255,255,0.03)', color:GE.text, fontSize:14 }}>
                <option value="">Sexo</option><option value="M">Masculino</option><option value="F">Femenino</option>
              </select>
              <select value={fisico.objetivo_nutricional} onChange={e=>setFisico(f=>({...f,objetivo_nutricional:e.target.value}))} style={{
                flex:'1 1 100px', padding:'10px 12px', borderRadius:12, border:`1px solid ${GE.border}`,
                background:'rgba(255,255,255,0.03)', color:GE.text, fontSize:14 }}>
                <option value="mantener">Mantener peso</option>
                <option value="bajar">Bajar grasa</option>
                <option value="subir">Ganar músculo</option>
              </select>
            </div>
          )}
        </Panel>

        {/* HERO — anillo + mini paneles Riesgo/TSB/ACWR */}
        <Panel span="1 / -1" i={0}>
          <div style={{ display:'flex', flexWrap:'wrap', gap:24, alignItems:'center' }}>
            {predicciones_ml?.disponible && heroPct != null ? (
              <RingHero pct={heroPct} color={semaforoColor}/>
            ) : (
              <div style={{ width:176, height:176, display:'flex', alignItems:'center', justifyContent:'center' }}>
                <Brain size={40} color={GE.text3}/>
              </div>
            )}
            <div style={{ flex:1, minWidth:0 }}>
              {predicciones_ml?.disponible ? (
                <>
                  <div style={{ fontSize:19, fontWeight:700, letterSpacing:'-0.01em', color:GE.text, marginBottom:4 }}>
                    {predicciones_ml.interpretacion}
                  </div>
                  {predicciones_ml.factores_que_mas_pesan_en_su_riesgo?.length > 0 && (
                    <div style={{ fontSize:11.5, color:GE.text2, marginBottom:16 }}>
                      Influye más: {predicciones_ml.factores_que_mas_pesan_en_su_riesgo.slice(0,3).join(' · ')}
                    </div>
                  )}
                </>
              ) : (
                <div style={{ marginBottom:16 }}><Aprendiendo motivo={predicciones_ml?.motivo}/></div>
              )}
              <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(120px, 1fr))', gap:10 }}>
                <Chip Icon={AlertTriangle} label="Riesgo" color={GE.danger}
                  empty={predicciones_ml?.prob_riesgo_sobrecarga_pct == null}
                  value={predicciones_ml?.prob_riesgo_sobrecarga_pct != null ? `${predicciones_ml.prob_riesgo_sobrecarga_pct}%` : ''}/>
                <Chip Icon={BatteryFull} label="TSB" color={GE.cyan}
                  empty={predicciones_ml?.tsb_predicho_7d == null}
                  value={predicciones_ml?.tsb_predicho_7d}
                  sub={predicciones_ml?.tsb_predicho_7d != null ? 'proyectado 7d' : null}/>
                <Chip Icon={Activity} label="ACWR" color={acwr?.actual > 1.5 ? GE.danger : acwr?.actual > 1.3 ? GE.warn : GE.green}
                  empty={!acwr?.disponible} motivo={acwr?.motivo}
                  value={acwr?.actual} sub={acwr?.zona}/>
              </div>
            </div>
          </div>
          <Nota>
            Este anillo resume qué tan bien está absorbiendo la carga reciente, cruzando tres señales:
            <b style={{color:GE.text2}}> TSB</b> (fitness acumulado menos fatiga reciente — negativo de más es la antesala de una lesión o un bajón de rendimiento),
            <b style={{color:GE.text2}}> ACWR</b> (si la carga de esta semana es proporcional a la del último mes; zona segura 0.8–1.3, fuera de ahí sube el riesgo ya sea por subir muy rápido o por perder forma), y
            <b style={{color:GE.text2}}> Riesgo</b> (un puntaje de 0 a 100 armado con esas mismas señales, no una predicción de una caja negra — cuantas más señales de alarma activas, más alto). Verde no significa "puede entrenar más fuerte": significa que hoy no hay ninguna señal de alarma prendida.
          </Nota>
        </Panel>

        {/* CÓMO ENTRENA — donut Baja/Media/Alta */}
        <Panel i={1}>
          <PanelTitle Icon={Target}>Cómo entrena</PanelTitle>
          {distribucion_zonas?.patron ? (
            <div style={{ display:'flex', alignItems:'center', gap:18 }}>
              <Donut segs={[
                { val: distribucion_zonas.z_baja_pct,  color: GE.cyan },
                { val: distribucion_zonas.z_media_pct, color: GE.warn  },
                { val: distribucion_zonas.z_alta_pct,  color: GE.danger},
              ]}/>
              <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                {[['Baja',distribucion_zonas.z_baja_pct,GE.cyan],['Media',distribucion_zonas.z_media_pct,GE.warn],['Alta',distribucion_zonas.z_alta_pct,GE.danger]].map(([l,v,c]) => (
                  <div key={l} style={{ display:'flex', alignItems:'center', gap:6 }}>
                    <div style={{ width:7, height:7, borderRadius:'50%', background:c }}/>
                    <span style={{ fontSize:11.5, color:GE.text2 }}>{l}</span>
                    <span style={{ fontSize:12.5, fontWeight:700, color:GE.text }}>{v}%</span>
                  </div>
                ))}
              </div>
            </div>
          ) : <Aprendiendo/>}
          {patron_semanal?.dia_mas_activo && (
            <div style={{ display:'flex', gap:8, marginTop:16 }}>
              <Chip Icon={CalendarDays} label="Día top" value={patron_semanal.dia_mas_activo} color={GE.green}/>
              <Chip Icon={Activity} label="Sesiones" value={patron_semanal.total_sesiones} sub="2 años" color={GE.cyan}/>
            </div>
          )}
          <Nota>
            Baja = aeróbico suave (a ritmo de charla), Media = umbral/tempo sostenido, Alta = series cortas muy intensas (VO₂max).
            La ciencia del entrenamiento de resistencia dice que la mayoría del volumen debería ser Baja (70-80%) para construir
            una base aeróbica sólida sin acumular fatiga de más — si Media o Alta dominan, hay riesgo de estancarse o quemarse
            antes de llegar a la carrera importante.
          </Nota>
        </Panel>

        {/* EVOLUCIÓN DE LA CARGA — curva glow */}
        <Panel span="1 / -1" i={2}>
          <PanelTitle Icon={TrendingUp}>Evolución de la carga</PanelTitle>
          {volumen_historico?.disponible && volumen_historico.km_por_mes?.length >= 2 ? (
            <>
              <div style={{ display:'flex', gap:20, marginBottom:10 }}>
                <div>
                  <div style={{ fontSize:9.5, color:GE.text2, textTransform:'uppercase', letterSpacing:'0.04em' }}>Último mes</div>
                  <div style={{ fontSize:20, fontWeight:700, color:GE.text }}>{volumen_historico.km_por_mes[volumen_historico.km_por_mes.length-1]} km</div>
                </div>
                <div>
                  <div style={{ fontSize:9.5, color:GE.text2, textTransform:'uppercase', letterSpacing:'0.04em' }}>Primer mes</div>
                  <div style={{ fontSize:20, fontWeight:700, color:GE.text3 }}>{volumen_historico.km_por_mes[0]} km</div>
                </div>
              </div>
              <GlowCurve valores={volumen_historico.km_por_mes} color={GE.green}/>
            </>
          ) : <Aprendiendo/>}
          <Nota>
            Volumen mensual (km) de los últimos meses. Sirve para ver si la progresión fue gradual (lo recomendado: no más
            de ~10% de aumento por semana) o si hubo saltos bruscos — esos saltos son la causa más común de lesiones por
            sobreuso, mucho más que el volumen total en sí.
          </Nota>
        </Panel>

        {/* MEJORES MARCAS — medallas de vidrio */}
        {medallas.length > 0 && (
          <Panel span="1 / -1" i={3}>
            <PanelTitle Icon={Flag}>Mejores marcas</PanelTitle>
            <div style={{ display:'flex', flexWrap:'wrap', gap:28, justifyContent:'space-around' }}>
              {medallas.map((m,i) => <Medalla key={i} {...m}/>)}
            </div>
            <Nota>
              Su mejor esfuerzo sostenido en ventanas estándar (5 y 20 minutos) por disciplina, de los últimos 2 años —
              el mismo benchmark que se usa para calcular sus zonas de entrenamiento (FTP, pace umbral). Si estos números
              mejoran con el tiempo, la forma física está subiendo de verdad, más allá de cómo se haya sentido un día puntual.
            </Nota>
          </Panel>
        )}

        {/* LO QUE NOAH DETECTÓ — chips + wireframe. Solo se muestran en
            grande los insights que SÍ tienen dato; los que todavía no
            tienen suficiente historial se resumen en una sola línea chica
            al final (antes se repetía "NOAH está aprendiendo" hasta 8
            veces, uno por insight -- quedaba pesado). */}
        <Panel span="1 / -1" i={4}>
          <PanelTitle Icon={Brain}>Lo que NOAH detectó</PanelTitle>
          {(() => {
            const candidatos = [
              punto_quiebre_tsb?.disponible && { Icon:Zap, label:'TSB sensible', color:'#4F8CC9',
                value:`${punto_quiebre_tsb.cambio_eficiencia_por_10_tsb_pct}%`, sub:'por -10 TSB',
                nota:'Cuánto cae su eficiencia (ritmo/esfuerzo) por cada 10 puntos que baja el TSB. Le dice qué tan sensible es SU cuerpo a la fatiga acumulada.' },
              firma_recuperacion?.disponible && { Icon:Moon, label:'HRV nocturno', color:GE.cyan,
                value:firma_recuperacion.hrv_tras_carga_suave, sub:`vs ${firma_recuperacion.hrv_tras_carga_fuerte} en carga fuerte`,
                nota:'Compara su HRV la noche después de una sesión suave vs. una fuerte. Diferencia grande = su sistema nervioso reacciona fuerte a la carga, hay que cuidar el sueño esos días.' },
              fase_actual?.disponible && { Icon:TrendingUp, label:'Fase actual',
                color: fase_actual.fase==='mejora'?GE.green:fase_actual.fase==='declive'?GE.danger:GE.warn,
                value:fase_actual.fase, sub:`${fase_actual.cambio_ctl_pct>0?'+':''}${fase_actual.cambio_ctl_pct}% CTL`,
                nota:'Si su fitness acumulado (CTL) viene subiendo, bajando o estable. "Declive" puede ser un taper buscado a propósito, o pérdida de consistencia — hay que mirar el contexto de la carrera.' },
              (analisis_random_forest?.disponible && analisis_random_forest.factores_mas_importantes?.[0]) && {
                Icon:BarChart3, label:'Factor que más pesa', color:GE.green,
                value:analisis_random_forest.factores_mas_importantes[0].factor,
                sub:`${analisis_random_forest.factores_mas_importantes[0].importancia_pct}% de peso`,
                nota:'De todo lo que se midió (TSB, fatiga, deriva de cadencia), qué explica mejor SUS mejores y peores días — calculado con sus propios datos, no una regla genérica.' },
              disciplina_mas_desgaste?.disponible && { Icon:Activity, label:'Más desgaste', color:GE.cyan,
                value:disciplina_mas_desgaste.disciplina_mas_desgaste, sub:'mayor decoupling',
                nota:'La disciplina donde más se separan el esfuerzo (FC) y el rendimiento real (ritmo/potencia) — indica dónde se fatiga más rápido en relación al esfuerzo que hace.' },
              rendimiento_por_dia?.disponible && { Icon:CalendarDays, label:'Mejor día', color:GE.green,
                value:rendimiento_por_dia.mejor_dia, sub:'a igual fatiga',
                nota:'En qué día de la semana rinde mejor, comparando solo momentos con el mismo nivel de fatiga — útil para poner ahí las sesiones clave (series, fondo largo).' },
              progreso_tecnico?.disponible && { Icon:TrendingUp, label:'Eficiencia técnica', color:'#4F8CC9',
                value:progreso_tecnico.tendencia_eficiencia, sub:'running, últimos meses',
                nota:'Tendencia del ritmo por latido de corazón en running. Si mejora, corre más rápido con el mismo esfuerzo cardíaco — la señal más confiable de progreso aeróbico real.' },
              umbral_tss_tecnica?.disponible && { Icon:Zap, label:'Técnica bajo carga', color:GE.warn,
                value:`${umbral_tss_tecnica.deterioro_decoupling_por_100_tss_previo} pts`, sub:'decoupling / +100 TSS previo',
                nota:'Cuánto empeora su decoupling cuando entrena con mucha carga acumulada los días previos. Si empeora fuerte, la fatiga le rompe la técnica antes que el motor aeróbico.' },
            ].filter(Boolean)
            const total = 8
            const faltan = total - candidatos.length
            if (!candidatos.length) {
              return <Aprendiendo motivo="Todavía no hay suficiente historial de este atleta para estos análisis."/>
            }
            return (
              <div>
                <div style={{ display:'flex', gap:20, alignItems:'flex-start' }}>
                  <div style={{ flex:1 }}>
                    <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(150px, 1fr))', gap:10 }}>
                      {candidatos.map((c,i) => <Chip key={i} {...c}/>)}
                    </div>
                    {faltan > 0 && (
                      <div style={{ display:'flex', alignItems:'center', gap:6, marginTop:12 }}>
                        <Brain size={12} color={GE.text3}/>
                        <span style={{ fontSize:10.5, color:GE.text3 }}>
                          NOAH sigue aprendiendo {faltan} {faltan===1?'análisis más':'análisis más'} de este atleta.
                        </span>
                      </div>
                    )}
                  </div>
                  <WireframeAtleta/>
                </div>
                <Nota>
                  {candidatos.map((c,i) => (
                    <div key={i} style={{ marginBottom:6 }}>
                      <b style={{ color:GE.text2 }}>{c.label}:</b> {c.nota}
                    </div>
                  ))}
                </Nota>
              </div>
            )
          })()}
        </Panel>

        {/* RECUPERACIÓN */}
        <Panel i={5}>
          <PanelTitle Icon={Moon}>Recuperación</PanelTitle>
          {dias_recuperacion?.disponible ? (
            <div>
              <div style={{ display:'flex', alignItems:'baseline', gap:6 }}>
                <span style={{ fontSize:32, fontWeight:700, letterSpacing:'-0.02em', color:GE.text }}>{dias_recuperacion.dias_promedio_recuperacion}</span>
                <span style={{ fontSize:13, color:GE.text2 }}>días</span>
              </div>
              <div style={{ position:'relative', height:3, borderRadius:2, background:'rgba(255,255,255,0.08)', marginTop:14 }}>
                <div style={{ position:'absolute', left:0, top:0, height:3, borderRadius:2, background:GE.cyan,
                  width: montado ? `${Math.min(100,(dias_recuperacion.dias_promedio_recuperacion/10)*100)}%` : 0,
                  transition:'width 0.9s cubic-bezier(.4,0,.2,1)' }}/>
                <div className="ge-breathe" style={{ position:'absolute', top:-3, width:9, height:9, borderRadius:'50%', background:GE.cyan,
                  left: `calc(${Math.min(100,(dias_recuperacion.dias_promedio_recuperacion/10)*100)}% - 4px)`,
                  filter:`drop-shadow(0 0 5px ${GE.cyan})` }}/>
              </div>
              <div style={{ fontSize:10, color:GE.text3, marginTop:8 }}>{dias_recuperacion.muestras} casos analizados</div>
            </div>
          ) : <Aprendiendo/>}
          <Nota>
            Días promedio que tarda en volver a un TSB neutro/positivo después de una sesión exigente — su tiempo de
            recuperación real, medido con sus propios datos, no con una tabla genérica de edad o nivel.
          </Nota>
        </Panel>

        {/* CONSISTENCIA */}
        <Panel i={6}>
          <PanelTitle Icon={CheckCircle2}>Consistencia</PanelTitle>
          {consistencia?.disponible ? (
            <div>
              <div style={{ fontSize:20, fontWeight:700, color:GE.text, textTransform:'capitalize' }}>{consistencia.nivel}</div>
              <div style={{ fontSize:11, color:GE.text2, marginTop:4 }}>
                {consistencia.tss_semanal_promedio} TSS/semana · {consistencia.semanas_analizadas} semanas
              </div>
            </div>
          ) : <Aprendiendo/>}
          <Nota>
            Qué tan estable fue su carga semanal en el tiempo. La consistencia predice mejoras a largo plazo mucho mejor
            que semanas muy fuertes seguidas de bajones — sostener un volumen parecido semana a semana rinde más que
            picos aislados.
          </Nota>
        </Panel>

        {/* ESTADO GENERAL */}
        <Panel i={7}>
          <PanelTitle Icon={sesiones_anomalas?.anomalas?.length ? AlertTriangle : CheckCircle2}>Estado general</PanelTitle>
          {sesiones_anomalas?.disponible && sesiones_anomalas.anomalas?.length > 0 ? (
            <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
              {sesiones_anomalas.anomalas.slice(0,4).map((a,i) => (
                <div key={i} style={{ fontSize:11, color:GE.text2 }}>
                  <span style={{ color:GE.text }}>{a.fecha}</span> · {a.sport} · decoupling {a.decoupling_pct}%
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display:'flex', alignItems:'center', gap:10 }}>
              <CheckCircle2 size={26} color={GE.green}/>
              <div>
                <div style={{ fontSize:13, fontWeight:600, color:GE.text }}>Sin sesiones fuera de lo normal</div>
                <div style={{ fontSize:10.5, color:GE.text2 }}>Buena señal</div>
              </div>
            </div>
          )}
          <Nota>
            Sesiones cuyo decoupling se salió mucho de lo normal PARA ESTE atleta — pueden avisar un mal día, una
            enfermedad incubándose, o un error del sensor. Que no haya ninguna es buena señal, no significa que no
            haya nada para revisar en otras secciones.
          </Nota>
        </Panel>

        {/* RACHAS DE FATIGA — timeline */}
        <Panel span="1 / -1" i={8}>
          <PanelTitle Icon={Flame}>Rachas de fatiga sostenida</PanelTitle>
          {rachas_fatiga?.disponible && rachas_fatiga.rachas?.length > 0 ? (
            <Timeline items={rachas_fatiga.rachas}/>
          ) : (
            <div style={{ display:'flex', alignItems:'center', gap:10 }}>
              <CheckCircle2 size={22} color={GE.green}/>
              <span style={{ fontSize:12.5, color:GE.text }}>Sin rachas de fatiga sostenida detectadas — buena señal.</span>
            </div>
          )}
          <Nota>
            Períodos donde el TSB se mantuvo negativo de forma sostenida (no solo un día malo aislado). Rachas largas y
            frecuentes son la señal más directa de que el plan no está dejando margen de recuperación suficiente — vale
            la pena revisar qué pasó en el bloque de entrenamiento de cada racha marcada.
          </Nota>
        </Panel>

        {/* EN RESUMEN — único bloque de texto de toda la sección: un
            párrafo corto que ata los datos reales de arriba en palabras
            simples, para quien prefiera leerlo en vez de interpretar los
            gráficos. Se arma dinámicamente solo con datos disponibles. */}
        <Panel span="1 / -1" i={9}>
          <PanelTitle Icon={ClipboardList}>En resumen</PanelTitle>
          <p style={{ fontSize:13, lineHeight:1.7, color:GE.text2, margin:0, maxWidth:780 }}>
            {(() => {
              const frases = []
              if (predicciones_ml?.disponible) {
                frases.push(`Hoy el modelo lo describe como "${predicciones_ml.interpretacion}"${predicciones_ml.prob_riesgo_sobrecarga_pct!=null?`, con ${predicciones_ml.prob_riesgo_sobrecarga_pct}% de riesgo de sobrecarga estimado`:''}.`)
              }
              if (acwr?.disponible) {
                frases.push(`Su ACWR actual es ${acwr.actual} (zona ${acwr.zona}), lo que indica cómo viene su carga aguda respecto a la crónica.`)
              }
              if (distribucion_zonas?.patron) {
                frases.push(`Entrena mayormente en zona ${distribucion_zonas.z_baja_pct>=distribucion_zonas.z_media_pct && distribucion_zonas.z_baja_pct>=distribucion_zonas.z_alta_pct?'baja':distribucion_zonas.z_media_pct>=distribucion_zonas.z_alta_pct?'media':'alta'} (${distribucion_zonas.z_baja_pct}% baja, ${distribucion_zonas.z_media_pct}% media, ${distribucion_zonas.z_alta_pct}% alta)${patron_semanal?.dia_mas_activo?`, y su día más activo suele ser el ${patron_semanal.dia_mas_activo}`:''}.`)
              }
              if (dias_recuperacion?.disponible) {
                frases.push(`En promedio tarda ${dias_recuperacion.dias_promedio_recuperacion} días en recuperarse tras una sesión exigente.`)
              }
              if (consistencia?.disponible) {
                frases.push(`Su consistencia general es ${consistencia.nivel}, sosteniendo unos ${consistencia.tss_semanal_promedio} TSS por semana en las últimas ${consistencia.semanas_analizadas} semanas.`)
              }
              if (rachas_fatiga?.disponible && rachas_fatiga.rachas?.length > 0) {
                frases.push(`Tuvo ${rachas_fatiga.rachas.length} racha${rachas_fatiga.rachas.length>1?'s':''} de fatiga sostenida en el período analizado.`)
              } else if (rachas_fatiga?.disponible) {
                frases.push('No se detectaron rachas de fatiga sostenida en el período analizado.')
              }
              const mejorMarca = medallas[0]
              if (mejorMarca) {
                frases.push(`Su mejor marca reciente es ${mejorMarca.valor} en ${mejorMarca.sub}.`)
              }
              if (fase_actual?.disponible) {
                frases.push(`Su fase actual de forma física es de ${fase_actual.fase}.`)
              }
              if (!frases.length) {
                return 'NOAH todavía no tiene suficiente historial de este atleta para armar un resumen. A medida que registre más sesiones, este párrafo se va a completar solo.'
              }
              return frases.join(' ')
            })()}
          </p>
        </Panel>

      </div>
    </div>
  )
}


// -- SeccionAsistente -- chat con NOAH (Groq), usando los datos reales del atleta --
function _horaAhora() {
  return new Date().toLocaleTimeString('es-AR', {hour:'2-digit', minute:'2-digit'})
}

function _saludoInicial(nombre) {
  return nombre
    ? `Hola ${nombre}! ¿Cómo va tu entrenamiento? Contame qué necesitás.`
    : 'Hola, soy NOAH. Preguntame lo que quieras sobre tu entrenamiento.'
}

// Pantalla propia del Asistente en el chrome v2 (grafito, con header y back).
function PantallaAsistente({ atletaId, nombre, onBack }) {
  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(180deg,#171C16,#101510)' }}>
      <div style={{ position: 'sticky', top: 0, zIndex: 5, display: 'flex', alignItems: 'center', gap: 10, padding: '14px', background: 'rgba(16,21,16,0.88)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        <button onClick={onBack} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 34, height: 34, borderRadius: 10, border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.04)', color: '#F3F0E8', cursor: 'pointer', flex: '0 0 auto' }}><ChevronLeft size={18} /></button>
        <div style={{ fontSize: 15, fontWeight: 800, color: '#F3F0E8', letterSpacing: 0.2 }}>Asistente NOAH</div>
      </div>
      <div style={{ padding: '6px 12px 18px' }}>
        <SeccionAsistente atletaId={atletaId} nombre={nombre} />
      </div>
    </div>
  )
}

function SeccionAsistente({ atletaId, nombre }) {
  const [mensajes, setMensajes] = useState([
    { rol: 'asistente', texto: _saludoInicial(nombre), hora: _horaAhora() }
  ])
  const [input, setInput] = useState('')
  const [enviando, setEnviando] = useState(false)
  const scrollRef = useRef(null)

  // El nombre llega despues del primer render (fetch async del atleta) --
  // en cuanto este disponible, actualiza el saludo inicial (solo si el
  // atleta todavia no interactuo, para no pisar la conversacion).
  useEffect(() => {
    if (!nombre) return
    setMensajes(m => (m.length === 1 && m[0].rol === 'asistente')
      ? [{ ...m[0], texto: _saludoInicial(nombre) }]
      : m)
  }, [nombre])

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [mensajes])

  const enviar = async () => {
    const texto = input.trim()
    if (!texto || enviando) return
    setInput('')
    setMensajes(m => [...m, { rol: 'usuario', texto, hora: _horaAhora() }])
    setEnviando(true)
    try {
      const r = await authFetch(`${API}/atletas/${atletaId}/asistente`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mensaje: texto,
          historial: mensajes.slice(-10).map(m => ({ rol: m.rol, texto: m.texto.slice(0, 500) })),
        }),
      })
      const data = await r.json()
      if (data.ok) {
        setMensajes(m => [...m, { rol: 'asistente', texto: data.data.respuesta, hora: _horaAhora() }])
      } else {
        setMensajes(m => [...m, { rol: 'asistente', texto: `No pude responder: ${data.error || 'error desconocido'}`, hora: _horaAhora() }])
      }
    } catch (e) {
      setMensajes(m => [...m, { rol: 'asistente', texto: 'No se pudo conectar con el asistente. Probá de nuevo.', hora: _horaAhora() }])
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'70vh' }}>
      <style>{`
        @keyframes pulsoNoah {
          0%, 100% { box-shadow: 0 0 0 0 rgba(79,140,201,0.55); }
          50% { box-shadow: 0 0 0 7px rgba(79,140,201,0); }
        }
        @keyframes puntitoParpadeo {
          0%, 100% { opacity: 0.25; }
          50% { opacity: 1; }
        }
        .avatar-noah-wrap { position: relative; flex-shrink: 0; }
        .avatar-noah {
          width:36px; height:36px; border-radius:50%; object-fit:cover;
          border:2px solid rgba(79,140,201,0.6);
          animation: pulsoNoah 2.2s ease-in-out infinite;
        }
        .avatar-noah.pensando { animation: pulsoNoah 0.85s ease-in-out infinite; }
        .avatar-noah-online {
          position:absolute; bottom:-1px; right:-1px; width:11px; height:11px;
          border-radius:50%; background:#5FA574; border:2px solid #13160F;
        }
        .punto-pensando { animation: puntitoParpadeo 1.2s ease-in-out infinite; }
        .punto-pensando:nth-child(2) { animation-delay: 0.2s; }
        .punto-pensando:nth-child(3) { animation-delay: 0.4s; }
      `}</style>

      <div style={{ display:'flex', alignItems:'center', gap:6, padding:'2px 4px 10px',
        borderBottom:'1px solid rgba(255,255,255,0.08)', marginBottom:8 }}>
        <div style={{ width:7, height:7, borderRadius:'50%', background:'#5FA574' }}/>
        <span style={{ fontSize:12, color:'rgba(255,255,255,0.55)', fontWeight:600 }}>
          Online · Asistente NOAH
        </span>
      </div>

      <div ref={scrollRef} style={{ flex:1, overflowY:'auto', padding:'8px 4px',
        display:'flex', flexDirection:'column', gap:14 }}>
        {mensajes.map((m, i) => (
          <div key={i} style={{
            alignSelf: m.rol === 'usuario' ? 'flex-end' : 'flex-start',
            display: 'flex', gap: 8, alignItems: 'flex-start',
            flexDirection: m.rol === 'usuario' ? 'row-reverse' : 'row',
            maxWidth: m.rol === 'usuario' ? '85%' : '100%',
            width: m.rol === 'usuario' ? 'auto' : '100%',
          }}>
            {m.rol === 'asistente' && (
              <div className="avatar-noah-wrap">
                <img src="/assets/noah_avatar_m.png" alt="NOAH" className="avatar-noah"/>
                <div className="avatar-noah-online"/>
              </div>
            )}
            <div style={ m.rol === 'asistente' ? { flex:1, minWidth:0 } : {} }>
              <div style={{ display:'flex', gap:6, alignItems:'baseline', marginBottom:4,
                flexDirection: m.rol === 'usuario' ? 'row-reverse' : 'row' }}>
                <span style={{ fontSize:12, fontWeight:700, color:'rgba(255,255,255,0.85)' }}>
                  {m.rol === 'usuario' ? 'Vos' : 'NOAH'}
                </span>
                {m.hora && <span style={{ fontSize:10, color:'rgba(255,255,255,0.35)' }}>{m.hora}</span>}
              </div>
              <div style={{
                background: m.rol === 'usuario' ? 'rgba(79,140,201,0.22)' : '#1F241D',
                border: `1px solid ${m.rol === 'usuario' ? 'rgba(79,140,201,0.45)' : 'rgba(255,255,255,0.10)'}`,
                borderRadius: 14,
                padding: '10px 14px',
                color: 'rgba(255,255,255,0.92)',
                fontSize: 14,
                lineHeight: 1.5,
                whiteSpace: m.rol === 'usuario' ? 'pre-wrap' : 'normal',
                overflowWrap: 'anywhere',
              }}>
                {m.rol === 'usuario' ? m.texto : <MarkdownLite texto={m.texto} />}
              </div>
            </div>
          </div>
        ))}
        {enviando && (
          <div style={{ display:'flex', gap:8, alignItems:'center', alignSelf:'flex-start', padding:'4px 0' }}>
            <div className="avatar-noah-wrap">
              <img src="/assets/noah_avatar_m.png" alt="NOAH" className="avatar-noah pensando"/>
              <div className="avatar-noah-online"/>
            </div>
            <div style={{ display:'flex', gap:5, alignItems:'center', color:'rgba(255,255,255,0.45)', fontSize:13 }}>
              <span>NOAH está pensando</span>
              <span className="punto-pensando" style={{fontSize:16}}>●</span>
              <span className="punto-pensando" style={{fontSize:16}}>●</span>
              <span className="punto-pensando" style={{fontSize:16}}>●</span>
            </div>
          </div>
        )}
      </div>

      <div style={{ display:'flex', gap:8, marginTop:10, padding:'0 4px' }}>
        <input
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar() } }}
          placeholder="Preguntale a NOAH sobre tu entrenamiento..."
          maxLength={1000}
          style={{
            flex:1, padding:'12px 14px', borderRadius:12, border:'1px solid rgba(255,255,255,0.15)',
            background:'rgba(255,255,255,0.05)', color:'#fff', fontSize:14, outline:'none',
          }}
        />
        <button onClick={enviar} disabled={enviando || !input.trim()} style={{
          width:44, height:44, borderRadius:12, border:'none',
          background: (enviando || !input.trim()) ? 'rgba(79,140,201,0.35)' : '#4F8CC9',
          color:'#fff', display:'flex', alignItems:'center', justifyContent:'center',
          cursor: (enviando || !input.trim()) ? 'default' : 'pointer',
        }}>
          <Send size={18}/>
        </button>
      </div>
    </div>
  )
}