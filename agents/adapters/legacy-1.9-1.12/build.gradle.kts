plugins {
    id("fabric-loom") version "1.18.4"
    id("ploceus") version "1.18.5"
}

group = "io.github.kyoonit.mas"

val family = "legacy-1.9-1.12"
val agentVersion = providers.gradleProperty("agent_version").get()
val renderRevision = providers.gradleProperty("render_revision").get()
val minecraftVersion = providers.gradleProperty("minecraft_version").get()
val loaderVersion = providers.gradleProperty("loader_version").get()

// Jar name: mas-agent-legacy-1.9-1.12-<agent_version>+<minecraft_version>.jar, for example
// mas-agent-legacy-1.9-1.12-0.5.0+1.11.2.jar: one jar per version of minecraft_versions (gradle.properties).
version = "$agentVersion+$minecraftVersion"
base.archivesName = "mas-agent-$family"

// What differs between the versions (wave U5, D-57): GameCalls (entity registry, creative tabs and
// search list, empty stacks, the enchanted book, beds with or without a block entity, shulker
// boxes, the weather rule) and the banner and chest renderer mixins (their render method gained an
// alpha argument in 1.12), one set per source variant; the rest of src/main is shared and compiled
// against each version. -Pmas_variant forces a variant (scripts/build-agents.mjs --try).
val sourceVariant = providers.gradleProperty("mas_variant").orNull ?: when (minecraftVersion) {
    "1.12.2" -> "mc112"
    "1.11.2" -> "mc111"
    "1.10.2" -> "mc110"
    "1.9.4" -> "mc109"
    else -> throw GradleException("legacy-1.9-1.12 has no source variant for Minecraft $minecraftVersion (src/mc*/)")
}
check(file("src/$sourceVariant/java").isDirectory) { "no source variant src/$sourceVariant" }
sourceSets.main {
    java.srcDir("src/$sourceVariant/java")
}
// A variant's resources replace the shared file of the same path: before 1.11 the entity catalog
// names the types by their registered names (src/mc110/resources/catalog/entities.json).
val variantResources = file("src/$sourceVariant/resources")
if (variantResources.isDirectory) {
    sourceSets.main {
        resources.srcDir(variantResources)
    }
    val sharedResources = file("src/main/resources")
    tasks.processResources {
        eachFile {
            if (file.startsWith(sharedResources) && variantResources.resolve(path).isFile) {
                exclude()
            }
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
    // Gson comes from the game (2.2.4); agents/common declares it compileOnly.
    implementation("io.github.kyoonit.mas:mas-agent-common")
    bundled("io.github.kyoonit.mas:mas-agent-common") { isTransitive = false }
}

tasks.withType<JavaCompile>().configureEach {
    // Minecraft 1.9.4 to 1.12.2 run on Mojang's Java 8 runtime (jre-legacy).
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
    outputs.file(output)
    doLast {
        val json = "{\"family\":\"$family\",\"agentVersion\":\"$agentVersion\",\"renderRevision\":$renderRevision," +
            "\"protocol\":[1],\"gameVersions\":[\"$minecraftVersion\"]," +
            "\"loader\":{\"kind\":\"ornithe\",\"version\":\"$loaderVersion\"},\"jar\":\"libs/$jarName\"}\n"
        val file = output.get().asFile
        file.parentFile.mkdirs()
        file.writeText(json)
    }
}

tasks.build {
    dependsOn(agentDescriptor)
}
