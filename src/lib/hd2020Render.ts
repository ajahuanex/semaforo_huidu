/**
 * Renderizado de un programa (zonas de texto/reloj/píxeles) a un mapa de bits
 * de 1 bit por píxel y construcción del archivo de programa HC/HP/HA que
 * esperan las controladoras single-colour (HD-W2/WF) por el puerto 6101.
 *
 * El render se hace con un canvas fuera de pantalla en el navegador a la
 * resolución real de la matriz (1:1) y luego se umbraliza la luminancia para
 * obtener la máscara binaria que se empaqueta en el archivo de programa.
 */

import type {
  MatrixProgram,
  MatrixZone,
  NumberFormat,
  SemaphoreSignal,
  SemaphoreZoneConfig,
  TextEffectType,
} from '../types/huidu';
import { buildHD2020ProgramFilePages, type HD2020ProgramFile } from './hd2020Protocol';

/** Puerto por defecto de la familia single-colour (LedArt "simple colour"). */
export const HD2020_PORT = 6101;

/**
 * Códigos de efecto reales del protocolo single-colour (§7.7).
 * Se usan variantes que operan sobre el mapa de bits normal (fila mayor):
 * 0 estático · 1 mover izq · 2 mover der · 3 mover arriba · 32 láser izq ·
 * 34 parpadeo. Las marquesinas continuas (202/203/204) requieren una página
 * en orden por columnas, que este renderizador aún no genera.
 */
export const EFFECT_CODES: Record<TextEffectType, number> = {
  immediate: 0,
  scroll_left: 1,
  scroll_right: 2,
  scroll_up: 3,
  blink: 34,
  laser: 32,
};

export function effectCodeFor(effect: TextEffectType | undefined): number {
  return effect ? EFFECT_CODES[effect] ?? 0 : 0;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Formatea un número de segundos según el formato elegido. */
export function formatDuration(totalSeconds: number, format: NumberFormat): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  if (format === 'seconds') return String(s);
  const ss = s % 60;
  if (format === 'mm:ss') return `${pad2(Math.floor(s / 60))}:${pad2(ss)}`;
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
}

function formatClock(format: string, nowMs: number): string {
  const d = new Date(nowMs);
  if (format === 'HH:mm') return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (format === 'DD/MM HH:mm') {
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/**
 * Fase activa del semáforo (ciclo rojo → verde → amarillo) en un instante dado,
 * junto con los segundos restantes de esa fase.
 */
export function semaphoreState(
  zone: Pick<SemaphoreZoneConfig, 'redSeconds' | 'greenSeconds' | 'yellowSeconds'>,
  elapsedSec: number
): { phase: 'red' | 'green' | 'yellow'; remaining: number } {
  const red = Math.max(1, zone.redSeconds);
  const green = Math.max(1, zone.greenSeconds);
  const yellow = Math.max(1, zone.yellowSeconds);
  const cycle = red + green + yellow;
  let t = ((elapsedSec % cycle) + cycle) % cycle;
  if (t < red) return { phase: 'red', remaining: red - t };
  t -= red;
  if (t < green) return { phase: 'green', remaining: green - t };
  t -= green;
  return { phase: 'yellow', remaining: yellow - t };
}

/** Paleta normalizada por defecto de las lámparas del semáforo (rojo/ámbar/verde).
 *  Se usa tanto en el render real del panel como en la vista previa del estudio. */
export const SEMAPHORE_COLORS = {
  red: '#FF0000',
  yellow: '#FFA000', // ámbar/naranja (más realista que el amarillo puro)
  green: '#00A651',
} as const;

/** Color de cada lámpara teniendo en cuenta la personalización de la zona. */
export function semaphoreLampColor(
  zone: Pick<SemaphoreZoneConfig, 'redColor' | 'amberColor' | 'greenColor'>,
  key: 'red' | 'yellow' | 'green'
): string {
  if (key === 'red') return zone.redColor ?? SEMAPHORE_COLORS.red;
  if (key === 'yellow') return zone.amberColor ?? SEMAPHORE_COLORS.yellow;
  return zone.greenColor ?? SEMAPHORE_COLORS.green;
}

/** Lámparas del semáforo en orden de módulos 1-3: rojo → ámbar → verde. `off`
 *  es un tono oscuro (por debajo del umbral de encendido) para que la lámpara se
 *  vea apagada tanto en la previsualización como en el panel. */
const SEMAPHORE_LAMPS: Array<{ key: 'red' | 'yellow' | 'green'; off: string }> = [
  { key: 'red', off: '#2A0505' },
  { key: 'yellow', off: '#2A1A05' },
  { key: 'green', off: '#052A14' },
];

/** Flecha horizontal (módulo 6). `s` = medio tamaño. */
function drawSemaphoreArrow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  dir: 'left' | 'right',
  color: string
): void {
  const sign = dir === 'left' ? -1 : 1;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx + sign * s, cy);
  ctx.lineTo(cx + sign * s * 0.1, cy - s * 0.72);
  ctx.lineTo(cx + sign * s * 0.1, cy - s * 0.3);
  ctx.lineTo(cx - sign * s, cy - s * 0.3);
  ctx.lineTo(cx - sign * s, cy + s * 0.3);
  ctx.lineTo(cx + sign * s * 0.1, cy + s * 0.3);
  ctx.lineTo(cx + sign * s * 0.1, cy + s * 0.72);
  ctx.closePath();
  ctx.fill();
}

