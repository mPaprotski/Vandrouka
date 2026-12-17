import { SvgXml } from 'react-native-svg';
import { navigationAssets } from '../../design/navigationAssets';
import { useTheme } from './theme';
type TabName = keyof typeof navigationAssets.light;
function tabName(value: string): TabName { return value in navigationAssets.light ? value as TabName : 'explore'; }
export function NavigationIcon({ name, activeRoute }: { name: string; activeRoute: string }) {
  const { dark, colors } = useTheme();
  const assets = navigationAssets[dark ? 'dark' : 'light'][tabName(activeRoute)];
  const ink = name === activeRoute ? colors.onAction : colors.primary;
  const xml = assets[tabName(name)].replace(/#(?:171E18|244D3E|DDEADF)/gi, ink);
  return <SvgXml xml={xml} />;
}
