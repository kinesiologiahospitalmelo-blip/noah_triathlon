// src/share/adapters.js
// ─────────────────────────────────────────────────────────────────────────────
// Capa adaptadora: traduce los datos REALES de NOAH a una estructura normalizada
// que consumen las plantillas. Las plantillas NO tocan el backend directamente.
//
// Entrada (la arma data.js desde /sesiones/:id/share_data):
//   raw = {
//     sesion: { ...columnas reales de `sesiones`... },
//     stats:  { hr_avg, hr_max, power_avg, power_np, cadence_avg,
//               stride_avg_m, vert_osc_avg_cm, gct_avg_ms },   // agregados de activity_samples
//     flags:  { hasGps, hasElevation, hasHR, hasPower, hasCadence, hasLaps, hasDynamics },
//     laps:   [ { lap_num, distance_km, duration_min, hr_avg, hr_max, pace,
//                 avg_power, cadence, ascenso_m, max_power, lap_if, lap_tss,
//                 gct_ms, vert_osc_mm, stride_m } ]
//   }
//
// origin de cada métrica: 'backend' = campo que viene del backend (quizá con
// conversión de unidad); 'derivado' = calculado/agregado acá.
// ─────────────────────────────────────────────────────────────────────────────

import { metric, F, mmss, hms, isNum, usable } from './metrics.js'
import { SHARE_ACCENT } from './tokens.js'

const SPORT_LABEL = { running: 'Carrera', cycling: 'Ciclismo', swimming: 'Natación' }

function derivarFlags(raw) {
  const s = raw.streams || []
  const f = raw.flags || {}
  const hasGps = f.hasGps ?? s.some(p => isNum(p.lat) && isNum(p.lon) && !(p.lat === 0 && p.lon === 0))
  return {
    hasGps,
    hasElevation: f.hasElevation ?? s.some(p => isNum(p.altitude_m)),
    hasHR:        f.hasHR        ?? s.some(p => usable(p.hr)),
    hasPower:     f.hasPower     ?? s.some(p => usable(p.power_w)),
    hasCadence:   f.hasCadence   ?? s.some(p => usable(p.cadence)),
    hasLaps:      f.hasLaps      ?? (Array.isArray(raw.laps) && raw.laps.length > 1),
    hasDynamics:  f.hasDynamics  ?? !!(raw.stats && (usable(raw.stats.stride_avg_m) || usable(raw.stats.vert_osc_avg_cm) || usable(raw.stats.gct_avg_ms))),
  }
}

function seriesDisponibles(flags) {
  return { hr: flags.hasHR, power: flags.hasPower, altitude: flags.hasElevation, cadence: flags.hasCadence }
}

const tiempoSeg = (ses) => (isNum(ses.duration_min) ? ses.duration_min * 60 : null)

// ── Parciales (laps) normalizados, con unidades ──────────────────────────────
function normalizarParciales(raw, sport) {
  const laps = Array.isArray(raw.laps) ? raw.laps : []
  return laps.map((l) => {
    const tSeg = isNum(l.duration_min) ? l.duration_min * 60 : null
    const p = {
      lap: l.lap_num,
      distance: { value: usable(l.distance_km) ? (sport === 'swimming' ? l.distance_km * 1000 : l.distance_km) : null,
                  unit: sport === 'swimming' ? 'm' : 'km' },
      time:     { value: tSeg, unit: 's', display: isNum(tSeg) ? hms(tSeg) : null },
      hr_avg:   { value: usable(l.hr_avg) ? l.hr_avg : null, unit: 'ppm' },
    }
    if (sport === 'swimming') {
      // ritmo /100m del largo (calculado desde distancia+tiempo)
      const m = p.distance.value
      p.pace = { value: (isNum(m) && m > 0 && isNum(tSeg)) ? (tSeg / 60) / (m / 100) : null,
                 unit: '/100m', origin: 'derivado',
                 display: (isNum(m) && m > 0 && isNum(tSeg)) ? mmss((tSeg / 60) / (m / 100)) : null }
    } else {
      p.pace  = { value: usable(l.pace) ? l.pace : null, unit: sport === 'cycling' ? '/km' : '/km',
                  origin: usable(l.pace) ? 'backend' : 'derivado',
                  display: usable(l.pace) ? mmss(l.pace) : null }
      p.power = { value: usable(l.avg_power) ? l.avg_power : null, unit: 'W' }
      p.cadence = { value: usable(l.cadence) ? l.cadence : null, unit: 'ppm' }
    }
    return p
  })
}

