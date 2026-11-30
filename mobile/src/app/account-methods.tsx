import {router} from 'expo-router';
import {useSession} from '../auth/SessionProvider';
import {LoginMethods} from '../components/LoginMethods';
import {SectionScreen} from '../components/SectionScreen';
import {LoadingState} from '../components/ui/ContentState';
import {AppButton} from '../components/ui/AppButton';

export default function AccountMethodsScreen(){
 const {state}=useSession();
 return <SectionScreen title="Способы входа">
  {state.status==='loading'&&<LoadingState/>}
  {state.status==='authenticated'?<LoginMethods key={state.user.id}/>:state.status!=='loading'&&
   <AppButton title="Войти в существующий профиль" onPress={()=>router.replace({pathname:'/auth',params:{returnTo:'login-methods'}})}/>}
 </SectionScreen>;
}
