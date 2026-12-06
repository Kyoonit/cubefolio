// Fabric Loader's versions as Cubefolio reads them (wave U6B, D-222): the tables below were produced by
// running Fabric Loader 0.20.1's own classes (SemanticVersionImpl, VersionPredicateParser,
// McVersionLookup) on the same inputs, so a difference is a port error, not a matter of opinion.
import { describe, expect, it } from 'vitest'
import {
  FabricVersionError,
  compareFabricVersions,
  fabricJavaVersion,
  fabricMinecraftVersion,
  matchesPredicate,
  parseFabricVersion,
  parseVersionPredicate,
} from '../../src/environments/modVersions.ts'

const lines = (table: string) => table.split('\n').filter((line) => line !== '')

// Generated from Fabric Loader 0.20.1 itself (McVersionLookup.normalizeVersion(id, getRelease(id)) on every id of
// the version manifest, 2026-12-05): id | normalized version. 502 ids, every one from 18w47b on.
const LOADER_NORMALIZED = `
26.4-rc-1|26.4-rc.1
26.4-pre-3|26.4-pre.3
26.4-pre-2|26.4-pre.2
26.4-pre-1|26.4-pre.1
26.4-snapshot-10|26.4-alpha.10
26.4-snapshot-9|26.4-alpha.9
26.4-snapshot-8|26.4-alpha.8
26.4-snapshot-7|26.4-alpha.7
26.4-snapshot-6|26.4-alpha.6
26.4-snapshot-5|26.4-alpha.5
26.4-snapshot-4|26.4-alpha.4
26.4-snapshot-3|26.4-alpha.3
26.4-snapshot-2|26.4-alpha.2
26.4-snapshot-1|26.4-alpha.1
26.3|26.3
26.3-rc-3|26.3-rc.3
26.3-rc-2|26.3-rc.2
26.3-rc-1|26.3-rc.1
26.3-pre-3|26.3-pre.3
26.3-pre-2|26.3-pre.2
26.3-pre-1|26.3-pre.1
26.3-snapshot-10|26.3-alpha.10
26.3-snapshot-9|26.3-alpha.9
26.3-snapshot-8|26.3-alpha.8
26.3-snapshot-7|26.3-alpha.7
26.3-snapshot-6|26.3-alpha.6
26.3-snapshot-5|26.3-alpha.5
26.3-snapshot-4|26.3-alpha.4
26.3-snapshot-3|26.3-alpha.3
26.3-snapshot-2|26.3-alpha.2
26.3-snapshot-1|26.3-alpha.1
26.2|26.2
26.2-rc-2|26.2-rc.2
26.2-rc-1|26.2-rc.1
26.2-pre-6|26.2-pre.6
26.2-pre-5|26.2-pre.5
26.2-pre-4|26.2-pre.4
26.2-pre-3|26.2-pre.3
26.2-pre-2|26.2-pre.2
26.2-pre-1|26.2-pre.1
26.2-snapshot-8|26.2-alpha.8
26.2-snapshot-7|26.2-alpha.7
26.2-snapshot-6|26.2-alpha.6
26.2-snapshot-5|26.2-alpha.5
26.2-snapshot-4|26.2-alpha.4
26.2-snapshot-3|26.2-alpha.3
26.2-snapshot-2|26.2-alpha.2
26.1.2|26.1.2
26.1.2-rc-1|26.1.2-rc.1
26.2-snapshot-1|26.2-alpha.1
26.1.1|26.1.1
26.1.1-rc-1|26.1.1-rc.1
26.1|26.1
26.1-rc-3|26.1-rc.3
26.1-rc-2|26.1-rc.2
26.1-rc-1|26.1-rc.1
26.1-pre-3|26.1-pre.3
26.1-pre-2|26.1-pre.2
26.1-pre-1|26.1-pre.1
26.1-snapshot-11|26.1-alpha.11
26.1-snapshot-10|26.1-alpha.10
26.1-snapshot-9|26.1-alpha.9
26.1-snapshot-8|26.1-alpha.8
26.1-snapshot-7|26.1-alpha.7
26.1-snapshot-6|26.1-alpha.6
26.1-snapshot-5|26.1-alpha.5
26.1-snapshot-4|26.1-alpha.4
26.1-snapshot-3|26.1-alpha.3
26.1-snapshot-2|26.1-alpha.2
26.1-snapshot-1|26.1-alpha.1
1.21.11|1.21.11
1.21.11-rc3|1.21.11-rc.3
1.21.11-rc2|1.21.11-rc.2
1.21.11-rc1|1.21.11-rc.1
1.21.11-pre5|1.21.11-beta.5
1.21.11-pre4|1.21.11-beta.4
1.21.11-pre3|1.21.11-beta.3
1.21.11-pre2|1.21.11-beta.2
1.21.11-pre1|1.21.11-beta.1
25w46a|1.21.11-alpha.25.46.a
25w45a|1.21.11-alpha.25.45.a
25w44a|1.21.11-alpha.25.44.a
25w43a|1.21.11-alpha.25.43.a
25w42a|1.21.11-alpha.25.42.a
25w41a|1.21.11-alpha.25.41.a
1.21.10|1.21.10
1.21.10-rc1|1.21.10-rc.1
1.21.9|1.21.9
1.21.9-rc1|1.21.9-rc.1
1.21.9-pre4|1.21.9-beta.4
1.21.9-pre3|1.21.9-beta.3
1.21.9-pre2|1.21.9-beta.2
1.21.9-pre1|1.21.9-beta.1
25w37a|1.21.9-alpha.25.37.a
25w36b|1.21.9-alpha.25.36.b
25w36a|1.21.9-alpha.25.36.a
25w35a|1.21.9-alpha.25.35.a
25w34b|1.21.9-alpha.25.34.b
25w34a|1.21.9-alpha.25.34.a
25w33a|1.21.9-alpha.25.33.a
25w32a|1.21.9-alpha.25.32.a
25w31a|1.21.9-alpha.25.31.a
1.21.8|1.21.8
1.21.8-rc1|1.21.8-rc.1
1.21.7|1.21.7
1.21.7-rc2|1.21.7-rc.2
1.21.7-rc1|1.21.7-rc.1
1.21.6|1.21.6
1.21.6-rc1|1.21.6-rc.1
1.21.6-pre4|1.21.6-beta.4
1.21.6-pre3|1.21.6-beta.3
1.21.6-pre2|1.21.6-beta.2
1.21.6-pre1|1.21.6-beta.1
25w21a|1.21.6-alpha.25.21.a
25w20a|1.21.6-alpha.25.20.a
25w19a|1.21.6-alpha.25.19.a
25w18a|1.21.6-alpha.25.18.a
25w17a|1.21.6-alpha.25.17.a
25w16a|1.21.6-alpha.25.16.a
25w15a|1.21.6-alpha.25.15.a
1.21.5|1.21.5
1.21.5-rc2|1.21.5-rc.2
1.21.5-rc1|1.21.5-rc.1
1.21.5-pre3|1.21.5-beta.3
1.21.5-pre2|1.21.5-beta.2
1.21.5-pre1|1.21.5-beta.1
25w10a|1.21.5-alpha.25.10.a
25w09b|1.21.5-alpha.25.9.b
25w09a|1.21.5-alpha.25.9.a
25w08a|1.21.5-alpha.25.8.a
25w07a|1.21.5-alpha.25.7.a
25w06a|1.21.5-alpha.25.6.a
25w05a|1.21.5-alpha.25.5.a
25w04a|1.21.5-alpha.25.4.a
25w03a|1.21.5-alpha.25.3.a
25w02a|1.21.5-alpha.25.2.a
1.21.4|1.21.4
1.21.4-rc3|1.21.4-rc.3
1.21.4-rc2|1.21.4-rc.2
1.21.4-rc1|1.21.4-rc.1
1.21.4-pre3|1.21.4-beta.3
1.21.4-pre2|1.21.4-beta.2
1.21.4-pre1|1.21.4-beta.1
24w46a|1.21.4-alpha.24.46.a
24w45a|1.21.4-alpha.24.45.a
24w44a|1.21.4-alpha.24.44.a
1.21.3|1.21.3
1.21.2|1.21.2
1.21.2-rc2|1.21.2-rc.2
1.21.2-rc1|1.21.2-rc.1
1.21.2-pre5|1.21.2-beta.5
1.21.2-pre4|1.21.2-beta.4
1.21.2-pre3|1.21.2-beta.3
1.21.2-pre2|1.21.2-beta.2
1.21.2-pre1|1.21.2-beta.1
24w40a|1.21.2-alpha.24.40.a
24w39a|1.21.2-alpha.24.39.a
24w38a|1.21.2-alpha.24.38.a
24w37a|1.21.2-alpha.24.37.a
24w36a|1.21.2-alpha.24.36.a
24w35a|1.21.2-alpha.24.35.a
24w34a|1.21.2-alpha.24.34.a
24w33a|1.21.2-alpha.24.33.a
1.21.1|1.21.1
1.21.1-rc1|1.21.1-rc.1
1.21|1.21
1.21-rc1|1.21-rc.1
1.21-pre4|1.21-beta.4
1.21-pre3|1.21-beta.3
1.21-pre2|1.21-beta.2
1.21-pre1|1.21-beta.1
24w21b|1.21-alpha.24.21.b
24w21a|1.21-alpha.24.21.a
24w20a|1.21-alpha.24.20.a
24w19b|1.21-alpha.24.19.b
24w19a|1.21-alpha.24.19.a
24w18a|1.21-alpha.24.18.a
1.20.6|1.20.6
1.20.6-rc1|1.20.6-rc.1
1.20.5|1.20.5
1.20.5-rc3|1.20.5-rc.3
1.20.5-rc2|1.20.5-rc.2
1.20.5-rc1|1.20.5-rc.1
1.20.5-pre4|1.20.5-beta.4
1.20.5-pre3|1.20.5-beta.3
1.20.5-pre2|1.20.5-beta.2
1.20.5-pre1|1.20.5-beta.1
24w14a|1.20.5-alpha.24.14.a
24w13a|1.20.5-alpha.24.13.a
24w12a|1.20.5-alpha.24.12.a
24w11a|1.20.5-alpha.24.11.a
24w10a|1.20.5-alpha.24.10.a
24w09a|1.20.5-alpha.24.9.a
24w07a|1.20.5-alpha.24.7.a
24w06a|1.20.5-alpha.24.6.a
24w05b|1.20.5-alpha.24.5.b
24w05a|1.20.5-alpha.24.5.a
24w04a|1.20.5-alpha.24.4.a
24w03b|1.20.5-alpha.24.3.b
24w03a|1.20.5-alpha.24.3.a
23w51b|1.20.5-alpha.23.51.b
23w51a|1.20.5-alpha.23.51.a
1.20.4|1.20.4
1.20.4-rc1|1.20.4-rc.1
1.20.3|1.20.3
1.20.3-rc1|1.20.3-rc.1
1.20.3-pre4|1.20.3-beta.4
1.20.3-pre3|1.20.3-beta.3
1.20.3-pre2|1.20.3-beta.2
1.20.3-pre1|1.20.3-beta.1
23w46a|1.20.3-alpha.23.46.a
23w45a|1.20.3-alpha.23.45.a
23w44a|1.20.3-alpha.23.44.a
23w43b|1.20.3-alpha.23.43.b
23w43a|1.20.3-alpha.23.43.a
23w42a|1.20.3-alpha.23.42.a
23w41a|1.20.3-alpha.23.41.a
23w40a|1.20.3-alpha.23.40.a
1.20.2|1.20.2
1.20.2-rc2|1.20.2-rc.2
1.20.2-rc1|1.20.2-rc.1
1.20.2-pre4|1.20.2-beta.4
1.20.2-pre3|1.20.2-beta.3
1.20.2-pre2|1.20.2-beta.2
1.20.2-pre1|1.20.2-beta.1
23w35a|1.20.2-alpha.23.35.a
23w33a|1.20.2-alpha.23.33.a
23w32a|1.20.2-alpha.23.32.a
23w31a|1.20.2-alpha.23.31.a
1.20.1|1.20.1
1.20.1-rc1|1.20.1-rc.1
1.20|1.20
1.20-rc1|1.20-rc.1
1.20-pre7|1.20-beta.7
1.20-pre6|1.20-beta.6
1.20-pre5|1.20-beta.5
1.20-pre4|1.20-beta.4
1.20-pre3|1.20-beta.3
1.20-pre2|1.20-beta.2
1.20-pre1|1.20-beta.1
23w18a|1.20-alpha.23.18.a
23w17a|1.20-alpha.23.17.a
23w16a|1.20-alpha.23.16.a
23w14a|1.20-alpha.23.14.a
23w13a|1.20-alpha.23.13.a
23w12a|1.20-alpha.23.12.a
1.19.4|1.19.4
1.19.4-rc3|1.19.4-rc.3
1.19.4-rc2|1.19.4-rc.2
1.19.4-rc1|1.19.4-rc.1
1.19.4-pre4|1.19.4-beta.4
1.19.4-pre3|1.19.4-beta.3
1.19.4-pre2|1.19.4-beta.2
1.19.4-pre1|1.19.4-beta.1
23w07a|1.19.4-alpha.23.7.a
23w06a|1.19.4-alpha.23.6.a
23w05a|1.19.4-alpha.23.5.a
23w04a|1.19.4-alpha.23.4.a
23w03a|1.19.4-alpha.23.3.a
1.19.3|1.19.3
1.19.3-rc3|1.19.3-rc.3
1.19.3-rc2|1.19.3-rc.2
1.19.3-rc1|1.19.3-rc.1
1.19.3-pre3|1.19.3-beta.3
1.19.3-pre2|1.19.3-beta.2
1.19.3-pre1|1.19.3-beta.1
22w46a|1.19.3-alpha.22.46.a
22w45a|1.19.3-alpha.22.45.a
22w44a|1.19.3-alpha.22.44.a
22w43a|1.19.3-alpha.22.43.a
22w42a|1.19.3-alpha.22.42.a
1.19.2|1.19.2
1.19.2-rc2|1.19.2-rc.2
1.19.2-rc1|1.19.2-rc.1
1.19.1|1.19.1
1.19.1-rc3|1.19.1-rc.3
1.19.1-rc2|1.19.1-rc.2
1.19.1-pre6|1.19.1-beta.6
1.19.1-pre5|1.19.1-beta.5
1.19.1-pre4|1.19.1-beta.4
1.19.1-pre3|1.19.1-beta.3
1.19.1-pre2|1.19.1-beta.2
1.19.1-rc1|1.19.1-rc.1
1.19.1-pre1|1.19.1-beta.1
22w24a|1.19.1-alpha.22.24.a
1.19|1.19
1.19-rc2|1.19-rc.2
1.19-rc1|1.19-rc.1
1.19-pre5|1.19-beta.5
1.19-pre4|1.19-beta.4
1.19-pre3|1.19-beta.3
1.19-pre2|1.19-beta.2
1.19-pre1|1.19-beta.1
22w19a|1.19-alpha.22.19.a
22w18a|1.19-alpha.22.18.a
22w17a|1.19-alpha.22.17.a
22w16b|1.19-alpha.22.16.b
22w16a|1.19-alpha.22.16.a
22w15a|1.19-alpha.22.15.a
22w14a|1.19-alpha.22.14.a
22w13a|1.19-alpha.22.13.a
22w12a|1.19-alpha.22.12.a
22w11a|1.19-alpha.22.11.a
1.18.2|1.18.2
1.18.2-rc1|1.18.2-rc.1
1.18.2-pre3|1.18.2-beta.3
1.18.2-pre2|1.18.2-beta.2
1.18.2-pre1|1.18.2-beta.1
22w07a|1.18.2-alpha.22.7.a
22w06a|1.18.2-alpha.22.6.a
22w05a|1.18.2-alpha.22.5.a
22w03a|1.18.2-alpha.22.3.a
1.18.1|1.18.1
1.18.1-rc3|1.18.1-rc.3
1.18.1-rc2|1.18.1-rc.2
1.18.1-rc1|1.18.1-rc.1
1.18.1-pre1|1.18.1-beta.1
1.18|1.18
1.18-rc4|1.18-rc.4
1.18-rc3|1.18-rc.3
1.18-rc2|1.18-rc.2
1.18-rc1|1.18-rc.1
1.18-pre8|1.18-beta.8
1.18-pre7|1.18-beta.7
1.18-pre6|1.18-beta.6
1.18-pre5|1.18-beta.5
1.18-pre4|1.18-beta.4
1.18-pre3|1.18-beta.3
1.18-pre2|1.18-beta.2
1.18-pre1|1.18-beta.1
21w44a|1.18-alpha.21.44.a
21w43a|1.18-alpha.21.43.a
21w42a|1.18-alpha.21.42.a
21w41a|1.18-alpha.21.41.a
21w40a|1.18-alpha.21.40.a
21w39a|1.18-alpha.21.39.a
21w38a|1.18-alpha.21.38.a
21w37a|1.18-alpha.21.37.a
1.17.1|1.17.1
1.17.1-rc2|1.17.1-rc.2
1.17.1-rc1|1.17.1-rc.1
1.17.1-pre3|1.17.1-beta.3
1.17.1-pre2|1.17.1-beta.2
1.17.1-pre1|1.17.1-beta.1
1.17|1.17
1.17-rc2|1.17-rc.2
1.17-rc1|1.17-rc.1
1.17-pre5|1.17-beta.5
1.17-pre4|1.17-beta.4
1.17-pre3|1.17-beta.3
1.17-pre2|1.17-beta.2
1.17-pre1|1.17-beta.1
21w20a|1.17-alpha.21.20.a
21w19a|1.17-alpha.21.19.a
21w18a|1.17-alpha.21.18.a
21w17a|1.17-alpha.21.17.a
21w16a|1.17-alpha.21.16.a
21w15a|1.17-alpha.21.15.a
21w14a|1.17-alpha.21.14.a
21w13a|1.17-alpha.21.13.a
21w11a|1.17-alpha.21.11.a
21w10a|1.17-alpha.21.10.a
21w08b|1.17-alpha.21.8.b
21w08a|1.17-alpha.21.8.a
21w07a|1.17-alpha.21.7.a
21w06a|1.17-alpha.21.6.a
21w05b|1.17-alpha.21.5.b
21w05a|1.17-alpha.21.5.a
21w03a|1.17-alpha.21.3.a
1.16.5|1.16.5
1.16.5-rc1|1.16.5-rc.1
20w51a|1.17-alpha.20.51.a
20w49a|1.17-alpha.20.49.a
20w48a|1.17-alpha.20.48.a
20w46a|1.17-alpha.20.46.a
20w45a|1.17-alpha.20.45.a
1.16.4|1.16.4
1.16.4-rc1|1.16.4-rc.1
1.16.4-pre2|1.16.4-beta.2
1.16.4-pre1|1.16.4-beta.1
1.16.3|1.16.3
1.16.3-rc1|1.16.3-rc.1
1.16.2|1.16.2
1.16.2-rc2|1.16.2-rc.2
1.16.2-rc1|1.16.2-rc.1
1.16.2-pre3|1.16.2-beta.3
1.16.2-pre2|1.16.2-beta.2
1.16.2-pre1|1.16.2-beta.1
20w30a|1.16.2-alpha.20.30.a
20w29a|1.16.2-alpha.20.29.a
20w28a|1.16.2-alpha.20.28.a
20w27a|1.16.2-alpha.20.27.a
1.16.1|1.16.1
1.16|1.16
1.16-rc1|1.16-rc.9
1.16-pre8|1.16-rc.8
1.16-pre7|1.16-rc.7
1.16-pre6|1.16-rc.6
1.16-pre5|1.16-rc.5
1.16-pre4|1.16-rc.4
1.16-pre3|1.16-rc.3
1.16-pre2|1.16-rc.2
1.16-pre1|1.16-rc.1
20w22a|1.16-alpha.20.22.a
20w21a|1.16-alpha.20.21.a
20w20b|1.16-alpha.20.20.b
20w20a|1.16-alpha.20.20.a
20w19a|1.16-alpha.20.19.a
20w18a|1.16-alpha.20.18.a
20w17a|1.16-alpha.20.17.a
20w16a|1.16-alpha.20.16.a
20w15a|1.16-alpha.20.15.a
20w14a|1.16-alpha.20.14.a
20w13b|1.16-alpha.20.13.b
20w13a|1.16-alpha.20.13.a
20w12a|1.16-alpha.20.12.a
20w11a|1.16-alpha.20.11.a
20w10a|1.16-alpha.20.10.a
20w09a|1.16-alpha.20.9.a
20w08a|1.16-alpha.20.8.a
20w07a|1.16-alpha.20.7.a
20w06a|1.16-alpha.20.6.a
1.15.2|1.15.2
1.15.2-pre2|1.15.2-rc.2
1.15.2-pre1|1.15.2-rc.1
1.15.1|1.15.1
1.15.1-pre1|1.15.1-rc.1
1.15|1.15
1.15-pre7|1.15-rc.7
1.15-pre6|1.15-rc.6
1.15-pre5|1.15-rc.5
1.15-pre4|1.15-rc.4
1.15-pre3|1.15-rc.3
1.15-pre2|1.15-rc.2
1.15-pre1|1.15-rc.1
19w46b|1.15-alpha.19.46.b
19w46a|1.15-alpha.19.46.a
19w45b|1.15-alpha.19.45.b
19w45a|1.15-alpha.19.45.a
19w44a|1.15-alpha.19.44.a
19w42a|1.15-alpha.19.42.a
19w41a|1.15-alpha.19.41.a
19w40a|1.15-alpha.19.40.a
19w39a|1.15-alpha.19.39.a
19w38b|1.15-alpha.19.38.b
19w38a|1.15-alpha.19.38.a
19w37a|1.15-alpha.19.37.a
19w36a|1.15-alpha.19.36.a
19w35a|1.15-alpha.19.35.a
19w34a|1.15-alpha.19.34.a
1.14.4|1.14.4
1.14.4-pre7|1.14.4-rc.7
1.14.4-pre6|1.14.4-rc.6
1.14.4-pre5|1.14.4-rc.5
1.14.4-pre4|1.14.4-rc.4
1.14.4-pre3|1.14.4-rc.3
1.14.4-pre2|1.14.4-rc.2
1.14.4-pre1|1.14.4-rc.1
1.14.3|1.14.3
1.14.3-pre4|1.14.3-rc.4
1.14.3-pre3|1.14.3-rc.3
1.14.3-pre2|1.14.3-rc.2
1.14.3-pre1|1.14.3-rc.1
1.14.2|1.14.2
1.14.2 Pre-Release 4|1.14.2-rc.4
1.14.2 Pre-Release 3|1.14.2-rc.3
1.14.2 Pre-Release 2|1.14.2-rc.2
1.14.2 Pre-Release 1|1.14.2-rc.1
1.14.1|1.14.1
1.14.1 Pre-Release 2|1.14.1-rc.2
1.14.1 Pre-Release 1|1.14.1-rc.1
1.14|1.14
1.14 Pre-Release 5|1.14-rc.5
1.14 Pre-Release 4|1.14-rc.4
1.14 Pre-Release 3|1.14-rc.3
1.14 Pre-Release 2|1.14-rc.2
1.14 Pre-Release 1|1.14-rc.1
19w14b|1.14-alpha.19.14.b
19w14a|1.14-alpha.19.14.a
19w13b|1.14-alpha.19.13.b
19w13a|1.14-alpha.19.13.a
19w12b|1.14-alpha.19.12.b
19w12a|1.14-alpha.19.12.a
19w11b|1.14-alpha.19.11.b
19w11a|1.14-alpha.19.11.a
19w09a|1.14-alpha.19.9.a
19w08b|1.14-alpha.19.8.b
19w08a|1.14-alpha.19.8.a
19w07a|1.14-alpha.19.7.a
19w06a|1.14-alpha.19.6.a
19w05a|1.14-alpha.19.5.a
19w04b|1.14-alpha.19.4.b
19w04a|1.14-alpha.19.4.a
19w03c|1.14-alpha.19.3.c
19w03b|1.14-alpha.19.3.b
19w03a|1.14-alpha.19.3.a
19w02a|1.14-alpha.19.2.a
18w50a|1.14-alpha.18.50.a
18w49a|1.14-alpha.18.49.a
18w48b|1.14-alpha.18.48.b
18w48a|1.14-alpha.18.48.a
18w47b|1.14-alpha.18.47.b
`

