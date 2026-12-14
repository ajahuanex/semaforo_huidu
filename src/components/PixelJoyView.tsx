import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bluetooth,
  BluetoothConnected,
  BluetoothOff,
  Clock,
  Eraser,
  Mic,
  MicOff,
  Power,
  Send,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { MatrixConfig, MatrixProgram } from '../types/huidu';
import {
  PixelJoyBleClient,
  isWebBluetoothSupported,
  type PixelJoyBleLogEntry,
  type PixelJoyConnectionInfo,
} from '../lib/pixeljoyBle';
import { scaleRgbaNearest } from '../lib/pixeljoyProtocol';
import { renderProgramToImage } from '../lib/hd2020Render';
import {
  NATIVE_RHYTHM_EFFECTS,
  computeNativeRhythmBands16,
  renderNativeBands16ToRgba,
  type NativeRhythmEffect,
} from '../lib/audioVisualizerRender';
import {
  TEXT_LIST_FONT_OPTIONS,
  renderTextListToRgba,
  type TextListAlign,
  type TextListFont,
  type TextListLayout,
} from '../lib/textListRender';

interface PixelJoyViewProps {
  config: MatrixConfig;
  activeProgram: MatrixProgram;
}

const PIXELJOY_SIZE_PRESETS: Array<{ label: string; w: number; h: number }> = [
  { label: '96 × 16 (P082 / P090 / P0AD / P0B8)', w: 96, h: 16 },
  { label: '64 × 16 (P0AE / P085)', w: 64, h: 16 },
  { label: '32 × 16 (P088 / P0AF)', w: 32, h: 16 },
  { label: '64 × 32 (P092 / P0BB)', w: 64, h: 32 },
  { label: '96 × 32 (P095 / P0BC)', w: 96, h: 32 },
  { label: '128 × 32 (P096 / P0BD)', w: 128, h: 32 },
  { label: '192 × 32 (P098 / P0BE)', w: 192, h: 32 },
  { label: '64 × 64 (P0DF)', w: 64, h: 64 },
];

function hexToRgb(hex: string): [number, number, number] {
  const c = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(c)) return [56, 189, 248];
  return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
}

