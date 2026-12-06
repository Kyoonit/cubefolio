// Wave U6B (D-227): what Fabric Loader 0.20.1 writes into the game's log (logs/latest.log) about a
// launch. Every text here is built from the loader's own formats: `Knot.init` ("Loading %s %s with Fabric
// Loader %s"), `FabricLoaderImpl.dumpModList0` (the tree of "Loading N mods:"), `ModResolver` and
// `ResultAnalyzer.addErrorToList` with the root `Messages.properties` (resolution.*), `FormattedException`
// main texts (exception.*), `FabricLoaderImpl.invokeEntrypoints` ("provided by"), Mixin's
// `MixinProcessor.ErrorPhase.getLogMessage` ("Mixin %s for mod %s failed %s: %s %s") and the two line
// heads the game uses: Minecraft's log4j pattern `[%d{HH:mm:ss}] [%t/%level]: ` and Fabric's
// `ConsoleLogHandler` `[%tT] [%s] [%s/%s]: ` (versions without log4j). Two failures are copied from real
// trial logs (.mas-data/u4-trial and u5-trial, 2026-12-04 and 05).
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { fabricFailureMessage, fabricLogTail, readFabricLog, readLogTail } from '../../src/minecraft/fabricLog.ts'

const at = (level: string, message: string, thread = 'main') => `[12:00:00] [${thread}/${level}]: ${message}`
const lines = (...all: string[]) => `${all.join('\n')}\n`
const FRAMES = [
  '\tat net.fabricmc.loader.impl.FormattedException.ofLocalized(FormattedException.java:51) ~[fabric-loader-0.20.1.jar:?]',
  '\tat net.fabricmc.loader.impl.FabricLoaderImpl.load(FabricLoaderImpl.java:207) ~[fabric-loader-0.20.1.jar:?]',
  '\tat net.fabricmc.loader.impl.launch.knot.Knot.init(Knot.java:142) ~[fabric-loader-0.20.1.jar:?]',
  '\tat net.fabricmc.loader.impl.launch.knot.Knot.launch(Knot.java:66) ~[fabric-loader-0.20.1.jar:?]',
  '\tat net.fabricmc.loader.impl.launch.knot.KnotClient.main(KnotClient.java:23) ~[fabric-loader-0.20.1.jar:?]',
]
const INCOMPATIBLE =
  'net.fabricmc.loader.impl.FormattedException: Some of your mods are incompatible with the game or each other!'