/** Flecha vertical (módulo 6). `s` = medio tamaño. */
function drawSemaphoreArrowV(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  dir: 'up' | 'down',
  color: string
): void {
  const sign = dir === 'up' ? -1 : 1;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy + sign * s);
  ctx.lineTo(cx - s * 0.72, cy + sign * s * 0.1);
  ctx.lineTo(cx - s * 0.3, cy + sign * s * 0.1);
  ctx.lineTo(cx - s * 0.3, cy - sign * s);
  ctx.lineTo(cx + s * 0.3, cy - sign * s);
  ctx.lineTo(cx + s * 0.3, cy + sign * s * 0.1);
  ctx.lineTo(cx + s * 0.72, cy + sign * s * 0.1);
  ctx.closePath();
  ctx.fill();
}

/** Flecha de giro (sube y dobla a un lado). `s` = medio tamaño. */
function drawSemaphoreTurn(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  dir: 'left' | 'right',
  color: string
): void {
  const sign = dir === 'right' ? 1 : -1;
  const x0 = cx - sign * s * 0.55;
  const yTop = cy - s * 0.1;
  const yBot = cy + s * 0.95;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, s * 0.34);
  ctx.beginPath();
  ctx.moveTo(x0, yBot);
  ctx.lineTo(x0, yTop);
  ctx.lineTo(cx + sign * s * 0.4, yTop);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + sign * s * 0.85, yTop);
  ctx.lineTo(cx + sign * s * 0.2, yTop - s * 0.42);
  ctx.lineTo(cx + sign * s * 0.2, yTop + s * 0.42);
  ctx.closePath();
  ctx.fill();
}

/** Aspa (X) de "prohibido el paso" (módulo 6). */
function drawSemaphoreCross(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  color: string
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, s * 0.34);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.55, cy - s * 0.55);
  ctx.lineTo(cx + s * 0.55, cy + s * 0.55);
  ctx.moveTo(cx + s * 0.55, cy - s * 0.55);
  ctx.lineTo(cx - s * 0.55, cy + s * 0.55);
  ctx.stroke();
}

/** Señal de "pare": octágono con borde y barra blanca (módulo 6, rojo). */
function drawSemaphoreStop(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string
): void {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.14);
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(cx - r * 0.52, cy - r * 0.16, r * 1.04, r * 0.32);
}

