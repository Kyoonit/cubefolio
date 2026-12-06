plugins {
    id("fabric-loom") version "1.18.4"
    id("ploceus") version "1.18.5"
}

group = "io.github.kyoonit.mas"

val family = "legacy-1.0-1.2"
val agentVersion = providers.gradleProperty("agent_version").get()
val renderRevision = providers.gradleProperty("render_revision").get()
val minecraftVersion = providers.gradleProperty("minecraft_version").get()
val loaderVersion = providers.gradleProperty("loader_version").get()
// Ornithe's id of the game: its version manifest, Feather and Calamus call Mojang's 1.0 "1.0.0" (the
// same client jar; the engine asks Ornithe's meta server for 1.0.0 too, loaderInstaller.ts). The jar
// and its descriptor keep Mojang's id.
val ornitheVersion = if (minecraftVersion == "1.0") "1.0.0" else minecraftVersion

// Jar name: mas-agent-legacy-1.0-1.2-<agent_version>+<minecraft>.jar, for example mas-agent-legacy-1.0-1.2-0.1.0+1.2.5.jar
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
    minecraft("com.mojang:minecraft:$ornitheVersion")
    mappings(ploceus.featherMappings(providers.gradleProperty("feather_build").get()))
    modImplementation("net.fabricmc:fabric-loader:$loaderVersion")
    // Minecraft 1.0 to 1.2.5 have no Gson (it came with 1.6), and agents/common declares it compileOnly: the
    // jar carries Gson 2.2.4, the version 1.7 and 1.8 ship, unrelocated (nothing else in the game
    // defines com.google.gson; Mixin uses its own shaded copy).
    implementation("com.google.code.gson:gson:2.2.4")
    bundled("com.google.code.gson:gson:2.2.4") { isTransitive = false }
    implementation("io.github.kyoonit.mas:mas-agent-common")
    bundled("io.github.kyoonit.mas:mas-agent-common") { isTransitive = false }
}

// What differs inside the family (wave U5B, D-57), one jar per version (minecraft_versions in
// gradle.properties, built in turn by scripts/build-agents.mjs): the class Era, one per source variant
//   mc110  1.1 to 1.2.5: superflat studio world, languages, spawn eggs, head yaw, two-pass items
//   mc100  1.0: none of these
// The rest is shared (src/main). -Pmas_variant forces a variant (scripts/build-agents.mjs --try tries
// each src/mc*).
val sourceVariant = providers.gradleProperty("mas_variant").orNull ?: when (minecraftVersion) {
    "1.1", "1.2.1", "1.2.2", "1.2.3", "1.2.4", "1.2.5" -> "mc110"
    "1.0" -> "mc100"
    else -> throw GradleException("$family has no source variant for Minecraft $minecraftVersion (src/mc*/)")
}
check(file("src/$sourceVariant/java").isDirectory) { "no source variant src/$sourceVariant" }
sourceSets.main {
    java.srcDir("src/$sourceVariant/java")
}

tasks.withType<JavaCompile>().configureEach {
    // Minecraft 1.0 to 1.2.5 run on Mojang's Java 8 runtime (jre-legacy).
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
    inputs.property("minecraft", ornitheVersion)
    filesMatching("fabric.mod.json") {
        // The game as the loader knows it (-Dfabric.gameVersion of the Ornithe profile).
        expand("version" to v, "minecraft" to ornitheVersion)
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
