import React, { useState } from 'react';
import { Eraser, Paintbrush, PlusCircle, Trash2 } from 'lucide-react';
import type { PixelZoneConfig } from '../types/huidu';

interface PixelEditorViewProps {
  screenWidth: number;
  screenHeight: number;
  onInsertPixelZone: (zone: PixelZoneConfig) => void;
}

const GRID_W = 32;
const GRID_H = 32;

const PALETTE = [
  '#FF2E2E',
  '#FF9500',
  '#FFD60A',
  '#22C55E',
  '#38BDF8',
  '#A855F7',
  '#FFFFFF',
  '#000000',
];

function createEmptyGrid(): string[] {
  return Array.from({ length: GRID_W * GRID_H }, () => '#000000');
}

function createPresetArrow(): string[] {
  const grid = createEmptyGrid();
  const color = '#22C55E';
  // Right arrow in 32x32
  for (let x = 6; x <= 24; x++) {
    grid[15 * GRID_W + x] = color;
    grid[16 * GRID_W + x] = color;
  }
  for (let step = 0; step <= 7; step++) {
    grid[(15 - step) * GRID_W + (24 - step)] = color;
    grid[(16 + step) * GRID_W + (24 - step)] = color;
    grid[(15 - step) * GRID_W + (23 - step)] = color;
    grid[(16 + step) * GRID_W + (23 - step)] = color;
  }
  return grid;
}

function createPresetWifi(): string[] {
  const grid = createEmptyGrid();
  const c = '#38BDF8';
  const cx = 15.5;
  const cy = 24;
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dy <= 0 && Math.abs(dx) <= Math.abs(dy) * 1.15) {
        if ((dist >= 5 && dist <= 7) || (dist >= 10 && dist <= 12) || (dist >= 15 && dist <= 17)) {
          grid[y * GRID_W + x] = c;
        }
      }
      if (dist <= 2.2) {
        grid[y * GRID_W + x] = '#FFFFFF';
      }
    }
  }
  return grid;
}

export const PixelEditorView: React.FC<PixelEditorViewProps> = ({
  screenWidth,
  screenHeight,
  onInsertPixelZone,
}) => {
  const [pixels, setPixels] = useState<string[]>(() => createPresetWifi());
  const [activeColor, setActiveColor] = useState('#38BDF8');
  const [tool, setTool] = useState<'draw' | 'erase'>('draw');
  const [isDrawing, setIsDrawing] = useState(false);
  const [posX, setPosX] = useState(0);
  const [posY, setPosY] = useState(0);

  const paintCell = (idx: number) => {
    const nextColor = tool === 'erase' ? '#000000' : activeColor;
    setPixels((prev) => {
      if (prev[idx] === nextColor) return prev;
      const copy = [...prev];
      copy[idx] = nextColor;
      return copy;
    });
  };

  const handleInsert = () => {
    onInsertPixelZone({
      id: `px-${Date.now()}`,
      type: 'pixel',
      name: 'Gráfico 32×32',
      x: Math.min(posX, Math.max(0, screenWidth - GRID_W)),
      y: Math.min(posY, Math.max(0, screenHeight - GRID_H)),
      width: GRID_W,
      height: GRID_H,
      pixels: [...pixels],
    });
  };

  return (
    <div
      className="grid grid-cols-1 lg:grid-cols-12 gap-6"
      onMouseUp={() => setIsDrawing(false)}
      onMouseLeave={() => setIsDrawing(false)}
    >
      {/* Left Tools */}
      <div className="lg:col-span-4 bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Editor de Píxeles (32 × 32)</h2>
          <p className="text-xs text-slate-400 mt-1">
            Dibuja iconos o pictogramas LED pixel a pixel e insértalos como zona gráfica en el programa activo.
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTool('draw')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
              tool === 'draw'
                ? 'border-sky-500 bg-sky-600 text-white'
                : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Paintbrush className="w-3.5 h-3.5" />
            Pincel
          </button>
          <button
            type="button"
            onClick={() => setTool('erase')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
              tool === 'erase'
                ? 'border-rose-500 bg-rose-600 text-white'
                : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Eraser className="w-3.5 h-3.5" />
            Borrador
          </button>
        </div>

        <div>
          <span className="block text-xs text-slate-400 mb-2">Paleta LED</span>
          <div className="grid grid-cols-4 gap-2">
            {PALETTE.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => {
                  setActiveColor(col);
                  setTool('draw');
                }}
                className={`h-8 rounded-lg border transition-transform ${
                  activeColor === col && tool === 'draw'
                    ? 'border-white scale-105'
                    : 'border-slate-700'
                }`}
                style={{ backgroundColor: col }}
                aria-label={`Seleccionar color ${col}`}
              />
            ))}
          </div>
        </div>

        <div>
          <span className="block text-xs text-slate-400 mb-2">Plantillas rápidas</span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPixels(createPresetWifi())}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60"
            >
              Icono Wi-Fi
            </button>
            <button
              type="button"
              onClick={() => setPixels(createPresetArrow())}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60"
            >
              Flecha Derecha
            </button>
            <button
              type="button"
              onClick={() => setPixels(createEmptyGrid())}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg border border-slate-700 bg-[#0B0F17] text-rose-300 hover:border-rose-500/60"
            >
              <Trash2 className="w-3 h-3" />
              Limpiar
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Posición X</label>
            <input
              type="number"
              min={0}
              max={Math.max(0, screenWidth - GRID_W)}
              value={posX}
              onChange={(e) => setPosX(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Posición Y</label>
            <input
              type="number"
              min={0}
              max={Math.max(0, screenHeight - GRID_H)}
              value={posY}
              onChange={(e) => setPosY(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleInsert}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white transition-colors"
        >
          <PlusCircle className="w-4 h-4" />
          Insertar en Programa Activo
        </button>
      </div>

      {/* Pixel Canvas Grid */}
      <div className="lg:col-span-8 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col items-center justify-center">
        <div
          className="grid bg-[#07090D] p-2 rounded-lg border-2 border-[#1D2432] select-none"
          style={{
            gridTemplateColumns: `repeat(${GRID_W}, minmax(0, 1fr))`,
            width: 'min(100%, 540px)',
            aspectRatio: '1 / 1',
            gap: '1px',
          }}
        >
          {pixels.map((col, idx) => (
            <button
              key={idx}
              type="button"
              onMouseDown={() => {
                setIsDrawing(true);
                paintCell(idx);
              }}
              onMouseEnter={() => {
                if (isDrawing) paintCell(idx);
              }}
              className="w-full h-full rounded-[2px] border border-white/[0.03] focus:outline-none"
              style={{
                backgroundColor: col === '#000000' ? '#12161E' : col,
              }}
              aria-label={`Pixel ${idx}`}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
