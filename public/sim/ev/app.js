/* PRAS-EV v2.17 — 전기차 요금설계 및 매출영향 분석 시뮬레이터
   - 전력량요금만 산정
   - 2025년 사용량 × 2026년 전기자동차 충전전력요금(전국 동일 단가)
   - 분석 지역: 제주 / 육지
     · 제주 시간대: 경부하 22~08, 중간부하 08~16, 최대부하 16~22
     · 육지 시간대: 2026.4.16 개편(전기차 충전전력·산업용(을))
       여름·봄가을 경부하 22~08, 중간부하 08~15·21~22, 최대부하 15~21
       겨울 경부하 22~08, 중간부하 08~09·12~16·19~22, 최대부하 09~12·16~19
     · 토요일 최대부하 → 중간부하, 일요일·공휴일 전 시간 경부하(공통)
   - SMP: 제주는 data/smp_jeju_2025.js, 육지는 data/smp_inland_2025.js
   - 사용량: data/ev_usage_2025.js의 records. region 값이 없으면 제주로 본다.
     육지 사용량은 같은 형식의 레코드에 region:"inland"를 붙여 추가하면 자동 계산된다.
   - 요금제 4구분(v2.16): 자가소비용 저압·고압, 충전사업자용 저압·고압(선택Ⅰ~Ⅳ)
     레코드에 segment("self_low"|"self_high"|"svc_low"|"svc_high")가 있으면 그대로 쓰고,
     없으면(현재 완속·급속 합계 자료) 완속→저압, 급속→고압으로 보고 1단계 임시 비율로 자가소비용·충전사업자용에 나눈다.
   - 기본요금(원/kW): 자가소비용·충전사업자용 저압 2,390, 고압 2,580(선택 간 동일)
*/

const RATE_TABLES = {
  self_low: {
    label: "자가소비용 · 저압",
    group: "자가소비용",
    voltage: "저압",
    season: {
      summer: { off: 84.3, mid: 172.0, peak: 259.2 },
      springfall: { off: 85.4, mid: 97.2, peak: 102.1 },
      winter: { off: 107.4, mid: 154.9, peak: 217.5 }
    }
  },
  self_high: {
    label: "자가소비용 · 고압",
    group: "자가소비용",
    voltage: "고압",
    season: {
      summer: { off: 79.2, mid: 137.4, peak: 190.4 },
      springfall: { off: 80.2, mid: 91.0, peak: 94.9 },
      winter: { off: 96.6, mid: 127.7, peak: 165.5 }
    }
  },
  service_low_1: {
    label: "충전서비스 제공사업자용 · 저압 선택Ⅰ",
    group: "충전서비스 제공사업자용",
    voltage: "저압",
    season: {
      summer: { off: 95.9, mid: 162.2, peak: 203.5 },
      springfall: { off: 85.4, mid: 97.2, peak: 102.1 },
      winter: { off: 110.6, mid: 143.1, peak: 172.0 }
    }
  },
  service_low_2: {
    label: "충전서비스 제공사업자용 · 저압 선택Ⅱ",
    group: "충전서비스 제공사업자용",
    voltage: "저압",
    season: {
      summer: { off: 83.1, mid: 140.0, peak: 270.8 },
      springfall: { off: 85.4, mid: 97.2, peak: 102.1 },
      winter: { off: 105.8, mid: 126.7, peak: 227.0 }
    }
  },
  service_low_3: {
    label: "충전서비스 제공사업자용 · 저압 선택Ⅲ",
    group: "충전서비스 제공사업자용",
    voltage: "저압",
    season: {
      summer: { off: 90.1, mid: 138.6, peak: 236.0 },
      springfall: { off: 85.4, mid: 97.2, peak: 102.1 },
      winter: { off: 115.5, mid: 125.4, peak: 198.4 }
    }
  },
  service_low_4: {
    label: "충전서비스 제공사업자용 · 저압 선택Ⅳ(전체시간)",
    group: "충전서비스 제공사업자용",
    voltage: "저압",
    season: {
      summer: { off: 172.0, mid: 172.0, peak: 172.0 },
      springfall: { off: 97.2, mid: 97.2, peak: 97.2 },
      winter: { off: 154.9, mid: 154.9, peak: 154.9 }
    }
  },
  service_high_1: {
    label: "충전서비스 제공사업자용 · 고압 선택Ⅰ",
    group: "충전서비스 제공사업자용",
    voltage: "고압",
    season: {
      summer: { off: 89.8, mid: 129.9, peak: 151.2 },
      springfall: { off: 80.2, mid: 91.0, peak: 94.9 },
      winter: { off: 99.4, mid: 118.4, peak: 132.4 }
    }
  },
  service_high_2: {
    label: "충전서비스 제공사업자용 · 고압 선택Ⅱ",
    group: "충전서비스 제공사업자용",
    voltage: "고압",
    season: {
      summer: { off: 78.2, mid: 113.0, peak: 198.6 },
      springfall: { off: 80.2, mid: 91.0, peak: 94.9 },
      winter: { off: 95.2, mid: 105.5, peak: 172.4 }
    }
  },
  service_high_3: {
    label: "충전서비스 제공사업자용 · 고압 선택Ⅲ",
    group: "충전서비스 제공사업자용",
    voltage: "고압",
    season: {
      summer: { off: 84.5, mid: 111.9, peak: 174.0 },
      springfall: { off: 80.2, mid: 91.0, peak: 94.9 },
      winter: { off: 103.6, mid: 104.5, peak: 151.6 }
    }
  },
  service_high_4: {
    label: "충전서비스 제공사업자용 · 고압 선택Ⅳ(전체시간)",
    group: "충전서비스 제공사업자용",
    voltage: "고압",
    season: {
      summer: { off: 137.4, mid: 137.4, peak: 137.4 },
      springfall: { off: 91.0, mid: 91.0, peak: 91.0 },
      winter: { off: 127.7, mid: 127.7, peak: 127.7 }
    }
  }
};

const PERIOD_LABEL = { off: "경부하", mid: "중간부하", peak: "최대부하" };
const BASIC_RATE = { low: 2390, high: 2580 }; // 원/kW·월, 2026.4.16 전기자동차 충전전력요금
const SEGMENTS = {
  self_low: { label: "자가소비용 · 저압", short: "자가 저압", group: "self", volt: "low", source: "slow" },
  self_high: { label: "자가소비용 · 고압", short: "자가 고압", group: "self", volt: "high", source: "fast" },
  svc_low: { label: "충전사업자용 · 저압", short: "사업자 저압", group: "svc", volt: "low", source: "slow" },
  svc_high: { label: "충전사업자용 · 고압", short: "사업자 고압", group: "svc", volt: "high", source: "fast" }
};
const SEG_KEYS = Object.keys(SEGMENTS);
const OPT_LABEL = { 1: "선택Ⅰ", 2: "선택Ⅱ", 3: "선택Ⅲ", 4: "선택Ⅳ(전체시간)" };
const SHIFT_IDS = { self_low: "shiftSelfLow", self_high: "shiftSelfHigh", svc_low: "shiftSvcLow", svc_high: "shiftSvcHigh" };
const REGION_LABEL = { jeju: "제주", inland: "육지" };
const SEASON_LABEL = { summer: "여름(6~8월)", springfall: "봄·가을(3~5·9~10월)", winter: "겨울(11~2월)" };
const P = ["off", "mid", "peak"];
// 시간대 구분(평일). 인덱스 = 시각(0=00~01시)
const JEJU_BANDS = (() => { const a = []; for (let h = 0; h < 24; h += 1) a.push(h >= 22 || h < 8 ? "off" : h < 16 ? "mid" : "peak"); return a; })();
const BANDS = {
  jeju: { summer: JEJU_BANDS, springfall: JEJU_BANDS, winter: JEJU_BANDS },
  inland: {
    summer:     [0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,2,2,2,2,2,2,1,0,0].map((v) => P[v]),
    springfall: [0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,2,2,2,2,2,2,1,0,0].map((v) => P[v]),
    winter:     [0,0,0,0,0,0,0,0,1,2,2,2,1,1,1,1,2,2,2,1,1,1,0,0].map((v) => P[v])
  }
};
const FILTER_LABEL = { all: "전체", self: "자가소비용 전체", svc: "충전사업자용 전체", self_low: "자가소비용 · 저압", self_high: "자가소비용 · 고압", svc_low: "충전사업자용 · 저압", svc_high: "충전사업자용 · 고압" };
let REAL_SEGMENTS = false;
let MAP_KEY = "";

const $ = (id) => document.getElementById(id);
let hourlyChart = null;
let monthlyChart = null;
let lastResult = null;
let lastNeutralInfo = null;
const rawCurrentAvgCache = new Map();
const smpByRegion = { jeju: new Map(), inland: new Map() };
let ALL_RECORDS = [];

function init() {
  if (!window.EV_USAGE_DATA || !Array.isArray(window.EV_USAGE_DATA.records)) {
    document.body.innerHTML = "<main class='card' style='margin:20px'>사용량 데이터가 로드되지 않았습니다. data/ev_usage_2025.js 파일을 확인하십시오.</main>";
    return;
  }
  if (!window.JEJU_SMP_2025 || !Array.isArray(window.JEJU_SMP_2025.records)) {
    document.body.innerHTML = "<main class='card' style='margin:20px'>제주 SMP 데이터가 로드되지 않았습니다. data/smp_jeju_2025.js 파일을 확인하십시오.</main>";
    return;
  }
  REAL_SEGMENTS = window.EV_USAGE_DATA.records.some((rec) => SEGMENTS[rec.segment]);
  buildSmpIndex();
  buildRateCards();
  buildLevelTable();
  populateSelects();
  rebuildRecords(true);
  bindEvents();
  bindSteps();
  updateVisibility();
  update();
}

function buildSmpIndex() {
  const load = (src, map) => {
    map.clear();
    if (!src || !Array.isArray(src.records)) return;
    src.records.forEach((rec) => {
      if (!rec || !rec.date_key || !Array.isArray(rec.hours) || rec.hours.length < 24) return;
      map.set(String(rec.date_key), rec.hours.map((v) => Number(v)));
    });
  };
  load(window.JEJU_SMP_2025, smpByRegion.jeju);
  load(window.INLAND_SMP_2025, smpByRegion.inland);
}

function smpRate(region, dateKey, hour) {
  const hours = (smpByRegion[region] || smpByRegion.jeju).get(String(dateKey));
  if (!hours || hour < 0 || hour >= 24) return null;
  const value = Number(hours[hour]);
  return Number.isFinite(value) ? value : null;
}

function populateSelects() {
  const tariffOptions = Object.entries(RATE_TABLES)
    .map(([key, item]) => `<option value="${key}">${item.label}</option>`)
    .join("");
  void tariffOptions;

  let hourOptions = "";
  for (let h = 0; h <= 24; h += 1) {
    const txt = String(h).padStart(2, "0") + ":00";
    hourOptions += `<option value="${h}">${txt}</option>`;
  }
  $("discountStart").innerHTML = hourOptions;
  $("discountEnd").innerHTML = hourOptions;
  $("discountStart").value = "10";
  $("discountEnd").value = "16";
}

const PAIRED_CONTROLS = [
  { rangeId: "currentTariffAdjPct", numberId: "currentTariffAdjPctNumber", digits: 1, dynamicMax: true },
  { rangeId: "discountPct", numberId: "discountPctNumber", digits: 1 },
  { rangeId: "nonDiscountAdj", numberId: "nonDiscountAdjNumber", digits: 1, dynamicMax: true },
  { rangeId: "participation", numberId: "participationNumber", digits: 0 },
  { rangeId: "shiftSelfLow", numberId: "shiftSelfLowNumber", digits: 0 },
  { rangeId: "shiftSelfHigh", numberId: "shiftSelfHighNumber", digits: 0 },
  { rangeId: "shiftSvcLow", numberId: "shiftSvcLowNumber", digits: 0 },
  { rangeId: "shiftSvcHigh", numberId: "shiftSvcHighNumber", digits: 0 }
];

function bindEvents() {
  PAIRED_CONTROLS.forEach(bindPairedControl);

  document.querySelectorAll("input:not([data-paired]),select").forEach((el) => {
    const refresh = () => {
      updateVisibility();
      update();
    };
    el.addEventListener("input", refresh);
    el.addEventListener("change", refresh);
  });

  $("neutralizeBtn").addEventListener("click", setRevenueNeutralAdjustment);
  $("neutralFixedBtn").addEventListener("click", applyRevenueNeutralFixedPrice);
  $("downloadCsv").addEventListener("click", downloadHourlyCsv);
  $("downloadXlsx").addEventListener("click", downloadXlsx);
  syncOutputs();
}

function bindPairedControl(config) {
  const range = $(config.rangeId);
  const number = $(config.numberId);
  const min = Number(range.min);

  const refresh = () => {
    updateVisibility();
    update();
  };

  const ensureDynamicMax = (value) => {
    if (!config.dynamicMax || !Number.isFinite(value)) return;
    const currentMax = Number(range.max || 0);
    if (value <= currentMax) return;
    const block = value <= 500 ? 50 : value <= 2000 ? 100 : 500;
    range.max = String(Math.ceil(value / block) * block);
  };

  range.addEventListener("input", () => {
    number.value = formatPairedValue(range.value, config.digits);
    refresh();
  });
  range.addEventListener("change", () => {
    number.value = formatPairedValue(range.value, config.digits);
    refresh();
  });

  const applyNumber = () => {
    if (number.value === "" || !Number.isFinite(Number(number.value))) return;
    let value = Math.max(min, Number(number.value));
    const explicitMax = number.hasAttribute("max") ? Number(number.max) : null;
    if (Number.isFinite(explicitMax)) value = Math.min(explicitMax, value);
    ensureDynamicMax(value);
    if (!config.dynamicMax) value = Math.min(Number(range.max), value);
    range.value = String(value);
    number.value = formatPairedValue(value, config.digits);
    refresh();
  };
  number.addEventListener("input", applyNumber);
  number.addEventListener("change", applyNumber);
}

function setPairedControlValue(config, value) {
  const range = $(config.rangeId);
  const number = $(config.numberId);
  let v = Number(value);
  if (!Number.isFinite(v)) return;
  const min = Number(range.min);
  v = Math.max(min, v);
  const explicitMax = number.hasAttribute("max") ? Number(number.max) : null;
  if (Number.isFinite(explicitMax)) v = Math.min(explicitMax, v);
  if (config.dynamicMax && v > Number(range.max)) {
    const block = v <= 500 ? 50 : v <= 2000 ? 100 : 500;
    range.max = String(Math.ceil(v / block) * block);
  }
  range.value = String(v);
  number.value = formatPairedValue(v, config.digits);
}

