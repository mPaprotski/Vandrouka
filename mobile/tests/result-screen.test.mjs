import test from 'node:test';
import assert from 'node:assert/strict';
import {resultScreen,resultTransition} from '../src/walks/resultScreen.ts';

test('zero or multiple results open the list, one goes straight to the matching preview',()=>{
 const first={variant_id:'first'};
 assert.equal(resultScreen({variants:[]}),'/walks/variants');
 assert.equal(resultScreen({variants:[first,{variant_id:'second'}]}),'/walks/variants');
 assert.deepEqual(resultScreen({variants:[first]}),{pathname:'/walks/preview',params:{variantId:'first'}});
});

test('only Android skips the results transition',()=>{
 assert.deepEqual(resultTransition('android'),{animation:'none'});
 for(const platform of ['ios','web'])assert.deepEqual(resultTransition(platform),{});
});
