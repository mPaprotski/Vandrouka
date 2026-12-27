import { requireNativeView } from 'expo';
import { useFocusEffect } from 'expo-router';
import { archive, apiKey, MapPrompt, useMapDecision } from '../map/MapConsent';
import { mapMode } from '../map/provider';
import { useNetInfo } from '@react-native-community/netinfo';
import { tileRequest } from '../map/belarus';
import { mapKitStyles } from '../map/mapStyle';
import {libreMap} from '../map/libre';
import {offlineMap} from '../map/offline';
import { Text } from './ui/ThemedText';
import { useForegroundLocation } from '../hooks/useForegroundLocation';
import Svg, { Circle, Path } from 'react-native-svg';
import { forwardRef, useImperativeHandle, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { MAP_DOCUMENT_ORIGIN, isMapDocumentNavigation, parseMapMessage, placesScript, userLocationScript, walkScript, type MapPlace, type MapStage } from '../map/document';
import type { MapWalk } from '../walks/geometry';
import { AppButton } from './ui/AppButton';
import { ErrorState, LoadingState } from './ui/ContentState';
import { useTheme } from './ui/theme';

type CompassHandle = { update: (degrees: number) => void };
type ControlsProps = { onZoom: (step: number) => void; onCenter: () => void; onNorth: () => void };

// Keep camera updates local so rotating the compass never resends places or GPS to the map.
const MapControls = forwardRef<CompassHandle, ControlsProps>(function MapControls({ onZoom, onCenter, onNorth }, ref) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [bearing, setBearing] = useState(0);
  const [compact, setCompact] = useState(false);
  useImperativeHandle(ref, () => ({ update: degrees => setBearing(Math.round(degrees) % 360) }), []);
  const button = ({ pressed }: { pressed: boolean }) => [styles.zoomButton, pressed && { opacity: 0.75 }];
  return <View style={StyleSheet.absoluteFill} pointerEvents="box-none"
    onLayout={e => setCompact(e.nativeEvent.layout.height < 244)}>
    <View pointerEvents="box-none" style={[styles.zoomControls, compact && styles.compactControls]}>
      <View style={{ width: 44, height: 44 }} pointerEvents="box-none">
        {bearing !== 0 && <Pressable accessibilityRole="button" accessibilityLabel="Вернуть север наверх"
          style={button} onPress={onNorth}>
          <View style={{ transform: [{ rotate: `${-bearing}deg` }] }}>
            <Svg width={30} height={30} viewBox="0 0 32 32">
              <Circle cx="16" cy="16" r="14" stroke={colors.border} fill="none" />
              <Path d="M16 2 L22 17 L16 15 L10 17 Z" fill={colors.action} />
              <Path d="M16 30 L10 17 L16 15 L22 17 Z" fill={colors.secondary} />
              <Circle cx="16" cy="16" r="2" fill={colors.surface} />
            </Svg>
          </View>
        </Pressable>}
      </View>
      {[1, -1].map(step => <Pressable key={step} accessibilityRole="button"
        accessibilityLabel={step > 0 ? 'Приблизить' : 'Отдалить'}
        style={button} onPress={() => onZoom(step)}>
        <Text style={{ fontSize: 23 }}>{step > 0 ? '+' : '−'}</Text>
      </Pressable>)}
      <Pressable accessibilityRole="button" accessibilityLabel="Моё местоположение" style={button} onPress={onCenter}>
        <Svg width={24} height={24} viewBox="0 0 24 24">
          <Circle cx="12" cy="12" r="8" fill="none" stroke={colors.location} strokeWidth={2} />
          <Path d="M12 1V4 M12 20V23 M1 12H4 M20 12H23" stroke={colors.location} strokeWidth={2} strokeLinecap="round" />
          <Circle cx="12" cy="12" r="3.5" fill={colors.location} />
        </Svg>
      </Pressable>
    </View>
  </View>;
});

function useMapLocation() {
  const { position, state, locate } = useForegroundLocation();
  const [centerRequest, request] = useState(0);
  const compass = useRef<CompassHandle>(null);
  const onCenter = () => {
    request(n => n + 1);
    void locate();
  };
  return { position, state, centerRequest, onCenter, compass };
}

