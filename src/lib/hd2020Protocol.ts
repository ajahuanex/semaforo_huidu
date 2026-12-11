/**
 * Protocolo binario "simple colour" de las controladoras Huidu de la familia
 * WF/W2 (HD-W2, HD-WF1/WF2…). Es el mismo que usa la app oficial LedArt
 * (`cn.huidu.huiduapp`) sobre el puerto 6101, y NO el SDK 2.0 (XML/TCP 10001).
 *
 * Características (verificado por ingeniería inversa de LedArt y HD2018):
 *  - Tramas de petición "HT" (0x48 0x54) y de respuesta "HR" (0x48 0x52).
 *  - Todos los enteros son BIG-ENDIAN.
 *  - Cada comando DEBE llevar el GUID de 16 bytes de la tarjeta; el GUID todo
 *    ceros sólo es válido para el descubrimiento por broadcast.
 *  - Checksum = suma aditiva de 16 bits (mod 65536), no es CRC.
 *
 * Este módulo es puro (sin E/S). El transporte (UDP/TCP) vive en el servidor.
 */

export const HD2020_DEFAULT_PORT = 6101;
export const HD2020_GUID_LEN = 16;
/** Tamaño de bloque de datos de archivo que usan LedArt y HD2018. */
export const HD2020_CHUNK_SIZE = 1000;
/** Cabecera de petición "HT" (27 B) + checksum (2 B) + 0xAA. */
export const HD2020_REQ_OVERHEAD = 30;
/** Cabecera de respuesta "HR" (28 B) + checksum (2 B) + 0xAA. */
export const HD2020_REPLY_OVERHEAD = 31;

/** GUID de difusión (todo ceros) usado sólo en el descubrimiento. */
export const HD2020_ZERO_GUID = new Uint8Array(HD2020_GUID_LEN);

/** Códigos de comando (enum `N3.EnumC1076b` de LedArt). */
export const HD2020_CMD_NAMES: Record<number, string> = {
  0x00: 'Hd7Login',
  0x01: 'SetHardwareParameter',
  0x02: 'FileStart',
  0x03: 'FileData',
  0x04: 'FileEnd',
  0x05: 'FindDevices',
  0x06: 'GetHardwareParameter',
  0x07: 'SetGuid',
  0x08: 'SetCardName',
  0x09: 'GetScreenParameter',
  0x0e: 'SetTimeSwitch',
  0x0f: 'ScreenTest',
  0x10: 'SetIpAddress',
  0x11: 'SetListenPort',
  0x12: 'ClearData',
  0x13: 'SetScreenParameter',
  0x14: 'SetTime',
  0x15: 'SetLuminance',
  0x16: 'Reboot',
  0x17: 'ChangeProgramIndex',
  0x18: 'InitRealFile',
  0x19: 'SendRealFile',
  0x1a: 'EndRealFile',
  0x1b: 'GetParameters',
  0x1d: 'SendSmartSetting',
  0x1e: 'SendSmartHead',
  0x1f: 'SendSmartData',
  0x24: 'CountingTiming',
  0x26: 'SetPlayMode',
  0x27: 'SetSpecifiedParam',
  0x2a: 'SetYunServer',
  0x2c: 'HttpDownloadFile',
  0x30: 'ReadBackProgram',
  0x31: 'SetDeviceLock',
  0x33: 'BindDevice',
  0x3b: 'ReadWriteFlash',
  0x40: 'RestoreSettings',
};

export function hd2020CmdName(cmd: number): string {
  return HD2020_CMD_NAMES[cmd] ?? `HD2020Cmd(0x${cmd.toString(16).padStart(2, '0')})`;
}

/** Códigos de estado de las respuestas "HR" (enum `ReplyState`). */
export const HD2020_STATUS_NAMES: Record<number, string> = {
  0: 'SUCCESS',
  1: 'MISSING_HARDWARE_PARAMETER',
  2: 'UNSUPPORTED_COMMAND',
  3: 'SYSTEM_BUSY',
  4: 'HEADER_LENGTH_ERROR',
  5: 'IDENTIFIER_ERROR (GUID incorrecto)',
  6: 'SERIAL_NUMBER_ERROR',
  7: 'MISSING_SCREEN_PARAMETER',
  8: 'INVALID_MESSAGE',
  9: 'SCREEN_SIZE_FAIL',
  10: 'CHECKSUM_ERROR',
  11: 'PASSWORD_EXPIRATION',
  12: 'NO_RETURN',
  13: 'FILE_SIZE_FAIL',
  14: 'MODULE_TYPE_FAIL',
  15: 'GET_PROGRAM_ADDR_FAIL',
  16: 'DELETE_PROGRAM_SIG_FAIL',
  17: 'PROGRAM_TYPE_FAIL',
  18: 'PROGRAM_COUNT_FAIL',
  19: 'PROGRAM_NONE_FAIL',
  20: 'PROGRAM_ADDR_ERROR',
  21: 'WEBINFO_ERROR',
  22: 'MUSIC_TIME_SUCCESS',
  0x80: 'SESSION_EXPIRATION',
  0x81: 'SESSION_SIGNATURE_ERROR',
};

export function hd2020StatusName(status: number): string {
  return HD2020_STATUS_NAMES[status] ?? `STATUS_0x${status.toString(16).padStart(2, '0')}`;
}

/** Prefijo "HT" (petición) o "HR" (respuesta). */
export function isHD2020Gen6Prefix(buf: Uint8Array): boolean {
  return buf.length >= 2 && buf[0] === 0x48 && (buf[1] === 0x52 || buf[1] === 0x54);
}

export function isHD2020Reply(buf: Uint8Array): boolean {
  return buf.length >= 2 && buf[0] === 0x48 && buf[1] === 0x52;
}

// ─── Framing ────────────────────────────────────────────────────────────────

/**
 * Construye una petición "HT" completa:
 * [48 54][00 1B][u16 total][cmd][GUID 16][msgId u32][payload][u16 suma][AA]
 * `guid = null` envía el GUID todo ceros (sólo para descubrimiento).
 */
export function buildHD2020Packet(
  cmd: number,
  guid: Uint8Array | null,
  msgId: number,
  payload: Uint8Array
): Uint8Array {
  const total = payload.length + HD2020_REQ_OVERHEAD;
  const pkt = new Uint8Array(total);
  pkt[0] = 0x48; // 'H'
  pkt[1] = 0x54; // 'T'
  writeU16BE(pkt, 2, 27); // longitud de cabecera "simple"
  writeU16BE(pkt, 4, total);
  pkt[6] = cmd & 0xff;
  if (guid) pkt.set(guid.subarray(0, HD2020_GUID_LEN), 7);
  writeU32BE(pkt, 23, msgId >>> 0);
  pkt.set(payload, 27);
  writeU16BE(pkt, 27 + payload.length, sum16(pkt, 27 + payload.length));
  pkt[29 + payload.length] = 0xaa;
  return pkt;
}

