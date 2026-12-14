/**
 * Renderizador 100 % puro en TypeScript (sin DOM ni <canvas>) de listas de
 * texto a un búfer RGBA (width * height * 4) para envío directo por la API REST
 * en tiempo real hacia controladoras Huidu single-colour (HD-W2 / HD-WF).
 */

export type TextListLayout = 'stack' | 'carousel' | 'ticker' | 'single';
export type TextListAlign = 'left' | 'center' | 'right';
export type TextListFont = 'classic' | 'bold' | 'compact' | 'tall';

export const TEXT_LIST_FONT_OPTIONS: Array<{ id: TextListFont; label: string }> = [
  { id: 'classic', label: 'Clásica LED (5×7)' },
  { id: 'bold', label: 'Gruesa Bold (6×7)' },
  { id: 'compact', label: 'Compacta (más texto)' },
  { id: 'tall', label: 'Alta Estilizada (5×10)' },
];

export interface TextListItem {
  text: string;
  color?: string;
}

export interface TextListRenderOptions {
  layout?: TextListLayout;
  font?: TextListFont;
  color?: string;
  align?: TextListAlign;
  /** Escala de fuente entera ('auto' o 1..4; base = 5×7 px). */
  scale?: 'auto' | number;
  /** Añade numeración ("1. ", "2. ") delante de cada ítem. */
  numbered?: boolean;
  /** Índice activo en modo 'carousel' o 'single'. */
  activeIndex?: number;
  /** Desplazamiento horizontal (px) para modo 'ticker'. */
  tickerOffsetPx?: number;
}

const CHAR_W = 5;
const CHAR_H = 7;

interface FontMetricsSpec {
  charW: number;
  charH: number;
  gap: number;
  bold: boolean;
  rowMap: readonly number[];
}

const FONT_SPECS: Record<TextListFont, FontMetricsSpec> = {
  classic: { charW: 5, charH: 7, gap: 1, bold: false, rowMap: [0, 1, 2, 3, 4, 5, 6] },
  bold: { charW: 6, charH: 7, gap: 1, bold: true, rowMap: [0, 1, 2, 3, 4, 5, 6] },
  compact: { charW: 4, charH: 7, gap: 1, bold: false, rowMap: [0, 1, 2, 3, 4, 5, 6] },
  tall: { charW: 5, charH: 10, gap: 1, bold: false, rowMap: [0, 1, 1, 2, 3, 4, 4, 5, 6, 6] },
};

function fontSpec(font: TextListFont | undefined): FontMetricsSpec {
  return font && FONT_SPECS[font] ? FONT_SPECS[font] : FONT_SPECS.classic;
}

