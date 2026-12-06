import java.util.Properties
import java.util.zip.ZipFile

plugins {
    // NeoForge's ModDevGradle: compiles against the game in Mojang's names, which NeoForge runs from
    // 1.20.5 on (D-228): the jar is not remapped and its mixins need no refmap.
    id("net.neoforged.moddev") version "2.0.149"
}

group = "io.github.kyoonit.mas"

val minecraftVersion = providers.gradleProperty("minecraft_version").get()
val neoforgeVersion = providers.gradleProperty("neoforge_version_$minecraftVersion").orNull
    ?: throw GradleException("no neoforge_version_$minecraftVersion in gradle.properties (D-228)")
val agentVersion = providers.gradleProperty("agent_version").get()
val family = "neoforge-1.21.5-1.21.11"

// The render code is the Fabric family's (D-228): its folders are compiled here as they are, without
// its two Fabric files, and its render_revision is this agent's too (same code, same images): a change
// of the Fabric family's render_revision fails this build until this one follows.
val fabricAdapter = providers.gradleProperty("fabric_adapter").get()
val fabricDir = file("../$fabricAdapter")
val renderRevision = providers.gradleProperty("render_revision").get().toInt()
val fabricRenderRevision = Properties().apply {
    fabricDir.resolve("gradle.properties").reader().use { load(it) }
}.getProperty("render_revision")?.toInt()
check(renderRevision == fabricRenderRevision) {
    "render_revision is $renderRevision, $fabricAdapter's is $fabricRenderRevision: they must be equal (D-228)"
}
val fabricPackage = "src/main/java/io/github/kyoonit/mas/adapter/fabric121"
// The Fabric loader entry (replaced by NeoForgeClient), the bridge (generated below), the Fabric
// descriptor and the Fabric family's properties (replaced by this build's).
val fabricOnly = setOf("Fabric121Client.java", "Fabric121Bridge.java", "fabric.mod.json", "mas_agent.properties")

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
    // Substituted by the included build ../../common (Java 8 bytecode, no Minecraft, Gson from the game).
    bundled("io.github.kyoonit.mas:mas-agent-common") { isTransitive = false }
    // compileOnly: at run time the common classes are part of the mod (the jar below, agentCommon for
    // the development launch), never a separate library, which NeoForge up to 1.21.8 keeps out of the
    // mods' module layer (the agent's classes would not see them).
    compileOnly("io.github.kyoonit.mas:mas-agent-common")
}

// Development launch only: the common classes unpacked into a source set of the mod, as the jar holds them.
val unpackAgentCommon = tasks.register<Sync>("unpackAgentCommon") {
    from({ bundled.files.map { zipTree(it) } }) {
        exclude("META-INF/MANIFEST.MF")
    }
    into(layout.buildDirectory.dir("agentCommon"))
    dependsOn(gradle.includedBuild("common").task(":jar"))
}
val agentCommon = sourceSets.create("agentCommon") {
    output.dir(mapOf("builtBy" to unpackAgentCommon), layout.buildDirectory.dir("agentCommon"))
}

// ModDevGradle asks for a toolchain of the game's Java (21) by default; the agent builds need only the
// JDK 25 they run on (agents/README.md), and options.release below gives the game's bytecode.
java.toolchain.languageVersion = JavaLanguageVersion.of(25)
val buildJava = javaToolchains.launcherFor { languageVersion = JavaLanguageVersion.of(25) }
    .map { it.executablePath.asFile.absolutePath }
// Its NeoForm runtime tasks (which build the game jar in Mojang's names) are set to the game's Java
// when ModDevGradle configures them: set them to the JDK 25 once that is done.
afterEvaluate {
    tasks.withType<net.neoforged.nfrtgradle.NeoFormRuntimeTask>().configureEach {
        javaExecutable = buildJava
    }
    tasks.withType<net.neoforged.nfrtgradle.CreateMinecraftArtifacts>().configureEach {
        toolsJavaExecutable = buildJava
    }
    // The development launch runs on the game's Java, as the engine launches it: give Gradle that
    // runtime with -Porg.gradle.java.installations.paths=<java-runtime-delta folder> (agents/README.md).
    tasks.named<JavaExec>("runClient") {
        javaLauncher = javaToolchains.launcherFor { languageVersion = JavaLanguageVersion.of(21) }
    }
}

neoForge {
    version = neoforgeVersion
    runs {
        // A development launch (ModDevGradle's runClient), for the trial that NeoForge loads the
        // agent, applies its mixins and leaves it inert without mas.port and mas.token.
        register("client") {
            client()
            // One game folder per version: each run keeps its own logs and mixin export.
            gameDirectory = file("run/$minecraftVersion")
        }
    }
    mods {
        register("mas_agent") {
            sourceSet(sourceSets.main.get())
            sourceSet(agentCommon)
        }
    }
}

