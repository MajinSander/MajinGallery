package com.majingallery.mobile.data

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

enum class Conn { Starting, Searching, Online, Offline, Unpaired, NoPc }

data class SyncProgress(val label: String, val done: Int, val total: Int)

data class AppState(
    val library: Library? = null,
    val conn: Conn = Conn.Starting,
    val pc: PcAddress? = null,
    val sync: SyncProgress? = null,
    val message: String? = null,
    /** Sube cada vez que se descargan archivos, para que las vistas vuelvan a mirar el disco. */
    val filesRev: Int = 0,
)

/**
 * Todo lo que la app sabe: la biblioteca que manda el PC, guardada en el móvil para
 * verla sin conexión, y los archivos (portadas, miniaturas e imágenes completas).
 */
class Repository(private val context: Context) {
    val api = Api(Api.defaultClient())
    private val prefs = context.getSharedPreferences("majingallery", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val root = context.filesDir
    private val libFile = File(root, "library.json")
    private val thumbs = File(root, "thumbs")
    private val full = File(root, "full")
    private val covers = File(root, "covers")
    private val syncMutex = Mutex()
    private var syncJob: Job? = null
    private var pollJob: Job? = null

    private val _state = MutableStateFlow(AppState())
    val state: StateFlow<AppState> = _state.asStateFlow()

    val deviceName: String = listOf(Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, Build.MODEL)
        .distinct().joinToString(" ").let { if (Build.MODEL.startsWith(Build.MANUFACTURER, true)) Build.MODEL else it }

    var autoFull: Boolean
        get() = prefs.getBoolean("autoFull", false)
        set(v) {
            prefs.edit().putBoolean("autoFull", v).apply()
            if (v) syncNow()
        }

    private val token: String? get() = prefs.getString("token", null)

    private fun savedPc(): PcAddress? {
        val host = prefs.getString("host", null) ?: return null
        return PcAddress(host, prefs.getInt("port", Discovery.HTTP_PORT), prefs.getString("pcName", host) ?: host)
    }

    private fun savePc(pc: PcAddress) {
        prefs.edit().putString("host", pc.host).putInt("port", pc.port).putString("pcName", pc.name).apply()
    }

    init {
        scope.launch {
            val lib = runCatching { json.decodeFromString<Library>(libFile.readText()) }.getOrNull()
            _state.update { it.copy(library = lib, pc = savedPc(), conn = if (savedPc() == null || token == null) Conn.NoPc else Conn.Starting) }
        }
    }

    // --- Conexión ---------------------------------------------------------------------

    /** Mientras la app está delante: conecta, sincroniza y mira cada 15 s si hay cambios en el PC. */
    fun startPolling() {
        if (pollJob?.isActive == true) return
        pollJob = scope.launch {
            var lastRev = -1L
            while (isActive) {
                val rev = check()
                if (rev != null && rev != lastRev) {
                    lastRev = rev
                    syncNow()
                }
                delay(if (_state.value.conn == Conn.Online) 15_000 else 30_000)
            }
        }
    }

    fun stopPolling() {
        pollJob?.cancel()
        pollJob = null
    }

    /** Devuelve la revisión del PC, o null si no está o este móvil no está vinculado. */
    private suspend fun check(): Long? {
        val t = token
        var pc = savedPc()
        if (pc == null || t == null) {
            _state.update { it.copy(conn = Conn.NoPc) }
            return null
        }
        if (_state.value.conn != Conn.Online) _state.update { it.copy(conn = Conn.Searching) }
        var hello = runCatching { api.hello(pc!!, t) }.getOrNull()
        if (hello == null) {
            // ¿Ha cambiado de IP? Se busca por difusión el PC con el mismo nombre.
            val found = Discovery.find(context, 1800)
            val same = found.firstOrNull { it.name == pc!!.name } ?: found.singleOrNull()
            if (same != null) {
                hello = runCatching { api.hello(same, t) }.getOrNull()
                if (hello != null) {
                    pc = same.copy(name = hello.name)
                    savePc(pc)
                }
            }
        }
        return when {
            hello == null -> {
                _state.update { it.copy(conn = Conn.Offline, pc = pc) }
                null
            }
            !hello.paired -> {
                _state.update { it.copy(conn = Conn.Unpaired, pc = pc) }
                null
            }
            else -> {
                _state.update { it.copy(conn = Conn.Online, pc = pc) }
                hello.rev
            }
        }
    }

    fun refresh() {
        scope.launch { if (check() != null) syncNow() }
    }

    suspend fun discover(): List<PcAddress> = Discovery.find(context)

    suspend fun probe(host: String): PcAddress? {
        val (h, p) = host.trim().split(":").let { it[0] to (it.getOrNull(1)?.toIntOrNull() ?: Discovery.HTTP_PORT) }
        val pc = PcAddress(h, p, h)
        return runCatching { api.hello(pc, null) }.getOrNull()?.let { pc.copy(name = it.name) }
    }

    suspend fun requestCode(pc: PcAddress) = api.pairStart(pc, deviceName)

    suspend fun pair(pc: PcAddress, code: String) {
        val r = api.pair(pc, code, deviceName)
        savePc(pc.copy(name = r.name))
        prefs.edit().putString("token", r.token).apply()
        _state.update { it.copy(pc = pc.copy(name = r.name), conn = Conn.Online) }
        syncNow()
    }

    fun unpair() {
        prefs.edit().remove("token").apply()
        _state.update { it.copy(conn = Conn.NoPc) }
    }

    // --- URLs y archivos ----------------------------------------------------------------

    private fun url(path: String): String? {
        val pc = _state.value.pc ?: return null
        val t = token ?: return null
        val sep = if (path.contains('?')) '&' else '?'
        return "${api.base(pc)}$path${sep}t=$t"
    }

    fun thumbFile(id: String) = File(thumbs, "$id.jpg")

    fun fullFile(id: String, v: Variant = Variant.JPG, ext: String = ".jpg") = when (v) {
        Variant.JPG -> File(full, "$id.jpg")
        Variant.SDR -> File(full, "$id-sdr.jpg")
        Variant.ORIGINAL -> File(full, "$id-orig$ext")
    }

    private fun coverFile(path: String): File {
        // /cover/123-hero.jpg?v=456 → covers/123-hero_456.jpg
        val name = path.substringAfter("/cover/").substringBefore('?')
        val v = path.substringAfter("v=", "0")
        return File(covers, name.substringBeforeLast('.') + "_" + v + "." + name.substringAfterLast('.'))
    }

    /** Lo que Coil tiene que cargar: el archivo si ya está en el móvil, si no la URL del PC. */
    fun thumbModel(id: String): Any? = thumbFile(id).takeIf { it.exists() } ?: url("/thumb/$id")

    fun fullModel(id: String): Any? = fullFile(id).takeIf { it.exists() } ?: url("/full/$id")

    fun coverModel(path: String?): Any? = path?.let { p -> coverFile(p).takeIf { it.exists() } ?: url(p) }

    fun hasFull(id: String) = fullFile(id).exists()

    /** Descarga (si hace falta) la versión pedida y devuelve el archivo. */
    suspend fun ensure(shot: Shot, v: Variant): File {
        val f = fullFile(shot.id, v, shot.orig?.ext ?: ".jpg")
        if (f.exists()) return f
        val u = url("/${v.path}/${shot.id}") ?: throw IllegalStateException("Sin conexión con el PC")
        if (_state.value.conn != Conn.Online) throw IllegalStateException("Sin conexión con el PC")
        api.download(u, f)
        bumpFiles()
        return f
    }

    private fun bumpFiles() = _state.update { it.copy(filesRev = it.filesRev + 1) }

    // --- Sincronizar --------------------------------------------------------------------

    fun syncNow() {
        if (syncJob?.isActive == true) return
        syncJob = scope.launch { syncMutex.withLock { runCatching { sync() }.onFailure { e -> fail(e) } } }
    }

    private fun fail(e: Throwable) {
        if (e is ApiException && e.code == 401) _state.update { it.copy(conn = Conn.Unpaired, sync = null) }
        else _state.update { it.copy(sync = null, message = e.message) }
    }

    private suspend fun sync() {
        val pc = _state.value.pc ?: return
        val t = token ?: return
        _state.update { it.copy(sync = SyncProgress("Actualizando biblioteca", 0, 0)) }
        val fresh = api.library(pc, t)
        val merged = merge(_state.value.library, fresh)
        withContext(Dispatchers.IO) {
            root.mkdirs()
            val tmp = File(root, "library.json.tmp")
            tmp.writeText(json.encodeToString(Library.serializer(), merged))
            tmp.renameTo(libFile)
        }
        _state.update { it.copy(library = merged) }

        // Portadas y miniaturas: todo, para que sin conexión la galería esté completa.
        val coverPaths = merged.games.flatMap { listOfNotNull(it.cover, it.hero, it.logo, it.header) }
        val jobs = coverPaths.mapNotNull { p -> coverFile(p).takeIf { !it.exists() }?.let { f -> p to f } } +
            merged.items.mapNotNull { s -> thumbFile(s.id).takeIf { !it.exists() }?.let { f -> "/thumb/${s.id}" to f } }
        fetchAll(jobs, "Guardando miniaturas")

        if (autoFull) {
            val fulls = merged.items.mapNotNull { s -> fullFile(s.id).takeIf { !it.exists() }?.let { f -> "/full/${s.id}" to f } }
            fetchAll(fulls, "Guardando imágenes completas")
        }
        cleanup(merged)
        _state.update { it.copy(sync = null) }
    }

    private suspend fun fetchAll(jobs: List<Pair<String, File>>, label: String) {
        if (jobs.isEmpty()) return
        var done = 0
        val gate = Semaphore(4)
        val lock = Mutex()
        _state.update { it.copy(sync = SyncProgress(label, 0, jobs.size)) }
        kotlinx.coroutines.coroutineScope {
            for ((path, file) in jobs) {
                launch(Dispatchers.IO) {
                    gate.withPermit {
                        val u = url(path) ?: return@withPermit
                        runCatching { api.download(u, file) }
                        lock.withLock {
                            done++
                            if (done % 8 == 0 || done == jobs.size) {
                                _state.update { it.copy(sync = SyncProgress(label, done, jobs.size), filesRev = it.filesRev + 1) }
                            }
                        }
                    }
                }
            }
        }
    }

    /** Lo que el PC ya no tiene pero está guardado entero en el móvil se queda en la galería. */
    private fun merge(old: Library?, fresh: Library): Library {
        if (old == null) return fresh
        val ids = fresh.items.mapTo(HashSet()) { it.id }
        val kept = old.items.filter { it.id !in ids && hasFull(it.id) }
        if (kept.isEmpty()) return fresh
        val gameIds = fresh.games.mapTo(HashSet()) { it.appId }
        val extraGames = old.games.filter { g -> g.appId !in gameIds && kept.any { it.appId == g.appId } }
        val items = (fresh.items + kept).sortedByDescending { it.date }
        val games = (fresh.games + extraGames).map { g -> g.copy(count = items.count { it.appId == g.appId }) }
        return fresh.copy(items = items, games = games)
    }

    private suspend fun cleanup(lib: Library) = withContext(Dispatchers.IO) {
        val ids = lib.items.mapTo(HashSet()) { it.id }
        thumbs.listFiles()?.forEach { if (it.nameWithoutExtension !in ids) it.delete() }
        full.listFiles()?.forEach { f -> if (f.name.substringBefore('.').substringBefore('-') !in ids) f.delete() }
        val coverNames = lib.games.flatMap { listOfNotNull(it.cover, it.hero, it.logo, it.header) }.mapTo(HashSet()) { coverFile(it).name }
        covers.listFiles()?.forEach { if (it.name !in coverNames) it.delete() }
    }

    /** Descarga a resolución completa todas las capturas de un juego (o de todos). */
    fun keepOffline(appId: String?) {
        scope.launch {
            val lib = _state.value.library ?: return@launch
            val list = lib.items.filter { appId == null || it.appId == appId }
            val jobs = list.mapNotNull { s -> fullFile(s.id).takeIf { !it.exists() }?.let { f -> "/full/${s.id}" to f } }
            syncMutex.withLock { runCatching { fetchAll(jobs, "Guardando sin conexión") } }
            _state.update { it.copy(sync = null) }
        }
    }

    fun storageUsed(): Long = listOf(thumbs, full, covers).sumOf { d -> d.listFiles()?.sumOf { it.length() } ?: 0L }

    fun clearFull() {
        scope.launch(Dispatchers.IO) {
            full.listFiles()?.forEach { it.delete() }
            bumpFiles()
        }
    }

    // --- Favoritos ----------------------------------------------------------------------

    suspend fun toggleFavorite(id: String): Boolean {
        val pc = _state.value.pc ?: throw IllegalStateException("Sin conexión con el PC")
        val on = api.toggleFavorite(pc, token ?: throw IllegalStateException("No vinculado"), id)
        _state.update { s ->
            val lib = s.library ?: return@update s
            val favs = if (on) (lib.favorites + id).distinct() else lib.favorites - id
            s.copy(library = lib.copy(favorites = favs))
        }
        return on
    }

    fun consumeMessage() = _state.update { it.copy(message = null) }
    fun say(msg: String) = _state.update { it.copy(message = msg) }

    // --- Exportar y compartir -----------------------------------------------------------

    private val nameFmt = SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.US)

