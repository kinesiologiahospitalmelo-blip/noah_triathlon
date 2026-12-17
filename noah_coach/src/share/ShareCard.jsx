// src/share/ShareCard.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Plantillas NOAH Share Studio. Texto protagonista y centrado; foto por sexo;
// recorrido como TRAZO SUAVIZADO (banderas inicio/llegada) sobre fondo NOAH;
// Performance con ANILLOS por zonas reales + leyenda legible. Datos reales.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react'
import { SHARE } from './tokens.js'

const ISOTIPO = '/assets/NOAH_isotipo_original.svg'
export const FORMATOS = { story: { w: 1080, h: 1920 }, feed: { w: 1080, h: 1350 }, square: { w: 1080, h: 1080 } }

const ZCOL  = { Z1: '#35C29B', Z2: '#49B79F', Z3: '#5AA6D8', Z4: '#8057D8', Z5: '#B36BF0' }
const ZNAME = { Z1: 'Recuperación', Z2: 'Aeróbico', Z3: 'Tempo', Z4: 'Umbral', Z5: 'VO₂ máx' }

const CSS = `
.nss{position:relative;overflow:hidden;color:#fff;border-radius:28px;font-family:'Inter',system-ui,sans-serif;}
.nss *{box-sizing:border-box;margin:0;padding:0;}
.nss .bg,.nss .ov{position:absolute;inset:0;}
.nss .photo{width:100%;height:100%;object-fit:cover;object-position:center 32%;}
.nss .in{position:absolute;inset:0;display:flex;flex-direction:column;z-index:3;}
.nss .top{display:flex;justify-content:space-between;align-items:center;}
.nss .brand{display:flex;align-items:center;}
.nss .wm{font-family:'Sora',sans-serif;font-weight:800;color:#fff;letter-spacing:.14em;}
.nss .iso{filter:drop-shadow(0 2px 8px rgba(0,0,0,.6));}
.nss .date{font-weight:600;letter-spacing:.06em;color:rgba(255,255,255,.82);}
.nss .ctr{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;}
.nss .disc{display:flex;align-items:center;justify-content:center;}
.nss .disc .name{font-family:'Sora',sans-serif;font-weight:600;color:#fff;}
.nss .k{font-family:'Inter',sans-serif;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:rgba(255,255,255,.66);}
.nss .v{font-family:'Sora',sans-serif;font-weight:700;letter-spacing:-.02em;white-space:nowrap;color:#fff;}
.nss .v small{font-family:'Inter',sans-serif;font-weight:600;color:rgba(255,255,255,.72);}
.nss .hero{font-family:'Sora',sans-serif;font-weight:800;letter-spacing:-.035em;line-height:.9;text-shadow:0 4px 34px rgba(0,0,0,.6);}
.nss .hero small{font-weight:700;color:rgba(255,255,255,.85);}
.nss .sig{border-radius:4px;background:linear-gradient(90deg,${SHARE.purple},${SHARE.green});}
.nss .ic{display:inline-block;vertical-align:middle;stroke-width:1.9;fill:none;stroke:currentColor;}
.nss .tag{display:inline-flex;align-items:center;font-family:'Inter',sans-serif;font-weight:700;background:rgba(128,87,216,.92);color:#fff;border-radius:999px;letter-spacing:.04em;}
.nss .dot{border-radius:50%;display:inline-block;flex:none;}
`
let _css = false
function useCss() { useEffect(() => { if (_css) return; const e = document.createElement('style'); e.textContent = CSS; document.head.appendChild(e); _css = true }, []) }
const px = (w, n) => (w / 1080) * n

const I = {
  shoe: (s) => <svg className="ic" width={s} height={s} viewBox="0 0 24 24"><path d="M2 17h15c2.5 0 4-1.2 4-3 0-1.4-1-2-2.5-2.6l-5-2.1c-.8-.3-1.2-.2-2 .3l-2 1.3-3-2.4-2 .5v8z"/><path d="M2 20h18"/></svg>,
  bike: (s) => <svg className="ic" width={s} height={s} viewBox="0 0 24 24"><circle cx="5.5" cy="17" r="3.2"/><circle cx="18.5" cy="17" r="3.2"/><path d="M5.5 17l4-8h5l-3.5 8M9.5 9h4.5l2.5 5M9 9h-2"/></svg>,
  swim: (s) => <svg className="ic" width={s} height={s} viewBox="0 0 24 24"><path d="M2 18c1.8 1.2 3.2 1.2 5 0s3.2-1.2 5 0 3.2 1.2 5 0 2.6-1.1 3-.8"/><circle cx="15.5" cy="8.5" r="1.9"/><path d="M6 15l5-3.5L15.5 14"/></svg>,
}
const DISC_ICON = { running: I.shoe, cycling: I.bike, swimming: I.swim }

