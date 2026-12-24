import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { createSynthesisStore,synthesisSchema } from './synthesis-store.js';

test('stores hotspot snapshots and reports atomically and returns the latest five reports',async()=>{
  const db=new PGlite();await db.exec(synthesisSchema);
  const store=createSynthesisStore(async(sql,args)=>(await db.query(sql,args)).rows);
  try{
    const item={title:'真实公告摘要',summary:'<p>销量增长</p>',source:'example.com',url:'https://example.com/a',publishedAt:'2026-12-01T01:00:00Z'};
    await store.saveHotspots('002594',[item,item],'2026-12-02T00:00:00Z');
    assert.equal((await store.listHotspots('002594','2026-12-01','2026-12-03')).length,1);
    for(let i=0;i<7;i++)await store.saveRun({id:'run-'+i,symbol:'002594',name:'比亚迪',cacheKey:'key',generatedAt:`2026-12-0${i+1}T01:00:00Z`,events:[{id:'event-1',sentiment:0}],scores:{integratedScore:i,upsideBias:50,downsideBias:50},dataQuality:{score:80}});
    assert.equal((await store.history('002594')).length,5);assert.equal((await store.history('002594'))[0].id,'run-6');
    assert.equal((await store.getRun('run-0')).events.length,1);assert.equal((await store.latest('key')).id,'run-6');
  }finally{await db.close()}
});
