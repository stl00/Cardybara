// The companion pets: which one is out, what each has eaten, and what it says. The capybara is the brand and the default;
// the otter and the axolotl are toys that live only in the pet and its menu, never in the logo or the assistant's face.
export const PET_KEY='cardybara-pet-v1';
export const PET_KINDS=['capybara','otter','axolotl'];
export const PET_FOOD={capybara:'🥒',otter:'🦪',axolotl:'🦐'};
const count=n=>Math.max(0,Math.min(9999,Math.floor(Number(n))||0));
// `feeds` stays the capybara's own count, as builds before the companions stored it; the others count in `fed`.
export function readPet(raw){
 let r=null;try{r=JSON.parse(raw)}catch{}
 return {hidden:r?.hidden===true,kind:PET_KINDS.includes(r?.kind)?r.kind:'capybara',fed:{capybara:count(r?.feeds),otter:count(r?.fed?.otter),axolotl:count(r?.fed?.axolotl)},pos:r?.pos&&Number.isFinite(r.pos.x)&&Number.isFinite(r.pos.y)?r.pos:null};
}
export function writePet({hidden,kind,fed,pos}){return JSON.stringify({hidden,feeds:fed.capybara,pos,kind,fed:{otter:fed.otter,axolotl:fed.axolotl}})}
export const feedPet=(fed,kind)=>({...fed,[kind]:count(fed[kind]+1)});

const shared={
 'zh-CN':{sleep:'一起发呆',wake:'起床啦',close:'收起',hide:'让它休息',swap:'换个伙伴',hint:'拖动换位置 · 方向键也可以',hello:'我在这里陪你。',nap:'今天也要慢慢来。'},
 'zh-TW':{sleep:'一起發呆',wake:'起床啦',close:'收起',hide:'讓牠休息',swap:'換個夥伴',hint:'拖動換位置 · 方向鍵也可以',hello:'我在這裡陪你。',nap:'今天也要慢慢來。'},
 'en-US':{sleep:'Take a nap',wake:'Wake up',close:'Close',hide:'Let it rest',swap:'Pick a companion',hint:'Drag to move · arrow keys work too',hello:'Here to keep you company.',nap:'It’s okay to take it slow.'}
};
const own={
 'zh-CN':{
  capybara:{label:'水豚',name:'小卡豚',pet:'摸摸水豚',restore:'叫水豚回来',feed:'喂黄瓜',happy:'呼噜呼噜…',yum:'咔嚓！黄瓜真好吃。',fed:'吃过 {0} 根黄瓜'},
  otter:{label:'海獭',name:'小獭獭',pet:'摸摸海獭',restore:'叫海獭回来',feed:'喂贝壳',happy:'漂着，挺好。',yum:'咔咔！这个贝壳很新鲜。',fed:'吃过 {0} 个贝壳'},
  axolotl:{label:'蝾螈',name:'小蝾蝾',pet:'摸摸蝾螈',restore:'叫蝾螈回来',feed:'喂小虾',happy:'咕噜咕噜…',yum:'啊呜！小虾真好吃。',fed:'吃过 {0} 只小虾'}
 },
 'zh-TW':{
  capybara:{label:'水豚',name:'小卡豚',pet:'摸摸水豚',restore:'叫水豚回來',feed:'餵黃瓜',happy:'呼嚕呼嚕…',yum:'咔嚓！黃瓜真好吃。',fed:'吃過 {0} 根黃瓜'},
  otter:{label:'海獺',name:'小獺獺',pet:'摸摸海獺',restore:'叫海獺回來',feed:'餵貝殼',happy:'漂著，挺好。',yum:'咔咔！這個貝殼很新鮮。',fed:'吃過 {0} 個貝殼'},
  axolotl:{label:'六角恐龍',name:'小六角',pet:'摸摸六角恐龍',restore:'叫六角恐龍回來',feed:'餵小蝦',happy:'咕嚕咕嚕…',yum:'啊嗚！小蝦真好吃。',fed:'吃過 {0} 隻小蝦'}
 },
 'en-US':{
  capybara:{label:'Capybara',name:'Little Cardy',pet:'Pet your capybara',restore:'Bring capybara back',feed:'Feed cucumber',happy:'Purrr…',yum:'Crunch! More cucumber, please.',fed:'Cucumbers eaten: {0}'},
  otter:{label:'Otter',name:'Little Otty',pet:'Pet your otter',restore:'Bring otter back',feed:'Feed clam',happy:'Just floating.',yum:'Crack! That clam was fresh.',fed:'Clams eaten: {0}'},
  axolotl:{label:'Axolotl',name:'Little Axie',pet:'Pet your axolotl',restore:'Bring axolotl back',feed:'Feed shrimp',happy:'Blub blub…',yum:'Gulp! More shrimp, please.',fed:'Shrimp eaten: {0}'}
 }
};
export function petWords(language,kind){const l=own[language]?language:'zh-CN';return {...shared[l],...own[l][kind]}}
export const petLabel=(language,kind)=>petWords(language,kind).label;
