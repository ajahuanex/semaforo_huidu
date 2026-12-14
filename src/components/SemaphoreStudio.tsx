import React, { useEffect, useRef, useState } from 'react';
import {
  Angry,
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
  Smile,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import type {
  MatrixProgram,
  MatrixZone,
  SemaphoreLampLayout,
  SemaphoreSignal,
  SemaphoreZoneConfig,
  TextEffectType,
} from '../types/huidu';
import {
  COUNTDOWN_FONT_OPTIONS,
  SEMAPHORE_COLORS,
  SEMAPHORE_SIGNAL_DEFAULT,
  countdownFontCss,
  easeOutBounce,
  isSemaphoreVertical,
  resolveSemaphoreSignal,
  semaphoreLampColor,
  semaphoreState,
  semaphoreTransitionSec,
  sevenSegmentSegments,
} from '../lib/hd2020Render';

interface SemaphoreStudioProps {
  screenWidth: number;
  screenHeight: number;
  program: MatrixProgram;
  onChangeScreenSize?: (width: number, height: number) => void;
  onUpdateProgram: (patch: Partial<MatrixProgram>) => void;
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
  { value: 'ped_run', label: 'Peatón corriendo' },
  { value: 'ped_stop', label: 'Peatón parado' },
  { value: 'face_angry', label: 'Carita enojada' },
  { value: 'face_happy', label: 'Carita feliz' },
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
  ped_run: Footprints,
  ped_stop: PersonStanding,
  face_angry: Angry,
  face_happy: Smile,
};

/** Opciones de efecto de entrada / salida del semáforo (§7.7). */
const TRANSITION_EFFECT_OPTIONS: Array<{ value: TextEffectType; label: string }> = [
  { value: 'immediate', label: 'Sin efecto (inmediato)' },
  { value: 'open_middle', label: 'Aparecer desde el centro' },
  { value: 'close_middle', label: 'Cerrar hacia el centro' },
  { value: 'open_vertical', label: 'Abrir vertical desde el centro' },
  { value: 'bounce_top', label: 'Rebotar desde arriba' },
  { value: 'scroll_left', label: 'Desplazar ←' },
  { value: 'scroll_right', label: 'Desplazar →' },
  { value: 'scroll_up', label: 'Desplazar ↑' },
  { value: 'scroll_down', label: 'Desplazar ↓' },
  { value: 'laser', label: 'Barrido láser' },
  { value: 'blink', label: 'Parpadeo' },
];

/** Posición relativa de cada segmento ('a'..'g') dentro de un dígito,
 *  conectando las esquinas sin vacíos innecesarios. */
const SEVENSEG_POS: Record<string, React.CSSProperties> = {
  a: { top: 0, left: 0, width: '100%', height: '15%' },
  b: { top: 0, right: 0, width: '16%', height: '57.5%' },
  c: { bottom: 0, right: 0, width: '16%', height: '57.5%' },
  d: { bottom: 0, left: 0, width: '100%', height: '15%' },
  e: { bottom: 0, left: 0, width: '16%', height: '57.5%' },
  f: { top: 0, left: 0, width: '16%', height: '57.5%' },
  g: { top: '42.5%', left: 0, width: '100%', height: '15%' },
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
                ? { top: 0, left: '42%', width: '16%', height: '57.5%' }
                : ch === '1' && seg === 'c'
                  ? { bottom: 0, left: '42%', width: '16%', height: '57.5%' }
                  : SEVENSEG_POS[seg];
            return (
              <div
                key={seg}
                className="absolute transition-colors duration-200"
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

const LampFaceSvg: React.FC<{ phaseKey: 'red' | 'green' | 'yellow' }> = ({ phaseKey }) => (
  <svg viewBox="0 0 32 32" className="w-4/5 h-4/5" fill="none" stroke="#000000" strokeWidth="1.7" strokeLinecap="round">
    {phaseKey === 'red' ? (
      <>
        <path d="M8 9 L13 12" />
        <path d="M24 9 L19 12" />
        <circle cx="11" cy="14.5" r="1.2" fill="#000000" stroke="none" />
        <circle cx="21" cy="14.5" r="1.2" fill="#000000" stroke="none" />
        <path d="M10 23 Q16 18.5 22 23" />
      </>
    ) : phaseKey === 'green' ? (
      <>
        <path d="M11 9.5 L11 13.5" />
        <path d="M21 9.5 L21 13.5" />
        <path d="M9.5 19 Q16 24 22.5 19" />
      </>
    ) : (
      <>
        <path d="M11 10 L11 14" />
        <path d="M21 10 L21 14" />
        <path d="M10 21 L22 21" />
      </>
    )}
  </svg>
);

export const SemaphoreStudio: React.FC<SemaphoreStudioProps> = ({
  screenWidth,
  screenHeight,
  program,
  onChangeScreenSize,
  onUpdateProgram,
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
    const id = window.setInterval(() => setNowMs(Date.now()), 50);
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
  const isVertical = zone ? isSemaphoreVertical(zone) : false;

  // Congela el contador en el máximo al entrar y en "01" al salir.
  const entryEff = zone?.entryEffect ?? 'immediate';
  const exitEff = zone?.exitEffect ?? 'immediate';
  const curPhaseDur = zone
    ? Math.max(1, state.phase === 'red' ? zone.redSeconds : state.phase === 'green' ? zone.greenSeconds : zone.yellowSeconds)
    : 1;
  const curPhaseElapsed = Math.max(0, curPhaseDur - state.remaining);
  const curTransIn = zone ? semaphoreTransitionSec(zone, curPhaseDur, entryEff) : 0.5;
  const curTransOut = zone ? semaphoreTransitionSec(zone, curPhaseDur, exitEff) : 0.5;
  const inEntryPreview = entryEff !== 'immediate' && curPhaseElapsed < curTransIn;
  const inExitPreview = !inEntryPreview && exitEff !== 'immediate' && state.remaining < curTransOut;
  const curTransSec = inEntryPreview ? curTransIn : curTransOut;

  // Texto y alto del contador para la previsualización (refleja el tamaño real).
  const remainingInt = inEntryPreview ? curPhaseDur : inExitPreview ? 1 : Math.ceil(state.remaining);
  const cdFormat = zone?.countdownFormat ?? 'seconds';
  const cdText =
    cdFormat === 'mm:ss'
      ? `${String(Math.floor(remainingInt / 60)).padStart(2, '0')}:${String(remainingInt % 60).padStart(2, '0')}`
      : String(remainingInt).padStart(2, '0');
  const cdMaxPreview = isVertical ? 34 : 46;
  const cdPreviewH = zone
    ? Math.max(14, Math.min(cdMaxPreview, cdMaxPreview * ((zone.countdownSize ?? zone.height) / Math.max(1, zone.height))))
    : 24;

  // Figura del módulo 6 según la fase activa (incluye camina → corre al final del verde).
  const activeSignal: SemaphoreSignal = zone
    ? resolveSemaphoreSignal(zone, state.phase, remainingInt)
    : 'stop';
  const ActiveSignalIcon = SIGNAL_ICON[activeSignal];
  const walkStep = Math.floor(elapsedSec * 2) % 2;
  const runStep = Math.floor(elapsedSec * 6) % 2;

  // Estilo de transición de entrada/salida para la previsualización en vivo.
  const previewTransitionStyle = (() => {
    if (!zone) return {};
    if (entryEff === 'immediate' && exitEff === 'immediate') return {};
    let eff: TextEffectType = 'immediate';
    let dir: 'in' | 'out' = 'in';
    let progress = 1;
    if (inEntryPreview) {
      eff = entryEff;
      dir = 'in';
      progress = Math.max(0, Math.min(1, curPhaseElapsed / curTransSec));
    } else if (inExitPreview) {
      eff = exitEff;
      dir = 'out';
      progress = Math.max(0, Math.min(1, (curTransSec - state.remaining) / curTransSec));
    }
    if (eff === 'immediate') return {};
    if (eff === 'blink') {
      const t = dir === 'in' ? curPhaseElapsed : state.remaining;
      return { opacity: Math.floor(t * 14) % 2 === 1 ? 0.1 : 1 };
    }
    if (eff === 'laser') {
      const pct = Math.round((dir === 'in' ? progress : 1 - progress) * 100);
      return { clipPath: dir === 'in' ? `inset(0 ${100 - pct}% 0 0)` : `inset(0 0 0 ${100 - pct}%)` };
    }
    if (eff === 'open_middle' || eff === 'close_middle') {
      const pct = Math.round((dir === 'in' ? progress : 1 - progress) * 75);
      return { clipPath: `circle(${pct}% at 50% 50%)` };
    }
    if (eff === 'open_vertical') {
      const openPct = Math.round((dir === 'in' ? progress : 1 - progress) * 50);
      const insetY = Math.max(0, 50 - openPct);
      return { clipPath: `inset(${insetY}% 0 ${insetY}% 0)` };
    }
    if (eff === 'bounce_top') {
      const pct = dir === 'in' ? -(1 - easeOutBounce(progress)) * 100 : -easeOutBounce(progress) * 100;
      return { transform: `translateY(${pct}%)` };
    }
    const factor = (dir === 'in' ? 1 - progress : -progress) * 100;
    if (eff === 'scroll_left') return { transform: `translateX(${factor}%)` };
    if (eff === 'scroll_right') return { transform: `translateX(${-factor}%)` };
    if (eff === 'scroll_up') return { transform: `translateY(${factor}%)` };
    if (eff === 'scroll_down') return { transform: `translateY(${-factor}%)` };
    return {};
  })();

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
            {/* Rejilla del panel: horizontal o vertical (3 focos + contador + figura) */}
            <div
              className={`${
                isVertical ? 'w-32 mx-auto' : 'w-full'
              } bg-[#07090D] border-4 border-[#1D2432] rounded-2xl p-3 overflow-hidden`}
              style={
                program.borderEnabled
                  ? { boxShadow: `inset 0 0 0 2px ${program.borderColor || '#FFFFFF'}` }
                  : undefined
              }
            >
              <div className={isVertical ? 'flex flex-col gap-2' : 'flex gap-1.5 h-16'}>
                {(() => {
                  const lampLayout = zone.lampLayout ?? 'three';
                  const shape = zone.lampShape ?? 'circle';
                  const shapeClass = isVertical
                    ? shape === 'square'
                      ? 'w-16 h-16 rounded-none border-0'
                      : shape === 'rounded'
                        ? 'w-16 h-16 rounded-lg border-0'
                        : 'w-16 h-16 rounded-full border'
                    : shape === 'square'
                      ? 'w-full h-full rounded-none border-0'
                      : shape === 'rounded'
                        ? 'w-full h-full rounded-lg border-0'
                        : 'w-11 h-11 rounded-full border';

                  if (lampLayout === 'unified_rounded') {
                    return (
                      <div className={isVertical ? 'flex flex-col' : 'flex-[3] flex'} style={previewTransitionStyle}>
                        <div
                          className={`relative flex items-center justify-center rounded-2xl transition-colors duration-150 ${
                            isVertical ? 'w-16 h-52 mx-auto' : 'w-full h-full'
                          }`}
                          style={{
                            backgroundColor: phaseColor,
                            boxShadow: `0 0 18px ${phaseColor}aa`,
                          }}
                          aria-label={PHASE_LABEL[state.phase]}
                        >
                          {zone.lampFaces && (
                            <div className="w-12 h-12 flex items-center justify-center">
                              <LampFaceSvg phaseKey={state.phase} />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  }

                  if (lampLayout === 'center_only') {
                    return (
                      <div className={isVertical ? 'flex flex-col gap-2' : 'flex-[3] flex gap-1.5'}>
                        <div className="flex-1" />
                        <div className="flex-1 flex items-center justify-center overflow-hidden">
                          <div
                            className={`relative flex items-center justify-center transition-colors duration-150 ${shapeClass}`}
                            style={{
                              ...previewTransitionStyle,
                              backgroundColor: phaseColor,
                              borderColor: phaseColor,
                              boxShadow: `0 0 18px ${phaseColor}aa`,
                            }}
                            aria-label={PHASE_LABEL[state.phase]}
                          >
                            {zone.lampFaces && <LampFaceSvg phaseKey={state.phase} />}
                          </div>
                        </div>
                        <div className="flex-1" />
                      </div>
                    );
                  }

                  return (
                    <div className={isVertical ? 'flex flex-col gap-2' : 'flex-[3] flex gap-1.5'}>
                      {LAMP_ORDER.map((lamp) => {
                        const active = lamp.key === state.phase;
                        const on = semaphoreLampColor(zone, lamp.key);
                        return (
                          <div key={lamp.key} className="flex-1 flex items-center justify-center overflow-hidden">
                            <div
                              className={`relative flex items-center justify-center transition-colors duration-150 ${shapeClass}`}
                              style={{
                                ...(active ? previewTransitionStyle : {}),
                                backgroundColor: active ? on : '#161B24',
                                borderColor: active ? on : '#232B38',
                                boxShadow: active ? `0 0 18px ${on}aa` : 'none',
                              }}
                              aria-label={lamp.label}
                            >
                              {!active && zone.offCenterDot && (
                                <span
                                  className="w-1 h-1 rounded-full"
                                  style={{ backgroundColor: on, boxShadow: `0 0 4px ${on}` }}
                                />
                              )}
                              {active && zone.lampFaces && <LampFaceSvg phaseKey={lamp.key} />}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
                <div
                  className={
                    isVertical
                      ? 'flex items-center justify-center border-t border-slate-800 pt-2'
                      : 'flex-[2] flex items-center justify-center border-l border-slate-800'
                  }
                >
                  {zone.showCountdown ? (
                    (zone.countdownStyle ?? 'seven') === 'seven' ? (
                      <SevenSegmentNumber
                        text={cdText}
                        color={phaseColor}
                        height={Math.min(isVertical ? 34 : 46, cdPreviewH)}
                      />
                    ) : (
                      <span
                        className="font-extrabold tabular-nums leading-none"
                        style={{
                          color: phaseColor,
                          fontSize: Math.min(isVertical ? 34 : 46, cdPreviewH * 0.92),
                          fontFamily:
                            zone.countdownStyle === 'matrix'
                              ? '"JetBrains Mono", "SF Mono", monospace'
                              : countdownFontCss(zone.countdownStyle),
                          letterSpacing: zone.countdownStyle === 'matrix' ? '0.06em' : '-0.03em',
                        }}
                      >
                        {cdText}
                      </span>
                    )
                  ) : (
                    <span className="text-[10px] text-slate-600">contador off</span>
                  )}
                </div>
                <div
                  className={
                    isVertical
                      ? 'flex items-center justify-center border-t border-slate-800 pt-2 h-16'
                      : 'flex-1 flex items-center justify-center border-l border-slate-800'
                  }
                >
                  {activeSignal === 'ped_run' ? (
                    <svg viewBox="0 0 32 32" className={isVertical ? 'w-12 h-12' : 'w-9 h-9'} fill="none" stroke={phaseColor} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="2" y1="11" x2="8" y2="11" strokeWidth="1.8" />
                      <line x1="1" y1="15" x2="7" y2="15" strokeWidth="1.8" />
                      <circle cx="20.5" cy="5.5" r="2.5" fill={phaseColor} stroke="none" />
                      <path d="M19.5 9 L15 17.5" />
                      {runStep === 0 ? (
                        <>
                          <path d="M18 11 L23 13.5 L25.5 10" />
                          <path d="M17.5 11.5 L12.5 14 L10.5 17" />
                          <path d="M15 17.5 L22 21 L20.5 27.5" />
                          <path d="M15 17.5 L10 23.5 L6.5 21.5" />
                        </>
                      ) : (
                        <>
                          <path d="M18 11 L13 13.5 L11.5 10.5" />
                          <path d="M17.5 11.5 L22.5 15 L25 13" />
                          <path d="M15 17.5 L19.5 24 L24.5 23.5" />
                          <path d="M15 17.5 L12 22 L12.5 28" />
                        </>
                      )}
                    </svg>
                  ) : activeSignal === 'ped_walk' ? (
                    <svg viewBox="0 0 32 32" className={isVertical ? 'w-12 h-12' : 'w-9 h-9'} fill="none" stroke={phaseColor} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="17" cy="5.5" r="2.6" fill={phaseColor} stroke="none" />
                      <path d="M16.5 9 L15 18" />
                      {walkStep === 0 ? (
                        <>
                          <path d="M16 11 L10.5 15.5" />
                          <path d="M16 11 L21.5 14" />
                          <path d="M15 18 L10 28" />
                          <path d="M15 18 L21.5 23.5 L23 28" />
                        </>
                      ) : (
                        <>
                          <path d="M16 11 L20.5 15.5" />
                          <path d="M16 11 L11 14" />
                          <path d="M15 18 L20.5 28" />
                          <path d="M15 18 L11 23 L9.5 27.5" />
                        </>
                      )}
                    </svg>
                  ) : (
                    <ActiveSignalIcon className={isVertical ? 'w-11 h-11' : 'w-7 h-7'} color={phaseColor} />
                  )}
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
                {isVertical ? 'Semáforo vertical · focos + contador + peatón' : '6 módulos de 32×32 · focos + contador + figura'}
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
                    <span className="block text-[11px] text-slate-400 mb-1.5">Tipo de letra del contador</span>
                    <div className="flex flex-wrap gap-1.5">
                      {COUNTDOWN_FONT_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => update({ countdownStyle: opt.id })}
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
                  )}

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
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      update({
                        signalRed: 'ped_stop',
                        signalYellow: 'warning',
                        signalGreen: 'ped_walk',
                        pedRunLastSeconds: 0,
                      })
                    }
                    className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60 transition-colors"
                  >
                    Set peatonal
                    <span className="text-slate-500 ml-1.5">rojo = parado · verde = caminando</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      update({
                        signalRed: 'ped_stop',
                        signalYellow: 'warning',
                        signalGreen: 'ped_walk',
                        pedRunLastSeconds: 5,
                      })
                    }
                    className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-amber-500/50 bg-amber-500/10 text-amber-200 hover:border-amber-400 transition-colors"
                  >
                    Peatonal camina → corre
                    <span className="text-amber-300/70 ml-1.5">corre últimos 5 s antes de cambiar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextW = screenWidth > screenHeight ? screenHeight : screenWidth;
                      const nextH = screenWidth > screenHeight ? screenWidth : screenHeight;
                      if (onChangeScreenSize && (nextW !== screenWidth || nextH !== screenHeight)) {
                        onChangeScreenSize(nextW, nextH);
                      }
                      update({
                        orientation: 'vertical',
                        x: 0,
                        y: 0,
                        width: nextW,
                        height: nextH,
                        countdownSize: nextH,
                        signalRed: 'ped_stop',
                        signalYellow: 'warning',
                        signalGreen: 'ped_walk',
                      });
                    }}
                    className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-emerald-500/50 bg-emerald-500/10 text-emerald-200 hover:border-emerald-400 transition-colors"
                  >
                    Vertical peatonal
                    <span className="text-emerald-300/70 ml-1.5">vertical + personita caminando en verde</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      update({ signalRed: 'face_angry', signalYellow: 'warning', signalGreen: 'face_happy' })
                    }
                    className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60 transition-colors"
                  >
                    Set caritas
                    <span className="text-slate-500 ml-1.5">rojo = enojada · verde = feliz</span>
                  </button>
                </div>
                <div>
                  <span className="block text-[11px] text-slate-400 mb-1.5">
                    Correr antes de cambiar de verde a otro color
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { sec: 0, label: 'No correr (0 s)' },
                      { sec: 3, label: 'Últimos 3 s' },
                      { sec: 5, label: 'Últimos 5 s' },
                      { sec: 8, label: 'Últimos 8 s' },
                    ].map((opt) => (
                      <button
                        key={opt.sec}
                        type="button"
                        onClick={() => update({ pedRunLastSeconds: opt.sec })}
                        className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors ${
                          (zone.pedRunLastSeconds ?? 0) === opt.sec
                            ? 'border-amber-500 bg-amber-500/15 text-amber-200'
                            : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-1 border-t border-slate-800">
                <span className="block text-[11px] text-slate-400">Orientación, lámparas y borde</span>
                <div>
                  <span className="block text-[11px] text-slate-400 mb-1.5">Orientación del semáforo</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'auto', label: 'Automática' },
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
                            update({
                              orientation: 'vertical',
                              x: 0,
                              y: 0,
                              width: nextW,
                              height: nextH,
                              countdownSize: nextH,
                            });
                          } else if (opt.id === 'horizontal') {
                            const nextW = Math.max(screenWidth, screenHeight);
                            const nextH = Math.min(screenWidth, screenHeight);
                            if (onChangeScreenSize && (nextW !== screenWidth || nextH !== screenHeight)) {
                              onChangeScreenSize(nextW, nextH);
                            }
                            update({
                              orientation: 'horizontal',
                              x: 0,
                              y: 0,
                              width: nextW,
                              height: nextH,
                              countdownSize: nextH,
                            });
                          } else {
                            update({
                              orientation: 'auto',
                              x: 0,
                              y: 0,
                              width: screenWidth,
                              height: screenHeight,
                              countdownSize: screenHeight,
                            });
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
                </div>
                <div>
                  <span className="block text-[11px] text-slate-400 mb-1.5">Disposición de los focos</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'three', label: '3 focos (R / A / V)' },
                        { id: 'unified_rounded', label: '3 focos unidos (esquinas curvas)' },
                        { id: 'center_only', label: 'Solo foco central (cambia color)' },
                      ] as Array<{ id: SemaphoreLampLayout; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => update({ lampLayout: opt.id })}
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
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="block text-[11px] text-slate-400 mb-1.5">Forma de cada color</span>
                    <div className="flex flex-wrap gap-1.5">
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
                          onClick={() => update({ lampShape: opt.id })}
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
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400 mb-1.5">Borde del panel</span>
                    <div className="flex items-center gap-2">
                      <select
                        value={program.borderEnabled ? 'solid' : 'none'}
                        onChange={(e) => onUpdateProgram({ borderEnabled: e.target.value === 'solid' })}
                        className="flex-1 px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                      >
                        <option value="none">Sin borde (por defecto)</option>
                        <option value="solid">Con borde LED</option>
                      </select>
                      {program.borderEnabled && (
                        <input
                          type="color"
                          value={program.borderColor}
                          onChange={(e) => onUpdateProgram({ borderColor: e.target.value })}
                          className="w-8 h-8 rounded border border-slate-700 bg-[#0B0F17] cursor-pointer"
                          aria-label="Color de borde"
                        />
                      )}
                    </div>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(zone.offCenterDot)}
                    onChange={(e) => update({ offCenterDot: e.target.checked })}
                    className="rounded border-slate-600 bg-[#0B0F17] accent-sky-500"
                  />
                  Dejar un puntito central de su color cuando estén apagadas
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(zone.lampFaces)}
                    onChange={(e) => update({ lampFaces: e.target.checked })}
                    className="rounded border-slate-600 bg-[#0B0F17] accent-sky-500"
                  />
                  Caritas simples dentro de los focos (enojada en rojo · feliz en verde)
                </label>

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

              <div className="space-y-2 pt-1 border-t border-slate-800">
                <span className="block text-[11px] text-slate-400">Efectos de entrada y salida (solo focos, &lt; 1 s)</span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Entrada</label>
                    <select
                      value={zone.entryEffect ?? 'immediate'}
                      onChange={(e) => update({ entryEffect: e.target.value as TextEffectType })}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                    >
                      {TRANSITION_EFFECT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Salida</label>
                    <select
                      value={zone.exitEffect ?? 'immediate'}
                      onChange={(e) => update({ exitEffect: e.target.value as TextEffectType })}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                    >
                      {TRANSITION_EFFECT_OPTIONS.map((opt) => (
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
                      onChange={(e) => update({ effectDurationMs: Number(e.target.value) })}
                      className="w-full accent-sky-500 mt-1.5"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-slate-500">
                  Durante el efecto de entrada de los focos, el contador inicial permanece paralizado y luego descuenta
                  sincronizado. Para animaciones de salida y curvas exactas &lt; 1 s, usa también{' '}
                  <strong>Transmitir en vivo</strong>.
                </p>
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
