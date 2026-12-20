package com.majingallery.mobile.data

import kotlinx.serialization.Serializable

@Serializable
data class Library(
    val rev: Long = 0,
    val host: String = "",
    val version: String? = null,
    val games: List<Game> = emptyList(),
    val items: List<Shot> = emptyList(),
    val favorites: List<String> = emptyList(),
    val albums: List<Album> = emptyList(),
    val notes: Map<String, String> = emptyMap(),
)

@Serializable
data class Game(
    val appId: String,
    val name: String,
    val count: Int,
    val hdr: Int = 0,
    val last: Long = 0,
    val cover: String? = null,
    val hero: String? = null,
    val logo: String? = null,
    val header: String? = null,
)

@Serializable
data class Original(val ext: String, val size: Long = 0, val format: String? = null)

@Serializable
data class Shot(
    val id: String,
    val appId: String,
    val date: Long,
    val width: Int? = null,
    val height: Int? = null,
    val size: Long = 0,
    val caption: String? = null,
    val hdr: Boolean = false,
    val orig: Original? = null,
)

@Serializable
data class Album(val id: String, val name: String, val items: List<String>, val updated: Long = 0)

@Serializable
data class Hello(val app: String, val name: String, val version: String? = null, val api: Int = 1, val paired: Boolean = false, val rev: Long = 0)

@Serializable
data class PairResult(val token: String, val name: String)

/** Un PC encontrado en la red (por difusión o escrito a mano). */
data class PcAddress(val host: String, val port: Int, val name: String)

/** Qué versión de la imagen se exporta o comparte. */
enum class Variant(val path: String, val label: String, val hint: String) {
    JPG("full", "JPG de Steam", "La que entiende cualquier app"),
    SDR("sdr", "SDR mejorada", "Convertida desde el original HDR, con más color y contraste"),
    ORIGINAL("orig", "Original HDR", "El archivo tal cual (AVIF o PNG)"),
}
