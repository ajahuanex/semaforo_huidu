export type ControllerModelId =
  | 'HD-WF1'
  | 'HD-WF2'
  | 'HD-W60'
  | 'HD-W62'
  | 'HD-C16C'
  | 'HD-D16';

export interface ControllerModelSpec {
  id: ControllerModelId;
  name: string;
  series: string;
  chipset: string;
  colorSupport: 'Monocromo / Dual' | 'Full Color RGB';
  maxResolution: string;
  defaultPort: number;
  protocols: string[];
  notes: string;
}

export type ConnectionMode = 'tcp' | 'emulator';

/** Familia de protocolo de control: SDK 2.0 (XML/TCP) o HD2020/Gen6 (binario/TCP). */
export type ControllerProtocol = 'sdk2' | 'hd2020';

export interface MatrixConfig {
  ip: string;
  port: number;
  model: ControllerModelId;
  width: number;
  height: number;
  brightness: number;
  screenOn: boolean;
  guid: string;
  mode: ConnectionMode;
  protocol: ControllerProtocol;
  /** Modo de color de la tarjeta (0 mono, 1 dual, 2 RGB), según detección. */
  colorMode?: number;
}

export type TextEffectType =
  | 'immediate'
  | 'scroll_left'
  | 'scroll_right'
  | 'scroll_up'
  | 'scroll_down'
  | 'open_middle'
  | 'close_middle'
  | 'open_vertical'
  | 'bounce_top'
  | 'blink'
  | 'laser';

export interface TextZoneConfig {
  id: string;
  type: 'text';
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  color: string;
  fontSize: number;
  bold: boolean;
  effect: TextEffectType;
  speed: number; // 1 (fastest) to 10 (slowest)
  align: 'left' | 'center' | 'right';
}

export interface ClockZoneConfig {
  id: string;
  type: 'clock';
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  format: 'HH:mm:ss' | 'HH:mm' | 'DD/MM HH:mm';
  fontSize: number;
}

export interface PixelZoneConfig {
  id: string;
  type: 'pixel';
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  pixels: string[]; // hex colors array length = width * height
}

/** Formato de presentación del valor de un contador / cuenta regresiva. */
export type NumberFormat = 'seconds' | 'mm:ss' | 'hh:mm:ss';

/** Zona de contador ascendente (segundos desde el inicio de la sesión). */
export interface CounterZoneConfig {
  id: string;
  type: 'counter';
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  fontSize: number;
  /** Valor inicial (segundos) desde el que empieza a contar hacia arriba. */
  startSeconds: number;
  format: NumberFormat;
}

/** Zona de cuenta regresiva (segundos restantes hasta 0). */
export interface CountdownZoneConfig {
  id: string;
  type: 'countdown';
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  fontSize: number;
  /** Duración total de la cuenta regresiva en segundos. */
  durationSeconds: number;
  format: NumberFormat;
}

/** Figura que se dibuja en el módulo 6 del semáforo según la fase activa. */
export type SemaphoreSignal =
  | 'none'
  | 'stop'
  | 'cross'
  | 'warning'
  | 'arrow_left'
  | 'arrow_right'
  | 'arrow_up'
  | 'arrow_down'
  | 'turn_left'
  | 'turn_right'
  | 'ped_walk'
  | 'ped_run'
  | 'ped_stop'
  | 'face_angry'
  | 'face_happy';

/** Disposición de los focos del semáforo:
 *  - 'three': 3 focos separados (rojo, ámbar, verde).
 *  - 'unified_rounded': los 3 focos prendidos juntos en el color activo formando un bloque con esquinas curvas.
 *  - 'center_only': solo el foco central (puesto del ámbar) cambiando de color. */
export type SemaphoreLampLayout = 'three' | 'unified_rounded' | 'center_only';

/** Tipo de letra / estilo para los dígitos de cuenta regresiva del semáforo. */
export type SemaphoreCountdownStyle = 'seven' | 'solid' | 'matrix' | 'mono' | 'rounded' | 'stencil';

/** Zona de semáforo: el panel se divide en 6 módulos de 32×32. Módulos 1-3 =
 *  3 lámparas (rojo/amarillo/verde), módulos 4-5 = contador de la fase, módulo 6
 *  = figura según la fase (flecha, señal de pare, aviso, peatón…). Ciclo en
 *  orden rojo → verde → amarillo. */
