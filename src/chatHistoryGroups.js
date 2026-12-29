// Groups the saved chats the way people know from ChatGPT and Claude: by the local calendar day they were last used.
const GROUPS=[['今天',0],['昨天',1],['过去 7 天',7],['过去 30 天',30],['更早',Infinity]];
const dayNumber=at=>{const d=new Date(at);return Math.round(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000);};
/** `items` newest first; returns [{label, items}] without empty groups. A date in the future (a changed clock) counts as today. */
export function chatGroups(items,now=Date.now()){
 const today=dayNumber(now),groups=GROUPS.map(([label])=>({label,items:[]}));
 for(const item of items){const ago=Math.max(0,today-dayNumber(item.updatedAt));groups[GROUPS.findIndex(([,max])=>ago<=max)].items.push(item);}
 return groups.filter(g=>g.items.length);
}
