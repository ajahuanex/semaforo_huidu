import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CircleDot,
  CornerUpLeft,
  CornerUpRight,
  Footprints,
  Octagon,
  PersonStanding,
  Plus,
  Radio,
  RotateCcw,
  Send,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { MatrixProgram, MatrixZone, SemaphoreSignal, SemaphoreZoneConfig } from '../types/huidu';
import {
  SEMAPHORE_COLORS,
  SEMAPHORE_SIGNAL_DEFAULT,
  semaphoreLampColor,
  semaphoreState,
  sevenSegmentSegments,
} from '../lib/hd2020Render';

interface SemaphoreStudioProps {
  screenWidth: number;
  screenHeight: number;
  program: MatrixProgram;
  onAddZone: (type: 'semaphore') => void;
  onUpdateZone: (id: string, patch: Partial<MatrixZone>) => void;
  onDeleteZone: (id: string) => void;
  onSendProgram: () => void;
  isSending: boolean;
  isLive: boolean;
  onToggleLive: () => void;
}

const LAMP_ORDER: Array<{ key: 'red' | 'yellow' | 'green'; label: string }> = [
  { key: 'red', label: 'Rojo' },
  { key: 'yellow', label: 'Ámbar' },
  { key: 'green', label: 'Verde' },
];

const PRESETS: Array<{ label: string; red: number; green: number; yellow: number }> = [
  { label: 'Estándar', red: 25, green: 20, yellow: 5 },
  { label: 'Peatonal', red: 40, green: 15, yellow: 3 },
  { label: 'Rápido', red: 10, green: 8, yellow: 2 },
];

const PHASE_LABEL: Record<'red' | 'green' | 'yellow', string> = {
  red: 'Rojo',
  green: 'Verde',
  yellow: 'Ámbar',
};

/** Opciones de figura del módulo 6 por fase. */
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
  { value: 'ped_stop', label: 'Peatón parado' },
];

/** Icono lucide correspondiente a cada figura (para la previsualización). */
const SIGNAL_ICON: Record<SemaphoreSignal, React.ComponentType<React.SVGProps<SVGSVGElement>>> = {
  none: () => null,
  stop: Octagon,
  cross: X,
  warning: TriangleAlert,
  arrow_left: ArrowLeft,
  arrow_right: ArrowRight,
  arrow_up: ArrowUp,
  arrow_down: ArrowDown,
  turn_left: CornerUpLeft,
  turn_right: CornerUpRight,
  ped_walk: Footprints,
  ped_stop: PersonStanding,
};

/** Posición relativa de cada segmento ('a'..'g') dentro de un dígito. */
const SEVENSEG_POS: Record<string, React.CSSProperties> = {
  a: { top: 0, left: '12%', width: '76%', height: '15%' },
  b: { top: '8%', right: 0, width: '15%', height: '40%' },
  c: { bottom: '8%', right: 0, width: '15%', height: '40%' },
  d: { bottom: 0, left: '12%', width: '76%', height: '15%' },
  e: { bottom: '8%', left: 0, width: '15%', height: '40%' },
  f: { top: '8%', left: 0, width: '15%', height: '40%' },
  g: { top: '42.5%', left: '12%', width: '76%', height: '15%' },
};

/** Número en estilo display de 7 segmentos (previsualización). El color es el de
 *  la fase activa para imitar un semáforo real. */