function formatPairedValue(value, digits) {
  const n = Number(value);
  if (!Number.isFinite(n)) return digits > 0 ? Number(0).toFixed(digits) : "0";
  if (digits === 0) return String(Math.round(n));
  return n.toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
}

function syncOutputs() {
  PAIRED_CONTROLS.forEach((config) => {
    const range = $(config.rangeId);
    const number = $(config.numberId);
    number.value = formatPairedValue(range.value, config.digits);
  });
}

function updateVisibility() {
  const mode = $("pricingMode").value;
  $("discountPctWrap").classList.toggle("is-hidden", mode !== "pct");
  $("fixedPriceWrap").classList.toggle("is-hidden", mode !== "fixed");

  const currentMode = $("currentTariffAdjMode").value;
  $("currentTariffAdjPctWrap").classList.toggle("is-hidden", currentMode !== "pct");
  $("currentTariffAvgPriceWrap").classList.toggle("is-hidden", currentMode !== "avg");
}

function getControls(override = {}) {
  const selectedPeriods = [...document.querySelectorAll(".sourcePeriod:checked")].map((el) => el.value);
  return {
    region: $("region").value === "inland" ? "inland" : "jeju",
    filterType: $("filterType").value,
    svcLowOpt: Number($("svcLowOpt").value) || 1,
    svcHighOpt: Number($("svcHighOpt").value) || 1,
    currentTariffAdjMode: $("currentTariffAdjMode").value,
    currentTariffAdjPct: Number($("currentTariffAdjPct").value),
    currentTariffAvgPrice: Number($("currentTariffAvgPrice").value),
    applyWeekendDiscount: $("applyWeekendDiscount").checked,
    allowStacking: $("allowStacking").checked,
    discountStart: Number($("discountStart").value),
    discountEnd: Number($("discountEnd").value),
    pricingMode: $("pricingMode").value,
    discountPct: Number($("discountPct").value),
    fixedPrice: Number($("fixedPrice").value),
    nonDiscountAdj: Number($("nonDiscountAdj").value),
    participation: Number($("participation").value) / 100,
    shift: Object.fromEntries(SEG_KEYS.map((k) => [k, Number($(SHIFT_IDS[k]).value) / 100])),
    sourcePeriods: selectedPeriods,
    distributionMode: $("distributionMode").value,
    ...override
  };
}

function isSaturday(dayType) {
  return String(dayType).includes("토");
}

function isSundayOrHoliday(dayType) {
  const t = String(dayType).trim();
  return t === "일·공휴일" || t === "일요일" || t === "공휴일" || t.includes("공휴일");
}

function basePeriod(region, season, hour) {
  const r = BANDS[region] || BANDS.jeju;
  return (r[season] || r.springfall)[hour];
}

function billingPeriod(record, hour) {
  if (isSundayOrHoliday(record.day_type)) return "off";
  const period = basePeriod(record.region || "jeju", record.season, hour);
  if (isSaturday(record.day_type) && period === "peak") return "mid";
  return period;
}

function inRange(hour, start, end) {
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

function weekendDiscountEligible(record, hour) {
  const weekend = isSaturday(record.day_type) || isSundayOrHoliday(record.day_type);
  return record.season === "springfall" && weekend && hour >= 11 && hour < 14;
}

function getTariffKey(record, controls) {
  return segTariffKey(record.segment, controls);
}

function baseRate(record, hour, tariffKey) {
  const period = billingPeriod(record, hour);
  return RATE_TABLES[tariffKey].season[record.season][period];
}

function rawCurrentRate(record, hour, tariffKey, controls) {
  const b = baseRate(record, hour, tariffKey);
  if (controls.applyWeekendDiscount && weekendDiscountEligible(record, hour)) return b * 0.5;
  return b;
}

function rawCurrentAnnualAverage(controls) {
  const cacheKey = [
    controls.region,
    controls.filterType,
    controls.svcLowOpt,
    controls.svcHighOpt,
    MAP_KEY,
    controls.applyWeekendDiscount ? "1" : "0"
  ].join("|");
  if (rawCurrentAvgCache.has(cacheKey)) return rawCurrentAvgCache.get(cacheKey);

  const records = selectRecords(controls);
  let kwh = 0;
  let revenue = 0;
  for (const rec of records) {
    const tariffKey = getTariffKey(rec, controls);
    for (let h = 0; h < 24; h += 1) {
      const usage = Number(rec.hours[h] || 0);
      kwh += usage;
      revenue += usage * rawCurrentRate(rec, h, tariffKey, controls);
    }
  }
  const avg = kwh > 0 ? revenue / kwh : 0;
  rawCurrentAvgCache.set(cacheKey, avg);
  return avg;
}

function resolveCurrentTariffAdjustment(controls) {
  const originalAvg = rawCurrentAnnualAverage(controls);
  let scale = 1;
  if (controls.currentTariffAdjMode === "pct") {
    scale = Math.max(0, 1 + Number(controls.currentTariffAdjPct || 0) / 100);
  } else if (controls.currentTariffAdjMode === "avg") {
    const target = Number(controls.currentTariffAvgPrice || 0);
    if (originalAvg > 0 && target >= 0) scale = target / originalAvg;
  }
  const adjustedAvg = originalAvg * scale;
  return {
    originalAvg,
    adjustedAvg,
    scale,
    effectivePct: (scale - 1) * 100
  };
}

function currentRate(record, hour, tariffKey, controls) {
  return rawCurrentRate(record, hour, tariffKey, controls) * (controls.currentTariffScale ?? 1);
}

function newRate(record, hour, tariffKey, controls) {
  const scale = controls.currentTariffScale ?? 1;
  const b = baseRate(record, hour, tariffKey) * scale;
  const existingWeekend = controls.applyWeekendDiscount && weekendDiscountEligible(record, hour);
  const existingRate = existingWeekend ? b * 0.5 : b;
  const isDiscountHour = inRange(hour, controls.discountStart, controls.discountEnd);

  if (!isDiscountHour) {
    return Math.max(0, existingRate * (1 + controls.nonDiscountAdj / 100));
  }

  let proposedRate;
  if (controls.pricingMode === "fixed") {
    proposedRate = Math.max(0, controls.fixedPrice);
    if (existingWeekend && controls.allowStacking) return proposedRate * 0.5;
    if (existingWeekend && !controls.allowStacking) return Math.min(existingRate, proposedRate);
    return proposedRate;
  }

  proposedRate = b * Math.max(0, 1 - controls.discountPct / 100);
  if (existingWeekend && controls.allowStacking) return b * 0.5 * Math.max(0, 1 - controls.discountPct / 100);
  if (existingWeekend && !controls.allowStacking) return Math.min(existingRate, proposedRate);
  return proposedRate;
}

function selectRecords(controls) {
  const region = controls.region || "jeju";
  return ALL_RECORDS.filter((rec) => rec.region === region && segMatches(rec.segment, controls.filterType));
}

function regionRecordCount(region) {
  return ALL_RECORDS.reduce((n, rec) => n + (rec.region === region ? 1 : 0), 0);
}

function blankPeriodStats() {
  return {
    off: { currentKwh: 0, scenarioKwh: 0, currentRevenue: 0, scenarioRevenue: 0 },
    mid: { currentKwh: 0, scenarioKwh: 0, currentRevenue: 0, scenarioRevenue: 0 },
    peak: { currentKwh: 0, scenarioKwh: 0, currentRevenue: 0, scenarioRevenue: 0 }
  };
}

function makeEmptyArray(length, value = 0) {
  return Array.from({ length }, () => value);
}

function computeScenario(controls) {
  const tariffAdjustment = resolveCurrentTariffAdjustment(controls);
  controls = {
    ...controls,
    currentTariffScale: tariffAdjustment.scale,
    currentTariffOriginalAvg: tariffAdjustment.originalAvg,
    currentTariffAdjustedAvg: tariffAdjustment.adjustedAvg,
    currentTariffEffectivePct: tariffAdjustment.effectivePct
  };
  const records = selectRecords(controls);
  const monthly = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, currentRevenue: 0, scenarioRevenue: 0, currentKwh: 0, scenarioKwh: 0 }));
  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, currentKwh: 0, scenarioKwh: 0, currentRevenue: 0, scenarioRevenue: 0, currentSmpCost: 0, scenarioSmpCost: 0, smpPurchaseImpact: 0 }));
  const period = blankPeriodStats();
  const typeTotals = Object.fromEntries(SEG_KEYS.map((k) => [k, { kwh: 0, scenarioKwh: 0, shifted: 0 }]));

  let currentRevenue = 0;
  let noShiftRevenue = 0;
  let scenarioRevenue = 0;
  let currentKwh = 0;
  let scenarioKwh = 0;
  let discountKwh = 0;
  let shiftedKwh = 0;
  let targetWindowCurrentKwh = 0;
  let targetWindowScenarioKwh = 0;
  let peakCurrentKwh = 0;
  let peakScenarioKwh = 0;
  let annualMaxCurrentHourKwh = 0;
  let annualMaxScenarioHourKwh = 0;
  let currentPurchaseCost = 0;
  let scenarioPurchaseCost = 0;
  let purchaseCostIncrease = 0;
  let purchaseCostDecrease = 0;
  let missingSmpHours = 0;
  const participantRateStats = {
    discount: { kwh: 0, revenue: 0, currentRevenue: 0 },
    outside: { kwh: 0, revenue: 0, currentRevenue: 0 }
  };

  const dayAggMap = new Map();
  for (const rec of records) {
    const tariffKey = getTariffKey(rec, controls);
    const partShare = controls.participation;
    const shiftPct = controls.shift[rec.segment] || 0;
    const participant = rec.hours.map((kwh) => kwh * partShare);
    const nonParticipant = rec.hours.map((kwh) => kwh * (1 - partShare));
    const participantAfter = participant.slice();
    const shiftedOut = makeEmptyArray(24);
    const destHours = [];

    for (let h = 0; h < 24; h += 1) {
      if (inRange(h, controls.discountStart, controls.discountEnd)) destHours.push(h);
    }

    let movedTotal = 0;
    if (destHours.length > 0 && shiftPct > 0) {
      for (let h = 0; h < 24; h += 1) {
        const periodKey = billingPeriod(rec, h);
        const isDestination = inRange(h, controls.discountStart, controls.discountEnd);
        if (!isDestination && controls.sourcePeriods.includes(periodKey)) {
          const moved = participant[h] * shiftPct;
          shiftedOut[h] = moved;
          participantAfter[h] -= moved;
          movedTotal += moved;
        }
      }
      if (movedTotal > 0) {
        let weights = destHours.map(() => 1);
        if (controls.distributionMode === "profile") {
          const rawWeights = destHours.map((h) => participant[h]);
          const sumWeights = rawWeights.reduce((a, b) => a + b, 0);
          if (sumWeights > 0) weights = rawWeights;
        }
        const weightSum = weights.reduce((a, b) => a + b, 0);
        destHours.forEach((h, i) => {
          participantAfter[h] += movedTotal * (weights[i] / weightSum);
        });
      }
    }

    const totalAfter = makeEmptyArray(24);
    for (let h = 0; h < 24; h += 1) {
      totalAfter[h] = nonParticipant[h] + participantAfter[h];
    }

    const currentDayTotal = rec.hours.reduce((a, b) => a + b, 0);
    const scenarioDayTotal = totalAfter.reduce((a, b) => a + b, 0);
    // 연중 최대 시간사용량은 같은 날·같은 시각의 선택 요금제 사용량을 모두 더한 뒤 최대값을 찾는다
    let dayAgg = dayAggMap.get(rec.date_key);
    if (!dayAgg) { dayAgg = { cur: new Array(24).fill(0), scn: new Array(24).fill(0) }; dayAggMap.set(rec.date_key, dayAgg); }
    for (let h = 0; h < 24; h += 1) { dayAgg.cur[h] += Number(rec.hours[h] || 0); dayAgg.scn[h] += totalAfter[h]; }
    typeTotals[rec.segment].kwh += currentDayTotal;
    typeTotals[rec.segment].scenarioKwh += scenarioDayTotal;
    typeTotals[rec.segment].shifted += movedTotal;
    currentKwh += currentDayTotal;
    scenarioKwh += scenarioDayTotal;
    shiftedKwh += movedTotal;

    for (let h = 0; h < 24; h += 1) {
      const kwh = rec.hours[h];
      const cr = currentRate(rec, h, tariffKey, controls);
      const nr = newRate(rec, h, tariffKey, controls);
      const nonKwh = nonParticipant[h];
      const partKwh = participant[h];
      const partAfterKwh = participantAfter[h];
      const afterKwh = totalAfter[h];
      const smp = smpRate(rec.region || "jeju", rec.date_key, h);
      if (smp == null) {
        missingSmpHours += 1;
      } else {
        const currentSmpCost = kwh * smp;
        const scenarioSmpCost = afterKwh * smp;
        const smpImpact = (afterKwh - kwh) * smp;
        currentPurchaseCost += currentSmpCost;
        scenarioPurchaseCost += scenarioSmpCost;
        hourly[h].currentSmpCost += currentSmpCost;
        hourly[h].scenarioSmpCost += scenarioSmpCost;
        hourly[h].smpPurchaseImpact += smpImpact;
        if (smpImpact >= 0) purchaseCostIncrease += smpImpact;
        else purchaseCostDecrease += smpImpact;
      }
      const curRev = kwh * cr;
      const noShiftRev = nonKwh * cr + partKwh * nr;
      const scenRev = nonKwh * cr + partAfterKwh * nr;
      const p = billingPeriod(rec, h);
      const m = rec.month - 1;

      currentRevenue += curRev;
      noShiftRevenue += noShiftRev;
      scenarioRevenue += scenRev;

      monthly[m].currentRevenue += curRev;
      monthly[m].scenarioRevenue += scenRev;
      monthly[m].currentKwh += kwh;
      monthly[m].scenarioKwh += afterKwh;

      hourly[h].currentKwh += kwh;
      hourly[h].scenarioKwh += afterKwh;
      hourly[h].currentRevenue += curRev;
      hourly[h].scenarioRevenue += scenRev;

      period[p].currentKwh += kwh;
      period[p].scenarioKwh += afterKwh;
      period[p].currentRevenue += curRev;
      period[p].scenarioRevenue += scenRev;

      if (p === "peak") {
        peakCurrentKwh += kwh;
        peakScenarioKwh += afterKwh;
      }
      if (inRange(h, controls.discountStart, controls.discountEnd)) {
        discountKwh += partAfterKwh;
        targetWindowCurrentKwh += kwh;
        targetWindowScenarioKwh += afterKwh;
        participantRateStats.discount.kwh += partAfterKwh;
        participantRateStats.discount.revenue += partAfterKwh * nr;
        participantRateStats.discount.currentRevenue += partAfterKwh * cr;
      } else {
        participantRateStats.outside.kwh += partAfterKwh;
        participantRateStats.outside.revenue += partAfterKwh * nr;
        participantRateStats.outside.currentRevenue += partAfterKwh * cr;
      }
    }
  }

  for (const d of dayAggMap.values()) {
    annualMaxCurrentHourKwh = Math.max(annualMaxCurrentHourKwh, ...d.cur);
    annualMaxScenarioHourKwh = Math.max(annualMaxScenarioHourKwh, ...d.scn);
  }
  const recordCount = records.length;
  const dayCount = Math.max(1, new Set(records.map((rec) => rec.date_key)).size);
  hourly.forEach((row) => {
    row.avgCurrentKwh = row.currentKwh / dayCount;
    row.avgScenarioKwh = row.scenarioKwh / dayCount;
    row.annualKwhDelta = row.scenarioKwh - row.currentKwh;
    // 시간대별 SMP는 2025년 실제값을 그대로 고정하고, 사용량 증감분에 직접 곱해 구입비 영향을 산정
    row.smpPurchaseImpact = row.scenarioSmpCost - row.currentSmpCost;
  });

  return {
    controls,
    recordCount,
    dayCount,
    currentRevenue,
    noShiftRevenue,
    scenarioRevenue,
    revenueDelta: scenarioRevenue - currentRevenue,
    priceEffect: noShiftRevenue - currentRevenue,
    shiftEffect: scenarioRevenue - noShiftRevenue,
    currentKwh,
    scenarioKwh,
    discountKwh,
    shiftedKwh,
    targetWindowCurrentKwh,
    targetWindowScenarioKwh,
    targetWindowDelta: targetWindowScenarioKwh - targetWindowCurrentKwh,
    peakCurrentKwh,
    peakScenarioKwh,
    peakDelta: peakScenarioKwh - peakCurrentKwh,
    annualMaxCurrentHourKwh,
    annualMaxScenarioHourKwh,
    currentPurchaseCost,
    scenarioPurchaseCost,
    purchaseCostDelta: scenarioPurchaseCost - currentPurchaseCost,
    purchaseCostIncrease,
    purchaseCostDecrease,
    missingSmpHours,
    monthly,
    hourly,
    period,
    typeTotals,
    participantRateStats
  };
}


