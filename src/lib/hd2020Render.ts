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
  SemaphoreCountdownStyle,
  SemaphoreSignal,
  SemaphoreZoneConfig,
  TextEffectType,
} from '../types/huidu';
import {
  buildHD2020ProgramFilePages,
  buildHD2020ProgramFilePrograms,
  type HD2020ProgramFile,
  type HD2020ProgramSpec,
} from './hd2020Protocol';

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
  scroll_down: 4,
  open_middle: 17, // fan out: expandir desde el punto central hacia afuera (§7.7)
  close_middle: 18, // fan merge: cerrar hacia el centro (§7.7)
  open_vertical: 9,
  bounce_top: 4, // en hardware usa move down rápido (29 fall-down es lento y retrasa la fase)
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
  yellow: '#FFA000', // ámbar/naranja (sin azul, 1-bpp R+G puro)
  green: '#00C800', // verde puro sin azul (evita que en 1-bpp se vea celeste)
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

/** Flecha horizontal (módulo 6) aprovechando al máximo el bloque 32×32. */
function drawSemaphoreArrow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  dir: 'left' | 'right',
  color: string
): void {
  const sign = dir === 'left' ? -1 : 1;
  const s = Math.max(4, Math.floor(size * 0.48));
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const headBase = Math.round(s * 0.04);
  const headHalf = Math.round(s * 0.88);
  const shaftHalf = Math.max(2, Math.round(s * 0.35));
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(icx + sign * s, icy);
  ctx.lineTo(icx + sign * headBase, icy - headHalf);
  ctx.lineTo(icx + sign * headBase, icy - shaftHalf);
  ctx.lineTo(icx - sign * s, icy - shaftHalf);
  ctx.lineTo(icx - sign * s, icy + shaftHalf);
  ctx.lineTo(icx + sign * headBase, icy + shaftHalf);
  ctx.lineTo(icx + sign * headBase, icy + headHalf);
  ctx.closePath();
  ctx.fill();
}

/** Flecha vertical (módulo 6) aprovechando al máximo el bloque 32×32. */
function drawSemaphoreArrowV(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  dir: 'up' | 'down',
  color: string
): void {
  const sign = dir === 'up' ? -1 : 1;
  const s = Math.max(4, Math.floor(size * 0.48));
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const headBase = Math.round(s * 0.04);
  const headHalf = Math.round(s * 0.88);
  const shaftHalf = Math.max(2, Math.round(s * 0.35));
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(icx, icy + sign * s);
  ctx.lineTo(icx - headHalf, icy + sign * headBase);
  ctx.lineTo(icx - shaftHalf, icy + sign * headBase);
  ctx.lineTo(icx - shaftHalf, icy - sign * s);
  ctx.lineTo(icx + shaftHalf, icy - sign * s);
  ctx.lineTo(icx + shaftHalf, icy + sign * headBase);
  ctx.lineTo(icx + headHalf, icy + sign * headBase);
  ctx.closePath();
  ctx.fill();
}