export interface SemaphoreZoneConfig {
  id: string;
  type: 'semaphore';
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Orientación del semáforo: 'auto' (vertical si alto > ancho), 'horizontal' o 'vertical'. */
  orientation?: 'auto' | 'horizontal' | 'vertical';
  /** Disposición de los focos: 3 separados, bloque único curvo, o solo centro. */
  lampLayout?: SemaphoreLampLayout;
  /** Si > 0, en los últimos N segundos de la fase verde el peatón pasa de caminar a correr. */
  pedRunLastSeconds?: number;
  /** Duración de la fase roja en segundos. */
  redSeconds: number;
  /** Duración de la fase amarilla en segundos. */
  yellowSeconds: number;
  /** Duración de la fase verde en segundos. */
  greenSeconds: number;
  /** Mostrar la cuenta regresiva de la fase actual (módulos 4-5). El color del
   *  número es siempre el de la fase activa, como en un semáforo real. */
  showCountdown: boolean;
  /** Alto del número en px (display de 7 segmentos). Si falta ocupa la altura del módulo. */
  countdownSize?: number;
  /** Estilo del contador: 7 segmentos, condensada ('solid'), matricial LED, mono, redondeada o cartel. */
  countdownStyle?: SemaphoreCountdownStyle;
  /** Grosor del trazo del display de 7 segmentos. Por defecto 'normal'. */
  countdownThickness?: 'thin' | 'normal' | 'thick';
  /** Formato del contador: '03' en segundos (por defecto) o 'mm:ss'. */
  countdownFormat?: 'seconds' | 'mm:ss';
  /** Figura del módulo 6 en la fase roja. Por defecto 'stop'. */
  signalRed?: SemaphoreSignal;
  /** Figura del módulo 6 en la fase amarilla. Por defecto 'warning'. */
  signalYellow?: SemaphoreSignal;
  /** Figura del módulo 6 en la fase verde. Por defecto 'arrow_right'. */
  signalGreen?: SemaphoreSignal;
  /** Color de la lámpara roja. Por defecto rojo puro. */
  redColor?: string;
  /** Color de la lámpara ámbar. Por defecto ámbar/naranja. */
  amberColor?: string;
  /** Color de la lámpara verde. Por defecto verde semáforo. */
  greenColor?: string;
  /** Forma de las lámparas: círculo (por defecto), cuadrado 32×32 o cuadrado redondeado. */
  lampShape?: 'circle' | 'square' | 'rounded';
  /** Cuando una lámpara está apagada, deja un puntito central en su color. */
  offCenterDot?: boolean;
  /** Dibuja líneas simples de ojos y boca dentro del foco encendido (enojado en rojo, feliz en verde). */
  lampFaces?: boolean;
  /** Efecto de entrada del semáforo (§7.7). Por defecto 'immediate' (sin efecto). */
  entryEffect?: TextEffectType;
  /** Efecto de salida del semáforo (§7.7). Por defecto 'immediate' (sin efecto). */
  exitEffect?: TextEffectType;
  /** Duración del efecto de entrada/salida en milisegundos (< 1000 ms). Por defecto 450 ms. */
  effectDurationMs?: number;
  /** Velocidad heredada de los efectos de entrada/salida (1 rápida .. 10 lenta). */
  effectSpeed?: number;
}

export type MatrixZone =
  | TextZoneConfig
  | ClockZoneConfig
  | PixelZoneConfig
  | CounterZoneConfig
  | CountdownZoneConfig
  | SemaphoreZoneConfig;

export interface MatrixProgram {
  id: string;
  name: string;
  durationSec: number;
  borderEnabled: boolean;
  borderColor: string;
  /** Efecto de entrada aplicado a la pantalla completa (§7.7). La tarjeta recibe un único
   *  mapa de bits, por lo que el efecto es a nivel de programa, no de zona. */
  effect: TextEffectType;
  /** Efecto de salida aplicado al programa (§7.5 byte 23 / SDK out). Por defecto 'immediate'. */
  exitEffect?: TextEffectType;
  zones: MatrixZone[];
}

export interface PacketLogEntry {
  id: string;
  timestamp: string;
  direction: 'TX' | 'RX';
  mode: ConnectionMode;
  cmdHex: string;
  cmdName: string;
  byteLength: number;
  hexDump: string;
  xmlPayload?: string;
  latencyMs?: number;
  status: 'ok' | 'error';
  summary: string;
}

export interface DeviceInfoResponse {
  model: string;
  deviceId: string;
  firmwareVersion: string;
  fpgaVersion: string;
  screenWidth: number;
  screenHeight: number;
  rotation: number;
  freeStorageMb: number;
  wifiMode: string;
}