function scenarioWithFixedPrice(controls, fixedPrice) {
  return computeScenario({ ...controls, pricingMode: "fixed", fixedPrice: fixedPrice });
}

function findRevenueNeutralFixedPrice(controls) {
  const baseControls = { ...controls, pricingMode: "fixed" };
  const targetRevenue = computeScenario(baseControls).currentRevenue;
  const fixedResult = scenarioWithFixedPrice(baseControls, Number(controls.fixedPrice || 0));

  const finalize = (price, exactResult = null) => {
    const floorPrice = Math.max(0, Math.floor(price * 10) / 10);
    const ceilPrice = Math.ceil(price * 10) / 10;
    const floorResult = scenarioWithFixedPrice(baseControls, floorPrice);
    const ceilResult = Math.abs(ceilPrice - floorPrice) < 0.0000001 ? floorResult : scenarioWithFixedPrice(baseControls, ceilPrice);
    const floorDelta = Math.abs(floorResult.scenarioRevenue - targetRevenue);
    const ceilDelta = Math.abs(ceilResult.scenarioRevenue - targetRevenue);
    const roundedPrice = floorDelta <= ceilDelta ? floorPrice : ceilPrice;
    const roundedResult = floorDelta <= ceilDelta ? floorResult : ceilResult;
    const plusTenthResult = scenarioWithFixedPrice(baseControls, roundedPrice + 0.1);
    return {
      possible: true,
      targetRevenue,
      price,
      floorPrice,
      ceilPrice,
      roundedPrice,
      roundedDelta: roundedResult.scenarioRevenue - targetRevenue,
      tenthWonImpact: plusTenthResult.scenarioRevenue - roundedResult.scenarioRevenue,
      fixedResult,
      exactResult
    };
  };

  // 주말할인 중복 허용 시 고정단가와 매출은 선형관계이므로 두 점만으로 정확히 계산 가능
  if (baseControls.allowStacking || !baseControls.applyWeekendDiscount) {
    const zeroResult = scenarioWithFixedPrice(baseControls, 0);
    const oneResult = scenarioWithFixedPrice(baseControls, 1);
    const slope = oneResult.scenarioRevenue - zeroResult.scenarioRevenue;
    if (!Number.isFinite(slope) || Math.abs(slope) < 0.000001) {
      return {
        possible: false,
        reason: "할인시간대 적용 사용량이 없어 계산할 수 없습니다.",
        targetRevenue,
        price: 0,
        roundedPrice: 0,
        roundedDelta: zeroResult.scenarioRevenue - targetRevenue,
        tenthWonImpact: 0,
        fixedResult
      };
    }
    const price = (targetRevenue - zeroResult.scenarioRevenue) / slope;
    if (price < 0) {
      return {
        possible: false,
        reason: "0원/kWh에서도 현행 매출을 초과합니다.",
        targetRevenue,
        price: 0,
        roundedPrice: 0,
        roundedDelta: zeroResult.scenarioRevenue - targetRevenue,
        tenthWonImpact: scenarioWithFixedPrice(baseControls, 0.1).scenarioRevenue - zeroResult.scenarioRevenue,
        fixedResult
      };
    }
    return finalize(price);
  }

  // 중복 미허용은 기존 주말할인과의 min() 때문에 구간별 선형이므로 이분법 사용
  const f = (price) => scenarioWithFixedPrice(baseControls, price).scenarioRevenue - targetRevenue;
  let lo = 0;
  let hi = 500;
  let flo = f(lo);
  let fhi = f(hi);

  while (fhi < 0 && hi < 5000) {
    hi *= 2;
    fhi = f(hi);
  }

  if (flo > 0) {
    const zeroResult = scenarioWithFixedPrice(baseControls, 0);
    return {
      possible: false,
      reason: "0원/kWh에서도 현행 매출을 초과합니다.",
      targetRevenue,
      price: 0,
      roundedPrice: 0,
      roundedDelta: zeroResult.scenarioRevenue - targetRevenue,
      tenthWonImpact: scenarioWithFixedPrice(baseControls, 0.1).scenarioRevenue - zeroResult.scenarioRevenue,
      fixedResult
    };
  }

  if (fhi < 0) {
    const highResult = scenarioWithFixedPrice(baseControls, hi);
    return {
      possible: false,
      reason: `${number(hi, 0)}원/kWh에서도 매출중립에 도달하지 못합니다.`,
      targetRevenue,
      price: hi,
      roundedPrice: hi,
      roundedDelta: highResult.scenarioRevenue - targetRevenue,
      tenthWonImpact: scenarioWithFixedPrice(baseControls, hi + 0.1).scenarioRevenue - highResult.scenarioRevenue,
      fixedResult
    };
  }

  for (let i = 0; i < 20; i += 1) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (fm < 0) lo = mid;
    else hi = mid;
  }

  return finalize((lo + hi) / 2);
}

function calculateRevenueNeutralAdjustment(controls) {
  const baseControls = { ...controls, nonDiscountAdj: 0 };
  const baseResult = computeScenario(baseControls);
  const targetRevenue = baseResult.currentRevenue;
  const onePointResult = computeScenario({ ...baseControls, nonDiscountAdj: 1 });
  const revenuePerPctPoint = onePointResult.scenarioRevenue - baseResult.scenarioRevenue;
  const minAdj = -100;

  if (!Number.isFinite(revenuePerPctPoint) || Math.abs(revenuePerPctPoint) < 0.000001) {
    return { possible: false, reason: "비할인시간 적용 사용량이 없어 계산할 수 없습니다." };
  }

  const exactAdj = (targetRevenue - baseResult.scenarioRevenue) / revenuePerPctPoint;
  if (exactAdj < minAdj) {
    const boundedResult = computeScenario({ ...baseControls, nonDiscountAdj: minAdj });
    return {
      possible: false,
      reason: `필요 조정률이 하한 ${number(minAdj, 1)}%보다 낮습니다.`,
      exactAdj,
      roundedAdj: minAdj,
      roundedResult: boundedResult,
      residualDelta: boundedResult.scenarioRevenue - targetRevenue
    };
  }

  const lowerAdj = Math.floor(exactAdj * 10) / 10;
  const upperAdj = Math.ceil(exactAdj * 10) / 10;
  const lowerResult = computeScenario({ ...baseControls, nonDiscountAdj: lowerAdj });
  const upperResult = computeScenario({ ...baseControls, nonDiscountAdj: upperAdj });
  const lowerGap = Math.abs(lowerResult.scenarioRevenue - targetRevenue);
  const upperGap = Math.abs(upperResult.scenarioRevenue - targetRevenue);
  const roundedAdj = lowerGap <= upperGap ? lowerAdj : upperAdj;
  const roundedResult = lowerGap <= upperGap ? lowerResult : upperResult;

  return {
    possible: true,
    exactAdj,
    roundedAdj,
    roundedResult,
    residualDelta: roundedResult.scenarioRevenue - targetRevenue
  };
}

function participantAverageRate(result, windowKey) {
  const stats = result?.participantRateStats?.[windowKey];
  if (!stats || !Number.isFinite(stats.kwh) || stats.kwh <= 0) return null;
  return stats.revenue / stats.kwh;
}

function participantCurrentAverageRate(result, windowKey) {
  const stats = result?.participantRateStats?.[windowKey];
  if (!stats || !Number.isFinite(stats.kwh) || stats.kwh <= 0) return null;
  return stats.currentRevenue / stats.kwh;
}

function tariffRateRange(tariffKey) {
  const table = RATE_TABLES[tariffKey];
  if (!table) return null;
  const values = Object.values(table.season).flatMap((season) => Object.values(season));
  return { min: Math.min(...values), max: Math.max(...values), label: table.label };
}

function selectedTariffRangeText(controls) {
  const items = [];
  const scale = controls.currentTariffScale ?? 1;
  const rangeText = (prefix, range) => {
    const original = `${number(range.min, 1)}~${number(range.max, 1)}원/kWh`;
    if (Math.abs(scale - 1) < 0.0000001) return `${prefix} ${range.label} ${original}`;
    return `${prefix} ${range.label} ${original} → 조정 후 ${number(range.min * scale, 1)}~${number(range.max * scale, 1)}원/kWh`;
  };
  SEG_KEYS.forEach((seg) => {
    if (!segMatches(seg, controls.filterType)) return;
    const range = tariffRateRange(segTariffKey(seg, controls));
    if (range) items.push(rangeText(SEGMENTS[seg].short, range));
  });
  return items.join(" · ");
}

function currentTariffAdjustmentLabel(controls) {
  if (controls.currentTariffAdjMode === "pct") {
    return `현행요금 ${formatSignedPctOne(controls.currentTariffEffectivePct)} 조정`;
  }
  if (controls.currentTariffAdjMode === "avg") {
    return `현행 연평균 ${number(controls.currentTariffAdjustedAvg, 1)}원/kWh 직접 입력`;
  }
  return "현행 요금표 기준";
}

function renderCurrentTariffSummary(result) {
  const c = result.controls;
  const original = c.currentTariffOriginalAvg;
  const adjusted = c.currentTariffAdjustedAvg;
  $("currentTariffSummary").innerHTML = `
    <div><span>원기준 연평균</span><strong>${number(original, 1)}원/kWh</strong></div>
    <div><span>조정 후 연평균</span><strong>${number(adjusted, 1)}원/kWh</strong></div>
    <div><span>환산 조정률</span><strong>${formatSignedPctOne(c.currentTariffEffectivePct)}</strong></div>
    <small>선택한 현행요금과 2025년 실제 사용패턴 기준 · 직접 단가 입력 시 TOU 구조는 비례 유지</small>
  `;
}

function pricingConditionLabel(controls) {
  if (controls.pricingMode === "fixed") return `${number(controls.fixedPrice, 1)}원 고정단가`;
  return `${number(controls.discountPct, 1)}% 할인`;
}

function renderRateComparison(result) {
  const neutral = calculateRevenueNeutralAdjustment(result.controls);
  const baseDiscountRate = participantCurrentAverageRate(result, "discount");
  const baseOutsideRate = participantCurrentAverageRate(result, "outside");
  const currentDiscountRate = participantAverageRate(result, "discount");
  const currentOutsideRate = participantAverageRate(result, "outside");
  const neutralResult = neutral.roundedResult;
  const neutralDiscountRate = neutralResult ? participantAverageRate(neutralResult, "discount") : null;
  const neutralOutsideRate = neutralResult ? participantAverageRate(neutralResult, "outside") : null;
  const rateText = (value) => value == null ? "–" : `${number(value, 1)}원`;
  const condition = pricingConditionLabel(result.controls);
  const tariffRange = selectedTariffRangeText(result.controls);

  const neutralFoot = neutral.possible
    ? `비할인시간 ${formatSignedPctOne(neutral.roundedAdj)} 조정 · 잔여 ${formatSignedWon(neutral.residualDelta)}`
    : neutral.reason;

  $("rateComparison").innerHTML = `
    <div class="rate-compare-header">
      <span>구분</span><span>할인시간대</span><span>할인시간 외</span>
    </div>
    <div class="rate-compare-row baseline">
      <strong>현행요금 환산</strong>
      <b data-label="할인시간대">${rateText(baseDiscountRate)}</b>
      <b data-label="할인시간 외">${rateText(baseOutsideRate)}</b>
      <em>동일한 부하이전 후 참여고객 사용량 기준 · ${currentTariffAdjustmentLabel(result.controls)} · 기존 주말할인 반영</em>
    </div>
    <div class="rate-compare-row">
      <strong>현재 설정안</strong>
      <b data-label="할인시간대">${rateText(currentDiscountRate)}</b>
      <b data-label="할인시간 외">${rateText(currentOutsideRate)}</b>
      <em>${condition} · 비할인시간 ${formatSignedPctOne(result.controls.nonDiscountAdj)} 조정 · 매출증감 ${formatSignedWon(result.revenueDelta)}</em>
    </div>
    <div class="rate-compare-row neutral">
      <strong>매출중립안</strong>
      <b data-label="할인시간대">${rateText(neutralDiscountRate)}</b>
      <b data-label="할인시간 외">${rateText(neutralOutsideRate)}</b>
      <em>${neutralFoot}</em>
    </div>
    <div class="rate-source-note"><strong>선택한 현행 요금표 원단가 범위</strong><span>${tariffRange}</span><small>계절·경부하·중간부하·최대부하별 단가이며 기존 주말 50% 할인 적용 전 기준</small></div>
  `;
}

