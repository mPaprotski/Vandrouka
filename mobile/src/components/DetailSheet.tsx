import type { ReactNode } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton } from './ui/AppButton';
import { useTheme } from './ui/theme';
export function DetailSheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: ReactNode }) {
  const { colors } = useTheme();
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, width: '100%', maxWidth: 720, alignSelf: 'center' }}>{children}</ScrollView>
      <View style={{ padding: 12, width: '100%', maxWidth: 720, alignSelf: 'center' }}><AppButton title="Назад" variant="secondary" onPress={onClose} /></View>

    </SafeAreaView>
  </Modal>;
}
