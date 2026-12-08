import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { HUIDU_MODELS } from '../lib/huiduProtocol';

const NODE_SNIPPET = `import net from 'net';

const HOST = '192.168.6.1'; // IP del punto Wi-Fi Huidu (AP) o IP LAN
const PORT = 10001;

function encodeTransportVersionAsk() {
  const buf = Buffer.alloc(8);
  buf.writeUInt16LE(8, 0);          // Longitud total (8 bytes)
  buf.writeUInt16LE(0x2001, 2);     // kTransportVersionAsk
  buf.writeUInt32LE(0x01000005, 4); // Versión de protocolo
  return buf;
}

function encodeSdkXmlAsk(xml) {
  const xmlBuf = Buffer.from(xml, 'utf-8');
  const header = Buffer.alloc(12);
  header.writeUInt16LE(12 + xmlBuf.length, 0);
  header.writeUInt16LE(0x2003, 2);  // kSDKCmdAsk
  header.writeUInt32LE(xmlBuf.length, 4);
  header.writeUInt32LE(0, 8);       // Índice de fragmento
  return Buffer.concat([header, xmlBuf]);
}

const client = new net.Socket();
let step = 0;

client.connect(PORT, HOST, () => {
  client.write(encodeTransportVersionAsk());
});

client.on('data', (data) => {
  const cmd = data.readUInt16LE(2);
  if (step === 0 && cmd === 0x2002) {
    step = 1;
    const xml = '<sdk guid="##GUID"><in method="GetIFVersion"><version value="1000000"/></in></sdk>';
    client.write(encodeSdkXmlAsk(xml));
  } else if (step === 1 && cmd === 0x2004) {
    const respXml = data.subarray(12).toString('utf-8');
    const guid = respXml.match(/guid="([^"]+)"/)?.[1] ?? '##GUID';
    step = 2;
    const infoXml = \`<sdk guid="\${guid}"><in method="GetDeviceInfo"/></sdk>\`;
    client.write(encodeSdkXmlAsk(infoXml));
  } else if (step === 2 && cmd === 0x2004) {
    console.log('Respuesta Huidu:', data.subarray(12).toString('utf-8'));
    client.destroy();
  }
});`;

const PYTHON_SNIPPET = `import socket, struct, re

HOST = "192.168.6.1"
PORT = 10001

def send_huidu_xml(sock, xml_str):
    data = xml_str.encode("utf-8")
    header = struct.pack("<HHII", 12 + len(data), 0x2003, len(data), 0)
    sock.sendall(header + data)

with socket.create_connection((HOST, PORT), timeout=3) as s:
    # Fase 1: Negociar versión de transporte (0x2001 -> 0x2002)
    s.sendall(struct.pack("<HHI", 8, 0x2001, 0x01000005))
    resp = s.recv(1024)

    # Fase 2: Obtener GUID de sesión (GetIFVersion)
    send_huidu_xml(s, '<sdk guid="##GUID"><in method="GetIFVersion"><version value="1000000"/></in></sdk>')
    if_resp = s.recv(4096)[12:].decode("utf-8")
    guid = re.search(r'guid="([^"]+)"', if_resp).group(1)

    # Fase 3: Encender pantalla o enviar comando
    send_huidu_xml(s, f'<sdk guid="{guid}"><in method="OpenScreen"/></sdk>')
    print(s.recv(4096)[12:].decode("utf-8"))`;