const SevenSegmentNumber: React.FC<{ text: string; color: string; height: number }> = ({
  text,
  color,
  height,
}) => (
  <div className="flex items-center gap-1">
    {text.split('').map((ch, i) => {
      if (ch === ':') {
        const dot = height * 0.12;
        return (
          <div key={i} className="relative" style={{ height, width: height * 0.3 }}>
            <div
              className="absolute rounded-full"
              style={{ top: '30%', left: '50%', width: dot, height: dot, transform: 'translateX(-50%)', backgroundColor: color }}
            />
            <div
              className="absolute rounded-full"
              style={{ top: '60%', left: '50%', width: dot, height: dot, transform: 'translateX(-50%)', backgroundColor: color }}
            />
          </div>
        );
      }
      const lit = new Set(sevenSegmentSegments(ch));
      return (
        <div key={i} className="relative" style={{ height, width: height * 0.58 }}>
          {(['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const).map((seg) => {
            const isOn = lit.has(seg);
            // El '1' solo usa las barras derechas (b, c); se centran para que no
            // se vea más pequeño y descompensado que el resto de dígitos.
            const pos =
              ch === '1' && seg === 'b'
                ? { top: '8%', left: '42.5%', width: '15%', height: '40%' }
                : ch === '1' && seg === 'c'
                  ? { bottom: '8%', left: '42.5%', width: '15%', height: '40%' }
                  : SEVENSEG_POS[seg];
            return (
              <div
                key={seg}
                className="absolute rounded-[1px] transition-colors duration-200"
                style={{
                  ...pos,
                  backgroundColor: isOn ? color : '#1B212C',
                  boxShadow: isOn ? `0 0 6px ${color}aa` : 'none',
                }}
              />
            );
          })}
        </div>
      );
    })}
  </div>
);

