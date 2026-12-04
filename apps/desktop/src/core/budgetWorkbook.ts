import type {Sheets} from "./budget";
const decoder=new TextDecoder();
const MAX=30*1024*1024;
function xml(text:string){const doc=new DOMParser().parseFromString(text,"application/xml");if(doc.getElementsByTagName("parsererror").length)throw Error("Fichier Excel XML illisible.");return doc;}
function elements(doc:Document|Element,name:string){return Array.from(doc.getElementsByTagNameNS("*",name));}
function pathJoin(base:string,target:string){const parts=(target.startsWith("/")?target.slice(1):base+"/"+target).split("/");const out:string[]=[];for(const p of parts){if(p==="..")out.pop();else if(p&&p!==".")out.push(p);}return out.join("/");}
async function unzip(buffer:ArrayBuffer){
 const view=new DataView(buffer),bytes=new Uint8Array(buffer),entries=new Map<string,{method:number;compressed:number;size:number;offset:number}>();
 let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(view.getUint32(i,true)===0x06054b50&&i+22+view.getUint16(i+20,true)===bytes.length){end=i;break;}
 if(end<0)throw Error("Archive XLSX invalide.");
 const count=view.getUint16(end+10,true);let offset=view.getUint32(end+16,true);
 if(count>2000)throw Error("Classeur trop volumineux.");
 for(let i=0;i<count;i++){
  if(offset+46>bytes.length||view.getUint32(offset,true)!==0x02014b50)throw Error("Archive XLSX endommagée.");
  const length=view.getUint16(offset+28,true),extra=view.getUint16(offset+30,true),comment=view.getUint16(offset+32,true);
  const name=decoder.decode(bytes.slice(offset+46,offset+46+length));
  entries.set(name,{method:view.getUint16(offset+10,true),compressed:view.getUint32(offset+20,true),size:view.getUint32(offset+24,true),offset:view.getUint32(offset+42,true)});
  offset+=46+length+extra+comment;
 }
 let expanded=0;
 return async(name:string,required=true)=>{
  const e=entries.get(name);if(!e){if(required)throw Error("Composant Excel absent : "+name);return "";}
  if(e.size>MAX||expanded+e.size>MAX*3)throw Error("Classeur décompressé trop volumineux.");
  if(e.offset+30>bytes.length||view.getUint32(e.offset,true)!==0x04034b50)throw Error("Archive Excel endommagée.");
  const start=e.offset+30+view.getUint16(e.offset+26,true)+view.getUint16(e.offset+28,true);
  if(start+e.compressed>bytes.length)throw Error("Archive Excel tronquée.");
  const data=bytes.slice(start,start+e.compressed);
  let result:Uint8Array;
  if(e.method===0)result=data;
  else if(e.method===8){
   const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
   const chunks:Uint8Array[]=[];let total=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>e.size||total>MAX)throw Error("Taille décompressée invalide.");chunks.push(value);}}
   finally{await reader.cancel().catch(()=>{});}
   result=new Uint8Array(total);let at=0;for(const c of chunks){result.set(c,at);at+=c.length;}
  }else throw Error("Compression Excel non prise en charge.");
  if(result.length!==e.size)throw Error("Taille Excel incohérente.");expanded+=result.length;return decoder.decode(result);
 };
}
export function csvRows(text:string):string[][]{
 const sample=text.split(/\r?\n/).slice(0,20);
 const delimiter=sample.some(x=>x.includes(";")&&x.includes("Débit"))?";":sample.some(x=>x.includes("\t")&&x.includes("Débit"))?"\t":(sample.join("").split(";").length>sample.join("").split(",").length?";":",");
 const rows:string[][]=[];let row:string[]=[],field="",quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else if(quoted||field==="")quoted=!quoted;else field+=c;}
  else if(!quoted&&c===delimiter){row.push(field);field="";}
  else if(!quoted&&(c==="\n"||c==="\r")){if(c==="\r"&&text[i+1]==="\n")i++;row.push(field);rows.push(row);row=[];field="";}
  else field+=c;
 }
 if(quoted)throw Error("CSV : guillemets non fermés.");if(field||row.length){row.push(field);rows.push(row);}return rows;
}
export async function readBudgetFile(file:File):Promise<{sheets:Sheets;date1904:boolean}>{
 if(file.size>MAX)throw Error("Fichier supérieur à 30 Mo.");
 const buffer=await file.arrayBuffer();
 if(/\.csv$/i.test(file.name)){let text=decoder.decode(buffer);if(text.includes("\uFFFD"))text=new TextDecoder("windows-1252").decode(buffer);return {sheets:[{name:file.name,rows:csvRows(text.replace(/^\uFEFF/,""))}],date1904:false};}
 if(!/\.xlsx$/i.test(file.name))throw Error("Choisis un fichier .xlsx ou .csv.");
 const read=await unzip(buffer),workbook=xml(await read("xl/workbook.xml")),rels=xml(await read("xl/_rels/workbook.xml.rels"));
 const mapping=new Map(elements(rels,"Relationship").map(x=>[x.getAttribute("Id"),x.getAttribute("Target")]));
 const sharedText=await read("xl/sharedStrings.xml",false);
 const shared=sharedText?elements(xml(sharedText),"si").map(x=>elements(x,"t").map(t=>t.textContent||"").join("")):[];
 const sheets:Sheets=[];
 const date1904=["1","true"].includes(elements(workbook,"workbookPr")[0]?.getAttribute("date1904")||"");
 for(const sh of elements(workbook,"sheet")){
  const name=sh.getAttribute("name")||"Feuille";
  const target=mapping.get(sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships","id")||sh.getAttribute("r:id"));
  if(!target)continue;
  const doc=xml(await read(pathJoin("xl",target)));const rows:string[][]=[];
  for(const node of elements(doc,"row")){
   const index=Number(node.getAttribute("r")||rows.length+1)-1;
   if(index<0||index>=100000)throw Error("Trop de lignes dans le classeur.");
   const row:string[]=[];let last=0;
   for(const c of elements(node,"c")){
    const ref=c.getAttribute("r")||"",letters=ref.match(/^[A-Z]+/)?.[0];let col=0;
    if(letters)for(const ch of letters)col=col*26+ch.charCodeAt(0)-64;else col=last+1;
    if(col>256)continue;last=col;
    const type=c.getAttribute("t"),raw=elements(c,"v")[0]?.textContent||"";
    row[col-1]=type==="s"?shared[Number(raw)]||"":type==="inlineStr"?elements(c,"t").map(x=>x.textContent||"").join(""):type==="e"?"":raw;
   }
   rows[index]=Array.from({length:row.length},(_,i)=>row[i]||"");
  }
  sheets.push({name,rows:Array.from({length:rows.length},(_,i)=>rows[i]||[])});
 }
 return {sheets,date1904};
}
