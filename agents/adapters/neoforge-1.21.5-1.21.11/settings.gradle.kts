// Capture agent for Minecraft 1.21.5 to 1.21.11 on NeoForge (family neoforge-1.21.5-1.21.11, D-228).
// Standalone Gradle build; the code shared by every adapter comes from agents/common as a composite
// build (D-04), the render code from the Fabric adapter of the same versions (build.gradle.kts).
pluginManagement {
    repositories {
        maven("https://maven.neoforged.net/releases") { name = "NeoForged" }
        gradlePluginPortal()
    }
}

rootProject.name = "mas-agent-neoforge-1.21.5-1.21.11"

includeBuild("../../common")
