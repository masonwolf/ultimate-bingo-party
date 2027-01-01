package party.ultimatebingo.caller

import android.content.Intent
import android.net.Uri
import android.widget.Toast
import com.google.android.gms.cast.framework.CastContext
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkStatic
import io.mockk.unmockkStatic
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowToast
import party.ultimatebingo.caller.data.TokenStore

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MainActivityTest {

    @Before
    fun setUp() {
        val fakeSessionManager = mockk<com.google.android.gms.cast.framework.SessionManager>(relaxed = true)
        every { fakeSessionManager.currentCastSession } returns null
        val fakeCastContext = mockk<CastContext>(relaxed = true)
        every { fakeCastContext.sessionManager } returns fakeSessionManager
        mockkStatic(CastContext::class)
        every { CastContext.getSharedInstance(any()) } returns fakeCastContext
    }

    @After
    fun tearDown() {
        unmockkStatic(CastContext::class)
    }

    @Test
    fun onCreate_onNewIntent_extractDeepLink_andOpenTrustedStudioUrl() {
        val ctx = RuntimeEnvironment.getApplication()
        val store = TokenStore(ctx)
        store.saveCustomServerUrl("https://stage.ultimatebingo.party")

        val trustedHost = Uri.parse(store.getEffectivePlayBaseUrl()).host.orEmpty()
        assertTrue(trustedHost.isNotEmpty())

        val deepLinkIntent = Intent(
            Intent.ACTION_VIEW,
            Uri.parse("https://$trustedHost/caller/42?handoff=ho_123&uid=7")
        )
        val controller = Robolectric.buildActivity(MainActivity::class.java, deepLinkIntent).setup()
        val activity = controller.get()
        ShadowLooper.idleMainLooper()

        // Invoke private extractCallerDeepLink across valid & rejected intents
        val extract = MainActivity::class.java.getDeclaredMethod("extractCallerDeepLink", Intent::class.java)
            .apply { isAccessible = true }

        val parsed = extract.invoke(activity, deepLinkIntent)
        assertNotNull(parsed)
        val libIdField = parsed!!.javaClass.getDeclaredField("libraryId").apply { isAccessible = true }
        val handoffField = parsed.javaClass.getDeclaredField("handoffToken").apply { isAccessible = true }
        val uidField = parsed.javaClass.getDeclaredField("expectedUserId").apply { isAccessible = true }
        assertEquals(42, libIdField.get(parsed))
        assertEquals("ho_123", handoffField.get(parsed))
        assertEquals(7, uidField.get(parsed))

        // Query param libraryId fallback on /caller
        val queryIntent = Intent(Intent.ACTION_VIEW, Uri.parse("https://$trustedHost/caller?libraryId=9"))
        val queryParsed = extract.invoke(activity, queryIntent)
        assertNotNull(queryParsed)
        assertEquals(9, libIdField.get(queryParsed))

        // Rejected deep links
        assertNull(extract.invoke(activity, null))
        assertNull(extract.invoke(activity, Intent(Intent.ACTION_MAIN)))
        assertNull(extract.invoke(activity, Intent(Intent.ACTION_VIEW, Uri.parse("http://$trustedHost/caller/1"))))
        assertNull(extract.invoke(activity, Intent(Intent.ACTION_VIEW, Uri.parse("https://evil.example/caller/1"))))
        assertNull(extract.invoke(activity, Intent(Intent.ACTION_VIEW, Uri.parse("https://$trustedHost/play"))))

        // Exercise onNewIntent
        controller.newIntent(queryIntent)
        ShadowLooper.idleMainLooper()

        // Exercise openTrustedStudioUrl with trusted and untrusted URLs
        val openUrl = MainActivity::class.java.getDeclaredMethod(
            "openTrustedStudioUrl",
            android.content.Context::class.java,
            String::class.java
        ).apply { isAccessible = true }
        openUrl.invoke(activity, activity, "https://$trustedHost/studio/?tab=library")
        openUrl.invoke(activity, activity, "https://untrusted.example/phish")
        val startedUrls = listOfNotNull(
            org.robolectric.Shadows.shadowOf(activity).nextStartedActivity?.dataString,
            org.robolectric.Shadows.shadowOf(activity).nextStartedActivity?.dataString
        ).toSet()
        assertEquals(
            setOf("https://$trustedHost/studio/?tab=library", "https://$trustedHost/studio/"),
            startedUrls
        )

        // Empty server URL shows toast gracefully
        store.saveCustomServerUrl("")
        ShadowToast.reset()
        if (store.getEffectivePlayBaseUrl().isBlank()) {
            openUrl.invoke(activity, activity, "https://example.com")
            assertEquals(Toast.LENGTH_SHORT, ShadowToast.getLatestToast().duration)
        }

        controller.pause().stop().destroy()
    }
}