/** Silueta de peatón: caminando (verde) o parado (rojo). Con cabeza, torso,
 *  brazos y piernas articuladas para que se lea bien a poco tamaño. */
function drawPedestrian(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  walking: boolean,
  color: string
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const H = s * 2.3;
  const top = cy - H / 2;
  const headR = s * 0.3;
  const headCY = top + headR;
  const neckY = headCY + headR * 0.95;
  const hipY = top + H * 0.6;
  const footY = top + H;
  const lw = Math.max(1.5, s * 0.26);

  // Torso (ligeramente más ancho en los hombros).
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.22, neckY);
  ctx.lineTo(cx + s * 0.22, neckY);
  ctx.lineTo(cx + s * 0.17, hipY);
  ctx.lineTo(cx - s * 0.17, hipY);
  ctx.closePath();
  ctx.fill();

  // Cabeza.
  ctx.beginPath();
  ctx.arc(cx, headCY, headR, 0, Math.PI * 2);
  ctx.fill();

  // Brazos.
  ctx.lineWidth = lw;
  ctx.beginPath();
  if (walking) {
    ctx.moveTo(cx - s * 0.16, neckY + s * 0.1);
    ctx.lineTo(cx - s * 0.5, neckY + s * 0.55);
    ctx.moveTo(cx + s * 0.16, neckY + s * 0.1);
    ctx.lineTo(cx + s * 0.48, neckY - s * 0.02);
  } else {
    ctx.moveTo(cx - s * 0.18, neckY + s * 0.12);
    ctx.lineTo(cx - s * 0.34, hipY - s * 0.05);
    ctx.moveTo(cx + s * 0.18, neckY + s * 0.12);
    ctx.lineTo(cx + s * 0.34, hipY - s * 0.05);
  }
  ctx.stroke();

  // Piernas (con rodilla y pie).
  ctx.beginPath();
  if (walking) {
    ctx.moveTo(cx - s * 0.1, hipY);
    ctx.lineTo(cx - s * 0.45, hipY + s * 0.42);
    ctx.lineTo(cx - s * 0.45, footY);
    ctx.moveTo(cx + s * 0.1, hipY);
    ctx.lineTo(cx + s * 0.4, hipY + s * 0.22);
    ctx.lineTo(cx + s * 0.55, footY);
  } else {
    ctx.moveTo(cx - s * 0.1, hipY);
    ctx.lineTo(cx - s * 0.22, footY);
    ctx.moveTo(cx + s * 0.1, hipY);
    ctx.lineTo(cx + s * 0.22, footY);
  }
  ctx.stroke();

  ctx.restore();
}

/** Dibuja la figura del módulo 6 según su tipo, en el color de la fase activa. */
function drawSemaphoreFigure(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  kind: SemaphoreSignal,
  color: string
): void {
  switch (kind) {
    case 'none':
      break;
    case 'stop':
      drawSemaphoreStop(ctx, cx, cy, size * 0.46, color);
      break;
    case 'cross':
      drawSemaphoreCross(ctx, cx, cy, size * 0.5, color);
      break;
    case 'warning':
      drawSemaphoreWarning(ctx, cx, cy, size * 0.4, color);
      break;
    case 'arrow_left':
      drawSemaphoreArrow(ctx, cx, cy, size * 0.4, 'left', color);
      break;
    case 'arrow_right':
      drawSemaphoreArrow(ctx, cx, cy, size * 0.4, 'right', color);
      break;
    case 'arrow_up':
      drawSemaphoreArrowV(ctx, cx, cy, size * 0.4, 'up', color);
      break;
    case 'arrow_down':
      drawSemaphoreArrowV(ctx, cx, cy, size * 0.4, 'down', color);
      break;
    case 'turn_left':
      drawSemaphoreTurn(ctx, cx, cy, size * 0.44, 'left', color);
      break;
    case 'turn_right':
      drawSemaphoreTurn(ctx, cx, cy, size * 0.44, 'right', color);
      break;
    case 'ped_walk':
      drawPedestrian(ctx, cx, cy, size * 0.4, true, color);
      break;
    case 'ped_stop':
      drawPedestrian(ctx, cx, cy, size * 0.4, false, color);
      break;
  }
}

