// src/share/exportCard.js
// ─────────────────────────────────────────────────────────────────────────────
// Exportación de una tarjeta a PNG en resolución real (1080 de ancho).
// Problema conocido: html-to-image NO captura el canvas WebGL de MapLibre (queda
// en blanco) y, si los tiles no tuvieran CORS, el canvas quedaría "tainted".
// Solución: ANTES de exportar, se lee el canvas del mapa con getCanvas().toDataURL()
// (posible gracias a preserveDrawingBuffer:true y a que Esri responde CORS *), se
// reemplaza el mapa WebGL por una <img> raster con esa captura, se exporta toda la
// tarjeta con html-to-image, y se restaura. Así el mapa queda idéntico a la preview.
// ─────────────────────────────────────────────────────────────────────────────
import { toPng } from 'html-to-image'

// Rasteriza el mapa (si lo hay) dentro de la tarjeta, de forma temporal.
function rasterizarMapa(cardEl, mapInstance) {
  if (!mapInstance) return () => {}
  let dataUrl
  try {
    dataUrl = mapInstance.getCanvas().toDataURL('image/png')
  } catch (e) {
    // canvas tainted (tiles sin CORS) u otro problema → no rasterizamos; se
    // informa y html-to-image hará lo que pueda (el mapa podría salir vacío).
    console.warn('[share] no se pudo leer el canvas del mapa:', e && e.message)
    return () => {}
  }
  const wrap = cardEl.querySelector('.mapwrap')
  if (!wrap) return () => {}
  const img = document.createElement('img')
  img.src = dataUrl
  img.decoding = 'sync'
  img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0;'
  wrap.style.visibility = 'hidden'
  wrap.parentNode.insertBefore(img, wrap)
  return () => { img.remove(); wrap.style.visibility = '' }
}

// Exporta el nodo .nss a un dataURL PNG en (width×height) px reales.
// mapInstance: instancia MapLibre si la plantilla es Route (si no, null).
export async function cardToPng(cardEl, { width, height, mapInstance = null } = {}) {
  const restaurar = rasterizarMapa(cardEl, mapInstance)
  try {
    // Esperar a que las fuentes estén listas → el texto se embebe correcto.
    if (document.fonts && document.fonts.ready) { try { await document.fonts.ready } catch (_) {} }
    return await toPng(cardEl, {
      width, height,
      canvasWidth: width, canvasHeight: height,
      pixelRatio: 1,
      cacheBust: true,
      // Neutraliza cualquier transform de la preview (escala del editor).
      style: { transform: 'none', transformOrigin: 'top left', margin: '0' },
    })
  } finally {
    restaurar()
  }
}

// Dispara la descarga de un dataURL como archivo.
export function descargar(dataUrl, nombre) {
  const a = document.createElement('a')
  a.href = dataUrl; a.download = nombre
  document.body.appendChild(a); a.click(); a.remove()
}

// dataURL -> Blob (por si se quiere compartir con la Web Share API en móvil).
export function dataUrlABlob(dataUrl) {
  const [cab, b64] = dataUrl.split(',')
  const mime = (cab.match(/:(.*?);/) || [])[1] || 'image/png'
  const bin = atob(b64); const u8 = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
  return new Blob([u8], { type: mime })
}
