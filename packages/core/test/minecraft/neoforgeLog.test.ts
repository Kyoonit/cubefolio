// Wave U6C (D-233): what FancyModLoader writes when it refuses a launch, read from the game's log. Every
// line below is built from FML's own format strings (loader 3.0.45, 4.0.45, 12.0.17: ModSorter,
// UniqueModListBuilder, ModLoader, FMLModContainer, Entrypoint, FatalErrorReporting, lang/en_us.json) and
// NeoForge's (ClientModLoader, CrashReportExtender), under Mojang's client log4j pattern the game runs with.
import { describe, expect, it } from 'vitest'
import {
  mayHoldNeoForgeRefusal,
  NEOFORGE_FAILURE_MESSAGE_MAX,
  neoforgeFailureMessage,
  neoforgeLogTail,
  readNeoForgeLog,
} from '../../src/minecraft/neoforgeLog.ts'

const log = (...lines: string[]) => `${lines.join('\n')}\n`

/** 21.1.268 (FML 4.0.45): a mod whose required dependency is absent. */
const MISSING_21_1 = log(
  '[12:00:00] [main/INFO]: ModLauncher running: args [--launchTarget, forgeclient, --fml.fmlVersion, 4.0.45]',
  '[12:00:02] [main/INFO]: ',
  '     Mod List:',
  '\t\tName Version (Mod Id)',
  '',
  '\t\tCubefolio Agent 0.1.0 (mas_agent)',
  '\t\tMinecraft 1.21.1 (minecraft)',
  '\t\tNeoForge 21.1.268 (neoforge)',
  '\t\tTest Missing 1.0.0 (mas_t_missing)',
  '[12:00:02] [main/ERROR]: Missing or unsupported mandatory dependencies:',
  "\tMod ID: 'mas_t_dep', Requested by: 'mas_t_missing', Expected range: '[1.0,)', Actual version: '[MISSING]'",
  '[12:00:09] [main/FATAL]: Error during pre-loading phase: Mod §emas_t_missing§r requires §6mas_t_dep§r §o1.0 or above§r',
  '§7Currently, §6mas_t_dep§r§7 is §onot installed§r',
  '',
  '[12:00:10] [Render thread/FATAL]: Crash report saved to C:\\inst\\game\\crash-reports\\crash-2026-12-05_12.00.10-fml.txt',
)

