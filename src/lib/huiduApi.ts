/**
 * Capa única de acceso a la tarjeta.
 *
 * - Navegador (servidor Express): hace `fetch` a `/api/huidu/*` como siempre.
 * - Android (Capacitor): no hay servidor, así que reproduce en JS las mismas
 *   operaciones usando el plugin nativo `HuiduLink` para el I/O de sockets y la
 *   construcción de tramas de `hd2020Protocol`.
 *
 * El contrato (payload de entrada y objeto de respuesta) es idéntico al de los
 * endpoints del servidor, de forma que App.tsx no necesita distinción de plataforma.
 */
import {
  HD2020_CHUNK_SIZE,
  HD2020_DEFAULT_PORT,
  HD2020_MASK_DISCOVERY,
  buildHD2020BrightnessPayload,
  buildHD2020DiscoveryPacket,
  buildHD2020FileDataHeader,
  buildHD2020FileEndPayload,
  buildHD2020FileStartPayload,
  buildHD2020GetParametersPayload,
  buildHD2020Packet,
  buildHD2020RebootPayload,
  buildHD2020RealtimeSetupFrames,
  buildHD2020RealtimeStreamFrames,
  buildHD2020ScreenParamsPayload,
  buildHD2020ScreenPowerPayload,
  buildHD2020TimePayload,
  bytesToHex,
  formatHD2020GuidHex,
  formatHD2020HexDump,
  hd2020CmdName,
  hd2020ModelName,
  hd2020StatusName,
  parseHD2020GuidHex,
  parseHD2020Params,
  parseHD2020Reply,
  type HD2020Reply,
} from './hd2020Protocol';
import { HuiduLink, isNativeApp, type HuiduSdkFrame } from './huiduLink';

export interface ApiFrame {
  cmdHex: string;
  cmdName: string;
  byteLength: number;
  hexDump: string;
  xmlPayload?: string;
}

/** Petición POST unificada: fetch en web, implementación local en Android. */
export async function huiduRequest<T = unknown>(path: string, body: unknown): Promise<T> {
  if (isNativeApp) {
    return (await nativeRequest(path, body)) as T;
  }
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await res.json()) as T;
}

// ─────────────────────────────────────────────────────────────────────────────
// Utilidades
// ─────────────────────────────────────────────────────────────────────────────

type Body = Record<string, any>;

