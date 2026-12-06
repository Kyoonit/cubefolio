import java.util.zip.ZipFile

plugins {
    // The remapping Loom plugin: Minecraft 1.15 to 1.16.5 is obfuscated, read with Mojang's official
    // mappings and shipped in Fabric's intermediary names (wave 05, lot A4).
    id("fabric-loom") version "1.19.6"
}

group = "io.github.kyoonit.mas"

val minecraftVersion = providers.gradleProperty("minecraft_version").get()
val loaderVersion = providers.gradleProperty("loader_version").get()
val agentVersion = providers.gradleProperty("agent_version").get()
val renderRevision = providers.gradleProperty("render_revision").get().toInt()
val family = "fabric-1.15-1.16"

// Jar version: the agent version, then the game version it targets (build metadata, valid semver).
version = "$agentVersion+$minecraftVersion"
base.archivesName = "mas-agent-$family"

repositories {
    mavenCentral()
}

/** The common agent: built by the composite build, copied (classes only) into this mod's jar. */
val bundled = configurations.create("bundled") {
    isCanBeConsumed = false
    isCanBeResolved = true
}

dependencies {
    minecraft("com.mojang:minecraft:$minecraftVersion")
    mappings(loom.officialMojangMappings())
    modImplementation("net.fabricmc:fabric-loader:$loaderVersion")
    // Substituted by the included build ../../common (Java 8 bytecode, no Minecraft, Gson from the game).
    bundled("io.github.kyoonit.mas:mas-agent-common")
    implementation("io.github.kyoonit.mas:mas-agent-common")
}

// What differs inside the family (wave U5, D-57): the rest of the adapter (src/main) is shared and
// compiled against each version, one jar per version (minecraft_versions in gradle.properties, built
// in turn by scripts/build-agents.mjs). A source variant (src/mc*) adds its folder, then the folder of
// its minor version (src/v116 or src/v115):
// - mc1162, 1.16.2 to 1.16.5: StudioWorld with the biome, dimension and noise registries of a
//   RegistryAccess; mc1160, 1.16 and 1.16.1: StudioWorld with plain biome objects and the default
//   dimensions of the seed alone;
// - mc1152, 1.15.2, and mc1150, 1.15 and 1.15.1: ItemLight, the light of an inventory icon (the
//   model's gui_light from 1.15.2, before that its isGui3d with the shield and the trident flat);
// - v116: GameCalls (the other calls that differ between 1.15 and 1.16), ItemLight, the Mixin
//   configuration with the anger mixins (1.16's persistent anger); v115: GameCalls, StudioWorld (a
//   LevelType and its JSON options) and the Mixin configuration with the language accessor and the
//   fox and villager mixins (1.15 sets up their AI when it loads their data, even on the client).
// -Pmas_variant forces a variant (scripts/build-agents.mjs --try tries each src/mc*).
val sourceVariant = providers.gradleProperty("mas_variant").orNull ?: when (minecraftVersion) {
    "1.16.2", "1.16.3", "1.16.4", "1.16.5" -> "mc1162"
    "1.16", "1.16.1" -> "mc1160"
    "1.15.2" -> "mc1152"
    "1.15", "1.15.1" -> "mc1150"
    else -> throw GradleException("fabric-1.15-1.16 has no source variant for Minecraft $minecraftVersion (src/mc*/)")
}
val sourceFolders = listOf(sourceVariant, if (sourceVariant.startsWith("mc115")) "v115" else "v116")
for (folder in sourceFolders) {
    check(file("src/$folder/java").isDirectory) { "no source folder src/$folder" }
}
sourceSets.main {
    for (folder in sourceFolders) {
        java.srcDir("src/$folder/java")
        if (file("src/$folder/resources").isDirectory) {
            resources.srcDir("src/$folder/resources")
        }
    }
}

tasks.withType<JavaCompile>().configureEach {
    // Minecraft 1.15 to 1.16.5 run on Mojang's Java 8 runtime (version file, jre-legacy).
    options.release = 8
    options.encoding = "UTF-8"
    // -classfile: the warnings on the class files of the game's libraries are not about this code.
    // -options: the JDK 25 compiler warns that release 8 is obsolete.
    options.compilerArgs.addAll(listOf("-Xlint:all", "-Xlint:-processing", "-Xlint:-classfile", "-Xlint:-options",
            "-Werror"))
}

tasks.processResources {
    val v = project.version.toString()
    inputs.property("version", v)
    inputs.property("minecraft", minecraftVersion)
    inputs.property("agentVersion", agentVersion)
    inputs.property("renderRevision", renderRevision)
    inputs.property("loaderVersion", loaderVersion)
    filesMatching("fabric.mod.json") {
        expand("version" to v, "minecraft" to minecraftVersion)
    }
    filesMatching("mas_agent.properties") {
        expand("agentVersion" to agentVersion, "renderRevision" to renderRevision, "loaderVersion" to loaderVersion)
    }
}

