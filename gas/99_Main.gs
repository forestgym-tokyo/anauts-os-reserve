/**
 * ============================================================
 * A-nauts OS Reserve
 * 99_Main.gs
 * ============================================================
 */

/**
 * シフトの直接編集、削除、CSV取込は管理権限だけに許可する。
 *
 * doPost の各シフト操作から共通して呼ばれるため、ここで必ず
 * Firebase IDトークンと auth_users の権限を検証する。
 */
function requireDirectShiftEditPermission_(params) {
  return requireAuth_(
    params || {},
    ["ADMIN", "MANAGER"]
  );
}


/**
 * スタッフ登録・ログイン設定は ADMIN / MANAGER のみに許可する。
 * 旧コードで誤って requiresStaffManagementPermission_ と呼んでいる箇所も
 * 互換エイリアス経由で同じ権限チェックに統一する。
 */
function requireStaffManagementPermission_(params) {
  return requireAuth_(
    params || {},
    ["ADMIN", "MANAGER"]
  );
}

function requiresStaffManagementPermission_(params) {
  return requireStaffManagementPermission_(params);
}

/**
 * SOGA所属の一般スタッフは「自分のシフト」「9ROUND予定」「希望提出」だけを使う。
 * 画面を隠すだけでなく、対象外の管理APIもここで拒否する。
 */
function requireNonRestrictedAdminFeature_(params, allowedPermissions) {
  const auth = requireAuth_(
    params || {},
    allowedPermissions || ["ADMIN", "MANAGER", "STAFF"]
  );

  if (isRestrictedSogaStaff_(auth)) {
    throw new Error(
      "9ROUNDスタッフは、自分のシフト・9ROUND予定・希望提出だけ利用できます。"
    );
  }

  return auth;
}

function isActiveSogaDirectoryRow_(row) {
  const value = row && row.active;
  if (value === false) return false;
  const normalized = String(value == null ? "TRUE" : value).trim().toUpperCase();
  return !["FALSE", "0", "NO", "OFF"].includes(normalized);
}

function sanitizeSogaDirectoryRow_(row) {
  row = row || {};
  return {
    staff_code: row.staff_code,
    staff_name: row.staff_name,
    display_name: row.display_name,
    role: row.role,
    store_code: row.store_code,
    color: row.color,
    active: row.active
  };
}

function getStaffForSignedInUser_(params, auth) {
  if (!isRestrictedSogaStaff_(auth)) return getStaff(params);

  const response = getStaff(
    Object.assign({}, params || {}, { include_inactive: "false" })
  );

  const payload = parseAuthJsonResponse_(response);
  if (!payload || payload.ok !== true) return response;

  const data = payload.data;
  if (Array.isArray(data)) {
    return successResponse(
      data.filter(isActiveSogaDirectoryRow_).map(sanitizeSogaDirectoryRow_)
    );
  }

  const rows = data && Array.isArray(data.staff) ? data.staff : [];
  return successResponse(
    Object.assign({}, data || {}, {
      staff: rows
        .filter(isActiveSogaDirectoryRow_)
        .map(sanitizeSogaDirectoryRow_)
    })
  );
}

function filterSogaShiftRows_(rows, requestedStaffCode, auth) {
  const selfCode = String(auth && auth.staff_code || "").trim().toUpperCase();
  const requested = String(requestedStaffCode || "").trim().toUpperCase();

  if (requested && requested !== selfCode) {
    throw new Error("他のスタッフを指定してシフトを取得することはできません。");
  }

  return (Array.isArray(rows) ? rows : []).filter(function (row) {
    const storeCode = String(row && row.store_code || "").trim().toUpperCase();
    const staffCode = String(row && row.staff_code || "").trim().toUpperCase();
    return storeCode === "SOGA" && (!requested || staffCode === selfCode);
  });
}

function getStaffShiftsForSignedInUser_(params, auth) {
  let safeParams = params || {};
  let response;

  if (!isRestrictedSogaStaff_(auth)) {
    response = getStaffShifts(safeParams);
  } else {
    safeParams = Object.assign({}, safeParams, { store_code: "SOGA" });
    response = getStaffShifts(safeParams);
    const payload = parseAuthJsonResponse_(response);
    if (!payload || payload.ok !== true) return response;

    const data = payload.data;
    if (Array.isArray(data)) {
      response = successResponse(
        filterSogaShiftRows_(data, params && params.staff_code, auth)
      );
    } else {
      const rows = data && Array.isArray(data.shifts) ? data.shifts : [];
      response = successResponse(
        Object.assign({}, data || {}, {
          shifts: filterSogaShiftRows_(rows, params && params.staff_code, auth)
        })
      );
    }
  }

  return enforceStaffShiftPublication_(response, safeParams, auth);
}

