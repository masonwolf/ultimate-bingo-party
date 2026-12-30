package party.ultimatebingo.caller.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import party.ultimatebingo.caller.BuildConfig
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class TokenStore(context: Context) {
    private val prefs = context.getSharedPreferences("bingo_studio_caller_prefs", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }

    @Volatile
    private var memoryOnlyToken: String? = null

    fun getToken(): String? {
        memoryOnlyToken?.takeIf { it.isNotBlank() }?.let { return it }
        val raw = prefs.getString(KEY_TOKEN, null)?.takeIf { it.isNotBlank() } ?: return null
        return if (raw.startsWith(ENC_PREFIX)) {
            runCatching { decrypt(raw) }.getOrNull()?.takeIf { it.isNotBlank() }
        } else {
            // Legacy plaintext token: transparently re-encrypt on read
            saveToken(raw)
            raw
        }
    }

    fun saveToken(token: String) {
        if (token.isBlank()) {
            clearToken()
            return
        }
        memoryOnlyToken = null
        runCatching { encrypt(token) }.onSuccess { encrypted ->
            prefs.edit().putString(KEY_TOKEN, encrypted).apply()
        }
    }

    /** Stores a guest token in memory only so reopening the app returns to the logged-out view. */
    fun saveGuestToken(token: String) {
        prefs.edit().remove(KEY_TOKEN).apply()
        memoryOnlyToken = token.takeIf { it.isNotBlank() }
    }

    fun clearToken() {
        memoryOnlyToken = null
        prefs.edit().remove(KEY_TOKEN).apply()
    }

    private fun getOrCreateSecretKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing
        val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGen.init(spec)
        return keyGen.generateKey()
    }

    private fun encrypt(plainText: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateSecretKey())
        val iv = cipher.iv
        val ciphertext = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))
        val combined = ByteArray(iv.size + ciphertext.size)
        System.arraycopy(iv, 0, combined, 0, iv.size)
        System.arraycopy(ciphertext, 0, combined, iv.size, ciphertext.size)
        return ENC_PREFIX + Base64.encodeToString(combined, Base64.NO_WRAP)
    }

    private fun decrypt(encoded: String): String? {
        val combined = Base64.decode(encoded.removePrefix(ENC_PREFIX), Base64.NO_WRAP)
        if (combined.size <= GCM_IV_LENGTH) return null
        val iv = combined.copyOfRange(0, GCM_IV_LENGTH)
        val ciphertext = combined.copyOfRange(GCM_IV_LENGTH, combined.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
        return String(cipher.doFinal(ciphertext), Charsets.UTF_8)
    }

    fun saveLocalDraws(libraryId: Int, drawnKeys: List<String>) {
        prefs.edit().putString("$KEY_DRAWS_PREFIX$libraryId", json.encodeToString(drawnKeys)).apply()
    }

    fun loadLocalDraws(libraryId: Int): List<String> {
        val raw = prefs.getString("$KEY_DRAWS_PREFIX$libraryId", null) ?: return emptyList()
        return runCatching { json.decodeFromString<List<String>>(raw) }.getOrDefault(emptyList())
    }

    fun saveLastCrash(trace: String) {
        prefs.edit().putString(KEY_LAST_CRASH, trace.take(3000)).commit()
    }

    fun consumeLastCrash(): String? {
        val raw = prefs.getString(KEY_LAST_CRASH, null)
        if (raw != null) prefs.edit().remove(KEY_LAST_CRASH).apply()
        return raw
    }

    fun getHostPlayerName(): String = prefs.getString(KEY_HOST_PLAYER_NAME, "").orEmpty()

    fun saveHostPlayerName(name: String) {
        prefs.edit().putString(KEY_HOST_PLAYER_NAME, name).apply()
    }

    fun getShowCallColumn(): Boolean = prefs.getBoolean(KEY_SHOW_CALL_COLUMN, true)

    fun saveShowCallColumn(show: Boolean) {
        prefs.edit().putBoolean(KEY_SHOW_CALL_COLUMN, show).apply()
    }

    fun getWaitToShowCallColumn(): Boolean = prefs.getBoolean(KEY_WAIT_SHOW_CALL_COLUMN, false)

    fun saveWaitToShowCallColumn(wait: Boolean) {
        prefs.edit().putBoolean(KEY_WAIT_SHOW_CALL_COLUMN, wait).apply()
    }

    fun getShowCallLabel(): Boolean = prefs.getBoolean(KEY_SHOW_CALL_LABEL, true)

    fun saveShowCallLabel(show: Boolean) {
        prefs.edit().putBoolean(KEY_SHOW_CALL_LABEL, show).apply()
    }

    fun getWaitToShowCallLabel(): Boolean = prefs.getBoolean(KEY_WAIT_SHOW_CALL_LABEL, false)

    fun saveWaitToShowCallLabel(wait: Boolean) {
        prefs.edit().putBoolean(KEY_WAIT_SHOW_CALL_LABEL, wait).apply()
    }

    fun getCustomServerUrl(): String = prefs.getString(KEY_CUSTOM_SERVER_URL, "").orEmpty()

    fun saveCustomServerUrl(rawUrl: String): String {
        val normalized = normalizeServerUrl(rawUrl)
        prefs.edit().putString(KEY_CUSTOM_SERVER_URL, normalized).apply()
        return normalized
    }

    fun getCustomCastAppId(): String = prefs.getString(KEY_CUSTOM_CAST_APP_ID, "").orEmpty()

    fun saveCustomCastAppId(rawId: String): String {
        val clean = rawId.trim().uppercase()
        prefs.edit().putString(KEY_CUSTOM_CAST_APP_ID, clean).apply()
        return clean
    }

    fun getEffectivePlayBaseUrl(): String {
        if (BuildConfig.ALLOW_CUSTOM_SERVER) {
            val saved = getCustomServerUrl().trimEnd('/')
            if (saved.isNotEmpty()) return saved
        }
        return BuildConfig.PLAY_BASE_URL.trimEnd('/')
    }

    fun getEffectiveApiBaseUrl(): String {
        val base = getEffectivePlayBaseUrl()
        if (base.isNotEmpty()) return "$base/api/v1"
        return BuildConfig.API_BASE_URL.trimEnd('/')
    }

    fun getEffectiveCastAppId(): String {
        if (BuildConfig.ALLOW_CUSTOM_SERVER) {
            val saved = getCustomCastAppId().trim()
            if (saved.isNotEmpty()) return saved
        }
        return BuildConfig.CAST_APP_ID.trim()
    }

    companion object {
        fun normalizeServerUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            if (trimmed.isEmpty()) return ""
            val withScheme = when {
                trimmed.startsWith("https://", ignoreCase = true) -> trimmed
                trimmed.startsWith("http://", ignoreCase = true) -> {
                    val host = trimmed.removePrefix("http://").substringBefore('/').substringBefore(':')
                    if (host.equals("localhost", true) || host == "10.0.2.2" || host == "127.0.0.1") trimmed
                    else "https://" + trimmed.removePrefix("http://")
                }
                else -> "https://$trimmed"
            }
            return withScheme.trimEnd('/')
        }

        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "bingo_studio_bearer_key"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val ENC_PREFIX = "enc_v1:"
        private const val GCM_IV_LENGTH = 12
        private const val GCM_TAG_BITS = 128

        private const val KEY_TOKEN = "bearer_api_token"
        private const val KEY_DRAWS_PREFIX = "local_draws_"
        private const val KEY_LAST_CRASH = "last_uncaught_crash"
        private const val KEY_HOST_PLAYER_NAME = "host_player_name"
        private const val KEY_SHOW_CALL_COLUMN = "show_call_column"
        private const val KEY_WAIT_SHOW_CALL_COLUMN = "wait_show_call_column"
        private const val KEY_SHOW_CALL_LABEL = "show_call_label"
        private const val KEY_WAIT_SHOW_CALL_LABEL = "wait_show_call_label"
        private const val KEY_CUSTOM_SERVER_URL = "custom_server_url"
        private const val KEY_CUSTOM_CAST_APP_ID = "custom_cast_app_id"
    }
}
