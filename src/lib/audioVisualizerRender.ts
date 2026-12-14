/**
 * Procesador de efectos en tiempo real para las 16 bandas (`0..255`) del comando
 * nativo `0x51` (`RHYTHMIC_SPECTRUM`) + renderizado RGBA para la vista previa LED.
 */

export type NativeRhythmEffect =
  | 'spectrum'
  | 'center_mirror'
  | 'edges_mirror'
  | 'travel_wave'
  | 'double_wave'
  | 'pulse_beat'
  | 'pingpong'
  | 'dual_bounce'
  | 'waterfall'
  | 'strobe_peak'
  | 'vu_sweep';

export const NATIVE_RHYTHM_EFFECTS: Array<{ id: NativeRhythmEffect; label: string }> = [
  { id: 'spectrum', label: 'Espectro' },
  { id: 'center_mirror', label: 'Espejo centro' },
  { id: 'edges_mirror', label: 'Espejo bordes' },
  { id: 'travel_wave', label: 'Onda viajera' },
  { id: 'double_wave', label: 'Onda doble' },
  { id: 'pulse_beat', label: 'Pulso' },
  { id: 'pingpong', label: 'Barrido' },
  { id: 'dual_bounce', label: 'Dual choque' },
  { id: 'waterfall', label: 'Cascada' },
  { id: 'strobe_peak', label: 'Destello pico' },
  { id: 'vu_sweep', label: 'Vúmetro L→R' },
];

export interface NativeSpectrumInput {
  effect: NativeRhythmEffect;
  /** Nivel RMS normalizado (0..1). */
  level: number;
  /** Espectro FFT de entrada (ej. 32–48 bandas, valores 0..1). */
  spectrum: Float32Array;
  /** Fase continua en radianes para animar efectos de onda/barrido. */
  phaseRad: number;
  /** Estado persistente (16 floats 0..1) para caída suavizada e historial. */
  stateBands: Float32Array;
  /** Factor de suavizado de caída (0.15 = rápido, 0.88 = suave). */
  smoothing: number;
}

function sampleSpec(spectrum: Float32Array, normPos: number): number {
  if (!spectrum.length) return 0;
  const p = Math.max(0, Math.min(1, normPos)) * (spectrum.length - 1);
  const i0 = Math.floor(p);
  const i1 = Math.min(spectrum.length - 1, i0 + 1);
  const f = p - i0;
  return Math.max(0, Math.min(1, spectrum[i0] * (1 - f) + spectrum[i1] * f));
}