function doGet(e) {
  try {
    const params =
      e && e.parameter
        ? e.parameter
        : {};

    if (
      String(params.page || "").trim() ===
      "reservation"
    ) {
      return renderReservationManagePage_(
        params
      );
    }

    /*
     * =====================================================
     * 管理者向け予約管理ページ
     * =====================================================
     */
    if (
      String(params.page || "").trim() ===
      "reservation-admin"
    ) {
      return renderAdminReservationManagePage_(
        params
      );
    }

    if (
      String(params.page || "").trim() ===
      "shift-request"
    ) {
      return renderShiftChangeRequestDecisionPage_(
        params
      );
    }

    const action =
      String(
        params.action || "health"
      ).trim();

    switch (action) {

      case "health":
        return health();

      case "getCurrentUser":
        return getCurrentUser(
          params
        );

      case "getMyShiftChangeRequests":
        return getMyShiftChangeRequests(
          params
        );

      case "getMySogaShiftRequests":
        return getMySogaShiftRequests(
          params
        );

      case "getSogaShiftBoard":
        return getSogaShiftBoard(
          params
        );

      case "getStaffShiftPublication":
        return getStaffShiftPublication(
          params
        );

      case "getStaffPresenceHours":
        requireNonRestrictedAdminFeature_(
          params,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return getStaffPresenceHours(
          params
        );

      case "getResolvedStaffPresenceHours":
        requireNonRestrictedAdminFeature_(
          params,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return getResolvedStaffPresenceHours(
          params
        );

      case "getStaff": {
        const staffAuth = requireAuth_(
          params,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return getStaffForSignedInUser_(
          params,
          staffAuth
        );
      }

      case "getStaffByCode":
        requireNonRestrictedAdminFeature_(
          params,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return getStaffByCode(
          params
        );

      case "getStaffShifts": {
        const shiftAuth = requireAuth_(
          params,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return getStaffShiftsForSignedInUser_(
          params,
          shiftAuth
        );
      }

      case "getTourReservationVersion":
        /*
         * 見学予約の新規確定だけを検知する軽量シグナル。
         * 個人情報・予約内容は返さず、既存のTOUR空き枠世代番号のみ返す。
         * 管理画面はこの値だけを短周期監視し、値が変わった時だけ予定表を再取得する。
         */
        return successResponse({
          version:
            typeof getTourWeekCacheGeneration_ === "function"
              ? getTourWeekCacheGeneration_()
              : "0"
        });

      case "getTourEnrollmentCalculation":
        requireNonRestrictedAdminFeature_(params, ["ADMIN", "MANAGER", "STAFF"]);
        return getTourEnrollmentCalculation(params);

      case "getStaffSchedule":
        requireNonRestrictedAdminFeature_(
          params,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return getStaffSchedule(
          params
        );

      case "getDailyReport": {
        const dailyReportAuth = requireNonRestrictedAdminFeature_(
          params,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return getDailyReport(
          params,
          dailyReportAuth
        );
      }

      case "generateTourQuestionnairePdf":
        requireNonRestrictedAdminFeature_(
          params,
          [
            "ADMIN",
            "MANAGER",
            "STAFF"
          ]
        );
        return generateTourQuestionnairePdfFast(
          params
        );

      case "getTourReplyHistory":
        requireNonRestrictedAdminFeature_(
          params,
          [
            "ADMIN",
            "MANAGER",
            "STAFF"
          ]
        );
        return getTourReplyHistoryV2(
          params
        );

      case "getAdminReservationManageUrl":
        requireNonRestrictedAdminFeature_(
          params,
          [
            "ADMIN",
            "MANAGER",
            "STAFF"
          ]
        );
        return getAdminReservationManageUrl(
          params
        );

      case "getTrainerSchedule":
        requireNonRestrictedAdminFeature_(
          params,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return getTrainerSchedule(
          params
        );

      case "getCalendars":
        requireAuth_(
          params,
          ["ADMIN", "MANAGER"]
        );
        return getCalendars();

      case "getMailAccounts":
        requireAuth_(
          params,
          ["ADMIN", "MANAGER"]
        );
        return getMailAccounts();

      case "getCalendarEvents":
        requireNonRestrictedAdminFeature_(
          params,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return getCalendarEvents(
          params
        );

      case "getBrands":
        return getBrands();

      case "getStores":
        return getStores();

      case "getServices":
        return getServices();

      case "getPersonalBookingEligibility":
        return getYoshimaruBookingEligibilityResponse_(
          params
        );

      case "getPublicTrainers":
        return getPublicTrainers(
          params
        );

      case "getAvailableSlots":
        if (isDietCounselingRequest_(params)) {
          return getDietCounselingAvailableSlots_(params);
        }
        return getAvailableSlotsStoreAware_(
          params
        );

      case "getAvailableSlotsRange":
        if (isDietCounselingRequest_(params)) {
          return getDietCounselingAvailableSlotsRange_(params);
        }
        return getAvailableSlotsRangeStoreAware_(
          params
        );

      case "getServiceHours":
        return getServiceHours(
          params
        );

      case "getReservation":
        return getReservation(
          params
        );
      case "getTourBookingStatus":
        return getTourBookingStatus_(params);

      case "getDietCounselingReservationStatus":
        return getDietCounselingReservationStatus_(params);

      case "getDietCounselingFormContext":
        return getDietCounselingFormContext_(params);

      case "getDietCounselingStaffSheet":
        return getDietCounselingStaffSheet_(params);

      case "getDietCounselingClientSheet":
        return getDietCounselingClientSheet_(params);

      case "getDietCounselingLinkCandidates":
        requireAuth_(params, ["ADMIN", "MANAGER"]);
        return getDietCounselingLinkCandidates_(params);

      default:
        return errorResponse(
          "指定されたactionは存在しません。",
          "ACTION_NOT_FOUND",
          {
            action: action
          }
        );
    }

  } catch (error) {

    logError(
      "doGet",
      error.message,
      {
        stack: error.stack
      }
    );

    return errorResponse(
      error.message ||
        "API実行中にエラーが発生しました。",
      "AUTH_ERROR",
      {
        message: error.message
      }
    );
  }
}


// WEB入会の閲覧・入力・完了通知。入力値や端末固有IDは進捗データに保存しない。
function webJoinTime_(ms) {
  return Utilities.formatDate(new Date(ms), "Asia/Tokyo", "yyyy/MM/dd HH:mm:ss");
}

function webJoinDelta_(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return Math.floor(s / 60) + "分" + s % 60 + "秒";
}

// 画面から届いた表示情報を制限し、メール内への改行・リンク挿入を防ぐ。
function webJoinContext_(b, now) {
  const clean = v => typeof v === "string" && /^[\p{L}\p{M}0-9 ＆&'’,.()_-]{1,80}$/u.test(v) && !/\.[A-Za-z]{2}/.test(v) ? v : "";
  const n = b.network || {};
  const ip = typeof n.ip === "string" && n.ip.length <= 45 &&
    (/^\d{1,3}(\.\d{1,3}){3}$/.test(n.ip) && n.ip.split(".").every(x=>Number(x)<=255) ||
     /^[a-fA-F0-9:]+$/.test(n.ip) && n.ip.split(":").length>=3) ? n.ip : "";
  const jp = n.country === "JP";
  const label = v => v.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[ -](shi|ku|ken|fu|to|prefecture|city)$/,"");
  const region = clean(n.region), city = clean(n.city);
  const en = "hokkaido aomori iwate miyagi akita yamagata fukushima ibaraki tochigi gunma saitama chiba tokyo kanagawa niigata toyama ishikawa fukui yamanashi nagano gifu shizuoka aichi mie shiga kyoto osaka hyogo nara wakayama tottori shimane okayama hiroshima yamaguchi tokushima kagawa ehime kochi fukuoka saga nagasaki kumamoto oita miyazaki kagoshima okinawa".split(" ");
  const ja = "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
  const pref = jp ? ja[en.indexOf(label(region))] || region : region;
  const local = {yachiyo:"八千代市",funabashi:"船橋市",sakura:"佐倉市",narashino:"習志野市",chiba:"千葉市",shiroi:"白井市",inzai:"印西市",ichikawa:"市川市",kamagaya:"鎌ケ谷市",kashiwa:"柏市",matsudo:"松戸市",narita:"成田市",yotsukaido:"四街道市",urayasu:"浦安市",ichihara:"市原市"};
  const place = pref === "千葉県" && Object.prototype.hasOwnProperty.call(local,label(city)) ? local[label(city)] : city;
  const isp = clean(n.isp);
  const carrier = /ntt[ ,_-]*docomo/i.test(isp) ? "NTTドコモ" : /softbank/i.test(isp) ? "ソフトバンク" : isp;
  const status = {timeout:"照会時間切れ",early:"照会前に操作・画面移動",empty:"照会結果なし",error:"通信制限またはエラー",ok:"情報なし"};
  const stamp = v => Number.isSafeInteger(v) && v > 1577836800000 && v <= now+300000 ? v : 0;
  return {
    device:clean(b.device),browser:clean(b.browser),ip:ip,region:pref,city:place,
    isp:carrier || (/^\d{1,10}$/.test(n.asn) ? "事業者名不明（AS" + n.asn + "）" : ""),
    reason:Object.prototype.hasOwnProperty.call(status,b.lookup) ? status[b.lookup] : "旧画面・未取得",
    first:stamp(b.first),today:Number.isSafeInteger(b.today) && b.today>0 && b.today<=b.views ? b.today : 0,
    lower:b.lowerBound===true,shown:stamp(b.opened)
  };
}

function webJoinSend_(event, row, at, notes) {
  const x = row.details || {};
  const missing = "不明（" + (x.reason || "更新前の記録") + "）";
  const text = [
    "八千代緑が丘店　WEB入会（" + row.channel + "版）",
    event + "　" + webJoinTime_(at) + "（日本時間）",
    "閲覧日時：" + webJoinTime_(row.open),
    "流入経路：" + row.channel + "（フォーム別）",
    "推定都道府県：" + (x.region || missing),
    "推定市区町村：" + (x.city || missing),
    "IPアドレス：" + (x.ip || missing),
    "通信事業者：" + (x.isp || missing),
    "使用端末：" + (x.device || "不明（端末判別不可）"),
    "ブラウザ：" + (x.browser || "不明（ブラウザ判別不可）"),
    "同一ブラウザでの閲覧：" + (x.today ? "本日" + (x.lower ? "少なくとも" : "") + x.today + "回目" : "不明（履歴なし）"),
    "初回閲覧：" + (x.first ? webJoinTime_(x.first) : row.count ? "不明（旧版に記録なし）" : "不明（履歴なし）"),
    "同一ブラウザの累計閲覧：" + (row.count ? row.count + "回" : "不明"),
    "前回閲覧：" + (row.prev ? webJoinTime_(row.prev) : row.count === 1 ? "初回" : "不明"),
    "※地域と通信事業者は回線からの推定です。現在地や契約先と異なる場合があります。",
    row.start ? "入力開始：" + webJoinTime_(row.start) : "",
    notes, "受付記号：" + row.id.slice(0, 8)
  ].filter(Boolean).join("\n");
  GmailApp.sendEmail(TFG_SETTLEMENT_CONFIG.ADMIN_EMAIL,
    "【Forest Gym】WEB入会" + event + "（" + row.channel + "）｜" + webJoinTime_(at),
    text, {name:"The Forest Gym"});
}

// 実行者（所有者）のロックを使用し、シフト処理とは分離。既存の毎分・日次送信上限を共有。
function webJoinQuota_(props, cache, at) {
  const minute = "webJoinMinute:" + Math.floor(at / 60000);
  const n = Number(cache.get(minute) || 0);
  const day = Utilities.formatDate(new Date(at),"Asia/Tokyo","yyyyMMdd");
  const daily = JSON.parse(props.getProperty("webJoinCount") || "{}");
  const total = daily.day === day ? daily.total : 0;
  if (n >= 20 || total >= 150) return false;
  props.setProperty("webJoinCount", JSON.stringify({day:day,total:total+1}));
  cache.put(minute,String(n+1),120);
  return true;
}

function notifyWebJoinView_(b) {
  const now = Date.now(), ev = b.stage || "view", id = b.journey || b.viewId;
  const validId = x => typeof x === "string" && /^[a-f0-9]{32}$/.test(x);
  if (!["HP","LINE"].includes(b.channel) || !validId(b.viewId) || !validId(id) ||
      !["view","start","activity","handoff"].includes(ev)) return tfgSettlementJson_({ok:false});
  const lock = LockService.getUserLock();
  if (!lock.tryLock(2500)) return tfgSettlementJson_({ok:false});
  let send = false, row;
  try {
    const props = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
    const key = "joinFlow:" + id, view = "webJoin:" + b.viewId;
    const prev = Number.isSafeInteger(b.previous) && b.previous > 1577836800000 && b.previous <= now + 300000 ? b.previous : 0;
    const age = Number.isSafeInteger(b.elapsed) && b.elapsed >= 0 && b.elapsed <= 86400000 ? b.elapsed : 0;
    const details = webJoinContext_(b,now);
    const info = {id:id, channel:b.channel, open:details.shown || now-age, prev:prev,details:details,
      count:Number.isSafeInteger(b.views) && b.views > 0 && b.views <= 10000000 ? b.views : 0};
    row = JSON.parse(props.getProperty(key) || "null");
    if (ev === "view") {
      if (cache.get(view) || !webJoinQuota_(props,cache,now)) return tfgSettlementJson_({ok:true,notified:false});
      cache.put(view, "1", 1800);
      row = info;
      send = true;
    } else {
      if (row && (row.channel !== b.channel || row.confirmed)) return tfgSettlementJson_({ok:true});
      if (!row) {
        if (ev === "activity" || !webJoinQuota_(props,cache,now)) return tfgSettlementJson_({ok:true,notified:false});
        row = Object.assign(info,{start:now});
        send = true;
      }
      if (row.idle && ev !== "handoff") row.idle = false;
      row.last = now;
      if (ev === "handoff") row.handoff = now;
      props.setProperty(key,JSON.stringify(row));
    }
  } finally { lock.releaseLock(); }
  if (send) webJoinSend_(ev === "view" ? "画面が開かれました" : "・入力開始", row, now,
    ev === "view" ? "再読み込みやスタッフによる確認も含みます。" : "表示から入力開始まで：" + webJoinDelta_(row.start-row.open));
  return tfgSettlementJson_({ok:true,notified:send});
}

// 入会受付の自社控えと、自社送信済みの手続き完了メールだけを照合する。
// 申込ごとの記号、割当番号、宛先が一致した場合のみ完了扱い。決済成功とは区別する。
function webJoinReceipts_(since) {
  const admin = TFG_SETTLEMENT_CONFIG.ADMIN_EMAIL.toLowerCase();
  const records = Object.create(null), done = [];
  const query = 'in:sent from:me after:' + Math.floor((since-300000)/1000) +
    ' {subject:"新規入会フォーム入力通知" subject:"ご入会手続き完了のお知らせ"}';
  GmailApp.search(query,0,100).forEach(t => t.getMessages().forEach(m => {
    const at = m.getDate().getTime(), subject = m.getSubject();
    const addr = s => (s.match(/<([^<>]+)>/) || [null,s])[1].trim().toLowerCase();
    if (at < since-300000 || addr(m.getFrom()) !== admin || m.isDraft()) return;
    const body = m.getPlainBody().replace(/\r/g,"");
    if (subject === "【The Forest Gym】新規入会フォーム入力通知" && addr(m.getTo()) === admin) {
      const token = body.match(/■決済URL\s+https:\/\/getsugaku-panda\.jp\/subscription\/apply\/\d+#tfg_attribution=([^\s]+)/);
      const no = body.match(/■割当会員番号\s+(\d+)\s/);
      const email = body.match(/■メールアドレス\s+([^\s]+@[^\s]+)/);
      if (!token || !no || !email) return;
      try {
        const id = JSON.parse(decodeURIComponent(token[1])).joinReceipt;
        if (/^[0-9a-f]{32}$/.test(id)) records[id] = {at:at,no:no[1],email:email[1].toLowerCase()};
      } catch (_) {}
    } else if (subject === "【The Forest Gym】ご入会手続き完了のお知らせ" && body.includes("WEBにてご入会")) {
      const no = body.match(/■\s*会員ID\s*[A-Za-z]+(\d+)\b/);
      if (no) done.push({at:at,no:no[1],email:addr(m.getTo())});
    }
  }));
  Object.keys(records).forEach(id => {
    const r = records[id];
    const matches = done.filter(x => x.at >= r.at && x.no === r.no && x.email === r.email);
    records[id] = {at:r.at, end:matches.length ? Math.min.apply(null,matches.map(x=>x.at)) : 0};
  });
  return records;
}

// 5分おき。ブラウザが閉じても判定し、照合用の一時記録は最長7日で破棄。
function checkWebJoinProgress() {
  const props = PropertiesService.getScriptProperties(), now = Date.now();
  const keys = props.getKeys().filter(k => /^joinFlow:[a-f0-9]{32}$/.test(k));
  if (!keys.length) return;
  const rows = keys.map(k => JSON.parse(props.getProperty(k) || "null")).filter(Boolean);
  if (!rows.length) return;
  const due = rows.filter(r => !r.done && (r.handoff || r.confirmed || now-r.last >= 1800000));
  const receipts = due.length ? webJoinReceipts_(Math.min.apply(null,due.map(r=>r.start))) : {};
  rows.forEach(old => {
    const key = "joinFlow:" + old.id, lock = LockService.getUserLock();
    if (!lock.tryLock(1200)) return;
    let event, notes, at, row;
    try {
      row = JSON.parse(props.getProperty(key) || "null");
      if (!row || row.last !== old.last) return;
      const rec = receipts[row.id];
      if (row.done || now-row.start > 604800000 || (row.idle && !rec && now-row.last > 86400000)) {
        props.deleteProperty(key);
        return;
      }
      if (rec && rec.at >= row.start-300000) {
        row.confirmed = rec.at;
        if (rec.end && rec.end >= row.start) {
          event = "・手続き完了メール送信済み";
          at = rec.end;
          notes = "入力開始から完了メール送信まで：" + webJoinDelta_(at-row.start) +
            "\n表示から完了メール送信まで：" + webJoinDelta_(at-row.open) +
            "\n入力開始から会員登録まで：" + webJoinDelta_(rec.at-row.start) +
            "\nスタッフの処理待ち時間を含みます。決済日時は未確認です。";
        }
      } else if (!row.idle && !row.confirmed && now-row.last >= 1800000) {
        event = row.handoff ? "・決済画面遷移後の受付未確認" : "・入力途中の離脱（推定）";
        at = now;
        notes = "最終操作の検知：" + webJoinTime_(row.last) + "\n30分以上、操作と会員登録の確認がありません。再開の可能性があります。";
      }
      if (event && webJoinQuota_(props,CacheService.getScriptCache(),now)) {
        if (row.confirmed) row.done = true;
        else row.idle = true;
      } else event = "";
      if (row.confirmed || event) props.setProperty(key,JSON.stringify(row));
    } finally { lock.releaseLock(); }
    if (event) {
      try { webJoinSend_(event,row,at,notes); }
      catch(err) {
        if (props.getProperty(key) === JSON.stringify(row)) {
          row.done = false;
          row.idle = false;
          props.setProperty(key,JSON.stringify(row));
        }
        throw err;
      }
    }
  });
}

function doPost(e) {
  try {
    let body = {};

    if (
      e &&
      e.postData &&
      e.postData.contents
    ) {
      body = JSON.parse(
        e.postData.contents
      );
    }

    const action =
      String(
        body.action || ""
      ).trim();

    switch (action) {

      /*
       * =====================================================
       * The Forest Gym 精算承認
       * 管理側作成のみ認証必須。会員側はワンタイムURL＋会員番号＋登録メールで照合。
       * =====================================================
       */
      case "tourNotice":
        return notifyTourNotice_(body);
      case "webJoinView":
        return notifyWebJoinView_(body);

      case "getTfgSettlementMember":
        requireAuth_(body, ["ADMIN", "MANAGER"]);
        return getTfgSettlementMember_(body);

      case "createTfgSettlement":
        requireAuth_(body, ["ADMIN", "MANAGER"]);
        return createTfgSettlement_(body);

      case "sendTfgSettlementApproval":
        requireAuth_(body, ["ADMIN", "MANAGER"]);
        return sendTfgSettlementApproval_(body);

      case "getTfgSettlement":
        return getTfgSettlement_(body);

      case "approveTfgSettlement":
        return approveTfgSettlement_(body);

      case "deferTfgSettlement":
        return deferTfgSettlement_(body);

      case "sendMpgMemberNumberReminder":
        return sendMpgMemberNumberReminder_(
          body
        );

      case "verifyMpgSuspensionMember":
        return verifyMpgSuspensionMember_(
          body
        );

      case "submitMpgSuspension":
        return submitMpgSuspension_(
          body
        );

      case "createReservation": {
        if (isDietCounselingRequest_(body)) {
          return createDietCounselingReservation_(body);
        }
        return createReservationStoreAware_(
          body
        );
      }

      case "submitDietCounselingResponse":
        return submitDietCounselingResponse_(body);

      case "issueDietCounselingClientView":
        return issueDietCounselingClientViewForAdmin_(body);

      case "sendDietCounselingLinksBulk":
        requireAuth_(body, ["ADMIN", "MANAGER"]);
        return sendDietCounselingLinksBulk_(body);

      case "updateReservation":
        return invalidateStoreAwareAfterMutation_(
          updateReservation(body),
          false,
          body
        );

      case "reassignReservationStaff":
        return invalidateStoreAwareAfterMutation_(
          reassignReservationStaff(body),
          false,
          body
        );

      case "reassignInvalidReservations":
        return invalidateStoreAwareAfterMutation_(
          reassignInvalidReservations(body),
          false,
          body
        );

      /*
       * =====================================================
       * 担当者都合による予約変更・キャンセル依頼メール
       * 管理画面からのみ使用
       * =====================================================
       */
      case "sendReservationRescheduleRequest":
        requireNonRestrictedAdminFeature_(
          body,
          [
            "ADMIN",
            "MANAGER",
            "STAFF"
          ]
        );
        return sendReservationRescheduleRequest(
          body
        );

      case "cancelReservation":
        return invalidateStoreAwareAfterMutation_(
          cancelReservation(body),
          false,
          body
        );

      case "restoreConsumedReservation":
        return invalidateStoreAwareAfterMutation_(
          restoreConsumedReservation(body),
          false,
          body
        );

      case "createShiftChangeRequest": {
        const shiftRequestAuth = requireAuth_(
          body,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        if (isRestrictedSogaStaff_(shiftRequestAuth)) {
          body.staff_code = shiftRequestAuth.staff_code;
          body.store_code = "SOGA";
        }
        return createShiftChangeRequest(
          body
        );
      }

      case "saveMySogaShiftRequests":
        return saveMySogaShiftRequests(
          body
        );

      case "saveSogaShiftAssignments":
        return invalidateStoreAwareAfterMutation_(
          saveSogaShiftAssignments(body),
          false,
          body
        );

      case "importSogaShiftRequests":
        return importSogaShiftRequests(
          body
        );

      case "publishStaffShiftMonth":
        return publishStaffShiftMonth(
          body
        );

      case "provisionStaffLogin":
        return provisionStaffLogin(
          body
        );

      case "saveStaffPresenceWeekdays":
        return invalidateStoreAwareAfterMutation_(
          saveStaffPresenceWeekdays(body),
          false,
          body
        );

      case "saveStaffPresenceSpecial":
        return invalidateStoreAwareAfterMutation_(
          saveStaffPresenceSpecial(body),
          false,
          body
        );

      case "deleteStaffPresenceSpecial":
        return invalidateStoreAwareAfterMutation_(
          deleteStaffPresenceSpecial(body),
          false,
          body
        );

      case "saveStaff":
        requireStaffManagementPermission_(
          body
        );
        return invalidateStoreAwareAfterMutation_(
          saveStaff(body),
          true,
          body
        );

      case "setStaffActive":
        requireStaffManagementPermission_(
          body
        );
        return invalidateStoreAwareAfterMutation_(
          setStaffActive(body),
          true,
          body
        );

      case "saveService":
        requireServiceManagementPermission_(
          body
        );
        return invalidateStoreAwareAfterMutation_(
          saveService(body),
          true,
          body
        );

      case "setServiceActive":
        requireServiceManagementPermission_(
          body
        );
        return invalidateStoreAwareAfterMutation_(
          setServiceActive(body),
          true,
          body
        );

      case "generateKawakamiMpgShifts":
        requireDirectShiftEditPermission_(
          body
        );
        return generateKawakamiMpgShifts(
          body
        );

      case "saveStaffShift":
        requireDirectShiftEditPermission_(
          body
        );
        return invalidateStoreAwareAfterMutation_(
          saveStaffShift(body),
          false,
          body
        );

      case "deleteStaffShift":
        requireDirectShiftEditPermission_(
          body
        );
        return invalidateStoreAwareAfterMutation_(
          deleteStaffShift(body),
          false,
          body
        );

      case "previewStaffShiftImport":
        requireDirectShiftEditPermission_(
          body
        );
        return previewStaffShiftImport(
          body
        );

      case "importStaffShifts":
        requireDirectShiftEditPermission_(
          body
        );
        return invalidateStoreAwareAfterMutation_(
          importStaffShifts(body),
          false,
          body
        );

      case "saveServiceHour":
        requireServiceManagementPermission_(
          body
        );
        return invalidateStoreAwareAfterMutation_(
          saveServiceHour(body),
          false,
          body
        );

      case "deleteServiceHour":
        requireServiceManagementPermission_(
          body
        );
        return invalidateStoreAwareAfterMutation_(
          deleteServiceHour(body),
          false,
          body
        );

      case "saveDailyReport": {
        const dailyReportSaveAuth = requireNonRestrictedAdminFeature_(
          body,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return saveDailyReport(
          body,
          dailyReportSaveAuth
        );
      }

      case "submitDailyReport": {
        const dailyReportSubmitAuth = requireNonRestrictedAdminFeature_(
          body,
          ["ADMIN", "MANAGER", "STAFF"]
        );
        return submitDailyReport(
          body,
          dailyReportSubmitAuth
        );
      }

      /*
       * =====================================================
       * 見学同時入会
       * =====================================================
       */
      case "createTourEnrollmentDraftFromForm":
      case "createTourEnrollmentCalculationDraft": {
        const tourEnrollmentAuth = requireNonRestrictedAdminFeature_(body, ["ADMIN", "MANAGER", "STAFF"]);
        const fromForm = action === "createTourEnrollmentDraftFromForm";
        return withTfgMemberNumberLock_(() => createTourEnrollmentCalculationDraft(body, tourEnrollmentAuth, fromForm));
      }

      case "createTourSameDayEnrollment":
        requireNonRestrictedAdminFeature_(
          body,
          [
            "ADMIN",
            "MANAGER",
            "STAFF"
          ]
        );
        return withTfgMemberNumberLock_(() => createTourSameDayEnrollment(body));

      case "updateTourCustomerAddress":
        requireNonRestrictedAdminFeature_(
          body,
          [
            "ADMIN",
            "MANAGER",
            "STAFF"
          ]
        );

        return updateTourCustomerAddress(
          body
        );

      case "sendTourCustomerReply":
        requireNonRestrictedAdminFeature_(
          body,
          [
            "ADMIN",
            "MANAGER",
            "STAFF"
          ]
        );
        return sendTourCustomerReply(
          body
        );

      case "sendTourCustomerReplyV2": {
        const tourReplyAuth = requireNonRestrictedAdminFeature_(
          body,
          [
            "ADMIN",
            "MANAGER",
            "STAFF"
          ]
        );
        return sendTourCustomerReplyV2(
          body,
          tourReplyAuth
        );
      }

      case "setTourInquiryStatus":
        requireNonRestrictedAdminFeature_(
          body,
          [
            "ADMIN",
            "MANAGER",
            "STAFF"
          ]
        );
        return setTourInquiryStatus(
          body
        );

      default:
        return errorResponse(
          "指定されたactionは存在しません。",
          "ACTION_NOT_FOUND",
          {
            action: action
          }
        );
    }

  } catch (error) {

    logError(
      "doPost",
      error.message,
      {
        stack: error.stack
      }
    );

    return errorResponse(
      error.message ||
        "POST API実行中にエラーが発生しました。",
      "AUTH_ERROR",
      {
        message: error.message
      }
    );
  }
}


function health() {
  return successResponse({
    appName:
      APP_CONFIG.APP_NAME,

    version:
      APP_CONFIG.VERSION,

    timezone:
      APP_CONFIG.TIMEZONE
  });
}

// 見学予約の通知は入会進捗や予約台帳に保存しない。
function notifyTourNotice_(b) {
  if (typeof b.viewId !== "string" || !/^[a-f0-9]{32}$/.test(b.viewId) ||
      !["view","start"].includes(b.stage)) return tfgSettlementJson_({ok:false});
  const now = Date.now(), start = b.stage === "start";
  const elapsed = Number.isSafeInteger(b.elapsed) && b.elapsed >= 0 && b.elapsed <= 86400000 ? b.elapsed : 0;
  const opened = Number.isSafeInteger(b.opened) && Math.abs(now-b.opened-elapsed)<300000 ? b.opened : now-elapsed;
  const key = "tourNotice:" + b.stage + ":" + b.viewId;
  const lock = LockService.getUserLock();
  if (!lock.tryLock(2500)) return tfgSettlementJson_({ok:false});
  try {
    const cache = CacheService.getScriptCache();
    if (cache.get(key) || !webJoinQuota_(PropertiesService.getScriptProperties(),cache,now))
      return tfgSettlementJson_({ok:true,notified:false});
    cache.put(key,"1",21600);
  } finally { lock.releaseLock(); }
  const event = start ? "・入力開始" : "画面が開かれました";
  const at = webJoinTime_(opened + (start ? elapsed : 0));
  GmailApp.sendEmail(TFG_SETTLEMENT_CONFIG.ADMIN_EMAIL,
    "【Forest Gym】見学予約" + event + "｜" + at,
    ["八千代緑が丘店　見学予約", "閲覧日時：" + webJoinTime_(opened) + "（日本時間）",
     start ? "入力開始：" + at + "\n表示から入力開始まで：" + webJoinDelta_(elapsed) : "再読み込みやスタッフによる確認も含みます。",
     "受付記号：" + b.viewId.slice(0,8)].join("\n"), {name:"The Forest Gym"});
  return tfgSettlementJson_({ok:true,notified:true});
}