/** Flecha de giro centrada aprovechando el módulo 32×32. */
function drawSemaphoreTurn(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  dir: 'left' | 'right',
  color: string
): void {
  const sign = dir === 'right' ? 1 : -1;
  const s = Math.max(4, Math.floor(size * 0.48));
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const lw = Math.max(2, Math.round(s * 0.36));
  const xStem = icx - sign * Math.round(s * 0.48);
  const yTurn = icy - Math.round(s * 0.34);
  const yBot = icy + s;
  const headBase = icx + sign * Math.round(s * 0.12);
  const headWing = Math.round(s * 0.58);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(xStem, yBot);
  ctx.lineTo(xStem, yTurn);
  ctx.lineTo(headBase + sign * 1, yTurn);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(icx + sign * s, yTurn);
  ctx.lineTo(headBase, yTurn - headWing);
  ctx.lineTo(headBase, yTurn + headWing);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Aspa (X) de "prohibido el paso" aprovechando el módulo 32×32. */
function drawSemaphoreCross(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  const lw = Math.max(2, Math.round(size * 0.15));
  const d = Math.max(3, Math.floor(size * 0.38));
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(Math.round(cx - d), Math.round(cy - d));
  ctx.lineTo(Math.round(cx + d), Math.round(cy + d));
  ctx.moveTo(Math.round(cx + d), Math.round(cy - d));
  ctx.lineTo(Math.round(cx - d), Math.round(cy + d));
  ctx.stroke();
  ctx.restore();
}

/** Señal de "pare": octágono con borde y barra blanca aprovechando el 32×32. */
function drawSemaphoreStop(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  const r = Math.max(4, Math.floor(size * 0.47));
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
  ctx.lineWidth = Math.max(1, Math.round(r * 0.14));
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(Math.round(cx - r * 0.54), Math.round(cy - r * 0.16), Math.round(r * 1.08), Math.max(2, Math.round(r * 0.32)));
}

/** Silueta de peatón aprovechando el módulo 32×32: parado, caminando o corriendo.
 *  Usa `Math.cos(elapsedSec * π * k)` (con `k` impar) para alternar zancada
 *  tanto en animación continua como en 1 fps (`Enviar al Panel`). */
function drawPedestrian(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  motion: 'stop' | 'walk' | 'run',
  color: string,
  elapsedSec = 0
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const s = size * 0.4;
  const H = s * 2.25;
  const stride =
    motion === 'run'
      ? Math.cos(elapsedSec * Math.PI * 3)
      : motion === 'walk'
        ? Math.cos(elapsedSec * Math.PI)
        : 0;
  const bob =
    motion === 'run'
      ? -Math.abs(stride) * s * 0.14
      : motion === 'walk'
        ? -Math.abs(stride) * s * 0.08
        : 0;
  const shiftX = motion === 'run' ? s * 0.08 : 0;
  const px = cx + shiftX;
  const top = cy - H / 2 + bob;
  const headR = s * (motion === 'run' ? 0.28 : 0.3);
  const headCY = top + headR;
  const neckY = headCY + headR * 0.95;
  const hipY = top + H * 0.58;
  const footY = top + H;
  const lw = Math.max(1.5, s * 0.24);

  // Torso (inclinación ligera al caminar, inclinación marcada al correr).
  const lean = motion === 'run' ? s * 0.26 : motion === 'walk' ? s * 0.08 : 0;
  ctx.beginPath();
  ctx.moveTo(px - s * 0.18 + lean, neckY);
  ctx.lineTo(px + s * 0.2 + lean, neckY);
  ctx.lineTo(px + s * 0.15, hipY);
  ctx.lineTo(px - s * 0.16, hipY);
  ctx.closePath();
  ctx.fill();

  // Cabeza.
  ctx.beginPath();
  ctx.arc(px + lean * 1.15, headCY, headR, 0, Math.PI * 2);
  ctx.fill();

  // Líneas de velocidad detrás del corredor.
  if (motion === 'run' && size >= 18) {
    const dashW = Math.max(2, s * 0.32);
    const dashH = Math.max(1, Math.round(s * 0.13));
    ctx.fillRect(Math.round(px - s * 0.85), Math.round(neckY + s * 0.05), Math.round(dashW), dashH);
    ctx.fillRect(Math.round(px - s * 0.95), Math.round(neckY + s * 0.36), Math.round(dashW * 1.1), dashH);
  }

  // Brazos.
  ctx.lineWidth = lw;
  ctx.beginPath();
  if (motion === 'run') {
    // Brazos doblados bombeando con energía.
    const armPhase = stride;
    const frontShoulderX = px + lean + s * 0.12;
    const backShoulderX = px + lean - s * 0.12;
    const shY = neckY + s * 0.1;
    // Brazo A
    const elbowAx = frontShoulderX + armPhase * s * 0.28;
    const elbowAy = shY + s * 0.28;
    ctx.moveTo(frontShoulderX, shY);
    ctx.lineTo(elbowAx, elbowAy);
    ctx.lineTo(elbowAx + s * 0.22, elbowAy - (armPhase >= 0 ? s * 0.24 : -s * 0.12));
    // Brazo B
    const elbowBx = backShoulderX - armPhase * s * 0.3;
    const elbowBy = shY + s * 0.26;
    ctx.moveTo(backShoulderX, shY);
    ctx.lineTo(elbowBx, elbowBy);
    ctx.lineTo(elbowBx + s * 0.2, elbowBy - (armPhase < 0 ? s * 0.24 : -s * 0.12));
  } else if (motion === 'walk') {
    const armSwing = stride * s * 0.44;
    ctx.moveTo(px - s * 0.14 + lean, neckY + s * 0.1);
    ctx.lineTo(px - armSwing - s * 0.08, neckY + s * 0.48);
    ctx.moveTo(px + s * 0.14 + lean, neckY + s * 0.1);
    ctx.lineTo(px + armSwing + s * 0.08, neckY + s * 0.38);
  } else {
    ctx.moveTo(px - s * 0.18, neckY + s * 0.12);
    ctx.lineTo(px - s * 0.34, hipY - s * 0.05);
    ctx.moveTo(px + s * 0.18, neckY + s * 0.12);
    ctx.lineTo(px + s * 0.34, hipY - s * 0.05);
  }
  ctx.stroke();

  // Piernas.
  ctx.beginPath();
  if (motion === 'run') {
    // Zancada de carrera: rodilla delantera alta y talón trasero levantado.
    const legAForward = stride >= 0;
    const fwdSign = legAForward ? 1 : -1;
    const kneeFx = px + s * 0.36;
    const kneeFy = hipY + s * 0.32;
    ctx.moveTo(px + fwdSign * s * 0.05, hipY);
    ctx.lineTo(kneeFx, kneeFy);
    ctx.lineTo(kneeFx - s * 0.08, footY - s * 0.1);

    const kneeBx = px - s * 0.32;
    const kneeBy = hipY + s * 0.38;
    ctx.moveTo(px - fwdSign * s * 0.05, hipY);
    ctx.lineTo(kneeBx, kneeBy);
    ctx.lineTo(kneeBx - s * 0.22, kneeBy - s * 0.12);
  } else if (motion === 'walk') {
    const legSwing = stride * s * 0.48;
    const leftLift = Math.max(0, -stride) * s * 0.18;
    const rightLift = Math.max(0, stride) * s * 0.18;
    ctx.moveTo(px - s * 0.08, hipY);
    ctx.lineTo(px - legSwing * 0.55 - s * 0.08, hipY + s * 0.42);
    ctx.lineTo(px - legSwing - s * 0.12, footY - leftLift);
    ctx.moveTo(px + s * 0.08, hipY);
    ctx.lineTo(px + legSwing * 0.55 + s * 0.08, hipY + s * 0.35);
    ctx.lineTo(px + legSwing + s * 0.14, footY - rightLift);
  } else {
    ctx.moveTo(px - s * 0.1, hipY);
    ctx.lineTo(px - s * 0.22, footY);
    ctx.moveTo(px + s * 0.1, hipY);
    ctx.lineTo(px + s * 0.22, footY);
  }
  ctx.stroke();

  ctx.restore();
}

/** Carita lineal dentro de 32×32: enojada (roja) o feliz (verde) con trazos finos y bien separados. */
function drawSemaphoreFace(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  angry: boolean,
  color: string
): void {
  const r = Math.max(5, Math.floor(size * 0.45));
  const lw = Math.max(1.2, size * 0.048);
  const icx = Math.round(cx);
  const icy = Math.round(cy);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';

  // Contorno de la cara
  ctx.beginPath();
  ctx.arc(icx, icy, r, 0, Math.PI * 2);
  ctx.stroke();

  const eyeDX = Math.round(r * 0.36);
  const eyeSize = Math.max(1.5, Math.round(r * 0.14));

  if (angry) {
    // Cejas finas inclinadas hacia el centro (\ /) bien separadas de ojos y borde
    ctx.beginPath();
    ctx.moveTo(icx - Math.round(r * 0.52), icy - Math.round(r * 0.42));
    ctx.lineTo(icx - Math.round(r * 0.15), icy - Math.round(r * 0.22));
    ctx.moveTo(icx + Math.round(r * 0.52), icy - Math.round(r * 0.42));
    ctx.lineTo(icx + Math.round(r * 0.15), icy - Math.round(r * 0.22));
    ctx.stroke();
  }

  // Ojos simples bien definidos
  const eyeY = angry ? icy - Math.round(r * 0.05) : icy - Math.round(r * 0.16);
  ctx.fillRect(Math.round(icx - eyeDX - eyeSize / 2), Math.round(eyeY - eyeSize / 2), eyeSize, eyeSize);
  ctx.fillRect(Math.round(icx + eyeDX - eyeSize / 2), Math.round(eyeY - eyeSize / 2), eyeSize, eyeSize);

  // Boca fina: arco hacia abajo (enojado) o sonrisa (feliz)
  ctx.beginPath();
  if (angry) {
    ctx.moveTo(icx - Math.round(r * 0.38), icy + Math.round(r * 0.5));
    ctx.quadraticCurveTo(icx, icy + Math.round(r * 0.18), icx + Math.round(r * 0.38), icy + Math.round(r * 0.5));
  } else {
    ctx.moveTo(icx - Math.round(r * 0.44), icy + Math.round(r * 0.22));
    ctx.quadraticCurveTo(icx, icy + Math.round(r * 0.62), icx + Math.round(r * 0.44), icy + Math.round(r * 0.22));
  }
  ctx.stroke();

  ctx.restore();
}

/** Dibuja la figura del módulo 6 según su tipo, contenida dentro del bloque (p. ej. 32×32). */
function drawSemaphoreFigure(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  kind: SemaphoreSignal,
  color: string,
  elapsedSec = 0
): void {
  switch (kind) {
    case 'none':
      break;
    case 'stop':
      drawSemaphoreStop(ctx, cx, cy, size, color);
      break;
    case 'cross':
      drawSemaphoreCross(ctx, cx, cy, size, color);
      break;
    case 'warning':
      drawSemaphoreWarning(ctx, cx, cy, size, color);
      break;
    case 'arrow_left':
      drawSemaphoreArrow(ctx, cx, cy, size, 'left', color);
      break;
    case 'arrow_right':
      drawSemaphoreArrow(ctx, cx, cy, size, 'right', color);
      break;
    case 'arrow_up':
      drawSemaphoreArrowV(ctx, cx, cy, size, 'up', color);
      break;
    case 'arrow_down':
      drawSemaphoreArrowV(ctx, cx, cy, size, 'down', color);
      break;
    case 'turn_left':
      drawSemaphoreTurn(ctx, cx, cy, size, 'left', color);
      break;
    case 'turn_right':
      drawSemaphoreTurn(ctx, cx, cy, size, 'right', color);
      break;
    case 'ped_walk':
      drawPedestrian(ctx, cx, cy, size, 'walk', color, elapsedSec);
      break;
    case 'ped_run':
      drawPedestrian(ctx, cx, cy, size, 'run', color, elapsedSec);
      break;
    case 'ped_stop':
      drawPedestrian(ctx, cx, cy, size, 'stop', color, elapsedSec);
      break;
    case 'face_angry':
      drawSemaphoreFace(ctx, cx, cy, size, true, color);
      break;
    case 'face_happy':
      drawSemaphoreFace(ctx, cx, cy, size, false, color);
      break;
  }
}

/** Resuelve la figura efectiva de la fase actual: si `pedRunLastSeconds > 0`
 *  y falta poco para cambiar desde verde, cambia `ped_walk` → `ped_run`. */
export function resolveSemaphoreSignal(
  zone: Pick<
    SemaphoreZoneConfig,
    'signalRed' | 'signalYellow' | 'signalGreen' | 'greenSeconds' | 'pedRunLastSeconds'
  >,
  phase: 'red' | 'green' | 'yellow',
  remaining: number
): SemaphoreSignal {
  if (phase === 'red') return zone.signalRed ?? SEMAPHORE_SIGNAL_DEFAULT.red;
  if (phase === 'yellow') return zone.signalYellow ?? SEMAPHORE_SIGNAL_DEFAULT.yellow;
  const base = zone.signalGreen ?? SEMAPHORE_SIGNAL_DEFAULT.green;
  const runLast = Math.max(0, Math.round(zone.pedRunLastSeconds ?? 0));
  if (runLast > 0 && (base === 'ped_walk' || base === 'ped_stop')) {
    const greenDur = Math.max(1, zone.greenSeconds);
    const hurryWindow = greenDur > 1 ? Math.min(runLast, greenDur - 1) : 0;
    if (hurryWindow > 0 && remaining <= hurryWindow + 0.001) {
      return 'ped_run';
    }
  }
  return base;
}
/** Figura por defecto de cada fase. */
export const SEMAPHORE_SIGNAL_DEFAULT: Record<'red' | 'yellow' | 'green', SemaphoreSignal> = {
  red: 'stop',
  yellow: 'warning',
  green: 'arrow_right',
};

/** Señal de aviso: triángulo con "!" centrado aprovechando el módulo 32×32. */
function drawSemaphoreWarning(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  const s = Math.max(4, Math.floor(size * 0.47));
  const icx = Math.round(cx);
  const topY = Math.round(cy - s * 0.94);
  const botY = Math.round(cy + s * 0.88);
  ctx.beginPath();
  ctx.moveTo(icx, topY);
  ctx.lineTo(icx + s, botY);
  ctx.lineTo(icx - s, botY);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = '#000000';
  const barW = Math.max(2, Math.round(s * 0.24));
  ctx.fillRect(Math.round(icx - barW / 2), Math.round(cy - s * 0.28), barW, Math.max(2, Math.round(s * 0.62)));
  ctx.fillRect(Math.round(icx - barW / 2), Math.round(cy + s * 0.48), barW, barW);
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

/** Dibuja un dígito en estilo 7 segmentos dentro de la caja (x, y, w, h)
 *  conectando completamente las esquinas para eliminar huecos en la matriz LED. */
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
  const ix = Math.round(x);
  const iy = Math.round(y);
  const iw = Math.max(4, Math.round(w));
  const ih = Math.max(6, Math.round(h));
  const t = Math.max(1, Math.round(Math.min(iw, ih) * tFactor));
  const midY = iy + Math.floor((ih - t) / 2);
  const topSpanH = midY + t - iy;
  const botSpanH = iy + ih - midY;
  const rects: Record<string, [number, number, number, number]> = {
    a: [ix, iy, iw, t],
    g: [ix, midY, iw, t],
    d: [ix, iy + ih - t, iw, t],
    f: [ix, iy, t, topSpanH],
    b: [ix + iw - t, iy, t, topSpanH],
    e: [ix, midY, t, botSpanH],
    c: [ix + iw - t, midY, t, botSpanH],
  };
  // El '1' solo usa las barras verticales derechas (b, c); se centran para que
  // no se vea descompensado y más pequeño que el resto de dígitos.
  if (ch === '1') {
    const cx1 = ix + Math.round((iw - t) / 2);
    rects.b = [cx1, iy, t, topSpanH];
    rects.c = [cx1, midY, t, botSpanH];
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

/** Rasteriza un círculo simétrico píxel a píxel dentro de la caja (x0, y0, w, h)
 *  para evitar bordes borrosos o asimétricos en la matriz LED. */
function fillPixelCircle(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number,
  color: string
): void {
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const r = Math.max(1.2, Math.min(w, h) / 2 - 1.15);
  const r2 = r * r;
  ctx.fillStyle = color;
  for (let py = 0; py < h; py++) {
    const dy = py - cy;
    for (let px = 0; px < w; px++) {
      const dx = px - cx;
      if (dx * dx + dy * dy <= r2) {
        ctx.fillRect(x0 + px, y0 + py, 1, 1);
      }
    }
  }
}

/** Rasteriza un cuadrado con esquinas ligeramente redondeadas dentro de (x0, y0, w, h). */
function fillPixelRoundedRect(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number,
  radius: number,
  color: string
): void {
  const r = Math.max(1, Math.min(radius, Math.floor(Math.min(w, h) / 2) - 1));
  const r2 = r * r;
  ctx.fillStyle = color;
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      let dx = 0;
      let dy = 0;
      if (px < r && py < r) {
        dx = r - 0.5 - px;
        dy = r - 0.5 - py;
      } else if (px >= w - r && py < r) {
        dx = px - (w - r - 0.5);
        dy = r - 0.5 - py;
      } else if (px < r && py >= h - r) {
        dx = r - 0.5 - px;
        dy = py - (h - r - 0.5);
      } else if (px >= w - r && py >= h - r) {
        dx = px - (w - r - 0.5);
        dy = py - (h - r - 0.5);
      }
      if (dx * dx + dy * dy <= r2) {
        ctx.fillRect(x0 + px, y0 + py, 1, 1);
      }
    }
  }
}

/** Opciones de fuente / estilo para el contador del semáforo. */
export const COUNTDOWN_FONT_OPTIONS: Array<{ id: SemaphoreCountdownStyle; label: string }> = [
  { id: 'solid', label: 'Condensada (DIN)' },
  { id: 'matrix', label: 'Matricial LED' },
  { id: 'mono', label: 'Digital Mono' },
  { id: 'rounded', label: 'Redondeada' },
  { id: 'stencil', label: 'Gruesa Impact' },
  { id: 'seven', label: '7 segmentos' },
];

const SOLID_FONT_FAMILIES: Record<Exclude<SemaphoreCountdownStyle, 'seven' | 'matrix'>, string> = {
  solid: '"DIN Condensed", "Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif',
  mono: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
  rounded: '"Arial Rounded MT Bold", "SF Pro Rounded", "Trebuchet MS", ui-rounded, sans-serif',
  stencil: 'Impact, "Arial Black", "Haettenschweiler", sans-serif',
};

export function countdownFontCss(style: SemaphoreCountdownStyle | undefined): string {
  if (!style || style === 'seven' || style === 'matrix') {
    return SOLID_FONT_FAMILIES.solid;
  }
  return SOLID_FONT_FAMILIES[style];
}

const MATRIX_DIGIT_5X7: Record<string, readonly number[]> = {
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  ':': [0x00, 0x06, 0x06, 0x00, 0x06, 0x06, 0x00],
};

/** Dibuja dígitos matriciales 5×7 nítidos píxel a píxel centrados en (cx, cy). */
function drawMatrixCountdownNumber(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  maxW: number,
  maxH: number,
  text: string,
  color: string
): void {
  const chars = text.split('');
  if (chars.length === 0) return;
  const baseCols = chars.reduce((acc, ch) => acc + (ch === ':' ? 3 : 5) + 1, -1);
  const scale = Math.max(1, Math.min(Math.floor(maxW / Math.max(1, baseCols)), Math.floor(maxH / 7)));
  const totalW = baseCols * scale;
  const totalH = 7 * scale;
  let x = Math.round(cx - totalW / 2);
  const y0 = Math.round(cy - totalH / 2);
  ctx.fillStyle = color;

  for (const ch of chars) {
    const glyph = MATRIX_DIGIT_5X7[ch] ?? MATRIX_DIGIT_5X7['0'];
    const chW = ch === ':' ? 3 : 5;
    const xShift = ch === ':' ? -1 : 0;
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if ((bits & (1 << (4 - col))) === 0) continue;
        const drawCol = col + xShift;
        if (drawCol < 0 || drawCol >= chW) continue;
        ctx.fillRect(x + drawCol * scale, y0 + row * scale, scale, scale);
      }
    }
    x += (chW + 1) * scale;
  }
}

