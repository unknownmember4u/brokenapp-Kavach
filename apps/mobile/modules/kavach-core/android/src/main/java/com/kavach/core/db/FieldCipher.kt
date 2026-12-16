package com.kavach.core.db

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Field-level encryption abstraction (ADR-0005).
 */
interface FieldCipher {
  val algorithmName: String
  fun encrypt(plaintext: String): String
  fun decrypt(encodedCiphertext: String): String
}

/**
 * Pure JVM + Android AES-256-GCM cipher helper.
 * Output format: "v1:<base64(iv12 || ciphertext_with_128bit_tag)>"
 */
class AesGcmCipherCore(
  private val keyProvider: () -> SecretKey,
  private val random: SecureRandom = SecureRandom()
) : FieldCipher {
  override val algorithmName: String = "AES-256-GCM"

  override fun encrypt(plaintext: String): String {
    val iv = ByteArray(IV_LENGTH_BYTES)
    random.nextBytes(iv)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, keyProvider(), GCMParameterSpec(TAG_LENGTH_BITS, iv))
    val ciphertext = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
    val combined = ByteArray(iv.size + ciphertext.size)
    System.arraycopy(iv, 0, combined, 0, iv.size)
    System.arraycopy(ciphertext, 0, combined, iv.size, ciphertext.size)
    return PREFIX + Base64.getEncoder().encodeToString(combined)
  }

  override fun decrypt(encodedCiphertext: String): String {
    require(encodedCiphertext.startsWith(PREFIX)) { "Unsupported ciphertext version prefix" }
    val raw = Base64.getDecoder().decode(encodedCiphertext.removePrefix(PREFIX))
    require(raw.size > IV_LENGTH_BYTES) { "Ciphertext payload is truncated" }
    val iv = raw.copyOfRange(0, IV_LENGTH_BYTES)
    val ciphertext = raw.copyOfRange(IV_LENGTH_BYTES, raw.size)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, keyProvider(), GCMParameterSpec(TAG_LENGTH_BITS, iv))
    return String(cipher.doFinal(ciphertext), Charsets.UTF_8)
  }

  companion object {
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_LENGTH_BYTES = 12
    private const val TAG_LENGTH_BITS = 128
    private const val PREFIX = "v1:"
  }
}

/**
 * AndroidKeyStore-backed field cipher for sensitive SQLite columns (contact phone, SMS body, addresses).
 * Keys never leave the hardware-backed Keystore boundary.
 */
class KeystoreFieldCipher(
  private val keyAlias: String = DEFAULT_KEY_ALIAS
) : FieldCipher {
  private val core = AesGcmCipherCore(keyProvider = { getOrCreateSecretKey() })

  override val algorithmName: String = "AndroidKeyStore-AES-256-GCM"

  override fun encrypt(plaintext: String): String = core.encrypt(plaintext)

  override fun decrypt(encodedCiphertext: String): String = core.decrypt(encodedCiphertext)

  private fun getOrCreateSecretKey(): SecretKey {
    val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existing = keyStore.getKey(keyAlias, null) as? SecretKey
    if (existing != null) {
      return existing
    }

    val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    val spec = KeyGenParameterSpec.Builder(
      keyAlias,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .setRandomizedEncryptionRequired(false) // IV generated per encrypt() via SecureRandom
      .build()
    keyGenerator.init(spec)
    return keyGenerator.generateKey()
  }

  companion object {
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    const val DEFAULT_KEY_ALIAS = "kavach_field_aes_gcm_v1"
  }
}
