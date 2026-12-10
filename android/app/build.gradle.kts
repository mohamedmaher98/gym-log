plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "com.maher.gym"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.maher.gym"
        minSdk = 29
        targetSdk = 34
        versionCode = 3
        versionName = "2.1.1"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

// The web app lives in the repo root; copy it into the APK assets on every build.
val copyWeb by tasks.registering(Sync::class) {
    from(rootProject.file("..")) {
        include("index.html", "app.js", "styles.css", "data/**", "gifs/**", "icons/logo.svg", "fonts/**")
    }
    into(file("src/main/assets/www"))
}
tasks.named("preBuild") { dependsOn(copyWeb) }
