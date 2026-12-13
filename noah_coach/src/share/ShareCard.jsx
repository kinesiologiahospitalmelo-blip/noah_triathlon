// src/share/ShareCard.jsx
// ─────────────────────────────────────────────────────────────────────────────
// 4 plantillas NOAH Share Studio. TEXTO PROTAGONISTA Y CENTRADO (no abajo):
// bloque de texto grande, alineado a la izquierda y centrado verticalmente,
// sobre la foto con un degradado navy fuerte desde la izquierda. Ícono de
// disciplina, métricas con etiqueta, gráficos reales (curvas/barras/elevación).
// Datos del adaptador (nada inventado). Identidad Brand Kit aislada.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useRef } from 'react'
import { LineChart, Line, ResponsiveContainer } from 'recharts'
import { SHARE } from './tokens.js'

const ISOTIPO = '/share/assets/NOAH_isotipo_original.svg'
export const FORMATOS = { story: { w: 1080, h: 1920 }, feed: { w: 1080, h: 1350 }, square: { w: 1080, h: 1080 } }

const CSS = `
.nss{position:relative;overflow:hidden;color:#fff;border-radius:28px;font-family:'Inter',system-ui,sans-serif;}
.nss *{box-sizing:border-box;margin:0;padding:0;}
.nss .bg,.nss .ov,.nss .mapwrap{position:absolute;inset:0;}
.nss .photo{width:100%;height:100%;object-fit:cover;object-position:center 30%;}
.nss .in{position:absolute;inset:0;display:flex;flex-direction:column;z-index:3;}
.nss .top{display:flex;justify-content:space-between;align-items:center;}
.nss .brand{display:flex;align-items:center;}
.nss .wm{font-family:'Sora',sans-serif;font-weight:800;color:#fff;letter-spacing:.14em;}
.nss .iso{filter:drop-shadow(0 2px 8px rgba(0,0,0,.6));}
.nss .date{font-weight:600;letter-spacing:.06em;color:rgba(255,255,255,.82);}
.nss .mid{flex:1;display:flex;flex-direction:column;justify-content:center;}
.nss .disc{display:flex;align-items:center;}
.nss .disc .name{font-family:'Sora',sans-serif;font-weight:600;color:#fff;}
.nss .k{font-family:'Inter',sans-serif;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:rgba(255,255,255,.62);}
.nss .v{font-family:'Sora',sans-serif;font-weight:700;letter-spacing:-.02em;white-space:nowrap;color:#fff;}
.nss .v small{font-family:'Inter',sans-serif;font-weight:600;color:rgba(255,255,255,.72);font-style:italic;}
.nss .hero{font-family:'Sora',sans-serif;font-weight:800;letter-spacing:-.035em;line-height:.86;text-shadow:0 4px 30px rgba(0,0,0,.5);}
.nss .hero small{font-weight:700;font-style:italic;color:rgba(255,255,255,.85);}
.nss .sig{border-radius:4px;background:linear-gradient(90deg,${SHARE.purple},${SHARE.green});}
.nss .ic{display:inline-block;vertical-align:middle;stroke-width:1.9;fill:none;stroke:currentColor;}
.nss .zbar{flex:1;border-radius:3px;}
.nss .tag{display:inline-flex;align-items:center;font-family:'Inter',sans-serif;font-weight:700;background:rgba(128,87,216,.92);color:#fff;border-radius:999px;letter-spacing:.04em;}
`
let _css = false
function useCss() { useEffect(() => { if (_css) return; const e = document.createElement('style'); e.textContent = CSS; document.head.appendChild(e); _css = true }, []) }
const px = (w, n) => (w / 1080) * n