// The source variants of the Fabric family, the same table as its build.gradle.kts (D-57): each
// version compiles src/main with its variant folder and the layers that variant takes.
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
    "1.21.10" -> "mc12109"
    "1.21.8" -> "mc12106"
    "1.21.5" -> "mc12105"
    else -> throw GradleException("$family has no source variant for Minecraft $minecraftVersion")
}
val sourceVariant = sourceVariants[sourceVariantName]
    ?: throw GradleException("no source variant $sourceVariantName (one of ${sourceVariants.keys})")
val variantMixins = sourceVariant.mixins.joinToString("") { ",\n    \"$it\"" }

/**
 * The Fabric bridge with its three loader lines changed: the loader version is NeoForge's, read from
 * the mod list, and the hello names NeoForge. Generated so that everything else the bridge does (facts,
 * capabilities, shutdown) stays the Fabric family's; a change of those lines fails the build here.
 */
val neoforgeBridge = tasks.register("neoforgeBridge") {
    description = "Writes the bridge of this agent from the Fabric family's."
    group = "build"
    val source = fabricDir.resolve("$fabricPackage/Fabric121Bridge.java")
    val out = layout.buildDirectory.dir("generated/neoforgeBridge")
    inputs.file(source)
    outputs.dir(out)
    doLast {
        var text = source.readText()
        val changes = listOf(
            Regex("""import net\.fabricmc\.loader\.api\.FabricLoader;""") to "import net.neoforged.fml.ModList;",
            Regex("""FabricLoader\.getInstance\(\)\.getModContainer\("fabricloader"\)(\s*)""" +
                """\.map\(mod -> mod\.getMetadata\(\)\.getVersion\(\)\.getFriendlyString\(\)\)""") to
                "ModList.get().getModContainerById(\"neoforge\")$1.map(mod -> mod.getModInfo().getVersion().toString())",
            Regex(""""fabric " \+ loaderVersion""") to "\"neoforge \" + loaderVersion",
        )
        for ((pattern, replacement) in changes) {
            val count = pattern.findAll(text).count()
            check(count == 1) { "${source.name}: expected one match of $pattern, found $count" }
            text = text.replace(pattern, replacement)
        }
        check(!text.contains("fabricmc")) { "${source.name} still names Fabric after the changes" }
        val target = out.get().asFile.resolve("io/github/kyoonit/mas/adapter/fabric121/Fabric121Bridge.java")
        target.parentFile.mkdirs()
        target.writeText("// Generated by the neoforgeBridge task of $family from $fabricAdapter. Do not edit.\n$text")
    }
}

sourceSets.main {
    val folders = listOf("main") + sourceVariant.folders
    for (folder in folders) {
        check(fabricDir.resolve("src/$folder/java").isDirectory) { "no source folder $fabricAdapter/src/$folder/java" }
    }
    java.setSrcDirs(folders.map { fabricDir.resolve("src/$it/java") } + listOf(file("src/main/java")))
    java.srcDir(neoforgeBridge)
    resources.setSrcDirs(listOf(fabricDir.resolve("src/main/resources"), file("src/main/resources")))
    val fabricPath = fabricDir.toPath().toAbsolutePath().normalize()
    java.exclude { it.file.toPath().toAbsolutePath().normalize().startsWith(fabricPath) && it.name in fabricOnly }
    resources.exclude { it.file.toPath().toAbsolutePath().normalize().startsWith(fabricPath) && it.name in fabricOnly }
}

tasks.withType<JavaCompile>().configureEach {
    // Minecraft 1.21.5 to 1.21.11 run on Java 21 (their version files ask for java-runtime-delta, 21).
    options.release = 21
    options.encoding = "UTF-8"
    // As the Fabric family (-classfile: the game's libraries are not this code's), and -deprecation:
    // NeoForge marks deprecated the vanilla methods it offers a replacement for (for example
    // ItemBlockRenderTypes.getRenderType, which ignores render types declared by a mod's model), and
    // the shared code calls the vanilla ones on purpose; the Fabric build keeps that warning.
    options.compilerArgs.addAll(
        listOf("-Xlint:all", "-Xlint:-processing", "-Xlint:-classfile", "-Xlint:-deprecation", "-Werror"))
}

tasks.processResources {
    val v = project.version.toString()
    inputs.property("version", v)
    inputs.property("minecraft", minecraftVersion)
    inputs.property("neoforge", neoforgeVersion)
    inputs.property("agentVersion", agentVersion)
    inputs.property("renderRevision", renderRevision)
    inputs.property("variantMixins", variantMixins)
    filesMatching("META-INF/neoforge.mods.toml") {
        expand("version" to v, "minecraft" to minecraftVersion, "neoforge" to neoforgeVersion)
    }
    filesMatching("mas_agent.mixins.json") {
        expand("variantMixins" to variantMixins)
    }
    filesMatching("mas_agent.properties") {
        expand("agentVersion" to agentVersion, "renderRevision" to renderRevision, "loaderVersion" to neoforgeVersion)
    }
}

