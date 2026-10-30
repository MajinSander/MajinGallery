<p align="center"><img src="build/icon.png" width="128" alt="MajinGallery"></p>

<h1 align="center">MajinGallery</h1>

<p align="center">Tu galería de capturas y clips de Steam, ordenada por juego, en HDR y sin tener Steam abierto.</p>

## Qué hace

- **Por juego, con sus portadas de Steam.** Lee las capturas, los clips y las grabaciones en segundo plano de todas tus cuentas de Steam y las agrupa por juego y por día. Las portadas se copian de la caché de Steam, así que siguen ahí aunque desinstales el juego.
- **HDR de verdad.** Si tienes activado guardar las capturas sin comprimir, abre el original AVIF/PNG en HDR (PQ / BT.2020) en lugar de la JPG en SDR que guarda Steam. Con la tecla <kbd>H</kbd> comparas las dos.
- **Clips y grabaciones.** Los reproduce directamente desde la carpeta de Steam, con los marcadores que pusiste mientras jugabas.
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
- **Se actualiza sola** desde las releases de este repositorio.

## Descarga

En [Releases](https://github.com/MajinSander/MajinGallery/releases/latest) hay dos versiones:

| Archivo | Para qué |
|---|---|
| `MajinGallery-Setup-x.y.z.exe` | **Instalador (recomendado).** Se actualiza solo. |
| `MajinGallery-x.y.z-portable.exe` | Un solo archivo, sin instalar. Avisa cuando hay una versión nueva, pero no se actualiza sola. |

Solo funciona en Windows 10 y 11 de 64 bits. Para reproducir los clips hace falta una GPU que decodifique HEVC; las de los últimos años lo hacen.

> El ejecutable no está firmado, así que la primera vez Windows SmartScreen puede avisar. Pulsa *Más información* y después *Ejecutar de todas formas*.

## Atajos

| Tecla | Acción |
|---|---|
| <kbd>←</kbd> <kbd>→</kbd> / <kbd>RePág</kbd> <kbd>AvPág</kbd> | Captura anterior o siguiente (en un vídeo, las flechas avanzan o retroceden 5 s) |
| <kbd>H</kbd> | Original HDR o JPG de Steam |
| Rueda / <kbd>+</kbd> <kbd>-</kbd> <kbd>0</kbd> | Zoom en la captura (arrastrar para moverla, doble clic para ajustar) |
| <kbd>I</kbd> / <kbd>O</kbd> | Inicio o fin del tramo que se va a exportar |
| <kbd>C</kbd> | Guardar el fotograma del vídeo como imagen |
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
- It never locks Steam's files, so it is safe to use while Steam is open or recording. Moving media to Drive, the only action that deletes from Steam, waits until Steam is closed.
- It updates itself from this repository's releases.