// Ids before 18w47b and the April Fools versions: Cubefolio does not claim to know what the loader sees.
const NOT_CHECKED = `
26w14a
25w14craftmine
24w14potato
23w13a_or_b
22w13oneblockatatime
20w14infinite
3D Shareware v1.34
18w47a
18w46a
18w45a
18w44a
18w43c
18w43b
18w43a
1.13.2
1.13.2-pre2
1.13.2-pre1
1.13.1
1.13.1-pre2
1.13.1-pre1
18w33a
18w32a
18w31a
18w30b
18w30a
1.13
1.13-pre10
1.13-pre9
1.13-pre8
1.13-pre7
1.13-pre6
1.13-pre5
1.13-pre4
1.13-pre3
1.13-pre2
1.13-pre1
18w22c
18w22b
18w22a
18w21b
18w21a
18w20c
18w20b
18w20a
18w19b
18w19a
18w16a
18w15a
18w14b
18w14a
18w11a
18w10d
18w10c
18w10b
18w10a
18w09a
18w08b
18w08a
18w07c
18w07b
18w07a
18w06a
18w05a
18w03b
18w03a
18w02a
18w01a
17w50a
17w49b
17w49a
17w48a
17w47b
17w47a
17w46a
17w45b
17w45a
17w43b
17w43a
1.12.2
1.12.2-pre2
1.12.2-pre1
1.12.1
1.12.1-pre1
17w31a
1.12
1.12-pre7
1.12-pre6
1.12-pre5
1.12-pre4
1.12-pre3
1.12-pre2
1.12-pre1
17w18b
17w18a
17w17b
17w17a
17w16b
17w16a
17w15a
17w14a
17w13b
17w13a
17w06a
1.11.2
1.11.1
16w50a
1.11
1.11-pre1
16w44a
16w43a
16w42a
16w41a
16w40a
16w39c
16w39b
16w39a
16w38a
16w36a
16w35a
16w33a
16w32b
16w32a
1.10.2
1.10.1
1.10
1.10-pre2
1.10-pre1
16w21b
16w21a
16w20a
1.9.4
1.9.3
1.9.3-pre3
1.9.3-pre2
1.9.3-pre1
16w15b
16w15a
16w14a
1.RV-Pre1
1.9.2
1.9.1
1.9.1-pre3
1.9.1-pre2
1.9.1-pre1
1.9
1.9-pre4
1.9-pre3
1.9-pre2
1.9-pre1
16w07b
16w07a
16w06a
16w05b
16w05a
16w04a
16w03a
16w02a
15w51b
15w51a
15w50a
15w49b
1.8.9
15w49a
15w47c
15w47b
15w47a
15w46a
15w45a
15w44b
15w44a
15w43c
15w43b
15w43a
15w42a
15w41b
15w41a
15w40b
15w40a
15w39c
15w39b
15w39a
15w38b
15w38a
15w37a
15w36d
15w36c
15w36b
15w36a
15w35e
15w35d
15w35c
15w35b
15w35a
15w34d
15w34c
15w34b
15w34a
15w33c
15w33b
15w33a
15w32c
15w32b
15w32a
15w31c
15w31b
15w31a
1.8.8
1.8.7
1.8.6
1.8.5
1.8.4
15w14a
1.8.3
1.8.2
1.8.2-pre7
1.8.2-pre6
1.8.2-pre5
1.8.2-pre4
1.8.2-pre3
1.8.2-pre2
1.8.2-pre1
1.8.1
1.8.1-pre5
1.8.1-pre4
1.8.1-pre3
1.8.1-pre2
1.8.1-pre1
1.8
1.8-pre3
1.8-pre2
1.8-pre1
14w34d
14w34c
14w34b
14w34a
14w33c
14w33b
14w33a
14w32d
14w32c
14w32b
14w32a
14w31a
14w30c
14w30b
14w30a
14w29b
14w29a
14w28b
14w28a
14w27b
14w27a
14w26c
14w26b
14w26a
14w25b
14w25a
14w21b
14w21a
14w20b
14w20a
1.7.10
1.7.10-pre4
1.7.10-pre3
1.7.10-pre2
1.7.10-pre1
14w19a
14w18b
14w18a
14w17a
14w11b
1.7.9
1.7.8
1.7.7
1.7.6
14w11a
1.7.6-pre2
1.7.6-pre1
14w10c
14w10b
14w10a
14w08a
1.7.5
14w07a
14w06b
14w06a
14w05b
14w05a
14w04b
14w04a
14w03b
14w03a
14w02c
14w02b
14w02a
1.7.4
1.7.3
13w49a
13w48b
13w48a
13w47e
13w47d
13w47c
13w47b
13w47a
1.7.2
1.7.1
1.7
13w43a
13w42b
13w42a
13w41b
13w41a
13w39b
13w39a
13w38c
13w38b
13w38a
1.6.4
13w37b
1.6.3
13w37a
13w36b
13w36a
1.6.2
1.6.1
1.6
13w26a
13w25c
13w25b
13w25a
13w24b
13w24a
13w23b
13w23a
13w22a
13w21b
13w21a
13w19a
13w18c
13w18b
13w18a
13w17a
1.5.2
13w16b
13w16a
1.5.1
1.5
1.4.7
1.4.6
1.4.5
1.4.4
1.4.3
1.4.2
1.4.1
1.4
1.3.2
1.3.1
1.3
1.2.5
1.2.4
1.2.3
1.2.2
1.2.1
1.1
1.0
b1.8.1
b1.8
b1.7.3
b1.7.2
b1.7
b1.6.6
b1.6.5
b1.6.4
b1.6.3
b1.6.2
b1.6.1
b1.6
b1.5_01
b1.5
b1.4_01
b1.4
b1.3_01
b1.3b
b1.2_02
b1.2_01
b1.2
b1.1_02
b1.1_01
b1.0.2
b1.0_01
b1.0
a1.2.6
a1.2.5
a1.2.4_01
a1.2.3_04
a1.2.3_02
a1.2.3_01
a1.2.3
a1.2.2b
a1.2.2a
a1.2.1_01
a1.2.1
a1.2.0_02
a1.2.0_01
a1.2.0
a1.1.2_01
a1.1.2
a1.1.0
a1.0.17_04
a1.0.17_02
a1.0.16
a1.0.15
a1.0.14
a1.0.11
a1.0.5_01
a1.0.4
inf-20100618
c0.30_01c
c0.0.13a
c0.0.13a_03
c0.0.11a
rd-161348
rd-160052
rd-20090515
rd-132328
rd-132211
`

