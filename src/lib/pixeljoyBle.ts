/**
 * Cliente Web Bluetooth (Chrome / Edge en macOS, Linux, Windows y Android)
 * para conectar y controlar paneles LED PixelJoy directamente desde el navegador.
 */

import {
  PIXELJOY_CMD,
  PIXELJOY_HEAD,
  PIXELJOY_MODELS,
  buildBrightnessPacket,
  buildClearBoardPacket,
  buildDeleteFilePacket,
  buildGetFirmwareVersion,
  buildHandshakeFirst,
  buildHandshakeSecond,
  buildMusicRhythmPacket,
  buildPowerPacket,
  buildReadProperty,
  buildRhythmicSpectrumPacket,
  buildSendFileFrames,
  buildSetMultiPackV2,
  buildShowClockPacket,
  buildShowImgCmdFrames,
  buildSyncTimePacket,
  buildTimeReplyPacket,
  buildPixelJoyFrame,
  bytesToHex,
  encodeRgbaToSimplePng,
  inferPixelJoyModelFromServiceHex,
  isHandshakeSecondOk,
  matchPixelJoyModelByName,
  parseMultiAck,
  parsePixelJoyProperties,
  parsePixelJoyReply,
  parsePixelJoyVersion,
  randomFileName,
  type PixelJoyModel,
  type PixelJoyProperties,
  type PixelJoyReply,
} from './pixeljoyProtocol';

interface WebBluetoothCharacteristicLike extends EventTarget {
  uuid: string;
  properties: {
    write: boolean;
    writeWithoutResponse: boolean;
    notify: boolean;
  };
  value?: DataView | null;
  startNotifications(): Promise<WebBluetoothCharacteristicLike>;
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
  writeValueWithResponse?(value: BufferSource): Promise<void>;
  writeValue?(value: BufferSource): Promise<void>;
}

interface WebBluetoothServiceLike {
  uuid: string;
  getCharacteristics(): Promise<WebBluetoothCharacteristicLike[]>;
}

interface WebBluetoothServerLike {
  connected: boolean;
  connect(): Promise<WebBluetoothServerLike>;
  disconnect(): void;
  getPrimaryServices(): Promise<WebBluetoothServiceLike[]>;
}

interface WebBluetoothDeviceLike extends EventTarget {
  id: string;
  name?: string;
  gatt?: WebBluetoothServerLike;
}

interface WebBluetoothApiLike {
  requestDevice(options: {
    filters?: Array<{ namePrefix?: string; services?: string[] }>;
    acceptAllDevices?: boolean;
    optionalServices?: string[];
  }): Promise<WebBluetoothDeviceLike>;
}

export interface PixelJoyBleLogEntry {
  id: string;
  dir: 'TX' | 'RX' | 'INFO' | 'ERR';
  text: string;
  at: string;
}

export interface PixelJoyConnectionInfo {
  deviceId: string;
  deviceName: string;
  model: PixelJoyModel;
  firmware: string;
  properties: PixelJoyProperties;
}

function getWebBluetooth(): WebBluetoothApiLike {
  const nav = navigator as unknown as { bluetooth?: WebBluetoothApiLike };
  if (!nav?.bluetooth) {
    throw new Error(
      'Web Bluetooth no está disponible aquí. Abre http://localhost:3000 en Google Chrome (en macOS/Windows/Android).'
    );
  }
  return nav.bluetooth;
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as unknown as { bluetooth?: unknown }).bluetooth);
}

const ALL_OPTIONAL_SERVICES = Array.from(
  new Set([
    ...PIXELJOY_MODELS.map((m) => m.serviceUuid),
    ...PIXELJOY_MODELS.map((m) => m.scanUuid),
  ])
);

export class PixelJoyBleClient {
  private device: WebBluetoothDeviceLike | null = null;
  private server: WebBluetoothServerLike | null = null;
  private writeChar: WebBluetoothCharacteristicLike | null = null;
  private notifyChar: WebBluetoothCharacteristicLike | null = null;
  private rxQueue: PixelJoyReply[] = [];
  private rxWaiters: Array<(r: PixelJoyReply) => void> = [];
  private useWriteWithoutResponse = true;
  private packV2Num = 1;
  private attPayloadSplit = 180;
  private streamSilent = false;
  private uploadedSlots = new Set<string>();
  private needsDeleteBeforeOverwrite = false;
  private musicModeEnabled = false;
  private musicModeStyle = -1;
  private gattQueue: Promise<unknown> = Promise.resolve();

