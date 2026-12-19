package com.majingallery.mobile.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(val code: Int, message: String) : IOException(message)

val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

/** Cliente de la API del PC (electron/lib/phone.js). */
class Api(val client: OkHttpClient) {
    companion object {
        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(3, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    private val quick = client.newBuilder().connectTimeout(1500, TimeUnit.MILLISECONDS).readTimeout(3, TimeUnit.SECONDS).build()

    fun base(pc: PcAddress) = "http://${pc.host}:${pc.port}"

    suspend fun hello(pc: PcAddress, token: String?): Hello = withContext(Dispatchers.IO) {
        val req = Request.Builder().url("${base(pc)}/api/hello").apply { if (token != null) header("Authorization", "Bearer $token") }.build()
        quick.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw ApiException(res.code, "El PC respondió ${res.code}")
            json.decodeFromString<Hello>(res.body!!.string())
        }
    }

    suspend fun library(pc: PcAddress, token: String): Library = withContext(Dispatchers.IO) {
        val req = Request.Builder().url("${base(pc)}/api/library").header("Authorization", "Bearer $token").build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw ApiException(res.code, errorOf(res.body?.string(), res.code))
            json.decodeFromString<Library>(res.body!!.string())
        }
    }

    suspend fun pairStart(pc: PcAddress, device: String) = post(pc, "/api/pair/start", mapOf("device" to device))

    suspend fun pair(pc: PcAddress, code: String, device: String): PairResult {
        val body = post(pc, "/api/pair", mapOf("code" to code, "device" to device))
        return json.decodeFromString(body)
    }

    suspend fun toggleFavorite(pc: PcAddress, token: String, id: String): Boolean {
        val body = post(pc, "/api/favorite/$id", emptyMap(), token)
        return json.parseToJsonElement(body).jsonObject["favorite"]?.jsonPrimitive?.content == "true"
    }

    private suspend fun post(pc: PcAddress, path: String, fields: Map<String, String>, token: String? = null): String = withContext(Dispatchers.IO) {
        val payload = buildJsonObject { fields.forEach { (k, v) -> put(k, v) } }.toString()
        val req = Request.Builder().url(base(pc) + path)
            .post(payload.toRequestBody("application/json".toMediaType()))
            .apply { if (token != null) header("Authorization", "Bearer $token") }
            .build()
        client.newCall(req).execute().use { res ->
            val text = res.body?.string().orEmpty()
            if (!res.isSuccessful) throw ApiException(res.code, errorOf(text, res.code))
            text
        }
    }

    /** Descarga a un archivo temporal y lo mueve al final: nunca deja medias imágenes. */
    suspend fun download(url: String, dest: File): File = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url).build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw ApiException(res.code, errorOf(res.body?.string(), res.code))
            dest.parentFile?.mkdirs()
            val tmp = File(dest.parentFile, dest.name + ".part")
            tmp.outputStream().use { out -> res.body!!.byteStream().copyTo(out) }
            if (!tmp.renameTo(dest)) {
                tmp.copyTo(dest, overwrite = true)
                tmp.delete()
            }
            dest
        }
    }

    private fun errorOf(text: String?, code: Int): String = try {
        json.parseToJsonElement(text ?: "").jsonObject["error"]?.jsonPrimitive?.content ?: "Error $code"
    } catch (_: Exception) {
        "Error $code"
    }
}
