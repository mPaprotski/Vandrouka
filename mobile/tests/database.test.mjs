import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import assert from 'node:assert/strict';
import {scopeKey,schema} from '../src/storage/schema.ts';
test('SQLite schema can reopen and isolates both server and account',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(schema);
 const first=scopeKey('https://one',1);
 db.prepare("INSERT INTO snapshots VALUES(?, 'routes', '[]', 1)").run(first);
 db.exec(schema);
 const get=db.prepare('SELECT data FROM snapshots WHERE scope=?');
 assert.equal(get.get(first).data,'[]');
 for(const key of [scopeKey('https://two',1),scopeKey('https://one',2),scopeKey('https://one',null)])assert.equal(get.get(key),undefined);
 db.close();
});
import {allPages} from '../src/storage/pages.ts';
test('history only replaces snapshots with complete, deduplicated pages',async()=>{
 const signal=new AbortController().signal;
 const rows=await allPages(async cursor=>cursor?{items:[{id:1},{id:2}],next:null}:{items:[{id:1}],next:'next'},signal);
 assert.deepEqual(rows,[{id:1},{id:2}]);
 await assert.rejects(allPages(async()=>({items:[],next:'repeat'}),signal));
 await assert.rejects(allPages(async()=>({items:[],next:null}),AbortSignal.abort()));
});
