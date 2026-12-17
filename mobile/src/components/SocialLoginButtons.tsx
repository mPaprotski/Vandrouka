import { Text } from './ui/ThemedText';
import {useState} from 'react';
import { View } from 'react-native';
import {useSession} from '../auth/SessionProvider';
import {beginOAuth,cancelOAuth} from '../auth/oauth-flow';
import {AppButton} from './ui/AppButton';

export function SocialLoginButtons({target='/profile',disabled=false}:{target?:string;disabled?:boolean}){
 const {controller}=useSession();
 const [busy,setBusy]=useState<'google'|'yandex'|null>(null),[pending,setPending]=useState(false),[error,setError]=useState('');
 async function start(provider:'google'|'yandex'){
  if(busy)return;
  setBusy(provider);setError('');
  try{setPending(false);const browser=await beginOAuth(provider,'login',controller,undefined,'',target);setPending(!!browser);}
  catch(e){setError(e instanceof Error?e.message:'Не удалось начать вход');}
  finally{setBusy(null);}
 }
 return <View style={{gap:12}}>
  {!!error&&<Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
  <AppButton title="Продолжить с Google" disabled={disabled||!!busy} loading={busy==='google'} onPress={()=>void start('google')}/>
  <AppButton title="Продолжить с Яндексом" disabled={disabled||!!busy} loading={busy==='yandex'} onPress={()=>void start('yandex')}/>
  {pending&&<><Text>Завершите вход в браузере и нажмите «Вернуться в Вандроўку».</Text>
   <AppButton title="Отменить вход через браузер" variant="secondary" onPress={()=>void cancelOAuth().then(()=>setPending(false))}/></>}
 </View>;
}
