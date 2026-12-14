import express from 'express';
import net from 'net';
import dgram from 'dgram';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  HD2020_DEFAULT_PORT,
  HD2020_CHUNK_SIZE,
  HD2020_MASK_DISCOVERY,
  hd2020CmdName,
  hd2020StatusName,
  hd2020ModelName,
  buildHD2020Packet,
  buildHD2020GetParametersPayload,
  parseHD2020Reply,
  parseHD2020Params,
  buildHD2020BrightnessPayload,
  buildHD2020TimePayload,
  buildHD2020ScreenPowerPayload,
  buildHD2020RebootPayload,
  buildHD2020ScreenParamsPayload,
  buildHD2020FileStartPayload,
  buildHD2020FileDataHeader,
  buildHD2020FileEndPayload,
  buildHD2020RealtimeBitmap,
  buildHD2020RealtimeSetupFrames,
  buildHD2020RealtimeStreamFrames,
  formatHD2020GuidHex,
  parseHD2020GuidHex,
  formatHD2020HexDump,
  type HD2020Reply,
} from './src/lib/hd2020Protocol.ts';
import {
  renderTextListToRgba,
  type TextListAlign,
  type TextListFont,
  type TextListItem,
  type TextListLayout,
} from './src/lib/textListRender.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

const HUIDU_CMD = {
  TRANSPORT_VERSION_ASK: 0x2001,
  TRANSPORT_VERSION_ANSWER: 0x2002,
  SDK_CMD_ASK: 0x2003,
  SDK_CMD_ANSWER: 0x2004,
  HEARTBEAT_ASK: 0x2005,
  HEARTBEAT_ANSWER: 0x2006,
} as const;

// La cabecera SDK codifica la longitud total como uint16 Little-Endian (máx. 0xFFFF).
// Con 12 bytes de cabecera, el XML no puede exceder 0xFFFF - 12 bytes sin fragmentar.
const MAX_XML_BYTES = 0xffff - 12;

function isValidTargetHost(host: string): boolean {
  if (!host || typeof host !== 'string' || host.length > 253) return false;
  const ipv4Regex = /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)$/;
  const hostRegex = /^[a-zA-Z0-9.-]+$/;
  return ipv4Regex.test(host) || hostRegex.test(host);
}

function isValidPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535;
}

function encodeTransportVersionAsk(): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeUInt16LE(8, 0);
  buf.writeUInt16LE(HUIDU_CMD.TRANSPORT_VERSION_ASK, 2);
  buf.writeUInt32LE(0x01000005, 4);
  return buf;
}

function encodeSdkXmlAsk(xml: string): Buffer {
  const xmlBuf = Buffer.from(xml, 'utf-8');
  const totalLen = 12 + xmlBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt16LE(Math.min(totalLen, 0xffff), 0);
  header.writeUInt16LE(HUIDU_CMD.SDK_CMD_ASK, 2);
  header.writeUInt32LE(xmlBuf.length, 4);
  header.writeUInt32LE(0, 8);
  return Buffer.concat([header, xmlBuf]);
}

function formatHexDump(buf: Buffer, limit = 96): string {
  const slice = buf.subarray(0, limit);
  const lines: string[] = [];
  for (let i = 0; i < slice.length; i += 16) {
    const chunk = slice.subarray(i, i + 16);
    const offset = i.toString(16).padStart(4, '0');
    const hex = Array.from(chunk)
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join(' ');
    const ascii = Array.from(chunk)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
      .join('');
    lines.push(`${offset}  ${hex.padEnd(47, ' ')}  |${ascii}|`);
  }
  if (buf.length > limit) {
    lines.push(`... (+${buf.length - limit} bytes restantes)`);
  }
  return lines.join('\n');
}

function extractXmlFromHuiduFrame(buf: Buffer): { cmd: number; xml: string } {
  if (buf.length < 4) {
    return { cmd: 0, xml: '' };
  }
  const cmd = buf.readUInt16LE(2);
  if (cmd === HUIDU_CMD.SDK_CMD_ANSWER && buf.length >= 12) {
    return { cmd, xml: buf.subarray(12).toString('utf-8') };
  }
  return { cmd, xml: '' };
}

/**
 * Executes a real Huidu SDK 2.0 TCP transaction:
 * 1. Connect to ip:port
 * 2. Send 0x2001 Transport Version Ask -> await 0x2002
 * 3. Send 0x2003 GetIFVersion -> extract session GUID
 * 4. Send 0x2003 target XML command (replacing ##GUID if needed) -> await 0x2004
 */
async function sendHuiduTcpCommand(
  ip: string,
  port: number,
  xmlTemplate: string,
  timeoutMs = 2800
): Promise<{
  ok: boolean;
  guid: string;
  txFrames: Array<{ cmdHex: string; cmdName: string; byteLength: number; hexDump: string; xmlPayload?: string }>;
  rxFrames: Array<{ cmdHex: string; cmdName: string; byteLength: number; hexDump: string; xmlPayload?: string }>;
  latencyMs: number;
  error?: string;
}> {
  const startedAt = Date.now();
  const txFrames: Array<{ cmdHex: string; cmdName: string; byteLength: number; hexDump: string; xmlPayload?: string }> = [];
  const rxFrames: Array<{ cmdHex: string; cmdName: string; byteLength: number; hexDump: string; xmlPayload?: string }> = [];

  return new Promise((resolve) => {
    const socket = new net.Socket();
    let stage: 'version' | 'ifversion' | 'command' | 'done' = 'version';
    let sessionGuid = '##GUID';
    let bufferAcc = Buffer.alloc(0);
    let settled = false;

    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({
        ok,
        guid: sessionGuid,
        txFrames,
        rxFrames,
        latencyMs: Date.now() - startedAt,
        error,
      });
    };

    socket.setTimeout(timeoutMs);

    socket.on('timeout', () => {
      finish(
        false,
        `Tiempo de espera agotado (${timeoutMs} ms) conectando a ${ip}:${port}. Verifica estar en la red Wi-Fi del controlador Huidu.`
      );
    });

    socket.on('error', (err) => {
      finish(
        false,
        `Error TCP hacia ${ip}:${port}: ${err.message}. Si ejecutas esta app en la nube, descárgala y ejecútala en tu PC conectada al Wi-Fi de la tarjeta Huidu.`
      );
    });

    socket.on('connect', () => {
      const versionPacket = encodeTransportVersionAsk();
      txFrames.push({
        cmdHex: '0x2001',
        cmdName: 'TransportVersionAsk',
        byteLength: versionPacket.length,
        hexDump: formatHexDump(versionPacket),
      });
      socket.write(versionPacket);
    });

    socket.on('data', (chunk) => {
      bufferAcc = Buffer.concat([bufferAcc, chunk]);
      while (bufferAcc.length >= 4) {
        const expectedLen = bufferAcc.readUInt16LE(0);
        if (expectedLen < 4 || bufferAcc.length < expectedLen) {
          break;
        }
        const frame = bufferAcc.subarray(0, expectedLen);
        bufferAcc = bufferAcc.subarray(expectedLen);
        const { cmd, xml } = extractXmlFromHuiduFrame(frame);

        if (stage === 'version' && cmd === HUIDU_CMD.TRANSPORT_VERSION_ANSWER) {
          rxFrames.push({
            cmdHex: '0x2002',
            cmdName: 'TransportVersionAnswer',
            byteLength: frame.length,
            hexDump: formatHexDump(frame),
          });
          stage = 'ifversion';
          const ifXml = `<?xml version="1.0" encoding="utf-8"?><sdk guid="##GUID"><in method="GetIFVersion"><version value="1000000"/></in></sdk>`;
          const pkt = encodeSdkXmlAsk(ifXml);
          txFrames.push({
            cmdHex: '0x2003',
            cmdName: 'GetIFVersion',
            byteLength: pkt.length,
            hexDump: formatHexDump(pkt),
            xmlPayload: ifXml,
          });
          socket.write(pkt);
        } else if (stage === 'ifversion' && cmd === HUIDU_CMD.SDK_CMD_ANSWER) {
          const guidMatch = xml.match(/guid="([^"]+)"/i);
          if (guidMatch?.[1]) {
            sessionGuid = guidMatch[1];
          }
          rxFrames.push({
            cmdHex: '0x2004',
            cmdName: 'GetIFVersionAnswer',
            byteLength: frame.length,
            hexDump: formatHexDump(frame),
            xmlPayload: xml,
          });
          if (xmlTemplate.includes('method="GetIFVersion"')) {
            stage = 'done';
            finish(true);
            return;
          }
          stage = 'command';
          const resolvedXml = xmlTemplate.replace(/##GUID/g, sessionGuid);
          const cmdMatch = resolvedXml.match(/method="([^"]+)"/);
          const pkt = encodeSdkXmlAsk(resolvedXml);
          txFrames.push({
            cmdHex: '0x2003',
            cmdName: cmdMatch?.[1] ?? 'SdkCommand',
            byteLength: pkt.length,
            hexDump: formatHexDump(pkt),
            xmlPayload: resolvedXml,
          });
          socket.write(pkt);
        } else if (stage === 'command' && cmd === HUIDU_CMD.SDK_CMD_ANSWER) {
          const cmdMatch = xml.match(/method="([^"]+)"/);
          rxFrames.push({
            cmdHex: '0x2004',
            cmdName: `${cmdMatch?.[1] ?? 'Sdk'}Answer`,
            byteLength: frame.length,
            hexDump: formatHexDump(frame),
            xmlPayload: xml,
          });
          stage = 'done';
          finish(true);
          return;
        }
      }
    });

    socket.connect(port, ip);
  });
}

