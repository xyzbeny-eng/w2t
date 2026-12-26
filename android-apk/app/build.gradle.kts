plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val rawAppUrl = (project.findProperty("appUrl") as String?)
    ?.trim()
    ?.takeIf { it.startsWith("https://") || it.startsWith("http://") }
    ?: "https://ais-pre-itjewbgzfz45yfl6iikac5-36545130223.asia-east1.run.app"

val escapedAppUrl = rawAppUrl
    .replace("\\", "\\\\")
    .replace("\"", "\\\"")

android {
    namespace = "com.sabaywatch.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.sabaywatch.app"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"

        buildConfigField("String", "APP_URL", "\"$escapedAppUrl\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isDebuggable = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.0")
    implementation("androidx.browser:browser:1.8.0")
}
