import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { synthesisMarkdown } from '../src/synthesis-report.js';
import { chinaDay } from '../server/synthesis-core.js';

const origin=process.argv[2]??'http://127.0.0.1:3001';
const symbol=process.argv[3]??'002594';
const to=process.argv[4]??chinaDay(new Date());
const from=new Date(new Date(to).getTime()-29*86400000).toISOString().slice(0,10);
const directory=resolve(process.argv[5]??'output/场内外综合研判迭代');
let response=await fetch(origin+'/api/synthesis',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol,from,to}),signal:AbortSignal.timeout(60000)});
let run=await response.json();const deadline=Date.now()+240000;
while(response.status===202){
  if(Date.now()>deadline)throw new Error('Report is still running. Use the history endpoint later.');
  await new Promise(resolve=>setTimeout(resolve,1500));
  response=await fetch(origin+'/api/synthesis/'+run.id,{signal:AbortSignal.timeout(30000)});run=await response.json();
}
if(!response.ok)throw new Error(run.message??'Report unavailable');
await mkdir(directory,{recursive:true});
await writeFile(resolve(directory,symbol+'-synthesis.json'),JSON.stringify(run,null,2));
await writeFile(resolve(directory,symbol+'-synthesis.md'),synthesisMarkdown(run));
console.log(JSON.stringify({id:run.id,mode:run.mode,version:run.version,score:run.scores.integratedScore,textCount:run.events.length,completeWindowCount:run.dataQuality.completeWindowCount,directory}));
