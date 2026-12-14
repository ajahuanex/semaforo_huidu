/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { ControlSidebar } from './components/ControlSidebar';
import { LedMatrixPreview } from './components/LedMatrixPreview';
import { ProgramStudio } from './components/ProgramStudio';
import { PixelEditorView } from './components/PixelEditorView';
import { SemaphoreStudio } from './components/SemaphoreStudio';
import { TextListApiView } from './components/TextListApiView';
import { PixelJoyView } from './components/PixelJoyView';
import { SdkInspectorView } from './components/SdkInspectorView';
import { SdkDocsView } from './components/SdkDocsView';
import {
  buildAddProgramXml,
  buildGetDeviceInfoXml,
  buildScreenPowerXml,
  buildSetLuminanceXml,
  buildSetTimeInfoXml,
} from './lib/huiduProtocol';
import {
  buildHD2020ProgramForProgram,
  bytesToHexString,
  drawSemaphoreZoneAnimated,
  effectCodeFor,
  HD2020_PORT,
  renderProgramToImage,
  resolveSemaphoreSignal,
  semaphoreState,
  semaphoreTransitionSec,
} from './lib/hd2020Render';
import {
  buildHD2020RealtimeBitmap,
  buildHD2020UploadPackets,
  formatHD2020HexDump,
  hd2020CmdName,
  parseHD2020GuidHex,
} from './lib/hd2020Protocol';
import { huiduRequest } from './lib/huiduApi';
import { isNativeApp } from './lib/huiduLink';
import type {
  MatrixConfig,
  MatrixProgram,
  MatrixZone,
  PacketLogEntry,
  PixelZoneConfig,
} from './types/huidu';

type AppTab = 'controller' | 'editor' | 'semaphore' | 'api-text' | 'pixeljoy' | 'inspector' | 'docs';

interface ApiCommandFrame {
  cmdHex: string;
  cmdName: string;
  byteLength: number;
  hexDump: string;
  xmlPayload?: string;
}

interface ApiCommandResponse {
  ok: boolean;
  mode: 'tcp' | 'emulator';
  guid?: string;
  latencyMs?: number;
  txFrames?: ApiCommandFrame[];
  rxFrames?: ApiCommandFrame[];
  error?: string;
}

