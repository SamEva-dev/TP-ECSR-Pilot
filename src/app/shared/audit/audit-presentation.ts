export const AUDIT_CATEGORIES = ['access','attendance','catalog','certification','cohorts','distance','documents','learners','learning','organization','referentials','signatures','training','workforce','workplace','other'] as const;
export function auditActor(name?:string|null):string|null {const n=name?.trim();return !n || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(n)?null:n;}
export function auditDateRange(from:string,to:string):{from?:string;to?:string}|null {
 if((from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) || (to && !/^\d{4}-\d{2}-\d{2}$/.test(to)) || (from && to && from>to)) return null;
 const start=from?new Date(from+'T00:00:00'):null; const end=to?new Date(to+'T23:59:59.999'):null;
 if((start && isNaN(start.getTime())) || (end && isNaN(end.getTime())))return null;
 return {from:start?.toISOString(),to:end?.toISOString()};
}
export function auditValue(field:string,value:string|null,locale:string,t:(key:string)=>string):string {
 if(value===null || value===undefined || value==='')return '—';
 if(field.endsWith('Minutes') && /^\d+$/.test(value)){const m=Number(value);return new Intl.NumberFormat(locale).format(m)+' min';}
 if(/(?:status|level|decision|outcome|attendance)$/.test(field))return t('audit.values.'+value);
 if(value==='True'||value==='False')return t('audit.values.'+value);
 if(/(?:Date|arrival|departure)$/.test(field)){const d=new Date(value.length===10?value+'T00:00:00':value);if(!isNaN(d.getTime()))return new Intl.DateTimeFormat(locale,{dateStyle:'short',...(value.length===10?{}:{timeStyle:'short' as const})}).format(d);}
 if(field.endsWith('Percent') && /^\d+(\.\d+)?$/.test(value))return new Intl.NumberFormat(locale).format(Number(value))+' %';
 return value;
}

export function auditCsvCell(value:string):string {const safe=/^[\s\u0000-\u001f]*[=+@-]/.test(value)?"'"+value:value;return `"${safe.replaceAll('"','""')}"`;}
