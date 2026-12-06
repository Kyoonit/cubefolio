import java.util.zip.ZipFile

plugins {
    // The classic Loom plugin: these versions are obfuscated and remapped (fabric-26 uses the
    // non-remapping net.fabricmc.fabric-loom of the same series).
    id("fabric-loom") version "1.19.6"
}

group = "io.github.kyoonit.mas"

val minecraftVersion = providers.gradleProperty("minecraft_version").get()
val loaderVersion = providers.gradleProperty("loader_version").get()
val agentVersion = providers.gradleProperty("agent_version").get()
val renderRevision = providers.gradleProperty("render_revision").get().toInt()
val family = "fabric-1.21.5-1.21.11"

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
    bundled("io.github.kyoonit.mas:mas-agent-common") { isTransitive = false }
    implementation("io.github.kyoonit.mas:mas-agent-common")
}

// What differs inside the 1.21.5 – 1.21.11 family (wave U5, found by compiling against each version
// and reading its classes, D-57): the rest of the adapter (src/main) is shared and compiled against
// each version, one jar per version (minecraft_versions in gradle.properties).
//  - src/mc<version>: one folder per source variant, the first version it serves (StudioCalls,
//    GameCalls, and what only that variant has); a variant also takes some of the layers below.
//  - src/layer-*: code shared by several variants, never a variant itself (--try only tries mc*):
//    layer-to12110 (ResourceLocation, entity packages and sprite ticker before 1.21.11),
//    layer-gpu12106 (the GPU abstraction of 1.21.6 to 1.21.10), layer-submit (1.21.9 and later: render
//    states submitted to the feature dispatcher), layer-immediate (1.21.8 and earlier: drawing into the
//    game's buffer source), layer-tagvalue (1.21.6 and later: entity data through TagValueOutput).
// -Pmas_variant forces a variant (scripts/build-agents.mjs --try).
class SourceVariant(val folders: List<String>, val mixins: List<String>)
val sourceVariants = mapOf(
    "mc12111" to SourceVariant(listOf("mc12111", "layer-submit", "layer-tagvalue"), listOf()),
    "mc12109" to SourceVariant(
        listOf("mc12109", "layer-to12110", "layer-gpu12106", "layer-submit", "layer-tagvalue"), listOf()),
    "mc12106" to SourceVariant(
        listOf("mc12106", "layer-to12110", "layer-gpu12106", "layer-immediate", "layer-tagvalue"),
        listOf("BannerTimeMixin")),
    "mc12105" to SourceVariant(
        listOf("mc12105", "layer-to12110", "layer-immediate"), listOf("BannerTimeMixin", "MainTargetMixin")),
)
val sourceVariantName = providers.gradleProperty("mas_variant").orNull ?: when (minecraftVersion) {
    "1.21.11" -> "mc12111"
    "1.21.9", "1.21.10" -> "mc12109"
    "1.21.6", "1.21.7", "1.21.8" -> "mc12106"
    "1.21.5" -> "mc12105"
    else -> throw GradleException(
        "fabric-1.21.5-1.21.11 has no source variant for Minecraft $minecraftVersion (src/mc*/)")
}
val sourceVariant = sourceVariants[sourceVariantName]
    ?: throw GradleException("no source variant $sourceVariantName (one of ${sourceVariants.keys})")
sourceSets.main {
    for (folder in sourceVariant.folders) {
        check(file("src/$folder/java").isDirectory) { "no source folder src/$folder/java" }
        java.srcDir("src/$folder/java")
    }
}
// The mixins only some variants have, added to mas_agent.mixins.json.
val variantMixins = sourceVariant.mixins.joinToString("") { ",\n    \"$it\"" }

tasks.withType<JavaCompile>().configureEach {
    // Minecraft 1.21.5 to 1.21.11 run on Java 21 (their version files ask for java-runtime-delta, 21).
    options.release = 21
    options.encoding = "UTF-8"
    // -classfile: the warnings on the class files of the game's libraries (JOML is built for Java 1.2,
    // Gson refers to Error Prone annotations it does not ship) are not about this code.
    options.compilerArgs.addAll(listOf("-Xlint:all", "-Xlint:-processing", "-Xlint:-classfile", "-Werror"))
}

tasks.processResources {
    val v = project.version.toString()
    inputs.property("version", v)
    inputs.property("minecraft", minecraftVersion)
    inputs.property("agentVersion", agentVersion)
    inputs.property("renderRevision", renderRevision)
    inputs.property("loaderVersion", loaderVersion)
    inputs.property("variantMixins", variantMixins)
    filesMatching("fabric.mod.json") {
        expand("version" to v, "minecraft" to minecraftVersion)
    }
    filesMatching("mas_agent.mixins.json") {
        expand("variantMixins" to variantMixins)
    }
    filesMatching("mas_agent.properties") {
        expand("agentVersion" to agentVersion, "renderRevision" to renderRevision, "loaderVersion" to loaderVersion)
    }
}

// The remapped jar (remapJar, named mas-agent-<family>-<version>.jar) is the one the game loads; the
// classes of agents/common hold no Minecraft names, so they go into it as they are.
tasks.remapJar {
    from({ bundled.files.map { zipTree(it) } }) {
        exclude("META-INF/MANIFEST.MF")
    }
    dependsOn(gradle.includedBuild("common").task(":jar"))
    duplicatesStrategy = DuplicatesStrategy.FAIL
}

// The render types a real trial proved for this version, when it proved only some (D-158, as in
// fabric-26): "coverage_<version>=inventory,blockstate" in gradle.properties. Without that line, the three.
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
    val jarName = tasks.remapJar.flatMap { it.archiveFileName }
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

/** Fails if the jar is not self-contained or the descriptor disagrees with it. */
val verifyJar = tasks.register("verifyJar") {
    description = "Checks that the jar holds the mod, the common agent classes and nothing of the game."
    group = "verification"
    val jarFile = tasks.remapJar.flatMap { it.archiveFile }
    inputs.file(jarFile)
    dependsOn(tasks.remapJar, masDescriptor)
    doLast {
        ZipFile(jarFile.get().asFile).use { zip ->
            val names = zip.entries().asSequence().map { it.name }.toList()
            for (required in listOf(
                "fabric.mod.json",
                "mas_agent.mixins.json",
                "mas_agent.properties",
                "io/github/kyoonit/mas/session/MasAgent.class",
                "io/github/kyoonit/mas/protocol/MessageCodec.class",
                "io/github/kyoonit/mas/adapter/fabric121/Fabric121Client.class",
                "io/github/kyoonit/mas/adapter/fabric121/render/Fabric121RenderBackend.class",
                "catalog/assemblies.json",
                "catalog/entities.json",
            )) {
                check(required in names) { "jar lacks $required" }
            }
            check(names.none { it.startsWith("com/google/") || it.startsWith("net/minecraft/") }) {
                "jar bundles game or Gson classes"
            }
            check(names.none { it.endsWith(".jar") || it.endsWith(".png") }) { "jar holds a binary asset" }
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
