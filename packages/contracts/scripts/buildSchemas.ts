// Writes packages/contracts/schemas/*.schema.json from the zod schemas. Run: npm run schemas:build
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildJsonSchemas } from '../src/jsonSchemas.ts'

const outDir = join(import.meta.dirname, '..', 'schemas')
mkdirSync(outDir, { recursive: true })
for (const [name, content] of Object.entries(buildJsonSchemas())) {
  writeFileSync(join(outDir, name), content)
  console.log(`schemas/${name}`)
}