// ─── Transporte HD2020 / "simple colour" (UDP 6101) ─────────────────────────

interface HdFrameLog {
  cmdHex: string;
  cmdName: string;
  byteLength: number;
  hexDump: string;
  status?: string;
  statusName?: string;
}

interface HdDatagram {
  msg: Buffer;
  address: string;
  port: number;
}

function hex2(n: number): string {
  return `0x${n.toString(16).padStart(2, '0')}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sesión UDP contra una tarjeta single-colour. El socket queda atado a un
 * puerto efímero (la tarjeta responde a ese puerto) y se mantiene una cola de
 * datagramas entrantes para que `transact` espere la respuesta que coincide
 * con el comando y el message-id enviados (los mensajes ajenos se descartan).
 */
const execFileAsync = promisify(execFile);

interface LocalInterfaceInfo {
  name: string;
  address: string;
  netmask: string;
  broadcast: string;
}

interface MacWifiStatus {
  interfaceName: string;
  connected: boolean;
  ssid: string | null;
  ssidRedacted: boolean;
  router: string | null;
  security: string | null;
  knownHuiduSsids: string[];
}

/**
 * Calcula las direcciones de broadcast dirigido por subred (p. ej. 192.168.4.255)
 * además de 255.255.255.255. En macOS, 255.255.255.255 suele fallar con EHOSTUNREACH
 * mientras que el broadcast de subred sí alcanza las interfaces Wi-Fi/LAN activas.
 */
function getLocalBroadcastTargets(): {
  broadcasts: string[];
  localIps: string[];
  interfaces: LocalInterfaceInfo[];
} {
  const broadcasts = new Set<string>();
  const localIps: string[] = [];
  const interfaces: LocalInterfaceInfo[] = [];
  const ifaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      localIps.push(entry.address);
      const ipParts = entry.address.split('.').map(Number);
      const maskParts = entry.netmask.split('.').map(Number);
      let bcast = '255.255.255.255';
      if (ipParts.length === 4 && maskParts.length === 4) {
        bcast = ipParts.map((oct, i) => (oct | (~maskParts[i] & 0xff)) & 0xff).join('.');
        broadcasts.add(bcast);
      }
      interfaces.push({
        name,
        address: entry.address,
        netmask: entry.netmask,
        broadcast: bcast,
      });
    }
  }
  broadcasts.add('255.255.255.255');
  return { broadcasts: Array.from(broadcasts), localIps, interfaces };
}

/**
 * En macOS 15+, la privacidad de "Red local" rechaza de inmediato con EHOSTUNREACH/EPERM
 * cualquier paquete hacia una IP de la subred activa cuando el proceso padre no tiene permiso.
 */
async function isLocalNetworkBlockedOnMac(interfaces: LocalInterfaceInfo[]): Promise<boolean> {
  if (process.platform !== 'darwin' || interfaces.length === 0) return false;
  const preferred = interfaces.find((i) => !i.address.startsWith('169.254.')) ?? interfaces[0];
  const parts = preferred.address.split('.').map(Number);
  if (parts.length !== 4) return false;
  const peerIp = `${parts[0]}.${parts[1]}.${parts[2]}.${parts[3] === 1 ? 2 : 1}`;
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    const finish = (blocked: boolean) => {
      try {
        sock.close();
      } catch {
        // ignorar
      }
      resolve(blocked);
    };
    sock.once('error', (err: NodeJS.ErrnoException) => {
      finish(err.code === 'EHOSTUNREACH' || err.code === 'EPERM');
    });
    sock.bind(0, () => {
      sock.send(Buffer.from([0]), 9, peerIp, (err: NodeJS.ErrnoException | null) => {
        finish(!!err && (err.code === 'EHOSTUNREACH' || err.code === 'EPERM'));
      });
    });
  });
}

function formatUdpNetworkError(err: unknown, fallback = 'Error UDP.'): string {
  const errno = err as NodeJS.ErrnoException | undefined;
  if (process.platform === 'darwin' && (errno?.code === 'EHOSTUNREACH' || errno?.code === 'EPERM')) {
    return `macOS bloqueó el acceso a la Red Local (${errno.code}). Si ejecutaste la app desde Antigravity, ábrela con "Iniciar en Mac.command" o desde Terminal.app para que macOS permita la Red Local.`;
  }
  return err instanceof Error ? err.message : fallback;
}

async function getMacWifiStatus(): Promise<MacWifiStatus | null> {
  if (process.platform !== 'darwin') return null;
  try {
    let wifiDev = 'en0';
    try {
      const { stdout: ports } = await execFileAsync('networksetup', ['-listallhardwareports'], { timeout: 1500 });
      const match = ports.match(/Hardware Port: Wi-Fi\nDevice: (\S+)/);
      if (match?.[1]) wifiDev = match[1];
    } catch {
      // usar en0 por defecto
    }

    const { stdout: summary } = await execFileAsync('ipconfig', ['getsummary', wifiDev], { timeout: 1500 });
    const connected = /LinkStatusActive\s*:\s*TRUE/i.test(summary);
    const router = summary.match(/Router\s*:\s*([0-9.]+)/)?.[1] ?? null;
    const security = summary.match(/Security\s*:\s*(\S+)/)?.[1] ?? null;
    const rawSsid = summary.match(/^\s*SSID\s*:\s*(.+)$/m)?.[1]?.trim() ?? null;
    const ssidRedacted = rawSsid === '<redacted>';
    const ssid = rawSsid && !ssidRedacted ? rawSsid : null;

    let knownHuiduSsids: string[] = [];
    try {
      const { stdout: pref } = await execFileAsync(
        'networksetup',
        ['-listpreferredwirelessnetworks', wifiDev],
        { timeout: 1500 }
      );
      knownHuiduSsids = pref
        .split('\n')
        .slice(1)
        .map((s) => s.trim())
        .filter((s) => /^(WF|HD|HUIDU)/i.test(s));
    } catch {
      // ignorar si no se pueden leer redes preferidas
    }

    return {
      interfaceName: wifiDev,
      connected,
      ssid,
      ssidRedacted,
      router,
      security,
      knownHuiduSsids,
    };
  } catch {
    return null;
  }
}

class Hd2020Session {
  private socket: dgram.Socket;
  private inbox: HdDatagram[] = [];
  private wake: (() => void) | null = null;
  private msgId = (Math.random() * 0xffffffff) >>> 0;

  readonly txFrames: HdFrameLog[] = [];
  readonly rxFrames: HdFrameLog[] = [];

  private constructor(socket: dgram.Socket) {
    this.socket = socket;
    socket.on('error', () => {
      // Evita que errores asíncronos de socket (p. ej. EHOSTUNREACH) derriben el servidor;
      // los callbacks de send()/bind() propagan el error al caller correspondiente.
    });
    socket.on('message', (msg, rinfo) => {
      this.inbox.push({ msg: Buffer.from(msg), address: rinfo.address, port: rinfo.port });
      const w = this.wake;
      if (w) {
        this.wake = null;
        w();
      }
    });
  }

  static bind(): Promise<Hd2020Session> {
    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      const onError = (err: Error) => {
        try {
          socket.close();
        } catch {
          // ignorar
        }
        reject(err);
      };
      socket.once('error', onError);
      socket.bind(0, () => {
        socket.removeListener('error', onError);
        resolve(new Hd2020Session(socket));
      });
    });
  }

  close(): void {
    try {
      this.socket.close();
    } catch {
      // ignorar
    }
  }

  send(ip: string, port: number, data: Uint8Array): Promise<void> {
    return new Promise((resolve, reject) => {
      const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      this.socket.send(buf, 0, buf.length, port, ip, (err) => (err ? reject(err) : resolve()));
    });
  }

  /** Envía a las direcciones de difusión de todas las subredes locales + 255.255.255.255. */
  async broadcast(port: number, data: Uint8Array): Promise<void> {
    try {
      this.socket.setBroadcast(true);
    } catch {
      // ya activado o no soportado
    }
    const { broadcasts } = getLocalBroadcastTargets();
    const results = await Promise.allSettled(broadcasts.map((target) => this.send(target, port, data)));
    const anySent = results.some((r) => r.status === 'fulfilled');
    if (!anySent) {
      const firstRejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      throw firstRejected?.reason ?? new Error('No se pudo enviar difusión UDP en ninguna interfaz local.');
    }
  }

  recv(timeoutMs: number): Promise<HdDatagram | null> {
    if (this.inbox.length > 0) return Promise.resolve(this.inbox.shift()!);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.wake = null;
        resolve(null);
      }, timeoutMs);
      this.wake = () => {
        clearTimeout(timer);
        resolve(this.inbox.shift() ?? null);
      };
    });
  }

  /**
   * Envía una petición "HT" y espera la respuesta "HR" que coincide con cmd e
   * message-id. Reenvía la misma trama `retries` veces ante timeout o checksum.
   */
  async transact(
    ip: string,
    port: number,
    cmd: number,
    guid: Uint8Array | null,
    payload: Uint8Array,
    opts: { timeoutMs: number; retries: number }
  ): Promise<HD2020Reply | null> {
    const msgId = (this.msgId = (this.msgId + 1) >>> 0);
    const packet = buildHD2020Packet(cmd, guid, msgId, payload);
    this.txFrames.push({
      cmdHex: hex2(cmd),
      cmdName: hd2020CmdName(cmd),
      byteLength: packet.length,
      hexDump: formatHD2020HexDump(packet),
    });
    for (let attempt = 0; attempt < opts.retries; attempt++) {
      await this.send(ip, port, packet);
      const deadline = Date.now() + opts.timeoutMs;
      for (;;) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        const dg = await this.recv(remaining);
        if (!dg) break;
        const reply = parseHD2020Reply(new Uint8Array(dg.msg));
        if (!reply || reply.cmd !== cmd || reply.msgId !== msgId) continue;
        this.rxFrames.push({
          cmdHex: hex2(reply.cmd),
          cmdName: hd2020CmdName(reply.cmd),
          byteLength: reply.frameLen,
          hexDump: formatHD2020HexDump(new Uint8Array(dg.msg)),
          status: hex2(reply.status),
          statusName: hd2020StatusName(reply.status),
        });
        if (reply.status === 10) break; // CHECKSUM_ERROR: reenviar la misma trama
        return reply;
      }
    }
    return null;
  }
}

interface Hd2020Info {
  ok: boolean;
  guid?: string;
  model?: string;
  width?: number;
  height?: number;
  colorMode?: number;
  firmware?: string;
  error?: string;
}

/** GET_PARAMETERS (0x1B) unicast con GUID cero: obtiene GUID y parámetros. */
async function hd2020GetParams(
  session: Hd2020Session,
  ip: string,
  port: number,
  timeoutMs: number
): Promise<Hd2020Info> {
  const payload = buildHD2020GetParametersPayload(HD2020_MASK_DISCOVERY);
  const reply = await session.transact(ip, port, 0x1b, null, payload, { timeoutMs, retries: 3 });
  if (!reply) {
    return {
      ok: false,
      error: `Sin respuesta de ${ip}:${port}. Verifica que tu PC esté conectado al Wi-Fi de la tarjeta.`,
    };
  }
  const guid = formatHD2020GuidHex(reply.guid);
  if (reply.status !== 0) {
    return { ok: false, guid, error: `GET_PARAMETERS rechazado: ${hd2020StatusName(reply.status)}.` };
  }
  const params = parseHD2020Params(reply.payload);
  return {
    ok: true,
    guid,
    model: params ? hd2020ModelName(params.model) : undefined,
    width: params && params.viewportWidth > 0 ? params.viewportWidth : undefined,
    height: params && params.viewportHeight > 0 ? params.viewportHeight : undefined,
    colorMode: params?.colorMode,
    firmware: params?.firmware || undefined,
  };
}

interface Hd2020UploadResult {
  ok: boolean;
  fileId?: number;
  chunks?: number;
  error?: string;
}

/** Sube un archivo de programa: FILE_START -> FILE_DATA* -> FILE_END con reintentos. */
async function hd2020UploadFile(
  session: Hd2020Session,
  ip: string,
  port: number,
  guid: Uint8Array,
  file: Uint8Array,
  timeoutMs: number
): Promise<Hd2020UploadResult> {
  const fileId = (Math.random() * 0x10000) & 0xffff;
  const chunkCount = Math.max(1, Math.ceil(file.length / HD2020_CHUNK_SIZE));
  const retries = 4;

  let reply = await session.transact(
    ip,
    port,
    0x02,
    guid,
    buildHD2020FileStartPayload(fileId, chunkCount),
    { timeoutMs, retries }
  );
  if (!reply) return { ok: false, error: 'Sin respuesta a FILE_START.' };
  if (reply.status === 3) {
    await sleep(10000);
    reply = await session.transact(
      ip,
      port,
      0x02,
      guid,
      buildHD2020FileStartPayload(fileId, chunkCount),
      { timeoutMs, retries }
    );
    if (!reply) return { ok: false, error: 'Sin respuesta a FILE_START (reintento).' };
  }
  if (reply.status !== 0) {
    return { ok: false, error: `FILE_START rechazado: ${hd2020StatusName(reply.status)}.` };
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

    const rep = await session.transact(ip, port, 0x03, guid, payload, { timeoutMs, retries });
    if (!rep) return { ok: false, error: `Sin respuesta a FILE_DATA #${idx}.` };
    if (rep.status === 0) {
      idx++;
      continue;
    }
    if (rep.status === 6) {
      const next = rep.payload.length >= 2 ? rep.payload[0] | (rep.payload[1] << 8) : idx + 1;
      if (next < chunkCount && budget-- > 0) {
        idx = next; // la tarjeta indica desde qué bloque continuar
        continue;
      }
      return { ok: false, error: `FILE_DATA #${idx}: el controlador pidió un bloque inválido (${next}).` };
    }
    if (rep.status === 3 || rep.status === 10) {
      await sleep(100);
      continue; // ocupado / checksum: reenviar el mismo bloque
    }
    return { ok: false, error: `FILE_DATA #${idx} rechazado: ${hd2020StatusName(rep.status)}.` };
  }

  let endReply = await session.transact(ip, port, 0x04, guid, buildHD2020FileEndPayload(fileId), {
    timeoutMs,
    retries,
  });
  if (!endReply) return { ok: false, error: 'Sin respuesta a FILE_END.' };
  if (endReply.status === 3) {
    await sleep(100);
    endReply = await session.transact(ip, port, 0x04, guid, buildHD2020FileEndPayload(fileId), {
      timeoutMs,
      retries,
    });
    if (!endReply) return { ok: false, error: 'Sin respuesta a FILE_END (reintento).' };
  }
  if (endReply.status !== 0) {
    return { ok: false, error: `FILE_END rechazado: ${hd2020StatusName(endReply.status)}.` };
  }
  return { ok: true, fileId, chunks: chunkCount };
}