export interface HD2020Reply {
  guid: Uint8Array;
  cmd: number;
  status: number;
  msgId: number;
  payload: Uint8Array;
  frameLen: number;
}

/**
 * Busca y valida una trama "HR" dentro de `buf`. Devuelve null si no hay una
 * trama válida completa. `consumed` indica cuántos bytes de `buf` ocupa la
 * primera trama encontrada (para ir vaciando un buffer acumulado).
 */
export function parseHD2020Reply(buf: Uint8Array): HD2020Reply | null {
  for (let off = 0; off + HD2020_REPLY_OVERHEAD <= buf.length; off++) {
    if (buf[off] !== 0x48 || buf[off + 1] !== 0x52) continue;
    if (readU16BE(buf, off + 18) !== 28) continue;
    const n = readU16BE(buf, off + 22);
    const total = n + HD2020_REPLY_OVERHEAD;
    if (off + total > buf.length) continue;
    if (buf[off + total - 1] !== 0xaa) continue;
    if (sum16(buf.subarray(off), 28 + n) !== readU16BE(buf, off + 28 + n)) continue;
    return {
      guid: buf.slice(off + 2, off + 18),
      cmd: buf[off + 20],
      status: buf[off + 21],
      msgId: readU32BE(buf, off + 24),
      payload: buf.slice(off + 28, off + 28 + n),
      frameLen: total,
    };
  }
  return null;
}

/** Suma aditiva de 16 bits (mod 65536). */
export function sum16(buf: Uint8Array, len: number): number {
  let s = 0;
  for (let i = 0; i < len; i++) s += buf[i];
  return s & 0xffff;
}

// ─── GUID ───────────────────────────────────────────────────────────────────

/**
 * Verificación de validez del GUID (idéntica en LedArt y HD2018 `N3/l.b()`).
 */
export function isHD2020GuidValid(guid: Uint8Array): boolean {
  if (guid.length < HD2020_GUID_LEN) return false;
  const w = guid[6] | (guid[7] << 8);
  const k = ((w >> 12) & 15) ^ 13;
  if ((((w >> 8) & 15) ^ k) !== 0) return false;
  return ((((~k << 4) & 0xe0) ^ (guid[8] & 0xe0)) & 0xff) === 0;
}

/** Modelo de tarjeta codificado en el GUID (HD-W2 → 145). */
export function hd2020GuidModel(guid: Uint8Array): number {
  return (~((guid[1] << 8) | guid[3])) & 0xffff;
}

/** GUID como cadena estilo LedArt (LE u32/u16/u16 + BE u32 + BE u32). */
export function formatHD2020DeviceID(guid: Uint8Array): string {
  if (guid.length < HD2020_GUID_LEN) return '';
  const le32 = (o: number) =>
    ((guid[o] | (guid[o + 1] << 8) | (guid[o + 2] << 16) | (guid[o + 3] << 24)) >>> 0)
      .toString(16)
      .padStart(8, '0');
  const le16 = (o: number) => ((guid[o] | (guid[o + 1] << 8)) & 0xffff).toString(16).padStart(4, '0');
  const be32 = (o: number) =>
    (((guid[o] << 24) | (guid[o + 1] << 16) | (guid[o + 2] << 8) | guid[o + 3]) >>> 0)
      .toString(16)
      .padStart(8, '0');
  return `${le32(0)}-${le16(4)}-${le16(6)}-${be32(8)}-${be32(12)}`.toUpperCase();
}

