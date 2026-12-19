package com.majingallery.mobile.data

import android.content.Context
import android.net.wifi.WifiManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException

/**
 * Busca el PC en la red local: manda "MAJINGALLERY_DISCOVER" por difusión al puerto 47822
 * y el PC responde con su nombre y el puerto de la API.
 */
object Discovery {
    const val PORT = 47822
    const val HTTP_PORT = 47821
    private const val MSG = "MAJINGALLERY_DISCOVER"

    suspend fun find(context: Context, timeoutMs: Int = 2500): List<PcAddress> = withContext(Dispatchers.IO) {
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        val lock = wifi.createMulticastLock("majingallery").apply { setReferenceCounted(false) }
        val found = linkedMapOf<String, PcAddress>()
        try {
            lock.acquire()
            DatagramSocket().use { socket ->
                socket.broadcast = true
                socket.soTimeout = 400
                val data = MSG.toByteArray()
                val targets = broadcastAddresses() + InetAddress.getByName("255.255.255.255")
                val deadline = System.currentTimeMillis() + timeoutMs
                var nextSend = 0L
                val buf = ByteArray(1024)
                while (System.currentTimeMillis() < deadline) {
                    if (System.currentTimeMillis() >= nextSend) {
                        for (t in targets) runCatching { socket.send(DatagramPacket(data, data.size, t, PORT)) }
                        nextSend = System.currentTimeMillis() + 800
                    }
                    try {
                        val p = DatagramPacket(buf, buf.size)
                        socket.receive(p)
                        val o = json.parseToJsonElement(String(p.data, 0, p.length)).jsonObject
                        if (o["app"]?.jsonPrimitive?.content != "MajinGallery") continue
                        val host = p.address.hostAddress ?: continue
                        found[host] = PcAddress(host, o["port"]?.jsonPrimitive?.int ?: HTTP_PORT, o["name"]?.jsonPrimitive?.content ?: host)
                    } catch (_: SocketTimeoutException) {
                    } catch (_: Exception) {
                    }
                }
            }
        } catch (_: Exception) {
        } finally {
            runCatching { lock.release() }
        }
        found.values.toList()
    }

    private fun broadcastAddresses(): List<InetAddress> = runCatching {
        NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { it.interfaceAddresses }
            .mapNotNull { it.broadcast }
    }.getOrDefault(emptyList())
}