function renderNeutralSummary(result) {
  const info = findRevenueNeutralFixedPrice(result.controls);
  lastNeutralInfo = info;
  const fixedPrice = Number(result.controls.fixedPrice || 0);
  const fixedDelta = info.fixedResult ? info.fixedResult.revenueDelta : 0;
  const priceLine = info.possible
    ? `근사값 ${number(info.roundedPrice, 1)}원/kWh 적용 시 ${formatSignedWon(info.roundedDelta)}`
    : info.reason;
  const sensitivityLine = `단가 0.1원/kWh 인상 시 ${formatSignedWon(info.tenthWonImpact)} 변동`;
  const modeNote = result.controls.pricingMode === "fixed"
    ? "현재 화면도 고정단가 모드로 계산 중"
    : "현재 화면은 정률할인 모드이며, 아래 단가는 고정단가 대안 기준";

  $("neutralGrid").innerHTML = `
    <article class="neutral-item primary">
      <span>정확 매출중립 할인시간 단가</span>
      <strong>${number(info.price, 2)}원/kWh</strong>
      <em>${priceLine}</em>
    </article>
    <article class="neutral-item">
      <span>0.1원 조정 민감도</span>
      <strong>${formatSignedWon(info.tenthWonImpact)}</strong>
      <em>${sensitivityLine}</em>
    </article>
    <article class="neutral-item">
      <span>현재 고정단가 입력값</span>
      <strong>${number(fixedPrice, 1)}원/kWh</strong>
      <em>고정단가 적용 시 매출증감 ${formatSignedWon(fixedDelta)}</em>
    </article>
    <article class="neutral-item">
      <span>계산 조건</span>
      <strong>${timeRangeText(result.controls.discountStart, result.controls.discountEnd)}</strong>
      <em>${modeNote}</em>
    </article>
  `;
}

function applyRevenueNeutralFixedPrice() {
  const controls = getControls();
  const info = findRevenueNeutralFixedPrice(controls);
  if (!info || !Number.isFinite(info.roundedPrice)) return;
  $("pricingMode").value = "fixed";
  $("fixedPrice").value = Number(info.roundedPrice).toFixed(1);
  syncOutputs();
  updateVisibility();
  update();
}

function update() {
  rebuildRecords();
  let controls = getControls();
  renderBasis(controls);
  if (document.body.classList.contains("region-empty")) {
    lastResult = null;
    return;
  }
  if (controls.currentTariffAdjMode !== "avg") {
    const rawAvg = rawCurrentAnnualAverage(controls);
    const previewScale = controls.currentTariffAdjMode === "pct"
      ? Math.max(0, 1 + Number(controls.currentTariffAdjPct || 0) / 100)
      : 1;
    if (Number.isFinite(rawAvg)) $("currentTariffAvgPrice").value = Number(rawAvg * previewScale).toFixed(1);
    controls = getControls();
  }
  lastResult = computeScenario(controls);
  renderCurrentTariffSummary(lastResult);
  renderKpis(lastResult);
  renderSmpPurchaseImpact(lastResult);
  renderRateComparison(lastResult);
  renderNeutralSummary(lastResult);
  renderCharts(lastResult);
  renderTables(lastResult);
  renderLevel(lastResult.controls);
  renderOptions(lastResult.controls);
  renderSummary(lastResult);
}

/* ===== 요금제 4구분 공통 ===== */
function segTariffKey(seg, controls) {
  if (seg === "self_low") return "self_low";
  if (seg === "self_high") return "self_high";
  if (seg === "svc_low") return `service_low_${controls.svcLowOpt || 1}`;
  return `service_high_${controls.svcHighOpt || 1}`;
}

function segMatches(seg, filter) {
  if (!filter || filter === "all") return true;
  if (filter === "self" || filter === "svc") return SEGMENTS[seg] && SEGMENTS[seg].group === filter;
  return seg === filter;
}

function basicRateOf(seg) {
  return BASIC_RATE[SEGMENTS[seg].volt];
}

function mapShares() {
  const v = (id) => Math.min(100, Math.max(0, Number($(id).value) || 0)) / 100;
  return { slow: v("mapSlowSvc"), fast: v("mapFastSvc") };
}

// 요금제별 레코드 만들기: 실제 segment 자료가 있으면 그대로, 없으면 완속→저압·급속→고압을 임시 비율로 나눔
function rebuildRecords(force = false) {
  const m = mapShares();
  const key = REAL_SEGMENTS ? "real" : `${m.slow}|${m.fast}`;
  if (!force && key === MAP_KEY) return false;
  MAP_KEY = key;
  const base = window.EV_USAGE_DATA.records.map((rec) => (rec.region === "inland" || rec.region === "jeju" ? rec : { ...rec, region: "jeju" }));
  if (REAL_SEGMENTS) {
    ALL_RECORDS = base.filter((rec) => SEGMENTS[rec.segment]);
  } else {
    const out = [];
    for (const rec of base) {
      const src = rec.charge_type === "fast" ? "fast" : "slow";
      const share = m[src];
      const parts = src === "slow" ? [["self_low", 1 - share], ["svc_low", share]] : [["self_high", 1 - share], ["svc_high", share]];
      for (const [seg, w] of parts) {
        if (w <= 0) continue;
        out.push({ ...rec, segment: seg, hours: rec.hours.map((v) => Number(v || 0) * w) });
      }
    }
    ALL_RECORDS = out;
  }
  rawCurrentAvgCache.clear();
  SEG_EST_CACHE.clear();
  const panel = $("mapPanel");
  if (panel) panel.classList.toggle("is-hidden", REAL_SEGMENTS);
  return true;
}

const SEG_EST_CACHE = new Map();
// 요금제별 연간 사용량과 연중 최대 시간사용량(kWh/h = 평균 kW) — 계약전력 기본값으로 씀
function segmentEstimates(region) {
  const ck = region + "|" + MAP_KEY;
  if (SEG_EST_CACHE.has(ck)) return SEG_EST_CACHE.get(ck);
  const out = Object.fromEntries(SEG_KEYS.map((k) => [k, { kwh: 0, maxKw: 0 }]));
  const byDay = new Map();
  for (const rec of ALL_RECORDS) {
    if (rec.region !== region) continue;
    const dk = rec.segment + "|" + rec.date_key;
    let arr = byDay.get(dk);
    if (!arr) { arr = new Array(24).fill(0); byDay.set(dk, arr); }
    for (let h = 0; h < 24; h += 1) arr[h] += Number(rec.hours[h] || 0);
  }
  for (const [dk, arr] of byDay) {
    const seg = dk.split("|")[0];
    out[seg].kwh += arr.reduce((a, b) => a + b, 0);
    out[seg].maxKw = Math.max(out[seg].maxKw, ...arr);
  }
  SEG_EST_CACHE.set(ck, out);
  return out;
}

function syncContractDefault(seg, kw) {
  const el = $("kw_" + seg);
  if (!el) return;
  const v = Math.round(kw);
  el.placeholder = String(v);
  if (el.dataset.user !== "1") el.value = v > 0 ? String(v) : "";
}

function contractKw(seg) {
  const el = $("kw_" + seg);
  const v = Number(el && el.value);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

function buildRateCards() {
  const optSel = (id) => `<select id="${id}">${[1, 2, 3, 4].map((o) => `<option value="${o}">${OPT_LABEL[o]}</option>`).join("")}</select>`;
  $("rateCards").innerHTML = SEG_KEYS.map((seg) => {
    const g = SEGMENTS[seg];
    const sel = g.group === "svc" ? optSel(seg === "svc_low" ? "svcLowOpt" : "svcHighOpt") : `<div class="rc-fixed">${g.volt === "low" ? "자가소비용 저압(단일 요금)" : "자가소비용 고압(단일 요금)"}</div>`;
    return `<article class="rate-card" id="card_${seg}">
      <div class="rate-card-head"><label>${g.label}</label><span class="badge base">비교 기준(현행)</span></div>
      ${sel}
      <div class="rc-sub"><span>기본요금 <b>${number(basicRateOf(seg), 0)}</b>원/kW</span>
        <label>계약전력 <input type="number" id="kw_${seg}" min="0" step="1" /> kW</label>
        <span class="muted" id="use_${seg}"></span></div>
      <div class="rate-table" id="rt_${seg}"></div>
    </article>`;
  }).join("");
  SEG_KEYS.forEach((seg) => {
    const el = $("kw_" + seg);
    el.addEventListener("input", () => { el.dataset.user = el.value === "" ? "0" : "1"; });
  });
}

/* ===== 요금제별 기본요금·전력량요금 수준 설계 ===== */
function buildLevelTable() {
  const head = ["요금제", "사용량 · 계약전력", "현행 기본 / 전력량", "현행 합계 · 평균단가", "설계 기본요금 단가(원/kW)", "설계 전력량요금 조정률(%)", "설계 합계 · 증감", "설계 평균단가 · 기본요금 비중", ""];
  const row = (id, label, inputs) => `<tr id="${id}"${id === "lv_total" ? ' class="total"' : ""}>
    <td data-label="요금제">${label}<br><small class="lv-tariff muted"></small></td>
    <td data-label="사용량 · 계약전력"><span class="lv-kwh"></span><br><small class="lv-kw muted"></small></td>
    <td data-label="현행 기본 / 전력량"><span class="lv-b0"></span><br><small class="lv-e0 muted"></small></td>
    <td data-label="현행 합계 · 평균단가"><b class="lv-t0"></b><br><small class="lv-u0 muted"></small></td>
    ${inputs}
    <td data-label="설계 합계 · 증감"><b class="lv-t1"></b><br><small class="lv-d"></small></td>
    <td data-label="설계 평균단가 · 기본요금 비중"><span class="lv-u1"></span><br><small class="lv-share muted"></small></td>`;
  $("levelTable").innerHTML = `<thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${SEG_KEYS.map((seg) => row(`lv_${seg}`, SEGMENTS[seg].label,
    `<td data-label="설계 기본요금 단가"><input type="number" id="lvb_${seg}" min="0" step="10" value="${basicRateOf(seg)}" /></td>
     <td data-label="설계 전력량요금 조정률"><input type="number" id="lve_${seg}" step="0.01" value="0.00" /></td>`) + `<td><button type="button" class="secondary-btn small" data-neutral="${seg}">매출중립</button></td></tr>`).join("")}
    ${row("lv_total", "합계", "<td></td><td></td>")}<td></td></tr></tbody>`;
  $("levelFoot").innerHTML = `<button type="button" class="secondary-btn small" id="lvNeutralAll">전체 매출중립(전력량요금 조정률 자동)</button><button type="button" class="secondary-btn small" id="lvReset">현행으로 되돌리기</button>
    <span>‘매출중립’은 설계 기본요금 단가를 그대로 두고, 그 요금제의 기본요금+전력량요금 합계가 현행과 같아지도록 전력량요금 조정률을 계산해 넣습니다. 계약전력은 1단계 요금 카드의 값이며, 기본값은 각 요금제 사용량의 연중 최대 시간사용량(동시 최대수요)이어서 실제 계약전력 합계보다 작을 수 있습니다. 사용량은 현행(2025년) 그대로이며 신규 할인·부하이전은 반영하지 않습니다.</span>`;
  $("levelTable").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-neutral]");
    if (!b) return;
    levelNeutral(b.dataset.neutral);
    update();
  });
  $("lvNeutralAll").addEventListener("click", () => { SEG_KEYS.forEach(levelNeutral); update(); });
  $("lvReset").addEventListener("click", () => { SEG_KEYS.forEach((seg) => { $("lvb_" + seg).value = String(basicRateOf(seg)); $("lve_" + seg).value = "0.00"; }); update(); });
}

function levelNeutral(seg) {
  const L = lastLevel && lastLevel.rows[seg];
  if (!L || L.e0 <= 0) return;
  const adj = ((L.t0 - L.b1) / L.e0 - 1) * 100;
  $("lve_" + seg).value = (Math.round(adj * 100) / 100).toFixed(2);
}

let lastLevel = null;
function computeLevel(controls) {
  const region = controls.region;
  const rows = {};
  for (const seg of SEG_KEYS) rows[seg] = { kwh: 0, e0: 0 };
  const scaleCtl = { ...controls, currentTariffScale: controls.currentTariffScale ?? 1 };
  for (const rec of ALL_RECORDS) {
    if (rec.region !== region) continue;
    const key = segTariffKey(rec.segment, controls);
    const r = rows[rec.segment];
    for (let h = 0; h < 24; h += 1) {
      const u = Number(rec.hours[h] || 0);
      r.kwh += u;
      r.e0 += u * currentRate(rec, h, key, scaleCtl);
    }
  }
  const tot = { kwh: 0, kw: 0, b0: 0, e0: 0, t0: 0, b1: 0, e1: 0, t1: 0 };
  for (const seg of SEG_KEYS) {
    const r = rows[seg];
    r.kw = contractKw(seg);
    r.rate0 = basicRateOf(seg);
    r.rate1 = Math.max(0, Number($("lvb_" + seg).value) || 0);
    r.adj = Number($("lve_" + seg).value) || 0;
    r.b0 = r.rate0 * r.kw * 12;
    r.b1 = r.rate1 * r.kw * 12;
    r.t0 = r.b0 + r.e0;
    r.e1 = r.e0 * (1 + r.adj / 100);
    r.t1 = r.b1 + r.e1;
    r.tariff = RATE_TABLES[segTariffKey(seg, controls)].label.replace("충전서비스 제공사업자용 · ", "");
    for (const k of Object.keys(tot)) tot[k] += r[k] || 0;
  }
  lastLevel = { rows, tot };
  return lastLevel;
}

function renderLevel(controls) {
  const L = computeLevel(controls);
  const fill = (tr, r) => {
    const q = (c) => tr.querySelector("." + c);
    if (q("lv-tariff")) q("lv-tariff").textContent = r.tariff || "";
    q("lv-kwh").textContent = formatKwh(r.kwh);
    q("lv-kw").textContent = `계약 ${number(r.kw, 0)}kW`;
    q("lv-b0").textContent = `기본 ${formatWon(r.b0)}`;
    q("lv-e0").textContent = `전력량 ${formatWon(r.e0)}`;
    q("lv-t0").textContent = formatWon(r.t0);
    q("lv-u0").textContent = r.kwh > 0 ? `${number(r.t0 / r.kwh, 1)}원/kWh` : "–";
    q("lv-t1").textContent = formatWon(r.t1);
    const d = r.t1 - r.t0;
    q("lv-d").textContent = formatSignedWon(d);
    q("lv-d").style.color = Math.abs(d) < 1 ? "" : d > 0 ? "var(--good)" : "var(--bad)";
    q("lv-u1").textContent = r.kwh > 0 ? `${number(r.t1 / r.kwh, 1)}원/kWh` : "–";
    q("lv-share").textContent = r.t1 > 0 ? `기본요금 ${number(r.b1 / r.t1 * 100, 1)}%` : "–";
  };
  SEG_KEYS.forEach((seg) => fill($("lv_" + seg), L.rows[seg]));
  fill($("lv_total"), L.tot);
}