export const SemaphoreStudio: React.FC<SemaphoreStudioProps> = ({
  screenWidth,
  screenHeight,
  program,
  onAddZone,
  onUpdateZone,
  onDeleteZone,
  onSendProgram,
  isSending,
  isLive,
  onToggleLive,
}) => {
  const zone = program.zones.find((z): z is SemaphoreZoneConfig => z.type === 'semaphore');

  const [nowMs, setNowMs] = useState(() => Date.now());
  const cycleStartRef = useRef<number>(Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 200);
    return () => window.clearInterval(id);
  }, []);

  const elapsedSec = Math.max(0, (nowMs - cycleStartRef.current) / 1000);
  const state = zone ? semaphoreState(zone, elapsedSec) : { phase: 'red' as const, remaining: 0 };

  const resetCycle = () => {
    cycleStartRef.current = Date.now();
    setNowMs(Date.now());
  };

  const update = (patch: Partial<SemaphoreZoneConfig>) => {
    if (zone) onUpdateZone(zone.id, patch);
  };

  const redColor = zone ? semaphoreLampColor(zone, 'red') : SEMAPHORE_COLORS.red;
  const amberColor = zone ? semaphoreLampColor(zone, 'yellow') : SEMAPHORE_COLORS.yellow;
  const greenColor = zone ? semaphoreLampColor(zone, 'green') : SEMAPHORE_COLORS.green;
  const phaseColor =
    state.phase === 'red' ? redColor : state.phase === 'green' ? greenColor : amberColor;

  const total = zone ? zone.redSeconds + zone.greenSeconds + zone.yellowSeconds : 1;
  const cyclePos = zone ? (elapsedSec % total) / total : 0;

  // Texto y alto del contador para la previsualización (refleja el tamaño real).
  const remainingInt = Math.ceil(state.remaining);
  const cdFormat = zone?.countdownFormat ?? 'seconds';
  const cdText =
    cdFormat === 'mm:ss'
      ? `${String(Math.floor(remainingInt / 60)).padStart(2, '0')}:${String(remainingInt % 60).padStart(2, '0')}`
      : String(remainingInt).padStart(2, '0');
  const cdPreviewH = zone
    ? Math.max(14, Math.min(46, 46 * ((zone.countdownSize ?? zone.height) / Math.max(1, zone.height))))
    : 24;

  // Figura del módulo 6 según la fase activa.
  const activeSignal: SemaphoreSignal = zone
    ? state.phase === 'green'
      ? zone.signalGreen ?? SEMAPHORE_SIGNAL_DEFAULT.green
      : state.phase === 'red'
        ? zone.signalRed ?? SEMAPHORE_SIGNAL_DEFAULT.red
        : zone.signalYellow ?? SEMAPHORE_SIGNAL_DEFAULT.yellow
    : 'stop';
  const ActiveSignalIcon = SIGNAL_ICON[activeSignal];

  const lampColorSwatches: Array<{ key: 'redColor' | 'amberColor' | 'greenColor'; label: string; def: string }> = [
    { key: 'redColor', label: 'Rojo', def: SEMAPHORE_COLORS.red },
    { key: 'amberColor', label: 'Ámbar', def: SEMAPHORE_COLORS.yellow },
    { key: 'greenColor', label: 'Verde', def: SEMAPHORE_COLORS.green },
  ];

  const signalSelectors: Array<{ key: 'signalRed' | 'signalYellow' | 'signalGreen'; label: string; color: string; value: SemaphoreSignal }> = zone
    ? [
        { key: 'signalRed', label: 'Rojo', color: redColor, value: zone.signalRed ?? SEMAPHORE_SIGNAL_DEFAULT.red },
        { key: 'signalYellow', label: 'Ámbar', color: amberColor, value: zone.signalYellow ?? SEMAPHORE_SIGNAL_DEFAULT.yellow },
        { key: 'signalGreen', label: 'Verde', color: greenColor, value: zone.signalGreen ?? SEMAPHORE_SIGNAL_DEFAULT.green },
      ]
    : [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100 inline-flex items-center gap-2">
              <CircleDot className="w-4 h-4 text-amber-400" />
              Estudio de Semáforo
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Ciclo continuo <span className="text-rose-400">Rojo</span> →{' '}
              <span className="text-emerald-400">Verde</span> →{' '}
              <span className="text-amber-400">Ámbar</span>. El ciclo arranca al iniciar la
              transmisión en vivo; requiere reenvío periódico para animarse en el panel.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetCycle}
              disabled={!zone}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-slate-500 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reiniciar ciclo
            </button>
            <button
              type="button"
              onClick={onToggleLive}
              disabled={!zone}
              className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap disabled:opacity-40 ${
                isLive
                  ? 'border-rose-500 bg-rose-500/15 text-rose-300'
                  : 'border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-slate-500'
              }`}
              title="Reenvía el programa cada segundo para animar el semáforo en el panel"
            >
              <Radio className={`w-3.5 h-3.5 ${isLive ? 'animate-pulse' : ''}`} />
              {isLive ? 'Detener en vivo' : 'Transmitir en vivo'}
            </button>
            <button
              type="button"
              onClick={onSendProgram}
              disabled={isSending || !zone}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              {isSending ? 'Enviando...' : 'Enviar al Panel'}
            </button>
          </div>
        </div>
      </div>

      {!zone ? (
        <div className="bg-[#111827] border border-dashed border-slate-700 rounded-xl p-10 flex flex-col items-center text-center gap-3">
          <CircleDot className="w-8 h-8 text-slate-500" />
          <p className="text-sm text-slate-200 font-medium">
            El programa «{program.name}» no tiene un semáforo.
          </p>
          <p className="text-xs text-slate-400 max-w-md">
            Añade una zona de semáforo para configurar los tiempos de cada fase y su cuenta
            regresiva. Después podrás enviarlo al panel desde esta pestaña.
          </p>
          <button
            type="button"
            onClick={() => onAddZone('semaphore')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Crear semáforo
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Live lamp visualization */}
          <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col items-center gap-5">
            {/* Rejilla del panel: 6 módulos de 32×32 (3 focos + contador + figura) */}
            <div className="w-full bg-[#07090D] border-4 border-[#1D2432] rounded-2xl p-3">
              <div className="flex gap-1.5 h-16">
                {LAMP_ORDER.map((lamp) => {
                  const active = lamp.key === state.phase;
                  const on = semaphoreLampColor(zone, lamp.key);
                  return (
                    <div key={lamp.key} className="flex-1 flex items-center justify-center">
                      <div
                        className="w-10 h-10 rounded-full border transition-all duration-200"
                        style={{
                          backgroundColor: active ? on : '#161B24',
                          borderColor: active ? on : '#232B38',
                          boxShadow: active ? `0 0 18px ${on}aa` : 'none',
                        }}
                        aria-label={lamp.label}
                      />
                    </div>
                  );
                })}
                <div className="flex-[2] flex items-center justify-center border-l border-slate-800">
                  {zone.showCountdown ? (
                    (zone.countdownStyle ?? 'seven') === 'solid' ? (
                      <span
                        className="font-mono font-bold tabular-nums leading-none"
                        style={{ color: phaseColor, fontSize: cdPreviewH }}
                      >
                        {cdText}
                      </span>
                    ) : (
                      <SevenSegmentNumber text={cdText} color={phaseColor} height={cdPreviewH} />
                    )
                  ) : (
                    <span className="text-[10px] text-slate-600">contador off</span>
                  )}
                </div>
                <div className="flex-1 flex items-center justify-center border-l border-slate-800">
                  <ActiveSignalIcon className="w-7 h-7" color={phaseColor} />
                </div>
              </div>
            </div>

            <div className="text-center">
              <p className="text-[11px] uppercase tracking-wider text-slate-500">Fase activa</p>
              <p
                className="text-2xl font-bold tabular-nums"
                style={{ color: phaseColor }}
              >
                {PHASE_LABEL[state.phase]}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                6 módulos de 32×32 · focos + contador + figura
              </p>
            </div>

            {/* Cycle timeline */}
            <div className="w-full">
              <div className="flex h-3 w-full rounded-full overflow-hidden border border-slate-800">
                <div
                  className="h-full"
                  style={{ width: `${(zone.redSeconds / total) * 100}%`, backgroundColor: redColor }}
                />
                <div
                  className="h-full"
                  style={{ width: `${(zone.greenSeconds / total) * 100}%`, backgroundColor: greenColor }}
                />
                <div
                  className="h-full"
                  style={{ width: `${(zone.yellowSeconds / total) * 100}%`, backgroundColor: amberColor }}
                />
              </div>
              <div className="relative h-2 mt-0.5">
                <div
                  className="absolute top-0 w-0.5 h-2 bg-slate-100"
                  style={{ left: `${cyclePos * 100}%` }}
                />
              </div>
              <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-500 mt-1">
                <span>{zone.redSeconds}s R</span>
                <span>{zone.greenSeconds}s V</span>
                <span>{zone.yellowSeconds}s A</span>
              </div>
            </div>
          </div>

          {/* Configuration */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">Tiempos del semáforo</span>
                <button
                  type="button"
                  onClick={() => onDeleteZone(zone.id)}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-rose-400 transition-colors"
                  title="Quitar la zona de semáforo del programa"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Eliminar
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-rose-400 mb-1">Fase Roja (seg)</label>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={zone.redSeconds}
                    onChange={(e) => update({ redSeconds: Math.max(1, Number(e.target.value) || 1) })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-emerald-400 mb-1">Fase Verde (seg)</label>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={zone.greenSeconds}
                    onChange={(e) =>
                      update({ greenSeconds: Math.max(1, Number(e.target.value) || 1) })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-amber-400 mb-1">Fase Ámbar (seg)</label>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={zone.yellowSeconds}
                    onChange={(e) =>
                      update({ yellowSeconds: Math.max(1, Number(e.target.value) || 1) })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <div>
                <span className="block text-[11px] text-slate-400 mb-1.5">Plantillas rápidas</span>
                <div className="flex flex-wrap gap-2">
                  {PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        update({
                          redSeconds: preset.red,
                          greenSeconds: preset.green,
                          yellowSeconds: preset.yellow,
                        })
                      }
                      className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60 transition-colors"
                    >
                      {preset.label}
                      <span className="text-slate-500 ml-1.5 font-mono tabular-nums">
                        {preset.red}/{preset.green}/{preset.yellow}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={zone.showCountdown}
                  onChange={(e) => update({ showCountdown: e.target.checked })}
                  className="rounded border-slate-600 bg-[#0B0F17] accent-sky-500"
                />
                Mostrar cuenta regresiva de la fase en el panel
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
                      onChange={(e) => update({ countdownSize: Number(e.target.value) })}
                      className="w-full accent-sky-500"
                    />
                    <p className="text-[10px] text-slate-500 mt-1">
                      Por defecto ocupa la altura máxima del panel; el ancho disponible puede
                      reducirlo en formatos largos.
                    </p>
                  </div>

                  <div>
                    <span className="block text-[11px] text-slate-400 mb-1.5">Estilo del número</span>
                    <div className="flex gap-2">
                      {(['seven', 'solid'] as const).map((style) => (
                        <button
                          key={style}
                          type="button"
                          onClick={() => update({ countdownStyle: style })}
                          className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors ${
                            (zone.countdownStyle ?? 'seven') === style
                              ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                              : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          {style === 'seven' ? '7 segmentos' : 'Sólido'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="block text-[11px] text-slate-400 mb-1.5">Grosor del trazo</span>
                    <div className="flex gap-2">
                      {(['thin', 'normal', 'thick'] as const).map((th) => (
                        <button
                          key={th}
                          type="button"
                          onClick={() => update({ countdownThickness: th })}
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

                  <div>
                    <span className="block text-[11px] text-slate-400 mb-1.5">Formato del valor</span>
                    <div className="flex gap-2">
                      {(['seconds', 'mm:ss'] as const).map((fm) => (
                        <button
                          key={fm}
                          type="button"
                          onClick={() => update({ countdownFormat: fm })}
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
                    El número toma el color de la fase activa (rojo/ámbar/verde), como un semáforo
                    real.
                  </p>
                </div>
              )}

              <div className="space-y-2 pt-1 border-t border-slate-800">
                <span className="block text-[11px] text-slate-400">Figura por fase (módulo 6)</span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {signalSelectors.map((item) => (
                    <div key={item.key}>
                      <label className="block text-[11px] mb-1" style={{ color: item.color }}>
                        {item.label}
                      </label>
                      <select
                        value={item.value}
                        onChange={(e) =>
                          update({ [item.key]: e.target.value } as Partial<SemaphoreZoneConfig>)
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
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
                <button
                  type="button"
                  onClick={() =>
                    update({ signalRed: 'ped_stop', signalYellow: 'warning', signalGreen: 'ped_walk' })
                  }
                  className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60 transition-colors"
                >
                  Set peatonal
                  <span className="text-slate-500 ml-1.5">rojo = parado · verde = caminando</span>
                </button>
              </div>

              <div className="space-y-2 pt-1 border-t border-slate-800">
                <span className="block text-[11px] text-slate-400">Color de las lámparas</span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {lampColorSwatches.map((item) => (
                    <label key={item.key} className="flex items-center gap-2 text-[11px] text-slate-300">
                      <input
                        type="color"
                        value={zone[item.key] ?? item.def}
                        onChange={(e) =>
                          update({ [item.key]: e.target.value } as Partial<SemaphoreZoneConfig>)
                        }
                        className="w-8 h-8 rounded border border-slate-700 bg-[#0B0F17] cursor-pointer"
                      />
                      {item.label}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
              <span className="text-xs font-semibold text-slate-200">
                Posición en la matriz ({screenWidth} × {screenHeight})
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">X (px)</label>
                  <input
                    type="number"
                    min={0}
                    max={screenWidth - 8}
                    value={zone.x}
                    onChange={(e) => update({ x: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Y (px)</label>
                  <input
                    type="number"
                    min={0}
                    max={screenHeight - 8}
                    value={zone.y}
                    onChange={(e) => update({ y: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Ancho</label>
                  <input
                    type="number"
                    min={8}
                    max={screenWidth}
                    value={zone.width}
                    onChange={(e) => update({ width: Math.max(8, Number(e.target.value) || 16) })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Alto</label>
                  <input
                    type="number"
                    min={8}
                    max={screenHeight}
                    value={zone.height}
                    onChange={(e) => update({ height: Math.max(8, Number(e.target.value) || 16) })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Un ancho mayor que el alto coloca las 3 lámparas en horizontal; en caso contrario, en
                vertical.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
