package party.ultimatebingo.caller.core

import android.content.Context
import android.graphics.Color
import com.google.android.gms.cast.CastMediaControlIntent
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkStatic
import io.mockk.unmockkStatic
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import party.ultimatebingo.caller.BuildConfig
import party.ultimatebingo.caller.cast.CastOptionsProvider
import party.ultimatebingo.caller.data.TokenStore
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TokenStoreAndQrTest {

    private lateinit var context: Context
    private lateinit var tokenStore: TokenStore
    private lateinit var testSecretKey: SecretKey
    private lateinit var fakeKeyStore: KeyStore

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        context.getSharedPreferences("bingo_studio_caller_prefs", Context.MODE_PRIVATE)
            .edit().clear().commit()

        val jvmKeyGen = KeyGenerator.getInstance("AES").apply { init(256) }
        testSecretKey = jvmKeyGen.generateKey()

        fakeKeyStore = mockk(relaxed = true)
        every { fakeKeyStore.load(null) } returns Unit
        every { fakeKeyStore.getKey(any(), null) } returns testSecretKey

        mockkStatic(KeyStore::class)
        every { KeyStore.getInstance("AndroidKeyStore") } returns fakeKeyStore

        tokenStore = TokenStore(context)
    }

    @After
    fun tearDown() {
        unmockkStatic(KeyStore::class)
    }

    // ---- TokenStore: encrypted token persistence & guest flag ----

    @Test
    fun saveAndGetToken_encryptsAtRestAndRoundTrips() {
        assertNull(tokenStore.getToken())

        tokenStore.saveToken("secret-bearer-token-123")
        val prefs = context.getSharedPreferences("bingo_studio_caller_prefs", Context.MODE_PRIVATE)
        val rawStored = prefs.getString("bearer_api_token", null)
        assertNotNull(rawStored)
        assertTrue("Token should be encrypted with enc_v1: prefix", rawStored!!.startsWith("enc_v1:"))
        assertFalse(rawStored.contains("secret-bearer-token-123"))

        // Fresh instance reads & decrypts from SharedPreferences
        val freshStore = TokenStore(context)
        assertEquals("secret-bearer-token-123", freshStore.getToken())
    }

    @Test
    fun saveToken_blankClearsExistingToken() {
        tokenStore.saveToken("tok-1")
        assertEquals("tok-1", tokenStore.getToken())
        tokenStore.saveToken("   ")
        assertNull(tokenStore.getToken())
    }

    @Test
    fun saveGuestToken_isMemoryOnlyAndClearsPersistedToken() {
        tokenStore.saveToken("persisted-tok")
        tokenStore.saveGuestToken("guest-tok-99")

        assertEquals("guest-tok-99", tokenStore.getToken())
        // Reopening app (new TokenStore) must NOT have the guest token
        val reopened = TokenStore(context)
        assertNull(reopened.getToken())

        // Blank guest token clears memoryOnlyToken too
        tokenStore.saveGuestToken("")
        assertNull(tokenStore.getToken())
    }

    @Test
    fun getToken_migratesLegacyPlaintextTokenToEncrypted() {
        val prefs = context.getSharedPreferences("bingo_studio_caller_prefs", Context.MODE_PRIVATE)
        prefs.edit().putString("bearer_api_token", "legacy-plain-token").commit()

        assertEquals("legacy-plain-token", tokenStore.getToken())
        val migrated = prefs.getString("bearer_api_token", null)
        assertNotNull(migrated)
        assertTrue(migrated!!.startsWith("enc_v1:"))
    }

    @Test
    fun getToken_returnsNullForCorruptOrTooShortEncryptedPayload() {
        val prefs = context.getSharedPreferences("bingo_studio_caller_prefs", Context.MODE_PRIVATE)
        prefs.edit().putString("bearer_api_token", "enc_v1:AAAA").commit()
        assertNull(tokenStore.getToken())

        prefs.edit().putString("bearer_api_token", "enc_v1:!!!not-base64!!!").commit()
        assertNull(tokenStore.getToken())
    }

    @Test
    fun clearToken_removesBothMemoryAndPersistedTokens() {
        tokenStore.saveToken("persisted")
        tokenStore.clearToken()
        assertNull(tokenStore.getToken())

        tokenStore.saveGuestToken("guest")
        tokenStore.clearToken()
        assertNull(tokenStore.getToken())
    }

    // ---- TokenStore: local draws, crash log, preferences ----

    @Test
    fun localDraws_saveLoadAndHandleCorruptJson() {
        assertEquals(emptyList<String>(), tokenStore.loadLocalDraws(1))
        val keys = listOf("1|one", "2|two", "15|fifteen")
        tokenStore.saveLocalDraws(42, keys)
        assertEquals(keys, tokenStore.loadLocalDraws(42))
        assertEquals(emptyList<String>(), tokenStore.loadLocalDraws(43))

        // Corrupt JSON falls back to emptyList
        context.getSharedPreferences("bingo_studio_caller_prefs", Context.MODE_PRIVATE)
            .edit().putString("local_draws_42", "{not-json").commit()
        assertEquals(emptyList<String>(), tokenStore.loadLocalDraws(42))
    }

    @Test
    fun lastCrash_truncatesTo3000AndConsumesOnce() {
        assertNull(tokenStore.consumeLastCrash())
        val hugeTrace = "x".repeat(4000)
        tokenStore.saveLastCrash(hugeTrace)

        val consumed = tokenStore.consumeLastCrash()
        assertNotNull(consumed)
        assertEquals(3000, consumed!!.length)
        assertNull(tokenStore.consumeLastCrash())
    }

    @Test
    fun hostNameAndRevealFlags_persistCorrectly() {
        assertEquals("", tokenStore.getHostPlayerName())
        tokenStore.saveHostPlayerName("Caller Sam")
        assertEquals("Caller Sam", tokenStore.getHostPlayerName())

        assertTrue(tokenStore.getShowCallColumn())
        tokenStore.saveShowCallColumn(false)
        assertFalse(tokenStore.getShowCallColumn())

        assertFalse(tokenStore.getWaitToShowCallColumn())
        tokenStore.saveWaitToShowCallColumn(true)
        assertTrue(tokenStore.getWaitToShowCallColumn())

        assertTrue(tokenStore.getShowCallLabel())
        tokenStore.saveShowCallLabel(false)
        assertFalse(tokenStore.getShowCallLabel())

        assertFalse(tokenStore.getWaitToShowCallLabel())
        tokenStore.saveWaitToShowCallLabel(true)
        assertTrue(tokenStore.getWaitToShowCallLabel())
    }

    @Test
    fun customServerAndCastId_andNormalizeServerUrl() {
        assertEquals("", TokenStore.normalizeServerUrl("   "))
        assertEquals("https://bingo.example.com", TokenStore.normalizeServerUrl("https://bingo.example.com/"))
        assertEquals("https://bingo.example.com", TokenStore.normalizeServerUrl("bingo.example.com/"))
        assertEquals("https://bingo.example.com", TokenStore.normalizeServerUrl("http://bingo.example.com/"))
        assertEquals("http://localhost:3000", TokenStore.normalizeServerUrl("http://localhost:3000/"))
        assertEquals("http://127.0.0.1:8080", TokenStore.normalizeServerUrl("http://127.0.0.1:8080/"))
        assertEquals("http://10.0.2.2:3000", TokenStore.normalizeServerUrl("http://10.0.2.2:3000/"))

        assertEquals("https://my.host", tokenStore.saveCustomServerUrl("my.host/"))
        assertEquals("https://my.host", tokenStore.getCustomServerUrl())

        assertEquals("ABCD1234", tokenStore.saveCustomCastAppId("  abcd1234  "))
        assertEquals("ABCD1234", tokenStore.getCustomCastAppId())

        // Effective values follow BuildConfig.ALLOW_CUSTOM_SERVER
        if (BuildConfig.ALLOW_CUSTOM_SERVER) {
            assertEquals("https://my.host", tokenStore.getEffectivePlayBaseUrl())
            assertEquals("https://my.host/api/v1", tokenStore.getEffectiveApiBaseUrl())
            assertEquals("ABCD1234", tokenStore.getEffectiveCastAppId())
        } else {
            assertEquals(BuildConfig.PLAY_BASE_URL.trimEnd('/'), tokenStore.getEffectivePlayBaseUrl())
            assertEquals(
                BuildConfig.PLAY_BASE_URL.trimEnd('/') + "/api/v1",
                tokenStore.getEffectiveApiBaseUrl()
            )
            assertEquals(BuildConfig.CAST_APP_ID.trim(), tokenStore.getEffectiveCastAppId())
        }
    }

    // ---- QrBitmapGenerator ----

    @Test
    fun qrBitmapGenerator_createsBitmapWithExpectedSizeAndColors() {
        val bitmap = QrBitmapGenerator.generate("https://stage.ultimatebingo.party/play/ABCD", sizePx = 256)
        assertNotNull(bitmap)
        assertEquals(256, bitmap!!.width)
        assertEquals(256, bitmap.height)

        var sawBlack = false
        var sawWhite = false
        for (y in 0 until bitmap.height step 4) {
            for (x in 0 until bitmap.width step 4) {
                val p = bitmap.getPixel(x, y)
                if (p == Color.BLACK) sawBlack = true
                if (p == Color.WHITE) sawWhite = true
            }
        }
        assertTrue("QR bitmap should contain black modules", sawBlack)
        assertTrue("QR bitmap should contain white quiet zone / modules", sawWhite)
    }

    @Test
    fun qrBitmapGenerator_returnsNullForEmptyContentOrInvalidSize() {
        assertNull(QrBitmapGenerator.generate("", sizePx = 200))
        assertNull(QrBitmapGenerator.generate("ABCD", sizePx = -1))
    }

    // ---- CastOptionsProvider ----

    @Test
    fun castOptionsProvider_returnsConfiguredReceiverIdAndNoAdditionalProviders() {
        val provider = CastOptionsProvider()
        val options = provider.getCastOptions(context)
        val expectedId = TokenStore(context).getEffectiveCastAppId()
            .ifBlank { CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID }
        assertEquals(expectedId, options.receiverApplicationId)
        assertNull(provider.getAdditionalSessionProviders(context))
    }
}
