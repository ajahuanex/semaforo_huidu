import type { ControllerModelSpec, MatrixProgram, MatrixZone, TextEffectType } from '../types/huidu';

export const HUIDU_CMD = {
  TRANSPORT_VERSION_ASK: 0x2001,
  TRANSPORT_VERSION_ANS: 0x2002,
  SDK_CMD_ASK: 0x2003,
  SDK_CMD_ANS: 0x2004,
  HEARTBEAT_ASK: 0x2005,
  HEARTBEAT_ANS: 0x2006,
  FILE_START_ASK: 0x8001,
  FILE_START_ANS: 0x8002,
  FILE_CONTENT_ASK: 0x8003,
  FILE_CONTENT_ANS: 0x8004,
  FILE_END_ASK: 0x8005,
  FILE_END_ANS: 0x8006,
} as const;

export const HUIDU_MODELS: ControllerModelSpec[] = [
  {
    id: 'HD-WF2',
    name: 'Huidu HD-WF2',
    series: 'Serie WF (Wi-Fi HUB75)',
    chipset: 'ESP32-S3 + HUB75E Dual',
    colorSupport: 'Full Color RGB',
    maxResolution: '1280×32 / 640×64 / 320×128',
    defaultPort: 10001,
    protocols: ['TCP 10001 (SDK 2.0)', 'UDP Discovery', 'Wi-Fi AP 192.168.6.1'],
    notes: '2 puertos HUB75E. Soporta texto, reloj, animación y firmware open-source ESP32-S3.',
  },
  {
    id: 'HD-WF1',
    name: 'Huidu HD-WF1',
    series: 'Serie WF (Wi-Fi HUB75)',
    chipset: 'ESP32-S3 + HUB75E Single',
    colorSupport: 'Full Color RGB',
    maxResolution: '640×32 / 320×64',
    defaultPort: 10001,
    protocols: ['TCP 10001 (SDK 2.0)', 'UDP Discovery', 'Wi-Fi AP 192.168.6.1'],
    notes: '1 puerto HUB75E compacto para carteles interiores y escaparates.',
  },
  {
    id: 'HD-W60',
    name: 'Huidu HD-W60',
    series: 'Serie W (Monocromo/Dual)',
    chipset: 'MCU Wi-Fi HUB12',
    colorSupport: 'Monocromo / Dual',
    maxResolution: '512×32 / 256×64',
    defaultPort: 10001,
    protocols: ['TCP 10001 (XML/Binario)', 'HD2020 / LedArt'],
    notes: '3 puertos HUB12 para módulos P10 de un solo color o bicolor.',
  },
  {
    id: 'HD-W62',
    name: 'Huidu HD-W62',
    series: 'Serie W (Monocromo/Dual)',
    chipset: 'MCU Wi-Fi HUB12',
    colorSupport: 'Monocromo / Dual',
    maxResolution: '1024×32 / 512×64',
    defaultPort: 10001,
    protocols: ['TCP 10001 (XML/Binario)', 'HD2020 / LedArt'],
    notes: '4 puertos HUB12 con mayor capacidad de píxeles horizontales.',
  },
  {
    id: 'HD-C16C',
    name: 'Huidu HD-C16C',
    series: 'Serie C (Multimedia Full Color)',
    chipset: 'ARM Cortex + FPGA',
    colorSupport: 'Full Color RGB',
    maxResolution: '655.360 px (ej. 1024×640)',
    defaultPort: 10001,
    protocols: ['TCP 10001 (SDK 3.0)', 'HTTP API :30080', 'XiaoHui Cloud'],
    notes: 'Reproductor asíncrono con decodificación de video, 10 puertos HUB75E y Wi-Fi/LAN.',
  },
  {
    id: 'HD-D16',
    name: 'Huidu HD-D16',
    series: 'Serie D (Comercial Full Color)',
    chipset: 'ARM + FPGA 4G/Wi-Fi',
    colorSupport: 'Full Color RGB',
    maxResolution: '650×128 / 4096 px ancho',
    defaultPort: 10001,
    protocols: ['TCP 10001 (SDK 2.0/3.0)', 'HTTP / Cloud API'],
    notes: 'Diseñado para rótulos comerciales con 4 puertos HUB75E y soporte 4G opcional.',
  },
];

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const EFFECT_CODE_MAP: Record<TextEffectType, number> = {
  immediate: 0,
  scroll_left: 2,
  scroll_right: 3,
  scroll_up: 4,
  scroll_down: 5,
  open_middle: 11,
  close_middle: 12,
  open_vertical: 9,
  bounce_top: 10,
  blink: 19,
  laser: 22,
};

