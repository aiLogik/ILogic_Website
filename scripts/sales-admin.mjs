import { SalesStore } from '../server/sales-store.mjs';
import { loadSalesConfig } from '../server/sales-policy.mjs';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const [command='summary',id,decision,...note]=process.argv.slice(2);
const dataRoot=fileURLToPath(new URL('../.data/assistant/',import.meta.url));
let store;
try{
  const config=loadSalesConfig(),database=config.placeholder?'sales-test.sqlite':'sales.sqlite';
  if(command==='config-check'){
    console.log(JSON.stringify({placeholder:!!config.placeholder,database,packages:config.packages.filter(p=>p.enabled).length,offers:config.offers.filter(o=>o.enabled).length,paymentEnabled:config.payment.enabled,depositPercent:config.depositPercent},null,2));
  }else{
    store=new SalesStore(path.join(dataRoot,database));
    if(command==='summary') console.log(JSON.stringify({visitors:store.db.prepare('SELECT count(*) AS total FROM visitors').get().total,orders:store.db.prepare('SELECT id,visitor_id,status,amount,deposit,currency,created FROM orders ORDER BY created DESC').all(),leads:store.db.prepare('SELECT id,profile,service,created,updated FROM visitors ORDER BY updated DESC LIMIT 100').all().map(v=>({...v,profile:JSON.parse(v.profile)}))},null,2));
    else if(command==='customer'&&id){console.log(JSON.stringify({customer:store.visitor(id),messages:store.db.prepare('SELECT role,content,created FROM messages WHERE visitor_id=? ORDER BY id').all(id),events:store.db.prepare('SELECT kind,detail,created FROM events WHERE visitor_id=? ORDER BY id').all(id)},null,2));}
    else if(command==='review'&&id&&decision)console.log(JSON.stringify(store.review(id,decision,note.join(' ')),null,2));
    else if(command==='proof'&&/^[a-f0-9-]{36}$/.test(id||'')){
      const proof=store.db.prepare('SELECT * FROM proofs WHERE id=?').get(id);if(!proof)throw new Error('proof_not_found');
      const folder=path.join(dataRoot,'review');fs.mkdirSync(folder,{recursive:true});const output=path.join(folder,`${id}.${proof.mime==='image/png'?'png':proof.mime==='image/jpeg'?'jpg':'webp'}`);fs.writeFileSync(output,proof.content,{flag:'wx'});console.log(JSON.stringify({output}));
    }else throw new Error('Usage: sales-admin.mjs summary | config-check | customer ID | proof ID | review ORDER_ID confirm|reject NOTE');
  }
}catch(e){console.error(e.code||e.message);process.exitCode=1;}finally{store?.close();}
