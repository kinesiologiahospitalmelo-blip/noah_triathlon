// src/share/ShareStudio.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Editor del Share Studio: carga la actividad por el adaptador, deja elegir
// plantilla / formato / foto / métricas y muestra la preview en vivo.
// Módulo AISLADO: no toca estilos ni navegación globales. La EXPORTACIÓN a imagen
// es Fase 5 (pendiente validar WebGL/CORS del mapa con html-to-image) → acá el
// botón queda preparado pero marcado.
// ─────────────────────────────────────────────────────────────────────────────
import '@fontsource/sora/400.css'
import '@fontsource/sora/600.css'
import '@fontsource/sora/700.css'
import '@fontsource/sora/800.css'
import '@fontsource/inter/400.css'
import '@fontsource/inter/600.css'
import { useEffect, useState, useRef } from 'react'
import { loadActivity, loadStreams } from './data.js'
import ShareCard, { FORMATOS } from './ShareCard.jsx'
import { cardToPng, descargar, dataUrlABlob } from './exportCard.js'
import { SHARE, SHARE_FONT } from './tokens.js'

const TPL = [
  { id: 'editorial', label: 'Editorial' },
  { id: 'route', label: 'Route' },
  { id: 'performance', label: 'Performance' },
  { id: 'minimal', label: 'Minimal' },
]
const FMT = [
  { id: 'story', label: 'Story 9:16' },
  { id: 'feed', label: 'Feed 4:5' },
  { id: 'square', label: 'Cuadrado 1:1' },
]

