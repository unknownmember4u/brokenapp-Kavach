package com.kavach.core.db

import javax.crypto.KeyGenerator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class AesGcmCipherCoreTest {
  @Test
  fun encryptsAndDecryptsSensitiveFieldsWithUniqueIvs() {
    val keyGen = KeyGenerator.getInstance("AES").apply { init(256) }
    val key = keyGen.generateKey()
    val cipher = AesGcmCipherCore(keyProvider = { key })

    val plaintext = "{\"phone\":\"+919876543210\",\"label\":\"घर\"}"
    val c1 = cipher.encrypt(plaintext)
    val c2 = cipher.encrypt(plaintext)

    assertNotEquals(plaintext, c1)
    assertNotEquals(c1, c2)
    assertEquals(plaintext, cipher.decrypt(c1))
    assertEquals(plaintext, cipher.decrypt(c2))
  }
}
