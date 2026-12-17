// src/share/ShareCard.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Plantillas NOAH Share Studio. Composición: TEXTO PROTAGONISTA Y CENTRADO.
//   · Arriba: marca (isotipo + NOAH) y fecha.
//   · Centro: disciplina + dato HÉROE grande, centrado horizontalmente.
//   · Abajo: métricas REPARTIDAS (las que elige el usuario) + #NOAHShare.
// La foto es FONDO (según sexo del atleta). Datos 100% reales del adaptador.
//   · Route    → recorrido GPS real (trazo violeta→verde) sobre fondo NOAH premium.
//   · Performance → ANILLOS por zonas reales (Z1–Z5), nada inventado.
// Identidad Brand Kit aislada.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react'
import { SHARE } from './tokens.js'

const ISOTIPO = '/assets/NOAH_isotipo_original.svg'
export const FORMATOS = { story: { w: 1080, h: 1920 }, feed: { w: 1080, h: 1350 }, square: { w: 1080, h: 1080 } }

// Colores de zona (Z1 fácil → Z5 fuerte), dentro de la identidad NOAH.
const ZCOL = { Z1: '#35C29B', Z2: '#49B79F', Z3: '#5AA6D8', Z4: '#8057D8', Z5: '#B36BF0', Z6: '#E0608A' }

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
.nss .ctr{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;}
.nss .disc{display:flex;align-items:center;justify-content:center;}
.nss .disc .name{font-family:'Sora',sans-serif;font-weight:600;color:#fff;}
.nss .k{font-family:'Inter',sans-serif;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:rgba(255,255,255,.66);}
.nss .v{font-family:'Sora',sans-serif;font-weight:700;letter-spacing:-.02em;white-space:nowrap;color:#fff;}
.nss .v small{font-family:'Inter',sans-serif;font-weight:600;color:rgba(255,255,255,.72);}
.nss .hero{font-family:'Sora',sans-serif;font-weight:800;letter-spacing:-.035em;line-height:.9;text-shadow:0 4px 34px rgba(0,0,0,.6);}
.nss .hero small{font-weight:700;color:rgba(255,255,255,.85);}
.nss .sig{border-radius:4px;background:linear-gradient(90deg,${SHARE.purple},${SHARE.green});}
.nss .ic{display:inline-block;vertical-align:middle;stroke-width:1.9;fill:none;stroke:currentColor;}
.nss .tag{display:inline-flex;align-items:center;font-family:'Inter',sans-serif;font-weight:700;background:rgba(128,87,216,.92);color:#fff;border-radius:999px;letter-spacing:.04em;}
.nss .dot{border-radius:50%;display:inline-block;}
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
    <div className="disc" style={{ gap: px(w, 14), marginBottom: px(w, 20) }}>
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
// Una métrica centrada (para la fila repartida de abajo).
function Stat({ m, w, big = 54 }) {
  if (!m || !m.available) return null
  return (
    <div style={{ textAlign: 'center', minWidth: px(w, 120) }}>
      <div className="k" style={{ fontSize: px(w, 21) }}>{m.label}</div>
      <div className="v" style={{ fontSize: px(w, big), marginTop: px(w, 6), lineHeight: 1 }}>{m.display}<small style={{ fontSize: px(w, big * 0.42), marginLeft: px(w, 2) }}>{m.unit}</small></div>
    </div>
  )
}
// Fila de métricas REPARTIDAS a lo ancho (las que elige el usuario).
function Reparto({ ms, w, big = 54 }) {
  const vis = (ms || []).filter(m => m && m.available).slice(0, 4)
  if (!vis.length) return null
  return (
    <div style={{ display: 'flex', justifyContent: vis.length <= 2 ? 'center' : 'space-between', gap: px(w, 24), flexWrap: 'wrap' }}>
      {vis.map(m => <Stat key={m.id} m={m} w={w} big={big} />)}
    </div>
  )
}
function Tag({ w }) { return <div className="tag" style={{ fontSize: px(w, 22), padding: `${px(w, 9)}px ${px(w, 20)}px` }}>#NOAHShare</div> }
function TagRow({ w }) { return <div style={{ display: 'flex', justifyContent: 'center', marginTop: px(w, 28) }}><Tag w={w} /></div> }

// ── Recorrido GPS real como trazo (sin tiles). Grande y centrado. ─────────────
function RutaSVG({ coords, strokeW = 2.3 }) {
  if (!coords || coords.length < 2) return null
  const lons = coords.map(c => c[0]), lats = coords.map(c => c[1])
  const minx = Math.min(...lons), maxx = Math.max(...lons), miny = Math.min(...lats), maxy = Math.max(...lats)
  const rx = (maxx - minx) || 1, ry = (maxy - miny) || 1, P = 8
  const xy = ([lo, la]) => [P + ((lo - minx) / rx) * (100 - 2 * P), P + (1 - (la - miny) / ry) * (100 - 2 * P)]
  const pts = coords.map(xy)
  const d = `M${pts.map(p => p.join(',')).join(' L')}`
  const [sx, sy] = pts[0], [ex, ey] = pts[pts.length - 1]
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height: '100%', display: 'block' }}>
      <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={SHARE.purple}/><stop offset="1" stopColor={SHARE.green}/></linearGradient></defs>
      <path d={d} fill="none" stroke="url(#rg)" strokeWidth={strokeW} strokeLinecap="round" strokeLinejoin="round" style={{ filter: `drop-shadow(0 0 3px ${SHARE.green})` }} />
      <circle cx={sx} cy={sy} r="2.4" fill={SHARE.green} stroke="#0B1020" strokeWidth="0.9" />
      <circle cx={ex} cy={ey} r="2.4" fill="#fff" stroke={SHARE.purple} strokeWidth="0.9" />
    </svg>
  )
}
// ── Perfil de elevación real ─────────────────────────────────────────────────
function Elev({ data, w }) {
  if (!data || data.length < 3) return null
  const mn = Math.min(...data), mx = Math.max(...data), rg = (mx - mn) || 1, n = data.length
  const pts = data.map((v, i) => `${(i / (n - 1)) * 100},${40 - ((v - mn) / rg) * 34}`)
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" style={{ width: '100%', height: px(w, 72), display: 'block', marginTop: px(w, 18) }}>
      <defs><linearGradient id="eg" x1="0" x2="1"><stop offset="0" stopColor={SHARE.purple}/><stop offset="1" stopColor={SHARE.green}/></linearGradient></defs>
      <path d={`M0,40 L${pts.join(' L')} L100,40 Z`} fill={SHARE.green + '2e'} />
      <path d={`M${pts.join(' L')}`} fill="none" stroke="url(#eg)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
// ── ANILLOS por zonas reales (Z1–Z5). Estilo Apple. ──────────────────────────
function Anillos({ zonas, w }) {
  const Z = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5']
  const val = {}; Z.forEach(z => { val[z] = Math.max(0, Math.round((zonas?.[z]?.pct ?? 0))) })
  const total = Z.reduce((a, z) => a + val[z], 0)
  if (total <= 0) return null
  const cx = 50, cy = 50, sw = 5.2
  const rings = Z.map((z, i) => {
    const r = 43 - i * 7.6
    const c = 2 * Math.PI * r
    return { z, r, c, pct: val[z] / 100, col: ZCOL[z] }
  })
  const dom = Z.reduce((a, z) => (val[z] > val[a] ? z : a), 'Z1')
  const side = px(w, 360)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div style={{ width: side, height: side, position: 'relative' }}>
        <svg viewBox="0 0 100 100" style={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }}>
          {rings.map(r => (
            <g key={r.z}>
              <circle cx={cx} cy={cy} r={r.r} fill="none" stroke="rgba(255,255,255,.14)" strokeWidth={sw} />
              <circle cx={cx} cy={cy} r={r.r} fill="none" stroke={r.col} strokeWidth={sw} strokeLinecap="round"
                strokeDasharray={`${r.c * r.pct} ${r.c}`} />
            </g>
          ))}
        </svg>
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ fontFamily: "'Sora',sans-serif", fontWeight: 800, fontSize: px(w, 60), color: ZCOL[dom], lineHeight: 1 }}>{val[dom]}%</div>
          <div className="k" style={{ fontSize: px(w, 22), marginTop: px(w, 4) }}>{dom}</div>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', gap: px(w, 20), flexWrap: 'wrap', marginTop: px(w, 20) }}>
        {Z.filter(z => val[z] > 0).map(z => (
          <span key={z} style={{ display: 'inline-flex', alignItems: 'center', gap: px(w, 8), fontSize: px(w, 23), fontWeight: 600 }}>
            <span className="dot" style={{ width: px(w, 16), height: px(w, 16), background: ZCOL[z] }} /> {z} · {val[z]}%
          </span>
        ))}
      </div>
    </div>
  )
}

