package com.ajahuanex.semaforohuidu;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.List;

/**
 * I/O de sockets crudos para hablar con la controladora Huidu desde Android.
 *
 * El navegador delega estas operaciones al servidor Express, pero una app
 * empaquetada (Capacitor) no tiene servidor: este plugin abre los sockets
 * UDP/TCP reales. Toda la lógica del protocolo (construcción de tramas,
 * checksums, etc.) vive en JS (`hd2020Protocol` / `huiduApi`); aquí solo se
 * hace el transporte, igual que el servidor.
 *
 * En Android es imprescindible atar el proceso a la red Wi-Fi activa
 * (`bindProcessToNetwork`) cuando hay también datos móviles, o los datagramas
 * de difusión salen por la interfaz equivocada y la tarjeta no responde.
 */
@CapacitorPlugin(name = "HuiduLink")
public class HuiduLinkPlugin extends Plugin {

    /** Envía un datagrama UDP y devuelve el primer datagrama recibido (o vacío en timeout). */
    @PluginMethod
    public void udpRequest(final PluginCall call) {
        final String host = call.getString("host", "");
        final int port = call.getInt("port", 6101);
        final String hex = call.getString("hex", "");
        final int timeoutMs = call.getInt("timeoutMs", 3000);

        final byte[] payload = hexToBytes(hex);
        if (payload == null) {
            call.reject("El paquete hex no es válido.");
            return;
        }
        if (host == null || host.isEmpty()) {
            call.reject("Se requiere la IP destino.");
            return;
        }

        new Thread(new Runnable() {
            @Override
            public void run() {
                bindToWifi();
                DatagramSocket socket = null;
                try {
                    socket = new DatagramSocket();
                    socket.setBroadcast(true);
                    socket.setSoTimeout(Math.max(timeoutMs, 1));

                    InetAddress addr = InetAddress.getByName(host);
                    socket.send(new DatagramPacket(payload, payload.length, addr, port));

                    byte[] buf = new byte[4096];
                    DatagramPacket in = new DatagramPacket(buf, buf.length);
                    socket.receive(in);

                    JSObject ret = new JSObject();
                    ret.put("hex", bytesToHex(in.getData(), in.getLength()));
                    ret.put("from", in.getAddress().getHostAddress());
                    call.resolve(ret);
                } catch (SocketTimeoutException e) {
                    // Sin respuesta: se resuelve vacío para que JS reintente.
                    call.resolve(new JSObject());
                } catch (Exception e) {
                    call.reject(e.getMessage() == null ? "Error de socket UDP." : e.getMessage());
                } finally {
                    if (socket != null) socket.close();
                    unbindWifi();
                }
            }
        }).start();
    }

    /** Difunde un datagrama y recoge todas las respuestas recibidas durante la ventana. */
    @PluginMethod
    public void udpBroadcast(final PluginCall call) {
        final int port = call.getInt("port", 6101);
        final String hex = call.getString("hex", "");
        final int windowMs = call.getInt("windowMs", 2200);
        final String extraHost = call.getString("extraHost");

        final byte[] payload = hexToBytes(hex);
        if (payload == null) {
            call.reject("El paquete hex no es válido.");
            return;
        }

        new Thread(new Runnable() {
            @Override
            public void run() {
                bindToWifi();
                DatagramSocket socket = null;
                JSArray replies = new JSArray();
                try {
                    socket = new DatagramSocket();
                    socket.setBroadcast(true);
                    socket.setSoTimeout(200);

                    for (InetAddress target : broadcastTargets()) {
                        try {
                            socket.send(new DatagramPacket(payload, payload.length, target, port));
                        } catch (Exception ignored) {
                            // interfaz sin ruta: se ignora
                        }
                    }
                    if (extraHost != null && !extraHost.isEmpty()) {
                        try {
                            socket.send(new DatagramPacket(payload, payload.length, InetAddress.getByName(extraHost), port));
                        } catch (Exception ignored) {
                            // destino extra inválido: se ignora
                        }
                    }

                    long deadline = System.currentTimeMillis() + windowMs;
                    byte[] buf = new byte[4096];
                    while (System.currentTimeMillis() < deadline) {
                        DatagramPacket in = new DatagramPacket(buf, buf.length);
                        try {
                            socket.receive(in);
                        } catch (SocketTimeoutException e) {
                            continue;
                        }
                        JSObject reply = new JSObject();
                        reply.put("from", in.getAddress().getHostAddress());
                        reply.put("hex", bytesToHex(in.getData(), in.getLength()));
                        replies.put(reply);
                    }

                    JSObject ret = new JSObject();
                    ret.put("replies", replies);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject(e.getMessage() == null ? "Error de difusión UDP." : e.getMessage());
                } finally {
                    if (socket != null) socket.close();
                    unbindWifi();
                }
            }
        }).start();
    }

