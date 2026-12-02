// Standalone build of the code shared by every capture agent: Java 8 bytecode, no Minecraft.
// Each adapter of agents/adapters/* includes it as a composite build (docs/TECHNICAL_DECISIONS.md, D-04).
rootProject.name = "mas-agent-common"

dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        mavenCentral()
    }
}
