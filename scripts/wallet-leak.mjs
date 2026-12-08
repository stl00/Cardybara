// Searches the request bodies a smoke saw for wallet values (stl00/Cardybara#1045). A tool continuation echoes the
// gateway's own turn.exp (epoch ms) and turn.sig (hex), whose digits can spell a 4-digit card tail by chance, so
// those two are not searched. Only in the shape the gateway issues, in a body that is exactly JSON.stringify output:
// anything else is searched as sent.
export function searchableBody(raw){
 let body;try{body=JSON.parse(raw);}catch{return raw;}
 const turn=body?.turn;
 if(!turn||JSON.stringify(body)!==raw)return raw;
 if(Number.isSafeInteger(turn.exp)&&/^\d{13}$/.test(String(turn.exp)))delete turn.exp;
 if(typeof turn.sig==='string'&&/^[0-9a-f]{64}$/.test(turn.sig))delete turn.sig;
 return JSON.stringify(body);
}
// The first of `values` that any of the bodies carries, or undefined.
export function leakedValue(bodies,values){
 const searched=bodies.map(searchableBody);
 return values.find(v=>searched.some(b=>b.includes(v)));
}