interface Hd2020Discovered {
  ip: string;
  port: number;
  guid: string;
  deviceId: string;
  name: string;
  model: string;
  width?: number;
  height?: number;
  colorMode?: number;
  rawHex: string;
}

/** Descubrimiento por difusión UDP 6101 (GET_PARAMETERS con GUID cero). */
async function hd2020Discover(windowMs: number, extraTarget?: string): Promise<Hd2020Discovered[]> {
  const session = await Hd2020Session.bind();
  const found: Hd2020Discovered[] = [];
  try {
    const msgId = (Math.random() * 0xffffffff) >>> 0;
    const packet = buildHD2020Packet(
      0x1b,
      null,
      msgId,
      buildHD2020GetParametersPayload(HD2020_MASK_DISCOVERY)
    );
    let anySent = false;
    let broadcastErr: unknown = null;
    try {
      await session.broadcast(HD2020_DEFAULT_PORT, packet);
      anySent = true;
    } catch (err) {
      broadcastErr = err;
    }
    if (extraTarget && isValidTargetHost(extraTarget)) {
      try {
        await session.send(extraTarget, HD2020_DEFAULT_PORT, packet);
        anySent = true;
      } catch {
        // ignorar destino extra inalcanzable
      }
    }
    if (!anySent && broadcastErr) {
      throw broadcastErr;
    }
    const deadline = Date.now() + windowMs;
    while (Date.now() < deadline) {
      const dg = await session.recv(deadline - Date.now());
      if (!dg) break;
      const reply = parseHD2020Reply(new Uint8Array(dg.msg));
      if (!reply || reply.cmd !== 0x1b) continue;
      const guidHex = formatHD2020GuidHex(reply.guid);
      if (found.some((d) => d.guid === guidHex)) continue;
      const params = parseHD2020Params(reply.payload);
      const model = params ? hd2020ModelName(params.model) : 'Huidu single-colour';
      found.push({
        ip: dg.address,
        port: HD2020_DEFAULT_PORT,
        guid: guidHex,
        deviceId: guidHex,
        name: `${model} (${dg.address})`,
        model,
        width: params && params.viewportWidth > 0 ? params.viewportWidth : undefined,
        height: params && params.viewportHeight > 0 ? params.viewportHeight : undefined,
        colorMode: params?.colorMode,
        rawHex: Buffer.from(dg.msg).subarray(0, 32).toString('hex').toUpperCase(),
      });
    }
  } finally {
    session.close();
  }
  return found;
}

