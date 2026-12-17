// src/share/data.js
// ─────────────────────────────────────────────────────────────────────────────
// Capa de datos del Share Studio. Pide al endpoint propio (read-only) y se lo
// da al adaptador. NO duplica lógica de negocio.
//
// Endpoint propio (autorizado, aislado, verifica propiedad en backend):
//   GET /sesiones/:sesion_id/share_data
//   -> { sesion:{columnas}, stats:{agregados}, flags:{disponibilidad}, laps:[parciales] }
//
// Para el mapa (plantilla Route) se usa el endpoint que YA existe:
//   GET /atletas/:id/activity_streams?sesion_id=  -> puntos lat/lon + series
// ─────────────────────────────────────────────────────────────────────────────

import { normalizeActivity } from './adapters.js'

function authGet(API, token, path) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {}
  return fetch(`${API}${path}`, { headers }).then(r => {
    if (!r.ok) throw new Error(`${path} -> HTTP ${r.status}`)
    return r.json()
  })
}

// Normaliza una actividad para el Share Studio (métricas + parciales + flags).
export async function loadActivity({ API, token, sesionId }) {
  const d = await authGet(API, token, `/sesiones/${sesionId}/share_data`)
  const body = d.data || d   // por si la API envuelve en {ok, data}
  return normalizeActivity({
    sesion: body.sesion || {},
    stats:  body.stats  || {},
    flags:  body.flags  || {},
    laps:   body.laps   || [],
    sexo:   body.sexo   || 'M',
  })
}

// Trae los streams para el Share: recorrido (lat/lon), elevación, series (FC/
// potencia) y zonas reales. El endpoint envuelve en {ok, data}, así que hay que
// desenvolver (ese era el bug por el que el mapa "nunca salía").
export async function loadStreams({ API, token, atletaId, sesionId }) {
  const r = await authGet(API, token, `/atletas/${atletaId}/activity_streams?sesion_id=${sesionId}`)
             .catch(() => ({}))
  const body = r.data || r
  const series = body.series || body.streams || []
  const num = (v) => (v != null && !Number.isNaN(Number(v)) ? Number(v) : null)

  const coords = series
    .filter(p => p.lat != null && p.lon != null && !(p.lat === 0 && p.lon === 0))
    .map(p => [p.lon, p.lat])   // [lng, lat]

  const elevation = series.map(p => num(p.altitude_m)).filter(v => v != null)

  // Serie para la curva (submuestreada a ~200 puntos para que exporte liviano).
  const paso = Math.max(1, Math.floor(series.length / 200))
  const curva = series.filter((_, i) => i % paso === 0)
    .map((p, i) => ({ i, hr: num(p.hr), power: num(p.power ?? p.power_w) }))

  return { coords, elevation, series: curva, zonas: body.zonas || {} }
}
