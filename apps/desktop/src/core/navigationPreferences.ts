export const defaultFavorites=["Portefeuille","Positions","Transactions","Performance","Budget"];
export const favoritesKey="appearance.navigationFavorites.v1";
export const collapsedKey="appearance.navigationOthersCollapsed.v1";
export function sanitizeFavorites(value:unknown,available:readonly string[]):string[]{
 if(!Array.isArray(value))return defaultFavorites.filter(x=>available.includes(x));
 return [...new Set(value.filter((x):x is string=>typeof x==="string"&&available.includes(x)))];
}
export function moveFavorite(items:readonly string[],item:string,direction:-1|1):string[]{
 const next=[...items],i=next.indexOf(item),j=i+direction;
 if(i>=0&&j>=0&&j<next.length)[next[i],next[j]]=[next[j],next[i]];
 return next;
}
export function toggleFavorite(items:readonly string[],item:string):string[]{
 return items.includes(item)?items.filter(x=>x!==item):[...items,item];
}
