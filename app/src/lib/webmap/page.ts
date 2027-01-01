// Strona z mapą: wygląd, program przeglądarki i dane spakowane w jednym pliku.
import type { WebMap } from './types'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

const STYLE = `*{box-sizing:border-box}[hidden]{display:none!important}html,body{margin:0;height:100%}
body{font:14px/1.4 system-ui,sans-serif;color:#111827;background:#fff;overflow:hidden}
#mapa{position:fixed;inset:0;width:100%;height:100%;touch-action:none;cursor:grab;outline-offset:-3px}
.box{position:fixed;background:#fff;border:1px solid #d1d5db;border-radius:12px;box-shadow:0 2px 10px #0002}
button{font:inherit;min-width:40px;min-height:40px;border:0;background:none;border-radius:12px;cursor:pointer;color:inherit}
button:hover{background:#f3f4f6}button:focus-visible,summary:focus-visible{outline:2px solid #2563eb}
#przyciski{left:10px;top:10px;display:grid}#przyciski button{font-size:20px}
#prawy{position:fixed;right:10px;top:10px;bottom:44px;width:min(320px,calc(100vw - 76px));display:flex;flex-direction:column;gap:8px;align-items:flex-end;pointer-events:none}
#prawy>*{pointer-events:auto}#prawy .box{position:static}
#lista{font-weight:600;padding:0 14px}
#panel{width:100%;overflow:auto;padding:10px 12px;flex:0 1 auto}h1{font-size:16px;margin:0 0 6px;overflow-wrap:anywhere}
ul{list-style:none;margin:0;padding:0}#warstwy>li{padding:4px 0}label{display:flex;gap:8px;font-weight:600;overflow-wrap:anywhere}
#warstwy ul{padding-left:22px;font-size:13px}#warstwy ul li{display:flex;gap:6px;align-items:center;overflow-wrap:anywhere}#warstwy ul img{width:28px;height:16px;flex:none}.head{font-weight:600}
#info{width:100%;min-height:120px;flex:0 1 auto;overflow:auto;padding:4px 12px 10px}#info>button{position:sticky;top:0;float:right;background:#fff}
summary{cursor:pointer;padding:8px 0;font-weight:600;overflow-wrap:anywhere}small{display:block;font-weight:400;color:#4b5563}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;vertical-align:top;padding:3px 6px 3px 0;border-top:1px solid #e5e7eb;overflow-wrap:anywhere}th{font-weight:400;color:#4b5563;width:40%}
td img{max-width:100%;border-radius:8px;cursor:zoom-in}td img.big{position:fixed;inset:0;margin:auto;max-height:100%;z-index:9;border-radius:0;cursor:zoom-out;box-shadow:0 0 0 100vmax #000c}
#dol{position:fixed;left:10px;right:10px;bottom:6px;display:flex;gap:6px 14px;flex-wrap:wrap;align-items:flex-end;font-size:12px;pointer-events:none;text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 3px #fff}
#skala{border:2px solid #111;border-top:0;text-align:center;white-space:nowrap;background:#fffb}#xy{white-space:pre;font-variant-numeric:tabular-nums}
#blad{position:fixed;inset:0;margin:auto;height:fit-content;max-width:420px;padding:20px;background:#fff}
@media(max-width:700px){#info{max-height:45vh}#xy{display:none}}`

/** Ciąg base64 z bajtów; w kawałkach, bo lista argumentów funkcji ma granicę. */
function base64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

export async function buildPage(map: WebMap, viewer: string): Promise<string> {
  const zipped = new Uint8Array(await new Response(new Blob([JSON.stringify(map)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
  const live = map.live ? ` ${new URL(map.live.url).origin}` : ''
  const t = Object.fromEntries(Object.entries(map.t).map(([k, v]) => [k, esc(v)])) as WebMap['t']
  return `<!DOCTYPE html>
<html lang="${esc(map.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:${live}; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${esc(map.title)}</title>
<style>${STYLE}</style>
</head>
<body>
<canvas id="mapa" tabindex="0" role="img" aria-label="${esc(map.title)}"></canvas>
<div id="przyciski" class="box"><button id="plus" title="${t.zoomIn}" aria-label="${t.zoomIn}">+</button><button id="minus" title="${t.zoomOut}" aria-label="${t.zoomOut}">−</button><button id="calosc" title="${t.home}" aria-label="${t.home}">⛶</button></div>
<div id="prawy"><button id="lista" class="box" aria-controls="panel">${t.layers}</button>
<div id="panel" class="box"><h1>${esc(map.title)}</h1><ul id="warstwy"></ul></div>
<div id="info" class="box" role="region" aria-live="polite" hidden><button id="zamknij" title="${t.close}" aria-label="${t.close}">✕</button><div id="opis"></div></div></div>
<div id="dol"><div id="skala"></div><div id="xy"></div><div id="zrodlo"></div></div>
<p id="blad" class="box" role="alert" hidden>${t.bad}</p>
<script id="dane" type="application/octet-stream">${base64(zipped)}</script>
<script type="module">${viewer.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')}</script>
</body>
</html>
`
}
