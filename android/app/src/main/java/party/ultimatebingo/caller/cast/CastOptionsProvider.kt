package party.ultimatebingo.caller.cast

import android.content.Context
import com.google.android.gms.cast.CastMediaControlIntent
import com.google.android.gms.cast.framework.CastOptions
import com.google.android.gms.cast.framework.OptionsProvider
import com.google.android.gms.cast.framework.SessionProvider
import party.ultimatebingo.caller.data.TokenStore

/**
 * Registers the configured Custom Web Receiver Application ID with Google Play Services Cast SDK
 * (referenced via AndroidManifest meta-data). Reads the user-configured Cast App ID in self-hosted
 * builds, falling back to Google's default receiver ID when blank so initialization never crashes.
 */
class CastOptionsProvider : OptionsProvider {
    override fun getCastOptions(context: Context): CastOptions {
        val appId = TokenStore(context).getEffectiveCastAppId()
            .ifBlank { CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID }
        return CastOptions.Builder()
            .setReceiverApplicationId(appId)
            .build()
    }

    override fun getAdditionalSessionProviders(context: Context): List<SessionProvider>? = null
}
