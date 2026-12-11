import React from 'react';
import { Power, RefreshCw, Search, Sun, Clock, Info, RadioTower } from 'lucide-react';
import { HUIDU_MODELS } from '../lib/huiduProtocol';
import type { ConnectionMode, ControllerModelId, ControllerProtocol, MatrixConfig } from '../types/huidu';

interface MacWifiStatusInfo {
  interfaceName: string;
  connected: boolean;
  ssid: string | null;
  ssidRedacted: boolean;
  router: string | null;
  security: string | null;
  knownHuiduSsids: string[];
}

interface NetworkStatusInfo {
  platform: string;
  interfaces: Array<{ name: string; address: string; netmask: string; broadcast: string }>;
  localIps: string[];
  localNetworkBlocked: boolean;
  wifi?: MacWifiStatusInfo | null;
}

export interface DiscoveredDeviceItem {
  ip: string;
  port: number;
  model: string;
  deviceId: string;
  name: string;
  guid?: string;
  width?: number;
  height?: number;
  colorMode?: number;
}

interface ControlSidebarProps {
  config: MatrixConfig;
  onChangeConfig: (patch: Partial<MatrixConfig>) => void;
  onDiscover: () => void;
  onDetect: () => void;
  onSyncInfo: () => void;
  onTogglePower: (nextState: boolean) => void;
  onApplyBrightness: (level: number) => void;
  onSyncTime: () => void;
  isBusy: boolean;
  discoveredDevices: DiscoveredDeviceItem[];
  networkStatus?: NetworkStatusInfo | null;
  onRefreshNetwork?: () => void;
}

const RESOLUTION_PRESETS = [
  { label: '192 × 32 (6×1 horizontal)', width: 192, height: 32 },
  { label: '32 × 192 (1×6 vertical)', width: 32, height: 192 },
  { label: '32 × 128 (1×4 vertical)', width: 32, height: 128 },
  { label: '32 × 96 (1×3 vertical)', width: 32, height: 96 },
  { label: '64 × 32 (1 módulo P4/P5)', width: 64, height: 32 },
  { label: '128 × 32 (2×1 panorámica)', width: 128, height: 32 },
  { label: '128 × 64 (2×2 estándar)', width: 128, height: 64 },
  { label: '192 × 96 (3×3 alta res.)', width: 192, height: 96 },
];

/** Puerto TCP por defecto de cada familia de protocolo. */
const PROTOCOL_DEFAULT_PORT: Record<ControllerProtocol, number> = {
  sdk2: 10001,
  hd2020: 6101,
};

