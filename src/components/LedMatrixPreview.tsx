import React, { useEffect, useRef, useState } from 'react';
import { Grid, Pause, Play, Sparkles } from 'lucide-react';
import type { ControllerModelId, MatrixProgram } from '../types/huidu';
import { drawSemaphoreZoneAnimated, formatDuration } from '../lib/hd2020Render';

interface LedMatrixPreviewProps {
  width: number;
  height: number;
  brightness: number;
  screenOn: boolean;
  model: ControllerModelId;
  program: MatrixProgram;
  /** Inicio de la sesión en vivo (ms epoch) para contador/cuenta regresiva. */
  sessionStartMs?: number | null;
}

export const LedMatrixPreview: React.FC<LedMatrixPreviewProps> = ({
  width,
  height,
  brightness,
  screenOn,
  model,
  program,
  sessionStartMs,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [showZoneGuides, setShowZoneGuides] = useState(false);
  const [showDiodeMask, setShowDiodeMask] = useState(true);
  const [testPattern, setTestPattern] = useState(false);

  const isMonochrome = model === 'HD-W60' || model === 'HD-W62';

  useEffect(() => {
    let rafId = 0;
    const startTime = performance.now();

    const renderFrame = (now: number) => {
      const displayCanvas = canvasRef.current;
      if (!displayCanvas) return;

      if (!offscreenRef.current) {
        offscreenRef.current = document.createElement('canvas');
      }
      const offscreen = offscreenRef.current;
      if (offscreen.width !== width || offscreen.height !== height) {
        offscreen.width = width;
        offscreen.height = height;
      }

      const octx = offscreen.getContext('2d', { willReadFrequently: true });
      if (!octx) return;

      const elapsedSec = isPlaying
        ? sessionStartMs
          ? Math.max(0, (Date.now() - sessionStartMs) / 1000)
          : (now - startTime) / 1000
        : 0;

      // 1. Render logical matrix pixels to offscreen buffer (1:1 matrix resolution)
      octx.fillStyle = '#000000';
      octx.fillRect(0, 0, width, height);

      if (screenOn) {
        if (testPattern) {
          // Authentic HUB75 color & scan test pattern
          const bands = ['#FF0000', '#00FF00', '#0000FF', '#FFFFFF', '#FFAA00', '#00FFFF'];
          const bandW = Math.max(1, Math.floor(width / bands.length));
          bands.forEach((col, idx) => {
            octx.fillStyle = col;
            octx.fillRect(idx * bandW, 0, bandW, Math.floor(height * 0.65));
          });
          // Moving white pixel scanner line
          const scanX = Math.floor((elapsedSec * 28) % width);
          octx.fillStyle = '#FFFFFF';
          octx.fillRect(scanX, Math.floor(height * 0.72), 2, Math.ceil(height * 0.28));
          octx.fillStyle = '#38BDF8';
          octx.font = 'bold 9px "JetBrains Mono", monospace';
          octx.textBaseline = 'top';
          octx.fillText(`${width}x${height}`, 2, Math.floor(height * 0.72));
        } else {
          // Render each program zone
          for (const zone of program.zones) {
            octx.save();
            octx.beginPath();
            octx.rect(zone.x, zone.y, zone.width, zone.height);
            octx.clip();

            if (zone.type === 'text') {
              const pxSize = Math.max(7, Math.min(zone.height, zone.fontSize));
              octx.font = `${zone.bold ? 'bold ' : ''}${pxSize}px "Plus Jakarta Sans", sans-serif`;
              octx.fillStyle = zone.color;
              octx.textBaseline = 'middle';

              const textMetrics = octx.measureText(zone.text);
              const textW = textMetrics.width;
              const speedPxPerSec = Math.max(8, (11 - zone.speed) * 6);
              let drawX = zone.x;
              let drawY = zone.y + zone.height / 2;

              if (zone.align === 'center') {
                drawX = zone.x + (zone.width - textW) / 2;
              } else if (zone.align === 'right') {
                drawX = zone.x + zone.width - textW;
              }

              let visible = true;
              if (zone.effect === 'scroll_left') {
                const travel = zone.width + textW + 8;
                const offset = (elapsedSec * speedPxPerSec) % travel;
                drawX = zone.x + zone.width - offset;
              } else if (zone.effect === 'scroll_right') {
                const travel = zone.width + textW + 8;
                const offset = (elapsedSec * speedPxPerSec) % travel;
                drawX = zone.x - textW + offset;
              } else if (zone.effect === 'scroll_up') {
                const travel = zone.height + pxSize + 4;
                const offset = (elapsedSec * (speedPxPerSec * 0.6)) % travel;
                drawY = zone.y + zone.height + pxSize / 2 - offset;
              } else if (zone.effect === 'scroll_down') {
                const travel = zone.height + pxSize + 4;
                const offset = (elapsedSec * (speedPxPerSec * 0.6)) % travel;
                drawY = zone.y - pxSize / 2 + offset;
              } else if (zone.effect === 'blink') {
                visible = Math.floor(elapsedSec * (11 - zone.speed) * 0.4) % 2 === 0;
              } else if (zone.effect === 'laser') {
                // Subtle progressive reveal clip
                const progress = ((elapsedSec * (11 - zone.speed) * 0.35) % 1.4);
                octx.beginPath();
                octx.rect(zone.x, zone.y, zone.width * Math.min(1, progress), zone.height);
                octx.clip();
              }

              if (visible) {
                octx.fillText(zone.text, Math.round(drawX), Math.round(drawY));
              }
            } else if (zone.type === 'clock') {
              const nowDate = new Date();
              const hh = String(nowDate.getHours()).padStart(2, '0');
              const mm = String(nowDate.getMinutes()).padStart(2, '0');
              const ss = String(nowDate.getSeconds()).padStart(2, '0');
              const dd = String(nowDate.getDate()).padStart(2, '0');
              const mo = String(nowDate.getMonth() + 1).padStart(2, '0');

              let label = `${hh}:${mm}:${ss}`;
              if (zone.format === 'HH:mm') label = `${hh}:${mm}`;
              if (zone.format === 'DD/MM HH:mm') label = `${dd}/${mo} ${hh}:${mm}`;

              const pxSize = Math.max(7, Math.min(zone.height, zone.fontSize));
              octx.font = `bold ${pxSize}px "JetBrains Mono", monospace`;
              octx.fillStyle = zone.color;
              octx.textBaseline = 'middle';
              octx.textAlign = 'center';
              octx.fillText(label, Math.round(zone.x + zone.width / 2), Math.round(zone.y + zone.height / 2));
            } else if (zone.type === 'counter' || zone.type === 'countdown') {
              const value =
                zone.type === 'counter'
                  ? zone.startSeconds + elapsedSec
                  : zone.durationSeconds - elapsedSec;
              const label = formatDuration(value, zone.format);

              const pxSize = Math.max(7, Math.min(zone.height, zone.fontSize));
              octx.font = `bold ${pxSize}px "JetBrains Mono", monospace`;
              octx.fillStyle = zone.color;
              octx.textBaseline = 'middle';
              octx.textAlign = 'center';
              octx.fillText(label, Math.round(zone.x + zone.width / 2), Math.round(zone.y + zone.height / 2));
            } else if (zone.type === 'semaphore') {
              drawSemaphoreZoneAnimated(octx, zone, elapsedSec);
            } else if (zone.type === 'pixel') {
              for (let py = 0; py < zone.height; py++) {
                for (let px = 0; px < zone.width; px++) {
                  const col = zone.pixels[py * zone.width + px];
                  if (col && col !== '#000000') {
                    octx.fillStyle = col;
                    octx.fillRect(zone.x + px, zone.y + py, 1, 1);
                  }
                }
              }
            }
            octx.restore();
          }

          if (program.borderEnabled) {
            octx.strokeStyle = program.borderColor;
            octx.lineWidth = 1;
            octx.strokeRect(0.5, 0.5, width - 1, height - 1);
          }
        }
      }

      // 2. Sample logical pixels and draw realistic LED diodes on display canvas
      const imgData = octx.getImageData(0, 0, width, height).data;
      const pitch = Math.max(4, Math.min(10, Math.floor(760 / Math.max(width, 64))));
      const targetW = width * pitch;
      const targetH = height * pitch;

      if (displayCanvas.width !== targetW || displayCanvas.height !== targetH) {
        displayCanvas.width = targetW;
        displayCanvas.height = targetH;
      }

      const dctx = displayCanvas.getContext('2d');
      if (!dctx) return;

      dctx.fillStyle = '#07090D';
      dctx.fillRect(0, 0, targetW, targetH);

      const lumFactor = screenOn ? Math.max(0.15, brightness / 100) : 0;
      const radius = showDiodeMask ? Math.max(1.2, pitch * 0.36) : pitch * 0.5;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          let r = imgData[i];
          let g = imgData[i + 1];
          let b = imgData[i + 2];

          if (isMonochrome) {
            // Quantize to single/dual HUB12 red-amber LED spectrum
            const intensity = Math.max(r, g, b);
            r = intensity > 25 ? Math.min(255, intensity * 1.1) : 0;
            g = g > 90 && intensity > 40 ? Math.round(g * 0.45) : 0;
            b = 0;
          }

          const lit = screenOn && (r > 12 || g > 12 || b > 12);
          const cx = x * pitch + pitch / 2;
          const cy = y * pitch + pitch / 2;

          if (!lit) {
            dctx.fillStyle = '#141820';
            if (showDiodeMask) {
              dctx.beginPath();
              dctx.arc(cx, cy, radius, 0, Math.PI * 2);
              dctx.fill();
            } else {
              dctx.fillRect(x * pitch, y * pitch, pitch - 0.5, pitch - 0.5);
            }
          } else {
            const sr = Math.min(255, Math.round(r * lumFactor));
            const sg = Math.min(255, Math.round(g * lumFactor));
            const sb = Math.min(255, Math.round(b * lumFactor));

            dctx.fillStyle = `rgb(${sr},${sg},${sb})`;
            if (showDiodeMask) {
              dctx.beginPath();
              dctx.arc(cx, cy, radius, 0, Math.PI * 2);
              dctx.fill();
            } else {
              dctx.fillRect(x * pitch, y * pitch, pitch - 0.5, pitch - 0.5);
            }
          }
        }
      }

      // Zone guide overlays (editor helper)
      if (showZoneGuides) {
        dctx.save();
        dctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
        dctx.lineWidth = 1;
        dctx.setLineDash([4, 3]);
        program.zones.forEach((zone) => {
          dctx.strokeRect(
            zone.x * pitch,
            zone.y * pitch,
            zone.width * pitch,
            zone.height * pitch
          );
        });
        dctx.restore();
      }

      if (isPlaying) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [width, height, brightness, screenOn, model, program, isPlaying, showZoneGuides, showDiodeMask, testPattern, isMonochrome, sessionStartMs]);

  return (
    <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">
            Vista Previa Matriz LED ({width} × {height} px)
          </h2>
          <p className="text-xs text-slate-400 tabular-nums mt-0.5">
            {model} · {isMonochrome ? 'HUB12 Monocromo/Dual' : 'HUB75E Full Color RGB'} · Brillo {screenOn ? `${brightness}%` : 'Apagado'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsPlaying((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlaying ? 'Pausar' : 'Reanudar'}
          </button>

          <button
            type="button"
            onClick={() => setShowZoneGuides((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showZoneGuides
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
            Zonas
          </button>

          <button
            type="button"
            onClick={() => setShowDiodeMask((prev) => !prev)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showDiodeMask
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            Diodos SMD
          </button>

          <button
            type="button"
            onClick={() => setTestPattern((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              testPattern
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Patrón Test
          </button>
        </div>
      </div>

      {/* Physical matte aluminum bezel housing */}
      <div className="bg-[#07090D] border-4 border-[#1D2432] rounded-lg p-3 sm:p-4 flex items-center justify-center overflow-x-auto">
        <canvas
          ref={canvasRef}
          className="max-w-full max-h-[620px] w-auto h-auto rounded-sm block"
          style={{ imageRendering: 'pixelated' }}
        />
      </div>
    </div>
  );
};