function buildSimulatedResponse(xml: string, model: string, width: number, height: number): {
  guid: string;
  responseXml: string;
  cmdName: string;
} {
  const guid = 'HD-7F3A-91C0-4B2E';
  const methodMatch = xml.match(/method="([^"]+)"/);
  const method = methodMatch?.[1] ?? 'Unknown';

  if (method === 'GetIFVersion') {
    return {
      guid,
      cmdName: 'GetIFVersionAnswer',
      responseXml: `<?xml version="1.0" encoding="utf-8"?>\n<sdk guid="${guid}">\n  <out result="kSuccess" method="GetIFVersion">\n    <version value="1000000"/>\n  </out>\n</sdk>`,
    };
  }

  if (method === 'GetDeviceInfo') {
    return {
      guid,
      cmdName: 'GetDeviceInfoAnswer',
      responseXml: `<?xml version="1.0" encoding="utf-8"?>\n<sdk guid="${guid}">\n  <out result="kSuccess" method="GetDeviceInfo">\n    <device id="${model}-0842" model="${model}" name="Matriz Principal"/>\n    <version firmware="V7.4.18.0" fpga="V3.12"/>\n    <screen width="${width}" height="${height}" rotation="0"/>\n    <storage free="118.4 MB" total="128.0 MB"/>\n    <network wifiMode="AP+STA" port="10001"/>\n  </out>\n</sdk>`,
    };
  }

  return {
    guid,
    cmdName: `${method}Answer`,
    responseXml: `<?xml version="1.0" encoding="utf-8"?>\n<sdk guid="${guid}">\n  <out result="kSuccess" method="${method}"/>\n</sdk>`,
  };
}

