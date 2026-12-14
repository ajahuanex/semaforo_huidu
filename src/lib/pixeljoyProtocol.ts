/**
 * Implementación pura en TypeScript del protocolo BLE propietario de matrices LED
 * PixelJoy (framing A0/A1/A2/A3/A4/A9/AA, CRC-16/MODBUS, handshake CCHIP y
 * carga de PNG/texto), basado en `rgr4y/pixeljoy-ble` (v0.1.0).
 */

export const PIXELJOY_HEAD = {
  APP: 0xa0,
  DEV: 0xa1,
  MULTI: 0xa2,
  MULTI_ACK: 0xa3,
  MULTI_ACK_V2: 0xa4,
  GET_TIME: 0xa9,
  SEND_TIME: 0xaa,
} as const;

export const PIXELJOY_CMD = {
  SHAKE_HAND_FIRST: 0x00,
  SHAKE_HAND_SECOND: 0x01,
  CLEAR_DRAWING_BOARD: 0x02,
  FILL_RECT: 0x03,
  DRAW_PIXEL: 0x04,
  SEND_FILE: 0x07,
  DELETE_FILE: 0x08,
  SHOW_TEXT: 0x0a,
  SHOW_IMG: 0x0b,
  SHOW_GIF: 0x0c,
  SHOW_CLOCK: 0x0d,
  READ_PROPERTY: 0x10,
  SWITCH_LIGHT: 0x11,
  SEND_BRIGHTNESS: 0x13,
  SET_FLIP: 0x15,
  MUSIC_RHYTHM: 0x1a,
  DRAW_EDIT_DIY_PIC: 0x26,
  SYNC_TIME: 0x31,
  GET_FIRMWARE_VERSION: 0x41,
  SET_MULTI_PACK_V2: 0x45,
  START_SYNC_TIME: 0x4a,
  RHYTHMIC_SPECTRUM: 0x51,
  SET_TIME_ZONE: 0x8f,
} as const;

export interface PixelJoyRawModel {
  pid: string;
  width: number;
  height: number;
  chip: string;
  scan16: string;
  service16: string;
  write16: string;
  notify16: string;
}

export interface PixelJoyModel extends PixelJoyRawModel {
  name: string;
  scanUuid: string;
  serviceUuid: string;
  writeUuid: string;
  notifyUuid: string;
}

export function pixeljoyUuid16(short16: string): string {
  return `0000${short16.toLowerCase()}-0000-1000-8000-00805f9b34fb`;
}

