# semaforo_huidu — Huidu LED Wi-Fi Studio

Consola web para controlar matrices LED **Huidu** (protocolos **HD2020/Gen6** sobre UDP y **SDK 2.0** sobre TCP/XML) desde tu red local: editor de programas (texto, reloj, contador y semáforo), previsualización de la matriz HUB75, inspector de tramas y utilidades de diagnóstico.

> **Debe ejecutarse en local.** El equipo que ejecuta la app tiene que estar en la **misma red Wi‑Fi/LAN que la controladora LED**, porque el panel se controla por UDP/TCP directo. Un despliegue en la nube no podría alcanzar la IP privada de la tarjeta.

## Requisitos

- **Node.js 20.19+** (recomendado 22 LTS) y npm.
- Un equipo conectado a la **misma red** que la matriz LED.
- No requiere claves de API ni variables de entorno.

## Ejecutar en local

1. Instalar dependencias:

   ```bash
   npm install
   ```

2. Arrancar el servidor de desarrollo:

   ```bash
   npm run dev
   ```

3. Abrir en el navegador: **http://localhost:3000**

El servidor Express escucha en `0.0.0.0:3000`, así que también puedes abrirlo desde otro dispositivo de la misma red con `http://IP-DEL-EQUIPO:3000`.

### macOS