describe('readFabricLog: the loader and the mods it loads', () => {
  it('reads the loader line and the mod tree, nested jars under their parent', () => {
    const summary = readFabricLog(
      lines(
        '[19:21:05] [main/INFO]: Loading Minecraft 26.3 with Fabric Loader 0.20.1',
        '[19:21:05] [main/INFO]: Mappings not present!',
        '[19:21:05] [main/INFO]: Loading 9 mods:',
        '\t- example 1.0.0',
        '\t   |-- example-api 1.2.0',
        '\t   |    \\-- example-api-base 0.4.0+build.7',
        '\t   \\-- example-lib 2.0.0',
        '\t        \\-- example-lib-core 2.0.0',
        '\t- fabricloader 0.20.1',
        '\t   \\-- mixinextras 0.5.5',
        '\t- java 25',
        '\t- minecraft 26.3',
        '[19:21:05] [main/INFO]: SpongePowered MIXIN Subsystem Version=0.8.7 Source=file:/x.jar Service=Knot/Fabric Env=CLIENT',
      ),
    )
    expect(summary.loader).toEqual({
      text: '[19:21:05] [main/INFO]: Loading Minecraft 26.3 with Fabric Loader 0.20.1',
      game: 'Minecraft 26.3',
      loaderVersion: '0.20.1',
    })
    expect(summary.mods?.count).toBe(9)
    expect(summary.mods?.text).toBe('[19:21:05] [main/INFO]: Loading 9 mods:')
    expect(summary.mods?.list).toEqual([
      { id: 'example', version: '1.0.0', depth: 0, parent: null },
      { id: 'example-api', version: '1.2.0', depth: 1, parent: 'example' },
      { id: 'example-api-base', version: '0.4.0+build.7', depth: 2, parent: 'example-api' },
      { id: 'example-lib', version: '2.0.0', depth: 1, parent: 'example' },
      { id: 'example-lib-core', version: '2.0.0', depth: 2, parent: 'example-lib' },
      { id: 'fabricloader', version: '0.20.1', depth: 0, parent: null },
      { id: 'mixinextras', version: '0.5.5', depth: 1, parent: 'fabricloader' },
      { id: 'java', version: '25', depth: 0, parent: null },
      { id: 'minecraft', version: '26.3', depth: 0, parent: null },
    ])
    expect(summary.errors).toEqual([])
  })

  it('reads the heads of Fabric’s own console handler and Windows line ends; a game version with spaces', () => {
    const summary = readFabricLog(
      [
        '[02:06:26] [INFO] [FabricLoader/GameProvider]: Loading Minecraft 1.14 Pre-Release 2 with Fabric Loader 0.20.1',
        '[02:06:27] [INFO] [FabricLoader/]: Loading 1 mod:',
        '\t- minecraft 1.14-alpha.19.w.2',
        '',
      ].join('\r\n'),
    )
    expect(summary.loader?.game).toBe('Minecraft 1.14 Pre-Release 2')
    expect(summary.mods?.list).toEqual([{ id: 'minecraft', version: '1.14-alpha.19.w.2', depth: 0, parent: null }])
  })

  it('reports no loader error in a normal game log, ERROR lines of the game included', () => {
    const summary = readFabricLog(
      lines(
        '[19:21:05] [main/INFO]: Loading Minecraft 26.3 with Fabric Loader 0.20.1',
        '[19:21:07] [main/ERROR]: Unable to locate English counter names in registry Perflib 009. Counters may need to be rebuilt: ',
        'com.sun.jna.platform.win32.Win32Exception: The parameter is incorrect.',
        '\tat knot//com.sun.jna.platform.win32.Advapi32Util.registryGetStringArray(Advapi32Util.java:921)',
        '[19:21:10] [Download-2/ERROR]: Failed to fetch user properties',
        'com.mojang.authlib.exceptions.InvalidCredentialsException: Status: 401',
        '[19:21:11] [main/WARN]: Mixin apply for mod optional failed optional.mixins.json:M from mod optional -> a.B: x.Y z',
      ),
    )
    expect(summary.errors).toEqual([])
  })
})

