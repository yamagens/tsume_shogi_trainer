// Pure state transitions for a complete, without-replacement 300-question test.
const TEST_FORMAT = 'hon-tsume-test-v1';
const TEST_SIZE = 300;
function testAssert(ok, message) { if (!ok) throw new Error(message); }
function testCopy(value) { return JSON.parse(JSON.stringify(value)); }
function shuffleTestIds(ids, random = Math.random) {
  const result = [...ids];
  for (let i = result.length - 1; i > 0; i--) {
    const sample = random();
    testAssert(Number.isFinite(sample) && sample >= 0 && sample < 1, '乱数が範囲外です');
    const j = Math.floor(sample * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
function createTestSession({id, mate, ids, now = Date.now(), random = Math.random}) {
  testAssert([3, 5, 7, 9].includes(mate), '本詰将棋の3・5・7・9手詰を選んでください');
  testAssert(typeof id === 'string' && id.length > 0, 'テストの識別番号がありません');
  testAssert(ids.length === TEST_SIZE && new Set(ids).size === TEST_SIZE, '300問が揃っていません');
  testAssert(ids.every(x => new RegExp('^hon-T' + mate + '-\\d{2,}$').test(x)), '問題の種類が一致しません');
  return {format:TEST_FORMAT, id, mate, collection:'hon', status:'active', order:shuffleTestIds(ids, random),
    index:0, startedAt:now, finishedAt:null, questionStartedAt:now, answers:[], currentErrors:0, moves:[], updatedAt:now};
}
function testElapsedMs(session, now = Date.now()) {
  return Math.max(0, (session.finishedAt ?? now) - session.startedAt);
}
function formatTestTime(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds / 60) % 60, s = seconds % 60;
  return h ? `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${m}:${String(s).padStart(2,'0')}`;
}
function recordTestError(session, now = Date.now()) {
  testAssert(session.status === 'active' && session.index < TEST_SIZE, 'テストは終了しています');
  return {...testCopy(session), currentErrors:session.currentErrors + 1, updatedAt:now};
}
function completeTestQuestion(session, now = Date.now()) {
  testAssert(session.status === 'active' && session.index < TEST_SIZE, 'テストは終了しています');
  const next = testCopy(session);
  next.answers.push({id:next.order[next.index], order:next.index + 1, errors:next.currentErrors,
    elapsedMs:Math.max(0, now - next.questionStartedAt)});
  next.index++;
  next.currentErrors = 0;
  next.moves = [];
  next.updatedAt = next.questionStartedAt = now;
  if (next.index === TEST_SIZE) { next.status = 'completed'; next.finishedAt = now; }
  return next;
}
function stopTestSession(session, now = Date.now()) {
  testAssert(session.status === 'active', 'テストは終了しています');
  return {...testCopy(session), status:'stopped', finishedAt:now, updatedAt:now};
}
function testSummary(session, now = Date.now()) {
  const mistakes = session.answers.filter(x => x.errors > 0).map(x => ({...x, completed:true}));
  if (session.currentErrors > 0 && session.index < TEST_SIZE) mistakes.push({id:session.order[session.index],
    order:session.index + 1, errors:session.currentErrors, completed:false,
    elapsedMs:Math.max(0, (session.finishedAt ?? now) - session.questionStartedAt)});
  const elapsedMs = testElapsedMs(session, now);
  return {completed:session.status === 'completed', answered:session.index, total:TEST_SIZE, elapsedMs,
    clean:session.answers.filter(x => x.errors === 0).length, wrongQuestions:mistakes.length,
    wrongAttempts:mistakes.reduce((n,x) => n+x.errors,0), mistakes,
    meanMs:session.index ? elapsedMs/session.index : null};
}
function validateTestSession(value, ids) {
  try {
    testAssert(value && value.format === TEST_FORMAT && typeof value.id === 'string' && value.id.length <= 200, '形式');
    testAssert([3,5,7,9].includes(value.mate) && value.collection === 'hon', '種類');
    testAssert(['active','completed','stopped'].includes(value.status), '状態');
    testAssert(Array.isArray(value.order) && value.order.length === TEST_SIZE && new Set(value.order).size === TEST_SIZE, '問題数');
    const known = new Set(ids);
    testAssert(ids.length === TEST_SIZE && value.order.every(id => known.has(id)), '問題番号');
    testAssert(Number.isSafeInteger(value.index) && value.index >= 0 && value.index <= TEST_SIZE, '出題位置');
    testAssert(Array.isArray(value.answers) && value.answers.length === value.index, '解答数');
    testAssert(value.answers.every((x,i) => x && x.id === value.order[i] && x.order === i+1 &&
      Number.isSafeInteger(x.errors) && x.errors >= 0 && Number.isFinite(x.elapsedMs) && x.elapsedMs >= 0), '成績');
    testAssert(Number.isSafeInteger(value.currentErrors) && value.currentErrors >= 0, '誤答数');
    testAssert(Array.isArray(value.moves) && value.moves.length <= value.mate && value.moves.length % 2 === 0 &&
      value.moves.every(x => typeof x === 'string' && /^(?:[1-9][a-i][1-9][a-i]\+?|[PLNSGBR]\*[1-9][a-i])$/.test(x)), '指し手');
    testAssert(Number.isFinite(value.startedAt) && value.startedAt >= 0 && Number.isFinite(value.questionStartedAt) &&
      value.questionStartedAt >= value.startedAt && Number.isFinite(value.updatedAt), '時刻');
    if (value.status === 'active') testAssert(value.index < TEST_SIZE && value.finishedAt === null, '進行中');
    else testAssert(Number.isFinite(value.finishedAt) && value.finishedAt >= value.startedAt, '終了時刻');
    if (value.status === 'completed') testAssert(value.index === TEST_SIZE && value.currentErrors === 0 && value.moves.length === 0, '完了');
    else testAssert(value.index < TEST_SIZE, '未完了');
    return testCopy(value);
  } catch { return null; }
}
export { TEST_FORMAT, TEST_SIZE, createTestSession, shuffleTestIds, testElapsedMs, formatTestTime, recordTestError, completeTestQuestion, stopTestSession, testSummary, validateTestSession };