Si aún no tienes Node.js, instálalo con [Homebrew](https://brew.sh/):

```bash
brew install node
```

O con `nvm` si prefieres gestionar varias versiones:

```bash
brew install nvm   # y sigue las instrucciones que imprime al terminar
nvm install 22
```

Comprueba la versión instalada (debe ser 20.19 o superior):

```bash
node -v && npm -v
```

Después, igual que arriba:

```bash
npm install
npm run dev
```

Y abre **http://localhost:3000**.

Antes de conectar con la matriz, revisa estos ajustes de macOS:

- **Wi‑Fi:** conéctate a la red de la controladora desde el menú de Wi‑Fi. Si macOS no cambia sola (esa red suele no tener internet), ve a **Ajustes del Sistema → Wi‑Fi** y selecciónala manualmente.
- **Permiso de red local** (macOS 15+): la primera vez aparece un aviso para permitir que Node busque dispositivos en la red local → pulsa **Permitir**. Si lo denegaste, actívalo en **Ajustes del Sistema → Privacidad y seguridad → Red local** y vuelve a arrancar `npm run dev`.
- **Firewall:** si está activo (**Ajustes del Sistema → Red → Firewall**), permite las conexiones entrantes de Node.js.
- **IP autoasignada (`169.254.x.x`):** si macOS avisa de que la Wi‑Fi tiene una dirección autoasignada, el AP de la matriz no está repartiendo DHCP; asigna una IP manual del mismo rango (p. ej. `192.168.4.20`, máscara `255.255.255.0`).

### Windows

Con Node.js instalado desde [nodejs.org](https://nodejs.org/) (o `winget install OpenJS.NodeJS.LTS`), ejecuta `npm install` y `npm run dev` en PowerShell. Si el descubrimiento no funciona, permite a Node.js en el **Firewall de Windows Defender** el uso de redes privadas.

## Conectar con la matriz LED

El equipo donde corre la app debe estar en la misma red que la controladora:

- **Modo AP (punto de acceso):** la controladora crea su propia Wi‑Fi. Conecta el equipo a esa red y localiza su IP con el botón **Detectar** de la app (suele ser `192.168.4.1` para UDP 6101 o `192.168.6.1` para TCP 10001).
- **Modo LAN/STA:** la controladora está unida a tu router; equipo y matriz deben estar en la misma red.

Puertos implicados (permítelos en el firewall del equipo):

- **UDP 6101** — HD2020 / "simple colour": descubrimiento por difusión y envío de programas.
- **TCP 10001** — SDK 2.0 (comandos XML).
- **UDP 10001 y 9527** — difusión de descubrimiento del SDK.

Si el descubrimiento no encuentra nada, revisa que estés en la red correcta y que el firewall permita a Node.js usar redes privadas.

## Build de producción (opcional)

```bash
npm run build
```

Y arranca el servidor sirviendo la carpeta `dist`:

```bash
# PowerShell
$env:NODE_ENV="production"; npm start

# bash / macOS / Linux
NODE_ENV=production npm start
```

Sin `NODE_ENV=production` el servidor arranca en modo desarrollo (Vite en middleware).

## App Android (APK)

La misma interfaz se puede empaquetar como **app Android autónoma** con [Capacitor](https://capacitorjs.com/): no necesita el servidor Express porque el I/O de sockets lo hace un **plugin nativo** (`HuiduLink`, Java) que envía y recibe UDP/TCP crudos igual que `server.ts`. Es la forma recomendada de usar la consola desde el móvil conectado al Wi‑Fi de la tarjeta.

Cómo funciona la separación por plataforma:

- En el **navegador**, `src/lib/huiduApi.ts` hace `fetch` a `/api/huidu/*` (lo resuelve el servidor).
- En **Android**, la misma función reproduce esas operaciones en JS (construcción de tramas de `hd2020Protocol`) y usa el plugin nativo solo para el transporte.

### Compilar el APK con GitHub Actions (sin instalar Android SDK)

El repositorio incluye el workflow [.github/workflows/android.yml](.github/workflows/android.yml). Al hacer push a `main` (o lanzarlo a mano desde **Actions → Android APK → Run workflow**) genera un APK de depuración:

1. Entra en la pestaña **Actions** del repositorio.
2. Abre la última ejecución de **Android APK**.
3. Descarga el artefacto **semaforo-huidu-debug** (contiene `app-debug.apk`).
4. Cópialo al móvil e instálalo (activa antes «Instalar apps de origen desconocido»).

El APK del workflow está firmado con la clave de depuración; sirve para probar y uso personal. Para un APK de **release firmado** (instalable de forma estable y publicable en Google Play), configura una clave de firma: ver abajo.

### APK de release firmado

Un APK de release necesita una **keystore**. Genérala una sola vez (dentro de `android/`) y guárdala bien (si la pierdes no podrás actualizar la app instalada):

```bash
cd android
keytool -genkeypair -v -keystore semaforo.jks -alias semaforo \
  -keyalg RSA -keysize 2048 -validity 10000
```

#### En GitHub Actions

1. Convierte la keystore a base64:
   - Windows (PowerShell): `[Convert]::ToBase64String([IO.File]::ReadAllBytes("semaforo.jks")) | Set-Content k.txt`
   - macOS/Linux: `base64 -i semaforo.jks -o k.txt`
2. En GitHub: **Settings → Secrets and variables → Actions → New repository secret**, crea:
   - `ANDROID_KEYSTORE_BASE64` — el contenido del archivo base64
   - `ANDROID_KEYSTORE_PASSWORD` — la contraseña de la keystore
   - `ANDROID_KEY_ALIAS` — el alias (p. ej. `semaforo`)
   - `ANDROID_KEY_PASSWORD` — la contraseña de la clave
3. Vuelve a lanzar el workflow. Además del APK de depuración aparecerá el artefacto **semaforo-huidu-release** con el APK firmado. Si no defines los secrets, el paso de release simplemente se omite.

#### En local

Crea `android/keystore.properties` (está en `.gitignore`, no se sube):

```properties
storeFile=../semaforo.jks
storePassword=TU_PASSWORD
keyAlias=semaforo
keyPassword=TU_PASSWORD
```

Y compila:

```bash
cd android
gradlew.bat assembleRelease   # macOS/Linux: ./gradlew assembleRelease
```

El APK firmado queda en `android/app/build/outputs/apk/release/app-release.apk`.

### Compilar en local

Necesitas **Android Studio** (o el SDK de Android + JDK 17):

```bash
npm run build          # genera dist/
npx cap sync android   # copia dist/ y los plugins al proyecto Android
npm run cap:open:android
```

Se abre el proyecto `android/` en Android Studio; desde ahí puedes **Run** en un móvil conectado o **Build → Build APK(s)**. Sin Android Studio:

```bash
cd android
# Windows
gradlew.bat assembleDebug
# macOS / Linux
./gradlew assembleDebug
```

El APK queda en `android/app/build/outputs/apk/debug/app-debug.apk`.

### Notas de conexión en Android

- El plugin ata el proceso a la red **Wi‑Fi** activa, así que funciona aunque el móvil tenga datos móviles encendidos.
- Al conectar al AP de la tarjeta, Android puede avisar de que «no hay internet»; elige **Mantener Wi‑Fi** para que no conmute a datos móviles.
- Solo se piden los permisos `INTERNET` y `ACCESS_NETWORK_STATE` (no hace falta ubicación).

## Estructura

- `server.ts` — servidor Express con todas las operaciones de red (UDP/TCP) hacia la controladora (solo para la versión web).
- `src/lib/huiduApi.ts` — capa única de acceso: `fetch` en web, plugin nativo en Android.
- `src/lib/huiduLink.ts` — interfaz del plugin nativo Capacitor `HuiduLink`.
- `src/` — interfaz React (estudio de programas, semáforo, previsualización, inspector de SDK).
- `android/` — proyecto Android generado por Capacitor; el plugin de sockets está en `android/app/src/main/java/com/ajahuanex/semaforohuidu/HuiduLinkPlugin.java`.
- `.huidu-ref/` — referencia del protocolo (Go/C) usada como documentación.

## Solución de problemas

- **"Tiempo de espera agotado" / "Sin respuesta del controlador":** el equipo no está en la red de la matriz o el firewall bloquea los puertos UDP 6101 / TCP 10001.
- **Funciona en el ordenador pero no en el móvil:** abre `http://IP-DEL-EQUIPO:3000` estando en la misma red; el servidor debe seguir corriendo en el ordenador.
