// The screen of the current route. Each screen is keyed by its route, so that a screen opened
// again with other fields (another collection, another preset) starts from a clean state.
import { routeKey, useNavigation } from '../navigation/navigation.ts'
import { CollectionScreen } from '../screens/collections/CollectionScreen.tsx'
import { CollectionsScreen } from '../screens/collections/CollectionsScreen.tsx'
import { NewCollectionScreen } from '../screens/collections/NewCollectionScreen.tsx'
import { DashboardScreen } from '../screens/dashboard/DashboardScreen.tsx'
import { AssetSourcesScreen } from '../screens/environment/AssetSourcesScreen.tsx'
import { EnvironmentScreen } from '../screens/environment/EnvironmentScreen.tsx'
import { CompareScreen } from '../screens/explorer/CompareScreen.tsx'
import { ElementHistoryScreen } from '../screens/explorer/ElementHistoryScreen.tsx'
import { ExplorerScreen } from '../screens/explorer/ExplorerScreen.tsx'
import { ReportScreen } from '../screens/reports/ReportScreen.tsx'
import { ReportsScreen } from '../screens/reports/ReportsScreen.tsx'
import { SettingsScreen } from '../screens/settings/SettingsScreen.tsx'
import { StudioLogScreen } from '../screens/studio/StudioLogScreen.tsx'
import { StudioScreen } from '../screens/studio/StudioScreen.tsx'
import { UpdateReviewScreen } from '../screens/updates/UpdateReviewScreen.tsx'
import { UpdatesScreen } from '../screens/updates/UpdatesScreen.tsx'
import { CompareVersionsScreen } from '../screens/versions/CompareVersionsScreen.tsx'
import { VersionsScreen } from '../screens/versions/VersionsScreen.tsx'

export function RoutedScreen() {
  const { route } = useNavigation()
  const key = routeKey(route)
  switch (route.screen) {
    case 'dashboard':
      return <DashboardScreen key={key} />
    case 'collections':
      return <CollectionsScreen key={key} />
    case 'collection-new':
      return <NewCollectionScreen key={key} />
    case 'collection':
      return <CollectionScreen key={key} id={route.id} />
    case 'environment':
      return <EnvironmentScreen key={key} collectionId={route.collectionId} />
    case 'environment-asset':
      return <AssetSourcesScreen key={key} collectionId={route.collectionId} assetKey={route.key} />
    case 'settings':
      return <SettingsScreen key={key} {...(route.section === undefined ? {} : { section: route.section })} />
    case 'explorer':
      return (
        <ExplorerScreen
          key={key}
          collectionId={route.collectionId}
          {...(route.preset === undefined ? {} : { preset: route.preset })}
        />
      )
    case 'compare':
      return <CompareScreen key={key} left={route.left} right={route.right} />
    case 'element-history':
      return <ElementHistoryScreen key={key} id={route.id} variant={route.variant} />
    case 'versions':
      return <VersionsScreen key={key} />
    case 'versions-compare':
      return <CompareVersionsScreen key={key} />
    case 'studio':
      return <StudioScreen key={key} />
    case 'studio-log':
      return <StudioLogScreen key={key} sessionId={route.sessionId} />
    case 'updates':
      return <UpdatesScreen key={key} collectionId={route.collectionId} />
    case 'update-review':
      return (
        <UpdateReviewScreen
          key={key}
          collectionId={route.collectionId}
          {...(route.elementKey === undefined ? {} : { elementKey: route.elementKey })}
          {...(route.order === undefined ? {} : { order: route.order })}
        />
      )
    case 'reports':
      return <ReportsScreen key={key} {...(route.preset === undefined ? {} : { preset: route.preset })} />
    case 'report':
      return <ReportScreen key={key} collectionId={route.collectionId} reportId={route.reportId} />
  }
}