/* ===== 충전사업자용 선택요금 이동 분석 ===== */
// usage: 해당 요금제 레코드 묶음. opt 요금으로 계산, shiftPct>0이면 그 요금의 최대부하 사용량 일부를 같은 날 경부하로 옮김
function evalOption(recs, volt, opt, controls, shiftPct) {
  const key = `service_${volt}_${opt}`;
  let rev = 0, smpCost = 0, kwh = 0;
  for (const rec of recs) {
    let hrs = rec.hours.map((v) => Number(v || 0));
    if (shiftPct > 0 && opt !== 4) {
      const per = hrs.map((_, h) => billingPeriod(rec, h));
      let moved = 0;
      hrs = hrs.map((v, h) => { if (per[h] === "peak") { const m = v * shiftPct; moved += m; return v - m; } return v; });
      if (moved > 0) {
        const offH = per.map((p, h) => (p === "off" ? h : -1)).filter((h) => h >= 0);
        const w = offH.map((h) => rec.hours[h] || 0), ws = w.reduce((a, b) => a + b, 0);
        offH.forEach((h, i) => { hrs[h] += moved * (ws > 0 ? w[i] / ws : 1 / offH.length); });
      }
    }
    for (let h = 0; h < 24; h += 1) {
      const u = hrs[h];
      kwh += u;
      rev += u * currentRate(rec, h, key, controls);
      const p = smpRate(rec.region, rec.date_key, h);
      if (p != null) smpCost += u * p;
    }
  }
  return { rev, smpCost, kwh };
}

let lastOption = null;
function computeOptions(controls) {
  const shiftPct = Math.min(80, Math.max(0, Number($("optShiftPct").value) || 0)) / 100;
  const move = Math.min(100, Math.max(0, Number($("optMovePct").value) || 0)) / 100;
  const out = { shiftPct, move, seg: {} };
  for (const seg of ["svc_low", "svc_high"]) {
    const volt = SEGMENTS[seg].volt;
    const recs = ALL_RECORDS.filter((r) => r.region === controls.region && r.segment === seg);
    const cur = seg === "svc_low" ? controls.svcLowOpt : controls.svcHighOpt;
    const kw = contractKw(seg);
    const basic = basicRateOf(seg) * kw * 12;
    const stay = {}, moved = {};
    for (const o of [1, 2, 3, 4]) { stay[o] = evalOption(recs, volt, o, controls, 0); moved[o] = shiftPct > 0 ? evalOption(recs, volt, o, controls, shiftPct) : stay[o]; }
    // from i to j: 이동 고객분(move)만 j 요금·이전 반영, 나머지는 i 그대로
    const cell = (i, j) => {
      if (i === j) return { dRev: 0, dSmp: 0, save: 0, net: 0 };
      const dRev = (moved[j].rev - stay[i].rev) * move;
      const dSmp = (moved[j].smpCost - stay[i].smpCost) * move;
      return { dRev, dSmp, save: -dRev, net: dRev - dSmp };
    };
    out.seg[seg] = { cur, kw, basic, stay, moved, cell, kwh: stay[1].kwh, has: recs.length > 0 };
  }
  lastOption = out;
  return out;
}

function renderOptions(controls) {
  const O = computeOptions(controls);
  const signCls = (v) => (Math.abs(v) < 0.5 ? "" : v > 0 ? "pos" : "neg");
  let html = "";
  for (const seg of ["svc_low", "svc_high"]) {
    const S = O.seg[seg];
    if (!S.has) { html += `<div class="opt-block"><h3>${SEGMENTS[seg].label}</h3><p class="option-note">이 요금제의 사용량이 없습니다.</p></div>`; continue; }
    const rows = [1, 2, 3, 4].map((j) => {
      const c = S.cell(S.cur, j);
      const bill = S.basic + (S.cur === j ? S.stay[j].rev : S.stay[S.cur].rev + c.dRev);
      return `<tr class="${j === S.cur ? "sel" : ""}"><td data-label="이동 후">${OPT_LABEL[j]}${j === S.cur ? " (현재)" : ""}</td>
        <td data-label="사업자 연 요금">${formatWon(bill)}</td>
        <td data-label="사업자 요금 절감" class="${signCls(c.save)}">${formatSignedWon(c.save)}</td>
        <td data-label="한전 매출 변화" class="${signCls(c.dRev)}">${formatSignedWon(c.dRev)}</td>
        <td data-label="SMP 구입비 변화">${formatSignedWon(c.dSmp)}</td>
        <td data-label="한전 순영향" class="${signCls(c.net)}">${formatSignedWon(c.net)}</td>
        <td data-label="평균 전력량요금">${number(S.moved[j].rev / Math.max(1, S.moved[j].kwh), 1)}원</td></tr>`;
    }).join("");
    const mx = `<table class="opt-matrix"><thead><tr><th>현재 \\ 이동 후</th>${[1, 2, 3, 4].map((j) => `<th>${OPT_LABEL[j]}</th>`).join("")}</tr></thead><tbody>${[1, 2, 3, 4].map((i) => `<tr><td data-label="현재">${OPT_LABEL[i]}</td>${[1, 2, 3, 4].map((j) => { const c = S.cell(i, j); return `<td class="${i === j ? "cur" : signCls(c.save)}" data-label="${OPT_LABEL[j]}">${i === j ? "–" : formatSignedWon(c.save)}</td>`; }).join("")}</tr>`).join("")}</tbody></table>`;
    html += `<div class="opt-block"><h3>${SEGMENTS[seg].label} <span class="badge base">현재 ${OPT_LABEL[S.cur]}</span> <span class="muted" style="font-weight:500;font-size:12px">연 ${formatKwh(S.kwh)} · 계약전력 ${number(S.kw, 0)}kW · 기본요금 연 ${formatWon(S.basic)}(선택 간 동일)</span></h3>
      <div class="table-wrap"><table class="opt-table"><thead><tr><th>이동 후 요금</th><th>사업자 연 요금(기본+전력량)</th><th>사업자 요금 절감</th><th>한전 매출 변화</th><th>SMP 구입비 변화</th><th>한전 순영향</th><th>평균 전력량요금(원/kWh)</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="option-note">선택요금 간 이동 시 충전사업자 요금 절감액 (행: 현재 선택, 열: 이동 후 선택, +는 사업자 절감·한전 매출 감소)</p>
      <div class="table-wrap">${mx}</div></div>`;
  }
  html += `<p class="option-note">한전 순영향 = 한전 매출 변화 − SMP 구입비 변화. 이전율이 0%이면 사용 시간이 바뀌지 않아 구입비 변화가 없고 순영향은 매출 변화와 같습니다. 기본요금 단가는 선택Ⅰ~Ⅳ가 같아(저압 2,390원/kW, 고압 2,580원/kW) 차이는 전력량요금에서만 생깁니다. 사용량은 ${REAL_SEGMENTS ? "요금제별 실제 자료" : "1단계 임시 배정 비율에 따른 값"}이며, 주말 할인·현행요금 조정 설정을 따릅니다.</p>`;
  $("optionResult").innerHTML = html;
}

/* ===== 단계형 화면(히트펌프 시뮬레이터와 같은 구조): 단계 이동·탭·도움말·요약줄 ===== */
function showStep(n) {
  document.querySelectorAll(".step-sec").forEach((s) => s.classList.toggle("active", Number(s.dataset.step) === n));
  document.querySelectorAll("#stepNav .step-btn").forEach((b) => {
    const k = Number(b.dataset.step);
    b.classList.toggle("active", k === n);
    b.classList.toggle("done", k < n && n <= 5 && k <= 5);
    b.setAttribute("aria-current", k === n ? "step" : "false");
  });
  const nav = $("stepNav");
  const ab = nav && nav.querySelector(".step-btn.active");
  if (ab && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: ab.offsetLeft - nav.offsetLeft - 12, behavior: "smooth" });
  if (nav) {
    const y = nav.getBoundingClientRect().top + window.scrollY - ($("sumBar")?.offsetHeight || 0) - 8;
    if (window.scrollY > y) window.scrollTo({ top: y, behavior: "smooth" });
  }
  // 숨겨진 상태에서 만든 그래프는 크기가 0이므로 보일 때 다시 맞춤
  if (n === 4) setTimeout(() => { if (hourlyChart) hourlyChart.resize(); if (monthlyChart) monthlyChart.resize(); }, 30);
}

function showTab(name) {
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab-pane").forEach((p) => p.classList.toggle("active", p.dataset.pane === name));
}

function bindSteps() {
  document.querySelectorAll("#stepNav .step-btn").forEach((b) => b.addEventListener("click", () => showStep(Number(b.dataset.step))));
  document.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => showStep(Number(b.dataset.go))));
  document.querySelectorAll(".tab-btn").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  const pop = $("qPop");
  const close = () => { pop.hidden = true; document.querySelectorAll(".q[aria-expanded='true']").forEach((q) => q.setAttribute("aria-expanded", "false")); };
  document.addEventListener("click", (e) => {
    const q = e.target.closest(".q");
    if (!q) { if (!e.target.closest("#qPop")) close(); return; }
    e.preventDefault();
    if (q.getAttribute("aria-expanded") === "true") { close(); return; }
    close();
    pop.textContent = q.dataset.tip || "";
    pop.hidden = false;
    const r = q.getBoundingClientRect();
    const left = Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 12);
    pop.style.left = `${Math.max(8, left)}px`;
    pop.style.top = `${window.scrollY + r.bottom + 8}px`;
    q.setAttribute("aria-expanded", "true");
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  const n = document.querySelectorAll(".faq-item").length;
  if ($("faqCount")) $("faqCount").textContent = `FAQ ${n}개`;
}

function renderSummary(result) {
  const c = result.controls;
  const set = (id, txt, cls) => { const el = $(id); el.textContent = txt; el.className = "sk-v" + (cls ? " " + cls : ""); };
  const net = result.revenueDelta - result.purchaseCostDelta;
  set("sbRev", formatSignedWon(result.revenueDelta), result.revenueDelta >= 0 ? "good" : "bad");
  set("sbSmp", formatSignedWon(result.purchaseCostDelta), result.purchaseCostDelta <= 0 ? "good" : "bad");
  set("sbNet", formatSignedWon(net), net >= 0 ? "good" : "bad");
  const dMax = result.annualMaxScenarioHourKwh - result.annualMaxCurrentHourKwh;
  set("sbPeak", `${dMax >= 0 ? "+" : ""}${formatKwh(dMax)}`, dMax <= 0 ? "good" : "bad");
  $("sbBasis").textContent = `${REGION_LABEL[c.region]} · ${FILTER_LABEL[c.filterType] || "전체"} · 할인 ${timeRangeText(c.discountStart, c.discountEnd)} ${pricingConditionLabel(c)} · 참여 ${Math.round(c.participation * 100)}%`;
  $("sbNote").textContent = REAL_SEGMENTS ? "요금제별 실제 사용량" : "요금제별 사용량은 임시 배정";
  const sh = SEG_KEYS.filter((k) => segMatches(k, c.filterType)).map((k) => Math.round(c.shift[k] * 100));
  if ($("snShift")) $("snShift").textContent = sh.length ? `부하이전 ${Math.min(...sh)}~${Math.max(...sh)}%`.replace(/(\d+)~\1%/, "$1%") : "부하이전";
  const pct = result.currentRevenue ? result.revenueDelta / result.currentRevenue * 100 : 0;
  $("resultStory").innerHTML = `${REGION_LABEL[c.region]}의 ${FILTER_LABEL[c.filterType] || "전체"} 충전(연 ${formatKwh(result.currentKwh)})에 <b>${timeRangeText(c.discountStart, c.discountEnd)} ${pricingConditionLabel(c)}</b>을 적용하고 사용량의 ${Math.round(c.participation * 100)}%가 참여하면, 전력량요금 매출은 연 <b>${formatWon(result.currentRevenue)} → ${formatWon(result.scenarioRevenue)}</b>(${formatSignedWon(result.revenueDelta)}, ${formatSignedPct(pct)})으로 바뀝니다. 그중 단가·할인 효과가 ${formatSignedWon(result.priceEffect)}, 부하이전 효과가 ${formatSignedWon(result.shiftEffect)}입니다. 사용 시간이 바뀌어 SMP 기반 구입비는 ${formatSignedWon(result.purchaseCostDelta)} 변하므로 <b>한전 순영향은 ${formatSignedWon(net)}</b>이고, 연중 최대 시간사용량은 ${formatKwh(result.annualMaxCurrentHourKwh)}에서 ${formatKwh(result.annualMaxScenarioHourKwh)}로 바뀝니다.`;
}

