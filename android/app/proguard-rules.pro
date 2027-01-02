# Preserve Google Cast OptionsProvider referenced via AndroidManifest meta-data
-keep class com.spotlightbingo.caller.cast.CastOptionsProvider { *; }
-keepattributes *Annotation*, InnerClasses, Signature, EnclosingMethod

# Preserve Kotlinx Serialization models & generated serializers
-keep,includedescriptorclasses class com.spotlightbingo.caller.core.** { *; }
-keep,includedescriptorclasses class com.spotlightbingo.caller.data.BingoApiClient$** { *; }
-keepclassmembers class **$Companion {
    *** serializer(...);
}
-keepclassmembers class * {
    @kotlinx.serialization.Serializable <fields>;
}

# Preserve MediaRouteButton inflated in Compose AndroidView
-keep class androidx.mediarouter.app.MediaRouteButton { *; }
