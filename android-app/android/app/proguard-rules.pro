# Wishwell release shrinking and obfuscation (R8). Dec 2026: Play flagged obfuscation at 1%.
# Capacitor's own consumer rules already keep every plugin class (ours included: WishwellNative,
# WishwellSound, LocalNotifications, Share) and the @PluginMethod methods the web page calls by name.

# The web page talks to Java through the WebView bridge; those methods are found by name at runtime.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface,*Annotation*,Signature,InnerClasses,EnclosingMethod

# MediaPipe Text Embedder: its native library calls back into Java classes by name, and its options
# are protobuf messages read by field name, so MediaPipe and protobuf keep their names.
-keep class com.google.mediapipe.** { *; }
-keep class com.google.protobuf.** { *; }
# MediaPipe logs with Flogger, which finds its caller by class name on the stack: renaming it
# stops the model from starting ("no caller found on the stack"), found by the CI phone test.
-keep class com.google.common.flogger.** { *; }
-dontwarn com.google.common.flogger.**
-dontwarn com.google.mediapipe.**
-dontwarn com.google.protobuf.**
-dontwarn com.google.auto.value.**
-dontwarn javax.annotation.**
-dontwarn javax.lang.model.**
-dontwarn org.checkerframework.**
-dontwarn com.google.errorprone.annotations.**

# Readable crash stack traces in Play (Play maps them back with the mapping file inside the bundle).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