  /** Serializa todas las operaciones GATT para evitar colisiones si el usuario
   *  cambia estilo o pulsa botones mientras transmite el micrófono en vivo. */
  private enqueueGatt<T>(task: () => Promise<T>): Promise<T> {
    const run = this.gattQueue.then(task, task);
    this.gattQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  public info: PixelJoyConnectionInfo | null = null;
  public onLog?: (entry: PixelJoyBleLogEntry) => void;
  public onDisconnect?: () => void;

  private log(dir: PixelJoyBleLogEntry['dir'], text: string): void {
    this.onLog?.({
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      dir,
      text,
      at: new Date().toLocaleTimeString(),
    });
  }

  get isConnected(): boolean {
    return Boolean(this.server?.connected && this.writeChar && this.info);
  }

  async scanAndConnect(showAllDevices = false, fallbackW = 96, fallbackH = 16): Promise<PixelJoyConnectionInfo> {
    const bt = getWebBluetooth();
    await this.disconnect();

    this.log('INFO', showAllDevices ? 'Abriendo selector BLE (todos los dispositivos)...' : 'Buscando paneles PixelJoy (P0xx)...');

    const device = await bt.requestDevice(
      showAllDevices
        ? { acceptAllDevices: true, optionalServices: ALL_OPTIONAL_SERVICES }
        : {
            filters: [
              { namePrefix: 'P0' },
              ...PIXELJOY_MODELS.map((m) => ({ services: [m.scanUuid] })),
            ],
            optionalServices: ALL_OPTIONAL_SERVICES,
          }
    );

    if (!device.gatt) {
      throw new Error('El dispositivo BLE seleccionado no expone servidor GATT.');
    }

    device.addEventListener('gattserverdisconnected', () => {
      this.log('INFO', 'Panel PixelJoy desconectado.');
      this.cleanupRefs();
      this.onDisconnect?.();
    });

    this.device = device;
    this.log('INFO', `Conectando a "${device.name || device.id}"...`);
    const server = await device.gatt.connect();
    this.server = server;

    const services = await server.getPrimaryServices();
    let model = matchPixelJoyModelByName(device.name);
    let writeChar: WebBluetoothCharacteristicLike | null = null;
    let notifyChar: WebBluetoothCharacteristicLike | null = null;

    // Busca el servicio PixelJoy (e0xx) y sus características de escritura (a0xx) y notificación (f0xx)
    for (const svc of services) {
      const uuidLower = svc.uuid.toLowerCase();
      const chars = await svc.getCharacteristics();
      const shortSvc = uuidLower.slice(4, 8);
      if (!model && shortSvc.startsWith('e0')) {
        model = inferPixelJoyModelFromServiceHex(shortSvc, fallbackW, fallbackH);
      }

      for (const ch of chars) {
        const cu = ch.uuid.toLowerCase();
        if (model && cu === model.writeUuid) writeChar = ch;
        if (model && cu === model.notifyUuid) notifyChar = ch;
        if (!writeChar && (cu.slice(4, 8).startsWith('a0') || ch.properties.writeWithoutResponse || ch.properties.write)) {
          if (shortSvc.startsWith('e0') || cu.slice(4, 8).startsWith('a0')) writeChar = ch;
        }
        if (!notifyChar && (cu.slice(4, 8).startsWith('f0') || ch.properties.notify)) {
          if (shortSvc.startsWith('e0') || cu.slice(4, 8).startsWith('f0')) notifyChar = ch;
        }
      }
      if (writeChar && notifyChar) break;
    }

    if (!writeChar || !notifyChar) {
      throw new Error(
        `No se encontraron las características BLE de PixelJoy (A0xx/F0xx) en "${device.name || device.id}".`
      );
    }

    if (!model) {
      model = inferPixelJoyModelFromServiceHex(writeChar.uuid.slice(4, 8), fallbackW, fallbackH);
    }

    this.writeChar = writeChar;
    this.notifyChar = notifyChar;
    this.useWriteWithoutResponse = Boolean(writeChar.properties.writeWithoutResponse);

    notifyChar.addEventListener('characteristicvaluechanged', (ev: Event) => {
      const target = ev.target as WebBluetoothCharacteristicLike | null;
      const dv = target?.value;
      if (!dv) return;
      const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
      this.handleNotify(new Uint8Array(bytes));
    });
    await notifyChar.startNotifications();
    this.log('INFO', `GATT listo · modelo ${model.pid} (${model.width}×${model.height}) · notify activo`);

    await this.runHandshake();
    const props = await this.readProperties();
    this.packV2Num = props.preferredPackV2Num;
    if (props.supportPackV2 && props.packV2Num !== this.packV2Num) {
      await this.writeRaw(buildSetMultiPackV2(true, this.packV2Num));
    }

    let fw = 'desconocida';
    try {
      const fwReply = await this.request(buildGetFirmwareVersion(), PIXELJOY_CMD.GET_FIRMWARE_VERSION, 2500);
      fw = parsePixelJoyVersion(fwReply.payload);
    } catch {
      // opcional
    }

    try {
      await this.writeRaw(buildSyncTimePacket());
      await this.writeRaw(buildPixelJoyFrame(PIXELJOY_CMD.START_SYNC_TIME, new Uint8Array([0x01])));
    } catch {
      // opcional
    }

    this.info = {
      deviceId: device.id,
      deviceName: device.name || model.pid,
      model,
      firmware: fw,
      properties: props,
    };
    return this.info;
  }

  private cleanupRefs(): void {
    this.server = null;
    this.writeChar = null;
    this.notifyChar = null;
    this.info = null;
    this.rxQueue = [];
    this.rxWaiters = [];
    this.uploadedSlots.clear();
    this.needsDeleteBeforeOverwrite = false;
    this.musicModeEnabled = false;
    this.musicModeStyle = -1;
  }

  async disconnect(): Promise<void> {
    try {
      if (this.server?.connected) {
        this.server.disconnect();
      }
    } catch {
      // ignorar
    } finally {
      this.cleanupRefs();
    }
  }

  private handleNotify(data: Uint8Array): void {
    if (!this.streamSilent) this.log('RX', bytesToHex(data));
    try {
      const reply = parsePixelJoyReply(data);
      if (reply.head === PIXELJOY_HEAD.GET_TIME) {
        void this.writeRaw(buildTimeReplyPacket());
        return;
      }
      const waiter = this.rxWaiters.shift();
      if (waiter) waiter(reply);
      else {
        this.rxQueue.push(reply);
        if (this.rxQueue.length > 40) this.rxQueue.shift();
      }
    } catch (err) {
      this.log('ERR', err instanceof Error ? err.message : 'Notificación no reconocida');
    }
  }

  private async writeRaw(data: Uint8Array): Promise<void> {
    const ch = this.writeChar;
    if (!ch) throw new Error('Panel PixelJoy no conectado.');
    if (!this.streamSilent) this.log('TX', bytesToHex(data));
    const step = 180;
    for (let i = 0; i < data.length; i += step) {
      const slice = data.slice(i, Math.min(i + step, data.length));
      if (this.useWriteWithoutResponse && ch.writeValueWithoutResponse) {
        await ch.writeValueWithoutResponse(slice);
      } else if (ch.writeValueWithResponse) {
        await ch.writeValueWithResponse(slice);
      } else if (ch.writeValue) {
        await ch.writeValue(slice);
      } else {
        throw new Error('La característica BLE no soporta escritura.');
      }
    }
  }

  private async expect(
    opts: { cmd?: number; heads?: number[]; timeoutMs?: number } = {}
  ): Promise<PixelJoyReply> {
    const heads = opts.heads ?? [PIXELJOY_HEAD.DEV];
    const deadline = Date.now() + (opts.timeoutMs ?? 5000);

    while (true) {
      const matchIdx = this.rxQueue.findIndex(
        (r) => heads.includes(r.head) && (opts.cmd === undefined || r.cmd === opts.cmd)
      );
      if (matchIdx >= 0) {
        const [hit] = this.rxQueue.splice(matchIdx, 1);
        return hit;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timeout esperando respuesta BLE (cmd=${opts.cmd ?? '*'}).`);
      }
      const next = await new Promise<PixelJoyReply>((resolve, reject) => {
        const t = window.setTimeout(() => {
          const idx = this.rxWaiters.indexOf(onMsg);
          if (idx >= 0) this.rxWaiters.splice(idx, 1);
          reject(new Error(`Timeout esperando respuesta BLE (cmd=${opts.cmd ?? '*'}).`));
        }, remaining);
        const onMsg = (reply: PixelJoyReply) => {
          window.clearTimeout(t);
          resolve(reply);
        };
        this.rxWaiters.push(onMsg);
      });
      if (heads.includes(next.head) && (opts.cmd === undefined || next.cmd === opts.cmd)) {
        return next;
      }
    }
  }

  private async request(data: Uint8Array, cmd: number, timeoutMs = 4000): Promise<PixelJoyReply> {
    await this.writeRaw(data);
    return this.expect({ cmd, timeoutMs });
  }

  private async runHandshake(): Promise<void> {
    let r1: PixelJoyReply | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.writeRaw(buildHandshakeFirst());
      try {
        r1 = await this.expect({ cmd: PIXELJOY_CMD.SHAKE_HAND_FIRST, timeoutMs: 1200 });
        break;
      } catch {
        // reintentar
      }
    }
    if (!r1) throw new Error('El panel no respondió al handshake CCHIP 1.');
    const r2 = await this.request(buildHandshakeSecond(r1.payload), PIXELJOY_CMD.SHAKE_HAND_SECOND, 3000);
    if (!isHandshakeSecondOk(r2.payload)) {
      throw new Error('Handshake CCHIP rechazado por el panel.');
    }
    this.log('INFO', 'Handshake CCHIP OK');
  }

  private async readProperties(): Promise<PixelJoyProperties> {
    const r = await this.request(buildReadProperty(), PIXELJOY_CMD.READ_PROPERTY, 3500);
    return parsePixelJoyProperties(r.payload);
  }

  private async sendMulti(packets: Uint8Array[], expectFileReply: boolean): Promise<void> {
    const n = Math.max(1, this.packV2Num);
    const noWait = Boolean(this.info?.properties.supportNoResponseA4 && expectFileReply);
    let i = 0;
    while (i < packets.length) {
      const end = Math.min(i + n, packets.length);
      for (let j = i; j < end; j++) {
        await this.writeRaw(packets[j]);
      }
      i = end;
      if (noWait) {
        await new Promise((res) => setTimeout(res, 20));
        const remaining: PixelJoyReply[] = [];
        for (const r of this.rxQueue) {
          if (r.head === PIXELJOY_HEAD.MULTI_ACK_V2) {
            const ack = parseMultiAck(r);
            if (ack.resendFrom) {
              i = Math.max(0, ack.resendFrom - 1);
            }
          } else {
            remaining.push(r);
          }
        }
        this.rxQueue = remaining;
        continue;
      }
      if (i >= packets.length && expectFileReply) break;
      const ackReply = await this.expect({
        heads: [PIXELJOY_HEAD.MULTI_ACK, PIXELJOY_HEAD.MULTI_ACK_V2],
        timeoutMs: 8000,
      });
      const ack = parseMultiAck(ackReply);
      if (ack.resendFrom) {
        i = Math.max(0, ack.resendFrom - 1);
      }
    }
  }

  private async deleteFileSafe(name: string): Promise<void> {
    try {
      await this.writeRaw(buildDeleteFilePacket(name));
      await this.expect({ cmd: PIXELJOY_CMD.DELETE_FILE, timeoutMs: 120 }).catch(() => {});
    } catch {
      // ignorar si el archivo no existía o no responde ACK
    }
  }

  private async uploadFile(name: string, data: Uint8Array): Promise<void> {
    this.rxQueue = this.rxQueue.filter(
      (q) => q.cmd !== PIXELJOY_CMD.SEND_FILE && q.head !== PIXELJOY_HEAD.MULTI_ACK && q.head !== PIXELJOY_HEAD.MULTI_ACK_V2
    );
    const attemptUpload = async (): Promise<PixelJoyReply> => {
      const { multi, frames } = buildSendFileFrames(name, data, this.attPayloadSplit);
      if (multi) {
        await this.sendMulti(frames, true);
      } else {
        await this.writeRaw(frames[0]);
      }
      return this.expect({ cmd: PIXELJOY_CMD.SEND_FILE, timeoutMs: 12000 });
    };

    if (this.needsDeleteBeforeOverwrite && this.uploadedSlots.has(name)) {
      await this.deleteFileSafe(name);
    }

    let r = await attemptUpload();
    if (!r.payload.length || r.payload[0] !== 1) {
      // Muchos paneles rechazan sobrescribir un nombre existente sin DELETE_FILE previo.
      this.needsDeleteBeforeOverwrite = true;
      await this.deleteFileSafe(name);
      r = await attemptUpload();
    }
    if (!r.payload.length || r.payload[0] !== 1) {
      const code = r.payload.length ? `0x${r.payload[0].toString(16).padStart(2, '0')}` : 'vacío';
      throw new Error(`El panel rechazó el archivo PNG "${name}" (respuesta=${code}).`);
    }
    this.uploadedSlots.add(name);
  }

  async setPower(on: boolean): Promise<void> {
    return this.enqueueGatt(() => this.writeRaw(buildPowerPacket(on)));
  }

  async setBrightness(level: number): Promise<void> {
    return this.enqueueGatt(() => this.writeRaw(buildBrightnessPacket(level)));
  }

  async clearBoard(): Promise<void> {
    return this.enqueueGatt(async () => {
      this.musicModeEnabled = false;
      await this.writeRaw(buildClearBoardPacket());
    });
  }

  async showClock(
    style = 0,
    h24 = true,
    showDate = false,
    rgb: [number, number, number] = [56, 189, 248]
  ): Promise<void> {
    return this.enqueueGatt(async () => {
      this.musicModeEnabled = false;
      await this.writeRaw(buildShowClockPacket(style, h24, showDate, rgb));
    });
  }

  /** Activa o desactiva el modo nativo Music Rhythm (`0x1A`) del firmware. */
  async setMusicRhythm(on: boolean, style = 1, silent = false): Promise<void> {
    return this.enqueueGatt(async () => {
      const prevSilent = this.streamSilent;
      this.streamSilent = silent;
      try {
        await this.writeRaw(buildMusicRhythmPacket(on, style));
        await this.expect({ cmd: PIXELJOY_CMD.MUSIC_RHYTHM, timeoutMs: 1200 }).catch(() => {});
        this.musicModeEnabled = on;
        this.musicModeStyle = on ? style : -1;
      } finally {
        this.streamSilent = prevSilent;
      }
    });
  }

  /** Envía 16 bandas (0..255) usando `0x51 RHYTHMIC_SPECTRUM` directo en el callback BLE. */
  async sendRhythmicSpectrum(
    levels16: ArrayLike<number>,
    opts: { style?: number; silent?: boolean } = {}
  ): Promise<number> {
    return this.enqueueGatt(async () => {
      const style = opts.style ?? 1;
      if (!this.musicModeEnabled || this.musicModeStyle !== style) {
        const prev = this.streamSilent;
        this.streamSilent = false;
        try {
          await this.writeRaw(buildMusicRhythmPacket(true, style));
          await this.expect({ cmd: PIXELJOY_CMD.MUSIC_RHYTHM, timeoutMs: 1200 }).catch(() => {});
          this.musicModeEnabled = true;
          this.musicModeStyle = style;
        } finally {
          this.streamSilent = prev;
        }
      }
      const pkt = buildRhythmicSpectrumPacket(levels16);
      const prevSilent = this.streamSilent;
      this.streamSilent = opts.silent ?? true;
      try {
        await this.writeRaw(pkt);
        return pkt.length;
      } finally {
        this.streamSilent = prevSilent;
      }
    });
  }

  async sendRgbaFrame(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    opts: { fixedSlotName?: string; silent?: boolean } = {}
  ): Promise<number> {
    return this.enqueueGatt(async () => {
      this.musicModeEnabled = false;
      const png = encodeRgbaToSimplePng(rgba, width, height);
      const name = opts.fixedSlotName ?? randomFileName('img');
      const prevSilent = this.streamSilent;
      this.streamSilent = Boolean(opts.silent);
      try {
        await this.uploadFile(name, png);
        const { multi, frames } = buildShowImgCmdFrames(name, 0, 0, this.attPayloadSplit);
        if (multi) {
          await this.sendMulti(frames, false);
        } else {
          await this.writeRaw(frames[0]);
        }
        return png.length;
      } catch (err) {
        this.log('ERR', err instanceof Error ? err.message : 'Error enviando frame PNG por BLE');
        throw err;
      } finally {
        this.streamSilent = prevSilent;
      }
    });
  }
}
