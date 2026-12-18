export const PARIS_ZONE = "Europe/Paris";

// Resolve wall-clock time unambiguously in the training site's timezone.
// DST gaps and repeated times must be corrected by the user before saving.
export function parisInstant(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time))
    return null;
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: PARIS_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const matches: string[] = [];
  for (const offset of ["+01:00", "+02:00"]) {
    const instant = new Date(`${date}T${time}:00${offset}`);
    if (Number.isNaN(instant.getTime())) continue;
    const parts = Object.fromEntries(
      formatter.formatToParts(instant).map((x) => [x.type, x.value]),
    );
    if (
      `${parts["year"]}-${parts["month"]}-${parts["day"]}T${parts["hour"]}:${parts["minute"]}` ===
      `${date}T${time}`
    )
      matches.push(instant.toISOString());
  }
  return matches.length === 1 ? matches[0] : null;
}

// Use the same zone as the scheduling API, even when the browser is elsewhere.
export function parisClock(now = Date.now()): {date:string; time:string} {
  const values = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: PARIS_ZONE, year:"numeric", month:"2-digit", day:"2-digit",
    hour:"2-digit", minute:"2-digit", hourCycle:"h23",
  }).formatToParts(new Date(now)).map(p=>[p.type,p.value]));
  return {date:`${values["year"]}-${values["month"]}-${values["day"]}`,time:`${values["hour"]}:${values["minute"]}`};
}

export function currentSessionDefaults(now = Date.now(), minutes = 120): {date:string; start:string; end:string} {
  const current=parisClock(now);
  const later=parisClock(now+minutes*60000);
  // Current forms accept same-day intervals. At the final minute, choose the next date.
  if(current.time==="23:59") {
    const next=parisClock(now+60000);
    return {date:next.date,start:"00:00",end:"02:00"};
  }
  return {date:current.date,start:current.time,end:later.date===current.date && later.time>current.time ? later.time : "23:59"};
}

export function isPastSessionStart(instant:string, now = Date.now()):boolean {
  return Date.parse(instant) < Math.floor(now/60000)*60000;
}

export function sessionStartBlocker(start:string,end:string,now:number):string {
  return now<Date.parse(start) ? "execution.startTooEarly" :
    now>=Date.parse(end) ? "execution.startTooLate" : "";
}
