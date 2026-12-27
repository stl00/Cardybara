import React from 'react';
// One flat style for all three: #493B31 outline 3.2, two-tone fills, straight-line eyes. Moods change the eyes, the mouth and what is held.
const eyes=(mood,line,happy,sleep)=>mood==='happy'||mood==='eating'?happy:mood==='sleep'?sleep:line;
const Shadow=()=><ellipse cx="58" cy="91" rx="41" ry="5" fill="#493b31" stroke="none" opacity=".09"/>;

function Capybara({mood}){return <><Shadow/><g className="capy-body">
 <path d="M46 62c5-15 25-20 39-13 15 7 20 23 13 35-3 4-8 6-13 6H44Z" fill="#D3AE7F"/><path d="M80 81v9h9M58 81v9h9" fill="#D3AE7F"/>
 <g transform="translate(-11 11) scale(.92)">
  <path d="M39 26c-6 0-8-8-3-9 4-1 6 2 7 5M74 30c9 1 12-10 5-12-5-1-9 2-11 7" fill="#94694A"/>
  <path d="M33 38c2-12 11-19 24-19 16 0 26 9 27 23 1 5 1 8 0 13-2 13-12 19-31 19S21 68 21 56c0-8 6-12 12-18Z" fill="#D3AE7F"/>
  <path d="M29 60c0-10 7.400-15.500 18-15.500S65 50 65 60c0 8.800-7.400 11.500-18 11.500S29 68.800 29 60Z" fill="#8A6044"/><path d="M46 54.500v8m-6-10 6 2 6-2" strokeWidth="2.8"/>
  <path d={eyes(mood,'M38 38h4.500m20 0h5','M36.500 39.500q3.500-5 7 0m17.500 0q3.500-5 7 0','M36.500 37q3.500 4 7 0m17.500 0q3.500 4 7 0')}/>
  <g transform="translate(57 19) scale(.86)"><path d="M-9-7c0-6 4-9 9-9s9 3 9 9-4 8-9 8-9-2-9-8Z" fill="#F0A24A"/><path d="M0-16c1-5 6-6 10-4-1 4-5 6-10 4Z" fill="#8DA36B"/></g>
 </g></g>
 {mood==='eating'&&<g className="capy-food" transform="translate(27 81) rotate(-24)"><rect x="-15" y="-5" width="30" height="10" rx="5" fill="#8DA36B"/><path d="M10-5a5 5 0 0 1 0 10Z" fill="#DCE5C4"/><path d="M-9-1h4m3 2h4" strokeWidth="2"/></g>}</>}

const OtterFoot=({transform})=><g transform={transform}><path d="M0 12c-6 0-8-5-8-11 0-4-1-7-1-10 0-4 5-5 6.500-2 1-3.500 5-3.500 6 0 1.500-3 6-2 5.500 2 0 3-1 6-1 10 0 6-2 11-8 11Z" fill="#7F604B"/><path d="M-3-4v3M3-4v3" strokeWidth="2.2"/></g>;
const Clam=({transform})=><g className="capy-food" transform={transform}><path d="M-4 9-12-2c0-6 4-7 6-6 2-4 10-4 12 0 2-1 6 0 6 6L4 9Z" fill="#F2B89C"/><path d="M-2 4-4-2M2 4 4-2" strokeWidth="2.2"/></g>;
// The water stays still under the otter, so it is drawn outside the moving body.
function Otter({mood}){return <><ellipse cx="55" cy="84" rx="54" ry="13" fill="#B9D6DC" stroke="none"/><path d="M8 88q6 5 15 5.500M102 88q-6 5-15 5.500" stroke="#8DBBC5" strokeWidth="2.4"/>
 <g className="capy-body"><g transform="translate(1 -1)"><OtterFoot transform="translate(12 63) rotate(-26)"/>
  <path d="M64 44C50 45 38 50 26 57 15 61 7 66 7 74c0 11 15 15 39 15 32 0 53-8 54-26 0-7-5-11-14-13Z" fill="#A17C5F"/>
  {mood!=='eating'&&<><path d="M58 51 49 53" strokeWidth="10.9"/><path d="M58 51 49 53" stroke="#A17C5F" strokeWidth="4.5"/><Clam transform="translate(46 54)"/></>}
  <path d="M80 62c-3 8-12 12-22 10-5-1-8-3-10-6-2-4 3-8 7-5 5 3 11 2 14-4" fill="#A17C5F"/><OtterFoot transform="translate(27 74) rotate(-10) scale(1.1)"/>
  <g transform="translate(47 11) scale(.82)"><path d="M13 34c-7 0-9-9-3-11 4-1 7 1 8 4M63 34c7 0 9-9 3-11-4-1-7 1-8 4" fill="#7F604B"/>
   <path d="M38 14c15 0 24 8 25 19 1 3 5 6 6 10l-5 1c1 3 1 5 0 8l-6-1c-4 5-11 7-20 7s-16-2-20-7l-6 1c-1-3-1-5 0-8l-5-1c1-4 5-7 6-10 1-11 10-19 25-19Z" fill="#EBDCC5"/>
   <path d={eyes(mood,'M22 34h7m18 0h7','M21.500 36q4-5 8 0m17 0q4-5 8 0','M21.500 33q4 4.500 8 0m17 0q4 4.500 8 0')}/>
   <path d="M32 39c0-3 12-3 12 0s-4 5-6 5-6-2-6-5Z" fill="#493B31" strokeWidth="2"/><path d="M38 44v4m-7 0c2 4 6 3 7 0 1 3 5 4 7 0" strokeWidth="2.6"/></g>
  {mood==='eating'&&<Clam transform="translate(70 59) rotate(12) scale(.95)"/>}
 </g></g></>}

