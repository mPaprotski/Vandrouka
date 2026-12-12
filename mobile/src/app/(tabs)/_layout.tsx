import { router, Tabs } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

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
      <Tabs.Screen name="camera-action" options={{title:'Камера',tabBarButton:()=> <Pressable accessibilityRole="button" accessibilityLabel="Открыть камеру" onPress={()=>router.push('/camera')} style={styles.cameraSlot}>
        <View style={styles.cameraButton}><View style={styles.cameraIcon}><View style={styles.cameraTop}/><View style={styles.cameraLens}/></View></View>
        <Text style={styles.cameraLabel}>Камера</Text>
      </Pressable>}}/>
      <Tabs.Screen name="quests" options={{ title: 'Квесты', tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 22 }}>◇</Text> }} />
      <Tabs.Screen name="profile" options={{ title: 'Профиль', tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 22 }}>○</Text> }} />
    </Tabs>
  );
}

const styles=StyleSheet.create({
 cameraSlot:{flex:1,alignItems:'center',justifyContent:'flex-start',overflow:'visible'},
 cameraButton:{width:54,height:54,marginTop:-15,borderRadius:17,backgroundColor:'#173F34',alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:'#FFFFFF88',boxShadow:'0px 3px 8px #173F3426'},
 cameraIcon:{width:28,height:21,borderWidth:2,borderColor:'#FFFCF5',borderRadius:5,alignItems:'center',justifyContent:'center'},
 cameraTop:{position:'absolute',top:-5,left:7,width:11,height:5,borderTopLeftRadius:3,borderTopRightRadius:3,borderWidth:2,borderBottomWidth:0,borderColor:'#FFFCF5',backgroundColor:'#173F34'},
 cameraLens:{width:11,height:11,borderWidth:2,borderColor:'#FFFCF5',borderRadius:6},
 cameraLabel:{fontSize:11,color:'#173F34',marginTop:2},
});
