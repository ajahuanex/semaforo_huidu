/**
 * Puente de transporte nativo (Capacitor).
 *
 * En el navegador todo el I/O a la matriz lo hace el servidor Express, así que
 * este módulo no se usa. En Android no hay servidor: el plugin `HuiduLink`
 * (Java) abre los sockets UDP/TCP reales y aquí solo se expone su interfaz.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface HuiduUdpReply {
  /** Datagrama de respuesta en hexadecimal, o null si hubo timeout. */
  hex: string | null;
  /** IP de origen de la respuesta. */
  from: string | null;
}

export interface HuiduBroadcastReply {
  from: string;
  hex: string;
}

export interface HuiduSdkFrame {
  cmdHex: string;
  name: string;
  hex: string;
  xml?: string;
}

export interface HuiduLinkPlugin {
  /** Envía un datagrama UDP y devuelve el primer datagrama recibido (o timeout). */
  udpRequest(options: {
    host: string;
    port: number;
    hex: string;
    timeoutMs: number;
  }): Promise<HuiduUdpReply>;

  /** Difunde un datagrama por broadcast y recoge todas las respuestas de la ventana. */
  udpBroadcast(options: {
    port: number;
    hex: string;
    windowMs: number;
    extraHost?: string;
  }): Promise<{ replies: HuiduBroadcastReply[] }>;

  /**
   * Ejecuta la transacción SDK 2.0 completa sobre una única conexión TCP:
   * 0x2001 → 0x2003 GetIFVersion → 0x2003 XML destino, con el GUID de sesión.
   */
  sdkCommand(options: {
    host: string;
    port: number;
    xml: string;
    timeoutMs: number;
  }): Promise<{
    ok: boolean;
    guid: string;
    tx: HuiduSdkFrame[];
    rx: HuiduSdkFrame[];
    error?: string;
  }>;
}

export const HuiduLink = registerPlugin<HuiduLinkPlugin>('HuiduLink');

/** true cuando la app corre empaquetada en Android/iOS (no en el navegador). */
export const isNativeApp = Capacitor.isNativePlatform();