    fun niceName(shot: Shot, v: Variant): String {
        val game = _state.value.library?.games?.firstOrNull { it.appId == shot.appId }?.name ?: "Steam"
        val clean = game.replace(Regex("[\\\\/:*?\"<>|]"), "").trim().ifEmpty { "Steam" }
        val ext = if (v == Variant.ORIGINAL) shot.orig?.ext ?: ".jpg" else ".jpg"
        val tag = if (v == Variant.SDR) " SDR" else if (v == Variant.ORIGINAL && shot.hdr) " HDR" else ""
        return "$clean ${nameFmt.format(Date(shot.date))}$tag$ext"
    }

    fun gameName(appId: String) = _state.value.library?.games?.firstOrNull { it.appId == appId }?.name ?: "Steam"

    private fun mimeOf(name: String) = when (name.substringAfterLast('.').lowercase()) {
        "png" -> "image/png"
        "avif" -> "image/avif"
        "jxr" -> "image/vnd.ms-photo"
        "webp" -> "image/webp"
        else -> "image/jpeg"
    }

    /** Guarda en la galería del móvil: Imágenes/MajinGallery/<juego>. */
    suspend fun export(shots: List<Shot>, v: Variant): Int = withContext(Dispatchers.IO) {
        var n = 0
        for (s in shots) {
            val variant = if (v != Variant.JPG && !s.hdr && v == Variant.SDR) Variant.JPG else v
            val src = ensure(s, variant)
            val name = niceName(s, variant)
            val game = gameName(s.appId).replace(Regex("[\\\\/:*?\"<>|]"), "").trim()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, name)
                    put(MediaStore.Images.Media.MIME_TYPE, mimeOf(name))
                    put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/MajinGallery/$game")
                    put(MediaStore.Images.Media.DATE_TAKEN, s.date)
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: continue
                resolver.openOutputStream(uri)?.use { out -> src.inputStream().use { it.copyTo(out) } }
                values.clear()
                values.put(MediaStore.Images.Media.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            } else {
                @Suppress("DEPRECATION")
                val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "MajinGallery/$game")
                dir.mkdirs()
                val out = File(dir, name)
                src.copyTo(out, overwrite = true)
                android.media.MediaScannerConnection.scanFile(context, arrayOf(out.path), null, null)
            }
            n++
        }
        n
    }

    /** Prepara el Intent para compartir en otra app (WhatsApp, Discord, Telegram...). */
    suspend fun shareIntent(shots: List<Shot>, v: Variant): Intent = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "share").apply { deleteRecursively(); mkdirs() }
        val uris = ArrayList<Uri>()
        for (s in shots) {
            val variant = if (v == Variant.SDR && !s.hdr) Variant.JPG else v
            val src = ensure(s, variant)
            val f = File(dir, niceName(s, variant))
            src.copyTo(f, overwrite = true)
            uris += FileProvider.getUriForFile(context, "${context.packageName}.files", f)
        }
        val mime = if (v == Variant.ORIGINAL) "image/*" else "image/jpeg"
        val send = if (uris.size == 1) {
            Intent(Intent.ACTION_SEND).apply { putExtra(Intent.EXTRA_STREAM, uris[0]) }
        } else {
            Intent(Intent.ACTION_SEND_MULTIPLE).apply { putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris) }
        }
        send.type = mime
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = android.content.ClipData.newRawUri(null, uris[0]).apply { uris.drop(1).forEach { addItem(android.content.ClipData.Item(it)) } }
        Intent.createChooser(send, if (uris.size == 1) "Compartir captura" else "Compartir ${uris.size} capturas")
    }
}
