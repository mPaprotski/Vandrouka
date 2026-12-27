import { MapSettings } from '../../map/MapConsent';
import { ChoiceGroup } from '../../components/ui/ChoiceGroup';
import { Text } from '../../components/ui/ThemedText';
import {ExplorationPanel} from '../../components/ExplorationPanel';
import {AccountDeletion} from '../../components/AccountDeletion';
import { ProgressPanel } from '../../components/ProgressPanel';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSession } from '../../auth/SessionProvider';
import { SectionScreen } from '../../components/SectionScreen';
import { AppButton } from '../../components/ui/AppButton';
import { EmptyState, LoadingState } from '../../components/ui/ContentState';
import { useTheme } from '../../components/ui/theme';

export default function ProfileScreen(){
const styles = useStyles();
 const theme = useTheme();

 const {state,controller}=useSession();const [exiting,setExiting]=useState(false);const [error,setError]=useState<string>();
 async function logout(){if(exiting)return;setExiting(true);setError(undefined);try{await controller.logout();}catch(cause){setError(cause instanceof Error?cause.message:'Не удалось завершить выход. Повторите попытку.');}finally{setExiting(false);}}
 return <SectionScreen title="Профиль" description="Сохраняйте открытия и следите за своим прогрессом.">
  <Text style={styles.title}>Оформление</Text>
  <ChoiceGroup label="Оформление" value={theme.preference} onSelect={theme.setPreference}
    options={[['system','Системная'],['light','Светлая'],['dark','Тёмная']]} />
  <MapSettings />
  {theme.error && <Text accessibilityRole="alert" style={styles.error}>{theme.error}</Text>}
  {state.status==='loading' &&<LoadingState/>}
  {state.status==='authenticated'&&<View style={styles.panel}>
   <Text accessibilityRole="header" style={styles.title}>Вы вошли в Вандроўку</Text>
   <Text selectable style={styles.text}>{state.user.email}</Text>
   <ProgressPanel key={`progress-${state.user.id}`} owner={state.user.id} session={controller} />
   <AppButton title="Исследовать город" onPress={()=>router.navigate('/explore')}/>
   <ExplorationPanel key={`exploration-${state.user.id}`} owner={state.user.id} session={controller}/>
   <AppButton title="Мои прогулки" variant="secondary" onPress={()=>router.push('/walks/history')}/>
   <AppButton title="Способы входа" variant="secondary" onPress={()=>router.push('/account-methods')}/>
   <AccountDeletion key={`deletion-${state.user.id}`} owner={state.user.id} session={controller}/>
   <AppButton title="Выйти из аккаунта" variant="secondary" loading={exiting} onPress={()=>{void logout();}}/>
  </View>}
  {state.status==='guest'&&<>
   {state.message&&<Text accessibilityRole="alert" style={styles.text}>{state.message}</Text>}
   <EmptyState title="Войдите, чтобы сохранять открытия" description="Аккаунт свяжет ваши посещения и фотографии между запусками приложения." action={<AppButton title="Войти или зарегистрироваться" onPress={()=>router.push('/auth')}/>}/>
   {state.message&&<AppButton title="Повторить подключение" variant="secondary" onPress={()=>{void controller.resume();}}/>}
  </>}
  {state.status==='error'&&<View style={styles.panel}>
   <Text accessibilityRole="alert" style={styles.text}>{state.message}</Text>
   {state.requestId&&<Text selectable style={styles.text}>Код обращения: {state.requestId}</Text>}
   <AppButton title="Повторить проверку сессии" onPress={()=>{void controller.resume();}}/>
   <AppButton title="Завершить вход на этом устройстве" variant="secondary" loading={exiting} onPress={()=>{void logout();}}/>
  </View>}
  {error&&<Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
 </SectionScreen>;
}
function useStyles() { const { colors } = useTheme(); return StyleSheet.create({panel:{gap: 10},title:{fontSize: 18,color:colors.primary,fontWeight:'600'},text:{fontSize: 14,lineHeight: 20,color:colors.secondary},error:{fontSize:15,lineHeight:22,color:colors.error}}); }
