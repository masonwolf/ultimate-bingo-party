package party.ultimatebingo.caller.ui.screens

import android.content.ComponentName
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ResolveInfo
import androidx.activity.ComponentActivity
import androidx.test.core.app.ApplicationProvider
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runners.model.Statement
import org.robolectric.Shadows

/**
 * Ensures [ComponentActivity] is resolvable in Robolectric for `stage` unit tests
 * where `debugImplementation("androidx.compose.ui:ui-test-manifest")` is not on the classpath.
 */
class RegisterComponentActivityRule : TestRule {
    override fun apply(base: Statement, description: Description): Statement = object : Statement() {
        override fun evaluate() {
            val context = ApplicationProvider.getApplicationContext<android.app.Application>()
            val shadowPm = Shadows.shadowOf(context.packageManager)
            val component = ComponentName(context.packageName, ComponentActivity::class.java.name)
            val activityInfo = ActivityInfo().apply {
                packageName = context.packageName
                name = ComponentActivity::class.java.name
                exported = true
                enabled = true
                theme = android.R.style.Theme_Material_NoActionBar
            }
            shadowPm.addOrUpdateActivity(activityInfo)
            val intent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_LAUNCHER)
                this.component = component
            }
            val resolveInfo = ResolveInfo().apply {
                this.activityInfo = activityInfo
            }
            shadowPm.addResolveInfoForIntent(intent, resolveInfo)
            base.evaluate()
        }
    }
}