// VersionPredicate.parse(list) then test(VersionParser.parse(version, false)) in Fabric Loader 0.20.1:
// 1 matches, 0 does not, E the loader refuses the predicate. Columns: VERSIONS in order.
const VERSIONS: readonly string[] = [
  '1.0.0',
  '1.0',
  '1',
  '1.2.3',
  '1.2.3-beta.1',
  '1.2.3-beta.2',
  '1.2.3-beta.11',
  '1.2.3-alpha',
  '1.2.3-rc.1',
  '1.2.3+build.5',
  '1.2.3-beta+build',
  '1.2.4',
  '1.3.0',
  '2.0.0',
  '0.20.1',
  '0.14.25',
  '1.20.5-beta.1',
  '1.20.5-alpha.24.14.a',
  '1.20.5',
  '1.21.4',
  '1.21',
  '26.4-alpha.1',
  '26.4',
  '1.16-rc.9',
  '1.01.0',
  '1.0.0-',
  '1.0.0-0',
  '1.0.0-a..b',
  '1.0.0-01',
  'abc',
  '1.x',
  '1.0.0.0.1',
  '1.2.3-SNAPSHOT',
  '0.92.2+1.20.1',
  '21',
  '8',
  '17',
  '25',
]
const PREDICATE_MATRIX: ReadonlyArray<readonly [string, string]> = [
  ['*', '11111111111111111111111111111111111111'],
  ['', '11111111111111111111111111111111111111'],
  ['>=1.0.0', '11111111111111001111111110000001101111'],
  ['>1.0.0', '00011111111111001111111110000001101111'],
  ['<2', '11111111111110111111100111101001110000'],
  ['<=1.2.3', '11111111111000110000000011101001110000'],
  ['=1.2.3', '00010000010000000000000000000000000000'],
  ['1.2.3', '00010000010000000000000000000000000000'],
  ['~1.2', '00011111111100000000000000000000100000'],
  ['~1.2.3', '00010000010100000000000000000000000000'],
  ['^1.2.3', '00010000010110001111100100000000000000'],
  ['^0.20', '00000000000000100000000000000000010000'],
  ['1.x', '11111111111110001111100111101001100000'],
  ['1.2.x', '00011111111100000000000000000000100000'],
  ['1.2.3.x', '00011111111000000000000000000000100000'],
  ['1.20.x', '00000000000000001110000000000000000000'],
  ['1.x.x', '11111111111110001111100111101001100000'],
  ['x', '00000000000000000000000000000000000000'],
  ['X.1', '00000000000000000000000000000000000000'],
  ['>=1.0 <2.0', '11111111111110001111100110000001100000'],
  ['>=1.20.5- <1.21-', '00000000000000001110000000000000000000'],
  ['>=1.20.5-alpha.24.14.a', '00000000000001001111111000000000001111'],
  ['~1.21', '00000000000000000001100000000000000000'],
  ['>=0.14.25', '11111111111111111111111111101001111111'],
  ['>=0.20.0', '11111111111111101111111111101001111111'],
  ['>=17', '00000000000000000000011000000000001011'],
  ['>=1.8', '00000000000001001111111100000000001111'],
  ['abc', '00000000000000000000000000000100000000'],
  ['>=abc', '00000000000000000000000000000100000000'],
  ['~abc', '00000000000000000000000000000100000000'],
  ['<=abc', '00000000000000000000000000000100000000'],
  ['1.2.3 *', '00010000010000000000000000000000000000'],
  ['  >=1  ', '11111111111111001111111110000001101111'],
  ['>=1\t<2', '00000000000000000000000000000000000000'],
  ['1.2.3-beta.2', '00000100000000000000000000000000000000'],
  ['>1.2.3-beta.1', '00010110110111001111111100000000001111'],
  ['<1.2.3', '11101111101000110000000011101001110000'],
  ['=1.0', '11100000000000000000000000000000000000'],
  ['^1', '11111111111110001111100110000001100000'],
  ['~1', '11100000000000000000000000000001000000'],
  ['1.20.5-beta.1', '00000000000000001000000000000000000000'],
  ['1.0.0-', '00000000000000000000000001000000000000'],
  ['>=1.0.0-', '11111111111111001111111111101001101111'],
  ['==1.0', '00000000000000000000000000000000000000'],
  ['>=1.x', 'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE'],
  ['<abc', 'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE'],
  ['x.x', 'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE'],
  ['>=', 'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE'],
  ['1.2.3-beta.x', '00000000000000000000000000000000000000'],
  ['1.*', '11111111111110001111100111101001100000'],
]