/** Dibuja el número sólido con la fuente elegida ajustada estrictamente dentro
 *  de (maxW × maxH) usando sus métricas reales de caja. */
function drawSolidNumber(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  maxW: number,
  maxH: number,
  text: string,
  color: string,
  style: Exclude<SemaphoreCountdownStyle, 'seven' | 'matrix'> = 'solid'
): void {
  const fontFamily = SOLID_FONT_FAMILIES[style];
  let pxSize = Math.max(8, Math.round(maxH * 1.15));
  let metrics: TextMetrics | null = null;
  for (let i = 0; i < 24 && pxSize >= 8; i++) {
    ctx.font = `bold ${pxSize}px ${fontFamily}`;
    const m = ctx.measureText(text);
    const glyphW = Math.max(m.width, (m.actualBoundingBoxLeft ?? 0) + (m.actualBoundingBoxRight ?? 0));
    const glyphH = (m.actualBoundingBoxAscent ?? pxSize * 0.72) + (m.actualBoundingBoxDescent ?? 0);
    metrics = m;
    if (glyphW <= maxW && glyphH <= maxH) break;
    pxSize -= 1;
  }
  const ascent = metrics?.actualBoundingBoxAscent ?? pxSize * 0.72;
  const descent = metrics?.actualBoundingBoxDescent ?? 0;
  const drawY = Math.round(cy + (ascent - descent) / 2);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, Math.round(cx), drawY);
}

