import { Tabs } from 'expo-router';
import { Text } from 'react-native';

export const unstable_settings = { anchor: 'explore' };

export default function MainTabs() {
  return (
    <Tabs backBehavior="initialRoute" screenOptions={{
      headerStyle: { backgroundColor: '#F7F4EC' },
      headerTintColor: '#173F34',
      tabBarActiveTintColor: '#173F34',
      tabBarInactiveTintColor: '#627066',
      tabBarStyle: { backgroundColor:'#F7F4EC', borderTopColor:'#D5DCCF' },
      tabBarLabelStyle: { fontSize: 12 },
    }}>
      <Tabs.Screen name="explore" options={{ title: 'Исследовать', headerShown:false, tabBarStyle:{position:'absolute',backgroundColor:'rgba(247,244,236,0.90)',borderTopColor:'#D5DCCF'}, tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 22 }}>⌖</Text> }} />
      <Tabs.Screen name="visits" options={{ title: 'Посещения', tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 22 }}>◷</Text> }} />
      <Tabs.Screen name="quests" options={{ title: 'Квесты', tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 22 }}>◇</Text> }} />
      <Tabs.Screen name="profile" options={{ title: 'Профиль', tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 22 }}>○</Text> }} />
    </Tabs>
  );
}
