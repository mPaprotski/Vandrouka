import { useTheme } from '../components/ui/theme';
import { Text } from '../components/ui/ThemedText';
import { AppButton } from '../components/ui/AppButton';
import { Link } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const steps = [
  ['01', 'Заметьте больше', 'Находите исторические места и узнавайте истории города.'],
  ['02', 'Сделайте открытие', 'Дойдите до места и сохраните фотографию своей прогулки.'],
  ['03', 'Соберите свою историю', 'Открытия останутся на личной карте путешествий.'],
];

export default function WelcomeScreen() {
  const styles = useStyles();
  const [showSteps, setShowSteps] = useState(false);

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.brand}>вандроўка</Text>
          <Text style={styles.city}>МИНСК</Text>
        </View>

        <View style={styles.illustration} accessible={false}>
          <View style={styles.orbit} />
          <View style={styles.orbitSmall} />
          <View style={styles.marker}><Text style={styles.markerText}>В</Text></View>
          <View style={styles.smallMarker} />
          <Text style={styles.illustrationCaption}>ЗНАКОМЫЙ ГОРОД. НОВЫЕ ОТКРЫТИЯ.</Text>
        </View>

        <Text style={styles.eyebrow}>ИСТОРИИ БЛИЖЕ, ЧЕМ КАЖЕТСЯ</Text>
        <Text style={styles.title}>Город хранит истории.{ '\n' }Найдите свою.</Text>
        <Text style={styles.description}>
          Гуляйте по Минску, открывайте культурные места и сохраняйте воспоминания.
          Ваша следующая история начинается с прогулки.
        </Text>

        <Link href="/explore" replace style={styles.startLink}>Начать прогулку →</Link>

        <AppButton
          title={showSteps ? 'Скрыть подсказки' : 'Как исследовать город'}
          expanded={showSteps}
          onPress={() => setShowSteps(value => !value)}
        />

        {showSteps && (
          <View style={styles.steps}>
            {steps.map(([number, title, description]) => (
              <View key={number} style={styles.step}>
                <Text style={styles.stepNumber}>{number}</Text>
                <View style={styles.stepCopy}>
                  <Text style={styles.stepTitle}>{title}</Text>
                  <Text style={styles.stepDescription}>{description}</Text>
                </View>
              </View>
            ))}
          </View>
        )}
        <Text style={styles.footer}>Каждое место — часть вашей истории.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function useStyles() { const { colors } = useTheme(); return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24, maxWidth: 560, width: '100%', alignSelf: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { color: colors.primary, fontSize: 24, fontWeight: '700', letterSpacing: -1 },
  city: { color: colors.secondary, fontSize: 10, letterSpacing: 2, borderWidth: 1, borderColor: colors.border, borderRadius: 18, paddingHorizontal: 13, paddingVertical: 8 },
  illustration: { height: 150, alignItems: 'center', justifyContent: 'center', marginTop: 12, marginBottom: 20 },
  orbit: { width: 120, height: 120, borderRadius: 60, borderWidth: 1, borderColor: colors.border, transform: [{ scaleX: 1.25 }, { rotate: '-24deg' }] },
  orbitSmall: { position: 'absolute', width: 88, height: 88, borderRadius: 44, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border },
  marker: { position: 'absolute', width: 66, height: 78, backgroundColor: colors.action, borderRadius: 30, borderBottomRightRadius: 4, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-8deg' }] },
  markerText: { color: colors.onAction, fontSize: 36, fontFamily: 'PTSerif_700Bold' },
  smallMarker: { position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: colors.accent, top: 49, right: 59, borderWidth: 4, borderColor: colors.background },
  illustrationCaption: { position: 'absolute', bottom: 0, color: colors.secondary, fontSize: 9, letterSpacing: 1.7 },
  eyebrow: { color: colors.accent, fontSize: 10, letterSpacing: 1.6, marginBottom: 14 },
  title: { color: colors.primary, fontSize: 32, lineHeight: 40, fontFamily: 'PTSerif_700Bold' },
  description: { color: colors.secondary, fontSize: 14, lineHeight: 20, marginTop: 12, marginBottom: 16 },
  startLink: { color: colors.primary, fontSize: 18, fontWeight: '700', paddingVertical: 18, marginBottom: 12 },
  steps: { gap: 20, marginTop: 26 },
  step: { flexDirection: 'row', gap: 14 },
  stepNumber: { color: colors.accent, fontSize: 12, paddingTop: 3 },
  stepCopy: { flex: 1 },
  stepTitle: { color: colors.primary, fontWeight: '600', fontSize: 15, marginBottom: 4 },
  stepDescription: { color: colors.secondary, fontSize: 14, lineHeight: 21 },
  footer: { color: colors.secondary, textAlign: 'center', fontSize: 11, marginTop: 26 },
}); }