function MapContent({ fallback, onFallback, places, onSelect, onShowList, route, topInset = 0, onPick }: {
  fallback:boolean; onFallback:()=>void; places: readonly MapPlace[]; onSelect: (id: number) => void; onShowList: () => void;
  route?: MapWalk; topInset?: number; onPick?: (point: {lat: number; lon: number}) => void;
}) {
const { colors, dark } = useTheme();
const styles = useStyles();
  const { position, state, centerRequest, onCenter, compass } = useMapLocation();
  const stale = state.status !== 'success';
  const centered = useRef(0);

  // WebView 14 defaults its extra props generic to undefined; specify object for strict TS.
  const webView = useRef<WebView<object>>(null);
  const stage = useRef<MapStage | 'webview' | 'ready'>('webview');
  const [diagnostic, setDiagnostic] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastProgress = useRef(0);
  const [tiles, setTiles] = useState<'loading' | 'ready' | 'slow'>('loading');
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('Не удалось загрузить карту. Откройте список мест или повторите попытку.');
  const [attempt, setAttempt] = useState(0);
  const allowPick = !!onPick;
  const html = useMemo(() => fallback ? offlineMap(dark, allowPick) : libreMap(dark, allowPick, !!archive), [dark, allowPick, fallback]);
  const source = useMemo(() => ({ html: html ?? '', baseUrl: MAP_DOCUMENT_ORIGIN }), [html]);
  function stopTimer() { if (timer.current) clearTimeout(timer.current); timer.current = null; }
  function fail(text: string) { stopTimer(); setMessage(text); setPhase('error'); }

  useEffect(() => {
    if (!html) return;
    stage.current = 'webview';
    lastProgress.current = Date.now();
    const checkStall = () => {
      if (stage.current === 'ready') return;
      const remaining = 30000 - (Date.now() - lastProgress.current);
      if (remaining > 0) {
        timer.current = setTimeout(checkStall, remaining);
        return;
      }
      if (!fallback) { onFallback(); return; }
      const labels = { webview: 'Не удалось запустить окно карты.', document: 'Не удалось дождаться загрузки библиотеки карты.', library: 'Не удалось дождаться запуска карты.', style: 'Не удалось дождаться загрузки стиля карты.', sources: 'Стиль получен, но его ресурсы ещё не загрузились.' };
      setDiagnostic('MAP_' + stage.current.toUpperCase());
      setMessage(labels[stage.current] + ' Повторите попытку или откройте список мест.');
      setPhase('error');
    };
    timer.current = setTimeout(checkStall, 30000);
    return stopTimer;
  }, [html, attempt, fallback, onFallback]);

  useEffect(() => {
    if (phase === 'ready') webView.current?.injectJavaScript(placesScript(places));
  }, [places, phase]);

  useEffect(() => {
    if (phase === 'ready') webView.current?.injectJavaScript(walkScript(route ?? null));
  }, [route, places, phase]);

  useEffect(() => {
    if (phase === 'ready') webView.current?.injectJavaScript(userLocationScript(position, !route && !onPick, false, stale));
  }, [position, phase, route, onPick, stale]);

  useEffect(() => {
    if (phase === 'ready' && position && centerRequest !== centered.current) {
      centered.current = centerRequest;
      webView.current?.injectJavaScript(userLocationScript(position, true, true, stale));
    }
  }, [centerRequest, phase, position, stale]);

  function openAttribution(url: string) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && ['www.openstreetmap.org', 'openstreetmap.org'].includes(parsed.hostname)) {
        void Linking.openURL(url).catch(() => {});
      }
    } catch { /* Block unexpected navigation. */ }
  }

  return (
    <View style={styles.container}>
      <View style={styles.container}>
        <WebView<object>
          key={attempt}
          ref={webView}
          source={source}
          onLoadEnd={() => webView.current?.injectJavaScript('window.reportMapStatus && window.reportMapStatus(); true;')}
          onLayout={() => webView.current?.injectJavaScript('window.resizeMap && window.resizeMap(); true;')}
          originWhitelist={['*']}
          androidLayerType="hardware"
          javaScriptEnabled
          geolocationEnabled={false}
          domStorageEnabled
          scrollEnabled={false}
          mixedContentMode="never"
          allowFileAccess={false}
          javaScriptCanOpenWindowsAutomatically={false}
          onShouldStartLoadWithRequest={request => {
            if (isMapDocumentNavigation(request.url)) return true;
            openAttribution(request.url); return false;
          }}
          onOpenWindow={event => openAttribution(event.nativeEvent.targetUrl)}
          onMessage={event => {
            const tile = tileRequest(event.nativeEvent.data);
            if (tile && archive && !fallback) {
              lastProgress.current = Date.now();
              const target = webView.current;
              void archive.tile(tile.z, tile.x, tile.y).then(data => {
                if (target && target === webView.current) {
                  lastProgress.current = Date.now();
                  target.injectJavaScript(`window.receiveTile?.(${tile.id},${JSON.stringify(data)}); true;`);
                }
              }).catch(() => { if (target === webView.current) onFallback(); });
              return;
            }
            const value = parseMapMessage(event.nativeEvent.data, places, !!onPick);
            if (!value) return;
            if (value.type === 'bearing') { compass.current?.update(value.degrees); return; }
            if (value.type === 'error' && !fallback) { stopTimer(); onFallback(); return; }
            if (value.type === 'pick') { onPick?.({lat: value.lat, lon: value.lon}); return; }
            if (value.type === 'progress') { lastProgress.current = Date.now(); stage.current = value.stage; return; }
            if (value.type === 'tiles') {
              stage.current = 'ready'; stopTimer(); setTiles('ready'); setDiagnostic(undefined); setPhase('ready');
              return;
            }
            if (value.type === 'ready') {
              if (stage.current === 'ready') return;
              stage.current = 'ready'; stopTimer(); setDiagnostic(undefined); setPhase('ready');
              lastProgress.current = Date.now();
              setTiles('loading');
              const checkTiles = () => {
                const idle = Date.now() - lastProgress.current;
                if (idle >= 60000) { onFallback(); return; }
                setTiles('slow');
                timer.current = setTimeout(checkTiles, 60000 - idle);
              };
              timer.current = setTimeout(checkTiles, 30000);
            } else if (value.type === 'select') onSelect(value.id);
            else { setDiagnostic('MAP_' + value.code.toUpperCase()); fail(value.code === 'webgl' ? 'Устройство не смогло отобразить карту. Используйте список мест.' : value.code === 'auth' ? 'Карта временно недоступна. Используйте список мест.' : 'Не удалось загрузить карту. Повторите попытку.'); }
          }}
          onError={() => fallback ? fail('Не удалось открыть карту. Попробуйте ещё раз.') : onFallback()}
          onRenderProcessGone={() => fallback ? fail('Карта была остановлена системой. Попробуйте открыть её снова.') : onFallback()}
          onContentProcessDidTerminate={() => fallback ? fail('Карта была остановлена системой. Попробуйте открыть её снова.') : onFallback()}
          style={styles.webview}
        />
        {position && stale && phase === 'ready' && <View pointerEvents="none" style={[styles.tileNotice, { top: topInset + 60 }]}>
          <Text style={styles.noticeText}>Последнее известное положение · {new Date(position.timestamp).toLocaleString('ru-RU')}</Text>
        </View>}
        {phase === 'ready' && <MapControls ref={compass} onCenter={onCenter}
          onNorth={() => webView.current?.injectJavaScript('window.resetNorth?.(); true;')}
          onZoom={step =>
          webView.current?.injectJavaScript(`window.zoomBy?.(${step}); true;`)} />}
        {phase === 'ready' && tiles !== 'ready' && <View style={[styles.tileNotice, { top: topInset + 12 }]} accessibilityLiveRegion="polite">
          {tiles === 'loading' && <ActivityIndicator color={colors.primary} />}
          <Text style={styles.noticeText}>{tiles === 'slow' ? 'Карта загружается дольше обычного. Уже можно выбрать место или открыть список.' : 'Загружаем подложку карты…'}</Text>
        </View>}
        {phase !== 'ready' && <View pointerEvents={phase === 'loading' ? 'box-none' : 'auto'} style={[styles.overlay, phase === 'loading' && styles.loadingOverlay]}>
          {phase === 'loading'
            ? <LoadingState message="Загружаем карту…" />
            : <ErrorState title="Карта недоступна" message={message} requestId={diagnostic} onRetry={() => { setDiagnostic(undefined); setPhase('loading'); setAttempt(value => value + 1); }} />}
          <AppButton title="Открыть список" variant="secondary" onPress={onShowList} />
        </View>}
      </View>
      {route && phase === 'ready' && <AppButton title="Весь маршрут" variant="secondary"
        onPress={() => webView.current?.injectJavaScript('window.fitWalk?.(); true;')} />}
    </View>
  );
}