/* ===== 분석 기준 밴드: 지역 안내 · 요금 카드 · 요금 시간대 띠 ===== */
function renderBasis(controls) {
  const region = controls.region;
  const count = regionRecordCount(region);
  const empty = count === 0;
  document.body.classList.toggle("region-empty", empty);
  const days = count ? new Set(ALL_RECORDS.filter((r) => r.region === region).map((r) => r.date_key)).size : 0;
  $("regionHint").textContent = region === "inland"
    ? (empty ? "육지 충전 사용량 미확보 · 육지 SMP · 육지 시간대(2026.4.16 개편)" : `육지 충전 사용량 ${number(days, 0)}일 · 육지 SMP · 육지 시간대`)
    : `제주 충전 사용량 ${number(days, 0)}일 · 제주 SMP · 제주 시간대`;
  $("basisHint").textContent = `${REGION_LABEL[region]} · 2025년 충전 사용량 · 2026년 전기자동차 충전전력요금(2026.4.16)`;
  document.querySelectorAll(".smp-region").forEach((el) => { el.textContent = REGION_LABEL[region]; });

  const scale = controls.currentTariffAdjMode === "pct"
    ? Math.max(0, 1 + Number(controls.currentTariffAdjPct || 0) / 100)
    : controls.currentTariffAdjMode === "avg" && !empty
      ? (() => { const a = rawCurrentAnnualAverage(controls); return a > 0 ? Number(controls.currentTariffAvgPrice || 0) / a : 1; })()
      : 1;
  const est = segmentEstimates(region);
  SEG_KEYS.forEach((seg) => {
    const key = segTariffKey(seg, controls);
    const used = segMatches(seg, controls.filterType);
    const card = $("card_" + seg);
    card.classList.toggle("is-muted", !used);
    const badge = card.querySelector(".badge");
    badge.className = "badge " + (used ? "base" : "off");
    badge.textContent = used ? "비교 기준(현행)" : "분석 제외";
    const t = RATE_TABLES[key];
    let h = `<div class="h"></div>${P.map((p) => `<div class="h">${PERIOD_LABEL[p]}</div>`).join("")}`;
    for (const sKey of ["summer", "springfall", "winter"]) {
      h += `<div class="s">${SEASON_LABEL[sKey].split("(")[0]}</div>` + P.map((p) => `<div class="${p === "peak" ? "pk" : p === "off" ? "off" : ""}">${number(t.season[sKey][p] * scale, 1)}</div>`).join("");
    }
    $("rt_" + seg).innerHTML = h + `<div class="s" style="grid-column:1/-1;text-align:left;font-weight:500;color:#64748b">${Math.abs(scale - 1) > 1e-9 ? `전력량요금은 현행요금 조정(×${number(scale, 3)}) 반영 · ` : ""}원/kWh · 부가세·기금·기후환경·연료비조정 제외</div>`;
    const e = est[seg];
    syncContractDefault(seg, e.maxKw);
    $("use_" + seg).textContent = e.kwh > 0 ? `연 ${formatKwh(e.kwh)} · 연중 최대 ${number(e.maxKw, 0)}kW${REAL_SEGMENTS ? "" : " (임시 배정)"}` : "사용량 없음";
  });

  const bar = (cells) => `<div class="ts-bar">${cells.join("")}</div>`;
  let html = `<div class="ts-head"><b>요금 시간대 · ${REGION_LABEL[region]} ${region === "inland" ? "(2026.4.16 개편, 평일)" : "(제주 전기차 시간대, 평일)"}</b><span>비교 기준 = 현행 요금 시간대 · 시나리오 = 2단계 신규 할인시간</span></div>`;
  for (const sKey of ["summer", "springfall", "winter"]) {
    const bands = BANDS[region][sKey];
    html += `<div class="ts-row"><div class="ts-label">${SEASON_LABEL[sKey]}</div>${bar(bands.map((p, h) => `<i class="${p}" title="${String(h).padStart(2, "0")}~${String(h + 1).padStart(2, "0")}시 ${PERIOD_LABEL[p]}"></i>`))}</div>`;
  }
  const inWin = (h) => inRange(h, controls.discountStart, controls.discountEnd);
  html += `<div class="ts-row"><div class="ts-label">신규 할인시간 <span class="badge scen">시나리오</span></div>${bar(Array.from({ length: 24 }, (_, h) => `<i class="${inWin(h) ? "disc" : "nodisc"}" title="${String(h).padStart(2, "0")}~${String(h + 1).padStart(2, "0")}시">${inWin(h) ? "할인" : ""}</i>`))}</div>`;
  html += `<div class="ts-axis">${Array.from({ length: 24 }, (_, h) => `<span>${h % 3 === 0 ? h : ""}</span>`).join("")}</div>`;
  html += `<div class="ts-legend"><span><i style="background:#cfe0fb"></i>경부하</span><span><i style="background:#fde9a9"></i>중간부하</span><span><i style="background:#f6b3a8"></i>최대부하</span><span><i style="background:#86d3b0"></i>신규 할인시간(${timeRangeText(controls.discountStart, controls.discountEnd)})</span></div>`;
  html += `<div class="ts-note">토요일은 최대부하를 중간부하로, 일요일·공휴일은 전 시간을 경부하로 적용합니다. 봄·가을 주말·공휴일 11~14시는 전력량요금 50% 할인(선택 시)이 더해집니다. ${region === "inland" ? "육지는 2026.4.16부터 여름·봄가을 낮(08~15시)이 중간부하, 저녁(15~21시)이 최대부하입니다." : "제주는 오후 4시~밤 10시가 최대부하입니다."}</div>`;
  $("touStrips").innerHTML = html;
}

function scenarioRevenueAtCurrentTariffScale(controls, scale) {
  const boundedScale = Math.max(0, Number(scale || 0));
  const pct = (boundedScale - 1) * 100;
  const scenario = computeScenario({
    ...controls,
    currentTariffAdjMode: "pct",
    currentTariffAdjPct: pct
  });
  return scenario.scenarioRevenue;
}

function findCurrentTariffRevenueRecovery(result) {
  const controls = result.controls;
  const targetRevenue = result.currentRevenue;
  const currentScenarioRevenue = result.scenarioRevenue;
  const currentScale = Number(controls.currentTariffScale || 0);
  const rawAverage = Number(controls.currentTariffOriginalAvg || 0);

  if (!Number.isFinite(targetRevenue) || targetRevenue <= 0 || !Number.isFinite(rawAverage) || rawAverage <= 0) {
    return { possible: false, reason: "기준매출 또는 현행 평균단가가 없어 계산할 수 없습니다." };
  }

  // 정률 할인 모드에서는 신규요금 매출도 현행 요금표 스케일에 정확히 비례함.
  if (controls.pricingMode === "pct") {
    if (!Number.isFinite(currentScenarioRevenue) || currentScenarioRevenue <= 0 || currentScale <= 0) {
      return { possible: false, reason: "신규요금 매출이 0이어서 필요 단가를 계산할 수 없습니다." };
    }
    const requiredScale = currentScale * (targetRevenue / currentScenarioRevenue);
    const requiredAverage = rawAverage * requiredScale;
    const totalPct = (requiredScale - 1) * 100;
    const additionalPct = (requiredScale / currentScale - 1) * 100;
    return {
      possible: true,
      targetRevenue,
      requiredScale,
      requiredAverage,
      totalPct,
      additionalPct,
      recoveredScenarioRevenue: targetRevenue
    };
  }

  // 고정단가 모드는 할인시간대 단가가 현행요금 스케일과 독립적일 수 있어 수치적으로 해를 탐색함.
  const revenueAt = (scale) => scenarioRevenueAtCurrentTariffScale(controls, scale);
  let lo = 0;
  let hi = Math.max(1, currentScale || 1);
  let revHi = revenueAt(hi);
  let guard = 0;
  while (revHi < targetRevenue && guard < 40) {
    hi *= 2;
    revHi = revenueAt(hi);
    guard += 1;
  }
  if (!Number.isFinite(revHi) || revHi < targetRevenue) {
    return { possible: false, reason: "현행요금 인상만으로 기준매출 보전 수준을 찾지 못했습니다." };
  }

  for (let i = 0; i < 42; i += 1) {
    const mid = (lo + hi) / 2;
    const rev = revenueAt(mid);
    if (rev >= targetRevenue) hi = mid;
    else lo = mid;
  }
  const requiredScale = (lo + hi) / 2;
  const requiredAverage = rawAverage * requiredScale;
  const totalPct = (requiredScale - 1) * 100;
  const additionalPct = currentScale > 0 ? (requiredScale / currentScale - 1) * 100 : null;
  return {
    possible: true,
    targetRevenue,
    requiredScale,
    requiredAverage,
    totalPct,
    additionalPct,
    recoveredScenarioRevenue: revenueAt(requiredScale)
  };
}

function renderKpis(result) {
  const deltaClass = result.revenueDelta >= 0 ? "positive" : "negative";
  const revenuePct = result.currentRevenue ? result.revenueDelta / result.currentRevenue * 100 : 0;
  const peakPct = result.peakCurrentKwh ? result.peakDelta / result.peakCurrentKwh * 100 : 0;
  const targetPct = result.targetWindowCurrentKwh ? result.targetWindowDelta / result.targetWindowCurrentKwh * 100 : 0;
  const recovery = findCurrentTariffRevenueRecovery(result);
  const recoveryCard = recovery.possible
    ? {
        label: "기준매출 보전 필요 현행 평균단가",
        value: `${number(recovery.requiredAverage, 1)}원/kWh`,
        sub: `원요금 대비 ${formatSignedPctOne(recovery.totalPct)} · 현재 설정 대비 ${formatSignedPctOne(recovery.additionalPct)} · ${formatWon(recovery.targetRevenue)} 보전`,
        cls: "recovery"
      }
    : {
        label: "기준매출 보전 필요 현행 평균단가",
        value: "계산 불가",
        sub: recovery.reason,
        cls: "recovery"
      };
  const cards = [
    { label: "현행 전력량요금 매출", value: formatWon(result.currentRevenue), sub: `${formatKwh(result.currentKwh)} · 기본요금 제외` },
    { label: "신규요금 적용 후 매출", value: formatWon(result.scenarioRevenue), sub: `${formatKwh(result.scenarioKwh)} · 참여율 ${Math.round(result.controls.participation * 100)}%` },
    recoveryCard,
    { label: "매출 증감", value: `${result.revenueDelta >= 0 ? "+" : ""}${formatWon(result.revenueDelta)}`, sub: `${formatSignedPct(revenuePct)} · 현행 대비`, cls: `delta ${deltaClass}` },
    { label: "할인 적용 사용량", value: formatKwh(result.discountKwh), sub: `${timeRangeText(result.controls.discountStart, result.controls.discountEnd)} 참여고객 기준` },
    { label: "부하 이전량", value: formatKwh(result.shiftedKwh), sub: SEG_KEYS.filter((k) => segMatches(k, result.controls.filterType)).map((k) => `${SEGMENTS[k].short} ${Math.round(result.controls.shift[k] * 100)}%`).join(" · ") },
    { label: "최대부하 시간대 변화", value: `${result.peakDelta >= 0 ? "+" : ""}${formatKwh(result.peakDelta)}`, sub: `${formatSignedPct(peakPct)} · 경부하화 기준 반영`, cls: `delta ${result.peakDelta <= 0 ? "positive" : "negative"}` },
    { label: "할인시간대 부하 변화", value: `${result.targetWindowDelta >= 0 ? "+" : ""}${formatKwh(result.targetWindowDelta)}`, sub: `${formatSignedPct(targetPct)} · ${timeRangeText(result.controls.discountStart, result.controls.discountEnd)}` },
    { label: "연중 최대 시간사용량 변화", value: `${formatKwh(result.annualMaxScenarioHourKwh - result.annualMaxCurrentHourKwh)}`, sub: `현행 ${formatKwh(result.annualMaxCurrentHourKwh)} → 변경 ${formatKwh(result.annualMaxScenarioHourKwh)}` }
  ];
  $("kpiGrid").innerHTML = cards.map(card => `
    <article class="kpi ${card.cls || ""}">
      <div class="label">${card.label}</div>
      <div class="value">${card.value}</div>
      <div class="sub">${card.sub}</div>
    </article>
  `).join("");
}

function renderSmpPurchaseImpact(result) {
  const delta = result.purchaseCostDelta;
  const pct = result.currentPurchaseCost ? delta / result.currentPurchaseCost * 100 : 0;
  const perShiftKwh = result.shiftedKwh ? delta / result.shiftedKwh : 0;
  const deltaClass = delta <= 0 ? "positive" : "negative";
  const missingNote = result.missingSmpHours > 0
    ? ` · SMP 누락 ${number(result.missingSmpHours, 0)}건`
    : "";

  const items = [
    {
      label: "기준안 SMP 기반 구입비",
      value: formatWon(result.currentPurchaseCost),
      sub: `2025 ${REGION_LABEL[result.controls.region]} SMP × 기준 시간대별 사용량${missingNote}`
    },
    {
      label: "신규요금 SMP 기반 구입비",
      value: formatWon(result.scenarioPurchaseCost),
      sub: `부하이전 후 사용량 × 동일 시간대 SMP${missingNote}`
    },
    {
      label: "SMP 기반 구입비 영향",
      value: formatSignedWon(delta),
      sub: `${formatSignedPct(pct)} · 사용량 감소시간 절감 ${formatSignedWon(result.purchaseCostDecrease)} · 사용량 증가시간 부담 ${formatSignedWon(result.purchaseCostIncrease)} · 이전 1kWh당 ${formatSignedUnitPrice(perShiftKwh)}`,
      cls: `delta ${deltaClass}`
    }
  ];

  $("smpGrid").innerHTML = items.map((item) => `
    <article class="smp-item ${item.cls || ""}">
      <span>${item.label}</span>
      <strong>${item.value}</strong>
      <em>${item.sub}</em>
    </article>
  `).join("");
}

function renderCharts(result) {
  if (!window.Chart) return;
  const hourLabels = result.hourly.map(row => `${String(row.hour).padStart(2,"0")}:00`);
  const currentHourly = result.hourly.map(row => round(row.avgCurrentKwh, 1));
  const scenarioHourly = result.hourly.map(row => round(row.avgScenarioKwh, 1));
  const monthLabels = result.monthly.map(row => `${row.month}월`);
  const currentMonthly = result.monthly.map(row => round(row.currentRevenue / 100000000, 3));
  const scenarioMonthly = result.monthly.map(row => round(row.scenarioRevenue / 100000000, 3));

  if (!hourlyChart) {
    hourlyChart = new Chart($("hourlyChart"), {
      type: "line",
      data: { labels: hourLabels, datasets: [
        { label: "현행 평균 kWh", data: currentHourly, borderWidth: 2, tension: .25 },
        { label: "신규 평균 kWh", data: scenarioHourly, borderWidth: 2, tension: .25 }
      ]},
      options: chartOptions("평균 kWh")
    });
  } else {
    hourlyChart.data.labels = hourLabels;
    hourlyChart.data.datasets[0].data = currentHourly;
    hourlyChart.data.datasets[1].data = scenarioHourly;
    hourlyChart.update();
  }

  if (!monthlyChart) {
    monthlyChart = new Chart($("monthlyChart"), {
      type: "bar",
      data: { labels: monthLabels, datasets: [
        { label: "현행 매출(억 원)", data: currentMonthly, borderWidth: 1 },
        { label: "신규 매출(억 원)", data: scenarioMonthly, borderWidth: 1 }
      ]},
      options: chartOptions("억 원")
    });
  } else {
    monthlyChart.data.labels = monthLabels;
    monthlyChart.data.datasets[0].data = currentMonthly;
    monthlyChart.data.datasets[1].data = scenarioMonthly;
    monthlyChart.update();
  }
}

function chartOptions(yTitle) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { position: "bottom", labels: { boxWidth: 12, boxHeight: 12, padding: 12 } },
      tooltip: { callbacks: { label: ctx => `${ctx.dataset.label}: ${number(ctx.raw)}` } }
    },
    scales: {
      y: { title: { display: true, text: yTitle }, ticks: { callback: value => number(value) } },
      x: { ticks: { maxRotation: 0, autoSkip: true } }
    }
  };
}

function renderTables(result) {
  renderDecompTable(result);
  renderPeriodTable(result);
  renderHourlyTable(result);
}

