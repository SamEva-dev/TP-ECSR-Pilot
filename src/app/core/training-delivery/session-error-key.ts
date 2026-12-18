import { parseReservationConflicts } from "./reservation-conflicts";
import { apiErrorCode } from "../errors/api-error-code";

export function sessionErrorKey(error:unknown, fallback:string):string {
  switch(apiErrorCode(error)){
    case "SESSION_TRAINER_SCHEDULE_CONFLICT": return "planning.real.trainerScheduleConflict";
    case "SESSION_LEARNER_SCHEDULE_CONFLICT": return "execution.learnerScheduleConflict";
    case "SESSION_DATE_IN_PAST": return "execution.dateInPast";
    case "SESSION_START_TOO_EARLY": return "execution.startTooEarly";
    case "SESSION_START_TOO_LATE": return "execution.startTooLate";
    case "PERFORMANCE_TRAINER_BUSY": return "execution.trainerBusy";
    case "PERFORMANCE_LEARNER_BUSY": return "execution.learnerBusy";
    case "PERFORMANCE_ALREADY_RUNNING": return "execution.performanceBusy";
    case "SESSION_CANCEL_WITH_HISTORY": return "execution.cancelWithHistory";
    case "PERFORMANCE_STOP_OWNER_ONLY": return "execution.stopOwnerOnly";
    case "SESSION_REASON_REQUIRED": return "execution.reasonRequired";
    case "SESSION_PARTICIPANT_HISTORY": return "execution.participantHistory";
    case "SESSION_PARTICIPANTS_REQUIRED": return "execution.participantRequired";
    case "COMMON_CONCURRENCY_CONFLICT": return "execution.concurrentRefresh";
    default: return fallback;
  }
}

export type { ReservationConflict } from "./reservation-conflicts";
export function sessionReservationConflicts(error:unknown) {
  return parseReservationConflicts(error,apiErrorCode(error));
}