/** GUID de ejemplo usado en el modo emulador (HD-W2 real de referencia). */
const EMULATOR_HD2020_GUID = '00FF0074F98D000D200001A46400001A';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', protocol: 'Huidu HD2020/Gen6 (single-colour, UDP 6101) + SDK 2.0 (XML/TCP 10001)' });
  });

  app.get('/api/network-status', async (_req, res) => {
    const { localIps, interfaces } = getLocalBroadcastTargets();
    const [localNetworkBlocked, wifi] = await Promise.all([
      isLocalNetworkBlockedOnMac(interfaces),
      getMacWifiStatus(),
    ]);
    res.json({
      ok: true,
      platform: process.platform,
      interfaces,
      localIps,
      localNetworkBlocked,
      wifi,
    });
  });

  // ── SDK 2.0 (XML sobre TCP 10001) ────────────────────────────────────────
  app.post('/api/huidu/command', async (req, res) => {
    const {
      ip = '192.168.6.1',
      port = 10001,
      xml = '',
      mode = 'emulator',
      model = 'HD-WF2',
      width = 128,
      height = 64,
    } = req.body ?? {};

    if (!isValidTargetHost(ip) || !isValidPort(Number(port))) {
      res.status(400).json({ ok: false, error: 'Dirección IP o puerto TCP inválido (1-65535).' });
      return;
    }
    if (typeof xml !== 'string' || !xml.trim()) {
      res.status(400).json({ ok: false, error: 'El payload XML del comando SDK es obligatorio.' });
      return;
    }
    if (Buffer.byteLength(xml, 'utf-8') > MAX_XML_BYTES) {
      res.status(400).json({
        ok: false,
        error: `El XML supera el límite de trama del SDK (${MAX_XML_BYTES} bytes). Reduce el número de zonas o divide el programa.`,
      });
      return;
    }

    if (mode === 'tcp') {
      const result = await sendHuiduTcpCommand(ip, Number(port), xml);
      res.json({ mode: 'tcp', ...result });
      return;
    }

    const sim = buildSimulatedResponse(xml, String(model), Number(width) || 128, Number(height) || 64);
    const txVersion = encodeTransportVersionAsk();
    const resolvedXml = xml.replace(/##GUID/g, sim.guid);
    const txSdk = encodeSdkXmlAsk(resolvedXml);

    const rxVersion = Buffer.alloc(8);
    rxVersion.writeUInt16LE(8, 0);
    rxVersion.writeUInt16LE(HUIDU_CMD.TRANSPORT_VERSION_ANSWER, 2);
    rxVersion.writeUInt32LE(0x01000005, 4);

    const rxXmlBuf = Buffer.from(sim.responseXml, 'utf-8');
    const rxHeader = Buffer.alloc(12);
    rxHeader.writeUInt16LE(Math.min(12 + rxXmlBuf.length, 0xffff), 0);
    rxHeader.writeUInt16LE(HUIDU_CMD.SDK_CMD_ANSWER, 2);
    rxHeader.writeUInt32LE(rxXmlBuf.length, 4);
    rxHeader.writeUInt32LE(0, 8);
    const rxSdk = Buffer.concat([rxHeader, rxXmlBuf]);

    const methodMatch = resolvedXml.match(/method="([^"]+)"/);

    res.json({
      ok: true,
      mode: 'emulator',
      guid: sim.guid,
      latencyMs: 14,
      txFrames: [
        {
          cmdHex: '0x2001',
          cmdName: 'TransportVersionAsk',
          byteLength: txVersion.length,
          hexDump: formatHexDump(txVersion),
        },
        {
          cmdHex: '0x2003',
          cmdName: methodMatch?.[1] ?? 'SdkCommand',
          byteLength: txSdk.length,
          hexDump: formatHexDump(txSdk),
          xmlPayload: resolvedXml,
        },
      ],
      rxFrames: [
        {
          cmdHex: '0x2002',
          cmdName: 'TransportVersionAnswer',
          byteLength: rxVersion.length,
          hexDump: formatHexDump(rxVersion),
        },
        {
          cmdHex: '0x2004',
          cmdName: sim.cmdName,
          byteLength: rxSdk.length,
          hexDump: formatHexDump(rxSdk),
          xmlPayload: sim.responseXml,
        },
      ],
    });
  });

  // ── Descubrimiento (HD2020 UDP 6101 / SDK 2.0 UDP 10001+9527) ────────────
  app.post('/api/huidu/discover', async (req, res) => {
    const mode = req.body?.mode === 'tcp' ? 'tcp' : 'emulator';
    const protocol = req.body?.protocol === 'sdk2' ? 'sdk2' : 'hd2020';
    const ip = typeof req.body?.ip === 'string' ? req.body.ip : undefined;

    if (mode === 'emulator') {
      res.json({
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
                {
                  ip: '192.168.1.145',
                  port: 10001,
                  model: 'HD-C16C',
                  deviceId: 'HD-C16C-2910',
                  name: 'Escaparate Principal LAN',
                },
              ],
      });
      return;
    }

    if (protocol === 'hd2020') {
      const { localIps, interfaces } = getLocalBroadcastTargets();
      const localNetworkBlocked = await isLocalNetworkBlockedOnMac(interfaces);
      if (localNetworkBlocked) {
        res.json({
          ok: false,
          mode: 'tcp',
          devices: [],
          localIps,
          localNetworkBlocked: true,
          error: formatUdpNetworkError({ code: 'EHOSTUNREACH' }),
        });
        return;
      }
      try {
        const devices = await hd2020Discover(2200, ip);
        res.json({ ok: true, mode: 'tcp', devices, localIps, localNetworkBlocked: false });
      } catch (err) {
        res.json({
          ok: false,
          mode: 'tcp',
          devices: [],
          localIps,
          localNetworkBlocked: false,
          error: formatUdpNetworkError(err, 'Error en el descubrimiento UDP 6101.'),
        });
      }
      return;
    }

    const { localIps: sdkLocalIps, interfaces: sdkInterfaces } = getLocalBroadcastTargets();
    const sdkBlocked = await isLocalNetworkBlockedOnMac(sdkInterfaces);
    if (sdkBlocked) {
      res.json({
        ok: false,
        mode: 'tcp',
        localIps: sdkLocalIps,
        localNetworkBlocked: true,
        devices: [],
        error: formatUdpNetworkError({ code: 'EHOSTUNREACH' }),
      });
      return;
    }

    // SDK 2.0: broadcast UDP en 10001 y 9527
    const discovered: Array<{ ip: string; port: number; rawHex: string }> = [];
    const socket = dgram.createSocket('udp4');

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve();
      }, 1500);

      socket.on('error', () => {
        clearTimeout(timer);
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve();
      });

      socket.on('message', (msg, rinfo) => {
        discovered.push({
          ip: rinfo.address,
          port: rinfo.port,
          rawHex: msg.subarray(0, 32).toString('hex').toUpperCase(),
        });
      });

      socket.bind(() => {
        try {
          socket.setBroadcast(true);
        } catch {
          // ignorar si broadcast no está disponible
        }
        const probe = encodeTransportVersionAsk();
        const { broadcasts } = getLocalBroadcastTargets();
        for (const target of broadcasts) {
          socket.send(probe, 0, probe.length, 10001, target, () => {});
          socket.send(probe, 0, probe.length, 9527, target, () => {});
        }
      });
    });

    res.json({
      ok: true,
      mode: 'tcp',
      localIps: getLocalBroadcastTargets().localIps,
      devices: discovered.map((d, idx) => ({
        ip: d.ip,
        port: 10001,
        model: 'Huidu LAN',
        deviceId: `DEV-${idx + 1}`,
        name: `Controlador ${d.ip}`,
      })),
    });
  });

  // ── Sonda HD2020 (GET_PARAMETERS unicast, GUID cero) ─────────────────────
  app.post('/api/huidu/probe', async (req, res) => {
    const ip = typeof req.body?.ip === 'string' ? req.body.ip : '192.168.4.1';
    const port = Number(req.body?.port ?? HD2020_DEFAULT_PORT);
    const mode = req.body?.mode === 'tcp' ? 'tcp' : 'emulator';
    const timeoutMs = Math.min(Math.max(Number(req.body?.timeoutMs) || 3000, 500), 10000);

    if (!isValidTargetHost(ip) || !isValidPort(port)) {
      res.status(400).json({ ok: false, error: 'Dirección IP o puerto UDP inválido (1-65535).' });
      return;
    }

    if (mode === 'emulator') {
      res.json({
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
      });
      return;
    }

    let session: Hd2020Session;
    try {
      session = await Hd2020Session.bind();
    } catch (err) {
      res.json({ ok: false, mode: 'tcp', detected: 'unknown', error: err instanceof Error ? err.message : 'Error UDP.' });
      return;
    }

    try {
      const info = await hd2020GetParams(session, ip, port, timeoutMs);
      let error = info.error;
      if (!info.ok) {
        const { interfaces } = getLocalBroadcastTargets();
        if (await isLocalNetworkBlockedOnMac(interfaces)) {
          error = formatUdpNetworkError({ code: 'EHOSTUNREACH' });
        }
      }
      if (info.ok && info.guid) {
        syncTextListTarget({
          ip,
          port,
          guid: info.guid,
          width: info.width && info.width > 0 ? info.width : undefined,
          height: info.height && info.height > 0 ? info.height : undefined,
          colorMode: info.colorMode,
          mode: 'tcp',
        });
      }
      res.json({
        mode: 'tcp',
        detected: info.ok ? 'hd2020' : 'unknown',
        ip,
        port,
        ...info,
        error,
        txFrames: session.txFrames,
        rxFrames: session.rxFrames,
      });
    } catch (err) {
      res.json({
        ok: false,
        mode: 'tcp',
        detected: 'unknown',
        ip,
        port,
        txFrames: session.txFrames,
        rxFrames: session.rxFrames,
        error: formatUdpNetworkError(err),
      });
    } finally {
      session.close();
    }
  });

  // ── HD2020: ajustes (brillo, energía, hora, reinicio) ────────────────────
  app.post('/api/huidu/hd2020/command', async (req, res) => {
    const ip = typeof req.body?.ip === 'string' ? req.body.ip : '192.168.4.1';
    const port = Number(req.body?.port ?? HD2020_DEFAULT_PORT);
    const mode = req.body?.mode === 'tcp' ? 'tcp' : 'emulator';
    const action = String(req.body?.action ?? '');
    const timeoutMs = Math.min(Math.max(Number(req.body?.timeoutMs) || 3000, 500), 10000);
    const guid = parseHD2020GuidHex(String(req.body?.guid ?? ''));

    if (!isValidTargetHost(ip) || !isValidPort(port)) {
      res.status(400).json({ ok: false, error: 'Dirección IP o puerto UDP inválido (1-65535).' });
      return;
    }

    let cmd = 0;
    let payload: Uint8Array;
    switch (action) {
      case 'brightness':
        cmd = 0x15;
        payload = buildHD2020BrightnessPayload(Number(req.body?.level) || 100);
        break;
      case 'power':
        cmd = 0x27;
        payload = buildHD2020ScreenPowerPayload(Boolean(req.body?.on));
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
        res.status(400).json({ ok: false, error: `Acción HD2020 desconocida: "${action}".` });
        return;
    }

    if (mode === 'emulator') {
      const packet = buildHD2020Packet(cmd, guid, 1, payload);
      res.json({
        ok: true,
        mode: 'emulator',
        latencyMs: 8,
        txFrames: [
          {
            cmdHex: hex2(cmd),
            cmdName: hd2020CmdName(cmd),
            byteLength: packet.length,
            hexDump: formatHD2020HexDump(packet),
          },
        ],
        rxFrames: [],
      });
      return;
    }

    if (!guid) {
      res.status(400).json({ ok: false, error: 'Se requiere el GUID de la tarjeta (pulsa Detectar primero).' });
      return;
    }

    let session: Hd2020Session;
    try {
      session = await Hd2020Session.bind();
    } catch (err) {
      res.json({ ok: false, mode: 'tcp', error: err instanceof Error ? err.message : 'Error UDP.' });
      return;
    }

    try {
      const reply = await session.transact(ip, port, cmd, guid, payload, { timeoutMs, retries: 3 });
      res.json({
        ok: !!reply && reply.status === 0,
        mode: 'tcp',
        latencyMs: 0,
        status: reply ? hex2(reply.status) : undefined,
        statusName: reply ? hd2020StatusName(reply.status) : undefined,
        txFrames: session.txFrames,
        rxFrames: session.rxFrames,
        error: reply ? (reply.status === 0 ? undefined : hd2020StatusName(reply.status)) : 'Sin respuesta del controlador.',
      });
    } catch (err) {
      res.json({
        ok: false,
        mode: 'tcp',
        latencyMs: 0,
        txFrames: session.txFrames,
        rxFrames: session.rxFrames,
        error: formatUdpNetworkError(err),
      });
    } finally {
      session.close();
    }
  });

  // ── HD2020: subida del programa (archivo HC/HP/HA) ───────────────────────
  app.post('/api/huidu/hd2020/upload', async (req, res) => {
    const ip = typeof req.body?.ip === 'string' ? req.body.ip : '192.168.4.1';
    const port = Number(req.body?.port ?? HD2020_DEFAULT_PORT);
    const mode = req.body?.mode === 'tcp' ? 'tcp' : 'emulator';
    const fileHex = String(req.body?.file ?? '');
    const timeoutMs = Math.min(Math.max(Number(req.body?.timeoutMs) || 3000, 500), 12000);
    const screenParams = req.body?.screenParams === true;
    const width = Number(req.body?.width) || 0;
    const height = Number(req.body?.height) || 0;
    const brightness = Number(req.body?.brightness) || 100;
    const colorMode = Number(req.body?.colorMode) || 0;
    const guid = parseHD2020GuidHex(String(req.body?.guid ?? ''));

    if (!isValidTargetHost(ip) || !isValidPort(port)) {
      res.status(400).json({ ok: false, error: 'Dirección IP o puerto UDP inválido (1-65535).' });
      return;
    }
    if (!/^[0-9a-fA-F]+$/.test(fileHex) || fileHex.length === 0 || fileHex.length % 2 !== 0) {
      res.status(400).json({ ok: false, error: 'El archivo de programa no es hexadecimal válido.' });
      return;
    }
    const file = Buffer.from(fileHex, 'hex');
    const chunks = Math.max(1, Math.ceil(file.length / HD2020_CHUNK_SIZE));

    if (mode === 'emulator') {
      res.json({ ok: true, mode: 'emulator', bytes: file.length, chunks });
      return;
    }

    if (!guid) {
      res.status(400).json({ ok: false, error: 'Se requiere el GUID de la tarjeta (pulsa Detectar primero).' });
      return;
    }

    let session: Hd2020Session;
    try {
      session = await Hd2020Session.bind();
    } catch (err) {
      res.json({ ok: false, mode: 'tcp', error: err instanceof Error ? err.message : 'Error UDP.' });
      return;
    }

    try {
      if (screenParams && width > 0 && height > 0) {
        await session.transact(
          ip,
          port,
          0x13,
          guid,
          buildHD2020ScreenParamsPayload(width, height, brightness, colorMode),
          { timeoutMs, retries: 2 }
        );
      }
      const result = await hd2020UploadFile(session, ip, port, guid, new Uint8Array(file), timeoutMs);
      // Fija la luminancia ABSOLUTA tras subir el programa: SET_SCREEN_PARAMETER
      // no garantiza un nivel estable y, si se repite el envío, el brillo puede
      // ir subiendo. 0x15 lo deja siempre en el valor configurado.
      if (result.ok) {
        await session.transact(ip, port, 0x15, guid, buildHD2020BrightnessPayload(brightness), {
          timeoutMs,
          retries: 2,
        });
      }
      res.json({
        mode: 'tcp',
        bytes: file.length,
        ...result,
        txFrames: session.txFrames,
        rxFrames: session.rxFrames,
      });
    } catch (err) {
      res.json({
        ok: false,
        mode: 'tcp',
        bytes: file.length,
        txFrames: session.txFrames,
        rxFrames: session.rxFrames,
        error: formatUdpNetworkError(err),
      });
    } finally {
      session.close();
    }
  });

  // ── HD2020: área en tiempo real (0x18/0x19/0x1A) ─────────────────────────
  // Refresca solo el bitmap sin reescribir el programa: evita el parpadeo y los
  // LEDs residuales que provoca la recarga de flash del modo programa.
  app.post('/api/huidu/hd2020/realtime', async (req, res) => {
    const ip = typeof req.body?.ip === 'string' ? req.body.ip : '192.168.4.1';
    const port = Number(req.body?.port ?? HD2020_DEFAULT_PORT);
    const mode = req.body?.mode === 'tcp' ? 'tcp' : 'emulator';
    const timeoutMs = Math.min(Math.max(Number(req.body?.timeoutMs) || 3000, 500), 12000);
    const width = Number(req.body?.width) || 0;
    const height = Number(req.body?.height) || 0;
    const planes = Math.min(Math.max(Number(req.body?.planes) || 1, 1), 3);
    const setup = req.body?.setup === true;
    const transferId = (Number(req.body?.transferId) || (Date.now() & 0xffff)) & 0xffff;
    const bitmapHex = String(req.body?.bitmap ?? '');
    const guid = parseHD2020GuidHex(String(req.body?.guid ?? ''));

    if (!isValidTargetHost(ip) || !isValidPort(port)) {
      res.status(400).json({ ok: false, error: 'Dirección IP o puerto UDP inválido (1-65535).' });
      return;
    }
    if (width <= 0 || height <= 0) {
      res.status(400).json({ ok: false, error: 'Se requieren width y height válidos.' });
      return;
    }
    if (!/^[0-9a-fA-F]*$/.test(bitmapHex) || bitmapHex.length % 2 !== 0) {
      res.status(400).json({ ok: false, error: 'El bitmap no es hexadecimal válido.' });
      return;
    }

    const bitmap = Buffer.from(bitmapHex, 'hex');
    if (mode === 'emulator') {
      res.json({ ok: true, mode: 'emulator', bytes: bitmap.length });
      return;
    }
    if (!guid) {
      res.status(400).json({ ok: false, error: 'Se requiere el GUID de la tarjeta (pulsa Detectar primero).' });
      return;
    }

    let session: Hd2020Session;
    try {
      session = await Hd2020Session.bind();
    } catch (err) {
      res.json({ ok: false, mode: 'tcp', error: err instanceof Error ? err.message : 'Error UDP.' });
      return;
    }

    try {
      const frames = [
        ...(setup ? buildHD2020RealtimeSetupFrames(width, height, transferId) : []),
        ...buildHD2020RealtimeStreamFrames(new Uint8Array(bitmap), width, height, planes, transferId),
      ];
      for (const frame of frames) {
        const reply = await session.transact(ip, port, frame.cmd, guid, frame.payload, {
          timeoutMs,
          retries: 2,
        });
        if (!reply || reply.status !== 0) {
          res.json({
            ok: false,
            mode: 'tcp',
            error: `Área en tiempo real: fallo en ${
              hd2020CmdName(frame.cmd)
            } (${reply ? hd2020StatusName(reply.status) : 'sin respuesta'}).`,
            txFrames: session.txFrames,
            rxFrames: session.rxFrames,
          });
          return;
        }
      }
      res.json({
        mode: 'tcp',
        ok: true,
        bytes: bitmap.length,
        chunks: frames.filter((f) => f.cmd === 0x19).length,
        txFrames: session.txFrames,
        rxFrames: session.rxFrames,
      });
    } catch (err) {
      res.json({
        ok: false,
        mode: 'tcp',
        txFrames: session.txFrames,
        rxFrames: session.rxFrames,
        error: formatUdpNetworkError(err),
      });
    } finally {
      session.close();
    }
  });

  // ── API REST: Lista de Texto en Tiempo Real ──────────────────────────────
  // Permite a cualquier cliente (UI al escribir, curl, POS, scripts) enviar
  // listas de texto y refrescar al instante el panel HD2020 vía área en tiempo real.
  interface TextListApiState {
    items: TextListItem[];
    target: {
      ip: string;
      port: number;
      guid: string;
      width: number;
      height: number;
      colorMode: number;
      mode: 'tcp' | 'emulator';
    };
    options: {
      layout: TextListLayout;
      font: TextListFont;
      color: string;
      align: TextListAlign;
      scale: 'auto' | number;
      numbered: boolean;
      intervalMs: number;
      autoPlay: boolean;
      activeIndex: number;
      tickerOffsetPx: number;
    };
    realtimeReadyKey: string | null;
    version: number;
    lastSentAt: string | null;
    lastPushMs: number | null;
    lastResult: {
      ok: boolean;
      mode: 'tcp' | 'emulator';
      bytes?: number;
      chunks?: number;
      visibleLines: string[];
      error?: string;
    } | null;
    recentRequests: Array<{
      id: string;
      method: string;
      path: string;
      at: string;
      itemCount: number;
      ok: boolean;
      summary: string;
    }>;
  }

  const textListState: TextListApiState = {
    items: [],
    target: {
      ip: '192.168.4.1',
      port: HD2020_DEFAULT_PORT,
      guid: '',
      width: 192,
      height: 32,
      colorMode: 2,
      mode: 'tcp',
    },
    options: {
      layout: 'stack',
      font: 'classic',
      color: '#00E640',
      align: 'left',
      scale: 'auto',
      numbered: false,
      intervalMs: 2500,
      autoPlay: true,
      activeIndex: 0,
      tickerOffsetPx: 0,
    },
    realtimeReadyKey: null,
    version: 1,
    lastSentAt: null,
    lastPushMs: null,
    lastResult: null,
    recentRequests: [],
  };

  const textListSseClients = new Set<express.Response>();
  let pushInFlight: Promise<{
    ok: boolean;
    mode: 'tcp' | 'emulator';
    bytes?: number;
    chunks?: number;
    visibleLines: string[];
    error?: string;
  }> | null = null;
  let queuedForceSetup = false;
  let queuedWaiters: Array<{
    resolve: (v: {
      ok: boolean;
      mode: 'tcp' | 'emulator';
      bytes?: number;
      chunks?: number;
      visibleLines: string[];
      error?: string;
    }) => void;
  }> = [];
  let textListTimer: NodeJS.Timeout | null = null;

  function publicTextListSnapshot() {
    return {
      ok: true,
      version: textListState.version,
      items: textListState.items,
      target: { ...textListState.target },
      options: { ...textListState.options },
      lastSentAt: textListState.lastSentAt,
      lastPushMs: textListState.lastPushMs,
      lastResult: textListState.lastResult,
      recentRequests: textListState.recentRequests,
    };
  }

  function broadcastTextListSse(): void {
    if (textListSseClients.size === 0) return;
    const payload = `data: ${JSON.stringify(publicTextListSnapshot())}\n\n`;
    for (const client of textListSseClients) {
      try {
        client.write(payload);
      } catch {
        textListSseClients.delete(client);
      }
    }
  }

  function recordTextListAudit(method: string, reqPath: string, ok: boolean, summary: string): void {
    textListState.recentRequests.unshift({
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
      method,
      path: reqPath,
      at: new Date().toISOString(),
      itemCount: textListState.items.length,
      ok,
      summary,
    });
    if (textListState.recentRequests.length > 15) {
      textListState.recentRequests.length = 15;
    }
  }

  function syncTextListTarget(patch: Partial<TextListApiState['target']>): void {
    const prev = textListState.target;
    const nextW = patch.width !== undefined && Number(patch.width) > 0 ? Math.round(Number(patch.width)) : prev.width;
    const nextH = patch.height !== undefined && Number(patch.height) > 0 ? Math.round(Number(patch.height)) : prev.height;
    const nextIp = typeof patch.ip === 'string' && isValidTargetHost(patch.ip) ? patch.ip : prev.ip;
    const nextPort = patch.port !== undefined && isValidPort(Number(patch.port)) ? Number(patch.port) : prev.port;
    const nextGuid = typeof patch.guid === 'string' ? patch.guid : prev.guid;
    const nextColorMode =
      patch.colorMode !== undefined ? Math.min(2, Math.max(0, Math.round(Number(patch.colorMode)))) : prev.colorMode;
    const nextMode = patch.mode === 'emulator' || patch.mode === 'tcp' ? patch.mode : prev.mode;

    if (nextIp !== prev.ip || nextPort !== prev.port || nextW !== prev.width || nextH !== prev.height || nextGuid !== prev.guid) {
      textListState.realtimeReadyKey = null;
    }
    textListState.target = {
      ip: nextIp,
      port: nextPort,
      guid: nextGuid,
      width: nextW,
      height: nextH,
      colorMode: nextColorMode,
      mode: nextMode,
    };
  }

  function parseItemsPayload(body: Record<string, unknown>): TextListItem[] | null {
    const rawList = Array.isArray(body.items) ? body.items : Array.isArray(body.list) ? body.list : null;
    if (rawList) {
      return rawList
        .map((entry): TextListItem => {
          if (typeof entry === 'string') return { text: entry };
          if (entry && typeof entry === 'object') {
            const obj = entry as Record<string, unknown>;
            return {
              text: String(obj.text ?? obj.label ?? obj.value ?? ''),
              color: typeof obj.color === 'string' ? obj.color : undefined,
            };
          }
          return { text: String(entry ?? '') };
        })
        .filter((it) => it.text.trim().length > 0);
    }
    if (typeof body.text === 'string') {
      const color = typeof body.color === 'string' ? body.color : undefined;
      return body.text
        .split(/\r?\n/)
        .map((line) => ({ text: line, color }))
        .filter((it) => it.text.trim().length > 0);
    }
    return null;
  }

  function applyTextListPatchFromBody(body: Record<string, unknown>): void {
    const targetSrc = body.target && typeof body.target === 'object' ? (body.target as Record<string, unknown>) : body;
    syncTextListTarget({
      ip: typeof targetSrc.ip === 'string' ? targetSrc.ip : undefined,
      port: targetSrc.port !== undefined ? Number(targetSrc.port) : undefined,
      guid: typeof targetSrc.guid === 'string' ? targetSrc.guid : undefined,
      width: targetSrc.width !== undefined ? Number(targetSrc.width) : undefined,
      height: targetSrc.height !== undefined ? Number(targetSrc.height) : undefined,
      colorMode: targetSrc.colorMode !== undefined ? Number(targetSrc.colorMode) : undefined,
      mode: targetSrc.mode === 'emulator' || targetSrc.mode === 'tcp' ? targetSrc.mode : undefined,
    });

    const optSrc = body.options && typeof body.options === 'object' ? (body.options as Record<string, unknown>) : body;
    const o = textListState.options;
    if (
      optSrc.layout === 'stack' ||
      optSrc.layout === 'carousel' ||
      optSrc.layout === 'ticker' ||
      optSrc.layout === 'single'
    ) {
      o.layout = optSrc.layout;
    }
    if (
      optSrc.font === 'classic' ||
      optSrc.font === 'bold' ||
      optSrc.font === 'compact' ||
      optSrc.font === 'tall'
    ) {
      o.font = optSrc.font;
    }
    if (typeof optSrc.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(optSrc.color.trim())) {
      o.color = optSrc.color.trim();
    }
    if (optSrc.align === 'left' || optSrc.align === 'center' || optSrc.align === 'right') {
      o.align = optSrc.align;
    }
    if (optSrc.scale === 'auto') {
      o.scale = 'auto';
    } else if (optSrc.scale !== undefined && Number.isFinite(Number(optSrc.scale))) {
      o.scale = Math.max(1, Math.min(4, Math.round(Number(optSrc.scale))));
    }
    if (typeof optSrc.numbered === 'boolean') o.numbered = optSrc.numbered;
    if (typeof optSrc.autoPlay === 'boolean') o.autoPlay = optSrc.autoPlay;
    if (optSrc.intervalMs !== undefined && Number.isFinite(Number(optSrc.intervalMs))) {
      o.intervalMs = Math.max(120, Math.min(30000, Math.round(Number(optSrc.intervalMs))));
    }
    if (optSrc.activeIndex !== undefined && Number.isFinite(Number(optSrc.activeIndex))) {
      o.activeIndex = Math.max(0, Math.round(Number(optSrc.activeIndex)));
    }
    if (optSrc.tickerOffsetPx !== undefined && Number.isFinite(Number(optSrc.tickerOffsetPx))) {
      o.tickerOffsetPx = Math.max(0, Math.round(Number(optSrc.tickerOffsetPx)));
    }
  }

  async function executeSingleTextListPush(forceSetup: boolean): Promise<{
    ok: boolean;
    mode: 'tcp' | 'emulator';
    bytes?: number;
    chunks?: number;
    visibleLines: string[];
    error?: string;
  }> {
    const started = Date.now();
    const { target, options, items } = textListState;
    const { rgba, visibleLines } = renderTextListToRgba(items, target.width, target.height, options);
    const { bitmap, planes } = buildHD2020RealtimeBitmap(rgba, target.width, target.height, target.colorMode);

    if (target.mode === 'emulator') {
      const resObj = { ok: true, mode: 'emulator' as const, bytes: bitmap.length, chunks: 1, visibleLines };
      textListState.lastSentAt = new Date().toISOString();
      textListState.lastPushMs = Date.now() - started;
      textListState.lastResult = resObj;
      return resObj;
    }

    let session: Hd2020Session;
    try {
      session = await Hd2020Session.bind();
    } catch (err) {
      const resObj = {
        ok: false,
        mode: 'tcp' as const,
        visibleLines,
        error: err instanceof Error ? err.message : 'Error UDP.',
      };
      textListState.lastResult = resObj;
      return resObj;
    }

    try {
      let guid = parseHD2020GuidHex(target.guid);
      if (!guid) {
        const probe = await hd2020GetParams(session, target.ip, target.port, 1600);
        if (probe.ok && probe.guid) {
          target.guid = probe.guid;
          guid = parseHD2020GuidHex(probe.guid);
        } else {
          const resObj = {
            ok: false,
            mode: 'tcp' as const,
            visibleLines,
            error:
              probe.error ??
              `No se encontró GUID ni respuesta en ${target.ip}:${target.port}. Pulsa Detectar o envía guid/mode=emulator.`,
          };
          textListState.lastResult = resObj;
          return resObj;
        }
      }
      if (!guid) {
        const resObj = { ok: false, mode: 'tcp' as const, visibleLines, error: 'GUID HD2020 inválido.' };
        textListState.lastResult = resObj;
        return resObj;
      }

      const readyKey = `${target.ip}:${target.port}:${target.width}x${target.height}:${target.guid}`;
      const needSetup = forceSetup || textListState.realtimeReadyKey !== readyKey;
      const transferId = (Date.now() & 0xffff) || 1;
      const frames = [
        ...(needSetup ? buildHD2020RealtimeSetupFrames(target.width, target.height, transferId) : []),
        ...buildHD2020RealtimeStreamFrames(bitmap, target.width, target.height, planes, transferId),
      ];

      for (const frame of frames) {
        const reply = await session.transact(target.ip, target.port, frame.cmd, guid, frame.payload, {
          timeoutMs: 2200,
          retries: 2,
        });
        if (!reply || reply.status !== 0) {
          textListState.realtimeReadyKey = null;
          const resObj = {
            ok: false,
            mode: 'tcp' as const,
            visibleLines,
            error: `Fallo HD2020 en ${hd2020CmdName(frame.cmd)} (${
              reply ? hd2020StatusName(reply.status) : 'sin respuesta'
            }).`,
          };
          textListState.lastResult = resObj;
          return resObj;
        }
      }

      textListState.realtimeReadyKey = readyKey;
      const resObj = {
        ok: true,
        mode: 'tcp' as const,
        bytes: bitmap.length,
        chunks: frames.filter((f) => f.cmd === 0x19).length,
        visibleLines,
      };
      textListState.lastSentAt = new Date().toISOString();
      textListState.lastPushMs = Date.now() - started;
      textListState.lastResult = resObj;
      return resObj;
    } catch (err) {
      textListState.realtimeReadyKey = null;
      const resObj = {
        ok: false,
        mode: 'tcp' as const,
        visibleLines,
        error: formatUdpNetworkError(err),
      };
      textListState.lastResult = resObj;
      return resObj;
    } finally {
      session.close();
    }
  }

  function enqueueTextListPush(forceSetup = false) {
    if (pushInFlight) {
      queuedForceSetup = queuedForceSetup || forceSetup;
      return new Promise<Awaited<ReturnType<typeof executeSingleTextListPush>>>((resolve) => {
        queuedWaiters.push({ resolve });
      });
    }

    const runLoop = async (initialSetup: boolean) => {
      let lastRes = await executeSingleTextListPush(initialSetup);
      while (queuedWaiters.length > 0) {
        const waiters = queuedWaiters;
        const nextSetup = queuedForceSetup;
        queuedWaiters = [];
        queuedForceSetup = false;
        lastRes = await executeSingleTextListPush(nextSetup);
        waiters.forEach((w) => w.resolve(lastRes));
      }
      pushInFlight = null;
      broadcastTextListSse();
      return lastRes;
    };

    pushInFlight = runLoop(forceSetup);
    return pushInFlight;
  }

  function syncTextListAnimationTimer(): void {
    if (textListTimer) {
      clearInterval(textListTimer);
      textListTimer = null;
    }
    const { items, options } = textListState;
    if (!options.autoPlay || items.length === 0) return;
    if (options.layout !== 'carousel' && options.layout !== 'ticker') return;
    if (options.layout === 'carousel' && items.length < 2) return;

    const tickMs =
      options.layout === 'ticker'
        ? Math.max(120, Math.min(400, Math.round(options.intervalMs || 180)))
        : Math.max(500, Math.min(30000, Math.round(options.intervalMs || 2500)));

    textListTimer = setInterval(() => {
      if (textListState.items.length === 0) return;
      if (textListState.options.layout === 'ticker') {
        textListState.options.tickerOffsetPx += 4;
      } else if (textListState.options.layout === 'carousel') {
        textListState.options.activeIndex = (textListState.options.activeIndex + 1) % textListState.items.length;
      }
      textListState.version += 1;
      void enqueueTextListPush(false);
    }, tickMs);
  }

  // CORS para que cualquier script/app externa pueda consumir /api/text-list
  app.use('/api/text-list', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/text-list', (_req, res) => {
    res.json(publicTextListSnapshot());
  });

  app.get('/api/text-list/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    textListSseClients.add(res);
    res.write(`data: ${JSON.stringify(publicTextListSnapshot())}\n\n`);
    req.on('close', () => {
      textListSseClients.delete(res);
    });
  });

  const handleSetTextList = async (req: express.Request, res: express.Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    applyTextListPatchFromBody(body);
    const parsed = parseItemsPayload(body);
    if (parsed !== null) {
      textListState.items = parsed;
      if (textListState.options.activeIndex >= Math.max(1, parsed.length)) {
        textListState.options.activeIndex = 0;
      }
      textListState.options.tickerOffsetPx = 0;
    } else if (!Array.isArray(body.items) && !Array.isArray(body.list) && typeof body.text !== 'string') {
      res.status(400).json({
        ok: false,
        error: 'Envía { "items": ["Línea 1", "Línea 2"] } o { "text": "Línea 1\\nLínea 2" }.',
      });
      return;
    }

    textListState.version += 1;
    syncTextListAnimationTimer();
    broadcastTextListSse();

    const shouldSend = body.send !== false;
    const pushResult = shouldSend ? await enqueueTextListPush(body.setup === true) : null;
    const ok = pushResult ? pushResult.ok : true;
    recordTextListAudit(
      req.method,
      '/api/text-list',
      ok,
      `${textListState.items.length} ítem(s) · ${textListState.options.layout}`
    );
    broadcastTextListSse();

    res.status(ok ? 200 : 502).json({
      ...publicTextListSnapshot(),
      ok,
      push: pushResult,
      error: pushResult?.error,
    });
  };

  app.post('/api/text-list', handleSetTextList);
  app.put('/api/text-list', handleSetTextList);

  app.post('/api/text-list/items', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    applyTextListPatchFromBody(body);
    const toAppend = parseItemsPayload(body);
    if (!toAppend || toAppend.length === 0) {
      res.status(400).json({ ok: false, error: 'Envía { "text": "..." } o { "items": [...] } no vacío.' });
      return;
    }
    const maxItems =
      body.maxItems !== undefined && Number.isFinite(Number(body.maxItems))
        ? Math.max(1, Math.round(Number(body.maxItems)))
        : 50;
    textListState.items = [...textListState.items, ...toAppend].slice(-maxItems);
    if (textListState.options.layout === 'single') {
      textListState.options.activeIndex = Math.max(0, textListState.items.length - 1);
    }
    textListState.version += 1;
    syncTextListAnimationTimer();
    broadcastTextListSse();

    const shouldSend = body.send !== false;
    const pushResult = shouldSend ? await enqueueTextListPush(body.setup === true) : null;
    const ok = pushResult ? pushResult.ok : true;
    recordTextListAudit('POST', '/api/text-list/items', ok, `+${toAppend.length} (${toAppend[0].text.slice(0, 28)})`);
    broadcastTextListSse();

    res.status(ok ? 200 : 502).json({
      ...publicTextListSnapshot(),
      ok,
      added: toAppend.length,
      push: pushResult,
      error: pushResult?.error,
    });
  });

  app.delete('/api/text-list/items/:index', async (req, res) => {
    const idx = Number(req.params.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= textListState.items.length) {
      res.status(404).json({ ok: false, error: `Índice ${req.params.index} fuera de rango.` });
      return;
    }
    const [removed] = textListState.items.splice(idx, 1);
    if (textListState.options.activeIndex >= Math.max(1, textListState.items.length)) {
      textListState.options.activeIndex = 0;
    }
    textListState.version += 1;
    syncTextListAnimationTimer();
    broadcastTextListSse();

    const pushResult = await enqueueTextListPush(false);
    recordTextListAudit('DELETE', `/api/text-list/items/${idx}`, pushResult.ok, `Eliminado "${removed?.text ?? ''}"`);
    broadcastTextListSse();

    res.status(pushResult.ok ? 200 : 502).json({
      ...publicTextListSnapshot(),
      ok: pushResult.ok,
      removed,
      push: pushResult,
      error: pushResult.error,
    });
  });

  app.delete('/api/text-list', async (_req, res) => {
    textListState.items = [];
    textListState.options.activeIndex = 0;
    textListState.options.tickerOffsetPx = 0;
    textListState.version += 1;
    syncTextListAnimationTimer();
    broadcastTextListSse();

    const pushResult = await enqueueTextListPush(false);
    recordTextListAudit('DELETE', '/api/text-list', pushResult.ok, 'Lista vaciada');
    broadcastTextListSse();

    res.status(pushResult.ok ? 200 : 502).json({
      ...publicTextListSnapshot(),
      ok: pushResult.ok,
      push: pushResult,
      error: pushResult.error,
    });
  });

  app.patch('/api/text-list/config', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    applyTextListPatchFromBody(body);
    textListState.version += 1;
    syncTextListAnimationTimer();
    broadcastTextListSse();

    const pushResult = body.send === true ? await enqueueTextListPush(body.setup === true) : null;
    const ok = pushResult ? pushResult.ok : true;
    recordTextListAudit('PATCH', '/api/text-list/config', ok, `Config ${textListState.target.width}×${textListState.target.height}`);
    broadcastTextListSse();

    res.status(ok ? 200 : 502).json({
      ...publicTextListSnapshot(),
      ok,
      push: pushResult,
      error: pushResult?.error,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Huidu LED Wi-Fi Studio server listening on http://localhost:${PORT}`);
  });
}

startServer();
