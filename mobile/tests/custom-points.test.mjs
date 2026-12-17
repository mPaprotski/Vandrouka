import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeEditor } from '../src/quests/decode.ts';
import { parseMapMessage } from '../src/map/document.ts';
const base = {id: 'b40f2bee-b60d-4cb8-b5a4-21c2dc9295fd',city_id:1,title:'Квест',description:'',status:'draft',revision:1};
const point = {name:'Арка',lat:53.9,lon:27.56};
const step = {place_id:0,custom_point:point,clue:'Найдите арку',photo_task:'Снимите узор',reveal_text:'История'};
test('custom quest point decodes without becoming a catalog place',()=>{
 const editor=decodeEditor({...base,steps:[step]});assert.deepEqual(editor.steps[0],step);
 for(const invalid of [{...step,place_id:1},{...step,custom_point:undefined},{...step,custom_point:{...point,lat:91}},{...step,custom_point:{...point,lon:NaN}},{...step,custom_point:{...point,name:' '}}])assert.throws(()=>decodeEditor({...base,steps:[invalid]}));
 assert.equal(decodeEditor({...base,steps:[{...step,place_id:12,custom_point:undefined}]}).steps[0].place_id,12);
});
test('coordinate picks require explicitly enabled picker and valid finite bounds',()=>{
 const raw=JSON.stringify({type:'pick',lat:53.9,lon:27.56});assert.equal(parseMapMessage(raw,[]),null);
 assert.deepEqual(parseMapMessage(raw,[],true),{type:'pick',lat:53.9,lon:27.56});
 for(const p of [{lat:91,lon:0},{lat:0,lon:-181},{lat:'53.9',lon:27.56},{lat:null,lon:0}])assert.equal(parseMapMessage(JSON.stringify({type:'pick',...p}),[],true),null);
});
