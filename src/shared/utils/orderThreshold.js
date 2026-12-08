const AppError = require('../errors/AppError');

// Default: "one day before not allowed" -> minimum 2 calendar days ahead in IST
// (e.g. ordering on Dec 8 blocks Dec 8 & Dec 9; earliest allowed event date is Dec 10).
// Admin can customize threshold_days to 0, 1, 2, 10, etc. via PUT /api/v1/settings/order_config.
const DEFAULT_THRESHOLD_DAYS = 2;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Converts a Date or date string to YYYY-MM-DD in IST (or preserves literal YYYY-MM-DD).
 */
function toDateOnlyStringIST(input = new Date()) {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) {
      return match[1];
    }
  }

  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    return null;
  }

  const istDate = new Date(d.getTime() + IST_OFFSET_MS);
  return istDate.toISOString().slice(0, 10);
}

function parseDateOnlyUTC(yyyyMmDd) {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function addCalendarDays(yyyyMmDd, daysToAdd) {
  const baseMs = parseDateOnlyUTC(yyyyMmDd);
  const target = new Date(baseMs + Number(daysToAdd) * 24 * 60 * 60 * 1000);
  return target.toISOString().slice(0, 10);
}

function normalizeThresholdDays(rawValue, fallback = DEFAULT_THRESHOLD_DAYS) {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return fallback;
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return Math.min(365, Math.floor(parsed));
}

function buildBookingRules(rawConfig = {}, now = new Date()) {
  const rawThreshold =
    rawConfig.threshold_days ??
    rawConfig.min_advance_days ??
    rawConfig.order_deadline_days;

  const thresholdDays = normalizeThresholdDays(rawThreshold, DEFAULT_THRESHOLD_DAYS);
  const todayDate = toDateOnlyStringIST(now);
  const earliestEventDate = addCalendarDays(todayDate, thresholdDays);

  return {
    threshold_days: thresholdDays,
    min_advance_days: thresholdDays,
    today_date: todayDate,
    earliest_event_date: earliestEventDate
  };
}

/**
 * Validates requested event_date against the admin-configured threshold_days.
 * Throws AppError.badRequest (400) if event_date is earlier than today + threshold_days.
 */
function assertEventDateMeetsThreshold(eventDateInput, rawConfig = {}, now = new Date()) {
  const requestedDate = toDateOnlyStringIST(eventDateInput);
  if (!requestedDate) {
    throw AppError.badRequest('Invalid event_date format. Expected YYYY-MM-DD.');
  }

  const rules = buildBookingRules(rawConfig, now);
  const diffDays = Math.round(
    (parseDateOnlyUTC(requestedDate) - parseDateOnlyUTC(rules.today_date)) / (24 * 60 * 60 * 1000)
  );

  if (diffDays < 0) {
    throw AppError.badRequest(
      `Event date cannot be in the past. Earliest available event date is ${rules.earliest_event_date}.`,
      {
        requested_event_date: requestedDate,
        today_date: rules.today_date,
        threshold_days: rules.threshold_days,
        min_advance_days: rules.min_advance_days,
        earliest_event_date: rules.earliest_event_date
      }
    );
  }

  if (diffDays < rules.threshold_days) {
    throw AppError.badRequest(
      `Orders must be placed at least ${rules.threshold_days} day(s) before the event date. Earliest available event date is ${rules.earliest_event_date}.`,
      {
        requested_event_date: requestedDate,
        today_date: rules.today_date,
        days_in_advance: diffDays,
        threshold_days: rules.threshold_days,
        min_advance_days: rules.min_advance_days,
        earliest_event_date: rules.earliest_event_date
      }
    );
  }

  return rules;
}

module.exports = {
  DEFAULT_THRESHOLD_DAYS,
  toDateOnlyStringIST,
  addCalendarDays,
  normalizeThresholdDays,
  buildBookingRules,
  assertEventDateMeetsThreshold
};
