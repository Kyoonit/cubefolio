import org.gradle.api.tasks.testing.logging.TestExceptionFormat

plugins {
    `java-library`
}

group = "io.github.kyoonit.mas"
version = "0.0.1"

/** Gson of Minecraft 1.8, the oldest the game ships: the code may use only its API. */
val gsonOfTheGame = "2.2.4"
/** Newest Gson, run against the same tests: its reader and writer must not change any verdict. */
val gsonLatest = "2.15.0"

val gsonLatestRuntime = configurations.create("gsonLatestRuntime")

dependencies {
    // Provided by the game at run time, never bundled.
    compileOnly("com.google.code.gson:gson:$gsonOfTheGame")
    testImplementation("com.google.code.gson:gson:$gsonOfTheGame")
    testImplementation(platform("org.junit:junit-bom:5.14.5"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
    gsonLatestRuntime("com.google.code.gson:gson:$gsonLatest")
}

tasks.withType<JavaCompile>().configureEach {
    // Every Minecraft since 1.8 runs on Java 8 or later. -Xlint:-options silences the notice that
    // release 8 is obsolete on recent JDKs; every other warning fails the build.
    options.release = 8
    options.encoding = "UTF-8"
    options.compilerArgs.addAll(listOf("-Xlint:all", "-Xlint:-options", "-Werror"))
}

val protocolFixtures = layout.projectDirectory.dir("../../tests/fixtures/protocol")

tasks.withType<Test>().configureEach {
    useJUnitPlatform()
    systemProperty("mas.protocolFixtures", protocolFixtures.asFile.absolutePath)
    inputs.dir(protocolFixtures).withPropertyName("protocolFixtures").withPathSensitivity(PathSensitivity.RELATIVE)
    testLogging {
        events("failed", "skipped")
        exceptionFormat = TestExceptionFormat.FULL
    }
}

val testLatestGson = tasks.register<Test>("testLatestGson") {
    description = "Runs the tests with Gson $gsonLatest instead of $gsonOfTheGame."
    group = LifecycleBasePlugin.VERIFICATION_GROUP
    testClassesDirs = sourceSets.test.get().output.classesDirs
    classpath = sourceSets.test.get().runtimeClasspath.filter { !it.name.startsWith("gson-") } + gsonLatestRuntime
    shouldRunAfter(tasks.test)
}

tasks.check {
    dependsOn(testLatestGson)
}
