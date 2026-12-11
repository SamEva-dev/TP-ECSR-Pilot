const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.resolve(__dirname,'..','../PedagoraPilotAPI',p),'utf8');
test('jury command opts into serializable transaction',()=>assert.match(read('src/PedagoraPilot.Application/Certification/CertificationMessages.cs'),/record AssignJuryCommand[^\n]*ICommand<JuryAssignmentDto>, ISerializableTransactionalRequest/));
test('serializable transaction encloses handler and save; other commands retain default',()=>{const s=read('src/PedagoraPilot.Application/Common/Behaviors/UnitOfWorkBehavior.cs');assert.match(s,/request is ISerializableTransactionalRequest/);assert.match(s,/async Task<TResponse> ExecuteAndSave[\s\S]*await next\(\)[\s\S]*SaveChangesAsync/);assert.match(s,/ExecuteInSerializableTransactionAsync\(ExecuteAndSave, cancellationToken\)/);assert.match(s,/ExecuteInTransactionAsync\(ExecuteAndSave, cancellationToken\)/);});
test('database serialization failures mapped to 409 in both exception paths',()=>{const s=read('src/PedagoraPilot.Api/Middleware/ExceptionHandlingMiddleware.cs');assert.match(s,/case Exception database when IsSerializableConflict\(database\):[\s\S]*?Status409Conflict, ErrorKeys.ConcurrencyConflict/);assert.match(s,/catch \(Exception exception\) when \(IsSerializableConflict\(exception\)\)[\s\S]*?Status409Conflict, ErrorKeys.ConcurrencyConflict/);assert.match(s,/PostgresErrorCodes.SerializationFailure/);});