describe('readFabricLog: resolution errors (ModResolver, ResultAnalyzer)', () => {
  it('reads the real refusal of a wrong Minecraft version, with a potential solution', () => {
    const detail =
      "\t - Mod 'Cubefolio capture agent' (mas_agent) 0.5.0+26.4-snapshot-6 requires version 26.4-snapshot-6 of " +
      "'Minecraft' (minecraft), but only the wrong version is present: 26.4-alpha.6!"
    const head = '[16:55:51] [main/ERROR]: Incompatible mods found!'
    const summary = readFabricLog(
      lines(
        '[16:55:51] [main/INFO]: Loading Minecraft 26.4-snapshot-6 with Fabric Loader 0.20.1',
        '[16:55:51] [main/WARN]: Mod resolution failed',
        '[16:55:51] [main/INFO]: Immediate reason: [HARD_DEP_INCOMPATIBLE_PRESELECTED mas_agent 0.5.0+26.4-snapshot-6 {depends minecraft @ [26.4-snapshot-6]}, ROOT_FORCELOAD_SINGLE mas_agent 0.5.0+26.4-snapshot-6]',
        '[16:55:51] [main/INFO]: Reason: [HARD_DEP mas_agent 0.5.0+26.4-snapshot-6 {depends minecraft @ [26.4-snapshot-6]}]',
        '[16:55:51] [main/INFO]: Fix: add [], remove [], replace [[minecraft 26.4-alpha.6] -> add:minecraft 26.4-snapshot-6 ([[26.4-snapshot-6,26.4-snapshot-6]])]',
        head,
        INCOMPATIBLE,
        'A potential solution has been determined, this may resolve your problem:',
        "\t - Replace 'Minecraft' (minecraft) 26.4-alpha.6 with version 26.4-snapshot-6.",
        'More details:',
        detail,
        ...FRAMES,
      ),
    )
    expect(summary.mods).toBeNull()
    expect(summary.errors).toEqual([
      {
        kind: 'incompatible-mods',
        modId: null,
        message: 'Some of your mods are incompatible with the game or each other!',
        text: `${head}\n${INCOMPATIBLE}`,
      },
      {
        kind: 'dependency-version',
        modId: 'mas_agent',
        message: detail.replace('\t - ', ''),
        text: detail,
      },
    ])
    expect(fabricFailureMessage(summary)).toBe(detail.replace('\t - ', ''))
  })

  it('classes every dependency sentence of the root messages, without a solution (prefix "")', () => {
    const missing = " - Mod 'Example (beta)' (example) 1.0.0 requires any version of fabric-api, which is missing!"
    const java =
      " - Mod 'Example (beta)' (example) 1.0.0 requires version 21 or later of 'Java' (java), but only the wrong version is present: 17!"
    const breaks =
      " - Mod 'Breaker' (breaker) 2.0.0 is incompatible with any version of mod 'Example (beta)' (example), yet a conflicting version is present: 1.0.0!"
    const unloadable =
      " - Mod 'Example (beta)' (example) 1.0.0 requires any version of mod 'Lib' (lib), which can't be loaded due to other constraints!"
    const disabled =
      " - 'Minecraft' (minecraft) 1.21.11 requires any version of server_only, which is disabled for this environment (client/server only)!"
    const versions =
      " - Mod 'Two' (two) 1.0.0 requires any 2.x version of mod 'Lib' (lib), but only the wrong versions are present: 1.0.0/1.1.0!"
    const summary = readFabricLog(
      lines(
        at('ERROR', 'Incompatible mods found!'),
        INCOMPATIBLE,
        missing,
        '\t - You need to install any version of fabric-api.',
        java,
        "\t - You need to install version 21 or later of 'Java' (java).",
        breaks,
        "\t - The developer(s) of mod 'Breaker' (breaker) have found that this combination doesn't work. You need to remove one of the mods or check for updates that resolve the issue.",
        unloadable,
        disabled,
        versions,
        ...FRAMES,
      ),
    )
    expect(summary.errors.map(({ kind, modId }) => [kind, modId])).toEqual([
      ['incompatible-mods', null],
      ['missing-dependency', 'example'],
      ['dependency-version', 'example'],
      ['breaks', 'breaker'],
      ['dependency-unloadable', 'example'],
      ['missing-dependency', 'minecraft'],
      ['dependency-version', 'two'],
    ])
    expect(summary.errors[1]?.text).toBe(missing)
    expect(summary.errors[1]?.message).toBe(missing.slice(3))
    expect(fabricFailureMessage(summary)).toBe(missing.slice(3))
  })

  it('reads duplicate mods: an id given twice, an id of a built-in mod', () => {
    const duplicate = readFabricLog(
      lines(
        at('ERROR', 'Incompatible mods found!'),
        'net.fabricmc.loader.impl.FormattedException: duplicate mod twin',
        ...FRAMES,
      ),
    )
    expect(duplicate.errors).toEqual([
      {
        kind: 'duplicate-mod',
        modId: 'twin',
        message: 'duplicate mod twin',
        text: `${at('ERROR', 'Incompatible mods found!')}\nnet.fabricmc.loader.impl.FormattedException: duplicate mod twin`,
      },
    ])
    const builtin = readFabricLog(
      lines(
        at('ERROR', 'Incompatible mods found!'),
        'net.fabricmc.loader.impl.FormattedException: Mods share ID with builtin mod minecraft 26.3: [minecraft 1.0.0]',
        ...FRAMES,
      ),
    )
    expect(builtin.errors.map(({ kind, modId, message }) => ({ kind, modId, message }))).toEqual([
      {
        kind: 'duplicate-mod',
        modId: 'minecraft',
        message: 'Mods share ID with builtin mod minecraft 26.3: [minecraft 1.0.0]',
      },
    ])
  })

  it('keeps the loader’s header when the details are in another language (the JVM locale)', () => {
    // Messages_es.properties: resolution.depends.missing, resolution.type.mod, resolution.version.any.
    const summary = readFabricLog(
      lines(
        at('ERROR', 'Incompatible mods found!'),
        INCOMPATIBLE,
        "\t - ¡El mod 'Example' (example) 1.0.0 necesita cualquier versión de fabric-api, que no tienes!",
        ...FRAMES,
      ),
    )
    expect(summary.errors.map((error) => error.kind)).toEqual(['incompatible-mods'])
    expect(fabricFailureMessage(summary)).toBe('Some of your mods are incompatible with the game or each other!')
  })

  it('reads no error from the warnings of a resolved set (recommends, conflicts)', () => {
    const summary = readFabricLog(
      lines(
        at('WARN', 'Warnings were found!'),
        " - Mod 'A' (a) 1.0.0 conflicts with any version of mod 'B' (b), which is present with the following version: 1.0.0!",
        "\t - While this won't prevent you from starting the game, the developer(s) of mod 'A' (a) have found that this combination may cause issues. You should remove one of the mods or check for updates that resolve the issue.",
        " - Mod 'A' (a) 1.0.0 recommends any version of c, which is missing!",
        '\t - You should install any version of c for the optimal experience.',
        at('INFO', 'Loading 4 mods:'),
        '\t- a 1.0.0',
        '\t- b 1.0.0',
        '\t- java 21',
        '\t- minecraft 1.21.1',
      ),
    )
    expect(summary.errors).toEqual([])
    expect(summary.mods?.list.map((mod) => mod.id)).toEqual(['a', 'b', 'java', 'minecraft'])
  })

  it('reads a discovery failure with its cause', () => {
    const cause =
      'Caused by: java.lang.RuntimeException: Error analyzing [C:\\data\\instances\\x\\game\\mods\\cubefolio-mod-0123456789abcdef.jar]: java.util.zip.ZipException: zip END header not found'
    const summary = readFabricLog(
      lines(
        at('ERROR', 'Incompatible mods found!'),
        'net.fabricmc.loader.impl.FormattedException: net.fabricmc.loader.impl.discovery.ModResolutionException: Mod discovery failed!',
        ...FRAMES,
        'Caused by: net.fabricmc.loader.impl.discovery.ModResolutionException: Mod discovery failed!',
        '\tat net.fabricmc.loader.impl.discovery.ModDiscoverer.discoverMods(ModDiscoverer.java:155) ~[fabric-loader-0.20.1.jar:?]',
        cause,
        '\t... 5 more',
      ),
    )
    expect(summary.errors).toHaveLength(1)
    expect(summary.errors[0]?.kind).toBe('discovery')
    expect(summary.errors[0]?.message).toBe(`Mod discovery failed! ${cause.slice('Caused by: '.length)}`)
    expect(summary.errors[0]?.text.split('\n').at(-1)).toBe(cause)
  })
})

