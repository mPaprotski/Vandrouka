import * as Tasks from 'expo-task-manager';
import * as Background from 'expo-background-task';
import {Platform} from 'react-native';
import {appSession} from '../auth/controller';
import {database} from '../storage/database';
import {drainVisits,jobs} from './sender';

const task='vandrouka.visits.retry.v1';

if(Platform.OS!=='web'){
  Tasks.defineTask(task,async()=>{
    try{
      const due=await (await database()).getFirstAsync('SELECT 1 FROM sync_queue WHERE retry BETWEEN 0 AND ? LIMIT 1',Date.now());
      if(!due)return Background.BackgroundTaskResult.Success;
      const session=appSession();
      if(session.getSnapshot().status!=='authenticated')await session.resume();
      const state=session.getSnapshot();
      if(state.status!=='authenticated')return Background.BackgroundTaskResult.Failed;
      await drainVisits(state.user.id,session,false);
      const remaining=await jobs(state.user.id);
      if(remaining.some(row=>row.retry>=0))return Background.BackgroundTaskResult.Failed;
      return Background.BackgroundTaskResult.Success;
    }catch{return Background.BackgroundTaskResult.Failed;}
  });
}

export async function registerVisitRetries(){
  if(Platform.OS==='web'||!await Tasks.isAvailableAsync())return;
  if(!await Tasks.isTaskRegisteredAsync(task)){
    await Background.registerTaskAsync(task,{minimumInterval:15});
  }
}
