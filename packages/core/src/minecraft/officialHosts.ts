// The only hosts the engine ever contacts (CLAUDE.md, section 4: official hosts in an allow-list).
// The list is checked on every request and on every redirect hop (download.ts).

/** Official hosts, exact names only (a suffix match would accept `evil.piston-data.mojang.com`). */
export const OFFICIAL_HOSTS: readonly string[] = Object.freeze([
  // Mojang: version manifest, version files, client jars, asset indexes, Java runtimes.
  'piston-meta.mojang.com',
  'piston-data.mojang.com',
  'launchermeta.mojang.com',
  'launcher.mojang.com',
  // Mojang: libraries and asset objects.
  'libraries.minecraft.net',
  'resources.download.minecraft.net',
  // Fabric: loader profiles and the loader's libraries.
  'meta.fabricmc.net',
  'maven.fabricmc.net',
  // Ornithe: loader for Minecraft 1.8 (wave 01 result).
  'meta.ornithemc.net',
  'maven.ornithemc.net',
  // NeoForge (wave U6C, D-233): the installer jar (SHA-1 from the `.sha1` file next to it, D-31) and the
  // libraries its profiles list with their SHA-1 (the others are on libraries.minecraft.net). Mojang's
  // client mappings, which the installer's DOWNLOAD_MOJMAPS would fetch unchecked, come from Mojang's
  // hosts above with the version file's SHA-1.
  'maven.neoforged.net',
  // Nothing else: the real installs of 26.3 and 1.8 contact only the hosts above (D-37).
  // A new loader or repository is added here by a reviewed change, never at run time.
])

const OFFICIAL_SET: ReadonlySet<string> = new Set(OFFICIAL_HOSTS)

/** A URL was refused: not https, not an official host, or carrying credentials or a port. */
export class DisallowedHostError extends Error {
  readonly url: string

  constructor(url: string, message: string) {
    super(message)
    this.name = 'DisallowedHostError'
    this.url = url
  }
}

/**
 * Returns the parsed URL when it is https, on an exact host of `hosts`, without credentials and on
 * the default port; throws DisallowedHostError otherwise. `what` names the list in the refusal
 * ("an official host"). The engine's downloads use it with OFFICIAL_HOSTS; the main process of the
 * application uses it with its own list for the agents packs (D-247), on every redirect hop too.
 */
export function assertUrlOnHosts(url: string, hosts: ReadonlySet<string>, what: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new DisallowedHostError(url, `Refusing to contact ${JSON.stringify(url)}: not a valid URL`)
  }
  if (parsed.protocol !== 'https:') {
    throw new DisallowedHostError(url, `Refusing to contact ${url}: only https is allowed`)
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new DisallowedHostError(url, `Refusing to contact ${parsed.hostname}: credentials in a URL are not allowed`)
  }
  if (parsed.port !== '') {
    throw new DisallowedHostError(url, `Refusing to contact ${parsed.host}: only the default https port is allowed`)
  }
  if (!hosts.has(parsed.hostname)) {
    throw new DisallowedHostError(url, `Refusing to contact ${parsed.hostname}: not ${what}`)
  }
  return parsed
}

/**
 * Returns the parsed URL when it is https, on an exact official host, without credentials and on
 * the default port; throws DisallowedHostError otherwise.
 */
export function assertOfficialUrl(url: string): URL {
  return assertUrlOnHosts(url, OFFICIAL_SET, 'an official host')
}