function paintRgbaOnLedCanvas(
  canvas: HTMLCanvasElement,
  rgba: Uint8ClampedArray,
  panelW: number,
  panelH: number
): void {
  const pitch = Math.max(4, Math.min(10, Math.floor(640 / Math.max(panelW, 48))));
  const w = panelW * pitch;
  const h = panelH * pitch;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#07090D';
  ctx.fillRect(0, 0, w, h);

  const r = Math.max(1.2, pitch * 0.36);
  for (let y = 0; y < panelH; y++) {
    for (let x = 0; x < panelW; x++) {
      const off = (y * panelW + x) * 4;
      const pr = rgba[off];
      const pg = rgba[off + 1];
      const pb = rgba[off + 2];
      const lit = pr > 12 || pg > 12 || pb > 12;
      ctx.fillStyle = lit ? `rgb(${pr},${pg},${pb})` : '#141820';
      ctx.beginPath();
      ctx.arc(x * pitch + pitch / 2, y * pitch + pitch / 2, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export const PixelJoyView: React.FC<PixelJoyViewProps> = ({ config, activeProgram }) => {
  const clientRef = useRef<PixelJoyBleClient | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const autoDebounceRef = useRef<number>(0);

  const [connInfo, setConnInfo] = useState<PixelJoyConnectionInfo | null>(null);
  const [panelW, setPanelW] = useState(96);
  const [panelH, setPanelH] = useState(16);
  const [isBusy, setIsBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; msg: string } | null>(null);
  const [logs, setLogs] = useState<PixelJoyBleLogEntry[]>([]);

  const [brightness, setBrightness] = useState(80);
  const [clockStyle, setClockStyle] = useState(0);
  const [clock24h, setClock24h] = useState(true);
  const [clockDate, setClockDate] = useState(false);
  const [clockColor, setClockColor] = useState('#38BDF8');

  const [textInput, setTextInput] = useState('PIXELJOY\nEN VIVO');
  const [textColor, setTextColor] = useState('#00FF88');
  const [textFont, setTextFont] = useState<TextListFont>('classic');
  const [textAlign, setTextAlign] = useState<TextListAlign>('center');
  const [textLayout, setTextLayout] = useState<TextListLayout>('stack');
  const [autoSendText, setAutoSendText] = useState(false);

  // Micrófono macOS → Ritmo nativo PixelJoy (0x1A + 0x51)
  const [previewSource, setPreviewSource] = useState<'text' | 'rhythm'>('text');
  const [micActive, setMicActive] = useState(false);
  const [nativeEffect, setNativeEffect] = useState<NativeRhythmEffect>('spectrum');
  const [nativeMusicStyle, setNativeMusicStyle] = useState(1);
  const [voiceSmoothing, setVoiceSmoothing] = useState(0.55);
  const [voiceSensitivity, setVoiceSensitivity] = useState(2.4);
  const [voiceStreamToBle, setVoiceStreamToBle] = useState(true);
  const [voiceMinIntervalMs, setVoiceMinIntervalMs] = useState(40);
  const [micLevelPct, setMicLevelPct] = useState(0);
  const [bleStats, setBleStats] = useState<{ bytes: number; ms: number; fps: number } | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number>(0);
  const bleAudioBusyRef = useRef(false);
  const lastBlePushRef = useRef(0);
  const lastBleErrRef = useRef(0);
  const voiceFramesSentRef = useRef(0);
  const nativeStateBandsRef = useRef<Float32Array>(new Float32Array(16));
  const phaseRef = useRef(0);

  const voiceSettingsRef = useRef({
    panelW,
    panelH,
    nativeEffect,
    nativeMusicStyle,
    voiceSmoothing,
    voiceSensitivity,
    voiceStreamToBle,
    voiceMinIntervalMs,
  });
  voiceSettingsRef.current = {
    panelW,
    panelH,
    nativeEffect,
    nativeMusicStyle,
    voiceSmoothing,
    voiceSensitivity,
    voiceStreamToBle,
    voiceMinIntervalMs,
  };

  const bleSupported = isWebBluetoothSupported();

  const stopMicrophone = () => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    bleAudioBusyRef.current = false;
    voiceFramesSentRef.current = 0;
    nativeStateBandsRef.current.fill(0);
    setMicActive(false);
    setMicLevelPct(0);
    setBleStats(null);
    const cli = clientRef.current;
    if (cli?.isConnected) {
      void cli.sendRhythmicSpectrum(new Uint8Array(16), { style: nativeMusicStyle, silent: true }).catch(() => {});
    }
  };

  const ensureClient = (): PixelJoyBleClient => {
    if (!clientRef.current) {
      const cli = new PixelJoyBleClient();
      cli.onLog = (entry) => {
        setLogs((prev) => [entry, ...prev].slice(0, 60));
      };
      cli.onDisconnect = () => {
        setConnInfo(null);
        setStatus({ kind: 'error', msg: 'Conexión BLE cerrada con el panel PixelJoy.' });
      };
      clientRef.current = cli;
    }
    return clientRef.current;
  };

  useEffect(() => {
    return () => {
      stopMicrophone();
      void clientRef.current?.disconnect();
    };
  }, []);

  // Vista previa única en `canvasRef`: texto/programa o simulación de la señal de audio elegida
  useEffect(() => {
    if (micActive) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (previewSource === 'text') {
      const lines = textInput.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const { rgba } = renderTextListToRgba(lines, panelW, panelH, {
        layout: textLayout,
        font: textFont,
        color: textColor,
        align: textAlign,
        scale: 'auto',
      });
      paintRgbaOnLedCanvas(canvas, rgba, panelW, panelH);
      return;
    }

    let raf = 0;
    const simState = new Float32Array(16);
    const simSpec = new Float32Array(48);
    let simPhase = 0;

    const tick = (t: number) => {
      const target = canvasRef.current;
      if (target) {
        const pulse = 0.45 + 0.42 * Math.sin(t * 0.0045) + 0.13 * Math.sin(t * 0.011);
        const simLevel = Math.max(0.18, Math.min(1, pulse));
        simPhase = (simPhase + 0.12 + simLevel * 0.22) % (Math.PI * 200);
        for (let i = 0; i < simSpec.length; i++) {
          const u = i / (simSpec.length - 1);
          const harmonic = 0.45 + 0.55 * Math.sin(u * Math.PI * 3.5 + t * 0.006);
          simSpec[i] = Math.max(0.05, Math.min(1, simLevel * (0.4 + 0.6 * harmonic) * (1 - u * 0.35)));
        }
        const bands16 = computeNativeRhythmBands16({
          effect: nativeEffect,
          level: simLevel,
          spectrum: simSpec,
          phaseRad: simPhase,
          stateBands: simState,
          smoothing: voiceSmoothing,
        });
        const rgba = renderNativeBands16ToRgba(panelW, panelH, bands16);
        paintRgbaOnLedCanvas(target, rgba, panelW, panelH);
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [
    micActive,
    previewSource,
    textInput,
    textColor,
    textFont,
    textAlign,
    textLayout,
    nativeEffect,
    voiceSmoothing,
    panelW,
    panelH,
  ]);

  const startMicrophone = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus({
        kind: 'error',
        msg: 'El navegador no permite acceder al micrófono aquí. Usa http://localhost:3000 en Google Chrome.',
      });
      return;
    }
    stopMicrophone();
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      const audioCtx = new AudioContext();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      mediaStreamRef.current = stream;
      audioCtxRef.current = audioCtx;
      analyserRef.current = analyser;
      setMicActive(true);
      setPreviewSource('rhythm');
      setStatus({
        kind: 'ok',
        msg: clientRef.current?.isConnected
          ? 'Micrófono activo: transmitiendo onda / vúmetro de voz en vivo al panel PixelJoy.'
          : 'Micrófono activo en vista previa. Conecta PixelJoy (BLE) para verlo en el panel.',
      });

      const timeBytes = new Uint8Array(analyser.fftSize);
      const freqBytes = new Uint8Array(analyser.frequencyBinCount);
      const spectrum = new Float32Array(48);
      let lastLevelUiMs = 0;

      const loop = (nowMs: number) => {
        if (!analyserRef.current) return;
        const cfg = voiceSettingsRef.current;

        analyser.getByteTimeDomainData(timeBytes);
        analyser.getByteFrequencyData(freqBytes);

        let sumSq = 0;
        for (let i = 0; i < timeBytes.length; i++) {
          const sample = (timeBytes[i] - 128) / 128;
          sumSq += sample * sample;
        }
        const rms = Math.sqrt(sumSq / timeBytes.length);
        const level = Math.max(0, Math.min(1, (rms - 0.008) * cfg.voiceSensitivity * 3.4));

        const maxBin = Math.min(freqBytes.length - 1, 44);
        for (let b = 0; b < spectrum.length; b++) {
          const t = b / Math.max(1, spectrum.length - 1);
          const fPos = 1 + Math.pow(t, 1.45) * (maxBin - 1);
          const i0 = Math.floor(fPos);
          const i1 = Math.min(maxBin, i0 + 1);
          const raw = (freqBytes[i0] * (1 - (fPos - i0)) + freqBytes[i1] * (fPos - i0)) / 255;
          const gated = level <= 0.015 ? 0 : Math.max(0, raw - 0.04) * cfg.voiceSensitivity * 1.28;
          spectrum[b] = Math.max(0, Math.min(1, gated));
        }

        phaseRef.current = (phaseRef.current + 0.14 + level * 0.48) % (Math.PI * 200);

        const bands16 = computeNativeRhythmBands16({
          effect: cfg.nativeEffect,
          level,
          spectrum,
          phaseRad: phaseRef.current,
          stateBands: nativeStateBandsRef.current,
          smoothing: cfg.voiceSmoothing,
        });

        const previewRgba = renderNativeBands16ToRgba(cfg.panelW, cfg.panelH, bands16);
        if (canvasRef.current) {
          paintRgbaOnLedCanvas(canvasRef.current, previewRgba, cfg.panelW, cfg.panelH);
        }

        if (nowMs - lastLevelUiMs > 80) {
          lastLevelUiMs = nowMs;
          setMicLevelPct(Math.round(level * 100));
        }

        const cli = clientRef.current;
        if (
          cfg.voiceStreamToBle &&
          cli?.isConnected &&
          !bleAudioBusyRef.current &&
          nowMs - lastBlePushRef.current >= cfg.voiceMinIntervalMs
        ) {
          bleAudioBusyRef.current = true;
          lastBlePushRef.current = nowMs;
          const sendStart = performance.now();
          const isFirstFrame = voiceFramesSentRef.current === 0;
          void cli
            .sendRhythmicSpectrum(bands16, {
              style: cfg.nativeMusicStyle,
              silent: !isFirstFrame,
            })
            .then((bytes) => {
              voiceFramesSentRef.current += 1;
              const dt = Math.max(1, Math.round(performance.now() - sendStart));
              setBleStats({
                bytes,
                ms: dt,
                fps: Number((1000 / Math.max(dt, cfg.voiceMinIntervalMs)).toFixed(1)),
              });
            })
            .catch((err) => {
              if (nowMs - lastBleErrRef.current > 2500) {
                lastBleErrRef.current = nowMs;
                setStatus({
                  kind: 'error',
                  msg:
                    err instanceof Error
                      ? `Error ritmo nativo 0x51: ${err.message}`
                      : 'Error enviando espectro nativo 0x51 al panel.',
                });
              }
            })
            .finally(() => {
              bleAudioBusyRef.current = false;
            });
        }

        rafRef.current = requestAnimationFrame(loop);
      };

      rafRef.current = requestAnimationFrame(loop);
    } catch (err) {
      setStatus({
        kind: 'error',
        msg:
          err instanceof Error
            ? `No se pudo abrir el micrófono de macOS: ${err.message}`
            : 'Permiso de micrófono denegado en Chrome.',
      });
    }
  };

  const handleConnect = async (showAll: boolean) => {
    setIsBusy(true);
    setStatus(null);
    try {
      const cli = ensureClient();
      const info = await cli.scanAndConnect(showAll, panelW, panelH);
      setConnInfo(info);
      setPanelW(info.model.width);
      setPanelH(info.model.height);
      setBrightness(info.properties.brightness || 80);
      setStatus({
        kind: 'ok',
        msg: `Conectado a ${info.deviceName} (${info.model.pid} · ${info.model.width}×${info.model.height} · FW ${info.firmware}).`,
      });
    } catch (err) {
      setStatus({
        kind: 'error',
        msg: err instanceof Error ? err.message : 'No se pudo conectar al panel PixelJoy por BLE.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDisconnect = async () => {
    await clientRef.current?.disconnect();
    setConnInfo(null);
    setStatus({ kind: 'ok', msg: 'Panel PixelJoy desconectado.' });
  };

  const runBleAction = async (label: string, fn: (cli: PixelJoyBleClient) => Promise<void>) => {
    const cli = clientRef.current;
    if (!cli || !cli.isConnected) {
      setStatus({ kind: 'error', msg: 'Conecta primero un panel PixelJoy por BLE.' });
      return;
    }
    setIsBusy(true);
    try {
      await fn(cli);
      setStatus({ kind: 'ok', msg: `${label} enviado por BLE.` });
    } catch (err) {
      setStatus({ kind: 'error', msg: err instanceof Error ? err.message : `Error en ${label}.` });
    } finally {
      setIsBusy(false);
    }
  };

  const sendCurrentText = async () => {
    const lines = textInput.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const { rgba } = renderTextListToRgba(lines, panelW, panelH, {
      layout: textLayout,
      font: textFont,
      color: textColor,
      align: textAlign,
      scale: 'auto',
    });
    await runBleAction(`Texto (${panelW}×${panelH} PNG)`, async (cli) => {
      const pngBytes = await cli.sendRgbaFrame(rgba, panelW, panelH);
      setStatus({ kind: 'ok', msg: `Texto enviado como PNG (${pngBytes} B) al panel ${panelW}×${panelH}.` });
    });
  };

  // Auto-envío BLE suave cuando el usuario escribe y activó la casilla
  useEffect(() => {
    if (!autoSendText || !connInfo) return;
    window.clearTimeout(autoDebounceRef.current);
    autoDebounceRef.current = window.setTimeout(() => {
      if (!isBusy) void sendCurrentText();
    }, 350);
    return () => window.clearTimeout(autoDebounceRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textInput, textColor, textFont, textAlign, textLayout, panelW, panelH, autoSendText, connInfo]);

  const sendStudioProgram = async () => {
    await runBleAction(`Programa "${activeProgram.name}"`, async (cli) => {
      const srcRgba = renderProgramToImage(activeProgram, config.width, config.height);
      const scaled = scaleRgbaNearest(srcRgba, config.width, config.height, panelW, panelH);
      const pngBytes = await cli.sendRgbaFrame(scaled, panelW, panelH);
      setStatus({
        kind: 'ok',
        msg: `Programa "${activeProgram.name}" escalado (${config.width}×${config.height} → ${panelW}×${panelH}) y enviado (${pngBytes} B).`,
      });
    });
  };

  return (
    <div className="space-y-5">
      {/* Header conexión BLE */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100 inline-flex items-center gap-2">
              {connInfo ? (
                <BluetoothConnected className="w-4 h-4 text-emerald-400" />
              ) : (
                <Bluetooth className="w-4 h-4 text-sky-400" />
              )}
              PixelJoy · Control por Bluetooth Low Energy (Web Bluetooth)
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Protocolo nativo PixelJoy (<code className="font-mono text-slate-300">CCHIP</code> +{' '}
              <code className="font-mono text-slate-300">A0/A1/A2</code> + PNG). Cierra la app PixelJoy de tu celular
              para que el panel quede visible.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!connInfo ? (
              <>
                <button
                  type="button"
                  disabled={!bleSupported || isBusy}
                  onClick={() => void handleConnect(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50 transition-colors"
                >
                  <Bluetooth className="w-3.5 h-3.5" />
                  {isBusy ? 'Conectando...' : 'Conectar PixelJoy (P0xx)'}
                </button>
                <button
                  type="button"
                  disabled={!bleSupported || isBusy}
                  onClick={() => void handleConnect(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-slate-500 disabled:opacity-50"
                >
                  Buscar todos los BLE
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-rose-500/50 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
              >
                <BluetoothOff className="w-3.5 h-3.5" />
                Desconectar ({connInfo.deviceName})
              </button>
            )}
          </div>
        </div>

        {!bleSupported && (
          <div className="px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200 text-xs">
            Este navegador no habilitó Web Bluetooth. Abre <strong>http://localhost:3000</strong> en{' '}
            <strong>Google Chrome</strong> para conectar paneles PixelJoy por Bluetooth.
          </div>
        )}

        {connInfo && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
            <div>
              <span className="text-slate-500 block">Dispositivo / PID</span>
              <span className="font-mono text-emerald-300">
                {connInfo.deviceName} ({connInfo.model.pid})
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Resolución detectada</span>
              <span className="font-mono text-slate-200">
                {connInfo.model.width} × {connInfo.model.height} px
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Firmware / Multi-pack</span>
              <span className="font-mono text-slate-200">
                {connInfo.firmware} · v2={connInfo.properties.supportPackV2 ? 'sí' : 'no'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">UUID Escritura / Notif</span>
              <span className="font-mono text-slate-400">
                {connInfo.model.write16} / {connInfo.model.notify16}
              </span>
            </div>
          </div>
        )}

        {status && (
          <div
            className={`px-3 py-2 rounded-lg border text-xs ${
              status.kind === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
            }`}
          >
            {status.msg}
          </div>
        )}
      </div>

      {/* Preview + Envío */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Vista previa ({panelW} × {panelH} px)
              </span>
              <div className="inline-flex rounded-lg border border-slate-700 bg-[#0B0F17] p-0.5 text-[11px]">
                <button
                  type="button"
                  disabled={micActive}
                  onClick={() => setPreviewSource('text')}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    !micActive && previewSource === 'text'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-slate-200 disabled:opacity-40'
                  }`}
                >
                  Texto
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewSource('rhythm')}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    micActive || previewSource === 'rhythm'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {micActive ? 'Audio en vivo' : 'Señal / efecto'}
                </button>
              </div>
            </div>
            <select
              value={`${panelW}x${panelH}`}
              onChange={(e) => {
                const [w, h] = e.target.value.split('x').map(Number);
                if (w && h) {
                  setPanelW(w);
                  setPanelH(h);
                }
              }}
              className="px-2.5 py-1 text-[11px] bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-200"
            >
              {PIXELJOY_SIZE_PRESETS.map((p) => (
                <option key={p.label} value={`${p.w}x${p.h}`}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="bg-[#07090D] border-4 border-[#1D2432] rounded-lg p-3 flex items-center justify-center overflow-x-auto">
            <canvas
              ref={canvasRef}
              className="max-w-full max-h-[260px] w-auto h-auto rounded-sm block"
              style={{ imageRendering: 'pixelated' }}
            />
          </div>

          <textarea
            rows={3}
            value={textInput}
            onChange={(e) => {
              setPreviewSource('text');
              setTextInput(e.target.value);
            }}
            placeholder="Texto para tu panel PixelJoy..."
            className="w-full px-3 py-2 text-sm font-mono bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
          />

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <select
              value={textFont}
              onChange={(e) => setTextFont(e.target.value as TextListFont)}
              className="px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-200"
            >
              {TEXT_LIST_FONT_OPTIONS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
            <select
              value={textLayout}
              onChange={(e) => setTextLayout(e.target.value as TextListLayout)}
              className="px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-200"
            >
              <option value="stack">Lista apilada</option>
              <option value="single">Grande centrado</option>
            </select>
            <select
              value={textAlign}
              onChange={(e) => setTextAlign(e.target.value as TextListAlign)}
              className="px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-200"
            >
              <option value="left">Izquierda</option>
              <option value="center">Centro</option>
              <option value="right">Derecha</option>
            </select>
            <label className="flex items-center gap-2 px-2.5 py-1 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-300 cursor-pointer">
              <input
                type="color"
                value={textColor}
                onChange={(e) => setTextColor(e.target.value)}
                className="w-6 h-6 rounded border-0 bg-transparent cursor-pointer"
              />
              Color
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSendText}
                onChange={(e) => setAutoSendText(e.target.checked)}
                className="rounded border-slate-600 accent-sky-500"
              />
              Auto-enviar al escribir
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!connInfo || isBusy}
                onClick={() => void sendStudioProgram()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60 disabled:opacity-40"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                Enviar programa «{activeProgram.name}»
              </button>
              <button
                type="button"
                disabled={!connInfo || isBusy}
                onClick={() => void sendCurrentText()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
                Enviar a PixelJoy
              </button>
            </div>
          </div>

          {/* Micrófono macOS → Ritmo Nativo PixelJoy (0x1A + 0x51) */}
          <div className="pt-4 mt-2 border-t border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-100 inline-flex items-center gap-2">
                  <Activity className={`w-4 h-4 ${micActive ? 'text-emerald-400 animate-pulse' : 'text-sky-400'}`} />
                  Micrófono macOS · Ritmo nativo en vivo (0x1A + 0x51)
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Transmite 16 bandas de voz directo al motor nativo del panel {panelW}×{panelH} (21 B/frame).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {connInfo && (
                  <button
                    type="button"
                    disabled={isBusy || bleAudioBusyRef.current}
                    onClick={() => {
                      const testPhase = (phaseRef.current + 0.8) % (Math.PI * 2);
                      const testSpec = new Float32Array(48);
                      for (let i = 0; i < testSpec.length; i++) {
                        testSpec[i] = 0.25 + 0.72 * Math.abs(Math.sin(i * 0.25 + testPhase));
                      }
                      const state = new Float32Array(16);
                      const testBands = computeNativeRhythmBands16({
                        effect: nativeEffect,
                        level: 0.78,
                        spectrum: testSpec,
                        phaseRad: testPhase,
                        stateBands: state,
                        smoothing: 0,
                      });
                      const previewRgba = renderNativeBands16ToRgba(panelW, panelH, testBands);
                      setPreviewSource('rhythm');
                      if (canvasRef.current) paintRgbaOnLedCanvas(canvasRef.current, previewRgba, panelW, panelH);
                      void runBleAction('Prueba ritmo nativo', async (cli) => {
                        await cli.setMusicRhythm(true, nativeMusicStyle, false);
                        const bytes = await cli.sendRhythmicSpectrum(testBands, {
                          style: nativeMusicStyle,
                          silent: false,
                        });
                        setStatus({
                          kind: 'ok',
                          msg: `Ritmo nativo enviado (${bytes} B · estilo ${nativeMusicStyle} · efecto ${nativeEffect}).`,
                        });
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-sky-500/60 disabled:opacity-40"
                  >
                    Probar efecto
                  </button>
                )}
                {!micActive ? (
                  <button
                    type="button"
                    onClick={() => void startMicrophone()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    Activar micrófono
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopMicrophone}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-rose-500 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 transition-colors"
                  >
                    <MicOff className="w-3.5 h-3.5" />
                    Detener micrófono
                  </button>
                )}
              </div>
            </div>

            {micActive && !connInfo && (
              <div className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200 text-[11px]">
                El micrófono ya funciona en pantalla, pero el panel PixelJoy aún no está conectado por Bluetooth arriba.
              </div>
            )}

            {/* Medidor rápido + stats BLE */}
            <div className="flex items-center gap-3">
              <div className="flex-1 h-2.5 bg-[#0B0F17] border border-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full transition-all duration-75"
                  style={{
                    width: `${micLevelPct}%`,
                    backgroundColor: micLevelPct > 82 ? '#EF4444' : micLevelPct > 55 ? '#F59E0B' : '#10B981',
                  }}
                />
              </div>
              <span className="font-mono text-[11px] text-slate-300 tabular-nums w-10 text-right">{micLevelPct}%</span>
              {bleStats && micActive && (
                <span className="font-mono text-[10px] text-sky-300 shrink-0">
                  {bleStats.bytes} B · {bleStats.ms} ms (~{bleStats.fps} fps)
                </span>
              )}
            </div>

            {/* Efectos dinámicos en las 16 bandas */}
            <div>
              <span className="block text-[11px] text-slate-400 mb-1.5">Efecto de audio en tiempo real</span>
              <div className="flex flex-wrap gap-1.5">
                {NATIVE_RHYTHM_EFFECTS.map((ef) => (
                  <button
                    key={ef.id}
                    type="button"
                    onClick={() => {
                      setNativeEffect(ef.id);
                      if (!micActive) setPreviewSource('rhythm');
                    }}
                    className={`px-2.5 py-1.5 text-[11px] rounded-md border transition-colors ${
                      nativeEffect === ef.id
                        ? 'border-sky-500 bg-sky-500/15 text-sky-300 font-medium'
                        : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {ef.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Estilo hardware del panel (0..7) + Sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <span className="block text-[11px] text-slate-400 mb-1">Estilo hardware panel (0x1A · 1–6)</span>
                <div className="grid grid-cols-6 gap-1">
                  {[1, 2, 3, 4, 5, 6].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => {
                        setNativeMusicStyle(st);
                        const cli = clientRef.current;
                        if (cli?.isConnected && !micActive) {
                          void cli.setMusicRhythm(true, st, false).catch(() => {});
                        }
                      }}
                      className={`py-1 text-[11px] font-mono rounded border transition-colors ${
                        nativeMusicStyle === st
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300 font-semibold'
                          : 'border-slate-700 bg-[#0B0F17] text-slate-400 hover:border-slate-500'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Sensibilidad micro ({voiceSensitivity.toFixed(1)}×)
                </label>
                <input
                  type="range"
                  min={0.5}
                  max={5}
                  step={0.2}
                  value={voiceSensitivity}
                  onChange={(e) => setVoiceSensitivity(Number(e.target.value))}
                  className="w-full accent-emerald-500 mt-1.5"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Suavizado / caída ({Math.round(voiceSmoothing * 100)}%)
                </label>
                <input
                  type="range"
                  min={0.15}
                  max={0.88}
                  step={0.05}
                  value={voiceSmoothing}
                  onChange={(e) => setVoiceSmoothing(Number(e.target.value))}
                  className="w-full accent-sky-500 mt-1.5"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-[11px]">
              <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={voiceStreamToBle}
                  onChange={(e) => setVoiceStreamToBle(e.target.checked)}
                  className="rounded border-slate-600 accent-emerald-500"
                />
                Enviar al panel PixelJoy por BLE
              </label>
              <div className="flex items-center gap-2">
                <span className="text-slate-400">Cadencia BLE ({voiceMinIntervalMs} ms)</span>
                <input
                  type="range"
                  min={25}
                  max={200}
                  step={5}
                  value={voiceMinIntervalMs}
                  onChange={(e) => setVoiceMinIntervalMs(Number(e.target.value))}
                  className="w-24 accent-sky-500"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Control hardware + Reloj */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
          <span className="block text-xs font-semibold text-slate-200">Controles de hardware PixelJoy</span>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!connInfo || isBusy}
              onClick={() => void runBleAction('Encender', (cli) => cli.setPower(true))}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 disabled:opacity-40"
            >
              <Power className="w-3.5 h-3.5" />
              Encender
            </button>
            <button
              type="button"
              disabled={!connInfo || isBusy}
              onClick={() => void runBleAction('Apagar', (cli) => cli.setPower(false))}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-300 disabled:opacity-40"
            >
              <Power className="w-3.5 h-3.5" />
              Apagar
            </button>
            <button
              type="button"
              disabled={!connInfo || isBusy}
              onClick={() => void runBleAction('Limpiar tablero', (cli) => cli.clearBoard())}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-300 disabled:opacity-40"
            >
              <Eraser className="w-3.5 h-3.5" />
              Limpiar
            </button>
          </div>

          <div className="pt-2 border-t border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                Brillo ({brightness}%)
              </span>
              <button
                type="button"
                disabled={!connInfo || isBusy}
                onClick={() => void runBleAction(`Brillo ${brightness}%`, (cli) => cli.setBrightness(brightness))}
                className="px-2.5 py-1 text-[11px] rounded border border-slate-700 bg-[#0B0F17] text-slate-200 disabled:opacity-40"
              >
                Aplicar brillo
              </button>
            </div>
            <input
              type="range"
              min={1}
              max={100}
              value={brightness}
              onChange={(e) => setBrightness(Number(e.target.value))}
              className="w-full accent-sky-500"
            />
          </div>

          <div className="pt-2 border-t border-slate-800 space-y-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-200">
              <Clock className="w-3.5 h-3.5 text-sky-400" />
              Reloj integrado (firmware PixelJoy)
            </span>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Estilo (0–9)</label>
                <input
                  type="number"
                  min={0}
                  max={9}
                  value={clockStyle}
                  onChange={(e) => setClockStyle(Math.max(0, Math.min(9, Number(e.target.value) || 0)))}
                  className="w-full px-2 py-1 text-xs font-mono bg-[#0B0F17] border border-slate-700 rounded text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Color</label>
                <input
                  type="color"
                  value={clockColor}
                  onChange={(e) => setClockColor(e.target.value)}
                  className="w-full h-7 rounded border border-slate-700 bg-[#0B0F17] cursor-pointer"
                />
              </div>
              <div className="flex flex-col justify-end gap-1">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                  <input type="checkbox" checked={clock24h} onChange={(e) => setClock24h(e.target.checked)} />
                  24h
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                  <input type="checkbox" checked={clockDate} onChange={(e) => setClockDate(e.target.checked)} />
                  Fecha
                </label>
              </div>
            </div>
            <button
              type="button"
              disabled={!connInfo || isBusy}
              onClick={() =>
                void runBleAction('Reloj PixelJoy', (cli) =>
                  cli.showClock(clockStyle, clock24h, clockDate, hexToRgb(clockColor))
                )
              }
              className="w-full px-3 py-1.5 text-xs font-medium rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-200 disabled:opacity-40"
            >
              Mostrar reloj en PixelJoy
            </button>
          </div>

          <div className="pt-2 border-t border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-300">Registro BLE TX/RX</span>
              {logs.length > 0 && (
                <button type="button" onClick={() => setLogs([])} className="text-[11px] text-slate-500 hover:text-slate-300">
                  Limpiar log
                </button>
              )}
            </div>
            <div className="h-44 overflow-y-auto bg-[#0B0F17] border border-slate-800 rounded-lg p-2 space-y-1 font-mono text-[10px]">
              {logs.length === 0 ? (
                <p className="text-slate-500">Sin tramas aún. Pulsa Conectar PixelJoy.</p>
              ) : (
                logs.map((l) => (
                  <div key={l.id} className="flex gap-2">
                    <span
                      className={
                        l.dir === 'TX'
                          ? 'text-sky-400 shrink-0'
                          : l.dir === 'RX'
                            ? 'text-emerald-400 shrink-0'
                            : l.dir === 'ERR'
                              ? 'text-rose-400 shrink-0'
                              : 'text-amber-400 shrink-0'
                      }
                    >
                      [{l.at} {l.dir}]
                    </span>
                    <span className="text-slate-300 break-all">{l.text}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
