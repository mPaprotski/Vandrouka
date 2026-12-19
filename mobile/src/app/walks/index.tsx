import { ChoiceGroup } from '../../components/ui/ChoiceGroup';
import { Text, TextInput } from '../../components/ui/ThemedText';
import {useEffect,useRef,useState} from 'react';
import { StyleSheet } from 'react-native';
import { createPlannerCityLoader } from '../../places/catalogReads';
import {api} from '../../api/client';
import {SectionScreen} from '../../components/SectionScreen';
import {AppButton} from '../../components/ui/AppButton';
import {useForegroundLocation} from '../../hooks/useForegroundLocation';
import {router} from 'expo-router';
import {useWalkPlanner} from '../../walks/WalkProvider';
import {resolveWalkStart} from '../../walks/schedule';
import { useTheme } from '../../components/ui/theme';
import type {WalkInput} from '../../walks/api';

export default function WalkPlanner(){
const styles = useStyles();

 const {draft,setDraft,calculation,pendingRoute,jobs}=useWalkPlanner();
 const {minutes,budget,pace,categories,useGPS,distance,stops,mode,startMode,date,time}=draft;
 const setMinutes=(minutes:string)=>setDraft({...draft,minutes});
 const setBudget=(budget:string)=>setDraft({...draft,budget});
 const setPace=(pace:WalkInput['pace'])=>setDraft({...draft,pace});
 const setCategories=(categories:string[])=>setDraft({...draft,categories});
 const setUseGPS=(useGPS:boolean)=>setDraft({...draft,useGPS});
 const location=useForegroundLocation();
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 const pending=useRef<AbortController|null>(null);
 const [cityLoader]=useState(()=>createPlannerCityLoader(api.listCities));
 useEffect(()=>{
  cityLoader.preload();
  return ()=>{pending.current?.abort();cityLoader.dispose();};
 },[cityLoader]);
 function discard(){
  pending.current?.abort();
  pending.current=null;
  setBusy(false);
  setMessage('Расчёт отменён.');
  void jobs.discard().catch(()=>setMessage('Не удалось удалить сохранённый расчёт.'));
 }
 async function buildInput(signal:AbortSignal):Promise<WalkInput>{
  const duration=Number(minutes),cost=Number(budget.replace(',','.'));
  const meters=Number(distance.replace(',','.'))*1000,stopCount=Number(stops);
  if((distance!==''&&(!/^\d+([.,]\d{1,3})?$/.test(distance)||meters<=0||meters>1000000)) || (stops!==''&&(!/^\d+$/.test(stops)||stopCount<1||stopCount>100))){throw Error('Проверьте дистанцию (до 1000 км) и число мест (от 1 до 100).');}
  if(!/^\d+$/.test(minutes)||duration<1||duration>1440|| (budget!==''&&(!/^\d+([.,]\d{1,2})?$/.test(budget)||!Number.isSafeInteger(Math.round(cost*100))))){throw Error('Проверьте длительность (1–1440 минут) и сумму билетов.');}
  if(useGPS&&location.state.status!=='success'){throw Error('Получите местоположение или выберите центр Минска.');}
  const city=await cityLoader.get(signal);
  const startAt=resolveWalkStart(draft,city.timezone);
  const start=useGPS&&location.state.status==='success'?{lat:location.state.fix.latitude,lon:location.state.fix.longitude}:{lat:city.center_lat,lon:city.center_lon};
  const request:WalkInput={city:'minsk',start,start_at:startAt,budget_minutes:duration,pace,categories,include_geometry:true,travel_mode:mode,...(distance===''?{}:{max_distance_m:meters}),...(stops===''?{}:{max_stops:stopCount}),...(budget===''?{}:{ticket_budget_minor:Math.round(cost*100)})};
  return request;
 }
 async function generate(resume=false){
  if(pending.current)return;
  const abort=new AbortController();pending.current=abort;setBusy(true);setMessage(resume?'Получаем сохранённый расчёт…':'Подбираем места и рассчитываем путь…');
  try{
   const input=resume?null:await buildInput(abort.signal);
   const {result:data}=await jobs.run(input,abort.signal);
   if(!abort.signal.aborted){
    setMessage('');
    if(data.variants.length===1)router.push({pathname:'/walks/preview',params:{variantId:data.variants[0].variant_id}});
    else router.push('/walks/variants');
   }
  }catch(error){if(!abort.signal.aborted)setMessage(error instanceof Error?error.message:'Не удалось построить маршрут.');}
  finally{if(pending.current===abort){pending.current=null;setBusy(false);}}
 }
 return <SectionScreen title="Спланировать прогулку" description="Прогулка по Минску." footer={<AppButton title={pendingRoute&&!busy?"Построить новый маршрут":"Построить маршруты"} disabled={busy} onPress={()=>void generate()}/>}>
  {pendingRoute&&!busy&&<>
   <Text>Незавершённый расчёт прогулки на {pendingRoute.request.budget_minutes} мин. Используем исходные параметры. Новый расчёт заменит этот.</Text>
   <Text>Начали в {new Date(pendingRoute.started).toLocaleTimeString('ru-RU')}. Проверим результат не раньше {new Date(pendingRoute.nextPoll).toLocaleTimeString('ru-RU')}.</Text>
   <AppButton title="Продолжить расчёт" onPress={()=>void generate(true)}/>
   <AppButton title="Отменить сохранённый расчёт" variant="secondary" onPress={discard}/>
  </>}
  {busy&&<AppButton title="Отменить" onPress={discard}/>}
  <Text accessibilityLiveRegion="polite">{message}</Text>
  <Text style={styles.label}>Когда начнём?</Text>
  <ChoiceGroup label="Когда начнём?" value={startMode} disabled={busy}
    options={[['now','Сейчас'], ['scheduled','Дата и время']] as const}
    onSelect={startMode => setDraft({ ...draft, startMode })} />
  {startMode === 'scheduled' && <>
   <Text style={styles.label}>Дата (ДД.ММ.ГГГГ)</Text>
   <TextInput
    style={styles.input}
    accessibilityLabel="Дата начала прогулки"
    placeholder="05.12.2026"
    value={date}
    onChangeText={date => setDraft({ ...draft, date })}
    maxLength={10}
    autoCorrect={false}
    editable={!busy}
   />
   <Text style={styles.label}>Время (ЧЧ:ММ)</Text>
   <TextInput
    style={styles.input}
    accessibilityLabel="Время начала прогулки"
    placeholder="14:30"
    value={time}
    onChangeText={time => setDraft({ ...draft, time })}
    maxLength={5}
    autoCorrect={false}
    editable={!busy}
   />
   <Text>По времени Минска</Text>
  </>}
  <AppButton title="Продолжить сохранённую прогулку" variant="secondary" onPress={()=>router.push('/walks/active')}/>
  <ChoiceGroup label="Способ передвижения" value={mode} disabled={busy}
    options={[['walking','Пешком'], ['cycling','На велосипеде']] as const}
    onSelect={mode => setDraft({ ...draft, mode })} />
  <Text>Максимальная дистанция в км. Пустое поле — без лимита</Text><TextInput accessibilityLabel="Максимальная дистанция" value={distance} onChangeText={distance=>setDraft({...draft,distance})} keyboardType="decimal-pad" editable={!busy}/>
  <Text>Не больше мест. Пустое поле — без лимита</Text><TextInput accessibilityLabel="Максимальное число мест" value={stops} onChangeText={stops=>setDraft({...draft,stops})} keyboardType="number-pad" editable={!busy}/>
  <AppButton title={useGPS?'Начать от центра Минска':'Начать от моего положения'} disabled={busy} onPress={()=>{setUseGPS(!useGPS);if(!useGPS)void location.locate();}}/>
  {useGPS&&<Text>{location.state.status==='success'?'Местоположение получено':location.state.status==='error'?location.state.message:'Определяем местоположение…'}</Text>}
  <Text>Длительность в минутах</Text><TextInput accessibilityLabel="Длительность в минутах" value={minutes} onChangeText={setMinutes} keyboardType="number-pad" editable={!busy}/>
  {mode === 'walking' && <ChoiceGroup label="Темп" value={pace} onSelect={setPace} disabled={busy}
    options={[['slow','Неспешно'], ['normal','Обычно'], ['fast','Быстро']] as const} />}
  <Text>Интересы. Пустой выбор — все категории</Text>
  <ChoiceGroup label="Интересы" value={categories} columns={2} disabled={busy}
    options={[['museums','Музеи'],['parks','Парки'],['architecture','Архитектура'],
      ['religious','Религиозные места'],['monuments','Памятники'],['streets','Улицы']]}
    onSelect={id => setCategories(categories.includes(id) ? categories.filter(x => x !== id) : [...categories, id])} />
  <Text>Бюджет билетов в BYN, пустое поле — без лимита</Text><TextInput accessibilityLabel="Бюджет билетов" value={budget} onChangeText={setBudget} keyboardType="decimal-pad" editable={!busy}/>

  <AppButton title="Сохранённые маршруты и история" variant="secondary" onPress={()=>router.push('/walks/history')}/>
  {calculation&&<AppButton title="Вернуться к последнему расчёту" variant="secondary" disabled={busy} onPress={()=>router.push('/walks/variants')}/>}
 </SectionScreen>;
}

function useStyles() { const { colors } = useTheme(); return StyleSheet.create({
 label: { fontSize: 16, fontWeight: '600', color: colors.primary },
 input: {
  minHeight: 56,
  padding: 16,
  borderRadius: 16,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.surface,
  color: colors.primary,
  fontSize: 18,
 },
}); }