// ── RUNNING ──────────────────────────────────────────────────────────────────
function running(ses, raw, flags) {
  const tSeg = tiempoSeg(ses)
  const st = raw.stats || {}
  let paceVal = ses.pace, paceOrigin = 'backend'
  if (!usable(paceVal) && usable(ses.distance_km) && isNum(tSeg)) {
    paceVal = (tSeg / 60) / ses.distance_km; paceOrigin = 'derivado'
  }
  return [
    // principales
    metric('distance', 'Distancia', 'km', ses.distance_km, F.km, { priority: 1, group: 'distancia', origin: 'backend' }),
    metric('time', 'Tiempo', '', tSeg, F.timeSec, { priority: 1, group: 'tiempo', origin: 'backend' }),
    metric('pace', 'Ritmo', '/km', paceVal, F.paceKm, { priority: 1, group: 'ritmo', source: paceOrigin === 'derivado' ? 'calculado' : 'medido', origin: paceOrigin }),
    metric('ascent', 'Desnivel', 'm', ses.ascenso_m, F.mPlus, { priority: 1, group: 'distancia', allowZero: true, origin: 'backend' }),
    // secundarias
    metric('hr_avg', 'FC media', 'ppm', ses.hr_avg ?? st.hr_avg, F.int, { group: 'fc', origin: 'backend' }),
    metric('hr_max', 'FC máx', 'ppm', ses.hr_max ?? st.hr_max, F.int, { group: 'fc', origin: 'backend' }),
    metric('cadence', 'Cadencia', 'ppm', st.cadence_avg, F.int, { group: 'dinamica', origin: 'derivado', source: 'medido' }),
    metric('stride', 'Zancada', 'm', st.stride_avg_m, F.dec1, { group: 'dinamica', origin: 'derivado', source: 'medido' }),
    metric('vosc', 'Osc. vertical', 'cm', st.vert_osc_avg_cm, F.dec1, { group: 'dinamica', origin: 'derivado', source: 'medido' }),
    metric('gct', 'GCT', 'ms', st.gct_avg_ms, F.int, { group: 'dinamica', origin: 'derivado', source: 'medido' }),
    metric('power', 'Potencia', 'W', ses.potencia_media ?? st.power_avg, F.int, { group: 'potencia', origin: ses.potencia_media != null ? 'backend' : 'derivado' }),
    metric('tss', 'Carga (TSS)', '', ses.tss_total, F.int, { group: 'carga', origin: 'backend' }),
    metric('if', 'IF', '', ses.intensity_factor, F.if_, { group: 'carga', origin: 'backend', source: 'calculado' }),
    metric('cal', 'Calorías', 'kcal', ses.calorias, F.int, { group: 'carga', origin: 'backend' }),
    metric('te', 'TE aeróbico', '', ses.te_aerobico, F.dec1, { group: 'carga', origin: 'backend' }),
  ]
}

// ── CICLISMO ─────────────────────────────────────────────────────────────────
function cycling(ses, raw, flags) {
  const tSeg = tiempoSeg(ses)
  const st = raw.stats || {}
  let spd = ses.speed_kmh, spdOrigin = 'backend'
  if (!usable(spd) && usable(ses.distance_km) && isNum(tSeg)) {
    spd = ses.distance_km / (tSeg / 3600); spdOrigin = 'derivado'
  }
  return [
    metric('distance', 'Distancia', 'km', ses.distance_km, F.km, { priority: 1, group: 'distancia', origin: 'backend' }),
    metric('time', 'Tiempo', '', tSeg, F.timeSec, { priority: 1, group: 'tiempo', origin: 'backend' }),
    metric('speed', 'Velocidad', 'km/h', spd, F.kmh, { priority: 1, group: 'ritmo', source: spdOrigin === 'derivado' ? 'calculado' : 'medido', origin: spdOrigin }),
    metric('ascent', 'Desnivel', 'm', ses.ascenso_m, F.mPlus, { priority: 1, group: 'distancia', allowZero: true, origin: 'backend' }),
    metric('power', 'Potencia', 'W', ses.potencia_media ?? st.power_avg, F.int, { group: 'potencia', origin: ses.potencia_media != null ? 'backend' : 'derivado' }),
    metric('pwr_max', 'Potencia máx', 'W', ses.potencia_max, F.int, { group: 'potencia', origin: 'backend' }),
    metric('np', 'NP', 'W', ses.np_watts ?? st.power_np, F.int, { group: 'potencia', source: 'calculado', origin: ses.np_watts != null ? 'backend' : 'derivado' }),
    metric('wkg', 'W/kg', '', ses.wkg, F.dec1, { group: 'potencia', source: 'calculado', origin: 'backend' }),
    metric('if', 'IF', '', ses.intensity_factor, F.if_, { group: 'carga', source: 'calculado', origin: 'backend' }),
    metric('tss', 'Carga (TSS)', '', ses.tss_total, F.int, { group: 'carga', origin: 'backend' }),
    metric('hr_avg', 'FC media', 'ppm', ses.hr_avg ?? st.hr_avg, F.int, { group: 'fc', origin: 'backend' }),
    metric('hr_max', 'FC máx', 'ppm', ses.hr_max ?? st.hr_max, F.int, { group: 'fc', origin: 'backend' }),
    metric('cadence', 'Cadencia', 'rpm', st.cadence_avg, F.int, { group: 'dinamica', origin: 'derivado', source: 'medido' }),
    metric('cal', 'Calorías', 'kcal', ses.calorias, F.int, { group: 'carga', origin: 'backend' }),
  ]
}

