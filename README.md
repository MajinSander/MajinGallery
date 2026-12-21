<p align="center"><img src="build/icon.png" width="128" alt="MajinGallery"></p>

<h1 align="center">MajinGallery</h1>

<p align="center">Tu galería de capturas y clips de Steam, ordenada por juego, en HDR y sin tener Steam abierto.</p>

## Qué hace

- **Por juego, con sus portadas de Steam.** Lee las capturas, los clips y las grabaciones en segundo plano de todas tus cuentas de Steam y las agrupa por juego y por día. Las portadas se copian de la caché de Steam, así que siguen ahí aunque desinstales el juego.
- **HDR de verdad.** Si tienes activado guardar las capturas sin comprimir, abre el original AVIF/PNG en HDR (PQ / BT.2020) en lugar de la JPG en SDR que guarda Steam. Con la tecla <kbd>H</kbd> comparas las dos.
- **Clips y grabaciones.** Los reproduce directamente desde la carpeta de Steam, con los marcadores que pusiste mientras jugabas.
- **Línea temporal.** Toda la biblioteca por fecha, de cualquier juego, con calendario y filtros (tipo, HDR, favoritos, con notas, en este PC o en Drive). El buscador también encuentra tus notas y marcadores.
- **Notas y marcadores propios.** Escribe una nota en cualquier captura o vídeo, y pon marcadores con texto en los vídeos con la tecla <kbd>B</kbd>.
- **Fotograma a fotograma y corte exacto.** <kbd>,</kbd> y <kbd>.</kbd> mueven un fotograma. Con *Exacto* activado, el tramo se exporta justo desde el fotograma marcado, recodificado con la gráfica (NVENC, AMF o QSV) a calidad muy alta.
- **Ráfagas.** Encuentra las capturas casi iguales hechas seguidas para que te quedes con la mejor. Las demás van a la papelera de Windows.
- **HDR a SDR fiel, o HDR nativo.** Para compartir donde no entienden HDR, guarda una versión SDR: los tonos medios quedan como en el original (203 nits = blanco del SDR) y las luces altas se comprimen hasta el pico real de cada captura, sin recortarlas ni perder color. Si quien lo recibe tiene pantalla HDR, exporta el original AVIF/PNG tal cual. En la información de la captura ves sus bits y su brillo (MaxCLL, masterización) si los trae.
- **Comparador HDR/SDR.** Una línea deslizante enseña a un lado el original HDR y al otro la JPG de Steam (tecla <kbd>V</kbd>).
- **Exporta a MP4 sin perder calidad.** Marca inicio y fin con <kbd>I</kbd> y <kbd>O</kbd> y pulsa *Exportar*. El vídeo se copia tal cual, sin recodificar, así que en segundos tienes un MP4 que puedes arrastrar a Discord o a cualquier sitio.
- **Vista previa en la barra del vídeo.** Al pasar el ratón por la línea de tiempo se ve el fotograma de ese momento, así encuentras rápido la jugada.
- **Captura desde el vídeo.** Con la tecla <kbd>C</kbd> guardas el fotograma actual como PNG y se copia al portapapeles.
- **Copiar y arrastrar.** Puedes copiar una captura al portapapeles o arrastrarla directamente a otra aplicación.
- **Copia en Google Drive.** Puedes copiar o mover a Drive un juego o toda la biblioteca:
  - Copiar deja todo también en Steam.
  - Mover libera espacio. Solo borra de Steam cuando la copia está verificada (las imágenes por SHA-256 y los vídeos fotograma a fotograma) y nunca con Steam abierto.
  - Los vídeos se guardan como MP4 sin recodificar.
  - Lo que está en Drive sigue apareciendo en la galería.
