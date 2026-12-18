export interface ReservationConflict {
  enrollmentId:string; title?:string; trainerName?:string; startsAtUtc:string; endsAtUtc:string; status:"planned"|"inprogress";
}
export function parseReservationConflicts(error:unknown,code:string):ReservationConflict[] {
  if(!["SESSION_LEARNER_SCHEDULE_CONFLICT","PERFORMANCE_LEARNER_BUSY"].includes(code))return [];
  const obj=(value:unknown):Record<string,unknown> => {
    if(typeof value==="string" && value.startsWith("{") && value.length<1000000) {
      try { value=JSON.parse(value); } catch { return {}; }
    }
    return value && typeof value==="object" ? value as Record<string,unknown> : {};
  };
  const root=obj(error), body=obj(root["error"]), original=obj(obj(root["original"])["error"]);
  const values=obj(root["parameters"]??body["parameters"]??original["parameters"])["reservations"];
  if(!Array.isArray(values))return [];
  return values.flatMap((value):ReservationConflict[]=>{
    const row=obj(value), id=row["enrollmentId"], start=row["startsAtUtc"], end=row["endsAtUtc"], status=row["status"];
    if(typeof id!=="string" || typeof start!=="string" || typeof end!=="string" ||
      !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || (status!=="planned" && status!=="inprogress"))return [];
    return [{enrollmentId:id, startsAtUtc:start, endsAtUtc:end, status,
      title:typeof row["title"]==="string"?row["title"]:undefined, trainerName:typeof row["trainerName"]==="string"?row["trainerName"]:undefined}];
  });
}