// Version.compareTo in Fabric Loader 0.20.1, row against column: + greater, - smaller, 0 equal.
const COMPARE_MATRIX: ReadonlyArray<readonly [string, string]> = [
  ['1', '000-----------++---------++-+----+----'],
  ['8', '+++++++++++++++++++++--++++++-++++-0--'],
  ['17', '+++++++++++++++++++++--++++++-++++-+0-'],
  ['21', '+++++++++++++++++++++--++++++-++++0++-'],
  ['25', '+++++++++++++++++++++--++++++-+++++++0'],
  ['1.0.0', '000-----------++---------++-+----+----'],
  ['1.0', '000-----------++---------++-+----+----'],
  ['1.2.3', '+++0+++++0+---++--------+++++--+++----'],
  ['1.2.3-beta.1', '+++-0--+--+---++--------+++++--+++----'],
  ['1.2.3-beta.2', '+++-+0-+--+---++--------+++++--+++----'],
  ['1.2.3-beta.11', '+++-++0+--+---++--------+++++--+++----'],
  ['1.2.3-alpha', '+++----0------++--------+++++--+++----'],
  ['1.2.3-rc.1', '+++-++++0-+---++--------+++++--+++----'],
  ['1.2.3+build.5', '+++0+++++0+---++--------+++++--+++----'],
  ['1.2.3-beta+build', '+++----+--0---++--------+++++--+++----'],
  ['1.2.4', '+++++++++++0--++--------+++++--+++----'],
  ['1.3.0', '++++++++++++0-++--------+++++--+++----'],
  ['2.0.0', '+++++++++++++0+++++++--++++++-++++----'],
  ['0.20.1', '--------------0+----------------------'],
  ['0.14.25', '---------------0----------------------'],
  ['1.20.5-beta.1', '+++++++++++++-++0+-----++++++--+++----'],
  ['1.20.5-alpha.24.14.a', '+++++++++++++-++-0-----++++++--+++----'],
  ['1.20.5', '+++++++++++++-++++0----++++++--+++----'],
  ['1.21.4', '+++++++++++++-+++++0+--++++++--+++----'],
  ['1.21', '+++++++++++++-+++++-0--++++++--+++----'],
  ['26.4-alpha.1', '+++++++++++++++++++++0-++++++-++++++++'],
  ['26.4', '++++++++++++++++++++++0++++++-++++++++'],
  ['1.16-rc.9', '+++++++++++++-++-------0+++++--+++----'],
  ['1.01.0', '+++-----------++--------0++++--+-+----'],
  ['1.0.0-', '--------------++---------0-------+----'],
  ['1.0.0-0', '--------------++---------+0------+----'],
  ['1.0.0-a..b', '+++-----------++---------++0+----+----'],
  ['1.0.0-01', '--------------++---------++-0----+----'],
  ['abc', '+++++++++++++++++++++++++++++0++++++++'],
  ['1.x', '+++++++++++++-+++++++--++++++-0+++----'],
  ['1.0.0.0.1', '+++-----------++---------++++--0-+----'],
  ['1.2.3-SNAPSHOT', '+++-----------++--------+++++--+0+----'],
  ['0.92.2+1.20.1', '--------------++-----------------0----'],
]