export function computeNativeRhythmBands16(input: NativeSpectrumInput): Uint8Array {
  const out = new Uint8Array(16);
  const target = new Float32Array(16);
  const level = Math.max(0, Math.min(1, input.level));
  const decay = Math.max(0.15, Math.min(0.92, input.smoothing));
  const silent = level <= 0.015;

  if (input.effect === 'waterfall') {
    // Desplaza del centro (7,8) hacia los extremos (0,15) como estela continua de voz
    for (let i = 0; i < 7; i++) {
      input.stateBands[i] = input.stateBands[i + 1] * (0.72 + decay * 0.24);
      input.stateBands[15 - i] = input.stateBands[14 - i] * (0.72 + decay * 0.24);
    }
    const centerVal = silent ? 0 : Math.min(1, level * 1.18);
    input.stateBands[7] = centerVal;
    input.stateBands[8] = centerVal;
    for (let i = 0; i < 16; i++) {
      const cleaned = input.stateBands[i] < 0.015 ? 0 : Math.min(1, input.stateBands[i]);
      input.stateBands[i] = cleaned;
      out[i] = Math.round(cleaned * 255);
    }
    return out;
  }

  if (!silent) {
    if (input.effect === 'spectrum') {
      for (let i = 0; i < 16; i++) {
        target[i] = sampleSpec(input.spectrum, i / 15);
      }
    } else if (input.effect === 'center_mirror') {
      for (let half = 0; half < 8; half++) {
        const val = sampleSpec(input.spectrum, half / 7) * 0.78 + level * 0.28;
        target[7 - half] = Math.min(1, val);
        target[8 + half] = Math.min(1, val);
      }
    } else if (input.effect === 'edges_mirror') {
      for (let half = 0; half < 8; half++) {
        const val = sampleSpec(input.spectrum, half / 7) * 0.78 + level * 0.28;
        target[half] = Math.min(1, val);
        target[15 - half] = Math.min(1, val);
      }
    } else if (input.effect === 'travel_wave') {
      for (let i = 0; i < 16; i++) {
        const u = i / 15;
        const wave = 0.5 + 0.5 * Math.sin(u * Math.PI * 3.2 - input.phaseRad * 1.4);
        const specMod = sampleSpec(input.spectrum, u) * 0.45 + level * 0.75;
        target[i] = Math.min(1, specMod * (0.25 + 0.75 * wave));
      }
    } else if (input.effect === 'double_wave') {
      for (let i = 0; i < 16; i++) {
        const u = i / 15;
        const w1 = 0.5 + 0.5 * Math.sin(u * Math.PI * 3 - input.phaseRad * 1.6);
        const w2 = 0.5 + 0.5 * Math.sin((1 - u) * Math.PI * 3 - input.phaseRad * 1.2);
        target[i] = Math.min(1, level * 0.95 * Math.max(w1, w2 * 0.85));
      }
    } else if (input.effect === 'pulse_beat') {
      const beat = Math.min(1, Math.pow(level, 0.85) * 1.15);
      for (let i = 0; i < 16; i++) {
        const dist = Math.abs(i - 7.5) / 7.5;
        const dome = 1 - dist * 0.42;
        const jitter = sampleSpec(input.spectrum, dist) * 0.25;
        target[i] = Math.min(1, beat * dome + jitter);
      }
    } else if (input.effect === 'pingpong') {
      const center = (0.5 + 0.5 * Math.sin(input.phaseRad * 0.85)) * 15;
      for (let i = 0; i < 16; i++) {
        const d = Math.abs(i - center);
        const shape = Math.max(0, 1 - d / (2.2 + level * 2.4));
        target[i] = Math.min(1, shape * (0.35 + level * 0.85));
      }
    } else if (input.effect === 'dual_bounce') {
      // Dos haces que parten de los bordes, chocan en el centro y regresan
      const offset = (0.5 + 0.5 * Math.sin(input.phaseRad * 0.95)) * 7.5;
      for (let i = 0; i < 16; i++) {
        const d = Math.min(Math.abs(i - offset), Math.abs(i - (15 - offset)));
        const beam = Math.max(0, 1 - d / (1.8 + level * 1.8));
        target[i] = Math.min(1, beam * (0.4 + level * 0.8));
      }
    } else if (input.effect === 'strobe_peak') {
      // Destellos fuertes según los picos reales de frecuencia de la voz
      const flash = level > 0.48 ? 1 : level * 1.4;
      for (let i = 0; i < 16; i++) {
        const sp = sampleSpec(input.spectrum, i / 15);
        target[i] = Math.min(1, sp * 0.65 + flash * (i % 2 === 0 ? 0.55 : 0.35));
      }
    } else if (input.effect === 'vu_sweep') {
      const pos = level * 15.5;
      for (let i = 0; i < 16; i++) {
        if (i <= Math.floor(pos)) {
          target[i] = Math.min(1, 0.55 + (i / 15) * 0.45);
        } else if (i === Math.ceil(pos)) {
          target[i] = Math.max(0, pos - Math.floor(pos)) * 0.8;
        } else {
          target[i] = 0;
        }
      }
    }
  }

  for (let i = 0; i < 16; i++) {
    const prev = input.stateBands[i] ?? 0;
    const tgt = target[i];
    const next = tgt >= prev ? prev * 0.25 + tgt * 0.75 : prev * decay + tgt * (1 - decay);
    const cleaned = next < 0.015 ? 0 : Math.min(1, next);
    input.stateBands[i] = cleaned;
    out[i] = Math.round(cleaned * 255);
  }

  return out;
}

/** Renderiza las 16 bandas reales `0..255` en un buffer RGBA para la vista previa única. */
export function renderNativeBands16ToRgba(
  width: number,
  height: number,
  bands16: Uint8Array
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;

  const colCount = 16;
  const stride = Math.max(2, Math.floor(width / colCount));
  const barW = Math.max(1, stride - 1);
  const xOffset = Math.max(0, Math.floor((width - colCount * stride + 1) / 2));

  for (let b = 0; b < colCount; b++) {
    const mag = (bands16[b] ?? 0) / 255;
    const barH = Math.round(mag * height);
    const x0 = xOffset + b * stride;

    for (let dx = 0; dx < barW; dx++) {
      const ix = x0 + dx;
      if (ix >= 0 && ix < width) {
        const off = ((height - 1) * width + ix) * 4;
        rgba[off] = 14;
        rgba[off + 1] = 28;
        rgba[off + 2] = 22;
      }
    }

    for (let sy = 0; sy < barH; sy++) {
      const y = height - 1 - sy;
      const ratio = (sy + 1) / Math.max(1, height);
      const rgb: [number, number, number] =
        ratio < 0.55 ? [0, 235, 75] : ratio < 0.82 ? [255, 180, 0] : [255, 40, 40];
      for (let dx = 0; dx < barW; dx++) {
        const ix = x0 + dx;
        if (ix >= 0 && ix < width && y >= 0 && y < height) {
          const off = (y * width + ix) * 4;
          rgba[off] = rgb[0];
          rgba[off + 1] = rgb[1];
          rgba[off + 2] = rgb[2];
        }
      }
    }
  }
  return rgba;
}