const RAW_PIXELJOY_MODELS: readonly PixelJoyRawModel[] = [
  { pid: 'P082', width: 96, height: 16, chip: 'AC695x', scan16: 'C082', service16: 'E082', write16: 'A082', notify16: 'F082' },
  { pid: 'P085', width: 64, height: 16, chip: '085', scan16: 'C085', service16: 'E085', write16: 'A085', notify16: 'F085' },
  { pid: 'P087', width: 64, height: 20, chip: 'AC635x', scan16: 'C087', service16: 'E087', write16: 'A087', notify16: 'F087' },
  { pid: 'P088', width: 32, height: 16, chip: '088', scan16: 'C088', service16: 'E088', write16: 'A088', notify16: 'F088' },
  { pid: 'P08D', width: 96, height: 16, chip: 'AC69x', scan16: 'C08D', service16: 'E08D', write16: 'A08D', notify16: 'F08D' },
  { pid: 'P08E', width: 64, height: 16, chip: 'AC6951C', scan16: 'C08E', service16: 'E08E', write16: 'A08E', notify16: 'F08E' },
  { pid: 'P08F', width: 32, height: 16, chip: 'AC6951C', scan16: 'C08F', service16: 'E08F', write16: 'A08F', notify16: 'F08F' },
  { pid: 'P090', width: 96, height: 16, chip: 'AC695x', scan16: 'C090', service16: 'E090', write16: 'A090', notify16: 'F090' },
  { pid: 'P092', width: 64, height: 32, chip: 'AC695x', scan16: 'C092', service16: 'E092', write16: 'A092', notify16: 'F092' },
  { pid: 'P095', width: 96, height: 32, chip: 'AC6951C', scan16: 'C095', service16: 'E095', write16: 'A095', notify16: 'F095' },
  { pid: 'P096', width: 128, height: 32, chip: 'AC6951C', scan16: 'C096', service16: 'E096', write16: 'A096', notify16: 'F096' },
  { pid: 'P097', width: 160, height: 32, chip: 'AC6951C', scan16: 'C097', service16: 'E097', write16: 'A097', notify16: 'F097' },
  { pid: 'P098', width: 192, height: 32, chip: 'AC6951C', scan16: 'C098', service16: 'E098', write16: 'A098', notify16: 'F098' },
  { pid: 'P099', width: 144, height: 16, chip: 'AC6951C', scan16: 'C099', service16: 'E099', write16: 'A099', notify16: 'F099' },
  { pid: 'P09A', width: 192, height: 16, chip: 'AC6951C', scan16: 'C09A', service16: 'E09A', write16: 'A09A', notify16: 'F09A' },
  { pid: 'P09E', width: 32, height: 32, chip: 'AC6951C', scan16: 'C09E', service16: 'E09E', write16: 'A09E', notify16: 'F09E' },
  { pid: 'P09F', width: 256, height: 32, chip: 'AC6951C', scan16: 'C09F', service16: 'E09F', write16: 'A09F', notify16: 'F09F' },
  { pid: 'P0A0', width: 384, height: 32, chip: 'AC6951C', scan16: 'C0A0', service16: 'E0A0', write16: 'A0A0', notify16: 'F0A0' },
  { pid: 'P0A2', width: 256, height: 32, chip: 'AC6951C', scan16: 'C0A2', service16: 'E0A2', write16: 'A0A2', notify16: 'F0A2' },
  { pid: 'P0A3', width: 384, height: 32, chip: 'AC6951C', scan16: 'C0A3', service16: 'E0A3', write16: 'A0A3', notify16: 'F0A3' },
  { pid: 'P0A4', width: 448, height: 32, chip: 'AC6951C', scan16: 'C0A4', service16: 'E0A4', write16: 'A0A4', notify16: 'F0A4' },
  { pid: 'P0A6', width: 192, height: 32, chip: 'AC6951C', scan16: 'C0A6', service16: 'E0A6', write16: 'A0A6', notify16: 'F0A6' },
  { pid: 'P0A7', width: 320, height: 32, chip: 'AC6951C', scan16: 'C0A7', service16: 'E0A7', write16: 'A0A7', notify16: 'F0A7' },
  { pid: 'P0AD', width: 96, height: 16, chip: 'AC6951C', scan16: 'C0AD', service16: 'E0AD', write16: 'A0AD', notify16: 'F0AD' },
  { pid: 'P0AE', width: 64, height: 16, chip: 'AC6951C', scan16: 'C0AE', service16: 'E0AE', write16: 'A0AE', notify16: 'F0AE' },
  { pid: 'P0AF', width: 32, height: 16, chip: 'AC6951C', scan16: 'C0AF', service16: 'E0AF', write16: 'A0AF', notify16: 'F0AF' },
  { pid: 'P0B4', width: 96, height: 16, chip: 'AC6951C', scan16: 'C0B4', service16: 'E0B4', write16: 'A0B4', notify16: 'F0B4' },
  { pid: 'P0B6', width: 192, height: 32, chip: 'AC6951C', scan16: 'C0B6', service16: 'E0B6', write16: 'A0B6', notify16: 'F0B6' },
  { pid: 'P0B7', width: 256, height: 32, chip: 'AC6951C', scan16: 'C0B7', service16: 'E0B7', write16: 'A0B7', notify16: 'F0B7' },
  { pid: 'P0B8', width: 96, height: 16, chip: 'AC6951C', scan16: 'C0B8', service16: 'E0B8', write16: 'A0B8', notify16: 'F0B8' },
  { pid: 'P0B9', width: 144, height: 16, chip: 'AC6951C', scan16: 'C0B9', service16: 'E0B9', write16: 'A0B9', notify16: 'F0B9' },
  { pid: 'P0BA', width: 192, height: 16, chip: 'AC6951C', scan16: 'C0BA', service16: 'E0BA', write16: 'A0BA', notify16: 'F0BA' },
  { pid: 'P0BB', width: 64, height: 32, chip: 'AC6951C', scan16: 'C0BB', service16: 'E0BB', write16: 'A0BB', notify16: 'F0BB' },
  { pid: 'P0BC', width: 96, height: 32, chip: 'AC6951C', scan16: 'C0BC', service16: 'E0BC', write16: 'A0BC', notify16: 'F0BC' },
  { pid: 'P0BD', width: 128, height: 32, chip: 'AC6951C', scan16: 'C0BD', service16: 'E0BD', write16: 'A0BD', notify16: 'F0BD' },
  { pid: 'P0BE', width: 192, height: 32, chip: 'AC6951C', scan16: 'C0BE', service16: 'E0BE', write16: 'A0BE', notify16: 'F0BE' },
  { pid: 'P0BF', width: 128, height: 32, chip: 'AC6951C', scan16: 'C0BF', service16: 'E0BF', write16: 'A0BF', notify16: 'F0BF' },
  { pid: 'P0C4', width: 384, height: 32, chip: 'AC6951C', scan16: 'C0C4', service16: 'E0C4', write16: 'A0C4', notify16: 'F0C4' },
  { pid: 'P0D5', width: 192, height: 64, chip: 'AC6951C', scan16: 'C0D5', service16: 'E0D5', write16: 'A0D5', notify16: 'F0D5' },
  { pid: 'P0DF', width: 64, height: 64, chip: 'AC6951C', scan16: 'C0DF', service16: 'E0DF', write16: 'A0DF', notify16: 'F0DF' },
];