// Fondo premium de Route: si subís a /public/assets un fondo por deporte
// (bg_run.jpg / bg_bike.jpg / bg_swim.jpg, generado con Gemini), se usa ese;
// si no existe, cae al degradado NOAH. Nunca rompe el export.
const ROUTE_BG_FILE = '/assets/bg_route.jpg'
function RouteBg({ photoUrl }) {
  const [err, setErr] = useState(false)
  if (photoUrl) return <img className="photo" src={photoUrl} alt="" />
  return (
    <>
      <div className="bg" style={{ background: ROUTE_BG }} />
      {!err && <img className="photo" src={ROUTE_BG_FILE} alt="" onError={() => setErr(true)} />}
    </>
  )
}

// Scrim NOAH: oscurece arriba y abajo para legibilidad, deja respirar la foto.
const OV = 'linear-gradient(180deg,rgba(11,16,32,.58) 0%,rgba(11,16,32,.12) 26%,rgba(11,16,32,.22) 58%,rgba(11,16,32,.88) 100%)'
// Fondo premium de marca para Route (sin foto): navy con glows violeta/verde.
const ROUTE_BG = `radial-gradient(120% 80% at 18% 14%, rgba(128,87,216,.45), transparent 55%), radial-gradient(120% 85% at 85% 88%, rgba(53,194,155,.42), transparent 55%), linear-gradient(160deg,#0B1020 0%,#0B1020 58%,#131a30 100%)`

