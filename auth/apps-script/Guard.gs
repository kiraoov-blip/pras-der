/**
 * 추출 시도 기록·관리자 알림·조회 한도 (gate.js의 action:'guard')
 *
 * ▶ 붙이는 방법 (기존 Code.gs는 그대로 두고 파일만 추가)
 *   1. Apps Script 편집기 왼쪽 「파일 +」 → 스크립트 → 이름 Guard → 이 내용을 통째로 붙여 넣고 저장
 *   2. Code.gs의 doPost 안 switch에 아래 한 줄을 추가하고 저장
 *        case 'guard':   return out_(guard_(req));
 *   3. 배포 → 배포 관리 → ✏️ 편집 → 버전: 새 버전 → 배포 (주소는 그대로)
 *
 * Code.gs에 있는 readToken_, userState_, findUser_, log_, notifyAdmin_, props_, clean_, simName_, CFG를 그대로 쓴다.
 * 관리자 통행증은 한도·기록 모두 제외.
 */
const GUARD = {
  Q_PER_HOUR: 60,          // 1시간 조회 한도(사번 기준, 브라우저·기기를 바꿔도 합산)
  Q_PER_DAY: 300,          // 하루 조회 한도
  DL_PER_DAY: 30,          // 하루 내려받기(엑셀·CSV·그림) 한도
  NOTIFY_EVERY_MIN: 30,    // 같은 사람의 추출 시도 카카오 알림 최소 간격(분). 기록은 매번 남는다
  LIMIT_NOTIFY: true,      // 하루 한도에 닿은 사람을 카카오로 알릴지(사람마다 하루 한 번)
  AUTO_BLOCK_AT: 0         // 하루 추출 시도가 이 횟수에 닿으면 '사용자' 탭 상태를 '차단'으로 자동 변경(0 = 쓰지 않음)
};

