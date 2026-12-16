package com.kavach.core.db

import java.security.SecureRandom

/**
 * Generates RFC 9562 UUIDv7 identifiers using wall-clock milliseconds and CSPRNG random bits.
 */
object UuidV7Generator {
  private val random = SecureRandom()

  fun generate(nowWallMs: Long = System.currentTimeMillis()): String {
    val bytes = ByteArray(16)
    random.nextBytes(bytes)

    val ts = nowWallMs.coerceAtLeast(0L)
    bytes[0] = ((ts ushr 40) and 0xFF).toByte()
    bytes[1] = ((ts ushr 32) and 0xFF).toByte()
    bytes[2] = ((ts ushr 24) and 0xFF).toByte()
    bytes[3] = ((ts ushr 16) and 0xFF).toByte()
    bytes[4] = ((ts ushr 8) and 0xFF).toByte()
    bytes[5] = (ts and 0xFF).toByte()

    // Version 7
    bytes[6] = ((bytes[6].toInt() and 0x0F) or 0x70).toByte()
    // RFC 4122/9562 variant 10xx
    bytes[8] = ((bytes[8].toInt() and 0x3F) or 0x80).toByte()

    val hex = bytes.joinToString("") { "%02x".format(it) }
    return "${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20, 32)}"
  }
}