function renderDecompTable(result) {
  const rows = [
    ["현행 전력량요금 매출", result.currentRevenue, "기준선"],
    ["단가·할인 효과", result.priceEffect, "부하이전 전, 참여고객에 신규요금 적용"],
    ["부하이전 효과", result.shiftEffect, "이전 후 시간대별 사용량 재배분"],
    ["신규요금 적용 후 매출", result.scenarioRevenue, "단가·할인 및 부하이전 반영"],
    ["총 매출 증감", result.revenueDelta, `${formatSignedPct(result.currentRevenue ? result.revenueDelta/result.currentRevenue*100 : 0)}`]
  ];
  $("decompTable").innerHTML = `
    <thead><tr><th>구분</th><th>금액</th><th>비고</th></tr></thead>
    <tbody>${rows.map((r, idx) => `
      <tr><td data-label="구분">${r[0]}</td><td data-label="금액">${idx === 0 || idx === 3 ? formatWon(r[1]) : formatSignedWon(r[1])}</td><td data-label="비고">${r[2]}</td></tr>
    `).join("")}</tbody>`;
}

function renderPeriodTable(result) {
  const rows = Object.keys(PERIOD_LABEL).map(key => {
    const p = result.period[key];
    return [PERIOD_LABEL[key], p.currentKwh, p.scenarioKwh, p.scenarioKwh - p.currentKwh, p.currentRevenue, p.scenarioRevenue, p.scenarioRevenue - p.currentRevenue];
  });
  $("periodTable").innerHTML = `
    <thead><tr><th>시간대</th><th>현행 사용량</th><th>변경 사용량</th><th>사용량 증감</th><th>현행 매출</th><th>변경 매출</th><th>매출 증감</th></tr></thead>
    <tbody>${rows.map(r => `
      <tr><td data-label="시간대">${r[0]}</td><td data-label="현행 사용량">${formatKwh(r[1])}</td><td data-label="변경 사용량">${formatKwh(r[2])}</td><td data-label="사용량 증감">${formatSignedKwh(r[3])}</td><td data-label="현행 매출">${formatWon(r[4])}</td><td data-label="변경 매출">${formatWon(r[5])}</td><td data-label="매출 증감">${formatSignedWon(r[6])}</td></tr>
    `).join("")}</tbody>`;
}

function renderHourlyTable(result) {
  $("hourlyTable").innerHTML = `
    <thead><tr><th>시각</th><th>현행 평균부하</th><th>변경 평균부하</th><th>평균부하 증감</th><th>연간 사용량 증감</th><th>SMP 기반 구입비 영향</th><th>현행 매출</th><th>변경 매출</th><th>매출 증감</th></tr></thead>
    <tbody>${result.hourly.map(row => `
      <tr><td data-label="시각">${String(row.hour).padStart(2,"0")}:00~${String((row.hour+1)%24).padStart(2,"0")}:00</td><td data-label="현행 평균부하">${number(row.avgCurrentKwh)} kWh</td><td data-label="변경 평균부하">${number(row.avgScenarioKwh)} kWh</td><td data-label="평균부하 증감">${formatSignedKwh(row.avgScenarioKwh - row.avgCurrentKwh)}</td><td data-label="연간 사용량 증감">${formatSignedKwh(row.annualKwhDelta)}</td><td data-label="SMP 기반 구입비 영향">${formatSignedWon(row.smpPurchaseImpact)}</td><td data-label="현행 매출">${formatWon(row.currentRevenue)}</td><td data-label="변경 매출">${formatWon(row.scenarioRevenue)}</td><td data-label="매출 증감">${formatSignedWon(row.scenarioRevenue - row.currentRevenue)}</td></tr>
    `).join("")}</tbody>`;
}

function setRevenueNeutralAdjustment() {
  const info = calculateRevenueNeutralAdjustment(getControls());
  if (!info || !Number.isFinite(info.roundedAdj)) {
    alert(info?.reason || "매출중립 조정률을 계산할 수 없습니다.");
    return;
  }

  const config = PAIRED_CONTROLS.find((item) => item.rangeId === "nonDiscountAdj");
  setPairedControlValue(config, info.roundedAdj);
  update();

  if (!info.possible) alert(info.reason);
}