export const PIXELJOY_MODELS: PixelJoyModel[] = RAW_PIXELJOY_MODELS.map((m) => ({
  ...m,
  name: `${m.pid}_XXX`,
  scanUuid: pixeljoyUuid16(m.scan16),
  serviceUuid: pixeljoyUuid16(m.service16),
  writeUuid: pixeljoyUuid16(m.write16),
  notifyUuid: pixeljoyUuid16(m.notify16),
}));

export function matchPixelJoyModelByName(deviceName: string | undefined): PixelJoyModel | null {
  if (!deviceName) return null;
  const upper = deviceName.toUpperCase();
  return PIXELJOY_MODELS.find((m) => upper.includes(m.pid)) ?? null;
}

/** Infiere las características UUID a partir de un nombre tipo P0xx o servicio E0xx. */
export function inferPixelJoyModelFromServiceHex(serviceHex4: string, width = 64, height = 16): PixelJoyModel {
  const suffix = serviceHex4.slice(-2).toUpperCase();
  return {
    pid: `P0${suffix}`,
    name: `P0${suffix}_XXX`,
    width,
    height,
    chip: 'BLE',
    scan16: `C0${suffix}`,
    service16: `E0${suffix}`,
    write16: `A0${suffix}`,
    notify16: `F0${suffix}`,
    scanUuid: pixeljoyUuid16(`C0${suffix}`),
    serviceUuid: pixeljoyUuid16(`E0${suffix}`),
    writeUuid: pixeljoyUuid16(`A0${suffix}`),
    notifyUuid: pixeljoyUuid16(`F0${suffix}`),
  };
}

/** CRC-16/MODBUS (polinomio reflejado 0xA001, semilla 0xFFFF). */
export function crc16Modbus(data: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] & 0xff;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
    }
  }
  return crc & 0xffff;
}