/** Figura por defecto de cada fase. */
export const SEMAPHORE_SIGNAL_DEFAULT: Record<'red' | 'yellow' | 'green', SemaphoreSignal> = {
  red: 'stop',
  yellow: 'warning',
  green: 'arrow_right',
};

/** Señal de aviso: triángulo con "!" (módulo 6, fase ámbar). */
function drawSemaphoreWarning(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  color: string
): void {
  const h = s * 1.15;
  ctx.beginPath();
  ctx.moveTo(cx, cy - h * 0.9);
  ctx.lineTo(cx + s, cy + h * 0.65);
  ctx.lineTo(cx - s, cy + h * 0.65);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = '#000000';
  ctx.fillRect(cx - s * 0.14, cy - h * 0.34, s * 0.28, h * 0.62);
  ctx.fillRect(cx - s * 0.14, cy + h * 0.4, s * 0.28, s * 0.28);
}

/** Segmentos encendidos ('a'..'g') de cada carácter en un display de 7
 *  segmentos. Los no listados (p. ej. ':') se dibujan como separador. */
const SEVEN_SEGMENTS: Record<string, string[]> = {
  '0': ['a', 'b', 'c', 'd', 'e', 'f'],
  '1': ['b', 'c'],
  '2': ['a', 'b', 'g', 'e', 'd'],
  '3': ['a', 'b', 'g', 'c', 'd'],
  '4': ['f', 'g', 'b', 'c'],
  '5': ['a', 'f', 'g', 'c', 'd'],
  '6': ['a', 'f', 'g', 'e', 'c', 'd'],
  '7': ['a', 'b', 'c'],
  '8': ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
  '9': ['a', 'b', 'c', 'd', 'f', 'g'],
};

/** Segmentos encendidos ('a'..'g') de un carácter (vacío si no es un dígito). */
export function sevenSegmentSegments(ch: string): string[] {
  return SEVEN_SEGMENTS[ch] ?? [];
}

/** Dibuja un dígito en estilo 7 segmentos dentro de la caja (x, y, w, h).
 *  `tFactor` controla el grosor del trazo (0.11 fino · 0.16 normal · 0.22 grueso). */
function drawSevenSegmentDigit(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ch: string,
  color: string,
  tFactor: number
): void {
  const on = SEVEN_SEGMENTS[ch];
  if (!on) return;
  const t = Math.max(1, Math.round(Math.min(w, h) * tFactor));
  const half = h / 2;
  const vTopY = y + t;
  const vH = Math.max(1, half - 1.5 * t);
  const vBotY = y + half + 0.5 * t;
  const rects: Record<string, [number, number, number, number]> = {
    a: [x + t, y, w - 2 * t, t],
    g: [x + t, y + half - t / 2, w - 2 * t, t],
    d: [x + t, y + h - t, w - 2 * t, t],
    f: [x, vTopY, t, vH],
    b: [x + w - t, vTopY, t, vH],
    e: [x, vBotY, t, vH],
    c: [x + w - t, vBotY, t, vH],
  };
  // El '1' solo usa las barras verticales derechas (b, c); se centran para que
  // no se vea descompensado y más pequeño que el resto de dígitos.
  if (ch === '1') {
    const cx1 = x + w / 2 - t / 2;
    rects.b = [cx1, vTopY, t, vH];
    rects.c = [cx1, vBotY, t, vH];
  }
  ctx.fillStyle = color;
  for (const seg of on) {
    const r = rects[seg];
    if (r) ctx.fillRect(r[0], r[1], r[2], r[3]);
  }
}

