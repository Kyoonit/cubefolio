import java.util.zip.ZipFile

plugins {
    id("fabric-loom") version "1.18.4"
    id("ploceus") version "1.18.5"
}

group = "io.github.kyoonit.mas"

val family = "legacy-1.13-1.14"
val agentVersion = providers.gradleProperty("agent_version").get()
val renderRevision = providers.gradleProperty("render_revision").get()
val minecraftVersion = providers.gradleProperty("minecraft_version").get()
val loaderVersion = providers.gradleProperty("loader_version").get()

// Jar name: mas-agent-legacy-1.13-1.14-<agent_version>+<minecraft>.jar, for example
// mas-agent-legacy-1.13-1.14-0.5.0+1.14.4.jar.
version = "$agentVersion+$minecraftVersion"
base.archivesName = "mas-agent-$family"

// Source variants (D-57): the code shared by the family is in src/main; what the game's API changed
// between 1.13.x and 1.14.x (the GL state names and their package, the off-screen target, the task
// executors, the guardian model, the entity category, the villager data, the entity catalog) is in
// src/common113 (1.13 to 1.13.2) and src/mc1140 (1.14 to 1.14.4). Inside 1.13.x, 1.13.1 moved the
// registries (Registry.ITEM and the other static registries replace the registries that Item, Block
// and EntityType held) and named the tropical fish types: GameRegistries and TropicalFish are in
// src/mc1130 for 1.13 and in src/mc1131 for 1.13.1 and 1.13.2, each compiled with src/common113
// (named so that scripts/build-agents.mjs --try does not take it for a variant). The variants are
// mc1130, mc1131 and mc1140, four digits each: scripts/agentTry.mjs orders variants by the number
// after "mc", newest first. -Pmas_variant forces a variant.
val sourceVariant = providers.gradleProperty("mas_variant").orNull ?: when {
    minecraftVersion == "1.13" -> "mc1130"
    minecraftVersion.startsWith("1.13.") -> "mc1131"
    minecraftVersion == "1.14" || minecraftVersion.startsWith("1.14.") -> "mc1140"
    else -> throw GradleException("legacy-1.13-1.14 has no source variant for Minecraft $minecraftVersion (src/mc*/)")
}
val sourceLayers = when (sourceVariant) {
    "mc1130", "mc1131" -> listOf(sourceVariant, "common113")
    "mc1140" -> listOf(sourceVariant)
    else -> throw GradleException("legacy-1.13-1.14 has no source variant $sourceVariant (mc1130, mc1131, mc1140)")
}
sourceSets.main {
    for (layer in sourceLayers) {
        check(file("src/$layer/java").isDirectory) { "no source folder src/$layer" }
        java.srcDir("src/$layer/java")
        if (file("src/$layer/resources").isDirectory) {
            resources.srcDir("src/$layer/resources")
        }
    }
}

repositories {
    mavenCentral()
}

/** Classes of agents/common (substituted by the composite build), copied into the mod jar. */
val bundled = configurations.create("bundled") {
    isCanBeResolved = true
    isCanBeConsumed = false
}

dependencies {
    minecraft("com.mojang:minecraft:$minecraftVersion")
    mappings(ploceus.featherMappings(providers.gradleProperty("feather_build").get()))
    modImplementation("net.fabricmc:fabric-loader:$loaderVersion")
    // Gson comes from the game; agents/common declares it compileOnly.
    implementation("io.github.kyoonit.mas:mas-agent-common")
    bundled("io.github.kyoonit.mas:mas-agent-common") { isTransitive = false }
}

tasks.withType<JavaCompile>().configureEach {
    // Minecraft 1.13 and 1.14 run on Mojang's Java 8 runtime (jre-legacy).
    options.release = 8
    options.encoding = "UTF-8"
    options.compilerArgs.addAll(listOf("-Xlint:all", "-Xlint:-options", "-Xlint:-classfile"))
}

// One self-contained jar: the shared agent code is part of it.
tasks.jar {
    dependsOn(bundled)
    from({ bundled.files.map { zipTree(it) } }) {
        exclude("META-INF/**")
    }
    duplicatesStrategy = DuplicatesStrategy.EXCLUDE
}

tasks.processResources {
    val v = project.version.toString()
    inputs.property("version", v)
    inputs.property("minecraft", minecraftVersion)
    filesMatching("fabric.mod.json") {
        expand("version" to v, "minecraft" to minecraftVersion)
    }
}

