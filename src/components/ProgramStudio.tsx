import React from 'react';
import { CircleDot, Clock, Hash, Layers, Plus, Radio, Send, Timer, Trash2, Type } from 'lucide-react';
import type {
  ClockZoneConfig,
  CountdownZoneConfig,
  CounterZoneConfig,
  MatrixProgram,
  MatrixZone,
  NumberFormat,
  SemaphoreLampLayout,
  SemaphoreSignal,
  SemaphoreZoneConfig,
  TextEffectType,
  TextZoneConfig,
} from '../types/huidu';
import { COUNTDOWN_FONT_OPTIONS, SEMAPHORE_COLORS, SEMAPHORE_SIGNAL_DEFAULT } from '../lib/hd2020Render';

interface ProgramStudioProps {
  programs: MatrixProgram[];
  activeProgramId: string;
  selectedZoneId: string | null;
  screenWidth: number;
  screenHeight: number;
  onSelectProgram: (id: string) => void;
  onAddProgram: () => void;
  onDeleteProgram: (id: string) => void;
  onUpdateProgram: (patch: Partial<MatrixProgram>) => void;
  onSelectZone: (id: string) => void;
  onAddZone: (type: 'text' | 'clock' | 'counter' | 'countdown' | 'semaphore') => void;
  onDeleteZone: (id: string) => void;
  onUpdateZone: (id: string, patch: Partial<MatrixZone>) => void;
  onSendProgram: () => void;
  onChangeScreenSize?: (width: number, height: number) => void;
  isSending: boolean;
  isLive: boolean;
  onToggleLive: () => void;
}

const COLOR_SWATCHES = [
  '#FF2E2E',
  '#FF9500',
  '#FFD60A',
  '#22C55E',
  '#38BDF8',
  '#FFFFFF',
];

const EFFECT_OPTIONS: Array<{ value: TextEffectType; label: string }> = [
  { value: 'immediate', label: 'Estático (Inmediato)' },
  { value: 'open_middle', label: 'Aparecer desde el centro' },
  { value: 'close_middle', label: 'Cerrar hacia el centro' },
  { value: 'open_vertical', label: 'Abrir vertical desde el centro' },
  { value: 'bounce_top', label: 'Rebotar desde arriba' },
  { value: 'scroll_left', label: 'Desplazar Izquierda' },
  { value: 'scroll_right', label: 'Desplazar Derecha' },
  { value: 'scroll_up', label: 'Desplazar Arriba' },
  { value: 'scroll_down', label: 'Desplazar Abajo' },
  { value: 'blink', label: 'Parpadeo' },
  { value: 'laser', label: 'Barrido Láser' },
];

const NUMBER_FORMAT_OPTIONS: Array<{ value: NumberFormat; label: string }> = [
  { value: 'seconds', label: 'Segundos (SS)' },
  { value: 'mm:ss', label: 'Minutos:Seg (MM:SS)' },
  { value: 'hh:mm:ss', label: 'Horas:Min:Seg' },
];

/** Figuras disponibles para el módulo 6 del semáforo. */
const SIGNAL_OPTIONS: Array<{ value: SemaphoreSignal; label: string }> = [
  { value: 'none', label: 'Ninguna' },
  { value: 'stop', label: 'Pare (octágono)' },
  { value: 'cross', label: 'Prohibido (X)' },
  { value: 'warning', label: 'Aviso (triángulo)' },
  { value: 'arrow_left', label: 'Flecha ←' },
  { value: 'arrow_right', label: 'Flecha →' },
  { value: 'arrow_up', label: 'Flecha ↑' },
  { value: 'arrow_down', label: 'Flecha ↓' },
  { value: 'turn_left', label: 'Giro ↰' },
  { value: 'turn_right', label: 'Giro ↱' },
  { value: 'ped_walk', label: 'Peatón caminando' },
  { value: 'ped_run', label: 'Peatón corriendo' },
  { value: 'ped_stop', label: 'Peatón parado' },
  { value: 'face_angry', label: 'Carita enojada' },
  { value: 'face_happy', label: 'Carita feliz' },
];