export function buildPixelJoyFrame(
  cmd: number,
  payload: Uint8Array = new Uint8Array(0),
  head: number = PIXELJOY_HEAD.APP
): Uint8Array {
  if (payload.length + 3 > 0xff) {
    throw new Error(`Payload PixelJoy demasiado grande para trama simple (${payload.length} B).`);
  }
  const body = new Uint8Array(3 + payload.length);
  body[0] = head & 0xff;
  body[1] = cmd & 0xff;
  body[2] = (payload.length + 3) & 0xff;
  body.set(payload, 3);
  const crc = crc16Modbus(body);
  const out = new Uint8Array(body.length + 2);
  out.set(body, 0);
  out[body.length] = crc & 0xff;
  out[body.length + 1] = (crc >> 8) & 0xff;
  return out;
}

export interface PixelJoyReply {
  head: number;
  cmd: number;
  payload: Uint8Array;
  raw: Uint8Array;
  crcOk: boolean;
}

export function parsePixelJoyReply(data: Uint8Array): PixelJoyReply {
  if (data.length <= 2) throw new Error('Notificación PixelJoy demasiado corta.');
  const head = data[0];
  if (head === PIXELJOY_HEAD.DEV) {
    if (data.length < 5 || data[2] !== data.length - 2) {
      throw new Error(`Longitud inválida en trama A1 (${data.length} B).`);
    }
    const crc = data[data.length - 2] | (data[data.length - 1] << 8);
    const expected = crc16Modbus(data.subarray(0, data.length - 2));
    return {
      head,
      cmd: data[1],
      payload: data.subarray(3, data.length - 2),
      raw: data,
      crcOk: crc === expected,
    };
  }
  if (
    head === PIXELJOY_HEAD.MULTI_ACK ||
    head === PIXELJOY_HEAD.MULTI_ACK_V2 ||
    head === PIXELJOY_HEAD.GET_TIME
  ) {
    return { head, cmd: data[1], payload: data.subarray(2), raw: data, crcOk: true };
  }
  throw new Error(`Cabecera BLE desconocida 0x${head.toString(16)}`);
}

const CCHIP_MAGIC = new Uint8Array([0x43, 0x43, 0x48, 0x49, 0x50]); // "CCHIP"

export function buildHandshakeFirst(): Uint8Array {
  return buildPixelJoyFrame(PIXELJOY_CMD.SHAKE_HAND_FIRST, CCHIP_MAGIC);
}

export function buildHandshakeSecond(firstReplyPayload: Uint8Array): Uint8Array {
  if (firstReplyPayload.length < 7) {
    throw new Error('Respuesta handshake 1 demasiado corta.');
  }
  const x = firstReplyPayload[5] ^ 0x24;
  const y = firstReplyPayload[6] ^ 0x4c;
  const p = new Uint8Array(7);
  p.set(CCHIP_MAGIC, 0);
  p[5] = x & 0xff;
  p[6] = y & 0xff;
  return buildPixelJoyFrame(PIXELJOY_CMD.SHAKE_HAND_SECOND, p);
}

export function isHandshakeSecondOk(secondReplyPayload: Uint8Array): boolean {
  return secondReplyPayload.length > 5 && secondReplyPayload[5] === 0;
}

export interface PixelJoyProperties {
  power: boolean;
  mode: number;
  brightness: number;
  verticalFlip: boolean;
  supportPackV2: boolean;
  supportNoResponseA4: boolean;
  packV2Num: number;
  preferredPackV2Num: number;
  support600Txt: boolean;
}

export function parsePixelJoyProperties(p: Uint8Array): PixelJoyProperties {
  const bit = (v: number, i: number) => ((v >> i) & 1) === 1;
  const f1 = p[8] ?? 0;
  const supportPackV2 = bit(f1, 2);
  const supportNoResponseA4 = bit(f1, 5);
  return {
    power: p[0] === 1,
    mode: p[3] ?? 0,
    brightness: p[6] || 1,
    verticalFlip: p[7] === 1,
    supportPackV2,
    supportNoResponseA4,
    packV2Num: p[9] ?? 1,
    preferredPackV2Num: !supportPackV2 ? 1 : supportNoResponseA4 ? 200 : 4,
    support600Txt: bit(f1, 7),
  };
}