describe('fabricMinecraftVersion', () => {
  it('gives the version Fabric Loader sees for every id of the manifest from 18w47b on', () => {
    const wrong: string[] = []
    for (const line of lines(LOADER_NORMALIZED)) {
      const [id, normalized] = line.split('|') as [string, string]
      if (fabricMinecraftVersion(id) !== normalized)
        wrong.push(`${id}: ${String(fabricMinecraftVersion(id))} instead of ${normalized}`)
    }
    expect(wrong).toEqual([])
    expect(lines(LOADER_NORMALIZED).length).toBeGreaterThan(490)
  })

  it('gives every normalized version as a semantic version the predicates compare', () => {
    for (const line of lines(LOADER_NORMALIZED)) {
      const normalized = line.split('|')[1] as string
      expect(parseFabricVersion(normalized).kind).toBe('semantic')
    }
  })

  it('returns null for older ids, April Fools versions and ids it does not know', () => {
    const answered = lines(NOT_CHECKED).filter((id) => fabricMinecraftVersion(id) !== null)
    expect(answered).toEqual([])
    for (const id of ['', '1.21.11 ', 'b1.7.3', 'rd-132211', '1.13.2', '18w47a', 'whatever', '1.22-pre']) {
      expect(fabricMinecraftVersion(id)).toBeNull()
    }
  })

  it('orders the versions of a release as Fabric does', () => {
    const order = ['1.20.5-alpha.24.6.a', '1.20.5-beta.1', '1.20.5-rc.1', '1.20.5']
    const ids = ['24w06a', '1.20.5-pre1', '1.20.5-rc1', '1.20.5']
    expect(ids.map(fabricMinecraftVersion)).toEqual(order)
    expect(matchesPredicate(fabricMinecraftVersion('24w06a') as string, ['>=1.20.5-'])).toBe(true)
    expect(matchesPredicate(fabricMinecraftVersion('24w06a') as string, ['>=1.20.5'])).toBe(false)
  })
})

