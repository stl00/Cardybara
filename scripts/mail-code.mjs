// Reads 6-digit codes from the mail files `wrangler dev --env local` writes for each send_email message (#412), for
// scripts/gateway-accounts-smoke.mjs. mailCodeReader(dir) remembers the files already there; each next() waits for a
// new file that holds a code and returns the code.
//
// A file is marked seen only once a code is read from it. wrangler writes the mail file outside the request (its log
// line comes after the route's response), so the newest file can still be empty or half written on the first look;
// marking it seen then lost the code for good (nightly run 49946203966, #1187).
import {readdirSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';

export function mailCodeReader(mailDir,{tries=50,intervalMs=100}={}){
 const mailFiles=()=>{
  const out=[];const walk=d=>{let names=[];try{names=readdirSync(d);}catch{return;}for(const n of names){const p=join(d,n);let s;try{s=statSync(p);}catch{continue;}if(s.isDirectory())walk(p);else if(n.endsWith('.txt'))out.push({p,t:s.mtimeMs});}};
  walk(mailDir);return out;
 };
 const seen=new Set(mailFiles().map(f=>f.p));
 return {async next(){
  for(let i=0;i<tries;i++){
   const fresh=mailFiles().filter(f=>!seen.has(f.p)).sort((a,b)=>b.t-a.t);
   for(const f of fresh){
    let text='';try{text=readFileSync(f.p,'utf8');}catch{}
    const code=/\b(\d{6})\b/.exec(text)?.[1];
    if(code){fresh.forEach(g=>seen.add(g.p));return code;}
   }
   await new Promise(r=>setTimeout(r,intervalMs));
  }
  throw Error('no mail with a code under '+mailDir);
 }};
}