- **Almacenamiento.** Muestra cuánto ocupa cada juego, cuánto espacio queda en cada disco y cuánto guarda Steam de grabación en segundo plano, con un aviso de qué partida va a borrar primero.
- **Favoritos y álbumes.** Marca con <kbd>S</kbd> y agrupa capturas y vídeos de cualquier juego en tus propias colecciones.
- **Modo TV.** Pantalla completa con letra grande que se maneja con el mando de Xbox o PlayStation. Start lo abre y lo cierra.
- **Bandeja del sistema.** Al cerrar la ventana la app sigue en la bandeja, avisa de las capturas nuevas y puede arrancar con Windows.
- **Funciona con Steam abierto.** Con Steam abierto solo lee los archivos: nunca bloquea nada, aunque esté grabando en ese momento. Lo único que borra archivos de Steam es *Mover a Drive*, y solo con Steam cerrado.
- **App para Android.** Ve tus capturas en el móvil con las portadas y el arte de Steam, guárdalas en la galería del teléfono o compártelas en cualquier app. Funciona solo dentro de tu red de casa y lo que ya se sincronizó se ve también sin conexión.
- **Se actualiza sola** desde las releases de este repositorio.

## Descarga

En [Releases](https://github.com/MajinSander/MajinGallery/releases/latest) hay dos versiones:

| Archivo | Para qué |
|---|---|
| `MajinGallery-Setup-x.y.z.exe` | **Instalador (recomendado).** Se actualiza solo. |
| `MajinGallery-x.y.z-portable.exe` | Un solo archivo, sin instalar. Avisa cuando hay una versión nueva, pero no se actualiza sola. |

Solo funciona en Windows 10 y 11 de 64 bits. Para reproducir los clips hace falta una GPU que decodifique HEVC; las de los últimos años lo hacen.

> El ejecutable no está firmado, así que la primera vez Windows SmartScreen puede avisar. Pulsa *Más información* y después *Ejecutar de todas formas*.

## App para Android

En [Releases](https://github.com/MajinSander/MajinGallery/releases) está `MajinGallery-Android-x.y.z.apk` (las releases `android-v…`). Necesita Android 8 o superior.

1. En el PC, abre MajinGallery: en *Ajustes > App del móvil* tiene que estar activado *Permitir que el móvil se conecte*. La primera vez Windows pregunta si deja usar la red: marca **Redes privadas**.
2. Instala el APK en el móvil (Android pedirá permiso para instalar apps de esa fuente).
3. Abre la app con el móvil en el mismo Wi-Fi. Encuentra el PC sola (o escribe su IP, que sale en Ajustes) y te pide un código de 6 cifras que aparece en un aviso del PC.

Qué hace:
- **Juegos** con un carrusel del arte grande y el logo de Steam, y la biblioteca con las portadas.
- **Recientes** y **Favoritos** (las estrellas y los álbumes que hiciste en el PC; desde el móvil también se pueden marcar).
- **Visor** a pantalla completa con zoom, tira de miniaturas, tus notas y la información de la captura.
- **Guardar en el móvil** (en *Imágenes/MajinGallery/<juego>*) y **Compartir** en otra app, una o varias (pulsación larga para elegir). Con las capturas HDR eliges la JPG de Steam, una **SDR mejorada** convertida en el PC desde el original HDR, o el original tal cual.
- **Sin conexión**: guarda siempre las portadas y las miniaturas, y a resolución completa lo que abres. Puedes guardar un juego entero o activar *Guardar todo a resolución completa* en los ajustes de la app.

Cómo se conectan: el PC escucha en el puerto TCP 47821 (la API) y en el UDP 47822 (para que el móvil lo encuentre). Solo acepta conexiones de la red local y de móviles vinculados; cada móvil tiene su propio token y se puede *Olvidar* desde Ajustes. El código de la app está en [`android/`](android) (Kotlin + Jetpack Compose).

## Atajos

| Tecla | Acción |
|---|---|
| <kbd>←</kbd> <kbd>→</kbd> / <kbd>RePág</kbd> <kbd>AvPág</kbd> | Captura anterior o siguiente (en un vídeo, las flechas avanzan o retroceden 5 s) |
| <kbd>H</kbd> | Original HDR o JPG de Steam |
| Rueda / <kbd>+</kbd> <kbd>-</kbd> <kbd>0</kbd> | Zoom en la captura (arrastrar para moverla, doble clic para ajustar) |
| <kbd>I</kbd> / <kbd>O</kbd> | Inicio o fin del tramo que se va a exportar |
| <kbd>C</kbd> | Guardar el fotograma del vídeo como imagen |
| <kbd>,</kbd> / <kbd>.</kbd> | Fotograma anterior o siguiente |
| <kbd>B</kbd> | Marcador propio en el vídeo |
| <kbd>V</kbd> | Comparar HDR y SDR |
| <kbd>S</kbd> | Favorito |
| <kbd>Espacio</kbd> / <kbd>K</kbd>, <kbd>M</kbd> | Reproducir o pausar, silenciar |
| <kbd>F</kbd>, <kbd>Esc</kbd> | Pantalla completa, cerrar |

## Desarrollo

```bash
npm install
npm run electron:dev        # Vite + Electron con recarga
npm run build && npm start  # como la versión empaquetada
npx electron-builder --win  # instalador y portable en release/
```

Variables para probar:
- `MG_USER_DATA=<carpeta>`: usa otra carpeta de datos.
- `MG_STEAM_ROOT=<carpeta>`: lee un Steam de pega con la misma estructura, para probar Mover sin tocar el de verdad.
- `MG_NO_UPDATE=1`: no busca actualizaciones.

**App de Android:** `cd android && ./gradlew assembleRelease` (necesita el SDK de Android). El workflow `.github/workflows/android.yml` la compila en cada cambio en `android/`; si el repositorio tiene los secretos de firma `MG_KEYSTORE_B64`, `MG_KEYSTORE_PASSWORD`, `MG_KEY_ALIAS` y `MG_KEY_PASSWORD`, además publica la release `android-vX.Y.Z` (como pre-release, para que el actualizador del PC no la tome por suya). Para probar las pantallas sin móvil: `MG_TEST_SERVER=<carpeta> ./gradlew testDebugUnitTest` recorre la app contra un PC de pega y deja capturas en `android/app/build/screens`.

**Publicar una versión:** crea una release con la etiqueta `vX.Y.Z`. El workflow `.github/workflows/release.yml` compila y adjunta el instalador, el portable y el `latest.yml` que usa el actualizador.

## Terceros

Incluye [FFmpeg](https://ffmpeg.org) (compilación de [gyan.dev](https://www.gyan.dev/ffmpeg/builds/), mediante `ffmpeg-static`), con licencia GPL. Se usa para exportar los vídeos y sacar fotogramas.

---

### English

MajinGallery indexes your Steam screenshots, clips and background recordings, groups them by game using the game's own library artwork, and lets you browse them without Steam running.

- It shows HDR screenshots in true HDR (AVIF/PNG).
- It plays clips and recordings straight from Steam's folder.
- It exports any range to a lossless MP4 with no re-encoding, ready to drag into Discord.
- It shows a frame preview on the seek bar and can save the current video frame as a PNG.
- It copies or moves media to Google Drive. Before anything is deleted from Steam, the copy is verified: SHA-256 for images, frame by frame for videos.
- It includes a storage overview, favorites and albums, a controller-friendly TV mode and a tray icon with notifications.
- It has a timeline with filters and search over your own notes and markers.
- It steps through videos frame by frame and can export frame-exact cuts using GPU encoding.
- It finds bursts of near-identical screenshots, exports HDR screenshots either as the native HDR original or as a faithful SDR version tone-mapped to each screenshot's measured peak, and compares HDR and SDR with a slider.
- It never locks Steam's files, so it is safe to use while Steam is open or recording. Moving media to Drive, the only action that deletes from Steam, waits until Steam is closed.
- It updates itself from this repository's releases.