const I = {
  shoe: (s) => <svg className="ic" width={s} height={s} viewBox="0 0 24 24"><path d="M2 17h15c2.5 0 4-1.2 4-3 0-1.4-1-2-2.5-2.6l-5-2.1c-.8-.3-1.2-.2-2 .3l-2 1.3-3-2.4-2 .5v8z"/><path d="M2 20h18"/></svg>,
  bike: (s) => <svg className="ic" width={s} height={s} viewBox="0 0 24 24"><circle cx="5.5" cy="17" r="3.2"/><circle cx="18.5" cy="17" r="3.2"/><path d="M5.5 17l4-8h5l-3.5 8M9.5 9h4.5l2.5 5M9 9h-2"/></svg>,
  swim: (s) => <svg className="ic" width={s} height={s} viewBox="0 0 24 24"><path d="M2 18c1.8 1.2 3.2 1.2 5 0s3.2-1.2 5 0 3.2 1.2 5 0 2.6-1.1 3-.8"/><circle cx="15.5" cy="8.5" r="1.9"/><path d="M6 15l5-3.5L15.5 14"/></svg>,
  time: (s) => <svg className="ic" width={s} height={s} viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>,
  hr: (s) => <svg className="ic" width={s} height={s} viewBox="0 0 24 24"><path d="M3 12h4l2 5 4-12 2 7h6"/></svg>,
  pow: (s) => <svg className="ic" width={s} height={s} viewBox="0 0 24 24"><path d="M13 2L5 13h5l-1 9 8-12h-5z"/></svg>,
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
      <div className="k" style={{ fontSize: px(w, 26), marginBottom: px(w, 6) }}>{m.label}</div>
      <div className="hero" style={{ fontSize: px(w, size) }}>{m.display}<small style={{ fontSize: px(w, size * 0.34), marginLeft: px(w, 6) }}>{m.unit}</small></div>
    </>
  )
}
function Col({ m, w }) {
  if (!m || !m.available) return null
  return (
    <div style={{ minWidth: px(w, 150) }}>
      <div className="k" style={{ fontSize: px(w, 21) }}>{m.label}</div>
      <div className="v" style={{ fontSize: px(w, 52), marginTop: px(w, 6), lineHeight: 1 }}>{m.display}<small style={{ fontSize: px(w, 22), marginLeft: px(w, 2) }}>{m.unit}</small></div>
    </div>
  )
}
function Tag({ w }) { return <div className="tag" style={{ alignSelf: 'flex-start', fontSize: px(w, 22), padding: `${px(w, 9)}px ${px(w, 20)}px`, marginTop: px(w, 30) }}>#NOAHShare</div> }

// Ruta GPS REAL dibujada como SVG (normaliza lon/lat). Sin tiles ni API: va sobre
// el fondo topográfico de marca. Siempre nítida y exporta perfecto.
function RutaSVG({ coords }) {
  if (!coords || coords.length < 2) return null
  const lons = coords.map(c => c[0]), lats = coords.map(c => c[1])
  const minx = Math.min(...lons), maxx = Math.max(...lons), miny = Math.min(...lats), maxy = Math.max(...lats)
  const rx = (maxx - minx) || 1, ry = (maxy - miny) || 1, P = 10
  const xy = ([lo, la]) => [P + ((lo - minx) / rx) * (100 - 2 * P), P + (1 - (la - miny) / ry) * (100 - 2 * P)]
  const pts = coords.map(xy)
  const d = `M${pts.map(p => p.join(',')).join(' L')}`
  const [sx, sy] = pts[0], [ex, ey] = pts[pts.length - 1]
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height: '100%', display: 'block' }}>
      <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={SHARE.purple}/><stop offset="1" stopColor={SHARE.green}/></linearGradient></defs>
      <path d={d} fill="none" stroke="url(#rg)" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" style={{ filter: `drop-shadow(0 0 2px ${SHARE.green})` }} />
      <circle cx={sx} cy={sy} r="2.1" fill={SHARE.green} stroke="#0B1020" strokeWidth="0.9" />
      <circle cx={ex} cy={ey} r="2.1" fill="#fff" stroke={SHARE.purple} strokeWidth="0.9" />
    </svg>
  )
}
function Elev({ data, w }) {
  if (!data || data.length < 3) return null
  const mn = Math.min(...data), mx = Math.max(...data), rg = (mx - mn) || 1, n = data.length
  const pts = data.map((v, i) => `${(i / (n - 1)) * 100},${40 - ((v - mn) / rg) * 34}`)
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" style={{ width: '100%', height: px(w, 76), display: 'block', marginTop: px(w, 20) }}>
      <defs><linearGradient id="eg" x1="0" x2="1"><stop offset="0" stopColor={SHARE.purple}/><stop offset="1" stopColor={SHARE.green}/></linearGradient></defs>
      <path d={`M0,40 L${pts.join(' L')} L100,40 Z`} fill={SHARE.green + '2e'} />
      <path d={`M${pts.join(' L')}`} fill="none" stroke="url(#eg)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

// degradado navy fuerte desde la izquierda -> deja la foto a la derecha y el
// texto protagonista legible en el centro-izquierda.
const OV_LEFT = 'linear-gradient(95deg,rgba(11,16,32,.94) 0%,rgba(11,16,32,.82) 26%,rgba(11,16,32,.42) 50%,rgba(11,16,32,.08) 70%,rgba(11,16,32,0) 88%)'
const OV_BASE = 'linear-gradient(180deg,rgba(11,16,32,.35) 0%,rgba(11,16,32,0) 24%,rgba(11,16,32,0) 70%,rgba(11,16,32,.45) 100%)'

export default function ShareCard({ activity: a, template = 'editorial', format = 'story', photoUrl, metrics, route, series, elevation, onMapReady, mapStyle }) {
  useCss()
  const { w, h } = FORMATOS[format] || FORMATOS.story
  const pad = px(w, 54)
  const by = (id) => a.metrics.find(m => m.id === id)
  const sel = (metrics && metrics.length ? metrics : a.secundarias.map(m => m.id))
  const chosen = a.secundarias.filter(m => sel.includes(m.id))
  const base = { width: w, height: h, fontSize: 16 }
  const SPORT_PHOTO = { running: '/share/assets/run_m.jpg', cycling: '/share/assets/bike_m.jpg', swimming: '/share/assets/swim_m.jpg' }
  const foto = photoUrl || SPORT_PHOTO[a.sport]
  const Foto = ({ pos }) => <img className="photo" src={foto || '/share/assets/fondo_grunge.jpg'} alt="" style={pos ? { objectPosition: pos } : undefined} />
  const Sig = ({ wd = 150 }) => <div className="sig" style={{ width: px(w, wd), height: px(w, 9), margin: `${px(w, 20)}px 0 ${px(w, 24)}px` }} />

  // ───── ROUTE ─────  (fondo topográfico de marca + ruta GPS real en SVG)
  if (template === 'route') {
    return (
      <div className="nss" style={base}>
        <img className="photo" src="/share/assets/fondo_topo.jpg" alt="" />
        <div className="ov" style={{ background: 'linear-gradient(180deg,rgba(11,16,32,.25) 0%,rgba(11,16,32,.05) 30%,rgba(11,16,32,.55) 72%,rgba(11,16,32,.92) 100%)' }} />
        <div style={{ position: 'absolute', top: px(w, 230), left: px(w, 70), right: px(w, 70), height: px(w, 720), zIndex: 2 }}>
          {route && route.length > 1 && <RutaSVG coords={route} />}
        </div>
        <div className="in">
          <Top w={w} date={a.date} />
          <div className="mid" style={{ padding: `0 ${pad}px ${px(w, 60)}px`, justifyContent: 'flex-end' }}>
            <Disc w={w} a={a} />
            <Hero w={w} m={a.hero} size={168} />
            <Sig />
            <div style={{ display: 'flex', gap: px(w, 44) }}><Col m={by('time')} w={w} /><Col m={by('ascent')} w={w} /></div>
            <Elev data={elevation} w={w} />
            <Tag w={w} />
          </div>
        </div>
      </div>
    )
  }

  // ───── PERFORMANCE ─────
  if (template === 'performance') {
    const m1 = by('hr_avg'), m2 = by('power') || by('speed') || by('pace') || by('pace100')
    const data = (series || []).map((p, i) => ({ i, hr: p.hr, power: p.power }))
    return (
      <div className="nss" style={base}>
        <Foto pos="center 24%" />
        <div className="ov" style={{ background: OV_LEFT }} /><div className="ov" style={{ background: OV_BASE }} />
        <div className="in">
          <Top w={w} date={a.date} />
          <div className="mid" style={{ padding: `0 ${pad}px` }}>
            <Disc w={w} a={a} />
            <Hero w={w} m={a.hero} size={132} />
            <div style={{ display: 'flex', gap: px(w, 50), margin: `${px(w, 26)}px 0 ${px(w, 20)}px` }}>
              {m1?.available && <div><div className="k" style={{ fontSize: px(w, 22), color: SHARE.purple }}>{I.hr(px(w, 22))} {m1.label}</div><div className="v" style={{ fontSize: px(w, 66), marginTop: px(w, 4) }}>{m1.display}<small style={{ fontSize: px(w, 24) }}>{m1.unit}</small></div></div>}
              {m2?.available && <div><div className="k" style={{ fontSize: px(w, 22), color: SHARE.green }}>{I.pow(px(w, 22))} {m2.label}</div><div className="v" style={{ fontSize: px(w, 66), marginTop: px(w, 4) }}>{m2.display}<small style={{ fontSize: px(w, 24) }}>{m2.unit}</small></div></div>}
            </div>
            {data.length > 2 && <div style={{ height: px(w, 130) }}>
              <ResponsiveContainer width="100%" height="100%"><LineChart data={data} margin={{ top: 6, right: 2, bottom: 0, left: 2 }}>
                {a.series.hr && <Line dataKey="hr" stroke={SHARE.purple} strokeWidth={3} dot={false} isAnimationActive={false} />}
                {a.series.power && <Line dataKey="power" stroke={SHARE.green} strokeWidth={3} dot={false} isAnimationActive={false} />}
              </LineChart></ResponsiveContainer>
            </div>}
            <div style={{ display: 'flex', gap: px(w, 7), marginTop: px(w, 6) }}>{[SHARE.green, SHARE.green, '#5aa6d8', SHARE.purple, SHARE.purple].map((c, i) => <div key={i} className="zbar" style={{ background: c, opacity: .9, height: px(w, 10) }} />)}</div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: px(w, 8), fontSize: px(w, 17), fontWeight: 600, letterSpacing: '.1em', color: 'rgba(255,255,255,.5)' }}>{['Z1', 'Z2', 'Z3', 'Z4', 'Z5'].map(z => <span key={z}>{z}</span>)}</div>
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
        <div className="ov" style={{ background: OV_LEFT }} /><div className="ov" style={{ background: OV_BASE }} />
        <div className="in">
          <Top w={w} date={a.date} />
          <div className="mid" style={{ padding: `0 ${pad}px` }}>
            <Disc w={w} a={a} />
            <div className="hero" style={{ fontSize: px(w, 210) }}>{a.hero?.display}<small style={{ fontSize: px(w, 74), marginLeft: px(w, 6) }}>{a.hero?.unit}</small></div>
            <Sig />
            <div style={{ display: 'flex', gap: px(w, 50) }}><Col m={by('time')} w={w} /><Col m={chosen.find(m => m.id !== 'time')} w={w} /></div>
          </div>
        </div>
      </div>
    )
  }

  // ───── EDITORIAL ─────
  return (
    <div className="nss" style={base}>
      <Foto />
      <div className="ov" style={{ background: OV_LEFT }} /><div className="ov" style={{ background: OV_BASE }} />
      <div className="in">
        <Top w={w} date={a.date} />
        <div className="mid" style={{ padding: `0 ${pad}px` }}>
          <Disc w={w} a={a} />
          <Hero w={w} m={a.hero} size={184} />
          <Sig />
          <div style={{ display: 'flex', gap: px(w, 46) }}>
            <Col m={by('time')} w={w} />
            <Col m={by('pace') || by('pace100') || by('speed')} w={w} />
            {chosen.filter(m => !['time', 'pace', 'pace100', 'speed'].includes(m.id)).slice(0, 1).map(m => <Col key={m.id} m={m} w={w} />)}
          </div>
          <Tag w={w} />
        </div>
      </div>
    </div>
  )
}