function Top({ w, date }) {
  return (
    <div className="top" style={{ padding: `${px(w, 50)}px ${px(w, 52)}px 0` }}>
      <div className="brand" style={{ gap: px(w, 15) }}>
        <img className="iso" src={ISOTIPO} alt="" style={{ width: px(w, 54), height: px(w, 47) }} />
        <span className="wm" style={{ fontSize: px(w, 33) }}>NOAH</span>
      </div>
      <div className="date" style={{ fontSize: px(w, 23) }}>{(date || '').toUpperCase()}</div>
    </div>
  )
}
function Disc({ w, a }) {
  const Ic = DISC_ICON[a.sport] || I.shoe
  return (
    <div className="disc" style={{ gap: px(w, 14), marginBottom: px(w, 18) }}>
      <span style={{ color: SHARE.green }}>{Ic(px(w, 42))}</span>
      <span className="name" style={{ fontSize: px(w, 36) }}>{a.sportLabel}{a.tipo ? <span style={{ color: 'rgba(255,255,255,.6)', fontWeight: 400 }}> · {a.tipo}</span> : null}</span>
    </div>
  )
}
function Hero({ w, m, size }) {
  if (!m) return null
  return (
    <>
      <div className="k" style={{ fontSize: px(w, 27), marginBottom: px(w, 8) }}>{m.label}</div>
      <div className="hero" style={{ fontSize: px(w, size) }}>{m.display}<small style={{ fontSize: px(w, size * 0.32), marginLeft: px(w, 8) }}>{m.unit}</small></div>
    </>
  )
}
function Stat({ m, w, big = 64 }) {
  if (!m || !m.available) return null
  return (
    <div style={{ textAlign: 'center', minWidth: px(w, 165) }}>
      <div className="k" style={{ fontSize: px(w, 24) }}>{m.label}</div>
      <div className="v" style={{ fontSize: px(w, big), marginTop: px(w, 7), lineHeight: 1 }}>{m.display}<small style={{ fontSize: px(w, big * 0.42), marginLeft: px(w, 2) }}>{m.unit}</small></div>
    </div>
  )
}
// Fila de métricas REPARTIDAS (hasta 6, en 1–2 filas, siempre con aire).
function Reparto({ ms, w, big = 64, max = 6 }) {
  const vis = (ms || []).filter(m => m && m.available).slice(0, max)
  if (!vis.length) return null
  return (
    <div style={{ display: 'flex', justifyContent: 'center', gap: `${px(w, 30)}px ${px(w, 44)}px`, flexWrap: 'wrap', rowGap: px(w, 26) }}>
      {vis.map(m => <Stat key={m.id} m={m} w={w} big={big} />)}
    </div>
  )
}
function Tag({ w }) { return <div className="tag" style={{ fontSize: px(w, 22), padding: `${px(w, 9)}px ${px(w, 20)}px` }}>#NOAHShare</div> }
function TagRow({ w }) { return <div style={{ display: 'flex', justifyContent: 'center', marginTop: px(w, 26) }}><Tag w={w} /></div> }

// ── Suavizado del trazo (Catmull-Rom → curvas Bézier) ────────────────────────
function pathSuave(pts) {
  if (pts.length < 3) return `M${pts.map(p => p.join(',')).join(' L')}`
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`
  }
  return d
}
// Bandera blanca (inicio = pleno, llegada = cuadros).
function Bandera({ x, y, meta }) {
  const s = 5
  return (
    <g transform={`translate(${x},${y})`}>
      <line x1="0" y1="0" x2="0" y2={-s} stroke="#fff" strokeWidth="0.9" strokeLinecap="round" />
      {meta
        ? <g>
            <rect x="0" y={-s} width={s * 0.75} height={s * 0.55} fill="#fff" />
            <rect x="0" y={-s} width={s * 0.25} height={s * 0.275} fill="#0B1020" />
            <rect x={s * 0.5} y={-s} width={s * 0.25} height={s * 0.275} fill="#0B1020" />
            <rect x={s * 0.25} y={-s + s * 0.275} width={s * 0.25} height={s * 0.275} fill="#0B1020" />
          </g>
        : <path d={`M0 ${-s} L${s * 0.72} ${-s + s * 0.28} L0 ${-s + s * 0.55} Z`} fill="#fff" />}
      <circle cx="0" cy="0" r="1.3" fill="#fff" />
    </g>
  )
}
// ── Recorrido GPS como trazo suavizado (nítido, nunca pixelado). ─────────────
function RutaSVG({ coords, strokeW = 1.9 }) {
  if (!coords || coords.length < 2) return null
  // submuestreo a ~160 puntos para un trazo limpio
  const paso = Math.max(1, Math.floor(coords.length / 160))
  const cc = coords.filter((_, i) => i % paso === 0)
  if (cc[cc.length - 1] !== coords[coords.length - 1]) cc.push(coords[coords.length - 1])
  const lons = cc.map(c => c[0]), lats = cc.map(c => c[1])
  const minx = Math.min(...lons), maxx = Math.max(...lons), miny = Math.min(...lats), maxy = Math.max(...lats)
  const rx = (maxx - minx) || 1, ry = (maxy - miny) || 1, P = 12
  const span = Math.max(rx, ry)                       // mantener proporción real
  const ox = (span - rx) / 2, oy = (span - ry) / 2
  const xy = ([lo, la]) => [P + ((lo - minx + ox) / span) * (100 - 2 * P), P + (1 - (la - miny + oy) / span) * (100 - 2 * P)]
  const pts = cc.map(xy)
  const d = pathSuave(pts)
  const [sx, sy] = pts[0], [ex, ey] = pts[pts.length - 1]
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height: '100%', display: 'block' }}>
      <defs>
        <linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={SHARE.purple}/><stop offset="1" stopColor={SHARE.green}/></linearGradient>
        <filter id="rglow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.1" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      </defs>
      <path d={d} fill="none" stroke="rgba(0,0,0,.4)" strokeWidth={strokeW + 1.3} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke={SHARE.purple} strokeWidth={strokeW + 0.9} strokeLinecap="round" strokeLinejoin="round" opacity="0.5" filter="url(#rglow)" />
      <path d={d} fill="none" stroke="#fff" strokeWidth={strokeW} strokeLinecap="round" strokeLinejoin="round" />
      {Math.hypot(ex - sx, ey - sy) < 7
        ? <g><circle cx={sx} cy={sy} r="2.3" fill="#0B1020" stroke="#fff" strokeWidth="1.1" /><circle cx={sx} cy={sy} r="0.9" fill="#fff" /></g>
        : <><circle cx={sx} cy={sy} r="1.9" fill={SHARE.green} stroke="#fff" strokeWidth="0.9" /><Bandera x={ex} y={ey} meta={true} /></>}
    </svg>
  )
}
// ── Curva de esfuerzo en el tiempo (FC o potencia): línea BLANCA + área violeta,
//    etiquetada. 2 variables (valor vs tiempo). Minimalista. ────────────────────
function SerieCurva({ series, w }) {
  const hr = (series || []).map(p => p.hr).filter(v => v != null && v > 0)
  const pw = (series || []).map(p => p.power).filter(v => v != null && v > 0)
  let data = hr, lab = 'Frecuencia cardíaca', unit = 'ppm'
  if (data.length < 3 && pw.length >= 3) { data = pw; lab = 'Potencia'; unit = 'W' }
  if (data.length < 3) return null
  const mn = Math.min(...data), mx = Math.max(...data), rg = (mx - mn) || 1, n = data.length
  const pts = data.map((v, i) => `${(i / (n - 1)) * 100},${48 - ((v - mn) / rg) * 42}`)
  const avg = Math.round(data.reduce((a, b) => a + b, 0) / n)
  return (
    <div style={{ marginTop: px(w, 18) }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: px(w, 8) }}>
        <span className="k" style={{ fontSize: px(w, 22) }}>{lab} · en el tiempo</span>
        <span style={{ fontFamily: "'Sora',sans-serif", fontWeight: 700, fontSize: px(w, 26), color: '#fff' }}>{avg}<small style={{ fontSize: px(w, 18), color: 'rgba(255,255,255,.7)' }}> {unit} prom</small></span>
      </div>
      <svg viewBox="0 0 100 50" preserveAspectRatio="none" style={{ width: '100%', height: px(w, 150), display: 'block' }}>
        <path d={`M0,50 L${pts.join(' L')} L100,50 Z`} fill={SHARE.purple + '55'} />
        <path d={`M${pts.join(' L')}`} fill="none" stroke="#fff" strokeWidth="2.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
    </div>
  )
}
// ── ANILLOS por zonas reales + leyenda clara (qué es cada zona) ──────────────
function Anillos({ zonas, w }) {
  const Z = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5']
  const val = {}; Z.forEach(z => { val[z] = Math.max(0, Math.round(zonas?.[z]?.pct ?? 0)) })
  const total = Z.reduce((a, z) => a + val[z], 0)
  if (total <= 0) return null
  const cx = 50, cy = 50, sw = 6.4
  const rings = Z.map((z, i) => { const r = 42 - i * 8.2; return { z, r, c: 2 * Math.PI * r, pct: val[z] / 100, col: ZCOL[z] } })
  const side = px(w, 300)
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: px(w, 38), flexWrap: 'wrap' }}>
      <div style={{ width: side, height: side, flex: 'none' }}>
        <svg viewBox="0 0 100 100" style={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }}>
          {rings.map(r => (
            <g key={r.z}>
              <circle cx={cx} cy={cy} r={r.r} fill="none" stroke="rgba(255,255,255,.15)" strokeWidth={sw} />
              {r.pct > 0 && <circle cx={cx} cy={cy} r={r.r} fill="none" stroke={r.col} strokeWidth={sw} strokeLinecap="round" strokeDasharray={`${r.c * r.pct} ${r.c}`} />}
            </g>
          ))}
        </svg>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: px(w, 13) }}>
        {Z.map(z => (
          <div key={z} style={{ display: 'flex', alignItems: 'center', gap: px(w, 12) }}>
            <span className="dot" style={{ width: px(w, 20), height: px(w, 20), background: ZCOL[z] }} />
            <span style={{ fontFamily: "'Sora',sans-serif", fontWeight: 800, fontSize: px(w, 30), color: '#fff', minWidth: px(w, 74) }}>{val[z]}%</span>
            <span style={{ fontSize: px(w, 22), color: 'rgba(255,255,255,.72)', fontWeight: 600 }}>{z} · {ZNAME[z]}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

const OV = 'linear-gradient(180deg,rgba(11,16,32,.58) 0%,rgba(11,16,32,.12) 26%,rgba(11,16,32,.22) 58%,rgba(11,16,32,.88) 100%)'
const ROUTE_BG = `radial-gradient(120% 80% at 18% 14%, rgba(128,87,216,.45), transparent 55%), radial-gradient(120% 85% at 85% 88%, rgba(53,194,155,.42), transparent 55%), linear-gradient(160deg,#0B1020 0%,#0B1020 58%,#131a30 100%)`

// Fondo de Route: foto subida > bg_route.jpg (Gemini) > degradado NOAH.
function RouteBg({ photoUrl }) {
  const [err, setErr] = useState(false)
  if (photoUrl) return <img className="photo" src={photoUrl} alt="" />
  return (
    <>
      <div className="bg" style={{ background: ROUTE_BG }} />
      {!err && <img className="photo" src="/assets/bg_route.jpg" alt="" onError={() => setErr(true)} style={{ position: 'absolute', inset: 0 }} />}
    </>
  )
}

export default function ShareCard({ activity: a, template = 'editorial', format = 'story', photoUrl, genero, metrics, route, series, zonas, elevation }) {
  useCss()
  const { w, h } = FORMATOS[format] || FORMATOS.story
  const pad = px(w, 54)
  const base = { width: w, height: h, fontSize: 16 }
  const by = (id) => a.metrics.find(m => m.id === id)

  // Foto según sexo (override manual del editor > sexo del atleta).
  const sx = (genero === 'F' || genero === 'M') ? genero : a.sexo
  const g = sx === 'F' ? 'f' : 'm'
  const SPORT_PHOTO = { running: `/assets/run_${g}.jpg`, cycling: `/assets/bike_${g}.jpg`, swimming: `/assets/swim_${g}.jpg` }
  const foto = photoUrl || SPORT_PHOTO[a.sport] || '/assets/fondo_grunge.jpg'
  const Foto = ({ pos }) => <img className="photo" src={foto} alt="" style={pos ? { objectPosition: pos } : undefined} />
  const Sig = ({ wd = 160 }) => <div className="sig" style={{ width: px(w, wd), height: px(w, 9), margin: `${px(w, 22)}px auto ${px(w, 4)}px` }} />

  // Métricas elegidas por el usuario (hasta 6), tiempo + ritmo primero.
  const selIds = (metrics && metrics.length ? metrics : a.secundarias.slice(0, 3).map(m => m.id))
  const elegidas = a.secundarias.filter(m => selIds.includes(m.id) && m.id !== a.hero?.id)
  const paceM = by('pace') || by('pace100') || by('speed')
  const repartoIds = [], reparto = []
  for (const m of [by('time'), paceM, ...elegidas]) {
    if (m && m.available && !repartoIds.includes(m.id)) { repartoIds.push(m.id); reparto.push(m) }
  }

  // ───── ROUTE ─────  (trazo suavizado sobre fondo premium; sin solaparse)
  if (template === 'route') {
    return (
      <div className="nss" style={base}>
        <RouteBg photoUrl={photoUrl} />
        <div className="ov" style={{ background: 'linear-gradient(180deg,rgba(11,16,32,.42) 0%,rgba(11,16,32,.08) 32%,rgba(11,16,32,.35) 66%,rgba(11,16,32,.92) 100%)' }} />
        <div className="in">
          <Top w={w} date={a.date} />
          <div className="ctr" style={{ flex: 'none', marginTop: px(w, 38) }}>
            <Disc w={w} a={a} />
            <Hero w={w} m={a.hero} size={132} />
          </div>
          <div style={{ flex: 1, minHeight: 0, margin: `${px(w, 28)}px ${px(w, 40)}px 0`, position: 'relative' }}>
            {route && route.length > 1
              ? <RutaSVG coords={route} />
              : <div className="k" style={{ textAlign: 'center', fontSize: px(w, 24), marginTop: '40%' }}>Sin recorrido GPS</div>}
          </div>
          <div style={{ padding: `${px(w, 8)}px ${pad}px ${px(w, 60)}px` }}>
            <Reparto ms={reparto} w={w} big={56} max={4} />
            <TagRow w={w} />
          </div>
        </div>
      </div>
    )
  }

  // ───── PERFORMANCE ─────  (anillos por zonas reales + leyenda)
  if (template === 'performance') {
    return (
      <div className="nss" style={base}>
        <Foto pos="center 26%" />
        <div className="ov" style={{ background: OV }} />
        <div className="in">
          <Top w={w} date={a.date} />
          <div className="ctr" style={{ flex: 'none', marginTop: px(w, 48) }}>
            <Disc w={w} a={a} />
            <Hero w={w} m={a.hero} size={124} />
          </div>
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: `${px(w, 16)}px ${pad}px` }}>
            {zonas && Object.keys(zonas).length
              ? <Anillos zonas={zonas} w={w} />
              : <Reparto ms={reparto} w={w} big={58} />}
          </div>
          <div style={{ padding: `0 ${pad}px ${px(w, 54)}px` }}>
            <SerieCurva series={series} w={w} />
            <div style={{ marginTop: px(w, 20) }}><Reparto ms={reparto} w={w} big={54} max={4} /></div>
            <TagRow w={w} />
          </div>
        </div>
      </div>
    )
  }

  // ───── MINIMAL ─────
  if (template === 'minimal') {
    return (
      <div className="nss" style={base}>
        <Foto />
        <div className="ov" style={{ background: OV }} />
        <div className="in">
          <Top w={w} date={a.date} />
          <div className="ctr" style={{ flex: 1, padding: `0 ${pad}px` }}>
            <Disc w={w} a={a} />
            <div className="hero" style={{ fontSize: px(w, 220) }}>{a.hero?.display}<small style={{ fontSize: px(w, 76), marginLeft: px(w, 8) }}>{a.hero?.unit}</small></div>
            <Sig />
          </div>
          <div style={{ padding: `0 ${pad}px ${px(w, 72)}px` }}>
            <Reparto ms={reparto} w={w} big={62} max={3} />
            <TagRow w={w} />
          </div>
        </div>
      </div>
    )
  }

  // ───── EDITORIAL (default) ─────
  return (
    <div className="nss" style={base}>
      <Foto />
      <div className="ov" style={{ background: OV }} />
      <div className="in">
        <Top w={w} date={a.date} />
        <div className="ctr" style={{ flex: 1, padding: `0 ${pad}px` }}>
          <Disc w={w} a={a} />
          <Hero w={w} m={a.hero} size={188} />
          <Sig />
        </div>
        <div style={{ padding: `0 ${pad}px ${px(w, 72)}px` }}>
          <Reparto ms={reparto} w={w} />
          <TagRow w={w} />
        </div>
      </div>
    </div>
  )
}