export default function ShareCard({ activity: a, template = 'editorial', format = 'story', photoUrl, metrics, route, series, zonas, elevation }) {
  useCss()
  const { w, h } = FORMATOS[format] || FORMATOS.story
  const pad = px(w, 54)
  const base = { width: w, height: h, fontSize: 16 }
  const by = (id) => a.metrics.find(m => m.id === id)

  // Foto según sexo del atleta (F / M). El usuario puede subir otra.
  const g = a.sexo === 'F' ? 'f' : 'm'
  const SPORT_PHOTO = { running: `/assets/run_${g}.jpg`, cycling: `/assets/bike_${g}.jpg`, swimming: `/assets/swim_${g}.jpg` }
  const foto = photoUrl || SPORT_PHOTO[a.sport] || '/assets/fondo_grunge.jpg'
  const Foto = ({ pos }) => <img className="photo" src={foto} alt="" style={pos ? { objectPosition: pos } : undefined} />
  const Sig = ({ wd = 160 }) => <div className="sig" style={{ width: px(w, wd), height: px(w, 9), margin: `${px(w, 22)}px auto ${px(w, 4)}px` }} />

  // Métricas elegidas por el usuario (las que se reparten abajo).
  const selIds = (metrics && metrics.length ? metrics : a.secundarias.slice(0, 3).map(m => m.id))
  const elegidas = a.secundarias.filter(m => selIds.includes(m.id) && m.id !== a.hero?.id)
  const paceM = by('pace') || by('pace100') || by('speed')
  // Fila repartida: tiempo + ritmo + las elegidas (sin duplicar), hasta 4.
  const repartoIds = []
  const reparto = []
  for (const m of [by('time'), paceM, ...elegidas]) {
    if (m && m.available && !repartoIds.includes(m.id)) { repartoIds.push(m.id); reparto.push(m) }
  }

  // ───── ROUTE ─────  (trazo GPS real sobre fondo NOAH premium)
  if (template === 'route') {
    return (
      <div className="nss" style={base}>
        <RouteBg photoUrl={photoUrl} />
        <div className="ov" style={{ background: 'linear-gradient(180deg,rgba(11,16,32,.35) 0%,rgba(11,16,32,.05) 34%,rgba(11,16,32,.45) 74%,rgba(11,16,32,.92) 100%)' }} />
        <div style={{ position: 'absolute', top: px(w, 300), left: px(w, 60), right: px(w, 60), height: px(w, 620), zIndex: 2 }}>
          {route && route.length > 1
            ? <RutaSVG coords={route} />
            : <div className="k" style={{ textAlign: 'center', fontSize: px(w, 24), marginTop: px(w, 280) }}>Sin recorrido GPS</div>}
        </div>
        <div className="in">
          <Top w={w} date={a.date} />
          <div className="ctr" style={{ flex: 'none', marginTop: px(w, 70) }}>
            <Disc w={w} a={a} />
            <Hero w={w} m={a.hero} size={150} />
          </div>
          <div style={{ marginTop: 'auto', padding: `0 ${pad}px ${px(w, 64)}px` }}>
            <Reparto ms={reparto} w={w} />
            <Elev data={elevation} w={w} />
            <TagRow w={w} />
          </div>
        </div>
      </div>
    )
  }

  // ───── PERFORMANCE ─────  (anillos por zonas reales)
  if (template === 'performance') {
    return (
      <div className="nss" style={base}>
        <Foto pos="center 26%" />
        <div className="ov" style={{ background: OV }} />
        <div className="in">
          <Top w={w} date={a.date} />
          <div className="ctr" style={{ flex: 'none', marginTop: px(w, 56) }}>
            <Disc w={w} a={a} />
            <Hero w={w} m={a.hero} size={130} />
          </div>
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: `${px(w, 20)}px ${pad}px` }}>
            {zonas && Object.keys(zonas).length
              ? <Anillos zonas={zonas} w={w} />
              : <Reparto ms={reparto} w={w} big={62} />}
          </div>
          <div style={{ padding: `0 ${pad}px ${px(w, 60)}px` }}>
            <Reparto ms={reparto} w={w} />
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
          <div className="ctr" style={{ padding: `0 ${pad}px` }}>
            <Disc w={w} a={a} />
            <div className="hero" style={{ fontSize: px(w, 220) }}>{a.hero?.display}<small style={{ fontSize: px(w, 76), marginLeft: px(w, 8) }}>{a.hero?.unit}</small></div>
            <Sig />
          </div>
          <div style={{ padding: `0 ${pad}px ${px(w, 72)}px` }}>
            <Reparto ms={reparto.slice(0, 2)} w={w} big={60} />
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
        <div className="ctr" style={{ padding: `0 ${pad}px` }}>
          <Disc w={w} a={a} />
          <Hero w={w} m={a.hero} size={190} />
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
