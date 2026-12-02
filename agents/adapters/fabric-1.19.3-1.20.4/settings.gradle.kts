// Capture agent for Minecraft 1.19.3 to 1.20.4 on official Fabric (family fabric-1.19.3-1.20.4).
// Standalone Gradle build; the code shared by every adapter comes from agents/common as a composite
// build (D-04).
pluginManagement {
    repositories {
        maven("https://maven.fabricmc.net/") { name = "Fabric" }
        gradlePluginPortal()
    }
}

rootProject.name = "mas-agent-fabric-1.19.3-1.20.4"

includeBuild("../../common")
