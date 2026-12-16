package com.kavach.core.auth

import android.content.Context
import com.kavach.core.db.FieldCipher
import com.kavach.core.db.KeystoreFieldCipher

data class StoredAuthSession(
  val baseUrl: String,
  val accessToken: String,
  val refreshToken: String,
  val expiresAtEpochMs: Long,
  val userId: String,
  val role: String,
  val deviceId: String,
  val serverClockSkewMs: Long = 0L,
  val lastSyncError: String? = null
)

/**
 * Safe session summary exposed to React Native JS.
 * Strictly excludes accessToken and refreshToken per ADR-0010.
 */
data class PublicSessionStatus(
  val authenticated: Boolean,
  val userId: String?,
  val role: String?,
  val deviceId: String?,
  val baseUrl: String?,
  val serverClockSkewMs: Long,
  val lastSyncWallMs: Long?,
  val pendingOutboxCount: Long,
  val lastSyncError: String?
)

interface TokenStorageBackend {
  fun readEncrypted(key: String): String?
  fun writeEncrypted(key: String, value: String)
  fun delete(key: String)
}

class SharedPrefsTokenBackend(context: Context) : TokenStorageBackend {
  private val prefs = context.applicationContext.getSharedPreferences(
    PREFS_NAME,
    Context.MODE_PRIVATE
  )

  override fun readEncrypted(key: String): String? = prefs.getString(key, null)

  override fun writeEncrypted(key: String, value: String) {
    prefs.edit().putString(key, value).apply()
  }

  override fun delete(key: String) {
    prefs.edit().remove(key).apply()
  }

  companion object {
    private const val PREFS_NAME = "kavach_native_auth_store"
  }
}

/**
 * Android Keystore-backed native token store (ADR-0010).
 * Tokens remain encrypted at rest in native storage and never cross the JS bridge.
 */
class NativeTokenStore(
  private val backend: TokenStorageBackend,
  private val cipher: FieldCipher
) {
  constructor(context: Context) : this(
    SharedPrefsTokenBackend(context),
    KeystoreFieldCipher(KEY_ALIAS)
  )

  private val lock = Any()

  fun saveSession(session: StoredAuthSession) {
    synchronized(lock) {
      val serialized = serializeSession(session)
      backend.writeEncrypted(SESSION_KEY, cipher.encrypt(serialized))
      backend.writeEncrypted(BASE_URL_KEY, cipher.encrypt(session.baseUrl))
    }
  }

  fun getSession(): StoredAuthSession? {
    synchronized(lock) {
      val encrypted = backend.readEncrypted(SESSION_KEY) ?: return null
      return try {
        deserializeSession(cipher.decrypt(encrypted))
      } catch (_: Throwable) {
        null
      }
    }
  }

  fun setBaseUrl(baseUrl: String) {
    synchronized(lock) {
      val normalized = baseUrl.trim().trimEnd('/')
      backend.writeEncrypted(BASE_URL_KEY, cipher.encrypt(normalized))
      val existing = getSession()
      if (existing != null) {
        saveSession(existing.copy(baseUrl = normalized))
      }
    }
  }

  fun getBaseUrl(): String? {
    synchronized(lock) {
      val existing = getSession()
      if (existing != null) return existing.baseUrl
      val encrypted = backend.readEncrypted(BASE_URL_KEY) ?: return null
      return try {
        cipher.decrypt(encrypted)
      } catch (_: Throwable) {
        null
      }
    }
  }

  fun updateClockSkew(skewMs: Long) {
    synchronized(lock) {
      val existing = getSession() ?: return
      saveSession(existing.copy(serverClockSkewMs = skewMs))
    }
  }

  fun updateLastSyncError(errorCode: String?) {
    synchronized(lock) {
      val existing = getSession()
      if (existing != null) {
        saveSession(existing.copy(lastSyncError = errorCode))
      }
      if (errorCode != null) {
        backend.writeEncrypted(LAST_ERROR_KEY, cipher.encrypt(errorCode))
      } else {
        backend.delete(LAST_ERROR_KEY)
      }
    }
  }

  fun getLastSyncError(): String? {
    synchronized(lock) {
      val existing = getSession()
      if (existing?.lastSyncError != null) return existing.lastSyncError
      val encrypted = backend.readEncrypted(LAST_ERROR_KEY) ?: return null
      return try {
        cipher.decrypt(encrypted)
      } catch (_: Throwable) {
        null
      }
    }
  }

  fun clearSession(reasonError: String? = null) {
    synchronized(lock) {
      backend.delete(SESSION_KEY)
      if (reasonError != null) {
        backend.writeEncrypted(LAST_ERROR_KEY, cipher.encrypt(reasonError))
      } else {
        backend.delete(LAST_ERROR_KEY)
      }
    }
  }

  fun getPublicStatus(lastSyncWallMs: Long?, pendingOutboxCount: Long): PublicSessionStatus {
    synchronized(lock) {
      val session = getSession()
      return PublicSessionStatus(
        authenticated = session != null,
        userId = session?.userId,
        role = session?.role,
        deviceId = session?.deviceId,
        baseUrl = session?.baseUrl ?: getBaseUrl(),
        serverClockSkewMs = session?.serverClockSkewMs ?: 0L,
        lastSyncWallMs = lastSyncWallMs,
        pendingOutboxCount = pendingOutboxCount,
        lastSyncError = session?.lastSyncError ?: getLastSyncError()
      )
    }
  }

  companion object {
    private const val KEY_ALIAS = "kavach_token_aes_gcm_v1"
    private const val SESSION_KEY = "auth_session_enc"
    private const val BASE_URL_KEY = "api_base_url_enc"
    private const val LAST_ERROR_KEY = "last_sync_error_enc"

    private fun serializeSession(s: StoredAuthSession): String {
      return listOf(
        s.baseUrl,
        s.accessToken,
        s.refreshToken,
        s.expiresAtEpochMs.toString(),
        s.userId,
        s.role,
        s.deviceId,
        s.serverClockSkewMs.toString(),
        s.lastSyncError ?: ""
      ).joinToString("\n") { it.replace("\n", " ") }
    }

    private fun deserializeSession(raw: String): StoredAuthSession? {
      val lines = raw.split('\n')
      if (lines.size < 8) return null
      return StoredAuthSession(
        baseUrl = lines[0],
        accessToken = lines[1],
        refreshToken = lines[2],
        expiresAtEpochMs = lines[3].toLongOrNull() ?: return null,
        userId = lines[4],
        role = lines[5],
        deviceId = lines[6],
        serverClockSkewMs = lines[7].toLongOrNull() ?: 0L,
        lastSyncError = lines.getOrNull(8)?.ifBlank { null }
      )
    }
  }
}