function guard_(r) {
  const s = readToken_(r.token);
  if (!s) return { ok: false, revoked: true, msg: '통행증이 만료되었거나 취소되었습니다.' };
  if (s.role === 'admin') return { ok: true, admin: true };
  const st = userState_(s.empId).status;
  if (st === '차단') return { ok: false, revoked: true, msg: '이용이 제한된 사번입니다. 관리자에게 문의해주세요.' };
  if (st === '없음') return { ok: false, revoked: true, msg: '승인이 취소되었습니다. 다시 요청해주세요.' };

  const lim = { hour: GUARD.Q_PER_HOUR, day: GUARD.Q_PER_DAY, dlDay: GUARD.DL_PER_DAY };
  const kind = String(r.kind || ''), detail = clean_(r.detail).slice(0, 120), sim = simName_(r.sim);
  const now = new Date(), d = Utilities.formatDate(now, CFG.TZ, 'yyyyMMdd'), h = Utilities.formatDate(now, CFG.TZ, 'yyyyMMddHH');
  const nextHour = (function () { const x = new Date(now.getTime()); x.setMinutes(60, 0, 0); return x.getTime(); })();
  const nextDay = Utilities.parseDate(d, CFG.TZ, 'yyyyMMdd').getTime() + 86400000;

  const lock = LockService.getScriptLock();
  try { lock.waitLock(8000); } catch (e) { return { ok: true, busy: true, lim }; }
  let c, out = { ok: true, lim };
  const P = props_(), key = 'G_' + s.empId + '_' + d;
  try {
    c = JSON.parse(P.getProperty(key) || '{}');
    if (c.h !== h) { c.h = h; c.hn = 0; }
    c.dn = c.dn || 0; c.dl = c.dl || 0; c.x = c.x || 0;

    if (kind === 'q') {
      if (c.dn >= lim.day) out.blocked = 'day';
      else if (c.hn >= lim.hour) out.blocked = 'hour';
      else { c.hn++; c.dn++; }
      if (out.blocked && c.lh !== h) {   // 한도 도달은 시간마다 한 번만 기록
        c.lh = h;
        log_('조회한도', s.empId, s.name, s.dept, sim, out.blocked === 'day' ? '하루 ' + lim.day + '회 도달' : '1시간 ' + lim.hour + '회 도달');
        if (out.blocked === 'day' && GUARD.LIMIT_NOTIFY && !c.ln) {
          c.ln = 1;
          notifyAdmin_('ℹ️ 시뮬레이터 조회 한도 도달\n' + s.name + ' · ' + (s.dept || '') + ' · 사번 ' + s.empId + '\n대상 ' + sim + '\n오늘 ' + c.dn + '회 조회', '[시뮬레이터] 조회 한도 도달');
        }
      }
    } else if (kind === 'dl') {
      if (c.dl >= lim.dlDay) out.blocked = 'dl'; else c.dl++;
    } else if (kind === 'x') {
      c.x++;
      log_('추출시도', s.empId, s.name, s.dept, sim, detail + ' (오늘 ' + c.x + '번째)');
      const t = Date.now();
      if (!c.xn || t - c.xn > GUARD.NOTIFY_EVERY_MIN * 60000) {
        c.xn = t;
        notifyAdmin_('⚠️ 시뮬레이터 자료 추출 시도\n' + s.name + ' · ' + (s.dept || '') + ' · 사번 ' + s.empId + '\n대상 ' + sim + '\n행동 ' + detail + '\n오늘 ' + c.x + '번째 · 시트 「접속기록」 참고', '[시뮬레이터] 자료 추출 시도');
      }
      if (GUARD.AUTO_BLOCK_AT > 0 && c.x >= GUARD.AUTO_BLOCK_AT) {
        const u = findUser_(s.empId);
        if (u) {
          sheet_(SHEET_USERS, USER_HEAD).getRange(u.row, 4).setValue('차단');
          CacheService.getScriptCache().remove('st_' + s.empId);
          log_('자동차단', s.empId, s.name, s.dept, sim, '하루 추출 시도 ' + c.x + '번');
          notifyAdmin_('⛔ 자동 차단\n' + s.name + ' · 사번 ' + s.empId + '\n하루 추출 시도 ' + c.x + '번 — 「사용자」 탭 상태를 차단으로 바꿨습니다.', '[시뮬레이터] 자동 차단');
          out = { ok: false, revoked: true, msg: '자료 추출 시도가 반복되어 이용이 제한되었습니다. 관리자에게 문의해주세요.' };
        }
      }
    } // 'status'는 숫자만 돌려준다

    P.setProperty(key, JSON.stringify(c));
  } finally { lock.releaseLock(); }

  if (out.revoked) return out;
  if (kind === 'status') { if (c.dn >= lim.day) out.blocked = 'day'; else if (c.hn >= lim.hour) out.blocked = 'hour'; }
  if (out.blocked === 'day') out.until = nextDay; else if (out.blocked === 'hour') out.until = nextHour;
  out.hn = c.hn; out.dn = c.dn; out.dl = c.dl; out.x = c.x;
  if (Math.random() < 0.03) purgeGuard_(d);
  return out;
}

/** 지난 날짜의 한도 카운터 정리 */
function purgeGuard_(today) {
  const P = props_(), all = P.getProperties();
  Object.keys(all).forEach(function (k) { if (/^G_\d{8}_\d{8}$/.test(k) && k.slice(-8) !== today) P.deleteProperty(k); });
}

/** (관리 도구) 특정 사번의 오늘 한도를 풀어 줄 때: 함수 선택에서 resetGuardToday를 고르기 전에 아래 사번을 바꾼다 */
function resetGuardToday() {
  const empId = '00000000';
  const d = Utilities.formatDate(new Date(), CFG.TZ, 'yyyyMMdd');
  props_().deleteProperty('G_' + empId + '_' + d);
  Logger.log(empId + '의 오늘 조회·내려받기 횟수를 0으로 되돌렸습니다. (그 사람 브라우저에서는 페이지를 새로 열면 풀립니다)');
}
