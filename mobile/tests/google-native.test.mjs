import test from 'node:test';
import assert from 'node:assert/strict';
import {createOAuthAPI} from '../src/auth/oauth-api.ts';
test('native Google posts token and device secret in body and requires an opaque return code',async()=>{
 const code='A'.repeat(43);
 const api=createOAuthAPI(async(path,decode,options,request)=>{
   assert.equal(path,'/v1/auth/oauth/google-native');
   assert.equal(request.method,'POST');
   assert.deepEqual(request.body,{attempt_id:'id',id_token:'jwt',device_secret:'secret'});
   assert.throws(()=>decode({code:'bad'}));
   return decode({code});
 },'https://example.test');
 assert.equal(await api.googleNative('id','jwt','secret'),code);
});