// The jar the game loads: the game is in Mojang's names at run time, so this jar is not remapped; the
// classes of agents/common hold no Minecraft names and go into it as they are.
tasks.jar {
    from({ bundled.files.map { zipTree(it) } }) {
        exclude("META-INF/MANIFEST.MF")
    }
    dependsOn(gradle.includedBuild("common").task(":jar"))
    duplicatesStrategy = DuplicatesStrategy.FAIL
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

/** The descriptor the engine's agent manifest is built from (contract with the manifest tooling). */
val masDescriptor = tasks.register("masDescriptor") {
    description = "Writes build/mas/agent.json, the description of this agent jar."
    group = "build"
    val jarName = tasks.jar.flatMap { it.archiveFileName }
    val out = layout.buildDirectory.file("mas/agent.json")
    inputs.property("jarName", jarName)
    inputs.property("family", family)
    inputs.property("agentVersion", agentVersion)
    inputs.property("renderRevision", renderRevision)
    inputs.property("minecraft", minecraftVersion)
    inputs.property("loader", neoforgeVersion)
    inputs.property("coverage", coverage?.joinToString(",") ?: "")
    outputs.file(out)
    doLast {
        val covered = coverage?.joinToString(",", prefix = """"coverage":[""", postfix = "],") { "\"$it\"" } ?: ""
        val json = """{"family":"$family","agentVersion":"$agentVersion","renderRevision":$renderRevision,""" +
            """"protocol":[1],"gameVersions":["$minecraftVersion"],$covered""" +
            """"loader":{"kind":"neoforge","version":"$neoforgeVersion"},"jar":"libs/${jarName.get()}"}"""
        out.get().asFile.apply { parentFile.mkdirs() }.writeText(json + "\n")
    }
}

/** Fails if the jar is not a self-contained NeoForge mod in Mojang's names, or disagrees with the descriptor. */
val verifyJar = tasks.register("verifyJar") {
    description = "Checks that the jar holds the mod, the common agent classes and nothing of the game or of Fabric."
    group = "verification"
    val jarFile = tasks.jar.flatMap { it.archiveFile }
    inputs.file(jarFile)
    dependsOn(tasks.jar, masDescriptor)
    doLast {
        ZipFile(jarFile.get().asFile).use { zip ->
            val names = zip.entries().asSequence().map { it.name }.toList()
            for (required in listOf(
                "META-INF/neoforge.mods.toml",
                "mas_agent.mixins.json",
                "mas_agent.properties",
                "io/github/kyoonit/mas/session/MasAgent.class",
                "io/github/kyoonit/mas/protocol/MessageCodec.class",
                "io/github/kyoonit/mas/adapter/fabric121/NeoForgeClient.class",
                "io/github/kyoonit/mas/adapter/fabric121/Fabric121Bridge.class",
                "io/github/kyoonit/mas/adapter/fabric121/render/Fabric121RenderBackend.class",
                "catalog/assemblies.json",
                "catalog/entities.json",
            )) {
                check(required in names) { "jar lacks $required" }
            }
            check("fabric.mod.json" !in names && "io/github/kyoonit/mas/adapter/fabric121/Fabric121Client.class" !in names) {
                "jar holds the Fabric entry"
            }
            check(names.none { it.startsWith("com/google/") || it.startsWith("net/minecraft/") }) {
                "jar bundles game or Gson classes"
            }
            check(names.none { it.endsWith(".jar") || it.endsWith(".png") }) { "jar holds a binary asset" }
            val properties = zip.getInputStream(zip.getEntry("mas_agent.properties")).reader().readText()
            check(properties.contains("family=$family") && properties.contains("loaderVersion=$neoforgeVersion")) {
                "mas_agent.properties is not this family's"
            }
            // NeoForge runs Mojang's names (D-228): no class may name Fabric or an intermediary class.
            for (entry in names.filter { it.endsWith(".class") }) {
                val text = zip.getInputStream(zip.getEntry(entry)).readBytes().toString(Charsets.ISO_8859_1)
                check(!text.contains("net/fabricmc/")) { "$entry names Fabric" }
                check(!text.contains("net/minecraft/class_")) { "$entry names an intermediary class" }
            }
            val mixins = names.filter { it.startsWith("io/github/kyoonit/mas/adapter/fabric121/mixin/") && it.endsWith(".class") }
            check(mixins.isNotEmpty()) { "jar holds no mixin class" }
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