/** Factor de grosor del trazo del display de 7 segmentos. */
const SEVEN_THICKNESS: Record<'thin' | 'normal' | 'thick', number> = {
  thin: 0.11,
  normal: 0.16,
  thick: 0.22,
};

/** Dibuja un número en estilo 7 segmentos centrado en (cx, cy), con una altura
 *  objetivo `heightPx` reducida si es necesario para caber en `maxWidth`. */
function drawSevenSegmentNumber(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  heightPx: number,
  text: string,
  color: string,
  maxWidth: number,
  thickness: 'thin' | 'normal' | 'thick'
): void {
  const chars = text.split('');
  if (chars.length === 0) return;
  const tFactor = SEVEN_THICKNESS[thickness];
  const aspect = 0.58;
  const gapRatio = 0.18;
  const colonRatio = 0.5;
  const unit = chars.reduce(
    (acc, ch) => acc + aspect * (ch === ':' ? colonRatio : 1) + aspect * gapRatio,
    0
  ) - aspect * gapRatio;
  const h = Math.max(6, Math.min(heightPx, unit > 0 ? maxWidth / unit : heightPx));
  const dW = h * aspect;
  const gap = dW * gapRatio;
  let x = cx - (unit * h) / 2;
  const y = cy - h / 2;
  for (const ch of chars) {
    if (ch === ':') {
      const dot = Math.max(1, Math.round(h * 0.1));
      ctx.fillStyle = color;
      ctx.fillRect(x + (dW * colonRatio) / 2 - dot / 2, y + h * 0.32, dot, dot);
      ctx.fillRect(x + (dW * colonRatio) / 2 - dot / 2, y + h * 0.62, dot, dot);
      x += dW * colonRatio + gap;
    } else {
      drawSevenSegmentDigit(ctx, x, y, dW, h, ch, color, tFactor);
      x += dW + gap;
    }
  }
}

/**
 * Dibuja el semáforo sobre un contexto 2D a resolución de matriz. El ancho de la
 * zona se divide en 6 módulos de 32×32: módulos 1-3 = lámparas (solo la fase
 * activa encendida), módulos 4-5 = contador de la fase, módulo 6 = figura según
 * la fase. Compartido por el render real (HD2020) y la vista previa en vivo.
 */
export function drawSemaphoreZone(ctx: CanvasRenderingContext2D, zone: SemaphoreZoneConfig, elapsedSec: number): void {
  const { phase, remaining } = semaphoreState(zone, elapsedSec);
  const cellW = zone.width / 6;
  const size = Math.min(cellW, zone.height);
  const cy = zone.y + zone.height / 2;

  // Módulos 1-3: las tres lámparas, solo la fase activa encendida.
  for (let i = 0; i < SEMAPHORE_LAMPS.length; i++) {
    const lamp = SEMAPHORE_LAMPS[i];
    const cx = zone.x + cellW * (i + 0.5);
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(1.5, size * 0.42), 0, Math.PI * 2);
    ctx.fillStyle = lamp.key === phase ? semaphoreLampColor(zone, lamp.key) : lamp.off;
    ctx.fill();
  }

  // Módulos 4-5: contador de la fase actual, en el color de la fase activa
  // (rojo/ámbar/verde) y en estilo display de 7 segmentos, como un semáforo real.
  if (zone.showCountdown) {
    const fmt = zone.countdownFormat ?? 'seconds';
    // En segundos se rellena a 2 dígitos (ej. 05); en mm:ss el formato ya lleva 2.
    const text =
      fmt === 'mm:ss'
        ? formatDuration(Math.ceil(remaining), 'mm:ss')
        : formatDuration(Math.ceil(remaining), 'seconds').padStart(2, '0');
    const areaX = zone.x + cellW * 3;
    const areaW = cellW * 2;
    const color = semaphoreLampColor(zone, phase);
    const maxH = zone.countdownSize ?? zone.height;
    if ((zone.countdownStyle ?? 'seven') === 'solid') {
      // Tamaño que hace que los dígitos llenen la altura del panel; si el texto
      // es muy ancho (p. ej. mm:ss) se reduce para caber a lo ancho.
      const byHeight = maxH / 0.72;
      ctx.font = `bold ${byHeight}px "JetBrains Mono", monospace`;
      const measured = ctx.measureText(text).width;
      const maxW = areaW * 0.96;
      const pxSize = Math.max(8, measured > maxW ? byHeight * (maxW / measured) : byHeight);
      ctx.font = `bold ${pxSize}px "JetBrains Mono", monospace`;
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, areaX + areaW / 2, cy);
    } else {
      drawSevenSegmentNumber(
        ctx,
        areaX + areaW / 2,
        cy,
        maxH,
        text,
        color,
        areaW * 0.92,
        zone.countdownThickness ?? 'normal'
      );
    }
  }

  // Módulo 6: figura según la fase activa y su color.
  const figX = zone.x + cellW * 5.5;
  const signal =
    phase === 'green'
      ? zone.signalGreen ?? SEMAPHORE_SIGNAL_DEFAULT.green
      : phase === 'red'
        ? zone.signalRed ?? SEMAPHORE_SIGNAL_DEFAULT.red
        : zone.signalYellow ?? SEMAPHORE_SIGNAL_DEFAULT.yellow;
  drawSemaphoreFigure(ctx, figX, cy, size, signal, semaphoreLampColor(zone, phase));
}

