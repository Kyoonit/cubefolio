// Capture agent for Minecraft 26.x on official Fabric (family fabric-26). Standalone Gradle build;
// the code shared by every adapter comes from agents/common as a composite build (D-04).
pluginManagement {
    repositories {
        maven("https://maven.fabricmc.net/") { name = "Fabric" }
        gradlePluginPortal()
    }
}

rootProject.name = "mas-agent-fabric-26"

includeBuild("../../common")