describe('readFabricLog: launch errors', () => {
  it('reads a mod that crashed on startup and the class version error under it', () => {
    const provided =
      "java.lang.RuntimeException: Could not execute entrypoint stage 'preLaunch' due to errors, provided by 'newjava' at 'com.example.NewJava'!"
    const classVersion =
      'java.lang.UnsupportedClassVersionError: com/example/NewJava has been compiled by a more recent version of the Java Runtime (class file version 69.0), this version of the Java Runtime only recognizes class file versions up to 65.0'
    const summary = readFabricLog(
      lines(
        at('ERROR', 'A mod crashed on startup!'),
        `net.fabricmc.loader.impl.FormattedException: ${provided}`,
        ...FRAMES,
        `Caused by: ${provided}`,
        '\tat net.fabricmc.loader.impl.FabricLoaderImpl.invokeEntrypoints(FabricLoaderImpl.java:418) ~[fabric-loader-0.20.1.jar:?]',
        `Caused by: ${classVersion}`,
        '\tat java.base/java.lang.ClassLoader.defineClass1(Native Method)',
      ),
    )
    expect(summary.errors.map(({ kind, modId, message }) => ({ kind, modId, message }))).toEqual([
      {
        kind: 'mod-crashed',
        modId: 'newjava',
        message:
          "Could not execute entrypoint stage 'preLaunch' due to errors, provided by 'newjava' at 'com.example.NewJava'!",
      },
      { kind: 'class-version', modId: 'newjava', message: classVersion },
    ])
    expect(summary.errors[1]?.text).toBe(`Caused by: ${classVersion}`)
    expect(fabricFailureMessage(summary)).toBe(classVersion)
  })

  it('reads a class version error the game logged on its own, once', () => {
    const line =
      'java.lang.UnsupportedClassVersionError: a/B has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0'
    const summary = readFabricLog(lines(at('ERROR', 'Error loading class: a/B'), line, at('ERROR', 'again'), line))
    expect(summary.errors).toEqual([{ kind: 'class-version', modId: null, message: line, text: line }])
  })

  it('reads no class version error from an entry that is not an error: the game went on (U6B review P3)', () => {
    const line =
      'java.lang.UnsupportedClassVersionError: a/B has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0'
    const summary = readFabricLog(lines(at('WARN', 'Optional class a/B not loaded'), line, at('INFO', line)))
    expect(summary.errors).toEqual([])
    expect(fabricFailureMessage(summary)).toBeNull()
  })

  it('reads a mixin config named by two mods, with the loader’s sentence (U6B R-2, real trial log)', () => {
    // .mas-data/u6b-trial, instance env-5b8389fccb5f, 2026-12-05: FabricMixinBootstrap.init throws it
    // and FabricLauncherBase's uncaught exception handler logs it.
    const head = '[18:02:20] [main/ERROR]: Uncaught exception in thread "main"'
    const exception =
      'java.lang.RuntimeException: Non-unique Mixin config name u6b_dup.mixins.json used by the mods u6b_dup_a and u6b_dup_b'
    const summary = readFabricLog(
      lines(
        '[18:02:20] [main/INFO]: SpongePowered MIXIN Subsystem Version=0.8.7 Service=Knot/Fabric Env=CLIENT',
        head,
        exception,
        '\tat net.fabricmc.loader.impl.launch.FabricMixinBootstrap.init(FabricMixinBootstrap.java:90) ~[fabric-loader-0.20.1.jar:?]',
        '\tat net.fabricmc.loader.impl.launch.knot.Knot.init(Knot.java:147) ~[fabric-loader-0.20.1.jar:?]',
      ),
    )
    const sentence = exception.slice('java.lang.RuntimeException: '.length)
    expect(summary.errors).toEqual([
      { kind: 'mixin-config', modId: 'u6b_dup_b', message: sentence, text: `${head}\n${exception}` },
    ])
    expect(fabricFailureMessage(summary)).toBe(sentence)
    // Another uncaught exception is not the loader's: no evidence from it.
    expect(readFabricLog(lines(head, 'java.lang.IllegalStateException: boom')).errors).toEqual([])
  })

  it('reads mixin failures in both heads; the mod id of the config', () => {
    const real =
      '[02:06:30] [ERROR] [FabricLoader/Mixin]: Mixin apply for mod mas_agent_legacy_1_0_1_2 failed mas_agent_legacy_1_0_1_2.mixins.json:EntitiesAccessor from mod mas_agent_legacy_1_0_1_2 -> net.minecraft.unmapped.C_72103717: org.spongepowered.asm.mixin.gen.throwables.InvalidAccessorException No candidates were found matching KEY_TO_ID:Ljava/util/Map; in net/minecraft/unmapped/C_72103717'
    const prepare = at(
      'ERROR',
      'Mixin prepare for mod (unknown) failed preparing broken.mixins.json:Broken from mod (unknown) in broken.mixins.json: org.spongepowered.asm.mixin.throwables.MixinException x',
      'Render thread',
    )
    const summary = readFabricLog(
      lines(real, 'org.spongepowered.asm.mixin.gen.throwables.InvalidAccessorException: No candidates', prepare),
    )
    const messageOf = (line: string) => line.slice(line.indexOf(']: ') + 3)
    expect(summary.errors).toEqual([
      { kind: 'mixin-apply', modId: 'mas_agent_legacy_1_0_1_2', message: messageOf(real), text: real },
      { kind: 'mixin-prepare', modId: null, message: messageOf(prepare), text: prepare },
    ])
  })

  it('reads the loader’s launch failures and other formatted errors', () => {
    const summary = readFabricLog(
      lines(
        at('ERROR', 'Minecraft has crashed!'),
        'net.fabricmc.loader.impl.FormattedException: java.lang.IllegalStateException: boom',
        at('ERROR', 'Failed to remap mods!'),
        'net.fabricmc.loader.impl.FormattedException: java.lang.RuntimeException: x',
      ),
    )
    expect(summary.errors.map(({ kind, message }) => ({ kind, message }))).toEqual([
      { kind: 'launch-failed', message: 'Minecraft has crashed! java.lang.IllegalStateException: boom' },
      { kind: 'loader-error', message: 'Failed to remap mods! java.lang.RuntimeException: x' },
    ])
    expect(fabricFailureMessage(summary)).toBe('Minecraft has crashed! java.lang.IllegalStateException: boom')
  })

  it('bounds the message a user is shown', () => {
    const long = `${'x'.repeat(800)}`
    const summary = readFabricLog(
      lines(
        at('ERROR', 'Incompatible mods found!'),
        `net.fabricmc.loader.impl.FormattedException: duplicate mod ${long}`,
      ),
    )
    const message = fabricFailureMessage(summary) ?? ''
    expect(message.length).toBeLessThanOrEqual(500)
    expect(message.endsWith('…')).toBe(true)
    expect(fabricFailureMessage(readFabricLog(''))).toBeNull()
  })
})

