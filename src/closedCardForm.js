// The patch for marking a card closed, reopening it, or editing its dates (#1217). The form is in ClosedCard.jsx;
// the rules (no future dates, closing day not before opening day) stay in `withCardEdit`, which throws on a bad value.
export const localToday=(now=new Date())=>`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;

/** Closing a card: the day (or `unknown` when the user does not remember it), plus the opening and bonus days the card did not have yet. */
export function closePatch(card,{closedOn,unknown,openedOn,bonusOn}){
 const patch={closed:{on:unknown?null:(closedOn||null)}};
 if(!card.openedOn&&openedOn)patch.openedOn=openedOn;
 if(!card.bonusOn&&bonusOn)patch.bonusOn=bonusOn;
 return patch;
}
/** Editing the dates of a card: an empty field clears it. A closed card keeps its closed state; only its day changes. */
export function datesPatch(card,{closedOn,unknown,openedOn,bonusOn}){
 const patch={};
 if(card.closed)patch.closed={on:unknown?null:(closedOn||null)};
 if((openedOn||null)!==(card.openedOn||null))patch.openedOn=openedOn||null;
 if((bonusOn||null)!==(card.bonusOn||null))patch.bonusOn=bonusOn||null;
 return patch;
}
export const closedDay=card=>card?.closed?.on||null;