export function buildGetIFVersionXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<sdk guid="##GUID">
  <in method="GetIFVersion">
    <version value="1000000"/>
  </in>
</sdk>`;
}

export function buildGetDeviceInfoXml(guid: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<sdk guid="${escapeXml(guid)}">
  <in method="GetDeviceInfo"/>
</sdk>`;
}

export function buildScreenPowerXml(guid: string, open: boolean): string {
  const method = open ? 'OpenScreen' : 'CloseScreen';
  return `<?xml version="1.0" encoding="utf-8"?>
<sdk guid="${escapeXml(guid)}">
  <in method="${method}"/>
</sdk>`;
}

export function buildSetLuminanceXml(guid: string, level: number): string {
  const clamped = Math.max(1, Math.min(100, Math.round(level)));
  return `<?xml version="1.0" encoding="utf-8"?>
<sdk guid="${escapeXml(guid)}">
  <in method="SetLuminancePloy">
    <mode value="default"/>
    <default value="${clamped}"/>
  </in>
</sdk>`;
}

export function buildSetTimeInfoXml(guid: string, isoDate = new Date().toISOString()): string {
  const datePart = isoDate.slice(0, 10);
  const timePart = isoDate.slice(11, 19);
  return `<?xml version="1.0" encoding="utf-8"?>
<sdk guid="${escapeXml(guid)}">
  <in method="SetTimeInfo">
    <timezone value="UTC+0"/>
    <sync value="none"/>
    <time value="${datePart} ${timePart}"/>
  </in>
</sdk>`;
}

