import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../src/app.js';

export async function fixture(run,options={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'govinsight-api-'));
 const app=createApp({...options,config:{dataDir:dir,dbPath:path.join(dir,'test.db'),apiKey:'',...options.config}});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${server.address().port}/api/workspace`;
 const post=async(route,body)=>{const response=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:response.status,data:await response.json()};};
 const upload=async(csv,name='private.csv')=>{const form=new FormData();form.set('file',new Blob([csv],{type:'text/csv'}),name);const response=await fetch(base+'/uploads',{method:'POST',body:form});return {status:response.status,data:await response.json()};};
 try{return await run({app,base,post,upload,dir});}
 finally{await new Promise(resolve=>server.close(resolve));app.locals.store.close();fs.rmSync(dir,{recursive:true,force:true});}
}

test('three built-in CSVs have immediate local reviews',()=>fixture(async({base,post})=>{
 const items=await(await fetch(base+'/catalog')).json();assert.equal(items.length,3);
 for(const item of items){assert.equal(item.row_count,12);assert.equal(item.is_demo,true);const r=await post('/review',{dataset_id:item.id});assert.equal(r.status,200);assert.ok(r.data.summary);assert.equal(r.data.preview.length,8);}
}));
test('CSV upload needs no login/source and requires its token for later access',()=>fixture(async({upload,post,app})=>{
 const one=await upload('Product,Units,Score\nA,10,8\nB,20,\nA,5,6\n');assert.equal(one.status,201);
 assert.equal(one.data.review.quality.missing_cells,1);assert.equal(one.data.review.columns[1].sum,35);
 const two=await upload('A,B\nx,1\n');
 assert.equal((await post('/review',{dataset_id:one.data.id})).status,403);
 assert.equal((await post('/review',{dataset_id:one.data.id,tracking_token:two.data.tracking_token})).status,403);
 assert.equal((await post('/review',{dataset_id:one.data.id,tracking_token:one.data.tracking_token})).status,200);
 assert.equal(app.locals.store.db.prepare('SELECT count(*) AS n FROM workspace_uploads').get().n,2);
}));
for(const extension of ['pdf','xlsx','txt'])test('rejects '+extension+' uploads',()=>fixture(async({upload})=>assert.equal((await upload('A,B\nx,1\n','invalid.'+extension)).status,422)));
test('malformed input, references and oversized requests get useful errors',()=>fixture(async({upload,post})=>{
 assert.equal((await upload('A,A\nx,1\n')).status,422);
 assert.equal((await post('/review',{})).status,422);
 for(const id of ['../../.env','sample:missing','submission:bad','all-examples'])assert.equal((await post('/review',{dataset_id:id})).status,404);
}));

test('overview aggregates three real fixture schemas with correct units',()=>fixture(async({post})=>{
 const result=await post('/overview',{dataset_id:'all-examples'});assert.equal(result.status,200);
 assert.equal(result.data.rows,36);assert.equal(result.data.datasets,3);
 assert.equal(result.data.allocation,234195000000);assert.equal(result.data.expenditure,175991550000);assert.equal(result.data.utilization,75.15);
 assert.equal(result.data.by_dataset.length,3);assert.equal(result.data.by_state.length,6);
}));
test('private overview and suggestions cannot expose other uploads',()=>fixture(async({upload,post})=>{
 const one=(await upload('State,FY,Budget Allocated (INR),Expenditure (INR)\nOdisha,2024-25,100,20\n')).data;
 for(const endpoint of ['/overview','/suggestions']){
  assert.equal((await post(endpoint,{dataset_id:one.id})).status,403);
  const r=await post(endpoint,{dataset_id:one.id,tracking_token:one.tracking_token});assert.equal(r.status,200);
  if(endpoint==='/overview'){assert.equal(r.data.expenditure,20);assert.equal(r.data.utilization,20);}
  else assert.ok(r.data.suggestions.some(s=>s.title==='Review low fund utilization'));
 }
}));
