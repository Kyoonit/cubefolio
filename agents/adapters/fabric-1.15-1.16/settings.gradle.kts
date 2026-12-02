// Capture agent for Minecraft 1.15 to 1.16 on official Fabric (family fabric-1.15-1.16, proved on 1.16.5).
// Standalone Gradle build; the code shared by every adapter comes from agents/common as a composite
// build (D-04).
pluginManagement {
    repositories {
        maven("https://maven.fabricmc.net/") { name = "Fabric" }
        gradlePluginPortal()
    }
}

rootProject.name = "mas-agent-fabric-1.15-1.16"

includeBuild("../../common")