/** Traza un segmento fino píxel a píxel (Bresenham) con grosor exacto de 1 px (o `thick` px). */
function drawCrispLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  thick = 1
): void {
  let ix1 = Math.round(x1);
  let iy1 = Math.round(y1);
  const ix2 = Math.round(x2);
  const iy2 = Math.round(y2);
  const dx = Math.abs(ix2 - ix1);
  const dy = Math.abs(iy2 - iy1);
  const sx = ix1 < ix2 ? 1 : -1;
  const sy = iy1 < iy2 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    ctx.fillRect(ix1, iy1, thick, thick);
    if (ix1 === ix2 && iy1 === iy2) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      ix1 += sx;
    }
    if (e2 < dx) {
      err += dx;
      iy1 += sy;
    }
  }
}

/** Dibuja líneas simples y finas (1–2 px) de ojos y boca en negro dentro del foco encendido. */
function drawLampInnerFace(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number,
  phase: 'red' | 'green' | 'yellow'
): void {
  const s = Math.min(w, h);
  const thick = s >= 48 ? 2 : 1;
  const sx = (u: number) => Math.round(x0 + (u / 32) * w);
  const sy = (v: number) => Math.round(y0 + (v / 32) * h);

  ctx.save();
  ctx.fillStyle = '#000000';

  if (phase === 'red') {
    // Cejas finas inclinadas (\ /) sin tocar los ojos
    drawCrispLine(ctx, sx(8), sy(9), sx(13), sy(12), thick);
    drawCrispLine(ctx, sx(23), sy(9), sx(18), sy(12), thick);
    // Ojos pequeños separados debajo de cada ceja
    const eyeW = Math.max(1, Math.round((2 / 32) * w));
    const eyeH = Math.max(1, Math.round((2 / 32) * h));
    ctx.fillRect(sx(10), sy(13), eyeW, eyeH);
    ctx.fillRect(sx(20), sy(13), eyeW, eyeH);
    // Boca enojada fina (arco invertido limpio)
    drawCrispLine(ctx, sx(10), sy(23), sx(13), sy(20), thick);
    drawCrispLine(ctx, sx(13), sy(20), sx(18), sy(20), thick);
    drawCrispLine(ctx, sx(18), sy(20), sx(21), sy(23), thick);
  } else if (phase === 'green') {
    // Ojos verticales simples
    const eyeW = Math.max(1, Math.round((2 / 32) * w));
    const eyeH = Math.max(2, Math.round((4 / 32) * h));
    ctx.fillRect(sx(10), sy(9), eyeW, eyeH);
    ctx.fillRect(sx(20), sy(9), eyeW, eyeH);
    // Sonrisa fina
    drawCrispLine(ctx, sx(9), sy(19), sx(12), sy(22), thick);
    drawCrispLine(ctx, sx(12), sy(22), sx(19), sy(22), thick);
    drawCrispLine(ctx, sx(19), sy(22), sx(22), sy(19), thick);
  } else {
    // Ámbar: ojos simples + línea recta fina
    const eyeW = Math.max(1, Math.round((2 / 32) * w));
    const eyeH = Math.max(2, Math.round((4 / 32) * h));
    ctx.fillRect(sx(10), sy(10), eyeW, eyeH);
    ctx.fillRect(sx(20), sy(10), eyeW, eyeH);
    drawCrispLine(ctx, sx(10), sy(21), sx(21), sy(21), thick);
  }

  ctx.restore();
}