export const ControlSidebar: React.FC<ControlSidebarProps> = ({
  config,
  onChangeConfig,
  onDiscover,
  onDetect,
  onSyncInfo,
  onTogglePower,
  onApplyBrightness,
  onSyncTime,
  isBusy,
  discoveredDevices,
  networkStatus,
  onRefreshNetwork,
}) => {
  const handleSelectProtocol = (protocol: ControllerProtocol) => {
    if (protocol === config.protocol) return;
    // Ajusta el puerto al habitual de la familia al cambiar de protocolo.
    onChangeConfig({ protocol, port: PROTOCOL_DEFAULT_PORT[protocol] });
  };

  return (
    <aside className="w-full lg:w-[290px] shrink-0 space-y-4">
      {/* Connection Card */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">Conexión Wi-Fi / SDK</h2>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {config.mode === 'tcp'
              ? `${config.protocol === 'hd2020' ? 'Single-colour' : 'SDK 2.0'} · ${config.port}`
              : 'Simulador'}
          </span>
        </div>

        {/* Protocol segmented switch */}
        <div>
          <label className="block text-xs text-slate-400 mb-1">Protocolo de control</label>
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
            {(
              [
                { id: 'hd2020', label: 'Single-colour', hint: 'Serie WF (W2) · UDP 6101' },
                { id: 'sdk2', label: 'SDK 2.0 (XML)', hint: 'Tarjetas C/D · TCP 10001' },
              ] as Array<{ id: ControllerProtocol; label: string; hint: string }>
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                title={p.hint}
                onClick={() => handleSelectProtocol(p.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  config.protocol === p.id
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 leading-relaxed">
            {config.protocol === 'hd2020'
              ? 'Las tarjetas single-colour (HD-W2/HD-WF) usan el protocolo binario "simple colour" sobre UDP 6101.'
              : 'Tarjetas HD-C16C / HD-D16 hablan el SDK 2.0 (XML) sobre TCP 10001.'}
          </p>
        </div>

        {/* Mode segmented switch */}
        <div className="grid grid-cols-2 gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
          {(['emulator', 'tcp'] as ConnectionMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChangeConfig({ mode })}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                config.mode === mode
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {mode === 'emulator'
                ? 'Emulador'
                : config.protocol === 'hd2020'
                  ? 'Red Real (Wi-Fi)'
                  : 'TCP Real (LAN)'}
            </button>
          ))}
        </div>

        {config.mode === 'tcp' && (
          <div className="space-y-2">
            <p className="text-xs text-amber-300/90 leading-relaxed bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5">
              {config.protocol === 'hd2020' ? (
                <>
                  Conecta tu Mac al Wi-Fi de la tarjeta desde el menú Wi-Fi de macOS (ej.{' '}
                  <span className="font-mono">WF1_XXXX</span>, IP{' '}
                  <span className="font-mono">192.168.4.1</span>) y pulsa <strong>Detectar</strong> o{' '}
                  <strong>Buscar tarjetas</strong>.
                </>
              ) : (
                <>
                  Conecta tu Mac al Wi-Fi del controlador desde el menú Wi-Fi de macOS (ej.{' '}
                  <span className="font-mono">HD-WF2-XXXX</span>, IP{' '}
                  <span className="font-mono">192.168.6.1</span>) y pulsa <strong>Buscar tarjetas</strong>.
                </>
              )}
            </p>

            {networkStatus && (
              <div
                className={`text-[11px] rounded-lg p-2.5 border space-y-1.5 ${
                  networkStatus.localNetworkBlocked
                    ? 'bg-rose-500/10 border-rose-500/40 text-rose-200'
                    : networkStatus.interfaces.length === 0
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                      : 'bg-[#0B0F17] border-slate-800 text-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {networkStatus.wifi
                      ? networkStatus.wifi.connected
                        ? `Wi-Fi (${networkStatus.wifi.interfaceName}): ${
                            networkStatus.wifi.ssid
                              ? networkStatus.wifi.ssid
                              : networkStatus.wifi.ssidRedacted
                                ? 'Conectado (SSID oculto por macOS)'
                                : 'Conectado'
                          }`
                        : `Wi-Fi (${networkStatus.wifi.interfaceName}): Desconectado`
                      : networkStatus.interfaces.length > 0
                        ? `Red activa: ${networkStatus.interfaces.map((i) => `${i.name} ${i.address}`).join(', ')}`
                        : 'Sin interfaz Wi-Fi/LAN activa'}
                  </span>
                  {onRefreshNetwork && (
                    <button
                      type="button"
                      onClick={onRefreshNetwork}
                      className="text-slate-400 hover:text-slate-100 inline-flex items-center gap-1 shrink-0"
                      title="Actualizar estado de red"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {networkStatus.interfaces.length > 0 && (
                  <p className="font-mono text-[10px] text-slate-400">
                    IP: {networkStatus.interfaces.map((i) => `${i.address} (${i.name})`).join(', ')}
                    {networkStatus.wifi?.router ? ` · Router: ${networkStatus.wifi.router}` : ''}
                  </p>
                )}

                {networkStatus.wifi?.knownHuiduSsids && networkStatus.wifi.knownHuiduSsids.length > 0 && (
                  <p className="text-[10px] text-slate-400">
                    Wi-Fi Huidu detectado en historial:{' '}
                    <span className="font-mono text-sky-300">
                      {networkStatus.wifi.knownHuiduSsids.join(', ')}
                    </span>
                    {networkStatus.wifi.router &&
                      !networkStatus.wifi.router.startsWith('192.168.4.') &&
                      !networkStatus.wifi.router.startsWith('192.168.6.') && (
                        <> (ahora estás en otra subred: {networkStatus.wifi.router})</>
                      )}
                  </p>
                )}

                {networkStatus.localNetworkBlocked && (
                  <p className="leading-relaxed text-rose-200/90">
                    macOS bloquea el acceso LAN de este proceso (<span className="font-mono">EHOSTUNREACH</span>). Si
                    Antigravity no aparece en <strong>Red local</strong>, cierra este servidor y abre{' '}
                    <span className="font-mono">Iniciar en Mac.command</span> (o ejecuta{' '}
                    <span className="font-mono">NODE_ENV=production npm start</span> en{' '}
                    <strong>Terminal.app</strong>) para autorizar a Terminal.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2">
            <label className="block text-xs text-slate-400 mb-1" htmlFor="ctrl-ip">
              Dirección IP
            </label>
            <input
              id="ctrl-ip"
              type="text"
              value={config.ip}
              onChange={(e) => onChangeConfig({ ip: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
              placeholder={config.protocol === 'hd2020' ? '192.168.4.1' : '192.168.6.1'}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="ctrl-port">
              Puerto
            </label>
            <input
              id="ctrl-port"
              type="number"
              value={config.port}
              onChange={(e) =>
                onChangeConfig({ port: Number(e.target.value) || PROTOCOL_DEFAULT_PORT[config.protocol] })
              }
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={onDiscover}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5" />
              Buscar tarjetas
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={onDetect}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-sky-500/50 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RadioTower className="w-3.5 h-3.5" />
              Detectar
            </button>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onSyncInfo}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Info className="w-3.5 h-3.5" />
            {config.protocol === 'hd2020' ? 'Consultar parámetros (UDP)' : 'GetDeviceInfo (SDK 2.0)'}
          </button>
        </div>

        {discoveredDevices.length > 0 && (
          <div className="pt-2 border-t border-slate-800 space-y-1.5">
            <p className="text-xs text-slate-400">
              Tarjetas detectadas ({discoveredDevices.length}) — haz clic para elegir
            </p>
            {discoveredDevices.map((dev) => {
              const devGuid = dev.guid ?? dev.deviceId;
              const isSelected =
                config.ip === dev.ip && (!dev.guid || config.guid === dev.guid);
              return (
                <button
                  key={`${dev.ip}-${devGuid}`}
                  type="button"
                  onClick={() =>
                    onChangeConfig({
                      ip: dev.ip,
                      port: dev.port,
                      ...(dev.guid ? { guid: dev.guid } : {}),
                      ...(dev.width && dev.width > 0 ? { width: dev.width } : {}),
                      ...(dev.height && dev.height > 0 ? { height: dev.height } : {}),
                      ...(dev.colorMode !== undefined ? { colorMode: dev.colorMode } : {}),
                    })
                  }
                  className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors ${
                    isSelected
                      ? 'border-sky-500 bg-sky-500/10'
                      : 'border-slate-800 bg-[#0B0F17] hover:border-sky-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-medium text-slate-200">
                    <span className="truncate">{dev.name || dev.model}</span>
                    <span className="font-mono text-sky-400 tabular-nums">{dev.ip}</span>
                  </div>
                  <p className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                    {dev.model}
                    {dev.width && dev.height ? ` · ${dev.width}×${dev.height}` : ''}
                    {dev.colorMode !== undefined
                      ? ` · ${dev.colorMode === 2 ? 'RGB' : dev.colorMode === 1 ? 'dual' : 'mono'}`
                      : ''}
                    {devGuid ? ` · ${devGuid.slice(0, 12)}…` : ''}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Hardware Profile & Resolution */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-100">Perfil de Tarjeta y Panel</h2>

        <div>
          <label className="block text-xs text-slate-400 mb-1" htmlFor="ctrl-model">
            Controlador Huidu
          </label>
          <select
            id="ctrl-model"
            value={config.model}
            onChange={(e) => onChangeConfig({ model: e.target.value as ControllerModelId })}
            className="w-full px-2.5 py-2 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
          >
            {HUIDU_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.colorSupport})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1" htmlFor="ctrl-preset">
            Resolución rápida
          </label>
          <select
            id="ctrl-preset"
            value={`${config.width}x${config.height}`}
            onChange={(e) => {
              const [w, h] = e.target.value.split('x').map(Number);
              if (w && h) onChangeConfig({ width: w, height: h });
            }}
            className="w-full px-2.5 py-2 text-xs bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
          >
            {RESOLUTION_PRESETS.map((p) => (
              <option key={p.label} value={`${p.width}x${p.height}`}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="ctrl-w">
              Ancho (px)
            </label>
            <input
              id="ctrl-w"
              type="number"
              min={16}
              max={512}
              step={8}
              value={config.width}
              onChange={(e) => onChangeConfig({ width: Math.max(16, Math.min(512, Number(e.target.value) || 64)) })}
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="ctrl-h">
              Alto (px)
            </label>
            <input
              id="ctrl-h"
              type="number"
              min={16}
              max={256}
              step={8}
              value={config.height}
              onChange={(e) => onChangeConfig({ height: Math.max(16, Math.min(256, Number(e.target.value) || 32)) })}
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0F17] border border-slate-700 rounded-lg text-slate-100"
            />
          </div>
        </div>
      </section>

      {/* Hardware Commands */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3.5">
        <h2 className="text-sm font-semibold text-slate-100">Control Directo</h2>

        <div className="flex items-center justify-between">
          <span className="text-xs text-slate-300">Energía de Pantalla</span>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onTogglePower(!config.screenOn)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              config.screenOn
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            {config.screenOn ? 'Encendida' : 'Apagada'}
          </button>
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <Sun className="w-3.5 h-3.5 text-amber-400" />
              Brillo (Luminance)
            </span>
            <span className="font-mono tabular-nums text-slate-200">{config.brightness}%</span>
          </div>
          <input
            type="range"
            min={1}
            max={100}
            value={config.brightness}
            onChange={(e) => onChangeConfig({ brightness: Number(e.target.value) })}
            onMouseUp={() => onApplyBrightness(config.brightness)}
            onTouchEnd={() => onApplyBrightness(config.brightness)}
            className="w-full accent-sky-500 cursor-pointer"
          />
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onApplyBrightness(config.brightness)}
            className="mt-2 w-full px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 transition-colors"
          >
            Aplicar SetLuminancePloy
          </button>
        </div>

        <div className="pt-2 border-t border-slate-800 flex gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={onSyncTime}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Clock className="w-3.5 h-3.5" />
            Sincronizar Hora
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onSyncInfo}
            className="inline-flex items-center justify-center px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 transition-colors"
            title="Consultar estado"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>
    </aside>
  );
};