// ── NATACIÓN ─────────────────────────────────────────────────────────────────
function swimming(ses, raw, flags) {
  const tSeg = tiempoSeg(ses)
  const st = raw.stats || {}
  const metros = usable(ses.distance_km) ? ses.distance_km * 1000 : null
  let pace100 = null
  if (isNum(metros) && metros > 0 && isNum(tSeg)) pace100 = (tSeg / 60) / (metros / 100)
  return [
    metric('distance', 'Distancia', 'm', metros, F.m, { priority: 1, group: 'distancia', origin: 'backend' }),
    metric('time', 'Tiempo', '', tSeg, F.timeSec, { priority: 1, group: 'tiempo', origin: 'backend' }),
    metric('pace100', 'Ritmo', '/100m', pace100, F.pace100, { priority: 1, group: 'ritmo', source: 'calculado', origin: 'derivado' }),
    metric('swolf', 'SWOLF', '', ses.swolf, F.int, { group: 'nado', origin: 'backend' }),
    metric('strokes', 'Paladas', '', ses.paladas, F.int, { group: 'nado', origin: 'backend' }),
    metric('laps', 'Largos', '', ses.n_laps, F.int, { group: 'nado', origin: 'backend' }),
    metric('hr_avg', 'FC media', 'ppm', ses.hr_avg ?? st.hr_avg, F.int, { group: 'fc', origin: 'backend' }),
    metric('hr_max', 'FC máx', 'ppm', ses.hr_max ?? st.hr_max, F.int, { group: 'fc', origin: 'backend' }),
    metric('tss', 'Carga (TSS)', '', ses.tss_total, F.int, { group: 'carga', origin: 'backend' }),
    metric('cal', 'Calorías', 'kcal', ses.calorias, F.int, { group: 'carga', origin: 'backend' }),
  ]
}

const BY_SPORT = { running, cycling, swimming }

export function normalizeActivity(raw) {
  const ses = raw.sesion || {}
  const sport = ses.sport
  const build = BY_SPORT[sport]
  if (!build) throw new Error(`Disciplina no soportada: ${sport}`)

  const flags = derivarFlags(raw)
  const metrics = build(ses, raw, flags)
  const principal = metrics.filter(m => m.priority === 1 && m.available)
  const secundarias = metrics.filter(m => m.priority === 2 && m.available)
  const parciales = normalizarParciales(raw, sport)

  const esNado = sport === 'swimming'
  const isOutdoor = flags.hasGps

  return {
    id: ses.id,
    sport,
    sexo: (raw.sexo || 'M').toString().toUpperCase().startsWith('F') ? 'F' : 'M',
    sportLabel: SPORT_LABEL[sport] || sport,
    subtipo: esNado ? (flags.hasGps ? 'aguas abiertas' : 'piscina') : null,
    accent: SHARE_ACCENT,
    date: ses.fecha,
    tipo: ses.tipo_sesion || null,
    isOutdoor,
    flags,
    series: seriesDisponibles(flags),
    hero: principal.find(m => m.id === 'distance') || principal[0] || null,
    metrics,                                   // todas, con .available / .selectable
    principal,                                 // disponibles, prioridad 1
    secundarias,                               // disponibles, prioridad 2 (seleccionables)
    parciales,                                 // laps/largos normalizados con unidades
    templatesAllowed: {
      editorial: true,
      route: flags.hasGps,                     // sin GPS -> sin mapa (piscina)
      performance: flags.hasHR || flags.hasPower || flags.hasElevation || flags.hasLaps,
      minimal: true,
    },
    notas: esNado && !flags.hasGps ? ['Natación en piscina: sin recorrido GPS (plantilla Route oculta)'] : [],
  }
}
