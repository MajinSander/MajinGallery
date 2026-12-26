<p align="center">
  <img src="res/icon-128.png" width="96" alt="Icono de MajinStream">
</p>

<h1 align="center">MajinStream</h1>

<p align="center">
  Tu juego HDR en Discord, como si lo jugaras en SDR.
</p>

Con el HDR de Windows activado, Discord transmite la pantalla como si fuera SDR y
quien te ve recibe una imagen quemada y con los colores lavados.

MajinStream se pone en medio: captura la ventana del juego en HDR, la convierte a
SDR en la GPU y la muestra en una ventana de salida limpia. Compartes esa ventana en
Discord y se ve como si el juego estuviera corriendo en SDR.

Basado en [Discord HDR Helper](https://github.com/10-Gauge/Discord-HDR-Helper) de
10-Gauge (licencia MIT). Vive en el repositorio de MajinGallery, pero es un programa
aparte: cada uno funciona solo y pueden comunicarse entre sí.

## Qué hace

- **La imagen se ajusta sola.** Mide el brillo del juego:
  - Si el juego va en **SDR**, lo transmite tal cual: el blanco SDR de Windows pasa a
    ser el blanco del stream y cada color llega con su valor original.
  - Si el juego va en **HDR**, el blanco del juego (203 nits, el estándar BT.2408 y lo
    mismo que el export SDR de MajinGallery) pasa a ser el blanco SDR. Hasta unos 140
    nits el brillo se queda igual, y las luces de ahí en adelante se comprimen con la
    curva Mobius hasta el pico de tu monitor.
- **Usa el EDID de tus monitores.** El pico de brillo, el mínimo, la media y el gamut
  salen de lo que dice el propio monitor HDR donde está el juego. La pestaña
  *Pantallas* los muestra para cada monitor (la MSI como origen, la BenQ como
  referencia SDR).
- **Colores fuera de sRGB recogidos, no recortados.** Lo que tu monitor HDR muestra
  más allá de sRGB se mete dentro de forma suave, sin cambiar el tono, en vez de
  recortarse por canal. Los colores vivos que ya caben en sRGB casi no se tocan.
- **También consolas.** Lee capturadoras (Elgato y similares) directamente, en HDR si la
  tarjeta lo da en P010, y les aplica la misma conversión que a los juegos del PC. El
  sonido de la consola va con el stream igual que el de un juego.
- **El nombre del juego en Discord.** La ventana de salida se llama como el juego, así
  que en Discord aparece su nombre y no el del programa.
- **Tú eliges qué transmites, cada vez.** Seleccionas la ventana y pulsas
  *Transmitir*. El programa nunca empieza a capturar por su cuenta.
- **No molesta mientras juegas.** Las ventanas y las pantallas se miran al abrir el
  programa, al pulsar *Transmitir* y con el botón *Actualizar*, no cada pocos
  segundos. El panel deja de dibujarse cuando está tapado o minimizado.
- **Sin límite de FPS.** Si el juego va a 120, la salida va a 120.
- **La salida va sola a la pantalla HDR.** Con un monitor HDR y otro SDR conectados,
  Discord oscurece las ventanas que están en el SDR.
- **El audio del juego viaja con el stream.** Discord solo envía el sonido de la app
  que tiene la ventana compartida, así que MajinStream reproduce el audio del juego
  desde su propio proceso. **Tú no lo oyes doble y no hay que configurar nada:** lo
  manda a una salida que no usas y la silencia mientras transmite.
- **Iniciar con Windows**, minimizado.
- **Ajustes manuales escondidos.** En *Imagen > Ajustes manuales* puedes fijar el
  blanco, el pico, la curva (SDR nativo, BT.2390, Reinhard o Recorte), dónde empieza
  la compresión, la viveza y la recogida de colores.

## Requisitos

- Windows 11 (o Windows 10 2004 para el vídeo; el audio necesita Windows 11 o la
  compilación 20348).
- Una GPU con Direct3D 11.
- Discord de escritorio.

## Cómo se usa

1. Abre `MajinStream.exe` y el juego en **ventana sin bordes** (la pantalla completa
   exclusiva no se puede capturar).
2. En *Fuente*, elige la ventana del juego y pulsa **Transmitir**. Si no sale en la
   lista, pulsa *Actualizar*.
3. En Discord, comparte pantalla, abre **Aplicaciones** y elige la ventana con el
   nombre del juego y el icono de MajinStream (no la del juego, ni *MajinStream ·
   Ajustes*). Activa **Sonido**.

### PS5 u otra consola por capturadora

1. Cierra Elgato Studio, OBS o lo que esté usando la capturadora.
2. En *Fuente > Capturadoras*, elígela y pulsa **Transmitir**.
3. Si los colores salen apagados o quemados, cambia *Señal de la capturadora* a HDR o
   SDR, lo que esté mandando la consola.
4. En Discord, comparte la ventana con el nombre que hayas puesto (*PS5* al principio).

Lo que se encontró en la tarjeta queda en `%APPDATA%\MajinStream\capturadora.txt`.

### Consejos

- **No minimices la ventana de salida.** Discord no captura ventanas minimizadas. Se
  queda detrás del resto de ventanas, y Discord la sigue capturando.
- **Siempre tiene la resolución del juego.** Puede ser más grande que tu pantalla. Si
  fuera más pequeña, el stream se vería borroso.
- **Desactiva Auto HDR** en Windows si no lo necesitas: convierte juegos SDR en HDR.
- Si un juego HDR tiene ajuste de *paper white* / brillo de interfaz, déjalo en 203
  nits o pon el mismo valor en *Ajustes manuales > Blanco del juego*.
- Si cambias el HDR o el brillo SDR de Windows, o mueves el juego de monitor,
  mientras transmites, pulsa *Actualizar*.
- Los ajustes se guardan en `%APPDATA%\MajinStream\settings.ini`.

## Audio sin oírlo doble

Discord captura el sonido de cada programa antes de que Windows aplique el silencio
del dispositivo. MajinStream lo aprovecha:

- Elige solo una salida que nadie escucha: primero *Steam Streaming Speakers* si Steam
  la tiene instalada (es un altavoz virtual que no suena en ningún sitio), después un
  monitor por HDMI o DisplayPort y después otras salidas físicas.
- La silencia mientras transmite y la deja como estaba al parar. Si el programa se
  cierra de golpe, la restaura al volver a abrirlo.
- Nunca usa tu salida predeterminada ni una en la que suene otro programa, incluida la
  de tus llamadas de Discord. Si empiezas a usar la elegida, la suelta y busca otra.
- Si no hay ninguna libre, el stream va sin sonido y la pestaña *Audio* lo avisa y dice
  por qué se descarta cada una.
- Las salidas virtuales de otros programas (Sonar, Voicemeeter, VB-Cable) y las
  Bluetooth no se eligen solas, porque pueden acabar en tus cascos o en tu micrófono.

## Control desde MajinGallery u otros programas

MajinStream solo se abre una vez. Si lo vuelves a lanzar con opciones, se las pasa a
la copia que ya está abierta:

| Opción | Qué hace |
| --- | --- |
| `--game=juego.exe` | Captura ese juego, si está abierto |
| `--card=nombre` | Captura la capturadora cuyo nombre contiene ese texto |
| `--display=N` | Captura la pantalla N (empezando en 1) |
| `--stop` | Para la captura |
| `--status` | Actualiza `status.json` ahora |
| `--show` | Muestra el panel |
| `--minimized` | Al arrancar, empieza minimizado |
| `--quit` | Cierra MajinStream |

El estado se escribe en `%APPDATA%\MajinStream\status.json` al empezar, al parar, al
detectar HDR y con cada opción de la tabla:
`capturing`, `source`, `exe`, `streamTitle`, `hdrContent`, `whiteNits`, `peakNits`, `measuredPeakNits`,
`fps`, `cardConvertsHdr` (la capturadora ya convierte el HDR), `fullRange`, `error` y `pid`.

## Cómo funciona

```
Ventana del juego ──► Windows.Graphics.Capture (FP16 scRGB)
                  ──► GPU: recogida de gamut → Mobius sobre max(R,G,B) → blanco SDR
                  ──► sRGB de 8 bits en la ventana de salida ──► Discord
```

Windows describe el escritorio HDR en *scRGB*: luz lineal donde 1,0 son 80 nits. El
shader pasa cada píxel a nits, lo divide entre el blanco del juego, comprime las
luces con Mobius para que el pico del monitor caiga justo en el blanco, escala el
color por la proporción del canal más brillante (para que no cambie el tono) y lo
escribe con la curva sRGB, igual que lo codificaría un juego en SDR. En HDR añade un
tramado de medio nivel para que los degradados no salgan a franjas.

Un segundo pase reduce cada fotograma a 32×18 celdas con su máximo, unas cinco veces
por segundo, para saber si el contenido supera el blanco SDR (es decir, si es HDR).

## Compilar

Visual Studio 2022 o posterior con *Desarrollo para el escritorio con C++*:

```powershell
cmake -S . -B build -A x64
cmake --build build --config Release
```

El ejecutable queda en `build\Release\MajinStream.exe`. CMake descarga Dear ImGui.
GitHub Actions lo compila en cada cambio y publica una pre-release `stream-v…`.

Las pruebas miden colores en la salida real del shader (`tests/PictureTest.cpp`),
capturan una ventana de verdad (`tests/CaptureSmoke.ps1`) y comprueban el audio.

## Licencia

[MIT](LICENSE). Código original de 10-Gauge; los cambios de MajinStream, de MajinSander.
