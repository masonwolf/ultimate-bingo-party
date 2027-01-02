plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
    jacoco
}

android {
    namespace = "com.spotlightbingo.caller"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.spotlightbingo.caller"
        minSdk = 26
        targetSdk = 36
        versionCode = 6
        versionName = "1.0.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        // Registered Google Cast Custom Web Receiver App ID
        buildConfigField("String", "CAST_APP_ID", "\"88356940\"")
        buildConfigField("String", "CAST_NAMESPACE", "\"urn:x-cast:com.custombingo.game\"")
        buildConfigField("boolean", "PRO_FEATURES_ENABLED", "true")
        buildConfigField("boolean", "ALLOW_CUSTOM_SERVER", "false")
    }

    signingConfigs {
        create("release") {
            val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }
            if (keystorePath != null && file(keystorePath).exists()) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            // Hard-coded production backend URL (no manual server URL field in app UI)
            manifestPlaceholders["appHost"] = "spotlightbingo.com"
            buildConfigField("String", "API_BASE_URL", "\"https://spotlightbingo.com/api/v1\"")
            buildConfigField("String", "PLAY_BASE_URL", "\"https://spotlightbingo.com\"")
        }
        create("stage") {
            initWith(getByName("debug"))
            enableUnitTestCoverage = true
            applicationIdSuffix = ".stage"
            versionNameSuffix = "-stage"
            matchingFallbacks += listOf("debug")
            manifestPlaceholders["appHost"] = "stage.spotlightbingo.com"
            resValue("string", "app_name", "Spotlight Stage")
            buildConfigField("String", "CAST_APP_ID", "\"85CFF561\"")
            buildConfigField("String", "API_BASE_URL", "\"https://stage.spotlightbingo.com/api/v1\"")
            buildConfigField("String", "PLAY_BASE_URL", "\"https://stage.spotlightbingo.com\"")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            // Uses upload keystore when ANDROID_KEYSTORE_PATH is configured (CI / release env); falls back to debug locally
            val releaseKeystorePath = System.getenv("ANDROID_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }
            signingConfig = if (releaseKeystorePath != null && file(releaseKeystorePath).exists()) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            manifestPlaceholders["appHost"] = "spotlightbingo.com"
            buildConfigField("String", "API_BASE_URL", "\"https://spotlightbingo.com/api/v1\"")
            buildConfigField("String", "PLAY_BASE_URL", "\"https://spotlightbingo.com\"")
        }
        create("selfHosted") {
            initWith(getByName("release"))
            val shHost = ((project.findProperty("sbHost") ?: project.findProperty("ubpHost")) as String?)?.trim()?.removePrefix("https://")?.removePrefix("http://")?.trimEnd('/') ?: ""
            val shAppIdSuffix = ((project.findProperty("sbAppIdSuffix") ?: project.findProperty("ubpAppIdSuffix")) as String?)?.trim()
                ?.takeIf { it.isNotEmpty() } ?: ".selfhosted"
            val shAppName = ((project.findProperty("sbAppName") ?: project.findProperty("ubpAppName")) as String?)?.trim()
                ?.takeIf { it.isNotEmpty() } ?: "Spotlight Self-Hosted"
            val shCastAppId = ((project.findProperty("sbCastAppId") ?: project.findProperty("ubpCastAppId")) as String?)?.trim() ?: ""
            val shPlayUrl = if (shHost.isNotEmpty()) "https://$shHost" else ""
            val shApiUrl = if (shHost.isNotEmpty()) "https://$shHost/api/v1" else ""
            applicationIdSuffix = shAppIdSuffix
            versionNameSuffix = "-selfhosted"
            matchingFallbacks += listOf("release")
            manifestPlaceholders["appHost"] = if (shHost.isNotEmpty()) shHost else "selfhosted.local"
            resValue("string", "app_name", shAppName)
            buildConfigField("String", "CAST_APP_ID", "\"$shCastAppId\"")
            buildConfigField("String", "API_BASE_URL", "\"$shApiUrl\"")
            buildConfigField("String", "PLAY_BASE_URL", "\"$shPlayUrl\"")
            buildConfigField("boolean", "PRO_FEATURES_ENABLED", "false")
            buildConfigField("boolean", "ALLOW_CUSTOM_SERVER", "true")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.isReturnDefaultValues = true
        unitTests.all {
            it.maxHeapSize = "1536m"
            it.extensions.configure(org.gradle.testing.jacoco.plugins.JacocoTaskExtension::class.java) {
                isIncludeNoLocationClasses = true
                excludes = listOf("jdk.internal.*")
            }
        }
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2025.05.00")
    implementation(composeBom)

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")

    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")

    // Networking & JSON
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Image loading (supports curated https:// & server assets with graceful fallback)
    implementation("io.coil-kt:coil-compose:2.7.0")
    implementation("io.coil-kt:coil-svg:2.7.0")

    // Google Cast SDK + MediaRouter for native MediaRouteButton
    implementation("com.google.android.gms:play-services-cast-framework:21.5.0")
    implementation("androidx.mediarouter:mediarouter:1.7.0")

    // Google Sign-In via Android Credential Manager
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")

    // Native offline QR bitmap generator for Join Code full-screen sheet
    implementation("com.google.zxing:core:3.5.3")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
    testImplementation("io.mockk:mockk:1.13.13")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    testImplementation("org.robolectric:robolectric:4.14.1")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-tooling")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}

jacoco {
    toolVersion = "0.8.12"
}

tasks.register<JacocoReport>("jacocoStageUnitTestReport") {
    dependsOn("testStageUnitTest")
    reports {
        xml.required.set(true)
        html.required.set(true)
        csv.required.set(false)
    }
    val excludes = listOf(
        "**/R.class",
        "**/R\$*.class",
        "**/BuildConfig.*",
        "**/Manifest*.*",
        "**/*Test*.*",
        "android/**/*.*"
    )
    val kotlinClasses = fileTree(layout.buildDirectory.dir("tmp/kotlin-classes/stage")) {
        exclude(excludes)
    }
    val javaClasses = fileTree(layout.buildDirectory.dir("intermediates/javac/stage/compileStageJavaWithJavac/classes")) {
        exclude(excludes)
    }
    classDirectories.setFrom(files(kotlinClasses, javaClasses))
    sourceDirectories.setFrom(files("src/main/java"))
    executionData.setFrom(fileTree(layout.buildDirectory) {
        include(
            "outputs/unit_test_code_coverage/stageUnitTest/testStageUnitTest.exec",
            "jacoco/testStageUnitTest.exec"
        )
    })
}