tasks.jar {
    // One self-contained jar: the classes of agents/common sit next to those of the mod.
    from({ bundled.files.map { zipTree(it) } }) {
        exclude("META-INF/MANIFEST.MF")
    }
    dependsOn(gradle.includedBuild("common").task(":jar"))
    duplicatesStrategy = DuplicatesStrategy.FAIL
}

/** The jar the engine loads: remapped to intermediary names by Loom. */
val agentJar = tasks.remapJar

// The render types a real trial proved for this version, when it proved only some (as fabric-26,
// D-158): "coverage_<version>=inventory,blockstate" in gradle.properties. Without that line, the three.
val renderTypes = listOf("inventory", "blockstate", "entity")
val coverage = providers.gradleProperty("coverage_$minecraftVersion").orNull?.let { line ->
    val types = line.split(',').map { it.trim() }
    check(types.isNotEmpty() && types.all { it in renderTypes } && types.toSet().size == types.size) {
        "coverage_$minecraftVersion must list some of ${renderTypes.joinToString(", ")}, each once"
    }
    types
}

/** The descriptor the engine's agent manifest is built from (contract with the manifest tooling). */
val masDescriptor = tasks.register("masDescriptor") {
    description = "Writes build/mas/agent.json, the description of this agent jar."
    group = "build"
    val jarName = agentJar.flatMap { it.archiveFileName }
    val out = layout.buildDirectory.file("mas/agent.json")
    inputs.property("jarName", jarName)
    inputs.property("family", family)
    inputs.property("agentVersion", agentVersion)
    inputs.property("renderRevision", renderRevision)
    inputs.property("minecraft", minecraftVersion)
    inputs.property("loader", loaderVersion)
    inputs.property("coverage", coverage?.joinToString(",") ?: "")
    outputs.file(out)
    doLast {
        val covered = coverage?.joinToString(",", prefix = """"coverage":[""", postfix = "],") { "\"$it\"" } ?: ""
        val json = """{"family":"$family","agentVersion":"$agentVersion","renderRevision":$renderRevision,""" +
            """"protocol":[1],"gameVersions":["$minecraftVersion"],$covered""" +
            """"loader":{"kind":"fabric","version":"$loaderVersion"},"jar":"libs/${jarName.get()}"}"""
        out.get().asFile.apply { parentFile.mkdirs() }.writeText(json + "\n")
    }
}

/** Fails if the jar is not self-contained, not remapped, or the descriptor disagrees with it. */
val verifyJar = tasks.register("verifyJar") {
    description = "Checks that the jar holds the mod, the common agent classes and nothing of the game."
    group = "verification"
    val jarFile = agentJar.flatMap { it.archiveFile }
    inputs.file(jarFile)
    dependsOn(agentJar, masDescriptor)
    doLast {
        ZipFile(jarFile.get().asFile).use { zip ->
            val names = zip.entries().asSequence().map { it.name }.toList()
            for (required in listOf(
                "fabric.mod.json",
                "mas_agent_fabric_1_15_1_16.mixins.json",
                "io/github/kyoonit/mas/session/MasAgent.class",
                "io/github/kyoonit/mas/protocol/MessageCodec.class",
                "io/github/kyoonit/mas/adapter/fabric116/Fabric116Client.class",
                "io/github/kyoonit/mas/adapter/fabric116/GameCalls.class",
                "io/github/kyoonit/mas/adapter/fabric116/StudioWorld.class",
                "io/github/kyoonit/mas/adapter/fabric116/render/Fabric116RenderBackend.class",
                "io/github/kyoonit/mas/adapter/fabric116/render/GlCanvas.class",
                "catalog/assemblies.json",
                "catalog/entities.json",
            )) {
                check(required in names) { "jar lacks $required" }
            }
            check(names.none { it.startsWith("com/google/") || it.startsWith("net/minecraft/") }) {
                "jar bundles game or Gson classes"
            }
            check(names.none { it.endsWith(".jar") || it.endsWith(".png") }) { "jar holds a binary asset" }
            // Loom remaps the mixin annotations in the class files themselves (no refmap): each mixin
            // must name the game in intermediary names only, or it would not apply in the real game.
            val mixins = names.filter {
                it.startsWith("io/github/kyoonit/mas/adapter/fabric116/mixin/") && it.endsWith(".class")
            }
            check(mixins.isNotEmpty()) { "jar holds no mixin class" }
            for (mixin in mixins) {
                val text = zip.getInputStream(zip.getEntry(mixin)).use { String(it.readBytes(), Charsets.ISO_8859_1) }
                check(text.contains("net/minecraft/class_")) { "$mixin names no intermediary class" }
                check(!Regex("net/minecraft/(client|world|core|nbt|util)/").containsMatchIn(text)) {
                    "$mixin still names the game in official names: not remapped"
                }
            }
        }
        val descriptor = layout.buildDirectory.file("mas/agent.json").get().asFile.readText()
        check(descriptor.contains("\"jar\":\"libs/${jarFile.get().asFile.name}\"")) { "descriptor names another jar" }
    }
}

tasks.build {
    dependsOn(masDescriptor)
}
tasks.check {
    dependsOn(verifyJar)
}