function downloadHourlyCsv() {
  if (!lastResult) return;
  const header = ["hour","current_avg_kwh","scenario_avg_kwh","delta_avg_kwh","annual_delta_kwh","smp_purchase_impact_won","current_revenue_won","scenario_revenue_won","delta_revenue_won"];
  const rows = lastResult.hourly.map(row => [
    `${String(row.hour).padStart(2,"0")}:00`,
    round(row.avgCurrentKwh, 3),
    round(row.avgScenarioKwh, 3),
    round(row.avgScenarioKwh - row.avgCurrentKwh, 3),
    round(row.annualKwhDelta, 3),
    round(row.smpPurchaseImpact, 0),
    round(row.currentRevenue, 0),
    round(row.scenarioRevenue, 0),
    round(row.scenarioRevenue - row.currentRevenue, 0)
  ]);
  const csv = [header, ...rows].map(cols => cols.join(",")).join("\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  saveDataUrl(blob, `ev_tariff_hourly_${lastResult.controls.region}_${stamp()}.csv`);
}

/* ===== 결과 엑셀 내보내기 (외부 라이브러리 없이 .xlsx 작성 · 수식 포함) ===== */
const XLSXW=(()=>{
 const enc=new TextEncoder(),esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
 const crcT=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
 const crc=b=>{let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=crcT[(c^b[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0};
 function zip(files){const parts=[],cd=[];let off=0;
  for(const [name,str] of files){const nb=enc.encode(name),data=enc.encode(str),c=crc(data),h=new DataView(new ArrayBuffer(30));
   h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x0800,true);h.setUint16(8,0,true);h.setUint32(14,c,true);h.setUint32(18,data.length,true);h.setUint32(22,data.length,true);h.setUint16(26,nb.length,true);
   parts.push(new Uint8Array(h.buffer),nb,data);
   const e=new DataView(new ArrayBuffer(46));e.setUint32(0,0x02014b50,true);e.setUint16(4,20,true);e.setUint16(6,20,true);e.setUint16(8,0x0800,true);e.setUint32(16,c,true);e.setUint32(20,data.length,true);e.setUint32(24,data.length,true);e.setUint16(28,nb.length,true);e.setUint32(42,off,true);
   cd.push(new Uint8Array(e.buffer),nb);off+=30+nb.length+data.length}
  const cdLen=cd.reduce((a,b)=>a+b.length,0),end=new DataView(new ArrayBuffer(22));end.setUint32(0,0x06054b50,true);end.setUint16(8,files.length,true);end.setUint16(10,files.length,true);end.setUint32(12,cdLen,true);end.setUint32(16,off,true);
  return new Blob([...parts,...cd,new Uint8Array(end.buffer)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})}
 const col=n=>{let s='';n++;while(n){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26)}return s};
 // 스타일: 0 기본 1 머리글 2 #,##0 3 0.00% 4 #,##0.00 5 강조 #,##0 6 줄바꿈 글 7 제목 8 강조 % 9 0.0000 10 입력값(파랑) #,##0 11 입력값 %
 const STY=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="#,##0.00"/><numFmt numFmtId="166" formatCode="0.0000"/></numFmts><fonts count="4"><font><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="13"/><name val="맑은 고딕"/></font><font><sz val="10"/><color rgb="FF1D4ED8"/><name val="맑은 고딕"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F7"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="12"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"><alignment wrapText="1" vertical="center"/></xf><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="10" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" fillId="3" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf fontId="2" applyFont="1"/><xf numFmtId="10" fontId="1" fillId="3" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="166" applyNumberFormat="1"/><xf numFmtId="164" fontId="3" applyNumberFormat="1" applyFont="1"/><xf numFmtId="10" fontId="3" applyNumberFormat="1" applyFont="1"/></cellXfs></styleSheet>`;
 function sheetXml(sh){const rows=[];let maxC=0;
  sh.rows.forEach((r,ri)=>{if(!r)return;const cs=[];r.forEach((c,ci)=>{if(c==null)return;maxC=Math.max(maxC,ci);const ref=col(ci)+(ri+1);let o=typeof c==='object'&&!Array.isArray(c)?c:{v:c};const s=o.s?` s="${o.s}"`:'';
    if(o.f!=null){const v=Number.isFinite(o.v)?`<v>${o.v}</v>`:'';cs.push(`<c r="${ref}"${s}><f>${esc(o.f)}</f>${v}</c>`)}
    else if(typeof o.v==='number'){if(Number.isFinite(o.v))cs.push(`<c r="${ref}"${s}><v>${o.v}</v></c>`)}
    else if(typeof o.v==='boolean')cs.push(`<c r="${ref}"${s} t="b"><v>${o.v?1:0}</v></c>`);
    else if(o.v!=null&&o.v!=='')cs.push(`<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(o.v)}</t></is></c>`)});
   rows.push(`<row r="${ri+1}">${cs.join('')}</row>`)});
  const cols=sh.cols?`<cols>${sh.cols.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols>`:'';
  const pane=sh.freeze?`<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sh.freeze}" topLeftCell="A${sh.freeze+1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`:'';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${pane}${cols}<sheetData>${rows.join('')}</sheetData></worksheet>`}
 function build(sheets,names){
  const files=[['[Content_Types].xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
   ['_rels/.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
   ['xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s,i)=>`<sheet name="${esc(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets><definedNames>${Object.entries(names).map(([k,v])=>`<definedName name="${esc(k)}">${esc(v)}</definedName>`).join('')}</definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
   ['xl/_rels/workbook.xml.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
   ['xl/styles.xml',STY]];
  sheets.forEach((s,i)=>files.push([`xl/worksheets/sheet${i+1}.xml`,sheetXml(s)]));
  return zip(files)}
 return {build,col};
})();

function saveDataUrl(blob, name) {
  // 사내망(인터넷 차단·Blob URL 제한)에서도 내려받도록 data: URL 사용
  const fr = new FileReader();
  fr.onload = () => {
    const a = document.createElement("a");
    a.href = fr.result;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  fr.readAsDataURL(blob);
}

function stamp() {
  const t = new Date(), p = (v) => String(v).padStart(2, "0");
  return `${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}_${p(t.getHours())}${p(t.getMinutes())}`;
}

function buildXlsx(result) {
  const c = result.controls;
  const T = (v, s) => ({ v, s });
  const F = (f, v, s = 2) => ({ f, v, s });
  const H = (v) => ({ v, s: 1 });
  const sel = (id) => { const el = $(id); return el && el.selectedOptions && el.selectedOptions[0] ? el.selectedOptions[0].textContent : ""; };
  const inputs = [
    ["분석 지역", REGION_LABEL[c.region]],
    ["분석 대상", sel("filterType")],
    ...SEG_KEYS.map((k) => [`${SEGMENTS[k].label} 현행 요금`, RATE_TABLES[segTariffKey(k, c)].label]),
    ["요금제별 사용량", REAL_SEGMENTS ? "요금제별 실제 자료" : `임시 배정(완속 중 충전사업자용 ${Math.round(mapShares().slow * 100)}%, 급속 중 충전사업자용 ${Math.round(mapShares().fast * 100)}%)`],
    ["현행요금 조정 방식", sel("currentTariffAdjMode")],
    ["현행요금 조정 배율(×)", { v: c.currentTariffScale, s: 9 }],
    ["현행 연평균 단가(원기준, 원/kWh)", { v: c.currentTariffOriginalAvg, s: 4 }],
    ["봄·가을 주말 11~14시 50% 할인", c.applyWeekendDiscount ? "반영" : "미반영"],
    ["신규 할인과 주말할인 중복", c.allowStacking ? "허용" : "미허용"],
    ["신규 할인시간", timeRangeText(c.discountStart, c.discountEnd)],
    ["할인 방식", sel("pricingMode")],
    ["할인율(%)", { v: c.discountPct, s: 4 }],
    ["고정 단가(원/kWh)", { v: c.fixedPrice, s: 4 }],
    ["할인시간 외 단가 조정률(%)", { v: c.nonDiscountAdj, s: 4 }],
    ["요금제 참여율", { v: c.participation, s: 3 }],
    ...SEG_KEYS.map((k) => [`${SEGMENTS[k].label} 이전율`, { v: c.shift[k], s: 3 }]),
    ["이전 원천 시간대", c.sourcePeriods.map((p) => PERIOD_LABEL[p]).join("·") || "없음"],
    ["할인시간 내 배분 방식", sel("distributionMode")],
    ["분석 일수(평균부하 산정)", { v: result.dayCount, s: 2 }],
    ["SMP", `2025년 ${REGION_LABEL[c.region]} 시간대별 SMP(사용량 증감 × 해당 시각 SMP)`],
    ["작성", `PRAS-EV v2.15 · ${new Date().toLocaleString("ko-KR")}`]
  ];
  const condRows = [[T("전기차 요금설계 시뮬레이션 — 입력 조건", 7)], [H("항목"), H("값")], ...inputs.map(([k, v]) => [k, v])];
  const DAYS = `'조건'!$B$${3 + inputs.findIndex((r) => r[0].startsWith("분석 일수"))}`;
  const SCALE = `'조건'!$B$${3 + inputs.findIndex((r) => r[0].startsWith("현행요금 조정 배율"))}`;

  // 시간대별(24h)
  const hr = [[T("시간대별 결과(연간 합계, 평균부하는 1일 평균)", 7)], ["사용량 kWh · 매출·구입비 원 · 파란 글씨는 시뮬레이터 계산값, 검은 글씨는 엑셀 수식"],
    ["시각", "현행 사용량", "변경 사용량", "사용량 증감", "현행 평균부하", "변경 평균부하", "현행 매출", "변경 매출", "매출 증감", "현행 평균단가", "변경 평균단가", "현행 SMP 구입비", "변경 SMP 구입비", "SMP 구입비 영향", "현행 평균 SMP"].map(H)];
  const R0 = 4;
  result.hourly.forEach((row, i) => {
    const r = R0 + i;
    hr.push([
      `${String(row.hour).padStart(2, "0")}:00~${String((row.hour + 1) % 24).padStart(2, "0")}:00`,
      { v: row.currentKwh, s: 10 }, { v: row.scenarioKwh, s: 10 },
      F(`C${r}-B${r}`, row.scenarioKwh - row.currentKwh),
      F(`B${r}/${DAYS}`, row.avgCurrentKwh), F(`C${r}/${DAYS}`, row.avgScenarioKwh),
      { v: row.currentRevenue, s: 10 }, { v: row.scenarioRevenue, s: 10 },
      F(`H${r}-G${r}`, row.scenarioRevenue - row.currentRevenue),
      F(`IFERROR(G${r}/B${r},0)`, row.currentKwh ? row.currentRevenue / row.currentKwh : 0, 4),
      F(`IFERROR(H${r}/C${r},0)`, row.scenarioKwh ? row.scenarioRevenue / row.scenarioKwh : 0, 4),
      { v: row.currentSmpCost, s: 10 }, { v: row.scenarioSmpCost, s: 10 },
      F(`M${r}-L${r}`, row.scenarioSmpCost - row.currentSmpCost),
      F(`IFERROR(L${r}/B${r},0)`, row.currentKwh ? row.currentSmpCost / row.currentKwh : 0, 4)
    ]);
  });
  const RT = R0 + 24, RL = RT - 1;
  const sum = (col) => F(`SUM(${col}${R0}:${col}${RL})`, null, 5);
  hr.push([{ v: "합계", s: 1 }, sum("B"), sum("C"), sum("D"), sum("E"), sum("F"), sum("G"), sum("H"), sum("I"),
    F(`IFERROR(G${RT}/B${RT},0)`, null, 4), F(`IFERROR(H${RT}/C${RT},0)`, null, 4), sum("L"), sum("M"), sum("N"), F(`IFERROR(L${RT}/B${RT},0)`, null, 4)]);

  // 부하시간대별
  const pr = [[T("부하시간대별 사용량·매출 변화", 7)], ["경부하·중간부하·최대부하는 요일 규칙(토요일 최대→중간, 일·공휴일 경부하) 반영"],
    ["시간대", "현행 사용량", "변경 사용량", "사용량 증감", "증감률", "현행 매출", "변경 매출", "매출 증감", "현행 평균단가", "변경 평균단가"].map(H)];
  P.forEach((key, i) => {
    const r = 4 + i, p = result.period[key];
    pr.push([PERIOD_LABEL[key], { v: p.currentKwh, s: 10 }, { v: p.scenarioKwh, s: 10 }, F(`C${r}-B${r}`, p.scenarioKwh - p.currentKwh),
      F(`IFERROR(D${r}/B${r},0)`, null, 3), { v: p.currentRevenue, s: 10 }, { v: p.scenarioRevenue, s: 10 }, F(`G${r}-F${r}`, p.scenarioRevenue - p.currentRevenue),
      F(`IFERROR(F${r}/B${r},0)`, null, 4), F(`IFERROR(G${r}/C${r},0)`, null, 4)]);
  });
  pr.push([{ v: "합계", s: 1 }, F("SUM(B4:B6)", null, 5), F("SUM(C4:C6)", null, 5), F("SUM(D4:D6)", null, 5), F("IFERROR(D7/B7,0)", null, 8), F("SUM(F4:F6)", null, 5), F("SUM(G4:G6)", null, 5), F("SUM(H4:H6)", null, 5), F("IFERROR(F7/B7,0)", null, 4), F("IFERROR(G7/C7,0)", null, 4)]);

  // 월별
  const mr = [[T("월별 전력량요금 매출(기본요금 제외)", 7)], [""], ["월", "현행 사용량", "변경 사용량", "현행 매출", "변경 매출", "매출 증감", "증감률"].map(H)];
  result.monthly.forEach((m, i) => {
    const r = 4 + i;
    mr.push([`${m.month}월`, { v: m.currentKwh, s: 10 }, { v: m.scenarioKwh, s: 10 }, { v: m.currentRevenue, s: 10 }, { v: m.scenarioRevenue, s: 10 }, F(`E${r}-D${r}`, m.scenarioRevenue - m.currentRevenue), F(`IFERROR(F${r}/D${r},0)`, null, 3)]);
  });
  mr.push([{ v: "합계", s: 1 }, F("SUM(B4:B15)", null, 5), F("SUM(C4:C15)", null, 5), F("SUM(D4:D15)", null, 5), F("SUM(E4:E15)", null, 5), F("SUM(F4:F15)", null, 5), F("IFERROR(F16/D16,0)", null, 8)]);

  // 요금표
  const tr = [[T("적용 요금표(2026.4.16 전기자동차 충전전력요금, 원/kWh)", 7)], ["조정 후 단가 = 원단가 × 현행요금 조정 배율(조건 시트)"], ["구분", "요금제", "계절", "시간대", "원단가", "조정 후 단가"].map(H)];
  let tri = 4;
  SEG_KEYS.map((k) => [SEGMENTS[k].label, segTariffKey(k, c)]).forEach(([kind, key]) => {
    for (const sKey of ["summer", "springfall", "winter"]) for (const p of P) {
      tr.push([kind, RATE_TABLES[key].label, SEASON_LABEL[sKey], PERIOD_LABEL[p], { v: RATE_TABLES[key].season[sKey][p], s: 4 }, F(`E${tri}*${SCALE}`, RATE_TABLES[key].season[sKey][p] * c.currentTariffScale, 4)]);
      tri += 1;
    }
  });

  // 요약
  const HS = "'시간대별'";
  const sm = [[T("전기차 요금설계 시뮬레이션 — 요약", 7)], [`${REGION_LABEL[c.region]} · ${sel("filterType")} · 할인시간 ${timeRangeText(c.discountStart, c.discountEnd)} · ${pricingConditionLabel(c)} · 참여율 ${Math.round(c.participation * 100)}%`],
    ["항목", "값", "산식·설명"].map(H),
    ["현행 전력량요금 매출(원)", F(`${HS}!G${RT}`, result.currentRevenue, 5), "시간대별 시트 현행 매출 합계"],
    ["신규요금 적용 후 매출(원)", F(`${HS}!H${RT}`, result.scenarioRevenue, 5), "시간대별 시트 변경 매출 합계"],
    ["매출 증감(원)", F("B5-B4", result.revenueDelta, 5), "변경 − 현행"],
    ["매출 증감률", F("IFERROR(B6/B4,0)", null, 8), "매출 증감 ÷ 현행 매출"],
    ["  ① 단가·할인 효과(원)", { v: result.priceEffect, s: 10 }, "부하이전 전, 참여고객에 신규요금 적용"],
    ["  ② 부하이전 효과(원)", { v: result.shiftEffect, s: 10 }, "이전 후 시간대별 사용량 재배분"],
    ["  검산(①+②−매출 증감)", F("B8+B9-B6", 0, 4), "0이면 요인분해가 맞음"],
    ["현행 SMP 기반 구입비(원)", F(`${HS}!L${RT}`, result.currentPurchaseCost, 5), `2025년 ${REGION_LABEL[c.region]} SMP × 현행 사용량`],
    ["변경 SMP 기반 구입비(원)", F(`${HS}!M${RT}`, result.scenarioPurchaseCost, 5), "같은 SMP × 변경 사용량"],
    ["SMP 기반 구입비 영향(원)", F("B12-B11", result.purchaseCostDelta, 5), "양수면 구입비 증가"],
    ["한전 순영향(원)", F("B6-B13", result.revenueDelta - result.purchaseCostDelta, 5), "매출 증감 − 구입비 영향(기본요금·고정비 제외)"],
    ["부하 이전량(kWh)", { v: result.shiftedKwh, s: 10 }, "참여고객 원천 시간대 사용량 × 이전율"],
    ["현행 연평균 단가(원/kWh)", F(`IFERROR(B4/${HS}!B${RT},0)`, null, 4), "현행 매출 ÷ 현행 사용량"],
    ["변경 연평균 단가(원/kWh)", F(`IFERROR(B5/${HS}!C${RT},0)`, null, 4), "변경 매출 ÷ 변경 사용량"]
  ];

  // 수준 설계
  const L = computeLevel(c);
  const lv = [[T("요금제별 기본요금·전력량요금 수준 설계(현행 사용량 기준)", 7)], ["파란 글씨(계약전력·설계 단가·조정률)를 바꾸면 수식으로 다시 계산됩니다. 기본요금 = 단가 × 계약전력 × 12"],
    ["요금제", "현행 요금", "사용량(kWh)", "계약전력(kW)", "현행 기본요금 단가", "현행 기본요금", "현행 전력량요금", "현행 합계", "현행 평균단가", "설계 기본요금 단가", "설계 전력량요금 조정률", "설계 기본요금", "설계 전력량요금", "설계 합계", "증감", "설계 평균단가", "기본요금 비중"].map(H)];
  SEG_KEYS.forEach((k, i) => {
    const r = L.rows[k], n = 4 + i;
    lv.push([SEGMENTS[k].label, r.tariff, { v: r.kwh, s: 10 }, { v: r.kw, s: 10 }, { v: r.rate0, s: 2 }, F(`E${n}*D${n}*12`, r.b0, 2), { v: r.e0, s: 10 }, F(`F${n}+G${n}`, r.t0, 2), F(`IFERROR(H${n}/C${n},0)`, null, 4),
      { v: r.rate1, s: 10 }, { v: r.adj / 100, s: 11 }, F(`J${n}*D${n}*12`, r.b1, 2), F(`G${n}*(1+K${n})`, r.e1, 2), F(`L${n}+M${n}`, r.t1, 2), F(`N${n}-H${n}`, r.t1 - r.t0, 2), F(`IFERROR(N${n}/C${n},0)`, null, 4), F(`IFERROR(L${n}/N${n},0)`, null, 3)]);
  });
  lv.push([{ v: "합계", s: 1 }, "", F("SUM(C4:C7)", null, 5), F("SUM(D4:D7)", null, 5), "", F("SUM(F4:F7)", null, 5), F("SUM(G4:G7)", null, 5), F("SUM(H4:H7)", null, 5), F("IFERROR(H8/C8,0)", null, 4), "", "", F("SUM(L4:L7)", null, 5), F("SUM(M4:M7)", null, 5), F("SUM(N4:N7)", null, 5), F("N8-H8", null, 5), F("IFERROR(N8/C8,0)", null, 4), F("IFERROR(L8/N8,0)", null, 8)]);
  lv.push([]); lv.push(["매출중립 전력량요금 조정률 = (현행 합계 − 설계 기본요금) ÷ 현행 전력량요금 − 1"]);
  SEG_KEYS.forEach((k, i) => { const n = 4 + i; lv.push([`${SEGMENTS[k].label} 매출중립 조정률`, F(`IFERROR((H${n}-L${n})/G${n}-1,0)`, null, 3)]); });

  // 선택요금 이동
  const O = computeOptions(c);
  const op = [[T("충전사업자용 선택요금 이동 분석", 7)], [`이동 고객 비율 ${Math.round(O.move * 100)}% · 이동 후 최대부하→경부하 이전율 ${Math.round(O.shiftPct * 100)}% · 기본요금은 선택 간 동일`],
    ["요금제", "현재 선택", "이동 후 선택", "현재 전력량요금", "이동 후 전력량요금(이동분 반영)", "한전 매출 변화", "사업자 요금 절감", "SMP 구입비 변화", "한전 순영향"].map(H)];
  let on = 4;
  ["svc_low", "svc_high"].forEach((k) => {
    const S = O.seg[k];
    if (!S.has) return;
    [1, 2, 3, 4].forEach((j) => {
      const cc = S.cell(S.cur, j);
      op.push([SEGMENTS[k].label, OPT_LABEL[S.cur], OPT_LABEL[j], { v: S.stay[S.cur].rev, s: 10 }, { v: S.stay[S.cur].rev + cc.dRev, s: 10 }, F(`E${on}-D${on}`, cc.dRev, 2), F(`-F${on}`, cc.save, 2), { v: cc.dSmp, s: 10 }, F(`F${on}-H${on}`, cc.net, 2)]);
      on += 1;
    });
  });
  op.push([]); op.push(["선택요금별 연 전력량요금(이동·이전 없음, 원)"]);
  ["svc_low", "svc_high"].forEach((k) => { const S = O.seg[k]; if (!S.has) return; op.push([SEGMENTS[k].label, ...[1, 2, 3, 4].map((o) => `${OPT_LABEL[o]}`)]); op.push(["", ...[1, 2, 3, 4].map((o) => ({ v: S.stay[o].rev, s: 10 }))]); });

  const sheets = [
    { name: "요약", rows: sm, cols: [30, 20, 52] },
    { name: "조건", rows: condRows, cols: [34, 60] },
    { name: "시간대별", rows: hr, cols: [14, 15, 15, 14, 13, 13, 15, 15, 14, 12, 12, 15, 15, 14, 12], freeze: 3 },
    { name: "부하시간대별", rows: pr, cols: [12, 15, 15, 14, 10, 15, 15, 14, 12, 12], freeze: 3 },
    { name: "월별", rows: mr, cols: [8, 15, 15, 15, 15, 14, 10], freeze: 3 },
    { name: "요금표", rows: tr, cols: [20, 36, 20, 10, 10, 12], freeze: 3 },
    { name: "수준설계", rows: lv, cols: [20, 20, 14, 12, 12, 15, 15, 15, 10, 12, 12, 15, 15, 15, 14, 10, 10], freeze: 3 },
    { name: "선택요금이동", rows: op, cols: [20, 16, 16, 18, 20, 15, 15, 15, 15], freeze: 3 }
  ];
  return XLSXW.build(sheets, {});
}

function downloadXlsx() {
  if (!lastResult) return;
  const c = lastResult.controls;
  saveDataUrl(buildXlsx(lastResult), `전기차요금_시뮬레이션_${REGION_LABEL[c.region]}_${stamp()}.xlsx`);
}

function formatWon(value) {
  const abs = Math.abs(value);
  if (abs >= 100000000) return `${number(value / 100000000, 1)}억 원`;
  if (abs >= 1000000) return `${number(value / 1000000, 1)}백만 원`;
  return `${number(value, 0)}원`;
}

function formatSignedWon(value) {
  return `${value >= 0 ? "+" : ""}${formatWon(value)}`;
}

function formatUnitPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "–";
  return `${number(n, 1)}원/kWh`;
}

function formatSignedUnitPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "–";
  return `${n >= 0 ? "+" : ""}${number(n, 2)}원/kWh`;
}

function formatKwh(value) {
  const abs = Math.abs(value);
  if (abs >= 1000000) return `${number(value / 1000000, 2)}GWh`;
  if (abs >= 1000) return `${number(value / 1000, 1)}MWh`;
  return `${number(value, 1)}kWh`;
}

function formatSignedKwh(value) {
  return `${value >= 0 ? "+" : ""}${formatKwh(value)}`;
}

function formatSignedPct(value) {
  return `${value >= 0 ? "+" : ""}${number(value, 2)}%`;
}

function formatSignedPctOne(value) {
  const n = Number(value);
  return `${n > 0 ? "+" : ""}${number(n, 1)}%`;
}

function compactNumber(value, maxDigits = 6) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString("ko-KR", { maximumFractionDigits: maxDigits });
}

function number(value, digits = 0) {
  // 호출부가 요청한 소수 자릿수를 그대로 반영한다(정수 표기는 0자리 유지).
  // 이전에는 Math.min(digits,1)로 강제해 number(x,2)로 요청한 "정확 단가"가
  // 소수 1자리로 절삭됐다.
  return Number(value).toLocaleString("ko-KR", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function round(value, digits = 0) {
  const factor = 10 ** digits;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

function timeRangeText(start, end) {
  return `${String(start).padStart(2,"0")}:00–${String(end).padStart(2,"0")}:00`;
}

document.addEventListener("DOMContentLoaded", init);
