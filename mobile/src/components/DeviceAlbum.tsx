import { useCallback, useState } from 'react';
import { FlatList, Image, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { album, albumScope, exportPhoto, type DevicePhoto } from '../album/device';
import { Text } from './ui/ThemedText';
import { AppButton } from './ui/AppButton';
import { useTheme } from './ui/theme';

export function DeviceAlbum({owner, onBack}: {owner: number; onBack?: () => void}) {
  const styles=useStyles();
  const [photos, setPhotos] = useState<DevicePhoto[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  useFocusEffect(useCallback(() => {
    let active = true;
    async function read() {
      if (!album) return;
      const scope = albumScope(owner);
      const saved = await album.list(scope);
      if (!active) return;
      setPhotos(saved);
      setLoaded(true);
    }
    void read().catch(() => { if (active) setError('Не удалось открыть альбом на устройстве.'); });
    return () => { active = false; };
  }, [owner]));
  async function publish(uri: string) {
    setError('');
    try {
      await exportPhoto(owner, uri, true);
      setPhotos(items => items.map(p => p.uri === uri ? {...p, exported:true} : p));
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось сохранить в галерею.'); }
  }
  return <SafeAreaView edges={['left','right']} style={styles.screen}><FlatList
    data={photos} keyExtractor={p => p.uri} contentContainerStyle={styles.list}
    ListHeaderComponent={<View style={styles.list}>
      <Text style={styles.title}>Снимки на устройстве</Text>
      {onBack && <AppButton title="История посещений" variant="secondary" onPress={onBack}/>}
      {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
    </View>}
    ListEmptyComponent={<Text style={styles.meta}>{loaded ? 'На устройстве пока нет сохранённых снимков.' : 'Открываем снимки…'}</Text>}
    renderItem={({item}) => <View style={styles.card}>
      <Text style={styles.name}>{item.name || 'Фото прогулки'}</Text>
      <Text style={styles.meta}>{new Date(item.created).toLocaleString('ru-RU')}</Text>
      <Image accessibilityLabel={item.name || 'Фото прогулки'} source={{uri:item.uri}} resizeMode="contain" style={styles.photo}/>
      {item.exported ? <Text style={styles.success}>Сохранено в Pictures/Vandrouka</Text> :
        <AppButton title="Сохранить в Pictures/Vandrouka" onPress={() => void publish(item.uri)}/>}
    </View>}
  /></SafeAreaView>;
}
function useStyles(){const {colors}=useTheme();return StyleSheet.create({
  screen: {flex:1, backgroundColor:colors.background}, list: {padding:16, gap:12},
  title: {fontSize:26, fontWeight:'700'}, name: {fontSize:19, fontWeight:'600'},
  meta:{color:colors.secondary}, error:{color:colors.error}, success:{color:colors.success},
  card: {borderWidth:1,borderColor:colors.border,padding:16, gap:8, borderRadius:16, backgroundColor:colors.surface}, photo:{width:'100%', aspectRatio:1,borderRadius:12,backgroundColor:colors.tinted},
});
}
