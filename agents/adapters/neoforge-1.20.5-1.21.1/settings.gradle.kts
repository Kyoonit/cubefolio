// Capture agent for Minecraft 1.20.5 to 1.21.1 on NeoForge (family neoforge-1.20.5-1.21.1, D-228).
// Standalone Gradle build; the code shared by every adapter comes from agents/common as a composite
// build (D-04), the render code from the Fabric adapter of the same versions (build.gradle.kts).
pluginManagement {
    repositories {
        maven("https://maven.neoforged.net/releases") { name = "NeoForged" }
        gradlePluginPortal()
    }
}

rootProject.name = "mas-agent-neoforge-1.20.5-1.21.1"

includeBuild("../../common")
