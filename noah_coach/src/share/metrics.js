// src/share/metrics.js
// ─────────────────────────────────────────────────────────────────────────────
// Modelo de métrica + formateadores + reglas de disponibilidad.
// Regla de oro (del spec): NO inventar datos, NO mostrar null/NaN/0-placeholder,
// diferenciar MEDIDO vs CALCULADO. Las plantillas NUNCA leen campos crudos del
// backend: solo consumen estas métricas normalizadas.
// ─────────────────────────────────────────────────────────────────────────────

// ── helpers numéricos ────────────────────────────────────────────────────────
export const isNum = (v) => typeof v === 'number' && isFinite(v)

// ¿El valor es usable? Por defecto exige > 0 (0 bpm, 0 W, 0 min/km son placeholders).
// allowZero=true para métricas donde 0 es legítimo (ej. desnivel llano).
export const usable = (v, allowZero = false) =>
  isNum(v) && (allowZero ? v >= 0 : v > 0)

// número con coma decimal (es-AR)
const nf = (v, dec = 0) =>
  Number(v).toLocaleString('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec })

// segundos -> "h:mm:ss" o "mm:ss"
export const hms = (sec) => {
  sec = Math.round(sec)
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  const p = (n) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`
}

// ritmo en min por unidad (min/km o min/100m) -> "m:ss"
export const mmss = (minPerUnit) => {
  const total = Math.round(minPerUnit * 60)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

// ── fábrica de métrica ───────────────────────────────────────────────────────
// id: identificador estable | label: nombre visible | unit: unidad normalizada
// raw: valor crudo (ya en la unidad de `unit`) | fmt: formateador -> display
// opts:
//   source   'medido' | 'calculado'  → naturaleza del dato (INTERNO; no se
//             imprime en la imagen salvo que sea realmente relevante)
//   origin   'backend' | 'derivado'  → de dónde salió el número (campo del
//             backend vs calculado/agregado por el adaptador). Para validación.
//   priority 1 = principal, 2 = secundaria
//   group    'distancia'|'tiempo'|'ritmo'|'fc'|'potencia'|'dinamica'|'nado'|'carga'
//   allowZero true si 0 es un valor legítimo (ej. desnivel llano)
export function metric(id, label, unit, raw, fmt, opts = {}) {
  const {
    source = 'medido', origin = 'backend',
    priority = 2, group = 'otros', allowZero = false,
  } = opts
  const available = usable(raw, allowZero)
  return {
    id,
    label,
    unit,                                   // unidad normalizada ('km','m','/km','/100m','W','ppm','ms','cm','')
    value: available ? Number(raw) : null,  // número crudo EN la unidad normalizada (para gráficos/reformatos)
    display: available ? fmt(raw) : null,   // string listo para pintar
    available,
    source,                                 // 'medido' | 'calculado'  (interno)
    origin,                                 // 'backend' | 'derivado'   (validación)
    priority,
    group,
    selectable: available,                  // el editor puede ofrecerla solo si hay dato
  }
}

// formateadores reutilizables
export const F = {
  km:       (v) => nf(v, 1),            // 12,4
  m:        (v) => nf(v, 0),            // 2000 (metros, natación)
  mPlus:    (v) => `+${nf(v, 0)}`,      // +248 (desnivel)
  timeMin:  (v) => hms(v * 60),         // duration_min -> h:mm:ss
  timeSec:  (v) => hms(v),
  paceKm:   (v) => mmss(v),             // min/km
  pace100:  (v) => mmss(v),             // min/100m
  kmh:      (v) => nf(v, 1),
  int:      (v) => nf(v, 0),
  if_:      (v) => nf(v, 2),            // 0,82
  dec1:     (v) => nf(v, 1),
}