export function buildRebootXml(guid: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<sdk guid="${escapeXml(guid)}">
  <in method="Reboot"/>
</sdk>`;
}

function renderZoneXml(zone: MatrixZone, idx: number): string {
  const rect = `<rectangle x="${zone.x}" y="${zone.y}" width="${zone.width}" height="${zone.height}"/>`;
  if (zone.type === 'text') {
    const effectId = EFFECT_CODE_MAP[zone.effect] ?? 0;
    return `      <area guid="area-${escapeXml(zone.id)}-${idx}" alpha="255">
        ${rect}
        <resources>
          <text guid="txt-${escapeXml(zone.id)}" singleLine="${zone.effect === 'scroll_left' || zone.effect === 'scroll_right' ? 'true' : 'false'}">
            <style align="${zone.align}" valign="middle"/>
            <string>${escapeXml(zone.text)}</string>
            <font name="Arial" size="${zone.fontSize}" color="${escapeXml(zone.color)}" bold="${zone.bold}" italic="false" underline="false"/>
            <effect in="${effectId}" inSpeed="${zone.speed}" out="${effectId}" outSpeed="${zone.speed}" duration="3"/>
          </text>
        </resources>
      </area>`;
  }

  if (zone.type === 'counter' || zone.type === 'countdown') {
    const initial = zone.type === 'counter' ? zone.startSeconds : zone.durationSeconds;
    return `      <area guid="area-${escapeXml(zone.id)}-${idx}" alpha="255">
        ${rect}
        <resources>
          <text guid="num-${escapeXml(zone.id)}" singleLine="true">
            <style align="center" valign="middle"/>
            <string>${escapeXml(String(initial))}</string>
            <font name="Arial" size="${zone.fontSize}" color="${escapeXml(zone.color)}" bold="true" italic="false" underline="false"/>
            <effect in="0" inSpeed="5" out="0" outSpeed="5" duration="1"/>
          </text>
        </resources>
      </area>`;
  }

  if (zone.type === 'clock') {
    return `      <area guid="area-${escapeXml(zone.id)}-${idx}" alpha="255">
        ${rect}
        <resources>
          <clock guid="clk-${escapeXml(zone.id)}" type="digital" timezone="0">
            <title display="false"/>
            <date display="${zone.format === 'DD/MM HH:mm'}" format="yyyy-MM-dd" color="${escapeXml(zone.color)}" size="${zone.fontSize}"/>
            <time display="true" format="${zone.format === 'HH:mm' ? 'HH:mm' : 'HH:mm:ss'}" color="${escapeXml(zone.color)}" size="${zone.fontSize}"/>
          </clock>
        </resources>
      </area>`;
  }

  // Pixel matrix exported as inline hex bitmap reference
  return `      <area guid="area-${escapeXml(zone.id)}-${idx}" alpha="255">
        ${rect}
        <resources>
          <image guid="img-${escapeXml(zone.id)}" fit="fill">
            <file name="pixel_art_${escapeXml(zone.id)}.png"/>
            <effect in="0" inSpeed="1" out="0" outSpeed="1" duration="5"/>
          </image>
        </resources>
      </area>`;
}

export function buildAddProgramXml(
  guid: string,
  program: MatrixProgram,
  screenWidth: number,
  screenHeight: number
): string {
  const zonesXml = program.zones.map((z, i) => renderZoneXml(z, i)).join('\n');
  const borderXml = program.borderEnabled
    ? `\n    <border type="solid" speed="3" color="${escapeXml(program.borderColor)}"/>`
    : '';

  return `<?xml version="1.0" encoding="utf-8"?>
<sdk guid="${escapeXml(guid)}">
  <in method="AddProgram">
    <screen timeStamps="${Date.now()}" width="${screenWidth}" height="${screenHeight}">
      <program guid="prog-${escapeXml(program.id)}" type="normal" name="${escapeXml(program.name)}">
        <playControl count="1" duration="${program.durationSec}" disabled="false"/>${borderXml}
${zonesXml}
      </program>
    </screen>
  </in>
</sdk>`;
}

/**
 * Generates an accurate byte-level hex preview of a Huidu SDK 2.0 TCP packet
 * Format (Little-Endian):
 * - Bytes 0..1: uint16LE total packet length
 * - Bytes 2..3: uint16LE command code (e.g. 0x2001, 0x2003)
 * - For 0x2001: Bytes 4..7: uint32LE transport version (0x01000005)
 * - For 0x2003: Bytes 4..7: uint32LE xml total length, Bytes 8..11: uint32LE index (0), Bytes 12..N: UTF-8 XML
 */
export function buildTcpPacketHexPreview(cmd: number, xmlPayload?: string): {
  byteLength: number;
  hexDump: string;
} {
  const bytes: number[] = [];
  if (cmd === HUIDU_CMD.TRANSPORT_VERSION_ASK || cmd === HUIDU_CMD.TRANSPORT_VERSION_ANS) {
    const totalLen = 8;
    bytes.push(totalLen & 0xff, (totalLen >> 8) & 0xff);
    bytes.push(cmd & 0xff, (cmd >> 8) & 0xff);
    // Version 0x01000005 little-endian
    bytes.push(0x05, 0x00, 0x00, 0x01);
  } else if (cmd === HUIDU_CMD.HEARTBEAT_ASK || cmd === HUIDU_CMD.HEARTBEAT_ANS) {
    const totalLen = 4;
    bytes.push(totalLen & 0xff, (totalLen >> 8) & 0xff);
    bytes.push(cmd & 0xff, (cmd >> 8) & 0xff);
  } else {
    const encoder = new TextEncoder();
    const xmlBytes = encoder.encode(xmlPayload ?? '');
    const totalLen = 12 + xmlBytes.length;
    bytes.push(totalLen & 0xff, (totalLen >> 8) & 0xff);
    bytes.push(cmd & 0xff, (cmd >> 8) & 0xff);
    // Total XML length (uint32LE)
    bytes.push(
      xmlBytes.length & 0xff,
      (xmlBytes.length >> 8) & 0xff,
      (xmlBytes.length >> 16) & 0xff,
      (xmlBytes.length >> 24) & 0xff
    );
    // Chunk index = 0 (uint32LE)
    bytes.push(0x00, 0x00, 0x00, 0x00);
    for (let i = 0; i < xmlBytes.length; i++) {
      bytes.push(xmlBytes[i]);
    }
  }

  const maxPreviewBytes = 96;
  const previewSlice = bytes.slice(0, maxPreviewBytes);
  const hexLines: string[] = [];
  for (let i = 0; i < previewSlice.length; i += 16) {
    const chunk = previewSlice.slice(i, i + 16);
    const offset = i.toString(16).padStart(4, '0');
    const hex = chunk.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
    const ascii = chunk
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
      .join('');
    hexLines.push(`${offset}  ${hex.padEnd(47, ' ')}  |${ascii}|`);
  }
  if (bytes.length > maxPreviewBytes) {
    hexLines.push(`... (+${bytes.length - maxPreviewBytes} bytes más en trama TCP)`);
  }

  return {
    byteLength: bytes.length,
    hexDump: hexLines.join('\n'),
  };
}
