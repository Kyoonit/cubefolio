import java.util.zip.ZipFile

plugins {
    // The remapping Loom plugin: Minecraft 1.17 to 1.19.2 is obfuscated, read with Mojang's official
    // mappings and shipped in Fabric's intermediary names (wave U5, as fabric-1.19.3-1.20.4).
    id("fabric-loom") version "1.19.6"
}

group = "io.github.kyoonit.mas"

val minecraftVersion = providers.gradleProperty("minecraft_version").get()
val loaderVersion = providers.gradleProperty("loader_version").get()
val agentVersion = providers.gradleProperty("agent_version").get()
val renderRevision = providers.gradleProperty("render_revision").get().toInt()
val family = "fabric-1.17-1.19.2"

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

// What differs inside the family (wave U5, D-57): GameCalls, one class per source variant
// (src/mc*/java), the rest of the adapter being shared (src/main) and compiled against each version,
// one jar per version (minecraft_versions in gradle.properties, built in turn by
// scripts/build-agents.mjs). Found in the sources of each version: 1.19 opens and creates worlds
// through WorldOpenFlows and world presets, gives models a RandomSource, keeps a text's translation
// in its contents and parses block states with parseForBlock; 1.18.2 moved flat world structures into
// structure sets and biomes into holders; 1.18 builds the default dimensions from a RegistryAccess.
// -Pmas_variant forces a variant (scripts/build-agents.mjs --try).
val sourceVariant = providers.gradleProperty("mas_variant").orNull ?: when (minecraftVersion) {
    "1.19", "1.19.1", "1.19.2" -> "mc1190"
    "1.18.2" -> "mc1182"
    "1.18", "1.18.1" -> "mc1180"
    "1.17", "1.17.1" -> "mc1170"
    else -> throw GradleException("$family has no source variant for Minecraft $minecraftVersion (src/mc*/)")
}
check(file("src/$sourceVariant/java").isDirectory) { "no source variant src/$sourceVariant" }
// The entity catalog follows the game's saved data, not the code: 1.19 names the cat and painting
// variants in registries ({variant:"minecraft:tabby"}), 1.17 to 1.18.2 save a number (CatType) and a
// motive (Motive). The 1.19 catalog also lists the 1.19 entities (frog, chest boat, allay…).
val catalogVariant = if (sourceVariant == "mc1190") "catalog1190" else "catalog1170"
sourceSets.main {
    java.srcDir("src/$sourceVariant/java")
    resources.srcDir("src/$catalogVariant/resources")
}

// The game's Java, as each version file names it: 1.17 and 1.17.1 run on Java 16
// (java-runtime-alpha), 1.18 and later on Java 17 (java-runtime-beta, then gamma). Classes compiled for
// a newer Java would not load in the older game.
val javaRelease = if (minecraftVersion == "1.17" || minecraftVersion.startsWith("1.17.")) 16 else 17

tasks.withType<JavaCompile>().configureEach {
    options.release = javaRelease
    options.encoding = "UTF-8"
    // -classfile: the warnings on the class files of the game's libraries (Gson refers to Error Prone
    // annotations it does not ship) are not about this code. -options: the JDK 25 compiler warns that
    // releases 16 and 17 will be removed one day.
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
    inputs.property("java", javaRelease)
    filesMatching("fabric.mod.json") {
        expand("version" to v, "minecraft" to minecraftVersion, "java" to javaRelease)
    }
    filesMatching("mas_agent_fabric_1_17_1_19_2.mixins.json") {
        expand("java" to javaRelease)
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

// The render types a real trial proved for this version, when it proved only some (D-158, as
// fabric-26): "coverage_<version>=inventory,blockstate" in gradle.properties. Without that line, the
// three.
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
                "mas_agent_fabric_1_17_1_19_2.mixins.json",
                "io/github/kyoonit/mas/session/MasAgent.class",
                "io/github/kyoonit/mas/protocol/MessageCodec.class",
                "io/github/kyoonit/mas/adapter/fabric119/Fabric119Client.class",
                "io/github/kyoonit/mas/adapter/fabric119/render/Fabric119RenderBackend.class",
                "io/github/kyoonit/mas/adapter/fabric119/render/GlCanvas.class",
                "io/github/kyoonit/mas/adapter/fabric119/GameCalls.class",
                "catalog/assemblies.json",
                "catalog/entities.json",
            )) {
                check(required in names) { "jar lacks $required" }
            }
            // The entity catalog of the version's era (catalogVariant): registries from 1.19 on.
            val catalog = zip.getInputStream(zip.getEntry("catalog/entities.json")).use {
                String(it.readBytes(), Charsets.UTF_8)
            }
            check(catalog.contains("registry:minecraft:cat_variant") == (catalogVariant == "catalog1190")) {
                "the jar holds the entity catalog of another era than Minecraft $minecraftVersion"
            }
            check(names.none { it.startsWith("com/google/") || it.startsWith("net/minecraft/") }) {
                "jar bundles game or Gson classes"
            }
            check(names.none { it.endsWith(".jar") || it.endsWith(".png") }) { "jar holds a binary asset" }
            // The classes must load in the game's Java: major version 60 for Java 16, 61 for Java 17.
            val major = 44 + javaRelease
            for (name in names.filter { it.startsWith("io/github/kyoonit/mas/adapter/") && it.endsWith(".class") }) {
                val head = zip.getInputStream(zip.getEntry(name)).use { it.readNBytes(8) }
                val found = ((head[6].toInt() and 0xff) shl 8) or (head[7].toInt() and 0xff)
                check(found == major) { "$name is class file version $found, not $major (Java $javaRelease)" }
            }
            // Loom remaps the mixin annotations in the class files themselves (no refmap): each mixin
            // must name the game in intermediary names only, or it would not apply in the real game.
            val mixins = names.filter {
                it.startsWith("io/github/kyoonit/mas/adapter/fabric119/mixin/") && it.endsWith(".class")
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
