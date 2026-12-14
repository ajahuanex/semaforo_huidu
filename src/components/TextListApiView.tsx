import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  ListPlus,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { MatrixConfig } from '../types/huidu';
import {
  TEXT_LIST_FONT_OPTIONS,
  renderTextListToRgba,
  type TextListAlign,
  type TextListFont,
  type TextListItem,
  type TextListLayout,
} from '../lib/textListRender';

interface TextListApiViewProps {
  config: MatrixConfig;
}

interface TextListServerState {
  version: number;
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
    font?: TextListFont;
    color: string;
    align: TextListAlign;
    scale: 'auto' | number;
    numbered: boolean;
    intervalMs: number;
    autoPlay: boolean;
    activeIndex: number;
    tickerOffsetPx: number;
  };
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

const DEFAULT_COLOR_SWATCHES = ['#00E640', '#FF2E2E', '#FFA000', '#38BDF8', '#FFFFFF'];

export const TextListApiView: React.FC<TextListApiViewProps> = ({ config }) => {
  const [items, setItems] = useState<TextListItem[]>([
    { text: 'TURNO A01', color: '#00E640' },
    { text: 'CAJA 03 LIBRE', color: '#FFA000' },
  ]);
  const [editorMode, setEditorMode] = useState<'rows' | 'multiline'>('multiline');
  const [newItemText, setNewItemText] = useState('');
  const [newItemColor, setNewItemColor] = useState('');

  const [layout, setLayout] = useState<TextListLayout>('stack');
  const [font, setFont] = useState<TextListFont>('classic');
  const [color, setColor] = useState('#00E640');
  const [align, setAlign] = useState<TextListAlign>('left');
  const [scale, setScale] = useState<'auto' | number>('auto');
  const [numbered, setNumbered] = useState(false);
  const [intervalMs, setIntervalMs] = useState(2500);
  const [autoPlay, setAutoPlay] = useState(true);
  const [activeIndex, setActiveIndex] = useState(0);
  const [tickerOffsetPx, setTickerOffsetPx] = useState(0);

  const [autoSendOnType, setAutoSendOnType] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [recentRequests, setRecentRequests] = useState<TextListServerState['recentRequests']>([]);
  const [lastPushMs, setLastPushMs] = useState<number | null>(null);
  const [visibleLines, setVisibleLines] = useState<string[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [snippetTab, setSnippetTab] = useState<'curl' | 'js' | 'python'>('curl');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const debounceRef = useRef<number>(0);
  const suppressNextAutoRef = useRef(false);
  const localEditTimestampRef = useRef(0);

  const targetPayload = {
    ip: config.ip,
    port: config.port,
    guid: config.guid === '##GUID' ? '' : config.guid,
    width: config.width,
    height: config.height,
    colorMode: config.colorMode ?? 2,
    mode: config.mode,
  };

  const applyServerSnapshot = (snap: TextListServerState) => {
    setRecentRequests(snap.recentRequests ?? []);
    setLastPushMs(snap.lastPushMs ?? null);
    setVisibleLines(snap.lastResult?.visibleLines ?? []);
    // Si el usuario editó localmente hace < 600 ms, no pisamos sus teclas en vuelo.
    if (Date.now() - localEditTimestampRef.current < 600) return;

    suppressNextAutoRef.current = true;
    setItems(snap.items ?? []);
    setLayout(snap.options?.layout ?? 'stack');
    setFont(snap.options?.font ?? 'classic');
    setColor(snap.options?.color ?? '#00E640');
    setAlign(snap.options?.align ?? 'left');
    setScale(snap.options?.scale ?? 'auto');
    setNumbered(Boolean(snap.options?.numbered));
    setIntervalMs(snap.options?.intervalMs ?? 2500);
    setAutoPlay(snap.options?.autoPlay ?? true);
    setActiveIndex(snap.options?.activeIndex ?? 0);
    setTickerOffsetPx(snap.options?.tickerOffsetPx ?? 0);
  };

  // Suscripción SSE para reflejar en vivo cualquier llamada REST externa (curl/POS/scripts)
  useEffect(() => {
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/text-list/stream');
      es.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data) as TextListServerState;
          if (data && Array.isArray(data.items)) {
            applyServerSnapshot(data);
          }
        } catch {
          // ignorar evento malformado
        }
      };
    } catch {
      // fallback sin SSE
    }
    return () => {
      es?.close();
    };
  }, []);

  // Sincroniza ancho/alto/IP/GUID del panel hacia el estado REST cuando cambian
  useEffect(() => {
    void fetch('/api/text-list/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: targetPayload, send: false }),
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.ip, config.port, config.guid, config.width, config.height, config.colorMode, config.mode]);

  // Renderizado píxel-exacto compartido con server.ts en el canvas de vista previa
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { rgba, visibleLines: lines } = renderTextListToRgba(items, config.width, config.height, {
      layout,
      font,
      color,
      align,
      scale,
      numbered,
      activeIndex,
      tickerOffsetPx,
    });
    setVisibleLines(lines);

    const pitch = Math.max(3, Math.min(8, Math.floor(720 / Math.max(config.width, 64))));
    const w = config.width * pitch;
    const h = config.height * pitch;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#07090D';
    ctx.fillRect(0, 0, w, h);

    const r = Math.max(1.1, pitch * 0.36);
    for (let y = 0; y < config.height; y++) {
      for (let x = 0; x < config.width; x++) {
        const off = (y * config.width + x) * 4;
        const pr = rgba[off];
        const pg = rgba[off + 1];
        const pb = rgba[off + 2];
        const lit = pr > 12 || pg > 12 || pb > 12;
        ctx.fillStyle = lit ? `rgb(${pr},${pg},${pb})` : '#141820';
        ctx.beginPath();
        ctx.arc(x * pitch + pitch / 2, y * pitch + pitch / 2, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [items, config.width, config.height, layout, font, color, align, scale, numbered, activeIndex, tickerOffsetPx]);

  const sendListNow = async (
    overrideItems: TextListItem[] = items,
    overrideOpts?: Partial<{
      layout: TextListLayout;
      font: TextListFont;
      color: string;
      align: TextListAlign;
      scale: 'auto' | number;
      numbered: boolean;
      intervalMs: number;
      autoPlay: boolean;
    }>
  ) => {
    setIsSending(true);
    try {
      const resp = await fetch('/api/text-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: overrideItems,
          target: targetPayload,
          layout: overrideOpts?.layout ?? layout,
          font: overrideOpts?.font ?? font,
          color: overrideOpts?.color ?? color,
          align: overrideOpts?.align ?? align,
          scale: overrideOpts?.scale ?? scale,
          numbered: overrideOpts?.numbered ?? numbered,
          intervalMs: overrideOpts?.intervalMs ?? intervalMs,
          autoPlay: overrideOpts?.autoPlay ?? autoPlay,
          send: true,
        }),
      });
      const data = (await resp.json()) as TextListServerState & {
        ok: boolean;
        error?: string;
        push?: { ok: boolean; bytes?: number; mode?: string; error?: string };
      };
      if (data.recentRequests) setRecentRequests(data.recentRequests);
      if (data.lastPushMs !== undefined) setLastPushMs(data.lastPushMs);
      if (data.ok) {
        setStatusBanner({
          kind: 'ok',
          text: `Enviado en vivo (${data.push?.mode === 'tcp' ? `${config.ip}:${config.port}` : 'Emulador'}, ${
            data.push?.bytes ?? 0
          } B${data.lastPushMs ? `, ${data.lastPushMs} ms` : ''}).`,
        });
      } else {
        setStatusBanner({
          kind: 'error',
          text: data.error ?? data.push?.error ?? 'No se pudo enviar al panel.',
        });
      }
    } catch (err) {
      setStatusBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Error de conexión con /api/text-list.',
      });
    } finally {
      setIsSending(false);
    }
  };

  // Auto-envío en vivo con debounce corto (140 ms) conforme el usuario escribe o edita la lista
  useEffect(() => {
    if (suppressNextAutoRef.current) {
      suppressNextAutoRef.current = false;
      return;
    }
    if (!autoSendOnType) return;
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void sendListNow();
    }, 140);
    return () => window.clearTimeout(debounceRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, layout, font, color, align, scale, numbered, intervalMs, autoPlay, autoSendOnType]);

  const markLocalEdit = () => {
    localEditTimestampRef.current = Date.now();
  };

  const handleMultilineChange = (val: string) => {
    markLocalEdit();
    const lines = val.split(/\r?\n/);
    setItems((prev) =>
      lines.map((line, i) => ({
        text: line,
        color: prev[i]?.color,
      }))
    );
  };

  const handleAddRow = () => {
    const trimmed = newItemText.trim();
    if (!trimmed) return;
    markLocalEdit();
    const entry: TextListItem = {
      text: trimmed,
      ...(newItemColor ? { color: newItemColor } : {}),
    };
    setItems((prev) => [...prev, entry]);
    setNewItemText('');
  };

  const handleMoveRow = (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= items.length) return;
    markLocalEdit();
    setItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
  };

  const handleClearList = async () => {
    markLocalEdit();
    setItems([]);
    setIsSending(true);
    try {
      const resp = await fetch('/api/text-list', { method: 'DELETE' });
      const data = await resp.json();
      setStatusBanner({
        kind: data.ok ? 'ok' : 'error',
        text: data.ok ? 'Lista y panel limpiados.' : data.error ?? 'No se pudo limpiar el panel.',
      });
    } catch {
      setStatusBanner({ kind: 'error', text: 'Error al limpiar /api/text-list.' });
    } finally {
      setIsSending(false);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const apiUrl = `${origin}/api/text-list`;

  const curlSnippet = `# 1) Enviar una lista completa en tiempo real (reemplaza la lista actual)
curl -X POST ${apiUrl} \\
  -H "Content-Type: application/json" \\
  -d '{
    "items": [
      { "text": "TURNO A12", "color": "#00E640" },
      { "text": "CAJA 03", "color": "#FFA000" }
    ],
    "layout": "${layout}",
    "align": "${align}",
    "numbered": ${numbered}
  }'

# 2) Agregar un ítem al final de la lista (ideal colas/turnos)
curl -X POST ${apiUrl}/items \\
  -H "Content-Type: application/json" \\
  -d '{ "text": "TURNO A13", "color": "#FF2E2E", "maxItems": 10 }'

# 3) Eliminar el ítem 0
curl -X DELETE ${apiUrl}/items/0

# 4) Limpiar pantalla
curl -X DELETE ${apiUrl}`;

  const jsSnippet = `// Reemplazar lista completa en tiempo real
await fetch("${apiUrl}", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    items: ["BIENVENIDO", "VENTANILLA 2"],
    layout: "${layout}",
    color: "${color}",
    align: "${align}"
  })
});

// Agregar un elemento nuevo al final
await fetch("${apiUrl}/items", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ text: "TURNO B04", color: "#FFA000" })
});`;

  const pythonSnippet = `import requests

BASE = "${apiUrl}"

# Enviar lista completa al panel en tiempo real
r = requests.post(BASE, json={
    "items": [
        {"text": "ORDEN #45", "color": "#00E640"},
        {"text": "LISTO PARA RETIRO", "color": "#FFA000"},
    ],
    "layout": "${layout}",
    "numbered": ${numbered ? 'True' : 'False'},
})
print(r.json())

# Agregar un ítem en tiempo real
requests.post(f"{BASE}/items", json={"text": "ORDEN #46"})`;

  const activeSnippet = snippetTab === 'curl' ? curlSnippet : snippetTab === 'js' ? jsSnippet : pythonSnippet;

  const copyText = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100 inline-flex items-center gap-2">
              <ListPlus className="w-4 h-4 text-sky-400" />
              API REST · Listas de Texto en Tiempo Real
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Envía listas de texto desde esta pantalla conforme escribes o desde cualquier app externa vía{' '}
              <code className="font-mono text-sky-300">{apiUrl}</code> (sin recargar flash ni interferir con Semáforo).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSendOnType}
                onChange={(e) => setAutoSendOnType(e.target.checked)}
                className="rounded border-slate-600 accent-sky-500"
              />
              <Radio className={`w-3.5 h-3.5 ${autoSendOnType ? 'text-emerald-400 animate-pulse' : 'text-slate-500'}`} />
              Auto-enviar al escribir
            </label>
            <button
              type="button"
              onClick={() => void handleClearList()}
              disabled={isSending}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-[#0B0F17] text-slate-200 hover:border-rose-500/60 hover:text-rose-200 disabled:opacity-50 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Limpiar panel
            </button>
            <button
              type="button"
              onClick={() => void sendListNow()}
              disabled={isSending}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              {isSending ? 'Enviando...' : 'Enviar ahora'}
            </button>
          </div>
        </div>

        {statusBanner && (
          <div
            className={`mt-3 px-3 py-2 rounded-lg border text-xs flex items-center justify-between ${
              statusBanner.kind === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
            }`}
          >
            <span>{statusBanner.text}</span>
            {lastPushMs !== null && <span className="font-mono text-[11px] opacity-80">{lastPushMs} ms</span>}
          </div>
        )}
      </div>

      {/* Live Preview */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-200">
              Vista previa exacta en matriz ({config.width} × {config.height} px)
            </span>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#0B0F17] border border-slate-800 text-slate-400">
              {config.mode === 'tcp' ? `${config.ip}:${config.port}` : 'Emulador'}
            </span>
          </div>
          {visibleLines.length > 0 && (
            <span className="text-[11px] text-slate-400">
              Renderizando {visibleLines.length} línea(s) · modo <strong className="text-slate-200">{layout}</strong>
            </span>
          )}
        </div>
        <div className="bg-[#07090D] border-4 border-[#1D2432] rounded-lg p-3 flex items-center justify-center overflow-x-auto">
          <canvas
            ref={canvasRef}
            className="max-w-full max-h-[360px] w-auto h-auto rounded-sm block"
            style={{ imageRendering: 'pixelated' }}
          />
        </div>
      </div>

      {/* Editor & Options */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Lista interactiva */}
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-200">
              Elementos de la lista ({items.filter((it) => it.text.trim().length > 0).length})
            </span>
            <div className="flex gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
              {(
                [
                  { id: 'multiline', label: 'Texto rápido (1 línea = 1 ítem)' },
                  { id: 'rows', label: 'Ítems con color' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setEditorMode(m.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    editorMode === m.id ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {editorMode === 'multiline' ? (
            <div className="space-y-2">
              <textarea
                rows={6}
                value={items.map((it) => it.text).join('\n')}
                onChange={(e) => handleMultilineChange(e.target.value)}
                placeholder={'Escribe cada elemento en una línea...\nTURNO A01\nCAJA 02 LIBRE\nBIENVENIDO'}
                className="w-full px-3 py-2.5 text-sm font-mono bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 leading-relaxed"
              />
              <p className="text-[11px] text-slate-500">
                Cada Enter crea un nuevo elemento en la lista. Con <strong>Auto-enviar al escribir</strong> activo, el
                panel se actualiza en tiempo real tras cada pausa de escritura.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {items.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-800 rounded-lg">
                  Lista vacía. Agrega un texto abajo o envía un JSON a <span className="font-mono">/api/text-list</span>.
                </p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {items.map((it, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="w-6 text-right text-[11px] font-mono text-slate-500">{idx + 1}.</span>
                      <input
                        type="text"
                        value={it.text}
                        onChange={(e) => {
                          markLocalEdit();
                          const val = e.target.value;
                          setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, text: val } : row)));
                        }}
                        className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                      />
                      <input
                        type="color"
                        value={it.color ?? color}
                        onChange={(e) => {
                          markLocalEdit();
                          const c = e.target.value;
                          setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, color: c } : row)));
                        }}
                        title="Color de este ítem"
                        className="w-8 h-8 rounded border border-slate-700 bg-[#0B0F17] cursor-pointer shrink-0"
                      />
                      <button
                        type="button"
                        onClick={() => handleMoveRow(idx, -1)}
                        disabled={idx === 0}
                        className="p-1.5 rounded border border-slate-800 text-slate-400 hover:text-slate-100 disabled:opacity-30"
                        title="Subir"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveRow(idx, 1)}
                        disabled={idx === items.length - 1}
                        className="p-1.5 rounded border border-slate-800 text-slate-400 hover:text-slate-100 disabled:opacity-30"
                        title="Bajar"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          markLocalEdit();
                          setItems((prev) => prev.filter((_, i) => i !== idx));
                        }}
                        className="p-1.5 rounded border border-slate-800 text-slate-400 hover:text-rose-400"
                        title="Eliminar"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 pt-2 border-t border-slate-800">
                <input
                  type="text"
                  value={newItemText}
                  onChange={(e) => setNewItemText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddRow();
                    }
                  }}
                  placeholder="Nuevo texto para añadir (Enter)..."
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                />
                <input
                  type="color"
                  value={newItemColor || color}
                  onChange={(e) => setNewItemColor(e.target.value)}
                  title="Color opcional del nuevo ítem"
                  className="w-8 h-8 rounded border border-slate-700 bg-[#0B0F17] cursor-pointer shrink-0"
                />
                <button
                  type="button"
                  onClick={handleAddRow}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Añadir
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Opciones de visualización */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
          <span className="block text-xs font-semibold text-slate-200">Formato y modo de lista en el panel</span>

          <div>
            <span className="block text-[11px] text-slate-400 mb-1.5">Disposición de la lista</span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'stack', label: 'Lista apilada (varias líneas)' },
                  { id: 'carousel', label: 'Carrusel (1 ítem por vez)' },
                  { id: 'ticker', label: 'Marquesina continua ( · )' },
                  { id: 'single', label: 'Último ítem grande' },
                ] as Array<{ id: TextListLayout; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    markLocalEdit();
                    setLayout(opt.id);
                  }}
                  className={`px-2.5 py-2 text-[11px] rounded-lg border text-left transition-colors ${
                    layout === opt.id
                      ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                      : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-[11px] text-slate-400 mb-1.5">Tipo de letra (API Texto)</span>
            <div className="grid grid-cols-2 gap-1.5">
              {TEXT_LIST_FONT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    markLocalEdit();
                    setFont(opt.id);
                  }}
                  className={`px-2.5 py-1.5 text-[11px] rounded-lg border text-left transition-colors ${
                    font === opt.id
                      ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                      : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className="block text-[11px] text-slate-400 mb-1.5">Tamaño fuente</span>
              <div className="flex flex-wrap gap-1">
                {(['auto', 1, 2, 3] as const).map((sc) => (
                  <button
                    key={String(sc)}
                    type="button"
                    onClick={() => {
                      markLocalEdit();
                      setScale(sc);
                    }}
                    className={`px-2.5 py-1 text-[11px] rounded border ${
                      scale === sc
                        ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                        : 'border-slate-700 bg-[#0B0F17] text-slate-300'
                    }`}
                  >
                    {sc === 'auto' ? 'Auto' : `${sc}×`}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="block text-[11px] text-slate-400 mb-1.5">Alineación</span>
              <div className="flex gap-1">
                {(
                  [
                    { id: 'left', label: 'Izq' },
                    { id: 'center', label: 'Cen' },
                    { id: 'right', label: 'Der' },
                  ] as const
                ).map((al) => (
                  <button
                    key={al.id}
                    type="button"
                    onClick={() => {
                      markLocalEdit();
                      setAlign(al.id);
                    }}
                    className={`flex-1 py-1 text-[11px] rounded border ${
                      align === al.id
                        ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                        : 'border-slate-700 bg-[#0B0F17] text-slate-300'
                    }`}
                  >
                    {al.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <span className="block text-[11px] text-slate-400 mb-1.5">Color por defecto</span>
            <div className="flex items-center gap-2">
              {DEFAULT_COLOR_SWATCHES.map((sw) => (
                <button
                  key={sw}
                  type="button"
                  onClick={() => {
                    markLocalEdit();
                    setColor(sw);
                  }}
                  className={`w-6 h-6 rounded-full border ${
                    color.toUpperCase() === sw ? 'border-white scale-110' : 'border-slate-700'
                  }`}
                  style={{ backgroundColor: sw }}
                  aria-label={`Color ${sw}`}
                />
              ))}
              <input
                type="color"
                value={color}
                onChange={(e) => {
                  markLocalEdit();
                  setColor(e.target.value);
                }}
                className="w-8 h-7 rounded border border-slate-700 bg-[#0B0F17] cursor-pointer ml-1"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={numbered}
              onChange={(e) => {
                markLocalEdit();
                setNumbered(e.target.checked);
              }}
              className="rounded border-slate-600 accent-sky-500"
            />
            Numerar elementos de la lista (1. 2. 3.)
          </label>

          {(layout === 'carousel' || layout === 'ticker') && (
            <div className="space-y-2 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between">
                <label className="text-[11px] text-slate-400">
                  {layout === 'ticker' ? `Paso marquesina (${intervalMs} ms)` : `Cambio automático (${intervalMs} ms)`}
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoPlay}
                    onChange={(e) => {
                      markLocalEdit();
                      setAutoPlay(e.target.checked);
                    }}
                    className="rounded border-slate-600 accent-sky-500"
                  />
                  Animar en servidor
                </label>
              </div>
              <input
                type="range"
                min={layout === 'ticker' ? 140 : 600}
                max={layout === 'ticker' ? 400 : 8000}
                step={layout === 'ticker' ? 20 : 250}
                value={intervalMs}
                onChange={(e) => {
                  markLocalEdit();
                  setIntervalMs(Number(e.target.value));
                }}
                className="w-full accent-sky-500"
              />
            </div>
          )}
        </div>
      </div>

      {/* Documentación REST & Registro en vivo */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-200 inline-flex items-center gap-2">
              <Terminal className="w-4 h-4 text-sky-400" />
              Endpoints REST y ejemplos listos para usar
            </h3>
            <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
              {(
                [
                  { id: 'curl', label: 'cURL' },
                  { id: 'js', label: 'JS / fetch' },
                  { id: 'python', label: 'Python' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSnippetTab(tab.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md ${
                    snippetTab === tab.id ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
              <span className="font-mono font-semibold text-emerald-400">POST / PUT</span>{' '}
              <span className="font-mono text-slate-200">/api/text-list</span>
              <p className="text-slate-500 mt-0.5">Reemplaza la lista completa y refresca el panel en vivo.</p>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
              <span className="font-mono font-semibold text-sky-400">POST</span>{' '}
              <span className="font-mono text-slate-200">/api/text-list/items</span>
              <p className="text-slate-500 mt-0.5">Añade uno o más ítems al final y actualiza en vivo.</p>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
              <span className="font-mono font-semibold text-amber-400">GET</span>{' '}
              <span className="font-mono text-slate-200">/api/text-list</span>{' '}
              <span className="text-slate-500">·</span>{' '}
              <span className="font-mono text-slate-300">/stream</span>
              <p className="text-slate-500 mt-0.5">Lee estado actual o escucha cambios SSE.</p>
            </div>
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
              <span className="font-mono font-semibold text-rose-400">DELETE</span>{' '}
              <span className="font-mono text-slate-200">/api/text-list[/items/:i]</span>
              <p className="text-slate-500 mt-0.5">Borra un ítem por índice o vacía toda la lista.</p>
            </div>
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => copyText('snippet', activeSnippet)}
              className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              {copiedKey === 'snippet' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              {copiedKey === 'snippet' ? 'Copiado' : 'Copiar'}
            </button>
            <pre className="p-3.5 text-[11px] font-mono bg-[#0B0F17] border border-slate-800 rounded-lg text-slate-300 overflow-x-auto leading-relaxed">
              {activeSnippet}
            </pre>
          </div>
        </div>

        {/* Auditoría de peticiones recibidas */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-200">Últimas peticiones REST recibidas</h3>
            <button
              type="button"
              onClick={async () => {
                const res = await fetch('/api/text-list');
                const data = (await res.json()) as TextListServerState;
                if (data) applyServerSnapshot(data);
              }}
              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200"
            >
              <RefreshCw className="w-3 h-3" />
              Refrescar
            </button>
          </div>

          {recentRequests.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center border border-dashed border-slate-800 rounded-lg">
              Aún no se registran peticiones. Escribe en la lista o ejecuta un <span className="font-mono">curl</span>.
            </p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {recentRequests.map((entry) => (
                <div
                  key={entry.id}
                  className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2 text-[11px] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`font-mono font-semibold ${
                          entry.ok ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {entry.method}
                      </span>
                      <span className="font-mono text-slate-300 truncate">{entry.path}</span>
                    </div>
                    <p className="text-slate-500 truncate mt-0.5">{entry.summary}</p>
                  </div>
                  <span className="font-mono text-[10px] text-slate-500 shrink-0">
                    {new Date(entry.at).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
