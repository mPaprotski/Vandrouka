import {libreMap} from '../map/libre';
import {offlineMap} from '../map/offline';
import { Text } from './ui/ThemedText';
import { useForegroundLocation } from '../hooks/useForegroundLocation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { MAP_DOCUMENT_ORIGIN, isMapDocumentNavigation, parseMapMessage, placesScript, userLocationScript, walkScript, type MapPlace, type MapStage } from '../map/document';
import type { MapWalk } from '../walks/geometry';
import { AppButton } from './ui/AppButton';
import { ErrorState, LoadingState } from './ui/ContentState';
import { useTheme } from './ui/theme';

function MapContent({ fallback, onFallback, places, centerRequest = 0, onSelect, onShowList, route, topInset = 0, onPick }: {
  fallback:boolean; onFallback:()=>void; places: readonly MapPlace[]; centerRequest?: number; onSelect: (id: number) => void; onShowList: () => void;
  route?: MapWalk; topInset?: number; onPick?: (point: {lat: number; lon: number}) => void;
}) {
const { colors, dark } = useTheme();
const styles = useStyles();
  const { position, state } = useForegroundLocation();
  const stale = state.status !== 'success';
  const centered = useRef(0);

  // WebView 14 defaults its extra props generic to undefined; specify object for strict TS.
  const webView = useRef<WebView<object>>(null);
  const stage = useRef<MapStage | 'webview' | 'ready'>('webview');
  const [diagnostic, setDiagnostic] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tileCode, setTileCode] = useState('MAP_TILES');
  const [tiles, setTiles] = useState<'loading' | 'ready' | 'slow'>('loading');
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('Не удалось загрузить карту. Откройте список мест или повторите попытку.');
  const [attempt, setAttempt] = useState(0);
  const allowPick = !!onPick;
  const html = useMemo(() => (fallback ? offlineMap : libreMap)(dark,allowPick), [dark, allowPick, fallback]);
  const source = useMemo(() => ({ html: html ?? '', baseUrl: MAP_DOCUMENT_ORIGIN }), [html]);
  function stopTimer() { if (timer.current) clearTimeout(timer.current); timer.current = null; }
  function fail(text: string) { stopTimer(); setMessage(text); setPhase('error'); }

  useEffect(() => {
    if (!html) return;
    stage.current = 'webview';
    timer.current = setTimeout(() => {
      if (stage.current === 'ready') return;
      if (!fallback) { onFallback(); return; }
      const labels = { webview: 'Не удалось запустить окно карты.', document: 'Не удалось дождаться загрузки библиотеки карты.', library: 'Не удалось дождаться запуска карты.', style: 'Не удалось дождаться загрузки стиля карты.', sources: 'Стиль получен, но его ресурсы ещё не загрузились.' };
      setDiagnostic('MAP_' + stage.current.toUpperCase());
      setMessage(labels[stage.current] + ' Повторите попытку или откройте список мест.');
      setPhase('error');
    }, 30000);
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
          const value = parseMapMessage(event.nativeEvent.data, places, !!onPick);
          if (!value) return;
          if (value.type === 'error' && !fallback) { stopTimer(); onFallback(); return; }
          if (value.type === 'pick') { onPick?.({lat: value.lat, lon: value.lon}); return; }
          if (value.type === 'progress') { stage.current = value.stage; return; }
          if (value.type === 'tile-status') {
            setTileCode(!value.rendered ? 'MAP_RENDER' : !value.sourceRequested ? 'MAP_SOURCE_START' : !value.sourceLoaded ? 'MAP_SOURCE_PENDING' : 'MAP_TILE_PENDING'); return;
          }
          if (value.type === 'tiles') {
            stage.current = 'ready'; stopTimer(); setTiles('ready'); setDiagnostic(undefined); setPhase('ready');
            webView.current?.injectJavaScript(placesScript(places));
            if (route) webView.current?.injectJavaScript(walkScript(route));
            webView.current?.injectJavaScript(userLocationScript(position, !route && !onPick, false, stale)); return;
          }
          if (value.type === 'ready') {
            stage.current = 'ready'; stopTimer(); setDiagnostic(undefined); setPhase('ready');
            webView.current?.injectJavaScript(placesScript(places));
            if (route) webView.current?.injectJavaScript(walkScript(route));
            webView.current?.injectJavaScript(userLocationScript(position, !route && !onPick, false, stale));
            setTiles('loading');
            timer.current = setTimeout(() => {
              setTiles('slow');
              webView.current?.injectJavaScript('window.reportTileStatus && window.reportTileStatus(); true;');
            }, 30000);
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
      {route && phase === 'ready' && <View style={styles.walkControls}>
        <AppButton title="Весь маршрут" variant="secondary" onPress={() => webView.current?.injectJavaScript('window.fitWalk && window.fitWalk(); true;')} />
        {position && <AppButton title="Моё положение" variant="secondary" onPress={() => webView.current?.injectJavaScript(userLocationScript(position, true, true, stale))} />}
      </View>}
      {phase === 'ready' && tiles !== 'ready' && <View style={[styles.tileNotice, { top: topInset + 12 }]} accessibilityLiveRegion="polite">
        {tiles === 'loading' && <ActivityIndicator color={colors.primary} />}
        <Text style={styles.noticeText}>{tiles === 'slow' ? `Подложка карты не загрузилась. Можно выбрать маркер или открыть список. Код: ${tileCode}` : 'Загружаем подложку карты…'}</Text>
      </View>}
      {phase !== 'ready' && <View pointerEvents={phase === 'loading' ? 'box-none' : 'auto'} style={[styles.overlay, phase === 'loading' && styles.loadingOverlay]}>
        {phase === 'loading'
          ? <LoadingState message="Загружаем карту Минска…" />
          : <ErrorState title="Карта недоступна" message={message} requestId={diagnostic} onRetry={() => { setDiagnostic(undefined); setPhase('loading'); setAttempt(value => value + 1); }} />}
        <AppButton title="Открыть список" variant="secondary" onPress={onShowList} />
      </View>}
    </View>
  );
}

function useStyles() { const { colors } = useTheme(); return StyleSheet.create({
  walkControls: { position: 'absolute', bottom: 12, left: 12, right: 12, gap: 8 },
  container: { flex: 1, backgroundColor: colors.background },
  webview: { flex: 1, backgroundColor: colors.background },
  fallback: { flex: 1, padding: 22, paddingTop: 140, paddingBottom: 140, justifyContent: 'center' },
  tileNotice: { position: 'absolute', top: 12, left: 12, right: 60, borderRadius: 12, backgroundColor: colors.surface, padding: 12, flexDirection: 'row', gap: 10 },
  noticeText: { flex: 1, color: colors.secondary, fontSize: 13 },
  loadingOverlay: { backgroundColor: 'transparent', justifyContent: 'flex-end' },
  overlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: colors.background, padding: 22, justifyContent: 'center', gap: 14 },
}); }

// A style change starts a fresh map lifecycle, including loading and bridge state.
export function PlacesMap(props: Omit<Parameters<typeof MapContent>[0], 'fallback'|'onFallback'>) {
  const { dark } = useTheme();
  const [fallback, setFallback] = useState(false);
  const onFallback = useCallback(() => setFallback(true), []);
  return <MapContent key={String(dark)+String(fallback)} fallback={fallback} onFallback={onFallback} {...props} />;
}