function useStyles() { const { colors } = useTheme(); return StyleSheet.create({
  zoomControls: { position: 'absolute', right: 10, top: '50%', marginTop: -97, gap: 6 },
  compactControls: { flexDirection: 'row', marginTop: -22 },
  zoomButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  container: { flex: 1, backgroundColor: colors.background },
  webview: { flex: 1, backgroundColor: colors.background },
  fallback: { flex: 1, padding: 22, paddingTop: 140, paddingBottom: 140, justifyContent: 'center' },
  tileNotice: { position: 'absolute', top: 12, left: 12, right: 60, borderRadius: 12, backgroundColor: colors.surface, padding: 12, flexDirection: 'row', gap: 10 },
  noticeText: { flex: 1, color: colors.secondary, fontSize: 13 },
  loadingOverlay: { backgroundColor: 'transparent', justifyContent: 'flex-end' },
  overlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: colors.background, padding: 22, justifyContent: 'center', gap: 14 },
}); }

type Props = Omit<Parameters<typeof MapContent>[0], 'fallback'|'onFallback'>;
type MapEvent = { type: 'bearing'; degrees: number } | { type: 'loaded' | 'error' } | { type: 'select'; id: number } | { type: 'pick'; lat: number; lon: number };
const OnlineView = apiKey && archive ? requireNativeView<{
  style: typeof StyleSheet.absoluteFill;
  payload: string;
  onMapEvent: (event: { nativeEvent: MapEvent }) => void;
}>('VandroukaMaps') : null;