    /**
     * Transacción SDK 2.0 completa sobre una única conexión TCP (puerto 10001):
     * 0x2001 → 0x2003 GetIFVersion (extrae el GUID de sesión) → 0x2003 XML destino.
     */
    @PluginMethod
    public void sdkCommand(final PluginCall call) {
        final String host = call.getString("host", "");
        final int port = call.getInt("port", 10001);
        final String xml = call.getString("xml", "");
        final int timeoutMs = call.getInt("timeoutMs", 2800);

        if (host == null || host.isEmpty()) {
            call.reject("Se requiere la IP destino.");
            return;
        }
        if (xml == null || xml.trim().isEmpty()) {
            call.reject("El payload XML del comando SDK es obligatorio.");
            return;
        }

        new Thread(new Runnable() {
            @Override
            public void run() {
                bindToWifi();
                Socket socket = null;
                JSArray tx = new JSArray();
                JSArray rx = new JSArray();
                String sessionGuid = "##GUID";
                try {
                    socket = new Socket();
                    socket.connect(new InetSocketAddress(host, port), timeoutMs);
                    socket.setSoTimeout(timeoutMs);

                    OutputStream os = socket.getOutputStream();
                    InputStream is = socket.getInputStream();
                    ByteArrayOutputStream acc = new ByteArrayOutputStream();

                    // 1) Transport Version Ask (0x2001) → 0x2002
                    byte[] versionAsk = encodeTransportVersionAsk();
                    tx.put(frame("0x2001", "TransportVersionAsk", versionAsk, null));
                    os.write(versionAsk);
                    os.flush();

                    byte[] f1 = readFrame(is, acc);
                    if (f1 == null) throw new IOException("Sin respuesta al handshake 0x2001.");
                    rx.put(frame("0x2002", "TransportVersionAnswer", f1, null));

                    // 2) GetIFVersion (0x2003) → 0x2004 (contiene el GUID de sesión)
                    String ifXml = "<?xml version=\"1.0\" encoding=\"utf-8\"?><sdk guid=\"##GUID\"><in method=\"GetIFVersion\"><version value=\"1000000\"/></in></sdk>";
                    byte[] ifAsk = encodeSdkXmlAsk(ifXml);
                    tx.put(frame("0x2003", "GetIFVersion", ifAsk, ifXml));
                    os.write(ifAsk);
                    os.flush();

                    byte[] f2 = readFrame(is, acc);
                    if (f2 == null) throw new IOException("Sin respuesta a GetIFVersion.");
                    String xml2 = extractXml(f2);
                    String guid = matchGroup(xml2, "guid=\"([^\"]+)\"");
                    if (guid != null) sessionGuid = guid;
                    rx.put(frame("0x2004", "GetIFVersionAnswer", f2, xml2));

                    if (!xml.contains("method=\"GetIFVersion\"")) {
                        // 3) Comando destino (0x2003) → 0x2004
                        String resolved = xml.replace("##GUID", sessionGuid);
                        String method = matchGroup(resolved, "method=\"([^\"]+)\"");
                        byte[] cmdAsk = encodeSdkXmlAsk(resolved);
                        tx.put(frame("0x2003", method == null ? "SdkCommand" : method, cmdAsk, resolved));
                        os.write(cmdAsk);
                        os.flush();

                        byte[] f3 = readFrame(is, acc);
                        if (f3 == null) throw new IOException("Sin respuesta al comando SDK.");
                        String xml3 = extractXml(f3);
                        String method3 = matchGroup(xml3, "method=\"([^\"]+)\"");
                        rx.put(frame("0x2004", (method3 == null ? "Sdk" : method3) + "Answer", f3, xml3));
                    }

                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("guid", sessionGuid);
                    ret.put("tx", tx);
                    ret.put("rx", rx);
                    call.resolve(ret);
                } catch (Exception e) {
                    JSObject ret = new JSObject();
                    ret.put("ok", false);
                    ret.put("guid", sessionGuid);
                    ret.put("tx", tx);
                    ret.put("rx", rx);
                    ret.put("error", e.getMessage() == null ? "Error TCP." : e.getMessage());
                    call.resolve(ret);
                } finally {
                    if (socket != null) {
                        try {
                            socket.close();
                        } catch (IOException ignored) {
                            // cierre best-effort
                        }
                    }
                    unbindWifi();
                }
            }
        }).start();
    }

    // ─── Red ──────────────────────────────────────────────────────────────────

