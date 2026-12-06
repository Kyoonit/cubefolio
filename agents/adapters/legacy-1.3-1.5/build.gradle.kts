plugins {
    id("fabric-loom") version "1.18.4"
    id("ploceus") version "1.18.5"
}

group = "io.github.kyoonit.mas"

val family = "legacy-1.3-1.5"
val agentVersion = providers.gradleProperty("agent_version").get()
val renderRevision = providers.gradleProperty("render_revision").get()
val minecraftVersion = providers.gradleProperty("minecraft_version").get()
val loaderVersion = providers.gradleProperty("loader_version").get()

// Jar name: mas-agent-legacy-1.3-1.5-<agent_version>+<minecraft_version>.jar, for example
// mas-agent-legacy-1.3-1.5-0.1.0+1.5.2.jar (one jar per version of minecraft_versions)
version = "$agentVersion+$minecraftVersion"
base.archivesName = "mas-agent-$family"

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
    // Minecraft 1.3 to 1.5 have no Gson (it came with 1.6), and agents/common declares it compileOnly: the
    // jar carries Gson 2.2.4, the version 1.7 and 1.8 ship, unrelocated (nothing else in the game
    // defines com.google.gson; Mixin uses its own shaded copy).
    implementation("com.google.code.gson:gson:2.2.4")
    bundled("com.google.code.gson:gson:2.2.4") { isTransitive = false }
    implementation("io.github.kyoonit.mas:mas-agent-common")
    bundled("io.github.kyoonit.mas:mas-agent-common") { isTransitive = false }
}

// What differs inside the family (wave U5B, D-57), one jar per version (minecraft_versions in
// gradle.properties, built in turn by scripts/build-agents.mjs). A source variant (src/mc*) holds the
// mixin configuration of its versions (resources) and, for 1.5 and 1.3, the class Era and the mixins
// of that era; the other folders hold what several eras share:
//   era14      Era and the compass of 1.4.2 to 1.4.7
//   dyn14      1.3 and 1.4: the fixed atlases (terrain.png, gui/items.png) and their dynamic textures
//   wither     1.4.2 and later: the wither
//   since146   1.4.6 and later: the Christmas chest, the enchanted book (Books)
//   before146  before 1.4.6: no enchanted book (Books)
//   hitbox     1.4.4 and later: the entity hitboxes (F3+B), off during an entity pass (Hitboxes)
//   nohitbox   before 1.4.4: no hitboxes (Hitboxes)
// The rest is shared (src/main). -Pmas_variant forces a variant (scripts/build-agents.mjs --try tries
// each src/mc*).
val sourceVariant = providers.gradleProperty("mas_variant").orNull ?: when (minecraftVersion) {
    "1.5.1", "1.5.2" -> "mc150"
    "1.4.6", "1.4.7" -> "mc146"
    "1.4.4", "1.4.5" -> "mc144"
    "1.4.2" -> "mc142"
    "1.3.1", "1.3.2" -> "mc130"
    else -> throw GradleException("$family has no source variant for Minecraft $minecraftVersion (src/mc*/)")
}
val sourceFolders = listOf(sourceVariant) + when (sourceVariant) {
    "mc150" -> listOf("wither", "since146", "hitbox")
    "mc146" -> listOf("era14", "dyn14", "wither", "since146", "hitbox")
    "mc144" -> listOf("era14", "dyn14", "wither", "before146", "hitbox")
    "mc142" -> listOf("era14", "dyn14", "wither", "before146", "nohitbox")
    "mc130" -> listOf("dyn14", "before146", "nohitbox")
    else -> throw GradleException("unknown source variant $sourceVariant")
}
for (folder in sourceFolders) {
    check(file("src/$folder").isDirectory) { "no source folder src/$folder" }
}
sourceSets.main {
    for (folder in sourceFolders) {
        if (file("src/$folder/java").isDirectory) {
            java.srcDir("src/$folder/java")
        }
        if (file("src/$folder/resources").isDirectory) {
            resources.srcDir("src/$folder/resources")
        }
    }
}
// A folder's resources replace the shared file of the same path: 1.3 has no wither skeleton, zombie
// villager nor baby zombie, so its entity catalog lists no variant for them
// (src/mc130/resources/catalog/entities.json).
val commonResources = file("src/main/resources")
val folderResources = sourceFolders.map { file("src/$it/resources") }.filter { it.isDirectory }
tasks.processResources {
    eachFile {
        if (file.startsWith(commonResources) && folderResources.any { it.resolve(path).isFile }) {
            exclude()
        }
    }
}

tasks.withType<JavaCompile>().configureEach {
    // Minecraft 1.3 to 1.5 run on Mojang's Java 8 runtime (jre-legacy).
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

// The render types a real trial proved for this version, when it proved only some (wave U4, D-158):
// "coverage_<version>=inventory,blockstate" in gradle.properties. Without that line, the three.
val renderTypes = listOf("inventory", "blockstate", "entity")
val coverage = providers.gradleProperty("coverage_$minecraftVersion").orNull?.let { line ->
    val types = line.split(',').map { it.trim() }
    check(types.isNotEmpty() && types.all { it in renderTypes } && types.toSet().size == types.size) {
        "coverage_$minecraftVersion must list some of ${renderTypes.joinToString(", ")}, each once"
    }
    types
}

// Descriptor read by scripts/build-agents.mjs to write agents/dist/agents.json (contract with the manifest).
val agentDescriptor = tasks.register("agentDescriptor") {
    description = "Writes build/mas/agent.json."
    val jarName = "mas-agent-$family-${project.version}.jar"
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
            "\"loader\":{\"kind\":\"ornithe\",\"version\":\"$loaderVersion\"},\"jar\":\"libs/$jarName\"}\n"
        val file = output.get().asFile
        file.parentFile.mkdirs()
        file.writeText(json)
    }
}

tasks.build {
    dependsOn(agentDescriptor)
}