const GILLS=['M20 40C14 38 11 33 11 27','M16 50C10 51 7 48 5 44','M18 60C13 64 9 64 6 62','M58 38C63 35 65 30 64 24','M64 47C70 47 74 43 75 38','M64 58C70 60 74 58 77 55'];
function Axolotl({mood}){return <><Shadow/><g className="capy-body">
 <path d="M80 62C90 50 101 45 106 52c5 9-3 30-20 36Z" fill="#D4968A"/><path d="M48 60c16-8 40-4 43 13 1 9-4 15-12 15H42L48 66" fill="#EBC9BC"/><path d="M78 80v10h9M52 80v10h9" fill="#EBC9BC"/>
 <g transform="translate(81 0) scale(-1 1)">{GILLS.map(d=><React.Fragment key={d}><path d={d} strokeWidth="11.9"/><path d={d} stroke="#D4968A" strokeWidth="5.5"/></React.Fragment>)}
  <path d="M14 52c0-14 11-21 26-21s27 7 27 21-11 20-27 20-26-6-26-20Z" fill="#EBC9BC"/>
  <path d={eyes(mood,'M27 49h6m19 0h6','M26 50.500q4-5 8 0m17 0q4-5 8 0','M26 48q4 4.500 8 0m17 0q4 4.500 8 0')}/><path d={mood==='happy'||mood==='eating'?'M39 58q5.500 5 11 0':'M39 59h11'}/></g></g>
 {mood==='eating'&&<g className="capy-food" transform="translate(29 77)"><path d="M3 5v6l9 4V2Z" fill="#D4664A"/><path d="M14-9C4-14-11-11-12 1c0 8 7 12 15 10V5c-4 1-7-1-6-4 1-4 8-4 14-4 4 0 3-5-1-6Z" fill="#EE8F6C"/><path d="M-4-10l2 6M-11 0h6M9-7h0" strokeWidth="2.200"/></g>}</>}

const PETS={capybara:Capybara,otter:Otter,axolotl:Axolotl};
export default function PetDrawing({kind,mood='idle',size}){
 const Pet=PETS[kind]||Capybara;
 // The otter's head is on the right, so its heart and z's float over its belly instead.
 const float=kind==='otter'?'translate(-64 14)':undefined;
 return <svg viewBox="0 0 112 100" aria-hidden="true" data-pet={kind} className={size?'capy-thumb':'capy-drawing'} width={size} height={size&&Math.round(size*100/112)}>
  <g fill="none" stroke="#493B31" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><Pet mood={mood}/></g>
  {mood==='happy'&&<g transform={float}><g className="capy-hearts" fill="#eb8d8d"><path d="M98 14c-10-9-15 4 0 12 15-8 10-21 0-12Z"/></g></g>}
  {mood==='sleep'&&<g transform={float}><g className="capy-zzz" fill="#8c8c8c" fontFamily="sans-serif" fontWeight="600"><text x="90" y="24" fontSize="13">z</text><text x="100" y="12" fontSize="18">z</text></g></g>}
 </svg>;
}
