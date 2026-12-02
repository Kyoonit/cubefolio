// `mas contact-sheet <session>`: one self-contained HTML page (no external resource, no script)
// with every image of a render session on a checkerboard, for the human review of docs/TEST_PLAN.md,
// section 4.4. Images load lazily, cards skip their layout off screen: thousands of images stay
// readable. Owner's rules (CLAUDE.md, section 7): no focus outline of any kind, and no frame that
// scrolls inside the page (the grid wraps, long names break) from 280 to 1440 px and at 150 % text.
import { mkdir, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  ContactSheetSchema,
  RENDER_TYPES,
  type CameraPreset,
  type JobRecord,
  type RenderType,
  type SessionManifest,
} from '@mas/contracts'
import { atomicWriteFile } from '@mas/core'
import { compileFilter, entriesByKey, failureGroups, jobKeyOf, openSessionFolder, targetKey } from './sessionFiles.ts'
import { EXIT_OK, mapPool, parseCommand, printJson, UsageError, type CommandContext } from './shared.ts'

export const CONTACT_SHEET_USAGE = `Usage: mas contact-sheet <session> [--filter <patterns>] [--out <file>] [--json]

  mas contact-sheet <session> [--filter <patterns>] [--out <file>] [--json]
      Writes one HTML page with every image of the session on a checkerboard, grouped by render,
      in the order of the session: name, identifier, variant, and why a job has no image (failed,
      quarantined, not rendered). Images a quality check rejected are shown, marked "Rejected".
      Entity portraits are grouped by entity: its variants and cameras side by side.
      The page needs no network and loads its images lazily. Default output:
      <session folder>/contact-sheet.html. --filter uses the syntax of "mas render run".
`

const RENDER_TITLES: { readonly [R in RenderType]: string } = {
  inventory: 'Inventory icons',
  blockstate: 'Block views',
  entity: 'Entity portraits',
}

/** One card of the sheet. */
export interface SheetCard {
  readonly key: string
  readonly job: string
  readonly render: RenderType
  readonly id: string
  readonly variant: string | null
  /** The camera of an entity portrait; `default` otherwise. */
  readonly camera: CameraPreset
  readonly name: string | null
  readonly status: JobRecord['status']
  /** URL relative to the page (or file: URL on another drive), or null when there is no image. */
  readonly image: { readonly src: string; readonly width: number; readonly height: number } | null
  /** The image failed a quality check and was moved to rejected/. */
  readonly rejected: boolean
  /** Short label of the tile when there is no image, or of the rejection. */
  readonly label: string | null
  /** Why, in a sentence (failure message, crashes…), or null. */
  readonly note: string | null
  readonly warnings: readonly string[]
}

export interface SheetModel {
  readonly manifest: SessionManifest
  readonly filter: string | null
  readonly generatedAt: Date
  readonly cards: readonly SheetCard[]
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char)
}

/** A relative URL from the page's folder to a file, or a file: URL when no relative path exists. */
export function pageUrl(pageDir: string, file: string): string {
  const path = relative(pageDir, file)
  if (path === '' || isAbsolute(path)) return pathToFileURL(file).href
  return path.split(sep).map(encodeURIComponent).join('/')
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}