function OnlineMap({ places, route, onSelect, onPick, onFallback, topInset = 0 }: Props & { onFallback: () => void }) {
  const { dark } = useTheme();
  const styles = useStyles();
  const { position, state, centerRequest, onCenter, compass } = useMapLocation();
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  const [zoomSteps, setZoomSteps] = useState(0);
  const [fit, setFit] = useState(0);
  const [north, setNorth] = useState(0);
  const stale = state.status !== 'success';
  useEffect(() => {
    if (loaded) return;
    // MapKit can display usable tiles long before the final load callback.
    const timeout = setTimeout(() => setSlow(true), 9000);
    return () => clearTimeout(timeout);
  }, [loaded]);
  if (!OnlineView) return null;
  const destination = places.find(place => place.selected) ?? places[0];
  const openMaps = () => {
    const target = destination ? '?ll=' + destination.lon + '%2C' + destination.lat + '&z=15' : '';
    void Linking.openURL('https://yandex.ru/maps/' + target).catch(onFallback);
  };
  const payload = JSON.stringify({
    key: apiKey, consent: true, dark, theme: dark ? mapKitStyles.dark : mapKitStyles.light, places, route, position, stale, fit,
    zoomSteps, north, center: centerRequest, pick: !!onPick,
  });
  return <View style={styles.container}>
    <View style={{ flex: 1 }}>
      <OnlineView style={StyleSheet.absoluteFill} payload={payload} onMapEvent={({ nativeEvent: e }) => {
      if (e.type === 'bearing') compass.current?.update(e.degrees);
      if (e.type === 'loaded') setLoaded(true);
      if (e.type === 'error') onFallback();
      if (e.type === 'select') onSelect(e.id);
      if (e.type === 'pick') onPick?.({ lat: e.lat, lon: e.lon });
    }}/>
    <MapControls ref={compass} onCenter={onCenter} onNorth={() => setNorth(n => n + 1)} onZoom={step => setZoomSteps(value => value + step)} />
    {!loaded && !slow && <View pointerEvents="none" style={[styles.tileNotice, { top: topInset + 12 }]}>
      <Text style={styles.noticeText}>Загружаем Яндекс Карты…</Text>
    </View>}
    {loaded && position && stale && <View pointerEvents="none" style={[styles.tileNotice, { top: topInset + 60 }]}>
      <Text style={styles.noticeText}>Последнее известное положение · {new Date(position.timestamp).toLocaleString('ru-RU')}</Text>
    </View>}
    </View>
    {!archive?.isMapTest && <AppButton title="Открыть в Картах" variant="secondary" onPress={openMaps} />}
    {route && <AppButton title="Весь маршрут" variant="secondary" onPress={() => setFit(v => v + 1)} />}
  </View>;
}

export function PlacesMap(props: Props) {
  const { choice } = useMapDecision();
  return <MapSession key={choice} {...props} />;
}

function MapSession(props: Props) {
  const { dark } = useTheme();
  const { isConnected, isInternetReachable } = useNetInfo();
  const [fallback, setFallback] = useState(false);
  const onFallback = useCallback(() => setFallback(true), []);
  const { choice, choose } = useMapDecision();
  const switchOffline = () => choose('offline');
  const [focused, setFocused] = useState(false);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  const options = {
    configured: !!OnlineView, choice, focused, connected: isConnected, reachable: isInternetReachable,
    picking: !!props.onPick,
  };
  const mode = mapMode(options);
  if (apiKey && !focused) return <View style={{ flex: 1 }} />;
  if (mode === 'ask') return <MapPrompt />;
  if (mode === 'yandex')
    return <OnlineMap {...props} onFallback={switchOffline} />;
  return <MapContent key={String(dark)+String(fallback)} fallback={fallback} onFallback={onFallback} {...props} />;
}
