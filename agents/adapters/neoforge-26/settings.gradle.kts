// Capture agent for Minecraft 26.x on NeoForge (family neoforge-26, D-228).
// Standalone Gradle build; the code shared by every adapter comes from agents/common as a composite
// build (D-04), the render code from the Fabric adapter of the same versions (build.gradle.kts).
pluginManagement {
    repositories {
        maven("https://maven.neoforged.net/releases") { name = "NeoForged" }
        gradlePluginPortal()
    }
}

rootProject.name = "mas-agent-neoforge-26"

includeBuild("../../common")
