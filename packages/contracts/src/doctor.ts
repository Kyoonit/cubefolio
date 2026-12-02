// Machine output of `mas doctor --json`.
import { z } from 'zod'

export const DOCTOR_REPORT_SCHEMA_VERSION = 1

/** ok: fine. warn: works, but worth fixing. fail: a blocking prerequisite is missing. info: for information only. */
export const DOCTOR_STATUSES = ['ok', 'warn', 'fail', 'info'] as const
export const DoctorStatusSchema = z.enum(DOCTOR_STATUSES)
export type DoctorStatus = z.infer<typeof DoctorStatusSchema>

export const DoctorCheckSchema = z.object({
  /** Stable identifier, for example "node", "dataDir", "diskSpace". */
  id: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
  label: z.string().min(1),
  status: DoctorStatusSchema,
  /** Main value found (version, path), or null when nothing was found. */
  value: z.string().nullable(),
  message: z.string().min(1),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
})
export type DoctorCheck = z.infer<typeof DoctorCheckSchema>

export const DoctorReportSchema = z
  .object({
    schema: z.literal(DOCTOR_REPORT_SCHEMA_VERSION),
    tool: z.object({ name: z.literal('mas'), version: z.string().min(1) }),
    platform: z.object({ os: z.string().min(1), release: z.string(), arch: z.string().min(1) }),
    /** False as soon as one check has the status "fail". */
    ok: z.boolean(),
    checks: z.array(DoctorCheckSchema),
  })
  .meta({ title: 'mas doctor report', description: 'Output of `mas doctor --json`.' })
export type DoctorReport = z.infer<typeof DoctorReportSchema>
