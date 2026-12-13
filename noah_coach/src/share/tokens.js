// src/share/tokens.js
// ─────────────────────────────────────────────────────────────────────────────
// Identidad EXCLUSIVA de NOAH Share Studio — Brand Kit oficial (22-nov).
// AISLADO a propósito: no importa ni modifica noahTheme.js, ni la paleta global,
// ni Archivo/IBM Plex Mono. Solo lo consume el módulo Share y las imágenes que
// exporta. Si el resto de la app sigue en coral/salvia, acá NO cambia nada.
// ─────────────────────────────────────────────────────────────────────────────

export const SHARE = {
  purple:     '#8057D8',  // violeta principal
  purpleDark: '#5935A8',
  green:      '#35C29B',  // verde principal
  greenDark:  '#1F806D',
  navy:       '#0B1020',  // fondo oscuro
  light:      '#F5F7FA',  // texto/fondo claro
  grey:       '#D9DDE5',  // gris secundario
}

// Tipografías del Brand Kit. Sora = títulos, cifras y protagonistas.
// Inter = textos, etiquetas e info secundaria. (Se cargan solo dentro de Share.)
export const SHARE_FONT = {
  display: "'Sora', system-ui, -apple-system, sans-serif",
  ui:      "'Inter', system-ui, -apple-system, sans-serif",
}

// El Brand Kit tiene 2 acentos (violeta/verde) para 3 disciplinas.
// Decisión aislada del módulo: violeta = acento universal; verde = realce
// secundario/positivo. La disciplina se diferencia por isotipo + etiqueta, no por
// un tercer color inventado (se respeta "no colores fuera del brand kit").
export const SHARE_ACCENT = SHARE.purple
export const SHARE_ACCENT_2 = SHARE.green

// Isotipo oficial: se usa el SVG del Brand Kit tal cual (no se redibuja).
// Rutas de asset dentro del módulo (a copiar desde el Brand Kit en Fase 3):
export const SHARE_ISOTIPO = {
  light: 'share/assets/NOAH_isotipo_blanco.svg',       // para fondos oscuros
  dark:  'share/assets/NOAH_isotipo_negro.svg',        // para fondos claros
  color: 'share/assets/NOAH_isotipo_color.svg',
}