const INITIAL_PROGRAMS: MatrixProgram[] = [
  {
    id: 'prog-1',
    name: 'Bienvenida Wi-Fi',
    durationSec: 15,
    borderEnabled: false,
    borderColor: '#38BDF8',
    effect: 'scroll_left',
    exitEffect: 'immediate',
    zones: [
      {
        id: 'z-text-1',
        type: 'text',
        name: 'Banner Principal',
        x: 2,
        y: 4,
        width: 124,
        height: 30,
        text: 'HUIDU LED WI-FI SDK · CONTROL EN VIVO',
        color: '#38BDF8',
        fontSize: 16,
        bold: true,
        effect: 'scroll_left',
        speed: 4,
        align: 'left',
      },
      {
        id: 'z-clock-1',
        type: 'clock',
        name: 'Reloj Digital',
        x: 2,
        y: 36,
        width: 124,
        height: 24,
        color: '#FFD60A',
        format: 'HH:mm:ss',
        fontSize: 15,
      },
    ],
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('controller');
  const [config, setConfig] = useState<MatrixConfig>({
    ip: '192.168.4.1',
    port: 6101,
    model: 'HD-WF1',
    width: 192,
    height: 32,
    brightness: 85,
    screenOn: true,
    guid: '##GUID',
    mode: 'tcp',
    protocol: 'hd2020',
  });

  const [programs, setPrograms] = useState<MatrixProgram[]>(INITIAL_PROGRAMS);
  const [activeProgramId, setActiveProgramId] = useState<string>(INITIAL_PROGRAMS[0].id);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(INITIAL_PROGRAMS[0].zones[0].id);
  const [logs, setLogs] = useState<PacketLogEntry[]>([]);
  const [discoveredDevices, setDiscoveredDevices] = useState<
    Array<{
      ip: string;
      port: number;
      model: string;
      deviceId: string;
      name: string;
      guid?: string;
      width?: number;
      height?: number;
      colorMode?: number;
    }>
  >([]);
  const [networkStatus, setNetworkStatus] = useState<{
    platform: string;
    interfaces: Array<{ name: string; address: string; netmask: string; broadcast: string }>;
    localIps: string[];
    localNetworkBlocked: boolean;
    wifi?: {
      interfaceName: string;
      connected: boolean;
      ssid: string | null;
      ssidRedacted: boolean;
      router: string | null;
      security: string | null;
      knownHuiduSsids: string[];
    } | null;
  } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);
  const [isLive, setIsLive] = useState(false);
  /** Instante de inicio de la sesión en vivo (ms epoch) para contador/cuenta regresiva. */
  const sessionStartRef = useRef<number>(Date.now());
  /** Evita solapar envíos cuando un tick tarda más de 1 s. */
  const liveBusyRef = useRef(false);
  /** En el modo en vivo, la inicialización del área en tiempo real se envía solo
   *  en el primer tick; el resto solo refresca el bitmap (sin reiniciar la pantalla). */
  const realtimeSetupRef = useRef(true);

  const refreshNetworkStatus = async () => {
    if (isNativeApp) return;
    try {
      const res = await fetch('/api/network-status');
      if (res.ok) {
        const data = await res.json();
        setNetworkStatus(data);
      }
    } catch {
      // ignorar si el endpoint no está disponible
    }
  };

  useEffect(() => {
    if (config.mode === 'tcp' && !isNativeApp) {
      void refreshNetworkStatus();
    }
  }, [config.mode]);

  const activeProgram = programs.find((p) => p.id === activeProgramId) ?? programs[0];

  const appendLogFrames = (
    data: {
      ok: boolean;
      mode: 'tcp' | 'emulator';
      latencyMs?: number;
      txFrames?: ApiCommandFrame[];
      rxFrames?: ApiCommandFrame[];
    },
    summaryLabel: string
  ) => {
    const nowStr = new Date().toLocaleTimeString('es-ES', { hour12: false });
    const newEntries: PacketLogEntry[] = [];

    (data.txFrames ?? []).forEach((f, idx) => {
      newEntries.push({
        id: `tx-${Date.now()}-${idx}-${Math.random()}`,
        timestamp: nowStr,
        direction: 'TX',
        mode: data.mode,
        cmdHex: f.cmdHex,
        cmdName: f.cmdName,
        byteLength: f.byteLength,
        hexDump: f.hexDump,
        xmlPayload: f.xmlPayload,
        status: data.ok ? 'ok' : 'error',
        summary: summaryLabel,
      });
    });

    (data.rxFrames ?? []).forEach((f, idx) => {
      newEntries.push({
        id: `rx-${Date.now()}-${idx}-${Math.random()}`,
        timestamp: nowStr,
        direction: 'RX',
        mode: data.mode,
        cmdHex: f.cmdHex,
        cmdName: f.cmdName,
        byteLength: f.byteLength,
        hexDump: f.hexDump,
        xmlPayload: f.xmlPayload,
        latencyMs: data.latencyMs,
        status: data.ok ? 'ok' : 'error',
        summary: summaryLabel,
      });
    });

    if (newEntries.length > 0) {
      setLogs((prev) => [...newEntries.reverse(), ...prev].slice(0, 60));
    }
  };

  const dispatchXmlCommand = async (xml: string, label: string) => {
    setIsBusy(true);
    setFeedback(null);
    try {
      const data = await huiduRequest<ApiCommandResponse>('/api/huidu/command', {
        ip: config.ip,
        port: config.port,
        xml,
        mode: config.mode,
        model: config.model,
        width: config.width,
        height: config.height,
      });
      appendLogFrames(data, label);

      if (data.guid && data.guid !== '##GUID') {
        setConfig((prev) => ({ ...prev, guid: data.guid! }));
      }

      if (data.ok) {
        setFeedback({
          kind: 'ok',
          message: `${label} ejecutado (${data.mode === 'tcp' ? 'TCP Real' : 'Emulador SDK'}, ${data.latencyMs ?? 0} ms).`,
        });
      } else {
        setFeedback({
          kind: 'error',
          message: data.error ?? `No se pudo completar ${label}.`,
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Error de red al contactar con el servidor.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDiscover = async () => {
    setIsBusy(true);
    setFeedback(null);
    try {
      const data = await huiduRequest<{
        ok?: boolean;
        error?: string;
        localIps?: string[];
        localNetworkBlocked?: boolean;
        devices?: Array<{
          ip: string;
          port: number;
          model: string;
          deviceId: string;
          name: string;
          guid?: string;
          width?: number;
          height?: number;
          colorMode?: number;
        }>;
      }>('/api/huidu/discover', { mode: config.mode, protocol: config.protocol, ip: config.ip });
      void refreshNetworkStatus();
      if (data.ok === false || data.localNetworkBlocked) {
        setDiscoveredDevices([]);
        setFeedback({
          kind: 'error',
          message:
            data.error ??
            'macOS bloqueó el acceso a la Red Local. Activa "Red local" en Ajustes del Sistema → Privacidad y seguridad.',
        });
        return;
      }
      const devices = data.devices ?? [];
      setDiscoveredDevices(devices);
      const ipsHint =
        data.localIps && data.localIps.length > 0 ? ` (IP local del Mac: ${data.localIps.join(', ')})` : '';
      setFeedback({
        kind: devices.length > 0 ? 'ok' : 'error',
        message:
          devices.length > 0
            ? `${devices.length} tarjeta(s) Huidu detectadas.`
            : `Sin respuestas UDP en la subred local${ipsHint}. Conecta tu Mac al Wi-Fi de la tarjeta o introduce su IP manualmente.`,
      });
    } catch {
      setFeedback({ kind: 'error', message: 'Error ejecutando escaneo UDP.' });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDetect = async () => {
    setIsBusy(true);
    setFeedback(null);
    try {
      // La detección real solo existe para single-colour (LedArt, UDP 6101):
      // se sondea siempre ese puerto y, si responde, la app cambia sola de protocolo.
      const port = HD2020_PORT;
      const data = await huiduRequest<{
        ok: boolean;
        mode: 'tcp' | 'emulator';
        detected: 'hd2020' | 'unknown';
        ip: string;
        port: number;
        guid?: string;
        model?: string;
        width?: number;
        height?: number;
        colorMode?: number;
        txFrames?: ApiCommandFrame[];
        rxFrames?: ApiCommandFrame[];
        error?: string;
      }>('/api/huidu/probe', { ip: config.ip, port, mode: config.mode });

      appendLogFrames(
        { ok: data.ok, mode: data.mode ?? 'tcp', txFrames: data.txFrames, rxFrames: data.rxFrames },
        `Detección GET_PARAMETERS · ${data.ip}:${data.port}`
      );

      if (data.ok && data.detected === 'hd2020') {
        const nextW = data.width && data.width > 0 ? data.width : config.width;
        const nextH = data.height && data.height > 0 ? data.height : config.height;
        setConfig((prev) => ({
          ...prev,
          protocol: 'hd2020',
          port: data.port ?? prev.port,
          guid: data.guid ?? prev.guid,
          width: nextW,
          height: nextH,
          colorMode: data.colorMode ?? prev.colorMode,
        }));
        if (nextW !== config.width || nextH !== config.height) {
          syncSemaphoreZonesToSize(nextW, nextH);
        }
        setFeedback({
          kind: 'ok',
          message: `Tarjeta detectada en ${data.ip}:${data.port}${data.model ? ` · ${data.model}` : ''}${
            data.width ? ` · ${data.width}×${data.height}` : ''
          }${
            data.colorMode !== undefined
              ? ` · ${data.colorMode === 2 ? 'RGB' : data.colorMode === 1 ? 'dual' : 'mono'}`
              : ''
          }${data.guid ? ` · GUID ${data.guid}` : ''}. Ya puedes enviar el programa.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          message:
            data.error ??
            `No se detectó una tarjeta single-colour en ${config.ip}:${data.port}. Verifica estar conectado al Wi-Fi de la tarjeta (IP típica 192.168.4.1).`,
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Error de red al sondear la tarjeta Huidu.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  /** Ajustes rápidos del protocolo single-colour (UDP 6101). */
  const dispatchHd2020Command = async (
    action: 'brightness' | 'power' | 'time' | 'reboot',
    label: string,
    extra: Record<string, unknown> = {}
  ) => {
    setIsBusy(true);
    setFeedback(null);
    try {
      const data = await huiduRequest<ApiCommandResponse>('/api/huidu/hd2020/command', {
        ip: config.ip,
        port: config.port,
        mode: config.mode,
        guid: config.guid,
        action,
        ...extra,
      });
      appendLogFrames(data, label);
      setFeedback({
        kind: data.ok ? 'ok' : 'error',
        message: data.ok
          ? `${label} aplicado (${data.mode === 'tcp' ? 'UDP Real' : 'Emulador HD2020'}).`
          : data.error ?? `No se pudo aplicar ${label}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Error de red al enviar el comando HD2020.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendProgramHD2020 = async (
    program: MatrixProgram,
    opts: { sessionStartMs?: number; silent?: boolean } = {}
  ) => {
    const silent = opts.silent ?? false;
    if (!silent) {
      setIsBusy(true);
      setFeedback(null);
    }
    try {
      const nowMs = Date.now();
      // Si el programa tiene un semáforo, se sube como programa MULTI-PÁGINA:
      // una página por segundo del ciclo (hold 1 s) en un único envío. La propia
      // tarjeta reproduce las páginas en orden y anima el contador sin apagarse,
      // sin LEDs residuales y sin transmisión en vivo.
      const animated = program.zones.some((z) => z.type === 'semaphore');
      const built = buildHD2020ProgramForProgram(program, config.width, config.height, {
        colorMode: config.colorMode ?? 0,
        effect: animated ? undefined : effectCodeFor(program.effect),
        nowMs,
        sessionStartMs: opts.sessionStartMs ?? nowMs,
        animate: animated,
      });
      const label = `HD2020 · Programa (${program.name})`;

      if (config.mode === 'emulator') {
        const guid = parseHD2020GuidHex(config.guid) ?? new Uint8Array(16);
        const packets = buildHD2020UploadPackets(guid, built.file, 1);
        const frames: ApiCommandFrame[] = packets.map((pkt) => {
          const cmd = pkt[6];
          return {
            cmdHex: `0x${cmd.toString(16).padStart(2, '0')}`,
            cmdName: hd2020CmdName(cmd),
            byteLength: pkt.length,
            hexDump: formatHD2020HexDump(pkt),
          };
        });
        appendLogFrames({ ok: true, mode: 'emulator', latencyMs: 0, txFrames: frames, rxFrames: [] }, label);
        if (!silent) {
          setFeedback({
            kind: 'ok',
            message: `Simulación lista: archivo ${built.file.length} B (${
              built.planes === 3 ? 'RGB' : built.planes === 2 ? 'dual' : 'monocromo'
            }), ${packets.length} tramas (FILE_START + ${Math.max(0, packets.length - 2)} FILE_DATA + FILE_END). Cambia a modo TCP real para enviarlo a la tarjeta.`,
          });
        }
        return;
      }

      const data = await huiduRequest<{
        ok: boolean;
        bytes?: number;
        chunks?: number;
        error?: string;
        txFrames?: ApiCommandFrame[];
        rxFrames?: ApiCommandFrame[];
      }>('/api/huidu/hd2020/upload', {
        ip: config.ip,
        port: config.port,
        mode: config.mode,
        guid: config.guid,
        file: bytesToHexString(built.file),
        width: config.width,
        height: config.height,
        brightness: config.brightness,
        colorMode: built.colorMode,
        // Ajusta geometría/color de la tarjeta solo si ya la detectamos y solo
        // en envíos manuales. En los reenvíos de la transmisión en vivo (silent)
        // NO se reenvía 0x13 SET_SCREEN_PARAMETER: reconfigurar la pantalla cada
        // segundo reinicializa el panel y el contenido "se apaga"/parpadea con
        // LEDs residuales a pleno brillo.
        screenParams: !silent && config.colorMode !== undefined,
      });
      if (!silent) {
        appendLogFrames({ ok: data.ok, mode: 'tcp', txFrames: data.txFrames, rxFrames: data.rxFrames }, label);
        setFeedback({
          kind: data.ok ? 'ok' : 'error',
          message: data.ok
            ? `Programa enviado a ${config.ip}:${config.port} (${data.bytes ?? built.file.length} B en ${
                data.chunks ?? 1
              } bloque(s)). La tarjeta mostrará el nuevo contenido.`
            : data.error ?? 'No se pudo subir el programa HD2020.',
        });
      } else if (!data.ok) {
        setIsLive(false);
        setFeedback({ kind: 'error', message: `${data.error ?? 'Error de red'} (transmisión en vivo detenida).` });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al renderizar o enviar el programa HD2020.';
      if (silent) {
        setIsLive(false);
        setFeedback({ kind: 'error', message: `Transmisión en vivo detenida: ${msg}` });
      } else {
        setFeedback({ kind: 'error', message: msg });
      }
    } finally {
      if (!silent) setIsBusy(false);
    }
  };

  /**
   * Envía el programa por el canal de ÁREA EN TIEMPO REAL (0x18/0x19/0x1A).
   * Refresca el framebuffer cada segundo SIN reescribir la flash del programa,
   * que es lo que provoca el apagado de ~1 s; así el contador avanza continuo.
   * La inicialización del área se manda solo en el primer tick (`setup`).
   */
  const handleSendRealtimeHD2020 = async (
    program: MatrixProgram,
    opts: { sessionStartMs?: number; silent?: boolean; setup?: boolean } = {}
  ) => {
    const silent = opts.silent ?? false;
    if (!silent) {
      setIsBusy(true);
      setFeedback(null);
    }
    try {
      const nowMs = Date.now();
      const colorMode = config.colorMode ?? 0;
      const semZone = program.zones.find((z) => z.type === 'semaphore');
      const hasLampFx =
        semZone?.type === 'semaphore' &&
        ((semZone.entryEffect ?? 'immediate') !== 'immediate' || (semZone.exitEffect ?? 'immediate') !== 'immediate');
      let image: Uint8ClampedArray;
      if (hasLampFx && semZone?.type === 'semaphore') {
        const canvas = document.createElement('canvas');
        canvas.width = config.width;
        canvas.height = config.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('No se pudo crear contexto 2D.');
        if (program.zones.length > 1) {
          const nonSem = { ...program, zones: program.zones.filter((z) => z.id !== semZone.id) };
          const base = renderProgramToImage(nonSem, config.width, config.height, nowMs, opts.sessionStartMs ?? nowMs);
          ctx.putImageData(new ImageData(new Uint8ClampedArray(base), config.width, config.height), 0, 0);
        } else {
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, config.width, config.height);
        }
        drawSemaphoreZoneAnimated(ctx, semZone, Math.max(0, (nowMs - (opts.sessionStartMs ?? nowMs)) / 1000));
        if (program.borderEnabled) {
          ctx.strokeStyle = program.borderColor || '#FFFFFF';
          ctx.lineWidth = 1;
          ctx.strokeRect(0.5, 0.5, config.width - 1, config.height - 1);
        }
        image = ctx.getImageData(0, 0, config.width, config.height).data;
      } else {
        const built = buildHD2020ProgramForProgram(program, config.width, config.height, {
          colorMode,
          effect: effectCodeFor(program.effect),
          nowMs,
          sessionStartMs: opts.sessionStartMs ?? nowMs,
        });
        image = built.image;
      }
      const { bitmap, planes } = buildHD2020RealtimeBitmap(
        image,
        config.width,
        config.height,
        colorMode
      );
      const label = `HD2020 · Tiempo real (${program.name})`;

      if (config.mode === 'emulator') {
        if (!silent) {
          setFeedback({
            kind: 'ok',
            message: `Simulación tiempo real: ${bitmap.length} B (${planes} plano(s)), área ${config.width}×${config.height}.`,
          });
        }
        return;
      }

      const data = await huiduRequest<{
        ok: boolean;
        bytes?: number;
        chunks?: number;
        error?: string;
        txFrames?: ApiCommandFrame[];
        rxFrames?: ApiCommandFrame[];
      }>('/api/huidu/hd2020/realtime', {
        ip: config.ip,
        port: config.port,
        mode: config.mode,
        guid: config.guid,
        width: config.width,
        height: config.height,
        planes,
        bitmap: bytesToHexString(bitmap),
        setup: opts.setup === true,
        transferId: (nowMs & 0xffff) || 1,
      });
      if (!silent) {
        appendLogFrames({ ok: data.ok, mode: 'tcp', txFrames: data.txFrames, rxFrames: data.rxFrames }, label);
        setFeedback({
          kind: data.ok ? 'ok' : 'error',
          message: data.ok
            ? `Área en tiempo real enviada a ${config.ip}:${config.port} (${data.bytes ?? bitmap.length} B, ${
                data.chunks ?? 1
              } bloque(s)).`
            : data.error ?? 'No se pudo refrescar el área en tiempo real.',
        });
      } else if (!data.ok) {
        setIsLive(false);
        setFeedback({ kind: 'error', message: `${data.error ?? 'Error de red'} (transmisión en vivo detenida).` });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al renderizar o enviar el área en tiempo real.';
      if (silent) {
        setIsLive(false);
        setFeedback({ kind: 'error', message: `Transmisión en vivo detenida: ${msg}` });
      } else {
        setFeedback({ kind: 'error', message: msg });
      }
    } finally {
      if (!silent) setIsBusy(false);
    }
  };

  const handleSendProgram = () => {
    if (!activeProgram) return;
    if (config.protocol === 'hd2020') {
      // Paso 1: envío de datos fijos. El programa se sube una sola vez y la
      // tarjeta lo muestra de forma estática. No se activa ninguna transmisión
      // en vivo desde aquí, porque el reenvío periódico hace que la tarjeta
      // borre y recargue la flash (parpadeo) y deja LEDs residuales.
      void handleSendProgramHD2020(activeProgram);
      return;
    }
    const xml = buildAddProgramXml(config.guid, activeProgram, config.width, config.height);
    dispatchXmlCommand(xml, `AddProgram (${activeProgram.name})`);
  };

  const handleToggleLive = () => {
    if (isLive) {
      setIsLive(false);
      setFeedback({ kind: 'ok', message: 'Transmisión en vivo detenida.' });
      return;
    }
    if (config.mode !== 'tcp' || config.protocol !== 'hd2020') {
      setFeedback({
        kind: 'error',
        message:
          'La transmisión en vivo requiere el modo "Red Real (Wi-Fi)" y el protocolo single-colour (UDP 6101). Detecta la tarjeta primero.',
      });
      return;
    }
    sessionStartRef.current = Date.now();
    // En el primer tick se inicializa el área en tiempo real (0x12/0x13 + definición
    // del área); los siguientes solo refrescan el bitmap, sin reiniciar el panel.
    realtimeSetupRef.current = true;
    setIsLive(true);
    setFeedback({
      kind: 'ok',
      message:
        'Transmisión en vivo activada: el contador/cuenta regresiva se refresca cada segundo por el área en tiempo real (sin recargar la flash).',
    });
  };

  // Refresca el programa activo cada segundo (o a ~120 ms durante la ventana
  // < 1 s del efecto de entrada/salida en los focos) por ÁREA EN TIEMPO REAL.
  useEffect(() => {
    if (!isLive) return;
    let cancelled = false;
    let timerId = 0;

    const nextDelayMs = (): number => {
      const sem = activeProgram.zones.find((z) => z.type === 'semaphore');
      if (!sem || sem.type !== 'semaphore') return 1000;
      const entry = sem.entryEffect ?? 'immediate';
      const exit = sem.exitEffect ?? 'immediate';
      const hasEntry = entry !== 'immediate';
      const hasExit = exit !== 'immediate';
      const hasWalkingOrRunningPed =
        sem.signalGreen === 'ped_walk' ||
        sem.signalGreen === 'ped_run' ||
        sem.signalRed === 'ped_walk' ||
        sem.signalYellow === 'ped_walk';
      if (!hasEntry && !hasExit && !hasWalkingOrRunningPed) return 1000;
      const elapsedSec = Math.max(0, (Date.now() - sessionStartRef.current) / 1000);
      const { phase, remaining } = semaphoreState(sem, elapsedSec);
      const phaseDur = Math.max(1, phase === 'red' ? sem.redSeconds : phase === 'green' ? sem.greenSeconds : sem.yellowSeconds);
      const phaseElapsed = Math.max(0, phaseDur - remaining);
      const transIn = semaphoreTransitionSec(sem, phaseDur, entry);
      const transOut = semaphoreTransitionSec(sem, phaseDur, exit);
      if ((hasEntry && phaseElapsed < transIn + 0.08) || (hasExit && remaining < transOut + 0.08)) {
        return 15;
      }
      if (hasWalkingOrRunningPed && phase === 'green') {
        const effSig = resolveSemaphoreSignal(sem, 'green', remaining);
        return effSig === 'ped_run' ? 120 : 250;
      }
      const msToNextBoundary = Math.max(40, Math.round((remaining - Math.floor(remaining)) * 1000) || 1000);
      return Math.min(500, msToNextBoundary);
    };

    const tick = async () => {
      if (cancelled) return;
      if (!liveBusyRef.current) {
        liveBusyRef.current = true;
        const needSetup = realtimeSetupRef.current;
        try {
          await handleSendRealtimeHD2020(activeProgram, {
            sessionStartMs: sessionStartRef.current,
            silent: true,
            setup: needSetup,
          });
          if (needSetup) realtimeSetupRef.current = false;
        } finally {
          liveBusyRef.current = false;
        }
      }
      if (!cancelled) {
        timerId = window.setTimeout(() => void tick(), nextDelayMs());
      }
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive, activeProgram, config.ip, config.port, config.mode, config.width, config.height, config.colorMode]);

  const handleTogglePower = (nextState: boolean) => {
    setConfig((prev) => ({ ...prev, screenOn: nextState }));
    if (config.protocol === 'hd2020') {
      void dispatchHd2020Command('power', nextState ? 'Encender pantalla' : 'Apagar pantalla', {
        on: nextState,
      });
      return;
    }
    const xml = buildScreenPowerXml(config.guid, nextState);
    dispatchXmlCommand(xml, nextState ? 'OpenScreen' : 'CloseScreen');
  };

  const handleApplyBrightness = (level: number) => {
    if (config.protocol === 'hd2020') {
      void dispatchHd2020Command('brightness', `Brillo ${level}%`, { level });
      return;
    }
    const xml = buildSetLuminanceXml(config.guid, level);
    dispatchXmlCommand(xml, `SetLuminancePloy (${level}%)`);
  };

  const handleSyncTime = () => {
    if (config.protocol === 'hd2020') {
      void dispatchHd2020Command('time', 'Sincronizar hora');
      return;
    }
    const xml = buildSetTimeInfoXml(config.guid);
    dispatchXmlCommand(xml, 'SetTimeInfo');
  };

  const handleGetDeviceInfo = () => {
    const xml = buildGetDeviceInfoXml(config.guid);
    dispatchXmlCommand(xml, 'GetDeviceInfo');
  };

  const handleSyncInfo = () => {
    if (config.protocol === 'hd2020') {
      void handleDetect();
      return;
    }
    handleGetDeviceInfo();
  };

  const handleUpdateActiveProgram = (patch: Partial<MatrixProgram>) => {
    setPrograms((prev) =>
      prev.map((p) => (p.id === activeProgram.id ? { ...p, ...patch } : p))
    );
  };

  const handleAddProgram = () => {
    const nextNum = programs.length + 1;
    const newProg: MatrixProgram = {
      id: `prog-${Date.now()}`,
      name: `Programa ${nextNum}`,
      durationSec: 12,
      borderEnabled: false,
      borderColor: '#22C55E',
      effect: 'scroll_left',
      exitEffect: 'immediate',
      zones: [
        {
          id: `z-${Date.now()}`,
          type: 'text',
          name: 'Texto Nuevo',
          x: 0,
          y: Math.floor(config.height * 0.25),
          width: config.width,
          height: Math.max(16, Math.floor(config.height * 0.5)),
          text: `MENSAJE ${nextNum}`,
          color: '#22C55E',
          fontSize: 16,
          bold: true,
          effect: 'scroll_left',
          speed: 5,
          align: 'center',
        },
      ],
    };
    setPrograms((prev) => [...prev, newProg]);
    setActiveProgramId(newProg.id);
    setSelectedZoneId(newProg.zones[0].id);
  };

  const handleDeleteProgram = (id: string) => {
    const filtered = programs.filter((p) => p.id !== id);
    if (filtered.length === 0) return;
    setPrograms(filtered);
    if (activeProgramId === id) {
      setActiveProgramId(filtered[0].id);
      setSelectedZoneId(filtered[0].zones[0]?.id ?? null);
    }
  };

  const handleAddZone = (type: 'text' | 'clock' | 'counter' | 'countdown' | 'semaphore') => {
    const id = `z-${Date.now()}`;
    let newZone: MatrixZone;
    if (type === 'text') {
      newZone = {
        id,
        type: 'text',
        name: 'Zona Texto',
        x: 0,
        y: 0,
        width: config.width,
        height: Math.min(28, config.height),
        text: 'NUEVO TEXTO LED',
        color: '#FFFFFF',
        fontSize: 14,
        bold: false,
        effect: 'immediate',
        speed: 5,
        align: 'center',
      };
    } else if (type === 'clock') {
      newZone = {
        id,
        type: 'clock',
        name: 'Reloj Digital',
        x: 0,
        y: Math.max(0, config.height - 24),
        width: config.width,
        height: Math.min(24, config.height),
        color: '#FFD60A',
        format: 'HH:mm:ss',
        fontSize: 14,
      };
    } else if (type === 'counter') {
      newZone = {
        id,
        type: 'counter',
        name: 'Contador',
        x: 0,
        y: 0,
        width: config.width,
        height: Math.min(28, config.height),
        color: '#22C55E',
        fontSize: 24,
        startSeconds: 0,
        format: 'seconds',
      };
    } else if (type === 'semaphore') {
      newZone = {
        id,
        type: 'semaphore',
        name: 'Semáforo',
        x: 0,
        y: 0,
        width: config.width,
        height: config.height,
        redSeconds: 25,
        greenSeconds: 20,
        yellowSeconds: 5,
        showCountdown: true,
        // Por defecto el número ocupa la altura máxima del panel.
        countdownSize: config.height,
        countdownStyle: 'seven',
        countdownThickness: 'normal',
        countdownFormat: 'seconds',
        signalRed: 'stop',
        signalYellow: 'warning',
        signalGreen: 'arrow_right',
        lampShape: 'circle',
        lampLayout: 'three',
        pedRunLastSeconds: 0,
        orientation: 'auto',
        offCenterDot: false,
        lampFaces: false,
        entryEffect: 'immediate',
        exitEffect: 'immediate',
        effectDurationMs: 500,
        effectSpeed: 2,
      };
    } else {
      newZone = {
        id,
        type: 'countdown',
        name: 'Cuenta Regresiva',
        x: 0,
        y: 0,
        width: config.width,
        height: Math.min(28, config.height),
        color: '#FF2E2E',
        fontSize: 24,
        durationSeconds: 60,
        format: 'seconds',
      };
    }

    if (type === 'semaphore') {
      // El semáforo ocupa los 6 módulos del panel y debe ser ESTÁTICO: si el
      // programa hereda un efecto de marquesina (scroll_left por defecto) el
      // panel desliza la imagen y el contador no se puede leer. También
      // sustituye las demás zonas para no mezclar contenido.
      handleUpdateActiveProgram({ zones: [newZone], effect: 'immediate' });
    } else if (type === 'counter' || type === 'countdown') {
      // Contador/cuenta regresiva deben ser estáticos: con marquesina el panel
      // desliza la imagen y el número "se desliza" en vez de contar.
      handleUpdateActiveProgram({ zones: [...activeProgram.zones, newZone], effect: 'immediate' });
    } else {
      handleUpdateActiveProgram({ zones: [...activeProgram.zones, newZone] });
    }
    setSelectedZoneId(newZone.id);
  };

  const handleDeleteZone = (zoneId: string) => {
    const remaining = activeProgram.zones.filter((z) => z.id !== zoneId);
    handleUpdateActiveProgram({ zones: remaining });
    if (selectedZoneId === zoneId) {
      setSelectedZoneId(remaining[0]?.id ?? null);
    }
  };

  const syncSemaphoreZonesToSize = (nextW: number, nextH: number) => {
    setPrograms((prev) =>
      prev.map((p) => ({
        ...p,
        zones: p.zones.map((z) => {
          if (z.type !== 'semaphore') return z;
          const swappedOrientation = (z.width > z.height) !== (nextW > nextH);
          const nextCountdownSize =
            swappedOrientation || z.countdownSize === undefined || z.countdownSize >= z.height
              ? nextH
              : Math.max(8, Math.min(nextH, z.countdownSize));
          return {
            ...z,
            x: 0,
            y: 0,
            width: nextW,
            height: nextH,
            countdownSize: nextCountdownSize,
          };
        }),
      }))
    );
  };

  const handleChangeScreenSize = (nextW: number, nextH: number) => {
    setConfig((prev) => ({ ...prev, width: nextW, height: nextH }));
    syncSemaphoreZonesToSize(nextW, nextH);
  };

  const handleUpdateZone = (zoneId: string, patch: Partial<MatrixZone>) => {
    const updated = activeProgram.zones.map((z) =>
      z.id === zoneId ? ({ ...z, ...patch } as MatrixZone) : z
    );
    handleUpdateActiveProgram({ zones: updated });
  };

  const handleInsertPixelZone = (pixelZone: PixelZoneConfig) => {
    handleUpdateActiveProgram({ zones: [...activeProgram.zones, pixelZone] });
    setSelectedZoneId(pixelZone.id);
    setActiveTab('controller');
    setFeedback({ kind: 'ok', message: 'Gráfico 32×32 insertado en el programa activo.' });
  };

  const navItems: Array<{ id: AppTab; label: string }> = [
    { id: 'controller', label: 'Controlador' },
    { id: 'editor', label: 'Editor Visual' },
    { id: 'semaphore', label: 'Semáforo' },
    { id: 'api-text', label: 'API Texto' },
    { id: 'pixeljoy', label: 'PixelJoy (BLE)' },
    { id: 'inspector', label: 'Inspector SDK' },
    { id: 'docs', label: 'Documentación' },
  ];

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-800 bg-[#0E131D]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text brand wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('controller');
            }}
            className="text-base sm:text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            Huidu Studio
          </a>

          {/* Zone 2: 4 clean single-line nav links */}
          <nav className="flex items-center gap-5 sm:gap-7 overflow-x-auto">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 ${
                  activeTab === item.id
                    ? 'text-slate-100 border-sky-500'
                    : 'text-slate-400 border-transparent hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary CTA */}
          <div className="shrink-0">
            <button
              type="button"
              disabled={isBusy}
              onClick={handleSendProgram}
              className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              Enviar al Panel
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 space-y-5">
        {feedback && (
          <div
            role="status"
            className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-4 ${
              feedback.kind === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
            }`}
          >
            <span>{feedback.message}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-slate-400 hover:text-slate-100 shrink-0"
            >
              Cerrar
            </button>
          </div>
        )}

        {activeTab === 'controller' && (
          <div className="flex flex-col lg:flex-row gap-6 items-start">
            <ControlSidebar
              config={config}
              onChangeConfig={(patch) => {
                const nextW = patch.width ?? config.width;
                const nextH = patch.height ?? config.height;
                setConfig((prev) => ({ ...prev, ...patch }));
                if (patch.width !== undefined || patch.height !== undefined) {
                  syncSemaphoreZonesToSize(nextW, nextH);
                }
              }}
              onDiscover={handleDiscover}
              onDetect={handleDetect}
              onSyncInfo={handleSyncInfo}
              onTogglePower={handleTogglePower}
              onApplyBrightness={handleApplyBrightness}
              onSyncTime={handleSyncTime}
              isBusy={isBusy}
              discoveredDevices={discoveredDevices}
              networkStatus={networkStatus}
              onRefreshNetwork={refreshNetworkStatus}
            />

            <div className="flex-1 min-w-0 w-full space-y-5">
              <LedMatrixPreview
                width={config.width}
                height={config.height}
                brightness={config.brightness}
                screenOn={config.screenOn}
                model={config.model}
                program={activeProgram}
                sessionStartMs={isLive ? sessionStartRef.current : null}
              />

              <ProgramStudio
                programs={programs}
                activeProgramId={activeProgram.id}
                selectedZoneId={selectedZoneId}
                screenWidth={config.width}
                screenHeight={config.height}
                onSelectProgram={(id) => {
                  setActiveProgramId(id);
                  const found = programs.find((p) => p.id === id);
                  setSelectedZoneId(found?.zones[0]?.id ?? null);
                }}
                onAddProgram={handleAddProgram}
                onDeleteProgram={handleDeleteProgram}
                onUpdateProgram={handleUpdateActiveProgram}
                onSelectZone={setSelectedZoneId}
                onAddZone={handleAddZone}
                onDeleteZone={handleDeleteZone}
                onUpdateZone={handleUpdateZone}
                onSendProgram={handleSendProgram}
                onChangeScreenSize={handleChangeScreenSize}
                isSending={isBusy}
                isLive={isLive}
                onToggleLive={handleToggleLive}
              />
            </div>
          </div>
        )}

        {activeTab === 'editor' && (
          <PixelEditorView
            screenWidth={config.width}
            screenHeight={config.height}
            onInsertPixelZone={handleInsertPixelZone}
          />
        )}

        {activeTab === 'semaphore' && (
          <SemaphoreStudio
            screenWidth={config.width}
            screenHeight={config.height}
            program={activeProgram}
            onChangeScreenSize={handleChangeScreenSize}
            onUpdateProgram={handleUpdateActiveProgram}
            onAddZone={handleAddZone}
            onUpdateZone={handleUpdateZone}
            onDeleteZone={handleDeleteZone}
            onSendProgram={handleSendProgram}
            isSending={isBusy}
            isLive={isLive}
            onToggleLive={handleToggleLive}
          />
        )}

        {activeTab === 'api-text' && <TextListApiView config={config} />}

        {activeTab === 'pixeljoy' && <PixelJoyView config={config} activeProgram={activeProgram} />}

        {activeTab === 'inspector' && (
          <SdkInspectorView
            logs={logs}
            guid={config.guid}
            onClearLogs={() => setLogs([])}
            onSendRawXml={(xml) => dispatchXmlCommand(xml, 'Comando XML Manual')}
            isBusy={isBusy}
          />
        )}

        {activeTab === 'docs' && <SdkDocsView />}
      </main>
    </div>
  );
}
