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
 *
 * 카카오 알림의 「차단하기」 버튼 → simulator-kepco.co.kr/auth/block.html → 확인 후 '사용자' 탭 상태를 '차단'으로.
 * 버튼 주소에는 그 알림 전용 일회용 열쇠가 들어 있고 BLOCK_LINK_DAYS일 뒤 만료된다(같은 화면에서 차단 해제도 가능).
 */
const GUARD = {
  Q_PER_HOUR: 60,          // 1시간 조회 한도(사번 기준, 브라우저·기기를 바꿔도 합산)
  Q_PER_DAY: 300,          // 하루 조회 한도
  DL_PER_DAY: 30,          // 하루 내려받기(엑셀·CSV·그림) 한도
  NOTIFY_EVERY_MIN: 30,    // 같은 사람의 추출 시도 카카오 알림 최소 간격(분). 기록은 매번 남는다
  LIMIT_NOTIFY: true,      // 하루 한도에 닿은 사람을 카카오로 알릴지(사람마다 하루 한 번)
  AUTO_BLOCK_AT: 0,        // 하루 추출 시도가 이 횟수에 닿으면 '사용자' 탭 상태를 '차단'으로 자동 변경(0 = 쓰지 않음)
  BLOCK_LINK_DAYS: 7       // 카카오 알림의 「차단하기」 버튼이 유효한 기간(일)
};

