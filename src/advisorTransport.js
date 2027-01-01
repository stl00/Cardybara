// Protocol compatibility during a coordinated frontend/backend rollout.
export async function requestAdvisor(base,payload,signal,fetcher=fetch){
 const send=body=>fetcher(base+'/api/advisor/chat',{method:'POST',headers:{'Content-Type':'application/json','X-Cardybara-Client':'extension'},body:JSON.stringify(body),signal});
 let response=await send(payload);
 if(response.status===400&&payload.memory){const legacy={...payload};delete legacy.memory;delete legacy.today;response=await send(legacy);}
 // The loop tells the model what was refused (#1642); fixed words from validateToolCall, no model text.
 if(response.status===422){const {refusal}=await response.json().catch(()=>({}));throw Object.assign(Error('chat_failed'),refusal?{refusal}:{});}
 if(!response.ok)throw Error('chat_failed');return response.json();
}