export function isSemaphoreVertical(zone: Pick<SemaphoreZoneConfig, 'width' | 'height' | 'orientation'>): boolean {
  if (zone.orientation === 'vertical') return true;
  if (zone.orientation === 'horizontal') return false;
  return zone.height > zone.width;
}

interface LampBox {
  x0: number;
  y0: number;
  w: number;
  h: number;
}

/** Calcula las cajas de las 3 lámparas, el área de contador y la caja de figura
 *  tanto en disposición horizontal como vertical. */
function computeSemaphoreLayout(zone: SemaphoreZoneConfig): {
  vertical: boolean;
  lamps: [LampBox, LampBox, LampBox];
  lampsBounds: LampBox;
  counterBox: LampBox;
  figureBox: LampBox;
} {
  const vertical = isSemaphoreVertical(zone);
  const zx = Math.round(zone.x);
  const zy = Math.round(zone.y);
  const zw = Math.max(6, Math.round(zone.width));
  const zh = Math.max(6, Math.round(zone.height));

  if (!vertical) {
    const cellW = zw / 6;
    const lamps: [LampBox, LampBox, LampBox] = [0, 1, 2].map((i) => {
      const x0 = zx + Math.round(cellW * i);
      const x1 = zx + Math.round(cellW * (i + 1));
      return { x0, y0: zy, w: Math.max(1, x1 - x0), h: zh };
    }) as [LampBox, LampBox, LampBox];
    const lampsW = Math.round(cellW * 3);
    const cntX0 = zx + lampsW;
    const cntW = Math.round(cellW * 2);
    const figX0 = cntX0 + cntW;
    return {
      vertical: false,
      lamps,
      lampsBounds: { x0: zx, y0: zy, w: lampsW, h: zh },
      counterBox: { x0: cntX0, y0: zy, w: Math.max(1, cntW), h: zh },
      figureBox: { x0: figX0, y0: zy, w: Math.max(1, zx + zw - figX0), h: zh },
    };
  }

  // Disposición vertical: 3 lámparas apiladas arriba, contador en el medio y figura (peatón) abajo.
  const hasCounter = zone.showCountdown;
  let lampsTotalH: number;
  let counterH: number;
  if (zh >= zw * 4.5) {
    // 5-6 módulos de altura (p. ej. 32×192): 3 focos cuadrados + contador + figura grande abajo
    const unit = Math.floor(zh / 6);
    lampsTotalH = unit * 3;
    counterH = hasCounter ? Math.max(unit, Math.round((zh - lampsTotalH) * 0.4)) : 0;
  } else if (hasCounter) {
    lampsTotalH = Math.round(zh * 0.48);
    counterH = Math.round(zh * 0.22);
  } else {
    lampsTotalH = Math.round(zh * 0.62);
    counterH = 0;
  }

  const lamps: [LampBox, LampBox, LampBox] = [0, 1, 2].map((i) => {
    const y0 = zy + Math.round((lampsTotalH * i) / 3);
    const y1 = zy + Math.round((lampsTotalH * (i + 1)) / 3);
    return { x0: zx, y0, w: zw, h: Math.max(1, y1 - y0) };
  }) as [LampBox, LampBox, LampBox];

  const cntY0 = zy + lampsTotalH;
  const figY0 = cntY0 + counterH;
  return {
    vertical: true,
    lamps,
    lampsBounds: { x0: zx, y0: zy, w: zw, h: Math.max(1, lampsTotalH) },
    counterBox: { x0: zx, y0: cntY0, w: zw, h: Math.max(1, counterH) },
    figureBox: { x0: zx, y0: figY0, w: zw, h: Math.max(1, zy + zh - figY0) },
  };
}