/** Mapa de glifos 5×7 (7 filas, 5 bits por fila MSB→LSB). */
const FONT_5X7: Record<string, readonly number[]> = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '!': [0x04, 0x04, 0x04, 0x04, 0x00, 0x00, 0x04],
  '"': [0x0a, 0x0a, 0x0a, 0x00, 0x00, 0x00, 0x00],
  '#': [0x0a, 0x0a, 0x1f, 0x0a, 0x1f, 0x0a, 0x0a],
  '$': [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
  '%': [0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03],
  '&': [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
  "'": [0x04, 0x04, 0x08, 0x00, 0x00, 0x00, 0x00],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '*': [0x00, 0x04, 0x15, 0x0e, 0x15, 0x04, 0x00],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  ',': [0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x08],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x06, 0x06],
  '/': [0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10],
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
  ';': [0x00, 0x06, 0x06, 0x00, 0x06, 0x04, 0x08],
  '<': [0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02],
  '=': [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  '>': [0x08, 0x04, 0x02, 0x01, 0x02, 0x04, 0x08],
  '?': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x00, 0x04],
  '@': [0x0e, 0x11, 0x17, 0x15, 0x17, 0x10, 0x0e],
  'A': [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  'B': [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  'C': [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  'D': [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  'E': [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  'F': [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  'G': [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  'H': [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  'I': [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  'J': [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  'K': [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  'L': [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  'M': [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  'N': [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11],
  'O': [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'P': [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  'Q': [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  'R': [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  'S': [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  'T': [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  'U': [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'V': [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  'W': [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  'X': [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  'Y': [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  'Z': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '[': [0x0e, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0e],
  '\\': [0x10, 0x10, 0x08, 0x04, 0x02, 0x01, 0x01],
  ']': [0x0e, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0e],
  '^': [0x04, 0x0a, 0x11, 0x00, 0x00, 0x00, 0x00],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f],
  '`': [0x08, 0x04, 0x02, 0x00, 0x00, 0x00, 0x00],
  'a': [0x00, 0x00, 0x0e, 0x01, 0x0f, 0x11, 0x0f],
  'b': [0x10, 0x10, 0x16, 0x19, 0x11, 0x11, 0x1e],
  'c': [0x00, 0x00, 0x0e, 0x10, 0x10, 0x11, 0x0e],
  'd': [0x01, 0x01, 0x0d, 0x13, 0x11, 0x11, 0x0f],
  'e': [0x00, 0x00, 0x0e, 0x11, 0x1f, 0x10, 0x0e],
  'f': [0x06, 0x09, 0x08, 0x1c, 0x08, 0x08, 0x08],
  'g': [0x00, 0x00, 0x0f, 0x11, 0x0f, 0x01, 0x0e],
  'h': [0x10, 0x10, 0x16, 0x19, 0x11, 0x11, 0x11],
  'i': [0x04, 0x00, 0x0c, 0x04, 0x04, 0x04, 0x0e],
  'j': [0x02, 0x00, 0x06, 0x02, 0x02, 0x12, 0x0c],
  'k': [0x10, 0x10, 0x12, 0x14, 0x18, 0x14, 0x12],
  'l': [0x0c, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  'm': [0x00, 0x00, 0x1a, 0x15, 0x15, 0x11, 0x11],
  'n': [0x00, 0x00, 0x16, 0x19, 0x11, 0x11, 0x11],
  'o': [0x00, 0x00, 0x0e, 0x11, 0x11, 0x11, 0x0e],
  'p': [0x00, 0x00, 0x1e, 0x11, 0x1e, 0x10, 0x10],
  'q': [0x00, 0x00, 0x0d, 0x13, 0x0f, 0x01, 0x01],
  'r': [0x00, 0x00, 0x16, 0x19, 0x10, 0x10, 0x10],
  's': [0x00, 0x00, 0x0e, 0x10, 0x0e, 0x01, 0x1e],
  't': [0x08, 0x08, 0x1c, 0x08, 0x08, 0x09, 0x06],
  'u': [0x00, 0x00, 0x11, 0x11, 0x11, 0x13, 0x0d],
  'v': [0x00, 0x00, 0x11, 0x11, 0x11, 0x0a, 0x04],
  'w': [0x00, 0x00, 0x11, 0x11, 0x15, 0x15, 0x0a],
  'x': [0x00, 0x00, 0x11, 0x0a, 0x04, 0x0a, 0x11],
  'y': [0x00, 0x00, 0x11, 0x11, 0x0f, 0x01, 0x0e],
  'z': [0x00, 0x00, 0x1f, 0x02, 0x04, 0x08, 0x1f],
  '{': [0x02, 0x04, 0x04, 0x08, 0x04, 0x04, 0x02],
  '|': [0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  '}': [0x08, 0x04, 0x04, 0x02, 0x04, 0x04, 0x08],
  '~': [0x00, 0x08, 0x15, 0x02, 0x00, 0x00, 0x00],
  // Español / símbolos comunes
  'Á': [0x02, 0x04, 0x0e, 0x11, 0x1f, 0x11, 0x11],
  'É': [0x02, 0x04, 0x1f, 0x10, 0x1e, 0x10, 0x1f],
  'Í': [0x02, 0x04, 0x0e, 0x04, 0x04, 0x04, 0x0e],
  'Ó': [0x02, 0x04, 0x0e, 0x11, 0x11, 0x11, 0x0e],
  'Ú': [0x02, 0x04, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'Ü': [0x0a, 0x00, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'Ñ': [0x0d, 0x12, 0x11, 0x19, 0x15, 0x13, 0x11],
  'á': [0x02, 0x04, 0x0e, 0x01, 0x0f, 0x11, 0x0f],
  'é': [0x02, 0x04, 0x0e, 0x11, 0x1f, 0x10, 0x0e],
  'í': [0x02, 0x04, 0x00, 0x0c, 0x04, 0x04, 0x0e],
  'ó': [0x02, 0x04, 0x0e, 0x11, 0x11, 0x11, 0x0e],
  'ú': [0x02, 0x04, 0x11, 0x11, 0x11, 0x13, 0x0d],
  'ü': [0x0a, 0x00, 0x11, 0x11, 0x11, 0x13, 0x0d],
  'ñ': [0x0d, 0x12, 0x00, 0x16, 0x19, 0x11, 0x11],
  '¡': [0x04, 0x00, 0x04, 0x04, 0x04, 0x04, 0x04],
  '¿': [0x04, 0x00, 0x04, 0x08, 0x10, 0x11, 0x0e],
  '°': [0x0c, 0x12, 0x12, 0x0c, 0x00, 0x00, 0x00],
  '·': [0x00, 0x00, 0x00, 0x06, 0x06, 0x00, 0x00],
  '→': [0x00, 0x04, 0x02, 0x1f, 0x02, 0x04, 0x00],
  '←': [0x00, 0x04, 0x08, 0x1f, 0x08, 0x04, 0x00],
};

function parseHexColor(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!hex || typeof hex !== 'string') return fallback;
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function resolveGlyph(ch: string): readonly number[] {
  if (FONT_5X7[ch]) return FONT_5X7[ch];
  const asciiFallback = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (FONT_5X7[asciiFallback]) return FONT_5X7[asciiFallback];
  return FONT_5X7['?'];
}

function measureTextWidth(text: string, scale: number, font: TextListFont = 'classic'): number {
  if (text.length === 0) return 0;
  const spec = fontSpec(font);
  const charAdvance = (spec.charW + spec.gap) * scale;
  return text.length * charAdvance - spec.gap * scale;
}

function drawTextLine(
  rgba: Uint8ClampedArray,
  bufW: number,
  bufH: number,
  text: string,
  xStart: number,
  yStart: number,
  scale: number,
  rgb: [number, number, number],
  font: TextListFont = 'classic'
): void {
  const [r, g, b] = rgb;
  const spec = fontSpec(font);
  const charAdvance = (spec.charW + spec.gap) * scale;
  let cursorX = Math.round(xStart);
  const baseY = Math.round(yStart);

  const plotDot = (px: number, py: number) => {
    if (px < 0 || px >= bufW || py < 0 || py >= bufH) return;
    const off = (py * bufW + px) * 4;
    rgba[off] = r;
    rgba[off + 1] = g;
    rgba[off + 2] = b;
    rgba[off + 3] = 255;
  };

  for (let idx = 0; idx < text.length; idx++) {
    const glyph = resolveGlyph(text[idx]);
    if (cursorX + spec.charW * scale > 0 && cursorX < bufW) {
      for (let outRow = 0; outRow < spec.rowMap.length; outRow++) {
        const srcRow = spec.rowMap[outRow];
        const bits = glyph[srcRow];
        if (!bits) continue;
        for (let col = 0; col < CHAR_W; col++) {
          if ((bits & (1 << (CHAR_W - 1 - col))) === 0) continue;
          const outCol = spec.charW === 4 ? Math.min(3, Math.floor((col * 4) / 5)) : col;
          for (let sy = 0; sy < scale; sy++) {
            const py = baseY + outRow * scale + sy;
            for (let sx = 0; sx < scale; sx++) {
              const px = cursorX + outCol * scale + sx;
              plotDot(px, py);
              if (spec.bold) {
                plotDot(px + scale, py);
              }
            }
          }
        }
      }
    }
    cursorX += charAdvance;
  }
}

/** Envuelve una línea en sublíneas si supera `maxChars` para evitar cortes en modo stack/single. */
function wrapText(text: string, maxChars: number): string[] {
  if (maxChars <= 0 || text.length <= maxChars) return [text];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!word) continue;
    if (!current) {
      if (word.length <= maxChars) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += maxChars) {
          lines.push(word.slice(i, i + maxChars));
        }
      }
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (word.length <= maxChars) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += maxChars) {
          const slice = word.slice(i, i + maxChars);
          if (i + maxChars >= word.length) current = slice;
          else lines.push(slice);
        }
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

/** Calcula el ancho total en píxeles de una lista en modo `ticker` (marquesina). */
export function measureTickerWidth(
  items: TextListItem[],
  height: number,
  options: Pick<TextListRenderOptions, 'scale' | 'numbered' | 'font'> = {}
): number {
  const font = options.font ?? 'classic';
  const scale = resolveScale(options.scale, height, 1, font);
  const separator = '   ·   ';
  const joined = items
    .map((item, idx) => (options.numbered ? `${idx + 1}. ${item.text}` : item.text))
    .filter((s) => s.length > 0)
    .join(separator);
  return measureTextWidth(joined + separator, scale, font);
}

function resolveScale(
  reqScale: TextListRenderOptions['scale'],
  height: number,
  lineCount: number,
  font: TextListFont = 'classic'
): number {
  if (typeof reqScale === 'number' && Number.isFinite(reqScale)) {
    return Math.max(1, Math.min(4, Math.round(reqScale)));
  }
  const spec = fontSpec(font);
  const perRow = Math.floor(height / Math.max(1, lineCount));
  if (perRow >= spec.charH * 3 + 3) return 3;
  if (perRow >= spec.charH * 2 + 1) return 2;
  return 1;
}

function alignedX(
  text: string,
  scale: number,
  width: number,
  align: TextListAlign,
  font: TextListFont = 'classic'
): number {
  const tw = measureTextWidth(text, scale, font);
  if (align === 'center') return Math.floor((width - tw) / 2);
  if (align === 'right') return width - tw - 1;
  return 1;
}

/**
 * Renderiza una lista de texto en un búfer RGBA (`width * height * 4`) listo para
 * codificarse con `buildHD2020RealtimeBitmap` o mostrarse en vista previa.
 */
export function renderTextListToRgba(
  rawItems: Array<string | TextListItem>,
  width: number,
  height: number,
  options: TextListRenderOptions = {}
): {
  rgba: Uint8ClampedArray;
  visibleLines: string[];
  tickerTotalWidth: number;
} {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;

  const defaultRgb = parseHexColor(options.color, [0, 230, 64]);
  const layout: TextListLayout = options.layout ?? 'stack';
  const font: TextListFont = options.font ?? 'classic';
  const spec = fontSpec(font);
  const align: TextListAlign = options.align ?? 'left';
  const numbered = Boolean(options.numbered);

  const items: TextListItem[] = rawItems
    .map((entry) =>
      typeof entry === 'string'
        ? { text: entry }
        : { text: String(entry?.text ?? ''), color: entry?.color }
    )
    .filter((it) => it.text.trim().length > 0);

  if (items.length === 0) {
    return { rgba, visibleLines: [], tickerTotalWidth: 0 };
  }

  if (layout === 'ticker') {
    const scale = resolveScale(options.scale, height, 1, font);
    const lineH = spec.charH * scale;
    const yStart = Math.max(0, Math.floor((height - lineH) / 2));
    const separator = '   ·   ';
    const segments = items.map((it, idx) => ({
      label: (numbered ? `${idx + 1}. ${it.text}` : it.text) + separator,
      rgb: parseHexColor(it.color, defaultRgb),
    }));
    const charAdvance = (spec.charW + spec.gap) * scale;
    const totalW = segments.reduce((acc, seg) => acc + seg.label.length * charAdvance, 0);
    const offset = ((Math.round(options.tickerOffsetPx ?? 0) % Math.max(1, totalW)) + totalW) % Math.max(1, totalW);

    for (const copyShift of [-offset, totalW - offset]) {
      let xCursor =
        width > totalW && offset === 0
          ? alignedX(segments[0].label.trimEnd(), scale, width, align, font)
          : copyShift;
      for (const seg of segments) {
        drawTextLine(rgba, width, height, seg.label, xCursor, yStart, scale, seg.rgb, font);
        xCursor += seg.label.length * charAdvance;
      }
    }
    return {
      rgba,
      visibleLines: items.map((it, idx) => (numbered ? `${idx + 1}. ${it.text}` : it.text)),
      tickerTotalWidth: totalW,
    };
  }

  if (layout === 'carousel' || layout === 'single') {
    const idx =
      layout === 'single'
        ? Math.min(items.length - 1, Math.max(0, options.activeIndex ?? items.length - 1))
        : ((Math.round(options.activeIndex ?? 0) % items.length) + items.length) % items.length;
    const active = items[idx];
    const label = numbered ? `${idx + 1}. ${active.text}` : active.text;
    const rgb = parseHexColor(active.color, defaultRgb);

    let scale = typeof options.scale === 'number' ? Math.max(1, Math.min(4, Math.round(options.scale))) : 2;
    if (options.scale === undefined || options.scale === 'auto') {
      scale = height >= spec.charH * 2 + 2 && measureTextWidth(label, 2, font) <= width - 2 ? 2 : 1;
      if (height >= spec.charH * 3 + 4 && measureTextWidth(label, 3, font) <= width - 2) scale = 3;
    }

    const maxChars = Math.max(1, Math.floor((width - 2 + scale) / ((spec.charW + spec.gap) * scale)));
    const wrapped = wrapText(label, maxChars);
    const maxRows = Math.max(1, Math.floor(height / (spec.charH * scale + 1)));
    const lines = wrapped.slice(0, maxRows);
    const rowStep = spec.charH * scale + (lines.length > 1 ? 2 : 0);
    const totalH = lines.length * spec.charH * scale + Math.max(0, lines.length - 1) * 2;
    let y = Math.max(0, Math.floor((height - totalH) / 2));

    for (const line of lines) {
      const x = alignedX(line, scale, width, align, font);
      drawTextLine(rgba, width, height, line, x, y, scale, rgb, font);
      y += rowStep;
    }
    return { rgba, visibleLines: lines, tickerTotalWidth: 0 };
  }

  // Modo 'stack': muestra tantas líneas como quepan verticalmente.
  const prepared = items.map((it, idx) => ({
    label: numbered ? `${idx + 1}. ${it.text}` : it.text,
    rgb: parseHexColor(it.color, defaultRgb),
  }));
  const scale = resolveScale(options.scale, height, prepared.length, font);
  const rowGap = scale >= 2 ? 2 : 1;
  const rowH = spec.charH * scale + rowGap;
  const maxRows = Math.max(1, Math.floor((height + rowGap) / rowH));
  const maxChars = Math.max(1, Math.floor((width - 2 + scale) / ((spec.charW + spec.gap) * scale)));

  const expanded: Array<{ line: string; rgb: [number, number, number] }> = [];
  for (const entry of prepared) {
    for (const line of wrapText(entry.label, maxChars)) {
      expanded.push({ line, rgb: entry.rgb });
    }
  }
  // Si hay más líneas que espacio vertical, mostramos las más recientes (cola de lista).
  const slice = expanded.length > maxRows ? expanded.slice(expanded.length - maxRows) : expanded;
  const totalH = slice.length * spec.charH * scale + Math.max(0, slice.length - 1) * rowGap;
  let y = Math.max(0, Math.floor((height - totalH) / 2));

  for (const row of slice) {
    const x = alignedX(row.line, scale, width, align, font);
    drawTextLine(rgba, width, height, row.line, x, y, scale, row.rgb, font);
    y += rowH;
  }

  return {
    rgba,
    visibleLines: slice.map((r) => r.line),
    tickerTotalWidth: 0,
  };
}