// The render types a real trial proved for this version, when it proved only some (D-158):
// "coverage_<version>=inventory,blockstate" in gradle.properties. Without that line, the three.
val renderTypes = listOf("inventory", "blockstate", "entity")
val coverage = providers.gradleProperty("coverage_$minecraftVersion").orNull?.let { line ->
    val types = line.split(',').map { it.trim() }
    check(types.isNotEmpty() && types.all { it in renderTypes } && types.toSet().size == types.size) {
        "coverage_$minecraftVersion must list some of ${renderTypes.joinToString(", ")}, each once"
    }
    types
}

/** The jar the engine loads: remapped to intermediary names by Loom (tasks.jar is the dev jar). */
val agentJar = tasks.remapJar

// Descriptor read by scripts/build-agents.mjs to write agents/dist/agents.json (contract with the manifest).
val agentDescriptor = tasks.register("agentDescriptor") {
    description = "Writes build/mas/agent.json."
    val jarName = agentJar.flatMap { it.archiveFileName }
    val output = layout.buildDirectory.file("mas/agent.json")
    inputs.property("agentVersion", agentVersion)
    inputs.property("renderRevision", renderRevision)
    inputs.property("loaderVersion", loaderVersion)
    inputs.property("minecraft", minecraftVersion)
    inputs.property("jarName", jarName)
    inputs.property("coverage", coverage?.joinToString(",") ?: "")
    outputs.file(output)
    doLast {
        val covered = coverage?.joinToString(",", prefix = "\"coverage\":[", postfix = "],") { "\"$it\"" } ?: ""
        val json = "{\"family\":\"$family\",\"agentVersion\":\"$agentVersion\",\"renderRevision\":$renderRevision," +
            "\"protocol\":[1],\"gameVersions\":[\"$minecraftVersion\"],$covered" +
            "\"loader\":{\"kind\":\"ornithe\",\"version\":\"$loaderVersion\"},\"jar\":\"libs/${jarName.get()}\"}\n"
        val file = output.get().asFile
        file.parentFile.mkdirs()
        file.writeText(json)
    }
}

/** Fails if the jar is not self-contained, not remapped, or the descriptor disagrees with it. */
val verifyJar = tasks.register("verifyJar") {
    description = "Checks that the jar holds the mod, the common agent classes and nothing of the game."
    group = "verification"
    val jarFile = agentJar.flatMap { it.archiveFile }
    inputs.file(jarFile)
    dependsOn(agentJar, agentDescriptor)
    doLast {
        ZipFile(jarFile.get().asFile).use { zip ->
            val names = zip.entries().asSequence().map { it.name }.toList()
            val adapter = "io/github/kyoonit/mas/adapter/legacy114"
            for (required in listOf(
                "fabric.mod.json",
                "mas_agent_legacy_1_13_1_14.mixins.json",
                "io/github/kyoonit/mas/session/MasAgent.class",
                "io/github/kyoonit/mas/protocol/MessageCodec.class",
                "$adapter/LegacyClient.class",
                "$adapter/LegacyRenderBackend.class",
                "$adapter/Gl.class",
                "$adapter/GameCalls.class",
                "$adapter/EntityVariants.class",
                "$adapter/mixin/GuardianEyeMixin.class",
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
            // must name the game in Ornithe intermediary names (net/minecraft/unmapped/C_…; the client
            // class keeps net/minecraft/client/Minecraft), or it would not apply in the real game.
            val mixins = names.filter { it.startsWith("$adapter/mixin/") && it.endsWith(".class") }
            check(mixins.isNotEmpty()) { "jar holds no mixin class" }
            for (mixin in mixins) {
                val text = zip.getInputStream(zip.getEntry(mixin)).use { String(it.readBytes(), Charsets.ISO_8859_1) }
                // From 1.14 the game ships com/mojang/blaze3d/platform/GlStateManager unobfuscated (the same
                // names in every namespace): RescaleNormalMixin of mc1140 names it, and no intermediary class.
                check(text.contains("net/minecraft/unmapped/C_") ||
                    text.contains("com/mojang/blaze3d/platform/GlStateManager")) { "$mixin names no intermediary class" }
                check(!Regex("net/minecraft/(client/render|world|entity|block|item|nbt|util|resource)/").containsMatchIn(text)) {
                    "$mixin still names the game in Feather names: not remapped"
                }
            }
        }
        val descriptor = layout.buildDirectory.file("mas/agent.json").get().asFile.readText()
        check(descriptor.contains("\"jar\":\"libs/${jarFile.get().asFile.name}\"")) { "descriptor names another jar" }
    }
}

tasks.build {
    dependsOn(agentDescriptor)
}
tasks.check {
    dependsOn(verifyJar)
}
