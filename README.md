<p align="center"><img src="build/icon.png" width="128" alt="MajinGallery"></p>

<h1 align="center">MajinGallery</h1>

<p align="center">Tu galería de capturas y clips de Steam, ordenada por juego, en HDR y sin tener Steam abierto.</p>

## Qué hace

- **Por juego, con sus portadas de Steam.** Lee las capturas, los clips y las grabaciones en segundo plano de todas tus cuentas de Steam y las agrupa por juego y por día. Las portadas se copian de la caché de Steam, así que siguen ahí aunque desinstales el juego.
- **HDR de verdad.** Si tienes activado guardar las capturas sin comprimir, abre el original AVIF/PNG en HDR (PQ / BT.2020) en lugar de la JPG en SDR que guarda Steam. Con la tecla <kbd>H</kbd> comparas las dos.
- **Clips y grabaciones.** Los reproduce directamente desde la carpeta de Steam, con los marcadores que pusiste mientras jugabas.
- **Exporta a MP4 sin perder calidad.** Marca inicio y fin con <kbd>I</kbd> y <kbd>O</kbd> y pulsa *Exportar*. El vídeo se copia tal cual, sin recodificar, así que en segundos tienes un MP4 que puedes arrastrar a Discord o a cualquier sitio.
- **Copiar y arrastrar.** Puedes copiar una captura al portapapeles o arrastrarla directamente a otra aplicación.
- **Funciona con Steam abierto.** Solo lee los archivos: nunca bloquea, mueve ni borra nada de Steam, aunque esté grabando en ese momento.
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
| <kbd>I</kbd> / <kbd>O</kbd> | Inicio o fin del tramo que se va a exportar |
| <kbd>Espacio</kbd> / <kbd>K</kbd>, <kbd>M</kbd> | Reproducir o pausar, silenciar |
| <kbd>F</kbd>, <kbd>Esc</kbd> | Pantalla completa, cerrar |

## Desarrollo

```bash
npm install
npm run electron:dev        # Vite + Electron con recarga
npm run build && npm start  # como la versión empaquetada
npx electron-builder --win  # instalador y portable en release/
```

Para probar con otra carpeta de datos, usa la variable `MG_USER_DATA=<carpeta>`. Para no buscar actualizaciones, usa `MG_NO_UPDATE=1`.

**Publicar una versión:** crea una release con la etiqueta `vX.Y.Z`. El workflow `.github/workflows/release.yml` compila y adjunta el instalador, el portable y el `latest.yml` que usa el actualizador.

## Terceros

Incluye [FFmpeg](https://ffmpeg.org) (compilación de [gyan.dev](https://www.gyan.dev/ffmpeg/builds/), mediante `ffmpeg-static`), con licencia GPL. Se usa para exportar los vídeos y sacar fotogramas.

---

### English

MajinGallery indexes your Steam screenshots, clips and background recordings, groups them by game using the game's own library artwork, and lets you browse them without Steam running.

- It shows HDR screenshots in true HDR (AVIF/PNG).
- It plays clips and recordings straight from Steam's folder.
- It exports any range to a lossless MP4 with no re-encoding, ready to drag into Discord.
- It is read-only towards Steam, so it is safe to use while Steam is open or recording.
- It updates itself from this repository's releases.