export const SdkDocsView: React.FC = () => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  return (
    <div className="space-y-6">
      {/* Architecture Overview */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Arquitectura del SDK de Huidu por Wi-Fi (TCP/IP + XML)
          </h2>
          <p className="text-sm text-slate-300 mt-1.5 leading-relaxed max-w-4xl">
            Las tarjetas controladoras de Shenzhen Huidu Technology (series WF, W, C y D) utilizan un protocolo híbrido binario + XML sobre sockets TCP en el puerto <span className="font-mono text-sky-300">10001</span>. Las aplicaciones oficiales como <em>HD2020</em>, <em>HDPlayer</em> y <em>LedArt</em> se comunican exactamente mediante esta secuencia de tramas Little-Endian.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4">
            <p className="text-xs font-mono text-sky-400">01. Topología Wi-Fi</p>
            <h3 className="text-sm font-semibold text-slate-100 mt-1">Modo AP y Modo STA</h3>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              En modo Punto de Acceso (AP), la tarjeta crea una red Wi-Fi propia (<span className="font-mono">HD-WF2-xxxx</span>) con IP fija <span className="font-mono text-slate-200">192.168.6.1</span>. En modo Estación (STA), se conecta a tu router local y escucha en su IP asignada por DHCP.
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4">
            <p className="text-xs font-mono text-sky-400">02. Handshake TCP</p>
            <h3 className="text-sm font-semibold text-slate-100 mt-1">Secuencia 0x2001 → GUID</h3>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              1) Cliente envía <span className="font-mono text-slate-200">0x2001</span> (TransportVersionAsk). 2) Tarjeta responde <span className="font-mono text-slate-200">0x2002</span>. 3) Cliente envía XML <span className="font-mono">GetIFVersion</span> en trama <span className="font-mono">0x2003</span> y obtiene el <span className="font-mono">guid</span> de sesión.
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4">
            <p className="text-xs font-mono text-sky-400">03. Alternativa ESP32-S3</p>
            <h3 className="text-sm font-semibold text-slate-100 mt-1">Firmware Open-Source</h3>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Las placas económicas <span className="font-mono text-slate-200">HD-WF1</span> y <span className="font-mono text-slate-200">HD-WF2</span> integran un microcontrolador ESP32-S3. Además del SDK TCP 10001 de fábrica, permiten flashear firmware personalizado con <em>ESP32-HUB75-MatrixPanel-DMA</em>.
            </p>
          </div>
        </div>
      </section>

      {/* Hardware Matrix Table */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-6">
        <h3 className="text-sm font-semibold text-slate-100 mb-4">
          Controladores Huidu Compatibles y Capacidades
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400">
                <th className="py-2.5 pr-4 font-medium">Modelo</th>
                <th className="py-2.5 px-4 font-medium">Arquitectura</th>
                <th className="py-2.5 px-4 font-medium">Color</th>
                <th className="py-2.5 px-4 font-medium">Resolución Máx.</th>
                <th className="py-2.5 pl-4 font-medium">Protocolos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-xs">
              {HUIDU_MODELS.map((m) => (
                <tr key={m.id} className="hover:bg-slate-800/30">
                  <td className="py-3 pr-4 font-mono font-semibold text-sky-300 whitespace-nowrap">
                    {m.id}
                  </td>
                  <td className="py-3 px-4 text-slate-200">{m.chipset}</td>
                  <td className="py-3 px-4 text-slate-300">{m.colorSupport}</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-300">
                    {m.maxResolution}
                  </td>
                  <td className="py-3 pl-4 text-slate-400">{m.protocols.join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Protocol Reference + Binary Packet Codes */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-3">
          <h3 className="text-sm font-semibold text-slate-100">
            Códigos de Comando Binario (Little-Endian)
          </h3>
          <div className="divide-y divide-slate-800 text-xs">
            {[
              ['0x2001 / 0x2002', 'TransportVersionAsk / Answer', 'Negociación inicial al abrir socket TCP 10001'],
              ['0x2003 / 0x2004', 'SdkCmdAsk / Answer', 'Envío y respuesta de comandos XML (AddProgram, OpenScreen, etc.)'],
              ['0x2005 / 0x2006', 'HeartbeatAsk / Answer', 'Keep-alive de conexión persistente TCP'],
              ['0x8001 – 0x8006', 'FileTransferAsk / Answer', 'Subida por bloques de imágenes, video y fuentes con MD5'],
            ].map(([code, name, desc]) => (
              <div key={code} className="py-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-amber-300">{code}</span>
                  <span className="font-mono text-slate-200">{name}</span>
                </div>
                <p className="text-slate-400 mt-1">{desc}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-3">
          <h3 className="text-sm font-semibold text-slate-100">
            Métodos XML Principales del SDK
          </h3>
          <div className="divide-y divide-slate-800 text-xs">
            {[
              ['GetIFVersion', 'Establece la sesión y retorna el atributo guid del controlador.'],
              ['GetDeviceInfo', 'Devuelve modelo, versión firmware/FPGA, dimensiones y almacenamiento libre.'],
              ['AddProgram', 'Publica programas con zonas <text>, <clock>, <image> y efectos de transición.'],
              ['OpenScreen / CloseScreen', 'Enciende o apaga de inmediato la salida hacia los módulos LED.'],
              ['SetLuminancePloy', 'Ajusta el brillo global (1–100%) o programación horaria de luminancia.'],
              ['SetTimeInfo / Reboot', 'Sincroniza el reloj interno RTC o reinicia el controlador.'],
            ].map(([method, desc]) => (
              <div key={method} className="py-2.5">
                <span className="font-mono font-semibold text-sky-300">{method}</span>
                <p className="text-slate-400 mt-0.5">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Code Examples */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">Cliente Node.js (TCP 10001)</h3>
            <button
              type="button"
              onClick={() => handleCopy('node', NODE_SNIPPET)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border border-slate-700 bg-[#0B0F17] text-slate-200 hover:bg-slate-800"
            >
              {copiedKey === 'node' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'node' ? 'Copiado' : 'Copiar'}
            </button>
          </div>
          <pre className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800 text-[11px] font-mono text-slate-200 overflow-x-auto leading-relaxed">
            {NODE_SNIPPET}
          </pre>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">Cliente Python 3 (Socket)</h3>
            <button
              type="button"
              onClick={() => handleCopy('python', PYTHON_SNIPPET)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border border-slate-700 bg-[#0B0F17] text-slate-200 hover:bg-slate-800"
            >
              {copiedKey === 'python' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'python' ? 'Copiado' : 'Copiar'}
            </button>
          </div>
          <pre className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800 text-[11px] font-mono text-slate-200 overflow-x-auto leading-relaxed">
            {PYTHON_SNIPPET}
          </pre>
        </div>
      </section>
    </div>
  );
};