function drawZone(ctx: CanvasRenderingContext2D, zone: MatrixZone, nowMs: number, sessionStartMs: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(zone.x, zone.y, zone.width, zone.height);
  ctx.clip();

  const elapsedSec = Math.max(0, (nowMs - sessionStartMs) / 1000);
  const fontSize = 'fontSize' in zone ? zone.fontSize : 16;

  if (zone.type === 'pixel') {
    for (let i = 0; i < zone.pixels.length; i++) {
      const px = i % zone.width;
      const py = Math.floor(i / zone.width);
      const color = zone.pixels[i];
      if (!color || color === '#000000' || color === 'transparent') continue;
      ctx.fillStyle = color;
      ctx.fillRect(zone.x + px, zone.y + py, 1, 1);
    }
  } else if (zone.type === 'semaphore') {
    drawSemaphoreZone(ctx, zone, elapsedSec);
  } else {
    let text: string;
    if (zone.type === 'clock') text = formatClock(zone.format, nowMs);
    else if (zone.type === 'counter') text = formatDuration(zone.startSeconds + elapsedSec, zone.format);
    else if (zone.type === 'countdown') text = formatDuration(zone.durationSeconds - elapsedSec, zone.format);
    else text = zone.text;
    const bold = zone.type === 'text' ? zone.bold : false;
    const pxSize = Math.max(7, Math.min(zone.height, fontSize));
    ctx.font = `${bold ? 'bold ' : ''}${pxSize}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = zone.color || '#FFFFFF';
    ctx.textBaseline = 'middle';

    const textW = ctx.measureText(text).width;
    let drawX = zone.x;
    if (zone.type === 'text') {
      if (zone.align === 'center') drawX = zone.x + (zone.width - textW) / 2;
      else if (zone.align === 'right') drawX = zone.x + zone.width - textW;
    } else {
      drawX = zone.x + (zone.width - textW) / 2;
    }
    const drawY = zone.y + zone.height / 2;
    ctx.fillText(text, drawX, drawY);
  }

  ctx.restore();
}

/**
 * Renderiza el programa a una imagen RGBA (width*height*4, fila mayor) a la
 * resolución exacta de la matriz. Requiere entorno de navegador (canvas).
 * `nowMs`/`sessionStartMs` alimentan el reloj, el contador y el semáforo.
 */
export function renderProgramToImage(
  program: MatrixProgram,
  width: number,
  height: number,
  nowMs: number = Date.now(),
  sessionStartMs: number = nowMs
): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No se pudo crear el contexto 2D para renderizar el programa.');

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  if (program.borderEnabled) {
    ctx.strokeStyle = program.borderColor || '#FFFFFF';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1);
  }

  for (const zone of program.zones) {
    drawZone(ctx, zone, nowMs, sessionStartMs);
  }

  return ctx.getImageData(0, 0, width, height).data;
}

export interface HD2020ProgramBuild extends HD2020ProgramFile {
  /** Primera página / frame actual: imagen RGBA (width*height*4). */
  image: Uint8ClampedArray;
  /** Todas las páginas cuando `animate` generó un programa multi-página. */
  images?: Uint8ClampedArray[];
}

export interface HD2020ProgramBuildOptions {
  /** 0 monocromo · 1 dual (rojo+verde) · 2 RGB (tres planos R,G,B). */
  colorMode?: number;
  /** Código de efecto (§7.7). Si se omite, se toma de `program.effect`. */
  effect?: number;
  speed?: number;
  holdSec?: number;
  /** Instante de render (ms epoch) para reloj/contador. */
  nowMs?: number;
  /** Inicio de sesión (ms epoch) para el contador/cuenta regresiva. */
  sessionStartMs?: number;
  /** Si es true y el programa contiene un semáforo, genera una página por
   *  segundo de su ciclo (ítem multi-página §7.5) para que la tarjeta lo anime
   *  sola, sin transmisión en vivo. */
  animate?: boolean;
}

/** Segundos del ciclo del semáforo del programa (0 si no hay semáforo). */
function semaphoreCycleSeconds(program: MatrixProgram): number {
  const zone = program.zones.find((z): z is SemaphoreZoneConfig => z.type === 'semaphore');
  if (!zone) return 0;
  return Math.max(1, zone.redSeconds) + Math.max(1, zone.greenSeconds) + Math.max(1, zone.yellowSeconds);
}

/** Renderiza el programa y construye el archivo de programa HC/HP/HA. */
export function buildHD2020ProgramForProgram(
  program: MatrixProgram,
  width: number,
  height: number,
  opts: HD2020ProgramBuildOptions = {}
): HD2020ProgramBuild {
  const nowMs = opts.nowMs ?? Date.now();
  const sessionStartMs = opts.sessionStartMs ?? nowMs;

  // Programa multi-página: una página por segundo del ciclo del semáforo. La
  // tarjeta muestra las páginas en orden a 1 s cada una (hold = 1) y el propio
  // panel anima el contador; no hace falta tráfico continuo ni reescribir flash.
  const cycleSec = opts.animate ? semaphoreCycleSeconds(program) : 0;
  if (cycleSec > 0) {
    const images: Uint8ClampedArray[] = [];
    for (let i = 0; i < cycleSec; i++) {
      images.push(renderProgramToImage(program, width, height, sessionStartMs + i * 1000, sessionStartMs));
    }
    const built = buildHD2020ProgramFilePages(images, width, height, {
      colorMode: opts.colorMode ?? 0,
      effect: opts.effect ?? 0, // páginas estáticas: la animación es el cambio de página
      speed: opts.speed ?? 10,
      holdSec: opts.holdSec ?? 1,
    });
    return { ...built, image: images[0], images };
  }

  const image = renderProgramToImage(program, width, height, nowMs, sessionStartMs);
  const built = buildHD2020ProgramFilePages([image], width, height, {
    colorMode: opts.colorMode ?? 0,
    effect: opts.effect ?? effectCodeFor(program.effect),
    speed: opts.speed ?? 10,
    holdSec: opts.holdSec ?? 3,
  });
  return { ...built, image };
}

/** Convierte bytes a cadena hexadecimal (minúsculas) para el transporte HTTP. */
export function bytesToHexString(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}