/** Dibuja una sola lámpara en `rect` con el color/expresión de `colorKey` (o apagada). */
function drawSingleSemaphoreLamp(
  ctx: CanvasRenderingContext2D,
  zone: SemaphoreZoneConfig,
  lampIdx: number,
  isOn: boolean,
  box?: LampBox,
  colorKeyOverride?: 'red' | 'green' | 'yellow'
): void {
  const lamp = SEMAPHORE_LAMPS[lampIdx];
  const colorKey = colorKeyOverride ?? lamp.key;
  const rect = box ?? computeSemaphoreLayout(zone).lamps[lampIdx];
  const size = Math.min(rect.w, rect.h);
  const lampShape = zone.lampShape ?? 'circle';
  const offCenterDot = zone.offCenterDot ?? false;
  const lampFaces = zone.lampFaces ?? false;

  const activeColor = semaphoreLampColor(zone, colorKey);
  const offColor = SEMAPHORE_LAMPS.find((l) => l.key === colorKey)?.off ?? lamp.off;
  const fill = isOn ? activeColor : offColor;

  if (lampShape === 'square') {
    ctx.fillStyle = fill;
    ctx.fillRect(rect.x0, rect.y0, rect.w, rect.h);
  } else if (lampShape === 'rounded') {
    const cornerR = Math.max(2, Math.round(size * 0.18));
    fillPixelRoundedRect(ctx, rect.x0, rect.y0, rect.w, rect.h, cornerR, fill);
  } else {
    fillPixelCircle(ctx, rect.x0, rect.y0, rect.w, rect.h, fill);
  }

  if (isOn && lampFaces) {
    drawLampInnerFace(ctx, rect.x0, rect.y0, rect.w, rect.h, colorKey);
  }

  if (!isOn && offCenterDot) {
    const dot = size >= 48 ? 2 : 1;
    const dotX = Math.floor(rect.x0 + (rect.w - dot) / 2);
    const dotY = Math.floor(rect.y0 + (rect.h - dot) / 2);
    ctx.fillStyle = activeColor;
    ctx.fillRect(dotX, dotY, dot, dot);
  }
}

/** Dibuja los 3 módulos de foco unificados en un solo bloque del color activo con esquinas curvas. */
function drawUnifiedRoundedLamp(
  ctx: CanvasRenderingContext2D,
  zone: SemaphoreZoneConfig,
  phase: 'red' | 'green' | 'yellow',
  layout: ReturnType<typeof computeSemaphoreLayout>
): void {
  const b = layout.lampsBounds;
  const color = semaphoreLampColor(zone, phase);
  const cornerR = Math.max(4, Math.round(Math.min(b.w, b.h) * 0.34));
  fillPixelRoundedRect(ctx, b.x0, b.y0, b.w, b.h, cornerR, color);
  if (zone.lampFaces) {
    drawLampInnerFace(ctx, layout.lamps[1].x0, layout.lamps[1].y0, layout.lamps[1].w, layout.lamps[1].h, phase);
  }
}

/** Dibuja los focos según `lampLayout`: 3 separados, bloque único curvo, o solo centro. */
function drawSemaphoreLampsOnly(
  ctx: CanvasRenderingContext2D,
  zone: SemaphoreZoneConfig,
  phase: 'red' | 'green' | 'yellow'
): void {
  const layout = computeSemaphoreLayout(zone);
  const lampLayout = zone.lampLayout ?? 'three';
  if (lampLayout === 'center_only') {
    drawSingleSemaphoreLamp(ctx, zone, 1, true, layout.lamps[1], phase);
    return;
  }
  if (lampLayout === 'unified_rounded') {
    drawUnifiedRoundedLamp(ctx, zone, phase, layout);
    return;
  }
  for (let i = 0; i < SEMAPHORE_LAMPS.length; i++) {
    drawSingleSemaphoreLamp(ctx, zone, i, SEMAPHORE_LAMPS[i].key === phase, layout.lamps[i]);
  }
}

/** Dibuja exclusivamente el contador y la figura. */
function drawSemaphoreCounterAndFigure(
  ctx: CanvasRenderingContext2D,
  zone: SemaphoreZoneConfig,
  phase: 'red' | 'green' | 'yellow',
  remaining: number,
  elapsedSec = 0
): void {
  const layout = computeSemaphoreLayout(zone);
  const { counterBox, figureBox } = layout;

  if (zone.showCountdown && counterBox.h >= 6) {
    const fmt = zone.countdownFormat ?? 'seconds';
    const text =
      fmt === 'mm:ss'
        ? formatDuration(Math.ceil(remaining), 'mm:ss')
        : formatDuration(Math.ceil(remaining), 'seconds').padStart(2, '0');
    const color = semaphoreLampColor(zone, phase);
    const maxH = Math.min(counterBox.h, zone.countdownSize ?? counterBox.h);
    const cy = counterBox.y0 + counterBox.h / 2;
    const cx = counterBox.x0 + counterBox.w / 2;
    const cdStyle = zone.countdownStyle ?? 'seven';
    if (cdStyle === 'seven') {
      drawSevenSegmentNumber(
        ctx,
        cx,
        cy,
        maxH,
        text,
        color,
        counterBox.w * 0.92,
        zone.countdownThickness ?? 'normal'
      );
    } else if (cdStyle === 'matrix') {
      drawMatrixCountdownNumber(ctx, cx, cy, counterBox.w * 0.94, Math.max(7, maxH * 0.94), text, color);
    } else {
      drawSolidNumber(ctx, cx, cy, counterBox.w * 0.94, Math.max(6, maxH * 0.92), text, color, cdStyle);
    }
  }

  const figSize = Math.min(figureBox.w, figureBox.h);
  const figX = figureBox.x0 + figureBox.w / 2;
  const figY = figureBox.y0 + figureBox.h / 2;
  const signal = resolveSemaphoreSignal(zone, phase, remaining);
  drawSemaphoreFigure(ctx, figX, figY, figSize, signal, semaphoreLampColor(zone, phase), elapsedSec);
}

/**
 * Dibuja el semáforo sobre un contexto 2D a resolución de matriz (horizontal o vertical).
 */
export function drawSemaphoreZone(ctx: CanvasRenderingContext2D, zone: SemaphoreZoneConfig, elapsedSec: number): void {
  const { phase, remaining } = semaphoreState(zone, elapsedSec);
  drawSemaphoreLampsOnly(ctx, zone, phase);
  drawSemaphoreCounterAndFigure(ctx, zone, phase, remaining, elapsedSec);
}

/** Duración efectiva (s) del efecto de entrada/salida en el semáforo.
 *  Para `bounce_top` asegura ≥ 0.9 s para que sobre Wi-Fi en vivo se completen
 *  caída + rebote + asentamiento sin quedar truncado en el primer bote. */
export function semaphoreTransitionSec(
  zone: Pick<SemaphoreZoneConfig, 'effectDurationMs'>,
  phaseDur: number,
  effect: TextEffectType = 'immediate'
): number {
  const baseSec = (zone.effectDurationMs ?? 500) / 1000;
  const minSec = effect === 'bounce_top' ? 0.9 : 0.15;
  const durationSec = Math.min(1.2, Math.max(minSec, baseSec));
  return Math.min(Math.max(1, phaseDur) * 0.45, durationSec);
}