export default function ShareStudio({ API, token, atletaId, sesionId, onClose }) {
  const [act, setAct] = useState(null)
  const [err, setErr] = useState(null)
  const [tpl, setTpl] = useState('editorial')
  const [fmt, setFmt] = useState('story')
  const [photo, setPhoto] = useState(null)       // dataURL de la foto del atleta
  const [streams, setStreams] = useState(null)   // {coords, elevation, series, zonas}
  const [sel, setSel] = useState([])             // ids de secundarias elegidas
  const [mapInst, setMapInst] = useState(null)   // instancia MapLibre (plantilla Route)
  const [expo, setExpo] = useState(false)        // exportando…
  const fileRef = useRef(null)
  const fullRef = useRef(null)                    // contenedor a tamaño real

  // cargar actividad normalizada
  useEffect(() => {
    let vivo = true
    loadActivity({ API, token, sesionId })
      .then(a => { if (!vivo) return; setAct(a); setSel(a.secundarias.slice(0, 3).map(m => m.id)) })
      .catch(e => vivo && setErr(String(e)))
    return () => { vivo = false }
  }, [API, token, sesionId])

  // traer streams (recorrido + elevación + series + zonas) una vez cargada la actividad
  useEffect(() => {
    if (act && !streams) {
      loadStreams({ API, token, atletaId, sesionId }).then(setStreams).catch(() => {})
    }
  }, [act, streams, API, token, atletaId, sesionId])

  const panelMsg = { padding: 24, fontFamily: SHARE_FONT.ui, color: SHARE.navy, background: SHARE.light, borderRadius: 20, boxShadow: '0 30px 80px -20px rgba(0,0,0,0.55)' }
  if (err) return (
    <div style={panelMsg}>
      No se pudo cargar la actividad: {err}
      {onClose && <div style={{ marginTop: 16 }}><button onClick={onClose} style={{ padding: '10px 16px', borderRadius: 10, border: `1.5px solid ${SHARE.grey}`, background: 'transparent', color: SHARE.navy, fontWeight: 600, cursor: 'pointer' }}>Cerrar</button></div>}
    </div>
  )
  if (!act) return <div style={panelMsg}>Cargando…</div>

  const permitida = (id) => act.templatesAllowed[id]
  const tplActual = permitida(tpl) ? tpl : 'editorial'

  const onFoto = (e) => {
    const f = e.target.files?.[0]; if (!f) return
    const r = new FileReader(); r.onload = () => setPhoto(r.result); r.readAsDataURL(f)
  }
  const toggle = (id) => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id].slice(-4))

  const nombreArchivo = () => `noah_${act.sport}_${tplActual}_${fmt}.png`

  const generarPng = async () => {
    const node = fullRef.current?.querySelector('.nss')
    if (!node) throw new Error('No se encontró la tarjeta')
    return await cardToPng(node, { width: w, height: h,
      mapInstance: tplActual === 'route' ? mapInst : null })
  }

  // Descargar la imagen al dispositivo.
  const exportar = async () => {
    setExpo(true)
    try {
      const url = await generarPng()
      descargar(url, nombreArchivo())
    } catch (e) {
      alert('No se pudo descargar: ' + ((e && e.message) || 'error desconocido'))
    } finally { setExpo(false) }
  }

  // Compartir a redes (IG, TikTok, X, WhatsApp…) con el menú nativo del celular.
  const compartir = async () => {
    setExpo(true)
    try {
      const url = await generarPng()
      const file = new File([dataUrlABlob(url)], nombreArchivo(), { type: 'image/png' })
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'NOAH', text: '#NOAHShare' })
      } else {
        // Navegador sin compartir de archivos (ej. escritorio) → descarga.
        descargar(url, nombreArchivo())
        alert('Tu navegador no permite compartir directo. Descargué la imagen para que la subas a la red que quieras.')
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return   // el usuario canceló: no es error
      alert('No se pudo compartir: ' + ((e && e.message) || 'error desconocido'))
    } finally { setExpo(false) }
  }

  // escala de la preview para que entre en pantalla
  const { w, h } = FORMATOS[fmt]
  const escala = Math.min(360 / w, 640 / h)

  const chip = (on) => ({
    padding: '8px 14px', borderRadius: 999, cursor: 'pointer', fontSize: 13, fontWeight: 600,
    fontFamily: SHARE_FONT.ui, border: `1.5px solid ${on ? SHARE.purple : SHARE.grey}`,
    background: on ? SHARE.purple : 'transparent', color: on ? '#fff' : SHARE.navy,
  })

  return (
    <div style={{ display: 'flex', gap: 28, padding: 24, fontFamily: SHARE_FONT.ui, color: SHARE.navy, flexWrap: 'wrap', background: SHARE.light, borderRadius: 20, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 30px 80px -20px rgba(0,0,0,0.55)' }}>
      {/* preview */}
      <div style={{ width: w * escala, height: h * escala, flex: 'none' }}>
        <div ref={fullRef} style={{ width: w, height: h, transform: `scale(${escala})`, transformOrigin: 'top left' }}>
          <ShareCard activity={act} template={tplActual} format={fmt}
                     photoUrl={photo} metrics={sel}
                     route={streams?.coords} elevation={streams?.elevation}
                     series={streams?.series} zonas={streams?.zonas}
                     onMapReady={setMapInst} />
        </div>
      </div>

      {/* controles */}
      <div style={{ flex: 1, minWidth: 260, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div>
          <div style={lab}>Plantilla</div>
          <div style={fila}>
            {TPL.map(t => {
              const ok = permitida(t.id)
              return <div key={t.id} onClick={() => ok && setTpl(t.id)}
                style={{ ...chip(tplActual === t.id), opacity: ok ? 1 : .35, cursor: ok ? 'pointer' : 'not-allowed' }}>
                {t.label}{!ok && ' ·'}</div>
            })}
          </div>
          {!permitida('route') && <div style={nota}>Route no disponible: esta actividad no tiene GPS.</div>}
        </div>

        <div>
          <div style={lab}>Formato</div>
          <div style={fila}>{FMT.map(f => <div key={f.id} onClick={() => setFmt(f.id)} style={chip(fmt === f.id)}>{f.label}</div>)}</div>
        </div>

        <div>
          <div style={lab}>Foto del atleta</div>
          <div style={fila}>
            <div style={chip(false)} onClick={() => fileRef.current?.click()}>Subir foto</div>
            {photo && <div style={chip(false)} onClick={() => setPhoto(null)}>Quitar</div>}
            <input ref={fileRef} type="file" accept="image/*" onChange={onFoto} style={{ display: 'none' }} />
          </div>
        </div>

        <div>
          <div style={lab}>Métricas secundarias (hasta 4)</div>
          <div style={fila}>
            {act.secundarias.map(m => <div key={m.id} onClick={() => toggle(m.id)} style={chip(sel.includes(m.id))}>{m.label}</div>)}
          </div>
        </div>

        <div style={{ marginTop: 'auto', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button onClick={compartir} disabled={expo}
            style={{ padding: '12px 24px', borderRadius: 12, border: 'none', background: SHARE.purple, color: '#fff', fontWeight: 700, fontFamily: SHARE_FONT.display, cursor: expo ? 'wait' : 'pointer', opacity: expo ? .7 : 1 }}>
            {expo ? 'Generando…' : 'Compartir'}
          </button>
          <button onClick={exportar} disabled={expo}
            style={{ padding: '12px 18px', borderRadius: 12, border: `1.5px solid ${SHARE.purple}`, background: 'transparent', color: SHARE.purple, fontWeight: 700, fontFamily: SHARE_FONT.ui, cursor: expo ? 'wait' : 'pointer', opacity: expo ? .7 : 1 }}>
            Descargar
          </button>
          {onClose && <button onClick={onClose} style={{ padding: '12px 18px', borderRadius: 12, border: `1.5px solid ${SHARE.grey}`, background: 'transparent', color: SHARE.navy, fontWeight: 600, cursor: 'pointer' }}>Cerrar</button>}
        </div>
      </div>
    </div>
  )
}

const lab  = { fontSize: 12, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: '#6b7280', marginBottom: 8 }
const fila = { display: 'flex', gap: 8, flexWrap: 'wrap' }
const nota = { fontSize: 12, color: '#9aa0ab', marginTop: 6 }
