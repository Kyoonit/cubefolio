plugins {
    id("fabric-loom") version "1.18.4"
    id("ploceus") version "1.18.5"
}

group = "io.github.kyoonit.mas"

val family = "legacy-1.8"
val agentVersion = providers.gradleProperty("agent_version").get()
val renderRevision = providers.gradleProperty("render_revision").get()
val minecraftVersion = providers.gradleProperty("minecraft_version").get()
val loaderVersion = providers.gradleProperty("loader_version").get()

// Jar name: mas-agent-legacy-1.8-<agent_version>+<minecraft_version>.jar, for example
// mas-agent-legacy-1.8-0.4.0+1.8.9.jar: one jar per version of minecraft_versions (gradle.properties).
version = "$agentVersion+$minecraftVersion"
base.archivesName = "mas-agent-$family"

// What differs between 1.8 and 1.8.9 (wave U5, D-57): GameCalls (two inner classes that Feather
// names PaintingEntity__Motive and WorldSettings__GameMode in 1.8 and PaintingEntity.Motive and
// WorldSettings.GameMode in 1.8.9, the generic BlockState.set of 1.8.9, Enchantment.getKeys giving
// names in 1.8 and identifiers in 1.8.9) and MinecraftMixin (the frame call is GameRenderer.render(F)
// in 1.8, render(FJ) in 1.8.9), one pair per source variant; the rest of src/main is shared and
// compiled against each version. -Pmas_variant forces a variant (scripts/build-agents.mjs --try).
val sourceVariant = providers.gradleProperty("mas_variant").orNull ?: when (minecraftVersion) {
    "1.8" -> "mc180"
    "1.8.9" -> "mc189"
    else -> throw GradleException("legacy-1.8 has no source variant for Minecraft $minecraftVersion (src/mc*/)")
}
check(file("src/$sourceVariant/java").isDirectory) { "no source variant src/$sourceVariant" }
sourceSets.main {
    java.srcDir("src/$sourceVariant/java")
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
    // Minecraft 1.8 runs on Mojang's Java 8 runtime (jre-legacy).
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
