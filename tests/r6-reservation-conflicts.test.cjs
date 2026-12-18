const test=require('node:test');
const assert=require('node:assert/strict');
const {parseReservationConflicts}=require('../src/app/core/training-delivery/reservation-conflicts.ts');
const existing={enrollmentId:'learner-1',title:'Cours de sécurité',trainerName:'Formateur A',startsAtUtc:'2026-12-18T14:00:00Z',endsAtUtc:'2026-12-18T16:00:00Z',status:'inprogress'};
test('normalized Angular response retains the reservation and identity for selected learner',()=>{
 const err={code:'SESSION_LEARNER_SCHEDULE_CONFLICT',original:{error:{parameters:{reservations:[existing]}}}};
 assert.deepEqual(parseReservationConflicts(err,err.code),[existing]);
});
test('masked other-cohort reservation never invents or exposes title or trainer',()=>{
 const {title,trainerName,...masked}=existing;
 const err={error:{parameters:{reservations:[masked]}}};
 assert.deepEqual(parseReservationConflicts(err,'PERFORMANCE_LEARNER_BUSY'),[{...masked,title:undefined,trainerName:undefined}]);
});
test('invalid rows and unrelated errors rejected, JSON problem body supported',()=>{
 assert.deepEqual(parseReservationConflicts({error:{parameters:{reservations:[existing]} }},'COMMON_CONCURRENCY_CONFLICT'),[]);
 const err={original:{error:JSON.stringify({parameters:{reservations:[{...existing,status:'cancelled'},{...existing,endsAtUtc:'invalid'},existing]}})}};
 assert.deepEqual(parseReservationConflicts(err,'SESSION_LEARNER_SCHEDULE_CONFLICT'),[existing]);
});
