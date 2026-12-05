// Capture agent adapter for Minecraft 1.13 to 1.14.4, family "legacy-1.13-1.14": Ornithe gen2 (Fabric Loader),
// Feather mappings (D-164). Standalone Gradle build; agents/common is included as a composite build
// (docs/TECHNICAL_DECISIONS.md, D-04).
pluginManagement {
    repositories {
        maven("https://maven.fabricmc.net/") { name = "Fabric" }
        maven("https://maven.ornithemc.net/releases") { name = "Ornithe Releases" }
        gradlePluginPortal()
    }
}

rootProject.name = "mas-agent-legacy-1.13-1.14"

includeBuild("../../common")
