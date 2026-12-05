// Capture agent for Minecraft 1.20.5 to 1.21.1 on official Fabric (family fabric-1.20.5-1.21.1).
// Standalone Gradle build; the code shared by every adapter comes from agents/common as a composite
// build (D-04). These versions are obfuscated: the classic Loom plugin remaps them with Mojang's
// official mappings.
pluginManagement {
    repositories {
        maven("https://maven.fabricmc.net/") { name = "Fabric" }
        gradlePluginPortal()
    }
}

rootProject.name = "mas-agent-fabric-1.20.5-1.21.1"

includeBuild("../../common")