export function buildReadProperty(): Uint8Array {
  return buildPixelJoyFrame(PIXELJOY_CMD.READ_PROPERTY, new Uint8Array([0x01]));
}

export function buildGetFirmwareVersion(): Uint8Array {
  return buildPixelJoyFrame(PIXELJOY_CMD.GET_FIRMWARE_VERSION, new Uint8Array([0x01]));
}

export function parsePixelJoyVersion(p: Uint8Array): string {
  if (p.length === 3) return `${p[0]}.${p[1]}.${p[2]}`;
  return new TextDecoder().decode(p).replace(/v/gi, '').trim();
}

export function buildSetMultiPackV2(enable: boolean, n: number): Uint8Array {
  return buildPixelJoyFrame(PIXELJOY_CMD.SET_MULTI_PACK_V2, new Uint8Array([enable ? 1 : 0, n & 0xff]));
}

export function buildPowerPacket(on: boolean): Uint8Array {
  return buildPixelJoyFrame(PIXELJOY_CMD.SWITCH_LIGHT, new Uint8Array([on ? 1 : 0]));
}

export function buildBrightnessPacket(level: number): Uint8Array {
  const clamped = Math.max(1, Math.min(100, Math.round(level)));
  return buildPixelJoyFrame(PIXELJOY_CMD.SEND_BRIGHTNESS, new Uint8Array([clamped]));
}

export function buildClearBoardPacket(): Uint8Array {
  return buildPixelJoyFrame(PIXELJOY_CMD.CLEAR_DRAWING_BOARD, new Uint8Array([0x01]));
}

export function buildMusicRhythmPacket(on: boolean, style = 1): Uint8Array {
  const clampedStyle = Math.max(1, Math.min(6, Math.round(style)));
  return buildPixelJoyFrame(PIXELJOY_CMD.MUSIC_RHYTHM, new Uint8Array([on ? 1 : 0, clampedStyle]));
}

/** Trama directa `0x51` (`RHYTHMIC_SPECTRUM`): 16 bandas (0..255) en `buf[3..18]`,
 *  procesada inline por el callback BLE del firmware AC695x sin respuesta `A1`. */
export function buildRhythmicSpectrumPacket(levels16: ArrayLike<number>): Uint8Array {
  const payload = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    const v = i < levels16.length ? levels16[i] : 0;
    payload[i] = Math.max(0, Math.min(255, Math.round(v)));
  }
  return buildPixelJoyFrame(PIXELJOY_CMD.RHYTHMIC_SPECTRUM, payload);
}

export function buildShowClockPacket(
  style: number,
  h24: boolean,
  showDate: boolean,
  rgb: [number, number, number]
): Uint8Array {
  const s = Math.max(0, Math.min(9, Math.round(style)));
  return buildPixelJoyFrame(
    PIXELJOY_CMD.SHOW_CLOCK,
    new Uint8Array([s, h24 ? 1 : 0, showDate ? 1 : 0, rgb[0] & 0xff, rgb[1] & 0xff, rgb[2] & 0xff])
  );
}

export function buildTimeReplyPacket(unixMs = Date.now()): Uint8Array {
  const p = new Uint8Array(8);
  const dv = new DataView(p.buffer);
  dv.setBigUint64(0, BigInt(Math.round(unixMs)), true);
  return buildPixelJoyFrame(0x01, p, PIXELJOY_HEAD.SEND_TIME);
}

export function buildSyncTimePacket(now = new Date()): Uint8Array {
  const p = new Uint8Array(15);
  const dv = new DataView(p.buffer);
  dv.setUint16(0, now.getFullYear(), false); // >H
  p[2] = now.getMonth() + 1;
  p[3] = now.getDate();
  p[4] = now.getHours();
  p[5] = now.getMinutes();
  p[6] = now.getSeconds();
  p[7] = (now.getDay() + 6) % 7; // Mon=0..Sun=6
  dv.setBigUint64(7, BigInt(now.getTime()), true);
  return buildPixelJoyFrame(PIXELJOY_CMD.SYNC_TIME, p);
}