function hex2(n: number): string {
  return `0x${n.toString(16).padStart(2, '0')}`;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function randomUint32(): number {
  return (Math.random() * 0x100000000) >>> 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Construye un frame de log con el mismo formato que el inspector del servidor. */
function hdFrame(cmd: number, bytes: Uint8Array, xmlPayload?: string): ApiFrame {
  return {
    cmdHex: hex2(cmd),
    cmdName: hd2020CmdName(cmd),
    byteLength: bytes.length,
    hexDump: formatHD2020HexDump(bytes),
    ...(xmlPayload ? { xmlPayload } : {}),
  };
}

interface TransactResult {
  reply: HD2020Reply;
  raw: Uint8Array;
}

/**
 * Transacción UDP HD2020: envía un paquete y espera la respuesta con el mismo
 * comando, reintentando hasta `retries` veces (equivalente al Hd2020Session
 * del servidor, pero sobre el plugin nativo).
 */
async function udpTransact(
  host: string,
  port: number,
  cmd: number,
  guid: Uint8Array | null,
  payload: Uint8Array,
  timeoutMs: number,
  retries: number
): Promise<TransactResult | null> {
  const packet = buildHD2020Packet(cmd, guid, randomUint32(), payload);
  const hex = bytesToHex(packet);
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await HuiduLink.udpRequest({ host, port, hex, timeoutMs });
    if (res.hex) {
      const raw = hexToBytes(res.hex);
      const reply = parseHD2020Reply(raw);
      if (reply && reply.cmd === cmd) return { reply, raw };
    }
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Dispatcher
// ─────────────────────────────────────────────────────────────────────────────

async function nativeRequest(path: string, rawBody: unknown): Promise<unknown> {
  const body = (rawBody ?? {}) as Body;
  switch (path) {
    case '/api/huidu/discover':
      return localDiscover(body);
    case '/api/huidu/probe':
      return localProbe(body);
    case '/api/huidu/hd2020/command':
      return localHd2020Command(body);
    case '/api/huidu/hd2020/upload':
      return localHd2020Upload(body);
    case '/api/huidu/hd2020/realtime':
      return localHd2020Realtime(body);
    case '/api/huidu/command':
      return localSdkCommand(body);
    default:
      return { ok: false, error: `Ruta no soportada en Android: ${path}` };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Descubrimiento (UDP 6101 broadcast)
// ─────────────────────────────────────────────────────────────────────────────

async function localDiscover(body: Body): Promise<unknown> {
  const protocol = body.protocol === 'sdk2' ? 'sdk2' : 'hd2020';
  const mode = body.mode === 'tcp' ? 'tcp' : 'emulator';

  if (mode === 'emulator') {
    return {
      ok: true,
      mode: 'emulator',
      devices:
        protocol === 'hd2020'
          ? [
              {
                ip: '192.168.4.1',
                port: HD2020_DEFAULT_PORT,
                model: 'HD-W2',
                deviceId: EMULATOR_HD2020_GUID,
                name: 'Matriz LED Wi-Fi AP',
              },
            ]
          : [
              {
                ip: '192.168.6.1',
                port: 10001,
                model: 'HD-WF2',
                deviceId: 'HD-WF2-0842',
                name: 'Panel Recepción Wi-Fi AP',
              },
            ],
    };
  }

  if (protocol !== 'hd2020') {
    // Descubrimiento SDK (UDP 10001/9527) no implementado en Android por ahora.
    return { ok: true, mode: 'tcp', devices: [] };
  }

  const packet = buildHD2020DiscoveryPacket(randomUint32());
  const extraHost = typeof body.ip === 'string' ? body.ip : undefined;
  const { replies } = await HuiduLink.udpBroadcast({
    port: HD2020_DEFAULT_PORT,
    hex: bytesToHex(packet),
    windowMs: 2200,
    extraHost,
  });

  const devices: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (const r of replies) {
    const reply = parseHD2020Reply(hexToBytes(r.hex));
    if (!reply || reply.cmd !== 0x1b) continue;
    const guid = formatHD2020GuidHex(reply.guid);
    if (seen.has(guid)) continue;
    seen.add(guid);
    const params = parseHD2020Params(reply.payload);
    const model = params ? hd2020ModelName(params.model) : 'Huidu';
    devices.push({
      ip: r.from,
      port: HD2020_DEFAULT_PORT,
      guid,
      model,
      deviceId: guid,
      name: model,
      width: params && params.viewportWidth > 0 ? params.viewportWidth : undefined,
      height: params && params.viewportHeight > 0 ? params.viewportHeight : undefined,
      colorMode: params?.colorMode,
    });
  }
  return { ok: true, mode: 'tcp', devices };
}

// ─────────────────────────────────────────────────────────────────────────────
// Sonda (GET_PARAMETERS unicast)
// ─────────────────────────────────────────────────────────────────────────────

async function localProbe(body: Body): Promise<unknown> {
  const ip = typeof body.ip === 'string' ? body.ip : '192.168.4.1';
  const port = Number(body.port ?? HD2020_DEFAULT_PORT);
  const mode = body.mode === 'tcp' ? 'tcp' : 'emulator';
  const timeoutMs = clamp(Number(body.timeoutMs) || 3000, 500, 10000);

  if (mode === 'emulator') {
    return {
      ok: true,
      mode: 'emulator',
      detected: 'hd2020',
      ip,
      port,
      guid: EMULATOR_HD2020_GUID,
      model: 'HD-W2',
      width: 128,
      height: 64,
      colorMode: 0,
      txFrames: [],
      rxFrames: [],
    };
  }

  const payload = buildHD2020GetParametersPayload(HD2020_MASK_DISCOVERY);
  const result = await udpTransact(ip, port, 0x1b, null, payload, timeoutMs, 3);
  const txFrames = [hdFrame(0x1b, buildHD2020Packet(0x1b, null, 1, payload))];

  if (!result) {
    return {
      ok: false,
      mode: 'tcp',
      detected: 'unknown',
      ip,
      port,
      txFrames,
      rxFrames: [],
      error: `Sin respuesta de ${ip}:${port}. Verifica que estés conectado al Wi-Fi de la tarjeta.`,
    };
  }

  const rxFrames = [hdFrame(result.reply.cmd, result.raw)];
  const guid = formatHD2020GuidHex(result.reply.guid);
  if (result.reply.status !== 0) {
    return {
      ok: false,
      mode: 'tcp',
      detected: 'unknown',
      ip,
      port,
      guid,
      txFrames,
      rxFrames,
      error: `GET_PARAMETERS rechazado: ${hd2020StatusName(result.reply.status)}.`,
    };
  }
  const params = parseHD2020Params(result.reply.payload);
  return {
    ok: true,
    mode: 'tcp',
    detected: 'hd2020',
    ip,
    port,
    guid,
    model: params ? hd2020ModelName(params.model) : undefined,
    width: params && params.viewportWidth > 0 ? params.viewportWidth : undefined,
    height: params && params.viewportHeight > 0 ? params.viewportHeight : undefined,
    colorMode: params?.colorMode,
    txFrames,
    rxFrames,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Ajustes HD2020 (brillo, energía, hora, reinicio)
// ─────────────────────────────────────────────────────────────────────────────

async function localHd2020Command(body: Body): Promise<unknown> {
  const ip = typeof body.ip === 'string' ? body.ip : '192.168.4.1';
  const port = Number(body.port ?? HD2020_DEFAULT_PORT);
  const mode = body.mode === 'tcp' ? 'tcp' : 'emulator';
  const action = String(body.action ?? '');
  const timeoutMs = clamp(Number(body.timeoutMs) || 3000, 500, 10000);
  const guid = parseHD2020GuidHex(String(body.guid ?? ''));

  let cmd = 0;
  let payload: Uint8Array;
  switch (action) {
    case 'brightness':
      cmd = 0x15;
      payload = buildHD2020BrightnessPayload(Number(body.level) || 100);
      break;
    case 'power':
      cmd = 0x27;
      payload = buildHD2020ScreenPowerPayload(Boolean(body.on));
      break;
    case 'time':
      cmd = 0x14;
      payload = buildHD2020TimePayload(Math.floor(Date.now() / 1000));
      break;
    case 'reboot':
      cmd = 0x16;
      payload = buildHD2020RebootPayload(254);
      break;
    default:
      return { ok: false, error: `Acción HD2020 desconocida: "${action}".` };
  }

  if (mode === 'emulator') {
    const packet = buildHD2020Packet(cmd, guid, 1, payload);
    return { ok: true, mode: 'emulator', latencyMs: 8, txFrames: [hdFrame(cmd, packet)], rxFrames: [] };
  }

  if (!guid) {
    return { ok: false, error: 'Se requiere el GUID de la tarjeta (pulsa Detectar primero).' };
  }

  const result = await udpTransact(ip, port, cmd, guid, payload, timeoutMs, 3);
  const txFrames = [hdFrame(cmd, buildHD2020Packet(cmd, guid, 1, payload))];
  if (!result) {
    return { ok: false, mode: 'tcp', txFrames, rxFrames: [], error: 'Sin respuesta del controlador.' };
  }
  return {
    ok: result.reply.status === 0,
    mode: 'tcp',
    status: hex2(result.reply.status),
    statusName: hd2020StatusName(result.reply.status),
    txFrames,
    rxFrames: [hdFrame(result.reply.cmd, result.raw)],
    error: result.reply.status === 0 ? undefined : hd2020StatusName(result.reply.status),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Subida del programa (FILE_START → FILE_DATA* → FILE_END)
// ─────────────────────────────────────────────────────────────────────────────

async function localHd2020Upload(body: Body): Promise<unknown> {
  const ip = typeof body.ip === 'string' ? body.ip : '192.168.4.1';
  const port = Number(body.port ?? HD2020_DEFAULT_PORT);
  const mode = body.mode === 'tcp' ? 'tcp' : 'emulator';
  const timeoutMs = clamp(Number(body.timeoutMs) || 3000, 500, 12000);
  const screenParams = body.screenParams === true;
  const width = Number(body.width) || 0;
  const height = Number(body.height) || 0;
  const brightness = Number(body.brightness) || 100;
  const colorMode = Number(body.colorMode) || 0;
  const fileHex = String(body.file ?? '');
  const guid = parseHD2020GuidHex(String(body.guid ?? ''));

  if (!/^[0-9a-fA-F]+$/.test(fileHex) || fileHex.length % 2 !== 0) {
    return { ok: false, error: 'El archivo de programa no es hexadecimal válido.' };
  }
  const file = hexToBytes(fileHex);
  const chunkCount = Math.max(1, Math.ceil(file.length / HD2020_CHUNK_SIZE));

  if (mode === 'emulator') {
    return { ok: true, mode: 'emulator', bytes: file.length, chunks: chunkCount };
  }
  if (!guid) {
    return { ok: false, error: 'Se requiere el GUID de la tarjeta (pulsa Detectar primero).' };
  }

  const txFrames: ApiFrame[] = [];
  const rxFrames: ApiFrame[] = [];
  const retries = 4;

  if (screenParams && width > 0 && height > 0) {
    const spPayload = buildHD2020ScreenParamsPayload(width, height, brightness, colorMode);
    txFrames.push(hdFrame(0x13, buildHD2020Packet(0x13, guid, 1, spPayload)));
    const spRes = await udpTransact(ip, port, 0x13, guid, spPayload, timeoutMs, 2);
    if (spRes) rxFrames.push(hdFrame(spRes.reply.cmd, spRes.raw));
  }

  const fileId = (Math.random() * 0x10000) & 0xffff;

  let startPayload = buildHD2020FileStartPayload(fileId, chunkCount);
  txFrames.push(hdFrame(0x02, buildHD2020Packet(0x02, guid, 1, startPayload)));
  let startRes = await udpTransact(ip, port, 0x02, guid, startPayload, timeoutMs, retries);
  if (startRes) rxFrames.push(hdFrame(startRes.reply.cmd, startRes.raw));
  if (!startRes) return { ok: false, mode: 'tcp', error: 'Sin respuesta a FILE_START.', txFrames, rxFrames };
  if (startRes.reply.status === 3) {
    await sleep(10000);
    startRes = await udpTransact(ip, port, 0x02, guid, startPayload, timeoutMs, retries);
    if (!startRes) return { ok: false, mode: 'tcp', error: 'Sin respuesta a FILE_START (reintento).', txFrames, rxFrames };
    rxFrames.push(hdFrame(startRes.reply.cmd, startRes.raw));
  }
  if (startRes.reply.status !== 0) {
    return {
      ok: false,
      mode: 'tcp',
      error: `FILE_START rechazado: ${hd2020StatusName(startRes.reply.status)}.`,
      txFrames,
      rxFrames,
    };
  }

  let idx = 0;
  let budget = chunkCount * 2 + 8;
  while (idx < chunkCount) {
    const off = idx * HD2020_CHUNK_SIZE;
    const n = Math.min(HD2020_CHUNK_SIZE, file.length - off);
    const hdr = buildHD2020FileDataHeader(fileId, idx);
    const payload = new Uint8Array(hdr.length + n);
    payload.set(hdr, 0);
    payload.set(file.subarray(off, off + n), hdr.length);

    const res = await udpTransact(ip, port, 0x03, guid, payload, timeoutMs, retries);
    if (!res) return { ok: false, mode: 'tcp', error: `Sin respuesta a FILE_DATA #${idx}.`, txFrames, rxFrames };
    rxFrames.push(hdFrame(res.reply.cmd, res.raw));

    if (res.reply.status === 0) {
      idx++;
      continue;
    }
    if (res.reply.status === 6) {
      const next =
        res.reply.payload.length >= 2 ? res.reply.payload[0] | (res.reply.payload[1] << 8) : idx + 1;
      if (next < chunkCount && budget-- > 0) {
        idx = next;
        continue;
      }
      return { ok: false, mode: 'tcp', error: `FILE_DATA #${idx}: bloque inválido (${next}).`, txFrames, rxFrames };
    }
    if (res.reply.status === 3 || res.reply.status === 10) {
      await sleep(100);
      continue;
    }
    return {
      ok: false,
      mode: 'tcp',
      error: `FILE_DATA #${idx} rechazado: ${hd2020StatusName(res.reply.status)}.`,
      txFrames,
      rxFrames,
    };
  }

  const endPayload = buildHD2020FileEndPayload(fileId);
  txFrames.push(hdFrame(0x04, buildHD2020Packet(0x04, guid, 1, endPayload)));
  let endRes = await udpTransact(ip, port, 0x04, guid, endPayload, timeoutMs, retries);
  if (endRes) rxFrames.push(hdFrame(endRes.reply.cmd, endRes.raw));
  if (!endRes) return { ok: false, mode: 'tcp', error: 'Sin respuesta a FILE_END.', txFrames, rxFrames };
  if (endRes.reply.status === 3) {
    await sleep(100);
    endRes = await udpTransact(ip, port, 0x04, guid, endPayload, timeoutMs, retries);
    if (!endRes) return { ok: false, mode: 'tcp', error: 'Sin respuesta a FILE_END (reintento).', txFrames, rxFrames };
    rxFrames.push(hdFrame(endRes.reply.cmd, endRes.raw));
  }
  if (endRes.reply.status !== 0) {
    return {
      ok: false,
      mode: 'tcp',
      error: `FILE_END rechazado: ${hd2020StatusName(endRes.reply.status)}.`,
      txFrames,
      rxFrames,
    };
  }

  // Fija la luminancia absoluta tras subir el programa (0x15).
  const brPayload = buildHD2020BrightnessPayload(brightness);
  const brRes = await udpTransact(ip, port, 0x15, guid, brPayload, timeoutMs, 2);
  if (brRes) rxFrames.push(hdFrame(brRes.reply.cmd, brRes.raw));

  return { ok: true, mode: 'tcp', fileId, chunks: chunkCount, bytes: file.length, txFrames, rxFrames };
}

// ─────────────────────────────────────────────────────────────────────────────
// Área en tiempo real (0x18 / 0x19 / 0x1A)
// ─────────────────────────────────────────────────────────────────────────────

async function localHd2020Realtime(body: Body): Promise<unknown> {
  const ip = typeof body.ip === 'string' ? body.ip : '192.168.4.1';
  const port = Number(body.port ?? HD2020_DEFAULT_PORT);
  const mode = body.mode === 'tcp' ? 'tcp' : 'emulator';
  const timeoutMs = clamp(Number(body.timeoutMs) || 3000, 500, 12000);
  const width = Number(body.width) || 0;
  const height = Number(body.height) || 0;
  const planes = clamp(Number(body.planes) || 1, 1, 3);
  const setup = body.setup === true;
  const transferId = (Number(body.transferId) || (Date.now() & 0xffff)) & 0xffff;
  const bitmapHex = String(body.bitmap ?? '');
  const guid = parseHD2020GuidHex(String(body.guid ?? ''));

  if (width <= 0 || height <= 0) return { ok: false, error: 'Se requieren width y height válidos.' };
  if (!/^[0-9a-fA-F]*$/.test(bitmapHex) || bitmapHex.length % 2 !== 0) {
    return { ok: false, error: 'El bitmap no es hexadecimal válido.' };
  }

  const bitmap = hexToBytes(bitmapHex);
  if (mode === 'emulator') return { ok: true, mode: 'emulator', bytes: bitmap.length };
  if (!guid) return { ok: false, error: 'Se requiere el GUID de la tarjeta (pulsa Detectar primero).' };

  const frames = [
    ...(setup ? buildHD2020RealtimeSetupFrames(width, height, transferId) : []),
    ...buildHD2020RealtimeStreamFrames(bitmap, width, height, planes, transferId),
  ];

  const txFrames: ApiFrame[] = [];
  const rxFrames: ApiFrame[] = [];
  for (const frame of frames) {
    txFrames.push(hdFrame(frame.cmd, buildHD2020Packet(frame.cmd, guid, 1, frame.payload)));
    const res = await udpTransact(ip, port, frame.cmd, guid, frame.payload, timeoutMs, 2);
    if (!res) {
      return {
        ok: false,
        mode: 'tcp',
        error: `Área en tiempo real: fallo en ${hd2020CmdName(frame.cmd)} (sin respuesta).`,
        txFrames,
        rxFrames,
      };
    }
    rxFrames.push(hdFrame(res.reply.cmd, res.raw));
    if (res.reply.status !== 0) {
      return {
        ok: false,
        mode: 'tcp',
        error: `Área en tiempo real: ${hd2020CmdName(frame.cmd)} (${hd2020StatusName(res.reply.status)}).`,
        txFrames,
        rxFrames,
      };
    }
  }

  return {
    ok: true,
    mode: 'tcp',
    bytes: bitmap.length,
    chunks: frames.filter((f) => f.cmd === 0x19).length,
    txFrames,
    rxFrames,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// SDK 2.0 (XML sobre TCP 10001)
// ─────────────────────────────────────────────────────────────────────────────

function toSdkFrames(frames: HuiduSdkFrame[]): ApiFrame[] {
  return frames.map((f) => ({
    cmdHex: f.cmdHex,
    cmdName: f.name,
    byteLength: f.hex.length >> 1,
    hexDump: formatHD2020HexDump(hexToBytes(f.hex)),
    ...(f.xml ? { xmlPayload: f.xml } : {}),
  }));
}

async function localSdkCommand(body: Body): Promise<unknown> {
  const ip = typeof body.ip === 'string' ? body.ip : '192.168.6.1';
  const port = Number(body.port || 10001);
  const mode = body.mode === 'tcp' ? 'tcp' : 'emulator';
  const xml = typeof body.xml === 'string' ? body.xml : '';
  if (!xml.trim()) return { ok: false, error: 'El payload XML del comando SDK es obligatorio.' };

  if (mode === 'emulator') {
    const guid = 'HD-7F3A-91C0-4B2E';
    const method = xml.match(/method="([^"]+)"/)?.[1] ?? 'Unknown';
    const resolved = xml.replace(/##GUID/g, guid);
    const responseXml = `<?xml version="1.0" encoding="utf-8"?>\n<sdk guid="${guid}">\n  <out result="kSuccess" method="${method}"/>\n</sdk>`;
    const tx = hexToBytes(uint16Frame(0x2001, 0x01000005, 8));
    const rx = hexToBytes(uint16Frame(0x2002, 0x01000005, 8));
    return {
      ok: true,
      mode: 'emulator',
      guid,
      latencyMs: 14,
      txFrames: [
        { cmdHex: '0x2001', cmdName: 'TransportVersionAsk', byteLength: 8, hexDump: formatHD2020HexDump(tx) },
        {
          cmdHex: '0x2003',
          cmdName: method,
          byteLength: resolved.length,
          hexDump: formatHD2020HexDump(new Uint8Array([...resolved].map((c) => c.charCodeAt(0)))),
          xmlPayload: resolved,
        },
      ],
      rxFrames: [
        { cmdHex: '0x2002', cmdName: 'TransportVersionAnswer', byteLength: 8, hexDump: formatHD2020HexDump(rx) },
        {
          cmdHex: '0x2004',
          cmdName: `${method}Answer`,
          byteLength: responseXml.length,
          hexDump: formatHD2020HexDump(new Uint8Array([...responseXml].map((c) => c.charCodeAt(0)))),
          xmlPayload: responseXml,
        },
      ],
    };
  }

  const timeoutMs = clamp(Number(body.timeoutMs) || 2800, 800, 10000);
  const result = await HuiduLink.sdkCommand({ host: ip, port, xml, timeoutMs });
  return {
    ok: result.ok,
    mode: 'tcp',
    guid: result.guid,
    latencyMs: 0,
    txFrames: toSdkFrames(result.tx),
    rxFrames: toSdkFrames(result.rx),
    ...(result.error ? { error: result.error } : {}),
  };
}

/** Cabecera SDK básica de 8 bytes (usada solo en la simulación del emulador). */
function uint16Frame(cmd: number, value: number, len: number): string {
  const b = new Uint8Array(len);
  b[0] = len & 0xff;
  b[1] = (len >> 8) & 0xff;
  b[2] = cmd & 0xff;
  b[3] = (cmd >> 8) & 0xff;
  b[4] = value & 0xff;
  b[5] = (value >> 8) & 0xff;
  b[6] = (value >> 16) & 0xff;
  b[7] = (value >> 24) & 0xff;
  return bytesToHex(b);
}

const EMULATOR_HD2020_GUID = '00FF0074F98D000D200001A46400001A';