/** The cards of the jobs the filter keeps, with their images when the files exist. */
export async function buildSheet(
  sessionDir: string,
  manifest: SessionManifest,
  pageFile: string,
  filter: string | null,
  generatedAt: Date,
): Promise<SheetModel> {
  const keep = compileFilter(filter)
  const entries = entriesByKey(manifest)
  const jobs = manifest.jobs.filter((job) => keep(job.id, job.variant))
  const pageDir = dirname(pageFile)
  const cards = await mapPool(jobs, 32, async (job): Promise<SheetCard> => {
    const key = jobKeyOf(job)
    const base = {
      key,
      job: job.job,
      render: job.render,
      id: job.id,
      variant: job.variant,
      camera: job.camera,
      // The cameras of an entity share its entry.
      name: entries.get(targetKey(job.render, job.id, job.variant))?.names.en_us ?? null,
      status: job.status,
      warnings: job.result?.warnings ?? [],
    }
    const size = manifest.settings.size
    const imageOf = (file: string) => ({
      src: pageUrl(pageDir, join(sessionDir, file)),
      width: job.result?.width ?? size,
      height: job.result?.height ?? size,
    })
    if (job.status === 'rendered') {
      if (await isFile(join(sessionDir, job.file))) {
        return { ...base, image: imageOf(job.file), rejected: false, label: null, note: null }
      }
      return {
        ...base,
        image: null,
        rejected: false,
        label: 'File missing',
        note: `${job.file} is not in the session folder.`,
      }
    }
    const failure = job.failure === null ? null : `${job.failure.source} ${job.failure.code}`
    const why = job.failure === null ? null : job.failure.message
    if (job.status === 'failed' && job.rejectedFile !== null && (await isFile(join(sessionDir, job.rejectedFile)))) {
      return {
        ...base,
        image: imageOf(job.rejectedFile),
        rejected: true,
        label: `Rejected: ${failure ?? 'quality'}`,
        note: why,
      }
    }
    if (job.status === 'quarantined') {
      return {
        ...base,
        image: null,
        rejected: false,
        label: 'Quarantined',
        note: `Crashed the game ${plural(job.crashes, 'time')}${why === null ? '' : `: ${why}`}`,
      }
    }
    if (job.status === 'pending') return { ...base, image: null, rejected: false, label: 'Not rendered', note: null }
    return { ...base, image: null, rejected: false, label: `No image: ${failure ?? 'failed'}`, note: why }
  })
  return { manifest, filter, generatedAt, cards }
}

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #f4f4f1; --fg: #1c1c1a; --muted: #5b5b56; --card: #ffffff; --line: #d6d6d0;
  --check-a: #ffffff; --check-b: #d4d4d4; --bad: #a3201a; --warn: #845400; --link: #1d4f91;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #151514; --fg: #ebebe8; --muted: #a6a6a0; --card: #222220; --line: #3b3b38;
    --check-a: #3d3d3d; --check-b: #2b2b2b; --bad: #ff8b80; --warn: #ffc966; --link: #9cc3ff;
  }
}
html { -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
:focus, :focus-visible { outline: none; }
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0; padding: 1rem; background: var(--bg); color: var(--fg);
  font: 0.875rem/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow-wrap: anywhere;
}
h1 { font-size: 1.3rem; line-height: 1.25; margin: 0 0 0.5rem; }
h2 { font-size: 1.05rem; margin: 1.5rem 0 0.5rem; }
h3 { font-size: 0.95rem; margin: 1rem 0 0.375rem; }
a { color: var(--link); }
.facts, .jumps, .codes { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; list-style: none; margin: 0 0 0.5rem; padding: 0; }
.facts li, .codes li { min-width: 0; }
.muted { color: var(--muted); }
.grid {
  display: grid; gap: 0.5rem; list-style: none; margin: 0; padding: 0;
  grid-template-columns: repeat(auto-fill, minmax(min(8rem, 100%), 1fr));
}
.card {
  min-width: 0; background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 0.375rem;
  content-visibility: auto; contain-intrinsic-size: auto 13rem;
}
.card.bad { border-color: var(--bad); }
.tile {
  display: grid; place-items: center; aspect-ratio: 1 / 1; border-radius: 4px; color: var(--muted);
  background-color: var(--check-a); background-size: 16px 16px;
  background-image: repeating-conic-gradient(var(--check-b) 0 25%, transparent 0 50%);
}
.tile img { display: block; width: 100%; height: auto; max-height: 100%; object-fit: contain; }
.tile .label { padding: 0.25rem; text-align: center; font-weight: 600; background: var(--card); border-radius: 4px; max-width: 100%; }
.name { margin: 0.375rem 0 0; font-weight: 600; }
.id, .note, .warn { margin: 0.125rem 0 0; font-size: 0.8em; }
.id { color: var(--muted); }
.note, .flag { color: var(--bad); }
.flag { margin: 0.375rem 0 0; font-weight: 600; font-size: 0.8em; }
.warn { color: var(--warn); }
`

function cardHtml(card: SheetCard): string {
  const title = card.name ?? card.id
  const variant =
    (card.variant === null ? '' : ` · ${escapeHtml(card.variant)}`) +
    (card.render === 'entity' ? ` · camera ${escapeHtml(card.camera)}` : '')
  const tile =
    card.image === null
      ? `<div class="tile"><span class="label">${escapeHtml(card.label ?? 'No image')}</span></div>`
      : `<a class="tile" href="${escapeHtml(card.image.src)}"><img src="${escapeHtml(card.image.src)}" width="${card.image.width}" height="${card.image.height}" loading="lazy" decoding="async" alt="${escapeHtml(title)}"></a>`
  const flag = card.rejected && card.label !== null ? `<p class="flag">${escapeHtml(card.label)}</p>` : ''
  const note = card.note === null ? '' : `<p class="note">${escapeHtml(card.note)}</p>`
  const warnings =
    card.warnings.length === 0 ? '' : `<p class="warn">Warnings: ${escapeHtml(card.warnings.join(', '))}</p>`
  const bad = card.status === 'rendered' && card.image !== null ? '' : ' bad'
  return (
    `<li class="card${bad}" id="${escapeHtml(card.job)}">${tile}${flag}` +
    `<p class="name">${escapeHtml(title)}</p><p class="id">${escapeHtml(card.id)}${variant} · ${escapeHtml(card.job)}</p>` +
    `${note}${warnings}</li>`
  )
}

/** The cards of one entity (its variants and cameras), in the order of their first card. */
export function entityGroups(cards: readonly SheetCard[]): { readonly id: string; readonly cards: SheetCard[] }[] {
  const groups = new Map<string, SheetCard[]>()
  for (const card of cards) groups.set(card.id, [...(groups.get(card.id) ?? []), card])
  return [...groups].map(([id, members]) => ({ id, cards: members }))
}

function gridHtml(cards: readonly SheetCard[]): string {
  return `<ul class="grid">\n${cards.map(cardHtml).join('\n')}\n</ul>\n`
}

/** Entity portraits: one titled grid per entity, so that its variants and cameras sit together. */
function entitySectionHtml(cards: readonly SheetCard[]): string {
  return entityGroups(cards)
    .map((group) => {
      const name = group.cards.find((card) => card.name !== null)?.name ?? group.id
      return (
        `<section class="entity">\n<h3>${escapeHtml(name)} <span class="muted">(${escapeHtml(group.id)}, ${plural(group.cards.length, 'image')})</span></h3>\n` +
        gridHtml(group.cards) +
        `</section>\n`
      )
    })
    .join('')
}

/** The page: summary, failures by code, then one grid per render (per entity for portraits). */
export function contactSheetHtml(model: SheetModel): string {
  const { manifest, cards } = model
  const { stats, settings } = manifest
  const title = `Contact sheet: Minecraft ${manifest.request.version}, session ${manifest.sessionId}`
  const sections = RENDER_TYPES.filter((render) => manifest.request.kinds.includes(render)).map((render) => ({
    render,
    cards: cards.filter((card) => card.render === render),
  }))
  const shown = cards.filter((card) => card.image !== null).length
  const shownJobs = new Set(cards.map((card) => card.job))
  const failures = failureGroups(manifest.jobs.filter((job) => shownJobs.has(job.job)))
  const facts = [
    `Status: ${manifest.status}`,
    `${stats.rendered} of ${stats.total} rendered`,
    `${stats.failed - stats.noVisual} failed`,
    `${stats.noVisual} without visual`,
    `${stats.quarantined} quarantined`,
    `${stats.pending} not rendered`,
    `${settings.size} px, supersample ${settings.supersample}, glint ${settings.glint}, alpha ${settings.alpha}`,
    ...(manifest.request.kinds.includes('entity')
      ? [
          `Entities: cameras ${settings.entity.cameras.join(', ')}, scale ${settings.entity.scale}` +
            (manifest.sharedScale === null ? '' : ` (${manifest.sharedScale.pixelsPerBlock.toFixed(2)} px per block)`),
        ]
      : []),
    `Filter: ${model.filter ?? 'none'}`,
    `${cards.length} shown, ${shown} with an image`,
    `Generated ${model.generatedAt.toISOString()}`,
  ]
  const jumps = sections.map(
    (section) => `<li><a href="#${section.render}">${RENDER_TITLES[section.render]} (${section.cards.length})</a></li>`,
  )
  return (
    `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<meta name="generator" content="mas contact-sheet">\n<title>${escapeHtml(title)}</title>\n<style>${STYLE}</style>\n</head>\n<body>\n` +
    `<header>\n<h1>${escapeHtml(title)}</h1>\n<ul class="facts">${facts.map((fact) => `<li>${escapeHtml(fact)}</li>`).join('')}</ul>\n` +
    (failures.length === 0
      ? ''
      : `<ul class="codes">${failures.map((group) => `<li class="note">${escapeHtml(`${group.source} ${group.code}`)}: ${group.count}</li>`).join('')}</ul>\n`) +
    `<ul class="jumps">${jumps.join('')}</ul>\n</header>\n<main>\n` +
    sections
      .map(
        (section) =>
          `<section id="${section.render}">\n<h2>${RENDER_TITLES[section.render]} <span class="muted">(${section.cards.length})</span></h2>\n` +
          (section.cards.length === 0
            ? `<p class="muted">No element.</p>\n`
            : section.render === 'entity'
              ? entitySectionHtml(section.cards)
              : gridHtml(section.cards)) +
          `</section>\n`,
      )
      .join('') +
    `</main>\n</body>\n</html>\n`
  )
}

export async function contactSheetCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(
    args,
    { filter: { type: 'string' }, out: { type: 'string' } },
    CONTACT_SHEET_USAGE,
    { min: 1, max: 1, names: '<session>' },
  )
  if (values.help) {
    ctx.io.stdout(CONTACT_SHEET_USAGE)
    return EXIT_OK
  }
  let filter: string | null = null
  if (values.filter !== undefined) {
    try {
      compileFilter(values.filter)
    } catch (error) {
      throw new UsageError(`--filter: ${error instanceof Error ? error.message : String(error)}`, CONTACT_SHEET_USAGE)
    }
    filter = values.filter.trim()
  }
  const { sessionDir, manifest } = await openSessionFolder(ctx, positionals[0] ?? '')
  const out =
    values.out === undefined ? join(sessionDir, 'contact-sheet.html') : resolve(ctx.deps.pathContext().cwd, values.out)
  const model = await buildSheet(sessionDir, manifest, out, filter, ctx.deps.now())
  await mkdir(dirname(out), { recursive: true })
  await atomicWriteFile(out, contactSheetHtml(model))
  const images = model.cards.filter((card) => card.image !== null).length
  if (ctx.json || values.json) {
    printJson(ctx.io, ContactSheetSchema, {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      version: manifest.request.version,
      sessionId: manifest.sessionId,
      file: out,
      filter,
      total: model.cards.length,
      images,
      withoutImage: model.cards.length - images,
    })
  } else {
    ctx.io.stdout(
      `Contact sheet of session ${manifest.sessionId}: ${plural(model.cards.length, 'element')}, ${plural(images, 'image')}, ` +
        `${model.cards.length - images} without image\n  ${out}\n`,
    )
  }
  return EXIT_OK
}