function lvName(name: string): Uint8Array {
  const encoded = new TextEncoder().encode(name);
  const out = new Uint8Array(1 + encoded.length);
  out[0] = encoded.length & 0xff;
  out.set(encoded, 1);
  return out;
}

export function randomFileName(kind: 'img' | 'text' | 'gif' = 'img'): string {
  const num = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
  return `${kind === 'text' ? 'txt' : kind === 'gif' ? 'dyn' : 'img'}${num}`;
}

export function buildDeleteFilePacket(name: string): Uint8Array {
  return buildPixelJoyFrame(PIXELJOY_CMD.DELETE_FILE, lvName(name));
}

/** Construye paquetes multi-trama (head 0xA2) para envíos > SINGLE_PACK_MAX. */
export function buildMultiPackets(cmd: number, data: Uint8Array, split = 180): Uint8Array[] {
  const stream = new Uint8Array(5 + data.length);
  stream[0] = cmd & 0xff;
  const sdv = new DataView(stream.buffer);
  sdv.setUint32(1, data.length, true);
  stream.set(data, 5);

  const chunk = Math.max(16, split - 11);
  const total = Math.max(1, Math.ceil(stream.length / chunk));
  const session = Math.floor(Math.random() * 500);
  const out: Uint8Array[] = [];

  for (let i = 0; i < total; i++) {
    const part = stream.subarray(i * chunk, Math.min((i + 1) * chunk, stream.length));
    const pkt = new Uint8Array(9 + part.length + 2);
    const dv = new DataView(pkt.buffer);
    pkt[0] = PIXELJOY_HEAD.MULTI;
    dv.setUint16(1, session, true);
    dv.setUint16(3, total, true);
    dv.setUint16(5, i + 1, true);
    dv.setUint16(7, part.length, true);
    pkt.set(part, 9);
    const crc = crc16Modbus(part);
    dv.setUint16(9 + part.length, crc, true);
    out.push(pkt);
  }
  return out;
}

export function buildSendFileFrames(
  name: string,
  data: Uint8Array,
  split = 180
): { multi: boolean; frames: Uint8Array[] } {
  const namePart = lvName(name);
  const payload = new Uint8Array(namePart.length + data.length);
  payload.set(namePart, 0);
  payload.set(data, namePart.length);
  const safeSingle = Math.min(split, 247);
  if (payload.length <= safeSingle) {
    return { multi: false, frames: [buildPixelJoyFrame(PIXELJOY_CMD.SEND_FILE, payload)] };
  }
  return { multi: true, frames: buildMultiPackets(PIXELJOY_CMD.SEND_FILE, payload, split) };
}

export function buildShowImgCmdFrames(
  name: string,
  mode = 0,
  interval = 0,
  split = 180
): { multi: boolean; frames: Uint8Array[] } {
  const nPart = lvName(name);
  const payload = new Uint8Array(1 + nPart.length + 7);
  payload[0] = 0x01;
  payload.set(nPart, 1);
  const o = 1 + nPart.length;
  payload[o] = 0x02;
  payload[o + 1] = 0x01;
  payload[o + 2] = mode & 0xff;
  payload[o + 3] = 0x03;
  payload[o + 4] = 0x02;
  payload[o + 5] = interval & 0xff;
  payload[o + 6] = (interval >> 8) & 0xff;
  if (payload.length <= Math.min(split, 247)) {
    return { multi: false, frames: [buildPixelJoyFrame(PIXELJOY_CMD.SHOW_IMG, payload)] };
  }
  return { multi: true, frames: buildMultiPackets(PIXELJOY_CMD.SHOW_IMG, payload, split) };
}

