import java.util.zip.ZipFile

plugins {
    // The remapping Loom plugin: Minecraft 1.20.1 is obfuscated, read with Mojang's official mappings
    // and shipped in Fabric's intermediary names (wave 05, lot A3).
    id("fabric-loom") version "1.19.6"
}

group = "io.github.kyoonit.mas"

val minecraftVersion = providers.gradleProperty("minecraft_version").get()
val loaderVersion = providers.gradleProperty("loader_version").get()
val agentVersion = providers.gradleProperty("agent_version").get()
val renderRevision = providers.gradleProperty("render_revision").get().toInt()
val family = "fabric-1.19.3-1.20.4"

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

tasks.withType<JavaCompile>().configureEach {
    // Minecraft 1.20.1 runs on Java 17 (version file, java-runtime-gamma).
    options.release = 17
    options.encoding = "UTF-8"
    // -classfile: the warnings on the class files of the game's libraries (JOML is built for Java 1.2,
    // Gson refers to Error Prone annotations it does not ship) are not about this code. -options: the
    // JDK 25 compiler warns that release 17 will be removed one day.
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
    outputs.file(out)
    doLast {
        val json = """{"family":"$family","agentVersion":"$agentVersion","renderRevision":$renderRevision,""" +
            """"protocol":[1],"gameVersions":["$minecraftVersion"],""" +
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
                "mas_agent.mixins.json",
                "io/github/kyoonit/mas/session/MasAgent.class",
                "io/github/kyoonit/mas/protocol/MessageCodec.class",
                "io/github/kyoonit/mas/adapter/fabric120/Fabric120Client.class",
                "io/github/kyoonit/mas/adapter/fabric120/render/Fabric120RenderBackend.class",
                "io/github/kyoonit/mas/adapter/fabric120/render/GlCanvas.class",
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
                it.startsWith("io/github/kyoonit/mas/adapter/fabric120/mixin/") && it.endsWith(".class")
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
