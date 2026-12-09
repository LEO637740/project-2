// Shared brief shape from the rubber workspace: a conclusion is accompanied
// by its reason, source records and one next action, then ordered by urgency.
export function createBriefItems() {
  const items=[];
  return {items,add:item=>{const normalized={priority:'medium',sourceRefs:[],...item};items.push(normalized);return normalized;}};
}
export function prioritizeBriefItems(items) {
  const order={high:0,medium:1,info:2};
  return items.sort((a,b)=>(order[a.priority]??1)-(order[b.priority]??1));
}