describe('readNeoForgeLog', () => {
  it("reads the mod list and FML's refusal of a missing dependency, its screen text first", () => {
    const summary = readNeoForgeLog(MISSING_21_1)
    expect(summary.refused).toBe(true)
    expect(summary.mods?.list).toEqual([
      { name: 'Cubefolio Agent', version: '0.1.0', id: 'mas_agent' },
      { name: 'Minecraft', version: '1.21.1', id: 'minecraft' },
      { name: 'NeoForge', version: '21.1.268', id: 'neoforge' },
      { name: 'Test Missing', version: '1.0.0', id: 'mas_t_missing' },
    ])
    expect(summary.errors.map((e) => [e.kind, e.modId, e.source])).toEqual([
      ['missing-dependency', 'mas_t_missing', 'detail'],
      ['missing-dependency', 'mas_t_missing', 'issue'],
    ])
    expect(neoforgeFailureMessage(summary)).toBe(
      'Mod mas_t_missing requires mas_t_dep 1.0 or above. Currently, mas_t_dep is not installed',
    )
  })

  it("gives the sorter's own line while the game has not reached its error screen yet", () => {
    const early = MISSING_21_1.split('[12:00:09]')[0] ?? ''
    const summary = readNeoForgeLog(early)
    expect(summary.refused).toBe(true)
    expect(neoforgeFailureMessage(summary)).toBe(
      "Missing or unsupported mandatory dependencies: Mod ID: 'mas_t_dep', Requested by: 'mas_t_missing', Expected range: '[1.0,)', Actual version: '[MISSING]'",
    )
  })

  it('reads incompatible and optional dependencies, duplicates and cycles', () => {
    const summary = readNeoForgeLog(
      log(
        '[12:00:02] [main/ERROR]: Unsupported installed optional dependencies:',
        "\tMod ID: 'mas_t_lib', Requested by: 'mas_t_opt', Expected range: '[2.0,)', Actual version: '1.0.0'",
        '[12:00:02] [main/ERROR]: Incompatibilities between mods:',
        "\tMod 'mas_t_enemy' is incompatible with 'mas_t_lib', versions: '[1,)'; Version found: '1.0.0'",
        '[12:00:02] [main/ERROR]: Found duplicate mods:',
        'ERROR: fml.modloadingissue.duplicate_mod [mas_t_twin; a.jar, b.jar]ERROR: fml.modloadingissue.duplicate_mod [mas_t_other; c.jar, d.jar]',
        '[12:00:02] [main/ERROR]: Mod Sorting failed.',
        'Detected Cycles: [[mas_t_a, mas_t_b]]',
        '',
      ),
    )
    expect(summary.refused).toBe(true)
    expect(summary.errors.map((e) => [e.kind, e.modId])).toEqual([
      ['optional-dependency', 'mas_t_opt'],
      ['incompatible', 'mas_t_enemy'],
      ['duplicate-mod', 'mas_t_twin'],
      ['duplicate-mod', 'mas_t_other'],
      ['dependency-cycle', null],
    ])
    expect(summary.errors[4]?.message).toBe('Mod Sorting failed. Detected Cycles: [[mas_t_a, mas_t_b]]')
  })

  it('reads FML 10+ "Failed to start FML" with the issues of its ModLoadingException', () => {
    const summary = readNeoForgeLog(
      log(
        '[12:00:00] [main/INFO]: Starting FancyModLoader version 10.0.36 (CLIENT in PROD)',
        '[12:00:01] [main/ERROR]: File §ebad.jar§r is not a jar file',
        '[12:00:01] [main/ERROR]: Failed to start FML: net.neoforged.fml.ModLoadingException: Loading errors encountered:',
        '\t- File bad.jar is not a jar file',
        '\t- Mod mas_t_missing requires mas_t_dep 1.0 or above',
        '\t  Currently, mas_t_dep is not installed',
        'Loading warnings encountered:',
        '\t- File fabric.jar is a Fabric mod and cannot be loaded',
        '',
        '\tat net.neoforged.fml.loading.FMLLoader.create(FMLLoader.java:363)',
      ),
    )
    expect(summary.fml?.version).toBe('10.0.36')
    expect(summary.refused).toBe(true)
    expect(summary.errors.map((e) => [e.kind, e.modId, e.message])).toEqual([
      ['broken-file', null, 'File bad.jar is not a jar file'],
      [
        'missing-dependency',
        'mas_t_missing',
        'Mod mas_t_missing requires mas_t_dep 1.0 or above. Currently, mas_t_dep is not installed',
      ],
    ])
    expect(neoforgeFailureMessage(summary)).toBe('File bad.jar is not a jar file')
  })

  it("reads FML 12's fatal startup error printed on stderr under CI", () => {
    const summary = readNeoForgeLog(
      log(
        '<log4j:Event logger="net.neoforged.fml.startup.Entrypoint" timestamp="1" level="INFO" thread="main">',
        '  <log4j:Message><![CDATA[JVM Uptime at startup: 512ms]]></log4j:Message>',
        '</log4j:Event>',
        'There was a fatal startup error:',
        'Mod mas_t_missing requires mas_t_dep 1.0 or above',
        'Currently, mas_t_dep is not installed',
      ),
    )
    expect(summary.refused).toBe(true)
    expect(neoforgeFailureMessage(summary)).toBe(
      'Mod mas_t_missing requires mas_t_dep 1.0 or above. Currently, mas_t_dep is not installed',
    )
  })

  it("reads FML 3's issue as its translation key, after the sorter's English line", () => {
    const summary = readNeoForgeLog(
      log(
        '[12:00:09] [main/FATAL]: Error during pre-loading phase: ERROR: fml.modloading.missingdependency [mas_t_dep; mas_t_missing; [1.0,); null; Optional.empty]',
      ),
    )
    expect(summary.errors).toEqual([
      {
        kind: 'missing-dependency',
        modId: 'mas_t_missing',
        message: 'ERROR: fml.modloading.missingdependency [mas_t_dep; mas_t_missing; [1.0,); null; Optional.empty]',
        text: '[12:00:09] [main/FATAL]: Error during pre-loading phase: ERROR: fml.modloading.missingdependency [mas_t_dep; mas_t_missing; [1.0,); null; Optional.empty]',
        source: 'issue-key',
      },
    ])
    expect(neoforgeFailureMessage(summary)).toMatch(/^ERROR: fml\.modloading\.missingdependency/)
  })

  it('names the class that cannot load rather than "Failed to wait for future"', () => {
    const summary = readNeoForgeLog(
      log(
        '[12:00:09] [modloading-worker-0/ERROR]: Failed to load class com.example.NewJava',
        'java.lang.UnsupportedClassVersionError: com/example/NewJava has been compiled by a more recent version of the Java Runtime (class file version 69.0), this version of the Java Runtime only recognizes class file versions up to 65.0',
        '\tat java.base/java.lang.ClassLoader.defineClass1(Native Method)',
        '[12:00:09] [main/FATAL]: Failed to wait for future Mod Construction, 1 errors found',
      ),
    )
    expect(summary.refused).toBe(true)
    expect(summary.errors.map((e) => [e.kind, e.source])).toEqual([
      ['class-loading', 'detail'],
      ['loading-error', 'generic'],
    ])
    expect(neoforgeFailureMessage(summary)).toMatch(
      /^Failed to load class com\.example\.NewJava: java\.lang\.UnsupportedClassVersionError: /,
    )
  })

  it('reads mixin and constructor failures with their mod id', () => {
    const summary = readNeoForgeLog(
      log(
        '[12:00:09] [modloading-worker-0/ERROR]: Failed to apply mixin. Mixin Class: com.example.mixin.Bad, ModID: mas_t_mixin',
        'org.spongepowered.asm.mixin.throwables.MixinApplyError: bad target',
        '[12:00:09] [modloading-worker-0/ERROR]: Failed to create mod instance. ModID: mas_t_boom, class com.example.Boom',
        'java.lang.IllegalStateException: boom',
        '[12:00:09] [main/FATAL]: Failed to wait for future Mod Construction, 2 errors found',
      ),
    )
    expect(summary.errors.slice(0, 2).map((e) => [e.kind, e.modId, e.message])).toEqual([
      [
        'mixin',
        'mas_t_mixin',
        'Failed to apply mixin. Mixin Class: com.example.mixin.Bad, ModID: mas_t_mixin: org.spongepowered.asm.mixin.throwables.MixinApplyError: bad target',
      ],
      [
        'mod-crashed',
        'mas_t_boom',
        'Failed to create mod instance. ModID: mas_t_boom, class com.example.Boom: java.lang.IllegalStateException: boom',
      ],
    ])
  })

  it('sees no refusal in warnings, discouraged mods or an ordinary launch', () => {
    const summary = readNeoForgeLog(
      log(
        '[12:00:01] [main/WARN]: Skipping jar. File fabric.jar is a Fabric mod and cannot be loaded',
        '[12:00:02] [main/ERROR]: Conflicts between mods:',
        "\tMod 'mas_t_a' discourages 'mas_t_b', versions: '[1,)'; Version found: '1.0.0'",
        '\tIssues may arise. Continue at your own risk.',
        '[12:00:20] [Render thread/WARN]: Mods loaded with 2 warning(s)',
        '[12:00:20] [Render thread/WARN]: fml.modloadingissue.brokenfile.fabric [fabric.jar]',
        '[12:00:21] [Render thread/ERROR]: Failed to load something unrelated',
      ),
    )
    expect(summary.refused).toBe(false)
    expect(neoforgeFailureMessage(summary)).toBeNull()
  })

  it("reads FML's own layout too", () => {
    const summary = readNeoForgeLog(
      log(
        '[05Dec2026 12:00:09.123] [main/FATAL] [net.neoforged.fml.ModLoader/CORE]: Error during pre-loading phase: Detected a mod dependency cycle: mas_t_a, mas_t_b',
      ),
    )
    expect(summary.errors.map((e) => [e.kind, e.message])).toEqual([
      ['dependency-cycle', 'Detected a mod dependency cycle: mas_t_a, mas_t_b'],
    ])
  })

  it("reads Mixin's FATAL apply failure, the only trace of a game that then exits by itself (real trial)", () => {
    const failed =
      "Mixin apply for mod mas_t_mixin failed mas_t_mixin.mixins.json:MissingMethodMixin from mod mas_t_mixin -> net.minecraft.client.Minecraft: org.spongepowered.asm.mixin.injection.throwables.InvalidInjectionException Critical injection failure: @Inject annotation on mas$never could not find any targets matching 'mas$doesNotExist'"
    const line = `[05Dec2026 20:01:11.351] [Render thread/FATAL] [mixin/]: ${failed}`
    const summary = readNeoForgeLog(
      log(
        line,
        'org.spongepowered.asm.mixin.injection.throwables.InvalidInjectionException: Critical injection failure',
      ),
    )
    expect(summary.refused).toBe(true)
    expect(summary.errors.map((e) => [e.kind, e.modId])).toEqual([['mixin', 'mas_t_mixin']])
    expect(neoforgeFailureMessage(summary)).toBe(failed)
    expect(mayHoldNeoForgeRefusal(line)).toBe(true)
    // Only FATAL: the same words at another level are not this failure.
    expect(readNeoForgeLog(log(`[12:00:00] [main/ERROR]: ${failed}`)).refused).toBe(false)
  })

  it("reads LanguageProviderLoader's missing language seconds before the pre-loading refusal (real trial)", () => {
    const missing = 'Missing language javafml version [99,) wanted by loader-too-new.jar, found 4.0.45'
    const early = `[05Dec2026 19:43:02.126] [main/ERROR] [net.neoforged.fml.loading.LanguageProviderLoader/LOADING]: ${missing}`
    expect(mayHoldNeoForgeRefusal(early)).toBe(true)
    const alone = readNeoForgeLog(log(early))
    expect(alone.refused).toBe(true)
    expect(neoforgeFailureMessage(alone)).toBe(missing)
    // Once FML's issue is there, its sentence wins.
    const later = readNeoForgeLog(
      log(
        early,
        '[05Dec2026 19:43:09.000] [Render thread/FATAL] [net.neoforged.fml.ModLoader/CORE]: Error during pre-loading phase: Mod File mods\\loader-too-new.jar needs language provider javafml:99 or above to load. We have found 4.0.45',
      ),
    )
    expect(neoforgeFailureMessage(later)).toBe(
      'Mod File mods\\loader-too-new.jar needs language provider javafml:99 or above to load. We have found 4.0.45',
    )
  })

  it('bounds the sentence', () => {
    const long = `Error during pre-loading phase: Mod a requires ${'b'.repeat(900)}`
    const message = neoforgeFailureMessage(readNeoForgeLog(log(`[12:00:00] [main/FATAL]: ${long}`))) ?? ''
    expect(message).toHaveLength(NEOFORGE_FAILURE_MESSAGE_MAX)
    expect(message.endsWith('…')).toBe(true)
  })
})

