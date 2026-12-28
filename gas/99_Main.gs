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


function notifyWebJoinView_(body) {
  const channel = body.channel;
  if ((channel !== "HP" && channel !== "LINE") ||
      typeof body.viewId !== "string" || !/^[a-f0-9]{32}$/.test(body.viewId))
    return tfgSettlementJson_({ok:false});
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(2500)) return tfgSettlementJson_({ok:false});
  try {
    const cache = CacheService.getScriptCache();
    const key = "webJoin:" + body.viewId;
    const minute = "webJoinMinute:" + Math.floor(Date.now()/60000);
    const count = Number(cache.get(minute) || 0);
    const props = PropertiesService.getScriptProperties();
    const day = Utilities.formatDate(new Date(),"Asia/Tokyo","yyyyMMdd");
    const daily = JSON.parse(props.getProperty("webJoinCount") || "{}");
    const total = daily.day === day ? daily.total : 0;
    if (cache.get(key) || count >= 20 || total >= 150)
      return tfgSettlementJson_({ok:true,notified:false});
    props.setProperty("webJoinCount",JSON.stringify({day:day,total:total+1}));
    cache.put(key,"1",600);
    cache.put(minute,String(count+1),120);
  } finally { lock.releaseLock(); }
  const time = Utilities.formatDate(new Date(),"Asia/Tokyo","yyyy/MM/dd HH:mm:ss");
  GmailApp.sendEmail(TFG_SETTLEMENT_CONFIG.ADMIN_EMAIL,
    "【Forest Gym】WEB入会画面が開かれました（" + channel + "）｜" + time,
    "八千代緑が丘店のWEB入会フォームが表示されました。\n画面：" + channel + "版\n検知日時（日本時間）：" + time +
    "\n\n入会完了前の表示通知です。再読み込みやスタッフによる確認も含まれます。",
    {name:"The Forest Gym"});
  return tfgSettlementJson_({ok:true,notified:true});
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