function guard_(r) {
  if (/^(blockinfo|block|unblock)$/.test(String(r.kind || ''))) return blockAction_(r);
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
          notifyBlock_('ℹ️ 시뮬레이터 조회 한도 도달\n' + s.name + ' · ' + (s.dept || '') + ' · 사번 ' + s.empId + '\n대상 ' + sim + '\n오늘 ' + c.dn + '회 조회', s, '하루 조회 한도 도달', '[시뮬레이터] 조회 한도 도달');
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
        notifyBlock_('⚠️ 비정상 접근 시도\n' + s.name + ' · ' + (s.dept || '') + ' · 사번 ' + s.empId + '\n대상 ' + sim + '\n행동 ' + detail + '\n오늘 ' + c.x + '번째', s, detail, '[시뮬레이터] 비정상 접근 시도');
      }
      if (GUARD.AUTO_BLOCK_AT > 0 && c.x >= GUARD.AUTO_BLOCK_AT) {
        const u = findUser_(s.empId);
        if (u) {
          sheet_(SHEET_USERS, USER_HEAD).getRange(u.row, 4).setValue('차단');
          CacheService.getScriptCache().remove('st_' + s.empId);
          log_('자동차단', s.empId, s.name, s.dept, sim, '하루 추출 시도 ' + c.x + '번');
          notifyBlock_('⛔ 자동 차단\n' + s.name + ' · 사번 ' + s.empId + '\n하루 추출 시도 ' + c.x + '번 — 「사용자」 탭 상태를 차단으로 바꿨습니다. 잘못이면 버튼에서 해제하세요.', s, '자동 차단(추출 시도 ' + c.x + '번)', '[시뮬레이터] 자동 차단');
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

/* ---------------- 카카오 알림의 「차단하기」 버튼 ---------------- */

/** 차단 버튼이 달린 카카오 알림. 카카오가 실패하면 버튼 주소를 적어 메일로 보낸다 */
function notifyBlock_(text, s, reason, mailSubject) {
  const url = blockLink_(s, reason);
  try {
    const token = kakaoAccessToken_();
    const template = { object_type: 'text', text: text.slice(0, 200), link: { web_url: url, mobile_web_url: url }, button_title: '차단하기' };
    const res = UrlFetchApp.fetch('https://kapi.kakao.com/v2/api/talk/memo/default/send', {
      method: 'post', headers: { Authorization: 'Bearer ' + token },
      payload: { template_object: JSON.stringify(template) }, muteHttpExceptions: true
    });
    const data = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() !== 200 || data.result_code !== 0) throw new Error('카카오 발송 오류 ' + res.getResponseCode());
    return '카카오톡 발송';
  } catch (e) {
    console.error('kakao block', e);
    return notifyAdmin_(text + '\n\n차단하기: ' + url, mailSubject);   // notifyAdmin_이 카카오 → 메일 순으로 다시 시도
  }
}

/** 알림 한 건 전용 일회용 열쇠를 만들고 차단 화면 주소를 돌려준다 */
function blockLink_(s, reason) {
  const key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  props_().setProperty('B_' + hash_(key), JSON.stringify({ empId: s.empId, name: s.name, dept: s.dept || '', reason: String(reason || '').slice(0, 80),
    at: fmt_(new Date()), exp: Date.now() + GUARD.BLOCK_LINK_DAYS * 86400000 }));
  if (Math.random() < 0.05) purgeBlockLinks_();
  const site = (typeof CFG !== 'undefined' && CFG.SITE_URL) || 'https://simulator-kepco.co.kr/';
  return site.replace(/\/?$/, '/') + 'auth/block.html#' + key;
}
function purgeBlockLinks_() {
  const P = props_(), all = P.getProperties(), now = Date.now();
  Object.keys(all).forEach(function (k) { if (k.indexOf('B_') !== 0) return; try { if (JSON.parse(all[k]).exp < now) P.deleteProperty(k); } catch (e) { P.deleteProperty(k); } });
}

/** 차단 화면(block.html)의 요청: blockinfo(누구인지·지금 상태) / block / unblock */
function blockAction_(r) {
  const key = String(r.key || '');
  if (!/^[0-9a-f]{64}$/.test(key)) return { ok: false, msg: '주소가 올바르지 않습니다. 카카오 알림의 버튼으로 다시 열어주세요.' };
  const P = props_(), pk = 'B_' + hash_(key), raw = P.getProperty(pk);
  if (!raw) return { ok: false, msg: '만료되었거나 없는 주소입니다. 차단은 구글 시트 「사용자」 탭에서 상태를 「차단」으로 바꾸면 됩니다.' };
  const b = JSON.parse(raw);
  if (Date.now() > b.exp) { P.deleteProperty(pk); return { ok: false, msg: '버튼 유효기간(' + GUARD.BLOCK_LINK_DAYS + '일)이 지났습니다. 구글 시트 「사용자」 탭에서 상태를 바꿔주세요.' }; }
  const u = findUser_(b.empId), sh = sheet_(SHEET_USERS, USER_HEAD);
  const info = function (msg) {
    const now = findUser_(b.empId);
    return { ok: true, empId: b.empId, name: b.name, dept: b.dept, reason: b.reason, at: b.at, status: now ? now.status : '없음', msg: msg || '' };
  };
  if (r.kind === 'blockinfo') return info();
  if (!u) return { ok: false, msg: '「사용자」 탭에 이 사번이 없습니다. 시트에서 직접 확인해주세요.' };
  if (r.kind === 'block') {
    if (u.status === '차단') return info('이미 차단되어 있습니다.');
    b.prev = u.status; P.setProperty(pk, JSON.stringify(b));
    sh.getRange(u.row, 4).setValue('차단');
    CacheService.getScriptCache().remove('st_' + b.empId);
    log_('관리자차단', b.empId, b.name, b.dept, '-', '카카오 알림에서 차단 · 사유: ' + b.reason);
    return info('차단했습니다. 1분 안에 이 사람의 모든 시뮬레이터가 잠기고, 새 코드도 요청할 수 없습니다.');
  }
  if (r.kind === 'unblock') {
    if (u.status !== '차단') return info('차단 상태가 아닙니다.');
    const back = b.prev && b.prev !== '차단' ? b.prev : '승인';
    sh.getRange(u.row, 4).setValue(back);
    CacheService.getScriptCache().remove('st_' + b.empId);
    log_('차단해제', b.empId, b.name, b.dept, '-', '카카오 알림에서 해제 → ' + back);
    return info('차단을 풀었습니다(상태: ' + back + '). 이 사람은 시뮬레이터를 새로 열면 다시 이용할 수 있습니다.');
  }
  return { ok: false, msg: '알 수 없는 요청입니다.' };
}