/** GUID crudo a hexadecimal (32 caracteres) para mostrarlo en la UI. */
export function formatHD2020GuidHex(guid: Uint8Array): string {
  return Array.from(guid.subarray(0, HD2020_GUID_LEN))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

/** Convierte un GUID hexadecimal a sus 16 bytes. */
export function parseHD2020GuidHex(hex: string): Uint8Array | null {
  const clean = (hex ?? '').trim().replace(/[^0-9a-fA-F]/g, '');
  if (clean.length !== 32) return null;
  const out = new Uint8Array(HD2020_GUID_LEN);
  for (let i = 0; i < HD2020_GUID_LEN; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

// ─── Payloads de comandos ───────────────────────────────────────────────────

/** Máscara de descubrimiento / sincronización completa (LedArt `p148y3.c`). */
export const HD2020_MASK_DISCOVERY = new Uint8Array([
  0xff, 0x0d, 0xec, 0xa9, 0x61, 0x00, 0x00, 0xc6, 0x00, 0x01,
]);

/** Payload GET_PARAMETERS: `u16 hdr_len` + bytes de máscara. */
export function buildHD2020GetParametersPayload(masks: Uint8Array): Uint8Array {
  const out = new Uint8Array(masks.length + 2);
  writeU16BE(out, 0, masks.length + 2);
  out.set(masks, 2);
  return out;
}

/** Trama de descubrimiento (GET_PARAMETERS con GUID todo ceros). */
export function buildHD2020DiscoveryPacket(msgId: number): Uint8Array {
  return buildHD2020Packet(0x1b, null, msgId, buildHD2020GetParametersPayload(HD2020_MASK_DISCOVERY));
}

export interface HD2020DeviceParams {
  viewportWidth: number;
  viewportHeight: number;
  colorMode: number;
  grayMode: number;
  model: number;
  modelName: string;
  programCount: number;
  currentProgram: number;
  deviceStatus: number;
  firmware: string;
  name: string;
  cardId: string;
  ip: string;
  netmask: string;
  gateway: string;
}

/** Tamaños de campo por máscara (5 grupos × 8 bits). 0 = desconocido. */
const FIELD_SIZE: number[][] = [
  [2, 2, 1, 1, 1, 1, 1, 1],
  [1, 1, 1, 1, 4, 24, 4, 4],
  [4, 16, 72, 24, 8, 7, 14, 4],
  [2, 2, 2, 1, 4, 32, 4, 0],
  [1, 1, 2, 2, 1, 2, 2, 4],
];

/**
 * Decodifica el payload de una respuesta GET_PARAMETERS. Se detiene en el
 * primer campo con tamaño desconocido (los campos ya leídos siguen siendo
 * válidos), igual que LedArt.
 */
export function parseHD2020Params(payload: Uint8Array): HD2020DeviceParams | null {
  if (payload.length < 2) return null;
  const hdr = readU16BE(payload, 0);
  if (hdr < 2 || hdr > payload.length) return null;
  const nMasks = hdr - 2;
  const masks = payload.subarray(2, hdr);
  let cursor = hdr;

  const out: HD2020DeviceParams = {
    viewportWidth: 0,
    viewportHeight: 0,
    colorMode: 0,
    grayMode: 0,
    model: 0,
    modelName: '',
    programCount: 0,
    currentProgram: 0,
    deviceStatus: 0,
    firmware: '',
    name: '',
    cardId: '',
    ip: '',
    netmask: '',
    gateway: '',
  };

  const takeStr = (len: number): string => {
    const end = cursor + len;
    let s = '';
    for (let i = cursor; i < end && payload[i] !== 0; i++) s += String.fromCharCode(payload[i]);
    cursor = end;
    return s;
  };

  for (let i = 0; i < 5 && i < nMasks; i++) {
    for (let bit = 0; bit < 8; bit++) {
      if (!(masks[i] & (1 << bit))) continue;
      const size = FIELD_SIZE[i][bit];
      if (size === 0) return out;
      if (cursor + size > payload.length) return out;
      const idx = i * 8 + bit;
      switch (idx) {
        case 0:
          out.viewportWidth = readU16BE(payload, cursor);
          break;
        case 1:
          out.viewportHeight = readU16BE(payload, cursor);
          break;
        case 2:
          out.colorMode = payload[cursor];
          break;
        case 3:
          out.grayMode = payload[cursor];
          break;
        case 8 + 5:
          out.ip = `${payload[cursor + 4]}.${payload[cursor + 5]}.${payload[cursor + 6]}.${payload[cursor + 7]}`;
          out.netmask = `${payload[cursor + 8]}.${payload[cursor + 9]}.${payload[cursor + 10]}.${payload[cursor + 11]}`;
          out.gateway = `${payload[cursor + 12]}.${payload[cursor + 13]}.${payload[cursor + 14]}.${payload[cursor + 15]}`;
          break;
        case 16 + 1:
          out.cardId = takeStr(16);
          cursor -= 16;
          cursor += 16;
          break;
        case 16 + 2:
          out.name = takeStr(72);
          break;
        case 24 + 0:
          out.model = readU16BE(payload, cursor);
          break;
        case 24 + 1:
          out.programCount = readU16BE(payload, cursor);
          break;
        case 24 + 2:
          out.currentProgram = readU16BE(payload, cursor);
          break;
        case 24 + 3:
          out.deviceStatus = payload[cursor];
          break;
        case 24 + 5:
          out.firmware = takeStr(32);
          break;
        default:
          break;
      }
      cursor += size;
    }
  }
  return out;
}

/** Nombre legible del modelo a partir de su id numérico. */
export function hd2020ModelName(model: number): string {
  switch (model) {
    case 145:
      return 'HD-W2';
    case 139:
      return 'HD-WF (mono/dual)';
    default:
      return `Modelo ${model}`;
  }
}

/** ¿El colorMode soporta rojo+verde (dual) o más? */
export function hd2020SupportsDual(colorMode: number): boolean {
  return colorMode >= 1;
}

// ─── Payloads de ajustes ────────────────────────────────────────────────────

/** Nivel bruto 0..49 (49 = 100 %) usado por SET_LUMINANCE. */
export function hd2020BrightnessToRaw(percent: number): number {
  const p = Math.max(0, Math.min(100, percent));
  const v = p <= 48 ? p : p <= 51 ? 50 : p <= 97 ? p - 1 : 98;
  return (v / 2) | 0;
}

/** SET_LUMINANCE (0x15), 15 bytes, modo fijo. */
export function buildHD2020BrightnessPayload(percent: number): Uint8Array {
  const out = new Uint8Array(15);
  out[0] = 15;
  out[1] = 0; // modo fijo
  out[3] = hd2020BrightnessToRaw(percent);
  out[4] = 49; // slots no usados al máximo (como LedArt)
  out[5] = 49;
  return out;
}

/** SET_TIME (0x14), 14 bytes, sin DST. */
export function buildHD2020TimePayload(epochSeconds: number): Uint8Array {
  const out = new Uint8Array(14);
  out[0] = 14;
  writeU32BE(out, 1, epochSeconds >>> 0);
  return out;
}

/** SET_SPECIFIED_PARAM (0x27), encendido/apagado de pantalla. 9 bytes. */
export function buildHD2020ScreenPowerPayload(on: boolean): Uint8Array {
  return new Uint8Array([0x08, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, on ? 0x00 : 0x01]);
}

/** REBOOT (0x16), 2 bytes. */
export function buildHD2020RebootPayload(type = 254): Uint8Array {
  return new Uint8Array([0x02, type & 0xff]);
}

/**
 * Bloque "HS" de SET_SCREEN_PARAMETER (0x13) para el MODO PROGRAMA, 66 bytes.
 * Replica el payload que la app oficial envía antes de subir el archivo de
 * programa (`hd2020ProgramScreenPayload` de la referencia HD2020/Gen6): NO es
 * igual al del modo área en tiempo real y `colorMode` va en el byte 59. Enviar
 * aquí un bloque mal formado reinicializa la pantalla con geometría/color
 * erróneos y deja el panel "apagado" o con LEDs residuales a pleno brillo.
 *
 * El triplete de luminancia va en los bytes 21-23 (nivel bruto, 49=100 %); se
 * rellena con el brillo configurado para que no salte al máximo. La luminancia
 * ABSOLUTA se fija aparte con SET_LUMINANCE (0x15).
 */
export function buildHD2020ScreenParamsPayload(
  width: number,
  height: number,
  brightnessPercent: number,
  colorMode: number
): Uint8Array {
  const p = new Uint8Array([
    0x48, 0x53, 0x00, 0x42,
    0x00, 0x80, 0x00, 0x40,
    0x00, 0x01, 0x02, 0x06,
    0x00, 0x54, 0x60, 0x01,
    0x35, 0x60, 0x00, 0x00,
    0x00, 0x31, 0x31, 0x31,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x04, 0x00, 0x00, 0x00,
    0x08, 0x00, 0x08, 0x00,
    0x00, 0x00, 0x08, 0x00,
    0x10, 0x00, 0x08, 0x00,
    0x04, 0x00, 0x10, 0x00,
    0x08, 0x00, 0x08, 0x01,
    0x01, 0x00, 0x00, 0x00,
    0x00, 0x00,
  ]);
  writeU16BE(p, 4, width);
  writeU16BE(p, 6, height);
  p[21] = hd2020BrightnessToRaw(brightnessPercent);
  p[22] = 49;
  p[23] = 49;
  p[59] = colorMode & 0xff;
  return p;
}

/** FILE_START (0x02): `05 | fileId u16 | chunkCount u16`. */
export function buildHD2020FileStartPayload(fileId: number, chunkCount: number): Uint8Array {
  const out = new Uint8Array(5);
  out[0] = 5;
  writeU16BE(out, 1, fileId);
  writeU16BE(out, 3, chunkCount);
  return out;
}

/** Cabecera de FILE_DATA (0x03): `05 | fileId u16 | index u16`. */
export function buildHD2020FileDataHeader(fileId: number, index: number): Uint8Array {
  const out = new Uint8Array(5);
  out[0] = 5;
  writeU16BE(out, 1, fileId);
  writeU16BE(out, 3, index);
  return out;
}

/** FILE_END (0x04): `03 | fileId u16`. */
export function buildHD2020FileEndPayload(fileId: number): Uint8Array {
  const out = new Uint8Array(3);
  out[0] = 3;
  writeU16BE(out, 1, fileId);
  return out;
}

/**
 * Secuencia completa de subida (FILE_START + FILE_DATA* + FILE_END) sin
 * confirmaciones. Sirve para previsualizar/inspeccionar el envío en modo
 * emulador; el transporte real reenvía y reordena según los ACK de la tarjeta.
 */
export function buildHD2020UploadPackets(
  guid: Uint8Array,
  file: Uint8Array,
  fileId: number,
  msgIdStart = 1
): Uint8Array[] {
  const chunkCount = Math.max(1, Math.ceil(file.length / HD2020_CHUNK_SIZE));
  const packets: Uint8Array[] = [];
  let msgId = msgIdStart >>> 0;
  packets.push(buildHD2020Packet(0x02, guid, (msgId++ >>> 0), buildHD2020FileStartPayload(fileId, chunkCount)));
  for (let i = 0; i < chunkCount; i++) {
    const off = i * HD2020_CHUNK_SIZE;
    const n = Math.min(HD2020_CHUNK_SIZE, file.length - off);
    const hdr = buildHD2020FileDataHeader(fileId, i);
    const payload = new Uint8Array(hdr.length + n);
    payload.set(hdr, 0);
    payload.set(file.subarray(off, off + n), hdr.length);
    packets.push(buildHD2020Packet(0x03, guid, (msgId++ >>> 0), payload));
  }
  packets.push(buildHD2020Packet(0x04, guid, (msgId++ >>> 0), buildHD2020FileEndPayload(fileId)));
  return packets;
}

// ─── Área en tiempo real (0x18 / 0x19 / 0x1A) ───────────────────────────────
//
// Permite refrescar el bitmap en pantalla SIN reescribir el archivo de
// programa. Al subir un programa la tarjeta borra y recarga la flash, lo que
// provoca un parpadeo (~1 s) y LEDs residuales; el área en tiempo real
// actualiza solo el framebuffer, por lo que la animación es continua (es el
// mecanismo que usa la app oficial para reloj/contador/cuenta regresiva).

/** Fragmento del área cuando aún cabe en un bloque. */
const HD2020_REALTIME_CHUNK = 1024;
/** Fragmento cuando el área excede el bloque anterior. */
const HD2020_REALTIME_CHUNK_SPLIT = 512;

/** Cabecera "HA" del área en tiempo real (52 B) con width/height/planes. */
export function buildHD2020AreaHeader(width: number, height: number, planes: number): Uint8Array {
  const h = new Uint8Array([
    0x48, 0x41, 0x00, 0x19,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x40, 0x00, 0x20,
    0x00, 0x01, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x1d, 0x00, 0x17, 0x39,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x1e,
    0xc9, 0x03, 0x00, 0x01,
    0x00, 0x00, 0x00, 0x17,
    0x00, 0x00, 0x02, 0x00,
  ]);
  writeU16BE(h, 8, width);
  writeU16BE(h, 10, height);
  h[50] = planes & 0xff;
  return h;
}

/** Bloque "HS" de pantalla para el modo tiempo real (66 B). */
export function buildHD2020RealtimeScreenPayload(width: number, height: number): Uint8Array {
  const p = new Uint8Array([
    0x48, 0x53, 0x00, 0x42,
    0x00, 0x80, 0x00, 0x40,
    0x00, 0x01, 0x02, 0x06,
    0x00, 0x54, 0x60, 0x01,
    0x35, 0x60, 0x00, 0x00,
    0x00, 0x31, 0x31, 0x31,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x04, 0x00, 0x00, 0x00,
    0x08, 0x00, 0x08, 0x00,
    0x00, 0x00, 0x08, 0x00,
    0x10, 0x00, 0x08, 0x00,
    0x04, 0x00, 0x10, 0x00,
    0x08, 0x00, 0x08, 0x02,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00,
  ]);
  writeU16BE(p, 4, width);
  writeU16BE(p, 6, height);
  return p;
}

/** Definición "HL" + "HA" del área en tiempo real (55 B). */
export function buildHD2020RealtimeAreaDefinition(width: number, height: number): Uint8Array {
  const p = new Uint8Array([
    0x48, 0x4c, 0x00, 0x06,
    0x00, 0x01, 0x00, 0x00,
    0x00, 0x0a,
    0x48, 0x41, 0x00, 0x1d,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x80, 0x00, 0x40,
    0x00, 0x01, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x21, 0x00, 0x0f,
    0x39, 0x00, 0x00, 0x00,
    0x15, 0x00, 0x00, 0x00,
    0x01, 0xff, 0xff, 0xff,
    0xff,
  ]);
  writeU16BE(p, 18, width);
  writeU16BE(p, 20, height);
  return p;
}

/** END_REAL_FILE (0x1A): `03 | transferId u16 LE`. */
export function buildHD2020RealtimeEndPayload(transferId: number): Uint8Array {
  return new Uint8Array([0x03, transferId & 0xff, (transferId >> 8) & 0xff]);
}

/** Divide el área (cabecera + bitmap) en fragmentos. */
export function splitHD2020AreaData(data: Uint8Array, chunkSize: number): Uint8Array[] {
  if (chunkSize <= 0 || data.length <= chunkSize) return [data];
  const chunks: Uint8Array[] = [];
  for (let off = 0; off < data.length; off += chunkSize) {
    chunks.push(data.subarray(off, Math.min(off + chunkSize, data.length)));
  }
  return chunks;
}

/** Comando + payload de una trama del área en tiempo real. */
export interface HD2020RealtimeFrame {
  cmd: number;
  payload: Uint8Array;
}

/**
 * Tramas para refrescar el bitmap de un área en tiempo real ya definida:
 * INIT_REAL_FILE (0x18) → SEND_REAL_FILE (0x19) × fragmentos → END (0x1A).
 */
export function buildHD2020RealtimeStreamFrames(
  bitmap: Uint8Array,
  width: number,
  height: number,
  planes: number,
  transferId: number
): HD2020RealtimeFrame[] {
  const header = buildHD2020AreaHeader(width, height, planes);
  const areaData = new Uint8Array(header.length + bitmap.length);
  areaData.set(header, 0);
  areaData.set(bitmap, header.length);
  const chunks = splitHD2020AreaData(
    areaData,
    areaData.length <= HD2020_REALTIME_CHUNK ? HD2020_REALTIME_CHUNK : HD2020_REALTIME_CHUNK_SPLIT
  );

  const start = new Uint8Array(47);
  start[0] = 0x2f;
  start[1] = transferId & 0xff;
  start[2] = (transferId >> 8) & 0xff;
  start[4] = chunks.length & 0xff;
  start[6] = 0x01;

  const frames: HD2020RealtimeFrame[] = [{ cmd: 0x18, payload: start }];
  chunks.forEach((chunk, i) => {
    const data = new Uint8Array(5 + chunk.length);
    data[0] = 0x05;
    data[1] = transferId & 0xff;
    data[2] = (transferId >> 8) & 0xff;
    data[3] = (i >> 8) & 0xff;
    data[4] = i & 0xff;
    data.set(chunk, 5);
    frames.push({ cmd: 0x19, payload: data });
  });
  frames.push({ cmd: 0x1a, payload: buildHD2020RealtimeEndPayload(transferId) });
  return frames;
}

/**
 * Tramas de inicialización del área en tiempo real (se envían una sola vez):
 * borra los programas (0x12), fija la pantalla (0x13) y define el área.
 */
export function buildHD2020RealtimeSetupFrames(
  width: number,
  height: number,
  transferId: number
): HD2020RealtimeFrame[] {
  const start = new Uint8Array(47);
  start[0] = 0x2f;
  start[1] = transferId & 0xff;
  start[2] = (transferId >> 8) & 0xff;
  start[4] = 0x01;
  start[6] = 0x06;
  start[14] = 0x3a;

  const areaDefinition = buildHD2020RealtimeAreaDefinition(width, height);
  const data = new Uint8Array(5 + areaDefinition.length);
  data[0] = 0x05;
  data[1] = transferId & 0xff;
  data[2] = (transferId >> 8) & 0xff;
  data.set(areaDefinition, 5);

  return [
    { cmd: 0x12, payload: new Uint8Array([0x02, 0x00]) },
    { cmd: 0x13, payload: buildHD2020RealtimeScreenPayload(width, height) },
    { cmd: 0x18, payload: start },
    { cmd: 0x19, payload: data },
    { cmd: 0x1a, payload: buildHD2020RealtimeEndPayload(transferId) },
  ];
}

// ─── Archivo de programa (HC / HP / HA + ítem de texto) ─────────────────────

/** Cabecera fija antes del ítem de texto: HC (31) + HP (68) + HA (41) = 140 B.
 *  Después va el ítem (27 + 2K bytes) y luego los bitmaps de las K páginas. */
const HD2020_FILE_HEADER = 140;

export interface HD2020ProgramFileOptions {
  colorMode?: number; // 0 monocromo, 1 dual (rojo+verde), 2 RGB
  effect?: number; // 0 estático, 1 mover izq, 2 mover der…
  clearEffect?: number; // efecto de salida (§7.5 byte 23); 201 = limpiar inmediatamente
  speed?: number; // por defecto 10
  holdSec?: number; // por defecto 3; con varias páginas = segundos por página
  playCount?: number; // repeticiones del ítem; por defecto 1
  uuid?: Uint8Array; // 16 bytes; por defecto aleatorio
}

export interface HD2020ProgramFile {
  file: Uint8Array;
  colorMode: number;
  planes: number;
  /** Número de páginas K del ítem de texto. */
  pageCount: number;
  /** Bytes de bitmap de una sola página. */
  pageBitmapBytes: number;
  /** Bytes de bitmap de todas las páginas (K × pageBitmapBytes). */
  bitmapBytes: number;
  contentWidth: number;
}

/**
 * Construye un archivo de programa "HC/HP/HA" con un área a pantalla completa y
 * K páginas de bitmap consecutivas (§7.5). La tarjeta reproduce las páginas en
 * orden mostrando cada una durante `holdSec` segundos, de modo que el propio
 * panel anima el contenido (p. ej. el contador del semáforo) SIN tráfico continuo
 * ni reescritura de la flash.
 *
 * `images` son imágenes RGBA (width*height*4, fila mayor) tal como las devuelve
 * `getImageData`: cada píxel conserva su color real (rojo/verde/amarillo…) en
 * modo RGB/dual.
 */
export function buildHD2020ProgramFilePages(
  images: Uint8ClampedArray[],
  width: number,
  height: number,
  opts: HD2020ProgramFileOptions = {}
): HD2020ProgramFile {
  const pageCount = images.length;
  if (pageCount < 1) throw new Error('El archivo de programa necesita al menos una página.');
  if (width <= 0 || height <= 0) {
    throw new Error(`Tamaño de matriz inválido: ${width}x${height}.`);
  }
  for (const img of images) {
    if (img.length < width * height * 4) {
      throw new Error(`Imagen inválida: esperaba ${width}x${height} píxeles RGBA.`);
    }
  }
  const colorMode = opts.colorMode === 2 ? 2 : opts.colorMode === 1 ? 1 : 0;
  const planes = colorMode === 2 ? 3 : colorMode === 1 ? 2 : 1;
  const pageW = roundUp(width, 32);
  const pageBitmapBytes = (pageW / 8) * height * planes;
  const bitmapBytes = pageBitmapBytes * pageCount;
  const itemHeaderLen = 27 + 2 * pageCount;
  const bitmapBase = HD2020_FILE_HEADER + itemHeaderLen;
  const out = new Uint8Array(bitmapBase + bitmapBytes);

  // ── HC (archivo de pantalla) ──
  out[0] = 0x48; // 'H'
  out[1] = 0x43; // 'C'
  out[2] = 27;
  writeU16BE(out, 3, 1); // nº de programas
  writeU32BE(out, 5, 0xffffffff);
  writeU16BE(out, 9, 3);
  writeU32BE(out, 27, 31); // offset del programa

  // ── HP (programa) ──
  const hp = 31;
  out[hp] = 0x48; // 'H'
  out[hp + 1] = 0x50; // 'P'
  writeU16BE(out, hp + 2, 59);
  out[hp + 4] = 1; // nº de áreas
  out[hp + 5] = 0; // por hora
  writeU24BE(out, hp + 9, 86399); // fin de día
  out[hp + 12] = 0; // por duración
  writeU24BE(out, hp + 13, 600); // duración 600 s
  out[hp + 16] = 0x7f; // todos los días
  const uuid = opts.uuid ?? randomUuid();
  out.set(uuid.subarray(0, 16), hp + 34);
  out[hp + 50] = 0xff;
  out[hp + 59] = 0; // sin borde
  writeU32BE(out, hp + 60, 68); // offset del área
  writeU32BE(out, hp + 64, 0xffffffff);

  // ── HA (área) ──
  const ha = hp + 68;
  out[ha] = 0x48; // 'H'
  out[ha + 1] = 0x41; // 'A'
  writeU16BE(out, ha + 2, 37);
  writeU16BE(out, ha + 4, 0); // x
  writeU16BE(out, ha + 6, 0); // y
  writeU16BE(out, ha + 8, width);
  writeU16BE(out, ha + 10, height);
  writeU16BE(out, ha + 12, 1); // nº de ítems
  writeU32BE(out, ha + 37, 41); // offset del ítem

  // ── Ítem de texto (K páginas) ──
  const it = ha + 41;
  // La anchura de contenido es la columna iluminada más a la derecha de la
  // última página (§7.5); en un panel a pantalla completa suele ser la misma en
  // todas, pero se usa la última tal como indica la documentación.
  const contentWidth = lastLitColumn(images[pageCount - 1], width, height);
  writeU16BE(out, it, 22);
  out[it + 2] = 0x30; // tipo ítem: texto
  writeU16BE(out, it + 3, pageCount); // nº de páginas K
  writeU16BE(out, it + 5, opts.playCount ?? 1); // repeticiones
  out[it + 7] = 0;
  out[it + 8] = 1;
  writeU16BE(out, it + 9, 0xffff);
  writeU32BE(out, it + 11, bitmapBytes);
  writeU32BE(out, it + 15, itemHeaderLen); // longitud de cabecera = 27 + 2K
  out[it + 19] = 0;
  writeU16BE(out, it + 20, contentWidth);
  out[it + 22] = (opts.effect ?? 0) & 0xff;
  out[it + 23] = (opts.clearEffect ?? 201) & 0xff;
  writeU16BE(out, it + 24, opts.speed ?? 10);
  out[it + 26] = opts.holdSec ?? 3;
  // Tabla de K entradas de 2 bytes (§7.5: K × u16 0).
  for (let i = 0; i < pageCount; i++) writeU16BE(out, it + 27 + 2 * i, 0);

  // ── Bitmaps de las K páginas (consecutivos) ──
  for (let i = 0; i < pageCount; i++) {
    encodePageBitmap(out, bitmapBase + i * pageBitmapBytes, images[i], width, height, pageW, planes);
  }

  return { file: out, colorMode, planes, pageCount, pageBitmapBytes, bitmapBytes, contentWidth };
}

export interface HD2020AreaItemSpec {
  pages: Uint8ClampedArray[];
  effect?: number;
  clearEffect?: number;
  speed?: number;
  holdSec?: number;
  playCount?: number;
}

export interface HD2020AreaSpec {
  x: number;
  y: number;
  width: number;
  height: number;
  items: HD2020AreaItemSpec[];
}

export interface HD2020MultiAreaOptions {
  colorMode?: number;
  uuid?: Uint8Array;
}

export interface HD2020ProgramSpec {
  areas: HD2020AreaSpec[];
  /** Si > 0, activa playByDuration=1 con esa duración exacta en segundos. */
  durationSec?: number;
  uuid?: Uint8Array;
}

/**
 * Construye un archivo de pantalla "HC" con uno o varios programas "HP",
 * cada uno con una o más áreas "HA" independientes (§7.2–7.5).
 */
export function buildHD2020ProgramFilePrograms(
  programs: HD2020ProgramSpec[],
  screenWidth: number,
  screenHeight: number,
  opts: HD2020MultiAreaOptions = {}
): HD2020ProgramFile {
  if (programs.length < 1 || programs.length > 65535) {
    throw new Error('El archivo de pantalla necesita al menos un programa.');
  }
  if (screenWidth <= 0 || screenHeight <= 0) {
    throw new Error(`Tamaño de matriz inválido: ${screenWidth}x${screenHeight}.`);
  }

  const colorMode = opts.colorMode === 2 ? 2 : opts.colorMode === 1 ? 1 : 0;
  const planes = colorMode === 2 ? 3 : colorMode === 1 ? 2 : 1;

  interface EncodedItem {
    itemHeaderLen: number;
    pageCount: number;
    pageW: number;
    xShift: number;
    pageBitmapBytes: number;
    bitmapBytes: number;
    contentWidth: number;
    area: HD2020AreaSpec;
    spec: HD2020AreaItemSpec;
  }

  interface AreaLayout {
    area: HD2020AreaSpec;
    haOffset: number;
    haHeaderSize: number;
    items: EncodedItem[];
  }

  interface ProgramLayout {
    prog: HD2020ProgramSpec;
    hpOffset: number;
    hpSize: number;
    areas: AreaLayout[];
  }

  const hcHeaderSize = 27 + 4 * programs.length;
  let cursor = hcHeaderSize;
  const programLayouts: ProgramLayout[] = [];

  for (const prog of programs) {
    if (prog.areas.length < 1 || prog.areas.length > 255) {
      throw new Error('Cada programa necesita entre 1 y 255 áreas.');
    }
    const hpOffset = cursor;
    const hpSize = 60 + 8 * prog.areas.length;
    cursor += hpSize;
    const areaLayouts: AreaLayout[] = [];

    for (const area of prog.areas) {
      if (area.items.length < 1) throw new Error('Cada área debe tener al menos un ítem.');
      const haOffset = cursor;
      const xShift = area.x % 32;
      const pageW = roundUp(xShift + area.width, 32);
      const pageBitmapBytes = (pageW / 8) * area.height * planes;
      const haHeaderSize = 37 + 4 * area.items.length;
      cursor += haHeaderSize;
      const items: EncodedItem[] = [];

      for (const spec of area.items) {
        if (spec.pages.length < 1) throw new Error('Cada ítem necesita al menos una página.');
        for (const img of spec.pages) {
          if (img.length < screenWidth * screenHeight * 4) {
            throw new Error(`Imagen inválida: esperaba ${screenWidth}x${screenHeight} píxeles RGBA.`);
          }
        }
        const pageCount = spec.pages.length;
        const itemHeaderLen = 27 + 2 * pageCount;
        const bitmapBytes = pageBitmapBytes * pageCount;
        const lastImg = spec.pages[pageCount - 1];
        const contentWidth = lastLitColumnInRect(lastImg, screenWidth, area.x, area.y, area.width, area.height);
        items.push({
          itemHeaderLen,
          pageCount,
          pageW,
          xShift,
          pageBitmapBytes,
          bitmapBytes,
          contentWidth,
          area,
          spec,
        });
        cursor += itemHeaderLen + bitmapBytes;
      }

      areaLayouts.push({ area, haOffset, haHeaderSize, items });
    }

    programLayouts.push({ prog, hpOffset, hpSize, areas: areaLayouts });
  }

  const out = new Uint8Array(cursor);

  // ── HC (archivo de pantalla) ──
  out[0] = 0x48; // 'H'
  out[1] = 0x43; // 'C'
  out[2] = 27;
  writeU16BE(out, 3, programs.length);
  writeU32BE(out, 5, 0xffffffff);
  writeU16BE(out, 9, 3);
  for (let p = 0; p < programLayouts.length; p++) {
    writeU32BE(out, 27 + 4 * p, programLayouts[p].hpOffset);
  }

  let totalPages = 0;
  let totalBitmapBytes = 0;
  let firstPageBitmapBytes = 0;
  let lastContentWidth = screenWidth;

  for (const pLayout of programLayouts) {
    const hp = pLayout.hpOffset;
    const { prog } = pLayout;
    const dur = prog.durationSec && prog.durationSec > 0 ? Math.round(prog.durationSec) : 0;

    // ── HP (programa) ──
    out[hp] = 0x48; // 'H'
    out[hp + 1] = 0x50; // 'P'
    writeU16BE(out, hp + 2, 59);
    out[hp + 4] = pLayout.areas.length;
    out[hp + 5] = 0;
    writeU24BE(out, hp + 9, 86399);
    out[hp + 12] = dur > 0 ? 1 : 0;
    writeU24BE(out, hp + 13, dur > 0 ? dur : 600);
    out[hp + 16] = 0x7f;
    const uuid = prog.uuid ?? (programs.length === 1 ? opts.uuid : undefined) ?? randomUuid();
    out.set(uuid.subarray(0, 16), hp + 34);
    out[hp + 50] = 0xff;
    out[hp + 59] = 0; // sin borde

    for (let a = 0; a < pLayout.areas.length; a++) {
      writeU32BE(out, hp + 60 + 4 * a, pLayout.areas[a].haOffset - hp);
      writeU32BE(out, hp + 60 + 4 * pLayout.areas.length + 4 * a, 0xffffffff);
    }

    // ── HAs + ítems ──
    for (const layout of pLayout.areas) {
      const ha = layout.haOffset;
      const { area } = layout;
      out[ha] = 0x48; // 'H'
      out[ha + 1] = 0x41; // 'A'
      writeU16BE(out, ha + 2, 37);
      writeU16BE(out, ha + 4, area.x);
      writeU16BE(out, ha + 6, area.y);
      writeU16BE(out, ha + 8, area.width);
      writeU16BE(out, ha + 10, area.height);
      writeU16BE(out, ha + 12, layout.items.length);

      let itemRel = layout.haHeaderSize;
      for (let idx = 0; idx < layout.items.length; idx++) {
        const item = layout.items[idx];
        writeU32BE(out, ha + 37 + 4 * idx, itemRel);
        const it = ha + itemRel;

        writeU16BE(out, it, 22);
        out[it + 2] = 0x30;
        writeU16BE(out, it + 3, item.pageCount);
        writeU16BE(out, it + 5, item.spec.playCount ?? 1);
        out[it + 7] = 0;
        out[it + 8] = 1;
        writeU16BE(out, it + 9, 0xffff);
        writeU32BE(out, it + 11, item.bitmapBytes);
        writeU32BE(out, it + 15, item.itemHeaderLen);
        out[it + 19] = 0;
        writeU16BE(out, it + 20, item.contentWidth);
        out[it + 22] = (item.spec.effect ?? 0) & 0xff;
        out[it + 23] = (item.spec.clearEffect ?? 201) & 0xff;
        writeU16BE(out, it + 24, item.spec.speed ?? 10);
        out[it + 26] = Math.min(255, Math.max(1, item.spec.holdSec ?? 3));
        for (let p = 0; p < item.pageCount; p++) writeU16BE(out, it + 27 + 2 * p, 0);

        const bitmapBase = it + item.itemHeaderLen;
        for (let p = 0; p < item.pageCount; p++) {
          encodeAreaPageBitmap(
            out,
            bitmapBase + p * item.pageBitmapBytes,
            item.spec.pages[p],
            screenWidth,
            area.x,
            area.y,
            area.width,
            area.height,
            item.pageW,
            item.xShift,
            planes
          );
        }

        if (totalPages === 0) firstPageBitmapBytes = item.pageBitmapBytes;
        totalPages += item.pageCount;
        totalBitmapBytes += item.bitmapBytes;
        lastContentWidth = item.contentWidth;
        itemRel += item.itemHeaderLen + item.bitmapBytes;
      }
    }
  }

  return {
    file: out,
    colorMode,
    planes,
    pageCount: totalPages,
    pageBitmapBytes: firstPageBitmapBytes,
    bitmapBytes: totalBitmapBytes,
    contentWidth: lastContentWidth,
  };
}

/**
 * Construye un archivo de programa "HC/HP" con una o más áreas "HA"
 * independientes (§7.3–7.5).
 */
export function buildHD2020ProgramFileAreas(
  areas: HD2020AreaSpec[],
  screenWidth: number,
  screenHeight: number,
  opts: HD2020MultiAreaOptions = {}
): HD2020ProgramFile {
  return buildHD2020ProgramFilePrograms([{ areas }], screenWidth, screenHeight, opts);
}

/** Variante de una sola página de `buildHD2020ProgramFilePages`. */
export function buildHD2020ProgramFile(
  image: Uint8ClampedArray,
  width: number,
  height: number,
  opts: HD2020ProgramFileOptions = {}
): HD2020ProgramFile {
  return buildHD2020ProgramFilePages([image], width, height, opts);
}

/**
 * Mapa de bits (fila mayor, 1 bpp por plano) para el área en tiempo real
 * (INIT/SEND/END_SEND_REAL_FILE 0x18/0x19/0x1A) a partir de la MISMA imagen
 * RGBA que usa el archivo de programa. El servidor antepone la cabecera "HA".
 *
 * Este es el canal que permite refrescar la pantalla cada segundo SIN reescribir
 * la flash del programa (que provoca el apagado de ~1 s). Se usa para mover el
 * contador/cuenta regresiva de forma continua.
 */
export function buildHD2020RealtimeBitmap(
  image: Uint8ClampedArray,
  width: number,
  height: number,
  colorMode: number
): { bitmap: Uint8Array; planes: number } {
  const planes = colorMode === 2 ? 3 : colorMode === 1 ? 2 : 1;
  const pageW = roundUp(width, 32);
  const rowBytes = pageW / 8;
  const out = new Uint8Array(rowBytes * height * planes);
  encodePageBitmap(out, 0, image, width, height, pageW, planes);
  return { bitmap: out, planes };
}

/** Umbral de brillo (canal máximo) para considerar un píxel "encendido".
 *  Se usa el canal más brillante y no la luminancia ponderada, para que los
 *  colores puros no se descarten (el rojo #FF0000 tiene luminancia ~76 y
 *  quedaría por debajo del umbral si se ponderara). */
const LIT_BRIGHTNESS = 100;
/** Umbral por canal (~53% del máximo normalizado) para decidir si un píxel usa
 *  el plano R/G/B. Mantiene el verde libre de componente azul (celeste) y el
 *  ámbar libre de puntos rojos sueltos. */
const CHANNEL_THRESHOLD = 135;

function pixelBrightness(image: Uint8ClampedArray, p: number): number {
  return Math.max(image[p], image[p + 1], image[p + 2]);
}

function encodeAreaPageBitmap(
  out: Uint8Array,
  base: number,
  image: Uint8ClampedArray,
  screenWidth: number,
  areaX: number,
  areaY: number,
  areaWidth: number,
  areaHeight: number,
  pageW: number,
  xShift: number,
  planes: number
): void {
  const rowBytes = pageW / 8;
  for (let ly = 0; ly < areaHeight; ly++) {
    const row = ly * rowBytes * planes;
    const sy = areaY + ly;
    for (let lx = 0; lx < areaWidth; lx++) {
      const sx = areaX + lx;
      const p = (sy * screenWidth + sx) * 4;
      const maxChan = pixelBrightness(image, p);
      if (maxChan <= LIT_BRIGHTNESS) continue;
      const scale = 255 / maxChan;
      const nr = image[p] * scale;
      const ng = image[p + 1] * scale;
      const nb = image[p + 2] * scale;
      const dx = xShift + lx;
      const bit = 0x80 >> (dx % 8);
      const col = (dx / 8) | 0;
      if (planes === 1) {
        out[base + row + col] |= bit;
      } else if (planes === 2) {
        const useRed = nr >= CHANNEL_THRESHOLD;
        const useGreen = ng >= CHANNEL_THRESHOLD;
        const both = !useRed && !useGreen;
        if (useRed || both) out[base + row + col] |= bit;
        if (useGreen || both) out[base + row + rowBytes + col] |= bit;
      } else {
        if (nr >= CHANNEL_THRESHOLD) out[base + row + col] |= bit;
        if (ng >= CHANNEL_THRESHOLD) out[base + row + rowBytes + col] |= bit;
        if (nb >= CHANNEL_THRESHOLD) out[base + row + 2 * rowBytes + col] |= bit;
      }
    }
  }
}

function encodePageBitmap(
  out: Uint8Array,
  base: number,
  image: Uint8ClampedArray,
  width: number,
  height: number,
  pageW: number,
  planes: number
): void {
  encodeAreaPageBitmap(out, base, image, width, 0, 0, width, height, pageW, 0, planes);
}

function lastLitColumnInRect(
  image: Uint8ClampedArray,
  screenWidth: number,
  areaX: number,
  areaY: number,
  areaWidth: number,
  areaHeight: number
): number {
  for (let lx = areaWidth - 1; lx >= 0; lx--) {
    const sx = areaX + lx;
    for (let ly = 0; ly < areaHeight; ly++) {
      const sy = areaY + ly;
      const p = (sy * screenWidth + sx) * 4;
      if (pixelBrightness(image, p) > LIT_BRIGHTNESS) return lx;
    }
  }
  return areaWidth;
}

function lastLitColumn(image: Uint8ClampedArray, width: number, height: number): number {
  return lastLitColumnInRect(image, width, 0, 0, width, height);
}

function roundUp(v: number, m: number): number {
  return Math.ceil(v / m) * m;
}

function randomUuid(): Uint8Array {
  const uuid = new Uint8Array(16);
  for (let i = 0; i < 16; i++) uuid[i] = (Math.random() * 256) | 0;
  return uuid;
}

// ─── Utilidades ─────────────────────────────────────────────────────────────

function writeU16BE(buf: Uint8Array, off: number, value: number): void {
  buf[off] = (value >> 8) & 0xff;
  buf[off + 1] = value & 0xff;
}

function writeU24BE(buf: Uint8Array, off: number, value: number): void {
  buf[off] = (value >> 16) & 0xff;
  buf[off + 1] = (value >> 8) & 0xff;
  buf[off + 2] = value & 0xff;
}

function writeU32BE(buf: Uint8Array, off: number, value: number): void {
  buf[off] = (value >>> 24) & 0xff;
  buf[off + 1] = (value >>> 16) & 0xff;
  buf[off + 2] = (value >>> 8) & 0xff;
  buf[off + 3] = value & 0xff;
}

function readU16BE(buf: Uint8Array, off: number): number {
  return ((buf[off] << 8) | buf[off + 1]) & 0xffff;
}

function readU32BE(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

/** Volcado hex legible para el Inspector. */
export function formatHD2020HexDump(buf: Uint8Array, limit = 96): string {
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

/** Convierte bytes a cadena hexadecimal en minúsculas. */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}
