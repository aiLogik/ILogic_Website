const normalize=value=>String(value).normalize('NFKC').toLowerCase().replace(/[أإآ]/g,'ا').replace(/[\u064b-\u065f\u0670]/g,'').replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim();
const asksMore=value=>/^(?:و\s*)?(?:ايه? (?:كمان|تاني)|ماذا ايضا|كمان|المزيد|what else|anything else|more|go on)$/.test(normalize(value));

export function consultationContext(message,history,advice=''){
  let moreRequests=0;
  if(asksMore(message)){
    moreRequests=1;
    for(const turn of history.filter(m=>m.role==='user').toReversed()){
      if(!asksMore(turn.content))break;
      moreRequests++;
    }
  }
  return {moreRequests:Math.min(moreRequests,5),adviceGiven:advice};
}