describe('fabricLogTail: the lines that matter for "Copy diagnostics"', () => {
  const log = lines(
    '[19:21:05] [main/INFO]: Loading Minecraft 26.3 with Fabric Loader 0.20.1',
    '[19:21:05] [main/INFO]: Loading 2 mods:',
    '\t- java 25',
    '\t- minecraft 26.3',
    '[19:21:06] [Datafixer Bootstrap #0/INFO]: 307 Datafixer optimizations took 295 milliseconds',
    '[19:21:07] [main/WARN]: Failed to get system info for Process Loads',
    'java.lang.NullPointerException: Cannot invoke "oshi.software.os.OSProcess.getUserTime()" because "process" is null',
    ...Array.from(
      { length: 14 },
      (_, i) => `\tat knot//net.minecraft.SystemReport.frame${String(i)}(SystemReport.java:${String(i)})`,
    ),
    '[19:21:09] [main/INFO]: Initializing MixinExtras via com.llamalad7.mixinextras.service.MixinExtrasServiceImpl(version=0.5.5).',
    '[19:21:09] [Render thread/INFO]: Setting user: MAS',
    '[19:21:10] [Render thread/ERROR]: Something failed',
  )

  it('keeps Fabric, mixin, error and exception lines, cuts long stack traces and leaves the rest out', () => {
    expect(fabricLogTail(log, 100).split('\n')).toEqual([
      '[19:21:05] [main/INFO]: Loading Minecraft 26.3 with Fabric Loader 0.20.1',
      '[19:21:05] [main/INFO]: Loading 2 mods:',
      '\t- java 25',
      '\t- minecraft 26.3',
      '[19:21:07] [main/WARN]: Failed to get system info for Process Loads',
      'java.lang.NullPointerException: Cannot invoke "oshi.software.os.OSProcess.getUserTime()" because "process" is null',
      ...Array.from(
        { length: 10 },
        (_, i) => `\tat knot//net.minecraft.SystemReport.frame${String(i)}(SystemReport.java:${String(i)})`,
      ),
      '\t[Cubefolio: 4 more lines of this stack trace left out]',
      '[19:21:09] [main/INFO]: Initializing MixinExtras via com.llamalad7.mixinextras.service.MixinExtrasServiceImpl(version=0.5.5).',
      '[19:21:10] [Render thread/ERROR]: Something failed',
    ])
  })

  it('keeps the last lines only, says how many were left out, and cuts a very long line', () => {
    expect(fabricLogTail(log, 3).split('\n')).toEqual([
      '[Cubefolio: 16 earlier lines left out]',
      '\t[Cubefolio: 4 more lines of this stack trace left out]',
      '[19:21:09] [main/INFO]: Initializing MixinExtras via com.llamalad7.mixinextras.service.MixinExtrasServiceImpl(version=0.5.5).',
      '[19:21:10] [Render thread/ERROR]: Something failed',
    ])
    const long = fabricLogTail(lines(at('ERROR', 'y'.repeat(5000))), 10)
    expect(long.length).toBeLessThan(2100)
    expect(long.endsWith('…')).toBe(true)
    expect(fabricLogTail('', 10)).toBe('')
  })
})

describe('readLogTail', () => {
  it('reads the end of a log, the first cut line left out', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'cubefolio-fabric-log-test-'))
    const file = path.join(dir, 'latest.log')
    await writeFile(file, lines('first line, long enough to be cut in the middle', 'second', 'third'))
    expect(await readLogTail(file, 1024)).toBe(
      lines('first line, long enough to be cut in the middle', 'second', 'third'),
    )
    expect(await readLogTail(file, 15)).toBe(lines('second', 'third'))
  })
})
