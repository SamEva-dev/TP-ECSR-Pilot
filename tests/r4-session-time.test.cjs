const test=require('node:test');
const assert=require('node:assert/strict');
const {parisClock, currentSessionDefaults, isPastSessionStart, sessionStartBlocker, parisInstant}=require('../src/app/core/training-delivery/paris-time.ts');
test('Paris clock follows the real instant and current minute, including summer offset',()=>{
 const winter=Date.parse('2026-12-18T17:43:39Z');
 const summer=Date.parse('2026-07-18T16:43:39Z');
 assert.deepEqual(parisClock(winter),{date:'2026-12-18',time:'18:43'});
 assert.deepEqual(parisClock(summer),{date:'2026-07-18',time:'18:43'});
 assert.deepEqual(currentSessionDefaults(winter),{date:'2026-12-18',start:'18:43',end:'20:43'});
});
test('current minute accepted, past minute rejected, future allowed',()=>{
 const now=Date.parse('2026-12-18T17:43:39Z');
 assert.equal(isPastSessionStart(parisInstant('2026-12-18','18:42'),now),true);
 assert.equal(isPastSessionStart(parisInstant('2026-12-18','18:43'),now),false);
 assert.equal(isPastSessionStart(parisInstant('2026-12-19','08:00'),now),false);
});
test('start only within planned half-open interval',()=>{
 const start='2026-12-18T15:00:00Z',end='2026-12-18T17:00:00Z';
 assert.equal(sessionStartBlocker(start,end,Date.parse('2026-12-18T14:59:59Z')),'execution.startTooEarly');
 assert.equal(sessionStartBlocker(start,end,Date.parse(start)),'');
 assert.equal(sessionStartBlocker(start,end,Date.parse('2026-12-18T16:59:59Z')),'');
 assert.equal(sessionStartBlocker(start,end,Date.parse(end)),'execution.startTooLate');
});
test('near midnight end remains later and within selected date',()=>{
 assert.deepEqual(currentSessionDefaults(Date.parse('2026-12-18T22:30:01Z')),{date:'2026-12-18',start:'23:30',end:'23:59'});
 assert.deepEqual(currentSessionDefaults(Date.parse('2026-12-18T22:59:01Z')),{date:'2026-12-19',start:'00:00',end:'02:00'});
});