describe('matchesPredicate', () => {
  it('answers like Fabric Loader 0.20.1 for every predicate and version of the table', () => {
    const wrong: string[] = []
    for (const [predicate, row] of PREDICATE_MATRIX) {
      VERSIONS.forEach((version, index) => {
        let got: string
        try {
          got = matchesPredicate(version, [predicate]) ? '1' : '0'
        } catch (error) {
          got = error instanceof FabricVersionError ? 'E' : `threw ${String(error)}`
        }
        if (got !== row[index])
          wrong.push(`${JSON.stringify(predicate)} on ${version}: ${got} instead of ${row[index] ?? '?'}`)
      })
    }
    expect(wrong).toEqual([])
  })

  it('matches when any predicate of the list matches (ModDependencyImpl.matches) and never on an empty list', () => {
    expect(matchesPredicate('1.0.0', ['>=2', '<1.1'])).toBe(true)
    expect(matchesPredicate('1.5.0', ['>=2', '<1.1'])).toBe(false)
    expect(matchesPredicate('1.0.0', [])).toBe(false)
  })

  it('refuses an empty version (VersionParser.parse) and a wildcard outside an equality', () => {
    expect(() => parseFabricVersion('')).toThrow(FabricVersionError)
    expect(() => parseVersionPredicate('>=1.x')).toThrow(FabricVersionError)
    expect(() => parseVersionPredicate('x.x')).toThrow(FabricVersionError)
  })
})