describe('mayHoldNeoForgeRefusal', () => {
  it('spots the lines of a refusal and nothing else', () => {
    expect(mayHoldNeoForgeRefusal(MISSING_21_1)).toBe(true)
    expect(mayHoldNeoForgeRefusal('There was a fatal startup error:\n')).toBe(true)
    expect(mayHoldNeoForgeRefusal('[12:00:00] [main/INFO]: Setting user: Player\n')).toBe(false)
  })
})

describe('neoforgeLogTail', () => {
  it("keeps FML's lines, errors and the mod list, and cuts long stack traces", () => {
    const frames = Array.from({ length: 30 }, (_, i) => `\tat a.B.c${String(i)}(B.java:1)`)
    const text = log(
      '[12:00:00] [main/INFO]: Setting user: Player',
      MISSING_21_1.trimEnd(),
      '[12:00:11] [Render thread/ERROR]: boom',
      'java.lang.IllegalStateException: boom',
      ...frames,
    )
    const tail = neoforgeLogTail(text, 1000)
    expect(tail).not.toContain('Setting user')
    expect(tail).toContain('     Mod List:')
    expect(tail).toContain('Error during pre-loading phase')
    expect(tail).toContain('\t[Cubefolio: 20 more lines of this stack trace left out]')
    expect(neoforgeLogTail(text, 3).split('\n')[0]).toMatch(/^\[Cubefolio: \d+ earlier lines left out\]$/)
    expect(neoforgeLogTail('[12:00:00] [main/INFO]: Setting user: Player\n', 10)).toBe('')
  })
})