    /** Ata el proceso a la red Wi-Fi activa (necesario con datos móviles + AP). */
    private Network bindToWifi() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return null;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return null;
            for (Network network : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(network);
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                    cm.bindProcessToNetwork(network);
                    return network;
                }
            }
        } catch (Exception ignored) {
            // sin permiso o sin Wi-Fi: se usa la red por defecto
        }
        return null;
    }

    private void unbindWifi() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) cm.bindProcessToNetwork(null);
        } catch (Exception ignored) {
            // ignorar
        }
    }

    /** Direcciones de difusión locales (dirigida por interfaz) + global. */
    private List<InetAddress> broadcastTargets() {
        List<InetAddress> out = new ArrayList<InetAddress>();
        try {
            out.add(InetAddress.getByName("255.255.255.255"));
        } catch (Exception ignored) {
            // ignorar
        }
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface ni = ifaces.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress b = ia.getBroadcast();
                    if (b != null) out.add(b);
                }
            }
        } catch (Exception ignored) {
            // ignorar
        }
        return out;
    }

    // ─── Protocolo SDK 2.0 ────────────────────────────────────────────────────

    private static byte[] encodeTransportVersionAsk() {
        byte[] b = new byte[8];
        b[0] = 0x08;
        b[1] = 0x00;
        b[2] = 0x01; // 0x2001 LE
        b[3] = 0x20;
        b[4] = 0x05; // 0x01000005 LE
        b[5] = 0x00;
        b[6] = 0x00;
        b[7] = 0x01;
        return b;
    }

    private static byte[] encodeSdkXmlAsk(String xml) {
        byte[] xmlBytes = xml.getBytes(Charset.forName("UTF-8"));
        int totalLen = 12 + xmlBytes.length;
        byte[] out = new byte[totalLen];
        int len = Math.min(totalLen, 0xffff);
        out[0] = (byte) (len & 0xff);
        out[1] = (byte) ((len >> 8) & 0xff);
        out[2] = 0x03; // 0x2003 LE
        out[3] = 0x20;
        out[4] = (byte) (xmlBytes.length & 0xff);
        out[5] = (byte) ((xmlBytes.length >> 8) & 0xff);
        out[6] = (byte) ((xmlBytes.length >> 16) & 0xff);
        out[7] = (byte) ((xmlBytes.length >> 24) & 0xff);
        System.arraycopy(xmlBytes, 0, out, 12, xmlBytes.length);
        return out;
    }

    /** Lee una trama completa (longitud uint16 LE en los 2 primeros bytes). */
    private static byte[] readFrame(InputStream is, ByteArrayOutputStream acc) throws IOException {
        while (true) {
            if (acc.size() >= 4) {
                byte[] data = acc.toByteArray();
                int len = (data[0] & 0xff) | ((data[1] & 0xff) << 8);
                if (len >= 4 && data.length >= len) {
                    byte[] frame = Arrays.copyOfRange(data, 0, len);
                    byte[] rest = Arrays.copyOfRange(data, len, data.length);
                    acc.reset();
                    acc.write(rest, 0, rest.length);
                    return frame;
                }
            }
            byte[] tmp = new byte[4096];
            int n = is.read(tmp);
            if (n < 0) return null;
            acc.write(tmp, 0, n);
        }
    }

    /** Extrae el XML de una respuesta 0x2004 (a partir del byte 12). */
    private static String extractXml(byte[] frame) {
        try {
            if (frame.length < 4) return "";
            int cmd = (frame[2] & 0xff) | ((frame[3] & 0xff) << 8);
            if (cmd == 0x2004 && frame.length >= 12) {
                return new String(frame, 12, frame.length - 12, Charset.forName("UTF-8"));
            }
        } catch (Exception ignored) {
            // ignorar
        }
        return "";
    }

    private static JSObject frame(String cmdHex, String name, byte[] bytes, String xml) throws JSONException {
        JSObject f = new JSObject();
        f.put("cmdHex", cmdHex);
        f.put("name", name);
        f.put("hex", bytesToHex(bytes, bytes.length));
        if (xml != null) f.put("xml", xml);
        return f;
    }

    private static String matchGroup(String text, String regex) {
        if (text == null) return null;
        try {
            java.util.regex.Matcher m = java.util.regex.Pattern.compile(regex).matcher(text);
            if (m.find()) return m.group(1);
        } catch (Exception ignored) {
            // ignorar
        }
        return null;
    }

    // ─── Utilidades hex ───────────────────────────────────────────────────────

    private static byte[] hexToBytes(String hex) {
        if (hex == null || hex.length() % 2 != 0) return null;
        for (int i = 0; i < hex.length(); i++) {
            if (Character.digit(hex.charAt(i), 16) < 0) return null;
        }
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static String bytesToHex(byte[] bytes, int len) {
        StringBuilder sb = new StringBuilder(len * 2);
        for (int i = 0; i < len; i++) {
            sb.append(Character.forDigit((bytes[i] >> 4) & 0xf, 16));
            sb.append(Character.forDigit(bytes[i] & 0xf, 16));
        }
        return sb.toString();
    }
}