describe('compareFabricVersions', () => {
  it('orders like Version.compareTo in Fabric Loader 0.20.1', () => {
    const wrong: string[] = []
    for (const [a, row] of COMPARE_MATRIX) {
      VERSIONS.forEach((b, index) => {
        const sign = Math.sign(compareFabricVersions(parseFabricVersion(a), parseFabricVersion(b)))
        const got = sign > 0 ? '+' : sign < 0 ? '-' : '0'
        if (got !== row[index]) wrong.push(`${a} vs ${b}: ${got} instead of ${row[index] ?? '?'}`)
      })
    }
    expect(wrong).toEqual([])
  })

  it('reads a version that is not semantic as a plain string', () => {
    expect(parseFabricVersion('1.2.3-SNAPSHOT').kind).toBe('semantic')
    expect(parseFabricVersion('abc').kind).toBe('string')
    expect(parseFabricVersion('1.x').kind).toBe('string')
  })
})

describe('fabricJavaVersion', () => {
  it('is the Java major as Fabric names its java built-in mod', () => {
    expect(fabricJavaVersion(8)).toBe('8')
    expect(fabricJavaVersion(21)).toBe('21')
    expect(matchesPredicate(fabricJavaVersion(21), ['>=17'])).toBe(true)
    expect(matchesPredicate(fabricJavaVersion(17), ['>=21'])).toBe(false)
  })
})