export function parseMultiAck(reply: PixelJoyReply): { nextGroup: boolean; resendFrom: number | null } {
  const raw = reply.raw;
  if (reply.head === PIXELJOY_HEAD.MULTI_ACK) return { nextGroup: true, resendFrom: null };
  if (reply.head === PIXELJOY_HEAD.MULTI_ACK_V2 && raw.length >= 12 && raw[9] === 1) {
    const idx = raw[10] | (raw[11] << 8);
    if (idx > 0) return { nextGroup: false, resendFrom: idx };
  }
  return { nextGroup: true, resendFrom: null };
}

// ─── Codificador PNG RGB sin comprimir (zlib stored DEFLATE + Adler32 + CRC32) ───

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let offset = 0;
  for (let b = 0; b < blockCount; b++) {
    const len = Math.min(MAX_BLOCK, raw.length - offset);
    const isFinal = b === blockCount - 1 ? 1 : 0;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >> 8) & 0xff;
    out.set(raw.subarray(offset, offset + len), pos);
    pos += len;
    offset += len;
  }
  const adl = adler32(raw);
  const dv = new DataView(out.buffer);
  dv.setUint32(pos, adl, false);
  return out.subarray(0, pos + 4);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeAndData = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) typeAndData[i] = type.charCodeAt(i);
  typeAndData.set(data, 4);
  const c = crc32(typeAndData);
  const out = new Uint8Array(8 + data.length + 4);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  out.set(typeAndData, 4);
  dv.setUint32(8 + data.length, c, false);
  return out;
}

function buildRgbScanlines(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowStride = 1 + width * 3;
  const scanlines = new Uint8Array(rowStride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * rowStride;
    scanlines[rowOff] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      const d = rowOff + 1 + x * 3;
      scanlines[d] = rgba[s];
      scanlines[d + 1] = rgba[s + 1];
      scanlines[d + 2] = rgba[s + 2];
    }
  }
  return scanlines;
}

function assemblePngFromIdat(width: number, height: number, idat: Uint8Array): Uint8Array {
  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false);
  idv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const c1 = pngChunk('IHDR', ihdr);
  const c2 = pngChunk('IDAT', idat);
  const c3 = pngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let p = 0;
  png.set(sig, p); p += sig.length;
  png.set(c1, p); p += c1.length;
  png.set(c2, p); p += c2.length;
  png.set(c3, p);
  return png;
}

/** Codifica un búfer RGBA (width * height * 4) a un PNG RGB de 8 bits válido
 *  compatible con el comando `SEND_FILE` + `SHOW_IMG` de PixelJoy. */
export function encodeRgbaToSimplePng(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const scanlines = buildRgbScanlines(rgba, width, height);
  return assemblePngFromIdat(width, height, zlibStore(scanlines));
}

/** Codifica un PNG comprimido con zlib (`CompressionStream('deflate')`) cuando el
 *  navegador lo soporta, reduciendo frames 96×16 de ~4.7 KB a ~250–500 B para streaming BLE rápido. */
export async function encodeRgbaToCompressedPng(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Promise<Uint8Array> {
  const scanlines = buildRgbScanlines(rgba, width, height);
  if (typeof CompressionStream === 'undefined') {
    return assemblePngFromIdat(width, height, zlibStore(scanlines));
  }
  try {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    await writer.write(new Uint8Array(scanlines));
    await writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return assemblePngFromIdat(width, height, new Uint8Array(buf));
  } catch {
    return assemblePngFromIdat(width, height, zlibStore(scanlines));
  }
}

/** Escala un búfer RGBA por vecino más cercano para adaptar cualquier programa/texto
 *  al tamaño físico del panel PixelJoy (p. ej. 64×16). */
export function scaleRgbaNearest(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8ClampedArray {
  if (srcW === dstW && srcH === dstH) return src;
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y * srcH) / dstH));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x * srcW) / dstW));
      const si = (sy * srcW + sx) * 4;
      const di = (y * dstW + x) * 4;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
      out[di + 3] = src[si + 3];
    }
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array, maxBytes = 40): string {
  const slice = bytes.subarray(0, maxBytes);
  const hex = Array.from(slice)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
  return bytes.length > maxBytes ? `${hex} ... (+${bytes.length - maxBytes} B)` : hex;
}
