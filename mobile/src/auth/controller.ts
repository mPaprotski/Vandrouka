import {api} from '../api/client';
import {getApiBaseUrl} from '../config/api';
import {createSessionController} from './session';
import {secureSessionStorage} from './storage';

// The task and the UI must share refresh-token rotation and logout state.
let current:ReturnType<typeof createSessionController>|undefined;
export function appSession(){
  return current??=createSessionController({api,storage:secureSessionStorage,origin:getApiBaseUrl()});
}