/** Curva de rebote con bote amplio y visible para `bounce_top` incluso a ~6–8 fps. */
export function easeOutBounce(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  if (t < 0.34) {
    const p = t / 0.34;
    return p * p;
  }
  if (t < 0.68) {
    const p = (t - 0.51) / 0.17;
    return 1 - 0.52 * (1 - p * p);
  }
  if (t < 0.9) {
    const p = (t - 0.79) / 0.11;
    return 1 - 0.22 * (1 - p * p);
  }
  const p = (t - 0.95) / 0.05;
  return 1 - 0.06 * (1 - p * p);
}

/**
 * Variante animada para la vista previa en vivo y Tiempo Real:
 * - Durante el efecto de entrada (< 1 s) el contador queda paralizado en el máximo.
 * - Durante el efecto de salida (< 1 s) el contador queda paralizado en "01".
 * - Solo el foco activo recibe la animación dentro de su celda.
 */
export function drawSemaphoreZoneAnimated(
  ctx: CanvasRenderingContext2D,
  zone: SemaphoreZoneConfig,
  elapsedSec: number
): void {
  const { phase, remaining } = semaphoreState(zone, elapsedSec);
  const entry = zone.entryEffect ?? 'immediate';
  const exit = zone.exitEffect ?? 'immediate';

  const phaseDur = Math.max(
    1,
    phase === 'red' ? zone.redSeconds : phase === 'green' ? zone.greenSeconds : zone.yellowSeconds
  );
  const phaseElapsed = Math.max(0, phaseDur - remaining);
  const transIn = semaphoreTransitionSec(zone, phaseDur, entry);
  const transOut = semaphoreTransitionSec(zone, phaseDur, exit);

  const inEntry = entry !== 'immediate' && phaseElapsed < transIn;
  const inExit = !inEntry && exit !== 'immediate' && remaining < transOut;

  // Paraliza el contador en el máximo al entrar y en "01" al salir.
  const displayRemaining = inEntry ? phaseDur : inExit ? 1 : remaining;
  drawSemaphoreCounterAndFigure(ctx, zone, phase, displayRemaining, elapsedSec);

  if (!inEntry && !inExit) {
    drawSemaphoreLampsOnly(ctx, zone, phase);
    return;
  }

  const activeEffect = inEntry ? entry : exit;
  const activeTransSec = inEntry ? transIn : transOut;
  const direction: 'in' | 'out' = inEntry ? 'in' : 'out';
  const progress = inEntry
    ? Math.max(0, Math.min(1, phaseElapsed / activeTransSec))
    : Math.max(0, Math.min(1, (activeTransSec - remaining) / activeTransSec));

  const layout = computeSemaphoreLayout(zone);
  const lampLayout = zone.lampLayout ?? 'three';
  const activeIdx = SEMAPHORE_LAMPS.findIndex((l) => l.key === phase);
  if (lampLayout === 'three') {
    for (let i = 0; i < SEMAPHORE_LAMPS.length; i++) {
      if (i !== activeIdx) drawSingleSemaphoreLamp(ctx, zone, i, false, layout.lamps[i]);
    }
    if (activeIdx < 0) return;
  }

  const box =
    lampLayout === 'unified_rounded'
      ? layout.lampsBounds
      : lampLayout === 'center_only'
        ? layout.lamps[1]
        : layout.lamps[activeIdx];
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x0, box.y0, box.w, box.h);
  ctx.clip();

  if (activeEffect === 'blink') {
    const t = direction === 'in' ? phaseElapsed : remaining;
    if (Math.floor(t * 14) % 2 === 1) {
      ctx.restore();
      return;
    }
  } else if (activeEffect === 'laser') {
    const clipW = direction === 'in' ? box.w * progress : box.w * (1 - progress);
    const clipX = direction === 'in' ? box.x0 : box.x0 + box.w * progress;
    ctx.beginPath();
    ctx.rect(clipX, box.y0, Math.max(0, clipW), box.h);
    ctx.clip();
  } else if (activeEffect === 'open_middle' || activeEffect === 'close_middle') {
    const openFrac = direction === 'in' ? progress : 1 - progress;
    const cx = box.x0 + box.w / 2;
    const cy = box.y0 + box.h / 2;
    const maxR = Math.hypot(box.w / 2, box.h / 2);
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(0.5, maxR * openFrac), 0, Math.PI * 2);
    ctx.clip();
  } else if (activeEffect === 'open_vertical') {
    const openFrac = direction === 'in' ? progress : 1 - progress;
    const visH = Math.max(0, box.h * openFrac);
    const clipY = box.y0 + (box.h - visH) / 2;
    ctx.beginPath();
    ctx.rect(box.x0, clipY, box.w, visH);
    ctx.clip();
  } else if (activeEffect === 'bounce_top') {
    const dy =
      direction === 'in'
        ? -(1 - easeOutBounce(progress)) * box.h
        : -easeOutBounce(progress) * box.h;
    ctx.translate(0, dy);
  } else {
    let dx = 0;
    let dy = 0;
    const factor = direction === 'in' ? 1 - progress : -progress;
    if (activeEffect === 'scroll_left') dx = factor * box.w;
    else if (activeEffect === 'scroll_right') dx = -factor * box.w;
    else if (activeEffect === 'scroll_up') dy = factor * box.h;
    else if (activeEffect === 'scroll_down') dy = -factor * box.h;
    ctx.translate(dx, dy);
  }
  if (lampLayout === 'unified_rounded') {
    drawUnifiedRoundedLamp(ctx, zone, phase, layout);
  } else if (lampLayout === 'center_only') {
    drawSingleSemaphoreLamp(ctx, zone, 1, true, layout.lamps[1], phase);
  } else {
    drawSingleSemaphoreLamp(ctx, zone, activeIdx, true, box);
  }
  ctx.restore();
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
  /** Código de efecto de entrada (§7.7). Si se omite, se toma de `program.effect`. */
  effect?: number;
  /** Código de efecto de salida (§7.5 byte 23). 201 = limpiar inmediatamente. */
  clearEffect?: number;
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
  const semZone = program.zones.find((z): z is SemaphoreZoneConfig => z.type === 'semaphore');
  const defaultClear =
    program.exitEffect && program.exitEffect !== 'immediate' ? effectCodeFor(program.exitEffect) : 201;

  // Programa multi-página para semáforo:
  // - Sin efecto de entrada: 1 única área con 1 página por segundo (hold = 1).
  // - Con efecto de entrada en los focos: por cada fase (Rojo, Verde, Ámbar) se
  //   genera primero un programa HP de 1 s ("Entrada") donde solo el foco activo
  //   ejecuta su efecto de entrada (< 1 s, speed = 1) mientras el contador queda
  //   paralizado en el valor inicial (ej. 25), seguido de un segundo programa HP
  //   en 1 única área con el conteo restante (ej. 24..01) totalmente sincronizado.
  const cycleSec = opts.animate ? semaphoreCycleSeconds(program) : 0;
  if (cycleSec > 0 && semZone) {
    const images: Uint8ClampedArray[] = [];
    for (let i = 0; i < cycleSec; i++) {
      images.push(renderProgramToImage(program, width, height, sessionStartMs + i * 1000, sessionStartMs));
    }

    const semEntry =
      semZone.entryEffect && semZone.entryEffect !== 'immediate' ? effectCodeFor(semZone.entryEffect) : 0;
    const semExit =
      semZone.exitEffect && semZone.exitEffect !== 'immediate' ? effectCodeFor(semZone.exitEffect) : 0;
    const layout = computeSemaphoreLayout(semZone);
    const canSplitFx =
      (semEntry !== 0 || semExit !== 0) &&
      semZone.x >= 0 &&
      semZone.y >= 0 &&
      semZone.x + semZone.width <= width &&
      semZone.y + semZone.height <= height;

    if (canSplitFx) {
      const redDur = Math.max(1, Math.round(semZone.redSeconds));
      const greenDur = Math.max(1, Math.round(semZone.greenSeconds));
      const yellowDur = Math.max(1, Math.round(semZone.yellowSeconds));

      const phases: Array<{ offsetSec: number; dur: number; activeLampIdx: number }> = [
        { offsetSec: 0, dur: redDur, activeLampIdx: 0 },
        { offsetSec: redDur, dur: greenDur, activeLampIdx: 2 },
        { offsetSec: redDur + greenDur, dur: yellowDur, activeLampIdx: 1 },
      ];

      const lampLayout = semZone.lampLayout ?? 'three';
      const buildLampAreas = (pageImg: Uint8ClampedArray, activeLampIdx: number, inFx: number, outFx: number) => {
        if (lampLayout === 'unified_rounded') {
          return [
            {
              x: layout.lampsBounds.x0,
              y: layout.lampsBounds.y0,
              width: layout.lampsBounds.w,
              height: layout.lampsBounds.h,
              items: [{ pages: [pageImg], effect: inFx, clearEffect: outFx, speed: 1, holdSec: 1 }],
            },
          ];
        }
        if (lampLayout === 'center_only') {
          const c = layout.lamps[1];
          return [
            {
              x: c.x0,
              y: c.y0,
              width: c.w,
              height: c.h,
              items: [{ pages: [pageImg], effect: inFx, clearEffect: outFx, speed: 1, holdSec: 1 }],
            },
          ];
        }
        return [0, 1, 2].map((lampIdx) => {
          const box = layout.lamps[lampIdx];
          const isActive = lampIdx === activeLampIdx;
          return {
            x: box.x0,
            y: box.y0,
            width: box.w,
            height: box.h,
            items: [
              {
                pages: [pageImg],
                effect: isActive ? inFx : 0,
                clearEffect: isActive ? outFx : 201,
                speed: 1,
                holdSec: 1,
              },
            ],
          };
        });
      };

      const hpSpecs: HD2020ProgramSpec[] = [];
      for (const ph of phases) {
        const hasEntry = semEntry !== 0;
        const hasExit = semExit !== 0 && (hasEntry ? ph.dur >= 2 : ph.dur >= 1);

        // Paso A (Entrada): el foco activo completa su efecto (playByDuration=0, speed=1)
        // mientras contador + figura quedan paralizados en el valor inicial.
        if (hasEntry) {
          const lampAreas = buildLampAreas(images[ph.offsetSec], ph.activeLampIdx, semEntry, 201);
          hpSpecs.push({
            durationSec: 0,
            areas: [
              ...lampAreas,
              {
                x: layout.counterBox.x0,
                y: Math.min(layout.counterBox.y0, layout.figureBox.y0),
                width: layout.vertical ? layout.counterBox.w : layout.counterBox.w + layout.figureBox.w,
                height: layout.vertical ? layout.counterBox.h + layout.figureBox.h : layout.counterBox.h,
                items: [
                  {
                    pages: [images[ph.offsetSec]],
                    effect: 0,
                    clearEffect: 201,
                    speed: 1,
                    holdSec: 1,
                  },
                ],
              },
            ],
          });
        }

        // Paso B: conteo sincronizado en 1 única área (sin efecto, cero desfase).
        const startIdx = hasEntry ? 1 : 0;
        const endIdx = hasExit ? ph.dur - 1 : ph.dur;
        if (endIdx > startIdx) {
          const countPages = images.slice(ph.offsetSec + startIdx, ph.offsetSec + endIdx);
          hpSpecs.push({
            durationSec: 0,
            areas: [
              {
                x: 0,
                y: 0,
                width,
                height,
                items: [
                  {
                    pages: countPages,
                    effect: 0,
                    clearEffect: 201,
                    speed: 1,
                    holdSec: 1,
                  },
                ],
              },
            ],
          });
        }

        // Paso C (Salida en "01"): efecto de salida con el contador paralizado en 01.
        if (hasExit) {
          const lastIdx = ph.offsetSec + ph.dur - 1;
          const lampAreas = buildLampAreas(images[lastIdx], ph.activeLampIdx, 0, semExit);
          hpSpecs.push({
            durationSec: 0,
            areas: [
              ...lampAreas,
              {
                x: layout.counterBox.x0,
                y: Math.min(layout.counterBox.y0, layout.figureBox.y0),
                width: layout.vertical ? layout.counterBox.w : layout.counterBox.w + layout.figureBox.w,
                height: layout.vertical ? layout.counterBox.h + layout.figureBox.h : layout.counterBox.h,
                items: [
                  {
                    pages: [images[lastIdx]],
                    effect: 0,
                    clearEffect: 201,
                    speed: 1,
                    holdSec: 1,
                  },
                ],
              },
            ],
          });
        }
      }

      const built = buildHD2020ProgramFilePrograms(hpSpecs, width, height, {
        colorMode: opts.colorMode ?? 0,
      });
      return { ...built, image: images[0], images };
    }

    const built = buildHD2020ProgramFilePages(images, width, height, {
      colorMode: opts.colorMode ?? 0,
      effect: 0,
      clearEffect: 201,
      speed: 1,
      holdSec: 1,
    });
    return { ...built, image: images[0], images };
  }

  const image = renderProgramToImage(program, width, height, nowMs, sessionStartMs);
  const built = buildHD2020ProgramFilePages([image], width, height, {
    colorMode: opts.colorMode ?? 0,
    effect: opts.effect ?? effectCodeFor(program.effect),
    clearEffect: opts.clearEffect ?? defaultClear,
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