export const ProgramStudio: React.FC<ProgramStudioProps> = ({
  programs,
  activeProgramId,
  selectedZoneId,
  screenWidth,
  screenHeight,
  onSelectProgram,
  onAddProgram,
  onDeleteProgram,
  onUpdateProgram,
  onSelectZone,
  onAddZone,
  onDeleteZone,
  onUpdateZone,
  onSendProgram,
  onChangeScreenSize,
  isSending,
  isLive,
  onToggleLive,
}) => {
  const activeProgram = programs.find((p) => p.id === activeProgramId) ?? programs[0];
  const activeZone = activeProgram?.zones.find((z) => z.id === selectedZoneId) ?? activeProgram?.zones[0];

  if (!activeProgram) return null;

  return (
    <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-5">
      {/* Program Tabs + Primary Dispatch */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div className="flex flex-wrap items-center gap-1.5">
          {programs.map((prog) => (
            <button
              key={prog.id}
              type="button"
              onClick={() => onSelectProgram(prog.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                prog.id === activeProgram.id
                  ? 'bg-sky-600 text-white'
                  : 'bg-[#0B0F17] border border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
            >
              {prog.name}
            </button>
          ))}
          <button
            type="button"
            onClick={onAddProgram}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-dashed border-slate-700 text-slate-300 hover:text-white hover:border-slate-500 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Programa
          </button>
          {programs.length > 1 && (
            <button
              type="button"
              onClick={() => onDeleteProgram(activeProgram.id)}
              className="p-1.5 text-slate-400 hover:text-rose-400 transition-colors"
              title="Eliminar programa activo"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleLive}
            className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              isLive
                ? 'border-rose-500 bg-rose-500/15 text-rose-300'
                : 'border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-slate-500'
            }`}
            title="Reenvía el programa cada segundo para animar contador/cuenta regresiva"
          >
            <Radio className={`w-3.5 h-3.5 ${isLive ? 'animate-pulse' : ''}`} />
            {isLive ? 'Detener en vivo' : 'Transmitir en vivo'}
          </button>

          <button
            type="button"
            disabled={isSending}
            onClick={onSendProgram}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            {isSending ? 'Enviando...' : 'Enviar al Panel'}
          </button>
        </div>
      </div>

      {/* Program Metadata + Border */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
        <div>
          <label className="block text-xs text-slate-400 mb-1" htmlFor="prog-name">
            Nombre del Programa
          </label>
          <input
            id="prog-name"
            type="text"
            value={activeProgram.name}
            onChange={(e) => onUpdateProgram({ name: e.target.value })}
            className="w-full px-3 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1" htmlFor="prog-dur">
            Duración (segundos)
          </label>
          <input
            id="prog-dur"
            type="number"
            min={1}
            max={3600}
            value={activeProgram.durationSec}
            onChange={(e) => onUpdateProgram({ durationSec: Math.max(1, Number(e.target.value) || 10) })}
            className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1" htmlFor="prog-effect">
            Efecto de entrada
          </label>
          <select
            id="prog-effect"
            value={activeProgram.effect}
            onChange={(e) => onUpdateProgram({ effect: e.target.value as TextEffectType })}
            className="w-full px-3 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
          >
            {EFFECT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1" htmlFor="prog-exit-effect">
            Efecto de salida
          </label>
          <select
            id="prog-exit-effect"
            value={activeProgram.exitEffect ?? 'immediate'}
            onChange={(e) => onUpdateProgram({ exitEffect: e.target.value as TextEffectType })}
            className="w-full px-3 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
          >
            {EFFECT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1" htmlFor="prog-border">
            Borde LED
          </label>
          <div className="flex items-center gap-2">
            <select
              id="prog-border"
              value={activeProgram.borderEnabled ? 'solid' : 'none'}
              onChange={(e) => onUpdateProgram({ borderEnabled: e.target.value === 'solid' })}
              className="flex-1 px-3 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            >
              <option value="none">Sin borde (por defecto)</option>
              <option value="solid">Con borde LED</option>
            </select>
            {activeProgram.borderEnabled && (
              <input
                type="color"
                value={activeProgram.borderColor}
                onChange={(e) => onUpdateProgram({ borderColor: e.target.value })}
                className="w-8 h-8 rounded border border-slate-700 bg-transparent cursor-pointer"
                aria-label="Color de borde"
              />
            )}
          </div>
        </div>
      </div>

      {/* Zones Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2">
        {/* Zone List */}
        <div className="lg:col-span-4 space-y-2">
          <div className="flex items-center justify-between mb-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <Layers className="w-3.5 h-3.5 text-sky-400" />
              Zonas del Programa
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => onAddZone('text')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60"
              >
                <Type className="w-3 h-3" />
                +Texto
              </button>
              <button
                type="button"
                onClick={() => onAddZone('clock')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60"
              >
                <Clock className="w-3 h-3" />
                +Reloj
              </button>
              <button
                type="button"
                onClick={() => onAddZone('counter')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60"
              >
                <Hash className="w-3 h-3" />
                +Contador
              </button>
              <button
                type="button"
                onClick={() => onAddZone('countdown')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60"
              >
                <Timer className="w-3 h-3" />
                +Cuenta Reg.
              </button>
              <button
                type="button"
                onClick={() => onAddZone('semaphore')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60"
              >
                <CircleDot className="w-3 h-3" />
                +Semáforo
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            {activeProgram.zones.map((zone) => (
              <div
                key={zone.id}
                onClick={() => onSelectZone(zone.id)}
                className={`flex items-center justify-between px-3 py-2 rounded-lg border cursor-pointer transition-colors ${
                  activeZone?.id === zone.id
                    ? 'border-sky-500/70 bg-sky-500/10'
                    : 'border-slate-800 bg-[#0B0F17] hover:border-slate-700'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-100 truncate">{zone.name}</p>
                  <p className="text-[11px] font-mono tabular-nums text-slate-400">
                    {zone.type.toUpperCase()} · {zone.x},{zone.y} ({zone.width}×{zone.height})
                  </p>
                </div>
                {activeProgram.zones.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteZone(zone.id);
                    }}
                    className="p-1 text-slate-500 hover:text-rose-400"
                    title="Quitar zona"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Zone Properties Editor */}
        <div className="lg:col-span-8 bg-[#0B0F17] border border-slate-800 rounded-lg p-4">
          {activeZone ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">X (px)</label>
                  <input
                    type="number"
                    min={0}
                    max={screenWidth - 8}
                    value={activeZone.x}
                    onChange={(e) => onUpdateZone(activeZone.id, { x: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#111827] border border-slate-700 rounded-md text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Y (px)</label>
                  <input
                    type="number"
                    min={0}
                    max={screenHeight - 8}
                    value={activeZone.y}
                    onChange={(e) => onUpdateZone(activeZone.id, { y: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#111827] border border-slate-700 rounded-md text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Ancho</label>
                  <input
                    type="number"
                    min={8}
                    max={screenWidth}
                    value={activeZone.width}
                    onChange={(e) => onUpdateZone(activeZone.id, { width: Math.max(8, Number(e.target.value) || 16) })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#111827] border border-slate-700 rounded-md text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Alto</label>
                  <input
                    type="number"
                    min={8}
                    max={screenHeight}
                    value={activeZone.height}
                    onChange={(e) => onUpdateZone(activeZone.id, { height: Math.max(8, Number(e.target.value) || 16) })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#111827] border border-slate-700 rounded-md text-slate-100"
                  />
                </div>
              </div>

              {activeZone.type === 'text' && (
                <TextZoneControls
                  zone={activeZone}
                  onUpdate={(patch) => onUpdateZone(activeZone.id, patch)}
                />
              )}

              {activeZone.type === 'clock' && (
                <ClockZoneControls
                  zone={activeZone}
                  onUpdate={(patch) => onUpdateZone(activeZone.id, patch)}
                />
              )}

              {activeZone.type === 'counter' && (
                <CounterZoneControls
                  zone={activeZone}
                  onUpdate={(patch) => onUpdateZone(activeZone.id, patch)}
                />
              )}

              {activeZone.type === 'countdown' && (
                <CountdownZoneControls
                  zone={activeZone}
                  onUpdate={(patch) => onUpdateZone(activeZone.id, patch)}
                />
              )}

              {activeZone.type === 'semaphore' && (
                <SemaphoreZoneControls
                  zone={activeZone}
                  screenWidth={screenWidth}
                  screenHeight={screenHeight}
                  onChangeScreenSize={onChangeScreenSize}
                  onUpdate={(patch) => onUpdateZone(activeZone.id, patch)}
                />
              )}

              {activeZone.type === 'pixel' && (
                <p className="text-xs text-slate-400">
                  Zona de mapa de bits ({activeZone.width}×{activeZone.height} px). Edita los píxeles directamente en la pestaña <strong className="text-slate-200">Editor Visual</strong>.
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-400">Selecciona o crea una zona para editar sus propiedades.</p>
          )}
        </div>
      </div>
    </div>
  );
};

const TextZoneControls: React.FC<{
  zone: TextZoneConfig;
  onUpdate: (patch: Partial<TextZoneConfig>) => void;
}> = ({ zone, onUpdate }) => (
  <div className="space-y-3">
    <div>
      <label className="block text-[11px] text-slate-400 mb-1">Mensaje LED</label>
      <input
        type="text"
        value={zone.text}
        onChange={(e) => onUpdate({ text: e.target.value })}
        className="w-full px-3 py-2 text-xs bg-[#111827] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
        placeholder="Escribe el texto a mostrar en la matriz..."
      />
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div>
        <label className="block text-[11px] text-slate-400 mb-1">Efecto</label>
        <select
          value={zone.effect}
          onChange={(e) => onUpdate({ effect: e.target.value as TextEffectType })}
          className="w-full px-2.5 py-1.5 text-xs bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
        >
          {EFFECT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-[11px] text-slate-400 mb-1">
          Tamaño fuente ({zone.fontSize}px)
        </label>
        <input
          type="range"
          min={8}
          max={48}
          value={zone.fontSize}
          onChange={(e) => onUpdate({ fontSize: Number(e.target.value) })}
          className="w-full accent-sky-500"
        />
      </div>

      <div>
        <label className="block text-[11px] text-slate-400 mb-1">
          Velocidad ({zone.speed}/10)
        </label>
        <input
          type="range"
          min={1}
          max={10}
          value={zone.speed}
          onChange={(e) => onUpdate({ speed: Number(e.target.value) })}
          className="w-full accent-sky-500"
        />
      </div>
    </div>

    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
      <div className="flex items-center gap-1.5">
        <span className="text-[11px] text-slate-400 mr-1">Color LED:</span>
        {COLOR_SWATCHES.map((swatch) => (
          <button
            key={swatch}
            type="button"
            onClick={() => onUpdate({ color: swatch })}
            className={`w-5 h-5 rounded-full border transition-transform ${
              zone.color.toUpperCase() === swatch
                ? 'border-white scale-110'
                : 'border-slate-700'
            }`}
            style={{ backgroundColor: swatch }}
            aria-label={`Color ${swatch}`}
          />
        ))}
        <input
          type="color"
          value={zone.color}
          onChange={(e) => onUpdate({ color: e.target.value })}
          className="w-6 h-6 rounded border border-slate-700 bg-transparent cursor-pointer ml-1"
        />
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onUpdate({ bold: !zone.bold })}
          className={`px-2.5 py-1 text-xs font-semibold rounded border transition-colors ${
            zone.bold
              ? 'border-sky-500 bg-sky-500/20 text-sky-300'
              : 'border-slate-700 bg-[#111827] text-slate-300'
          }`}
        >
          Negrita
        </button>

        <div className="flex border border-slate-700 rounded-md overflow-hidden">
          {(['left', 'center', 'right'] as const).map((al) => (
            <button
              key={al}
              type="button"
              onClick={() => onUpdate({ align: al })}
              className={`px-2 py-1 text-[11px] transition-colors ${
                zone.align === al
                  ? 'bg-sky-600 text-white'
                  : 'bg-[#111827] text-slate-400 hover:text-slate-200'
              }`}
            >
              {al === 'left' ? 'Izq' : al === 'center' ? 'Cen' : 'Der'}
            </button>
          ))}
        </div>
      </div>
    </div>
  </div>
);

const ClockZoneControls: React.FC<{
  zone: ClockZoneConfig;
  onUpdate: (patch: Partial<ClockZoneConfig>) => void;
}> = ({ zone, onUpdate }) => (
  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
    <div>
      <label className="block text-[11px] text-slate-400 mb-1">Formato Reloj</label>
      <select
        value={zone.format}
        onChange={(e) => onUpdate({ format: e.target.value as ClockZoneConfig['format'] })}
        className="w-full px-2.5 py-1.5 text-xs bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
      >
        <option value="HH:mm:ss">HH:mm:ss</option>
        <option value="HH:mm">HH:mm</option>
        <option value="DD/MM HH:mm">DD/MM HH:mm</option>
      </select>
    </div>

    <div>
      <label className="block text-[11px] text-slate-400 mb-1">
        Tamaño ({zone.fontSize}px)
      </label>
      <input
        type="range"
        min={8}
        max={32}
        value={zone.fontSize}
        onChange={(e) => onUpdate({ fontSize: Number(e.target.value) })}
        className="w-full accent-sky-500"
      />
    </div>

    <div>
      <label className="block text-[11px] text-slate-400 mb-1">Color LED</label>
      <div className="flex items-center gap-1.5">
        {COLOR_SWATCHES.slice(0, 5).map((swatch) => (
          <button
            key={swatch}
            type="button"
            onClick={() => onUpdate({ color: swatch })}
            className={`w-5 h-5 rounded-full border ${
              zone.color.toUpperCase() === swatch ? 'border-white' : 'border-slate-700'
            }`}
            style={{ backgroundColor: swatch }}
          />
        ))}
        <input
          type="color"
          value={zone.color}
          onChange={(e) => onUpdate({ color: e.target.value })}
          className="w-6 h-6 rounded border border-slate-700 bg-transparent cursor-pointer"
        />
      </div>
    </div>
  </div>
);

const CounterZoneControls: React.FC<{
  zone: CounterZoneConfig;
  onUpdate: (patch: Partial<CounterZoneConfig>) => void;
}> = ({ zone, onUpdate }) => (
  <div className="space-y-3">
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div>
        <label className="block text-[11px] text-slate-400 mb-1">Valor inicial</label>
        <input
          type="number"
          min={0}
          max={999999}
          value={zone.startSeconds}
          onChange={(e) => onUpdate({ startSeconds: Math.max(0, Number(e.target.value) || 0) })}
          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
        />
      </div>
      <div>
        <label className="block text-[11px] text-slate-400 mb-1">Formato</label>
        <select
          value={zone.format}
          onChange={(e) => onUpdate({ format: e.target.value as NumberFormat })}
          className="w-full px-2.5 py-1.5 text-xs bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
        >
          {NUMBER_FORMAT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-[11px] text-slate-400 mb-1">Tamaño ({zone.fontSize}px)</label>
        <input
          type="range"
          min={8}
          max={32}
          value={zone.fontSize}
          onChange={(e) => onUpdate({ fontSize: Number(e.target.value) })}
          className="w-full accent-sky-500"
        />
      </div>
    </div>
    <NumberColorPicker color={zone.color} onChange={(color) => onUpdate({ color })} />
    <p className="text-[11px] text-slate-500">
      Cuenta los segundos desde que se inicia la transmisión en vivo.
    </p>
  </div>
);

const CountdownZoneControls: React.FC<{
  zone: CountdownZoneConfig;
  onUpdate: (patch: Partial<CountdownZoneConfig>) => void;
}> = ({ zone, onUpdate }) => (
  <div className="space-y-3">
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div>
        <label className="block text-[11px] text-slate-400 mb-1">Duración (seg)</label>
        <input
          type="number"
          min={1}
          max={999999}
          value={zone.durationSeconds}
          onChange={(e) => onUpdate({ durationSeconds: Math.max(1, Number(e.target.value) || 1) })}
          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
        />
      </div>
      <div>
        <label className="block text-[11px] text-slate-400 mb-1">Formato</label>
        <select
          value={zone.format}
          onChange={(e) => onUpdate({ format: e.target.value as NumberFormat })}
          className="w-full px-2.5 py-1.5 text-xs bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
        >
          {NUMBER_FORMAT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-[11px] text-slate-400 mb-1">Tamaño ({zone.fontSize}px)</label>
        <input
          type="range"
          min={8}
          max={32}
          value={zone.fontSize}
          onChange={(e) => onUpdate({ fontSize: Number(e.target.value) })}
          className="w-full accent-sky-500"
        />
      </div>
    </div>
    <NumberColorPicker color={zone.color} onChange={(color) => onUpdate({ color })} />
    <p className="text-[11px] text-slate-500">
      Cuenta atrás desde la duración hasta 0 mientras la transmisión en vivo está activa.
    </p>
  </div>
);

const SemaphoreZoneControls: React.FC<{
  zone: SemaphoreZoneConfig;
  screenWidth: number;
  screenHeight: number;
  onChangeScreenSize?: (width: number, height: number) => void;
  onUpdate: (patch: Partial<SemaphoreZoneConfig>) => void;
}> = ({ zone, screenWidth, screenHeight, onChangeScreenSize, onUpdate }) => (
  <div className="space-y-3">
    <p className="text-[11px] text-slate-500">
      Ciclo continuo rojo → verde → amarillo. El ciclo arranca al iniciar la transmisión en vivo.
    </p>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div>
        <label className="block text-[11px] text-rose-400 mb-1">Fase Roja (seg)</label>
        <input
          type="number"
          min={1}
          max={999}
          value={zone.redSeconds}
          onChange={(e) => onUpdate({ redSeconds: Math.max(1, Number(e.target.value) || 1) })}
          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
        />
      </div>
      <div>
        <label className="block text-[11px] text-emerald-400 mb-1">Fase Verde (seg)</label>
        <input
          type="number"
          min={1}
          max={999}
          value={zone.greenSeconds}
          onChange={(e) => onUpdate({ greenSeconds: Math.max(1, Number(e.target.value) || 1) })}
          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
        />
      </div>
      <div>
        <label className="block text-[11px] text-amber-400 mb-1">Fase Amarilla (seg)</label>
        <input
          type="number"
          min={1}
          max={999}
          value={zone.yellowSeconds}
          onChange={(e) => onUpdate({ yellowSeconds: Math.max(1, Number(e.target.value) || 1) })}
          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
        />
      </div>
    </div>
    <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
      <input
        type="checkbox"
        checked={zone.showCountdown}
        onChange={(e) => onUpdate({ showCountdown: e.target.checked })}
        className="rounded border-slate-600 bg-[#111827] accent-sky-500"
      />
      Mostrar cuenta regresiva de la fase
    </label>
    {zone.showCountdown && (
      <div className="space-y-3">
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">
            Alto del número ({zone.countdownSize ?? zone.height}px de {zone.height}px)
          </label>
          <input
            type="range"
            min={8}
            max={Math.max(8, zone.height)}
            value={zone.countdownSize ?? zone.height}
            onChange={(e) => onUpdate({ countdownSize: Number(e.target.value) })}
            className="w-full accent-sky-500"
          />
        </div>
        <div>
          <span className="block text-[11px] text-slate-400 mb-1.5">Tipo de letra del contador</span>
          <div className="flex flex-wrap gap-1.5">
            {COUNTDOWN_FONT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdate({ countdownStyle: opt.id })}
                className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors ${
                  (zone.countdownStyle ?? 'seven') === opt.id
                    ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                    : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        {(zone.countdownStyle ?? 'seven') === 'seven' && (
          <div>
            <span className="block text-[11px] text-slate-400 mb-1.5">Grosor del trazo (7 segmentos)</span>
            <div className="flex gap-2">
              {(['thin', 'normal', 'thick'] as const).map((th) => (
                <button
                  key={th}
                  type="button"
                  onClick={() => onUpdate({ countdownThickness: th })}
                  className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors ${
                    (zone.countdownThickness ?? 'normal') === th
                      ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                      : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {th === 'thin' ? 'Fino' : th === 'thick' ? 'Grueso' : 'Normal'}
                </button>
              ))}
            </div>
          </div>
        )}
        <div>
          <span className="block text-[11px] text-slate-400 mb-1.5">Formato del valor</span>
          <div className="flex gap-2">
            {(['seconds', 'mm:ss'] as const).map((fm) => (
              <button
                key={fm}
                type="button"
                onClick={() => onUpdate({ countdownFormat: fm })}
                className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors ${
                  (zone.countdownFormat ?? 'seconds') === fm
                    ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                    : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
                }`}
              >
                {fm === 'seconds' ? 'Segundos (05)' : 'Min:Seg (00:05)'}
              </button>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          El número toma el color de la fase activa (rojo/ámbar/verde), como un semáforo real.
        </p>
      </div>
    )}
    <div className="space-y-2">
      <span className="block text-[11px] text-slate-400">Figura por fase (módulo 6)</span>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {([
          { key: 'signalRed', label: 'Rojo', color: SEMAPHORE_COLORS.red, value: zone.signalRed ?? SEMAPHORE_SIGNAL_DEFAULT.red },
          { key: 'signalYellow', label: 'Ámbar', color: SEMAPHORE_COLORS.yellow, value: zone.signalYellow ?? SEMAPHORE_SIGNAL_DEFAULT.yellow },
          { key: 'signalGreen', label: 'Verde', color: SEMAPHORE_COLORS.green, value: zone.signalGreen ?? SEMAPHORE_SIGNAL_DEFAULT.green },
        ] as const).map((item) => (
          <div key={item.key}>
            <label className="block text-[11px] mb-1" style={{ color: item.color }}>
              {item.label}
            </label>
            <select
              value={item.value}
              onChange={(e) => onUpdate({ [item.key]: e.target.value } as Partial<SemaphoreZoneConfig>)}
              className="w-full px-2.5 py-1.5 text-xs bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
            >
              {SIGNAL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onUpdate({ signalRed: 'ped_stop', signalYellow: 'warning', signalGreen: 'ped_walk', pedRunLastSeconds: 0 })}
          className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60 transition-colors"
        >
          Set peatonal
          <span className="text-slate-500 ml-1.5">rojo = parado · verde = caminando</span>
        </button>
        <button
          type="button"
          onClick={() => onUpdate({ signalRed: 'ped_stop', signalYellow: 'warning', signalGreen: 'ped_walk', pedRunLastSeconds: 5 })}
          className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-amber-500/50 bg-amber-500/10 text-amber-200 hover:border-amber-400 transition-colors"
        >
          Peatonal camina → corre
          <span className="text-amber-300/70 ml-1.5">corre últimos 5 s</span>
        </button>
        <button
          type="button"
          onClick={() => onUpdate({ signalRed: 'face_angry', signalYellow: 'warning', signalGreen: 'face_happy' })}
          className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60 transition-colors"
        >
          Set caritas
          <span className="text-slate-500 ml-1.5">rojo = enojada · verde = feliz</span>
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5 items-center">
        <span className="text-[11px] text-slate-400 mr-1">Correr antes de cambiar:</span>
        {[0, 3, 5, 8].map((sec) => (
          <button
            key={sec}
            type="button"
            onClick={() => onUpdate({ pedRunLastSeconds: sec })}
            className={`px-2.5 py-1 text-[11px] rounded-lg border transition-colors ${
              (zone.pedRunLastSeconds ?? 0) === sec
                ? 'border-amber-500 bg-amber-500/15 text-amber-200'
                : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
            }`}
          >
            {sec === 0 ? 'No' : `${sec} s`}
          </button>
        ))}
      </div>
    </div>
    <div className="space-y-3">
      <span className="block text-[11px] text-slate-400">Orientación, forma, puntito y efectos</span>
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'auto', label: 'Orientación auto' },
            { id: 'horizontal', label: 'Horizontal' },
            { id: 'vertical', label: 'Vertical' },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => {
              if (opt.id === 'vertical') {
                const nextW = Math.min(screenWidth, screenHeight);
                const nextH = Math.max(screenWidth, screenHeight);
                if (onChangeScreenSize && (nextW !== screenWidth || nextH !== screenHeight)) {
                  onChangeScreenSize(nextW, nextH);
                }
                onUpdate({ orientation: 'vertical', x: 0, y: 0, width: nextW, height: nextH, countdownSize: nextH });
              } else if (opt.id === 'horizontal') {
                const nextW = Math.max(screenWidth, screenHeight);
                const nextH = Math.min(screenWidth, screenHeight);
                if (onChangeScreenSize && (nextW !== screenWidth || nextH !== screenHeight)) {
                  onChangeScreenSize(nextW, nextH);
                }
                onUpdate({ orientation: 'horizontal', x: 0, y: 0, width: nextW, height: nextH, countdownSize: nextH });
              } else {
                onUpdate({ orientation: 'auto', x: 0, y: 0, width: screenWidth, height: screenHeight, countdownSize: screenHeight });
              }
            }}
            className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors ${
              (zone.orientation ?? 'auto') === opt.id
                ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'three', label: '3 focos (R / A / V)' },
            { id: 'unified_rounded', label: '3 focos unidos (curvos)' },
            { id: 'center_only', label: 'Solo foco central' },
          ] as Array<{ id: SemaphoreLampLayout; label: string }>
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onUpdate({ lampLayout: opt.id })}
            className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors ${
              (zone.lampLayout ?? 'three') === opt.id
                ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'circle', label: 'Círculo' },
            { id: 'square', label: 'Cuadrado 32×32' },
            { id: 'rounded', label: 'Cuadrado redondeado' },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onUpdate({ lampShape: opt.id })}
            className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors ${
              (zone.lampShape ?? 'circle') === opt.id
                ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
        <input
          type="checkbox"
          checked={Boolean(zone.offCenterDot)}
          onChange={(e) => onUpdate({ offCenterDot: e.target.checked })}
          className="rounded border-slate-600 bg-[#111827] accent-sky-500"
        />
        Dejar puntito central de su color cuando estén apagadas
      </label>
      <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
        <input
          type="checkbox"
          checked={Boolean(zone.lampFaces)}
          onChange={(e) => onUpdate({ lampFaces: e.target.checked })}
          className="rounded border-slate-600 bg-[#111827] accent-sky-500"
        />
        Caritas simples dentro de los focos (enojada en rojo · feliz en verde)
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Efecto de entrada</label>
          <select
            value={zone.entryEffect ?? 'immediate'}
            onChange={(e) => onUpdate({ entryEffect: e.target.value as TextEffectType })}
            className="w-full px-2.5 py-1.5 text-xs bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
          >
            {EFFECT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Efecto de salida</label>
          <select
            value={zone.exitEffect ?? 'immediate'}
            onChange={(e) => onUpdate({ exitEffect: e.target.value as TextEffectType })}
            className="w-full px-2.5 py-1.5 text-xs bg-[#111827] border border-slate-700 rounded-lg text-slate-100"
          >
            {EFFECT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">
            Tiempo de efecto ({zone.effectDurationMs ?? 500} ms)
          </label>
          <input
            type="range"
            min={150}
            max={1200}
            step={50}
            value={zone.effectDurationMs ?? 500}
            onChange={(e) => onUpdate({ effectDurationMs: Number(e.target.value) })}
            className="w-full accent-sky-500 mt-1.5"
          />
        </div>
      </div>
    </div>
    <div className="space-y-2">
      <span className="block text-[11px] text-slate-400">Color de las lámparas</span>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {([
          { key: 'redColor', label: 'Rojo', def: SEMAPHORE_COLORS.red },
          { key: 'amberColor', label: 'Ámbar', def: SEMAPHORE_COLORS.yellow },
          { key: 'greenColor', label: 'Verde', def: SEMAPHORE_COLORS.green },
        ] as const).map((item) => (
          <label key={item.key} className="flex items-center gap-2 text-[11px] text-slate-300">
            <input
              type="color"
              value={zone[item.key] ?? item.def}
              onChange={(e) => onUpdate({ [item.key]: e.target.value } as Partial<SemaphoreZoneConfig>)}
              className="w-8 h-8 rounded border border-slate-700 bg-[#0B0F17] cursor-pointer"
            />
            {item.label}
          </label>
        ))}
      </div>
    </div>
  </div>
);

const NumberColorPicker: React.FC<{ color: string; onChange: (color: string) => void }> = ({
  color,
  onChange,
}) => (
  <div className="flex items-center gap-1.5">
    <span className="text-[11px] text-slate-400 mr-1">Color LED:</span>
    {COLOR_SWATCHES.map((swatch) => (
      <button
        key={swatch}
        type="button"
        onClick={() => onChange(swatch)}
        className={`w-5 h-5 rounded-full border ${
          color.toUpperCase() === swatch ? 'border-white' : 'border-slate-700'
        }`}
        style={{ backgroundColor: swatch }}
        aria-label={`Color ${swatch}`}
      />
    ))}
    <input
      type="color"
      value={color}
      onChange={(e) => onChange(e.target.value)}
      className="w-6 h-6 rounded border border-slate-700 bg-transparent cursor-pointer ml-1"
    />
  </div>
);
