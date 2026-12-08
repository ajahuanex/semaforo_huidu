import React, { useState } from 'react';
import { Play, Trash2, Copy, Check } from 'lucide-react';
import {
  buildGetDeviceInfoXml,
  buildGetIFVersionXml,
  buildLuminanceTemplate,
} from '../lib/sdkTemplates';
import type { PacketLogEntry } from '../types/huidu';

interface SdkInspectorViewProps {
  logs: PacketLogEntry[];
  guid: string;
  onClearLogs: () => void;
  onSendRawXml: (xml: string) => void;
  isBusy: boolean;
}

export const SdkInspectorView: React.FC<SdkInspectorViewProps> = ({
  logs,
  guid,
  onClearLogs,
  onSendRawXml,
  isBusy,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(logs[0]?.id ?? null);
  const [customXml, setCustomXml] = useState(() => buildGetDeviceInfoXml(guid));
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeEntry = logs.find((l) => l.id === selectedId) ?? logs[0] ?? null;

  const copyText = (text: string, tag: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(tag);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-6">
      {/* Top XML Raw Tester */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Consola de Comandos XML (0x2003 SdkCmdAsk)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Edita o selecciona un método del SDK de Huidu para empaquetar en cabecera binaria Little-Endian y enviarlo al puerto TCP 10001.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCustomXml(buildGetIFVersionXml())}
              className="px-2.5 py-1 text-xs rounded-md border border-slate-700 bg-[#0B0F17] text-slate-300 hover:text-white"
            >
              GetIFVersion
            </button>
            <button
              type="button"
              onClick={() => setCustomXml(buildGetDeviceInfoXml(guid))}
              className="px-2.5 py-1 text-xs rounded-md border border-slate-700 bg-[#0B0F17] text-slate-300 hover:text-white"
            >
              GetDeviceInfo
            </button>
            <button
              type="button"
              onClick={() => setCustomXml(buildLuminanceTemplate(guid, 80))}
              className="px-2.5 py-1 text-xs rounded-md border border-slate-700 bg-[#0B0F17] text-slate-300 hover:text-white"
            >
              SetLuminancePloy
            </button>
          </div>
        </div>

        <textarea
          rows={6}
          value={customXml}
          onChange={(e) => setCustomXml(e.target.value)}
          className="w-full p-3 text-xs font-mono bg-[#0B0F17] border border-slate-700 rounded-lg text-sky-200 focus:outline-none focus:border-sky-500"
          spellCheck={false}
        />

        <div className="flex justify-end">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onSendRawXml(customXml)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            Transmitir Paquete 0x2003
          </button>
        </div>
      </section>

      {/* Captured Packets Split Table & Inspector */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col max-h-[540px]">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-3">
            <h3 className="text-sm font-semibold text-slate-100">
              Historial de Tramas ({logs.length})
            </h3>
            {logs.length > 0 && (
              <button
                type="button"
                onClick={onClearLogs}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-rose-400"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpiar
              </button>
            )}
          </div>

          {logs.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              Envía un comando o publica un programa para inspeccionar las tramas TCP binarias y XML.
            </p>
          ) : (
            <div className="overflow-y-auto space-y-1.5 pr-1">
              {logs.map((entry) => {
                const isSelected = activeEntry?.id === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setSelectedId(entry.id)}
                    className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors ${
                      isSelected
                        ? 'border-sky-500/70 bg-sky-500/10'
                        : 'border-slate-800 bg-[#0B0F17] hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-slate-100">
                        {entry.direction} · {entry.cmdHex} {entry.cmdName}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400">
                        {entry.byteLength} B
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1">
                      <span className="truncate max-w-[210px]">{entry.summary}</span>
                      <span className="font-mono tabular-nums">{entry.timestamp}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          {activeEntry ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100 font-mono">
                    {activeEntry.direction} {activeEntry.cmdHex} — {activeEntry.cmdName}
                  </h3>
                  <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                    Modo: {activeEntry.mode === 'tcp' ? 'TCP Real (LAN)' : 'Emulador SDK'} · Tamaño: {activeEntry.byteLength} bytes
                    {activeEntry.latencyMs !== undefined ? ` · Latencia: ${activeEntry.latencyMs} ms` : ''}
                  </p>
                </div>
                <span
                  className={`text-xs font-medium ${
                    activeEntry.status === 'ok' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {activeEntry.status === 'ok' ? 'OK' : 'Error'}
                </span>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-slate-300">
                    Volcado Hexadecimal (Little-Endian TCP Frame)
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(activeEntry.hexDump, 'hex')}
                    className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
                  >
                    {copiedId === 'hex' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    Copiar Hex
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800 text-[11px] font-mono text-amber-200/90 overflow-x-auto leading-relaxed">
                  {activeEntry.hexDump}
                </pre>
              </div>

              {activeEntry.xmlPayload && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-medium text-slate-300">Carga útil XML</span>
                    <button
                      type="button"
                      onClick={() => copyText(activeEntry.xmlPayload ?? '', 'xml')}
                      className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
                    >
                      {copiedId === 'xml' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      Copiar XML
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800 text-[11px] font-mono text-sky-200 overflow-x-auto leading-relaxed max-h-64">
                    {activeEntry.xmlPayload}
                  </pre>
                </div>
              )}
            </>
          ) : (
            <p className="text-xs text-slate-400 py-12 text-center">
              Selecciona una trama del panel izquierdo para inspeccionar su cabecera binaria y contenido XML.
            </p>
          )}
        </div>
      </section>
    </div>
  );
};
