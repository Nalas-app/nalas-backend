const AppError = require('../../shared/errors/AppError');
const settingsRepository = require('./repository');
const {
  DEFAULT_THRESHOLD_DAYS,
  normalizeThresholdDays,
  buildBookingRules
} = require('../../shared/utils/orderThreshold');

// Keys that are allowed to be read/written via the API
const ALLOWED_KEYS = ['quotation_config', 'business_info', 'smtp_config', 'order_config'];

// Schemas for each key — what fields are valid (others are stripped)
const KEY_SCHEMAS = {
  quotation_config: [
    'labour_cost_per_guest',
    'lpg_cost_per_guest',
    'transport_flat',
    'leaf_cost_per_guest',
    'disposables_cost_per_guest',
    'overhead_percentage',
    'profit_percentage',
    'gst_percentage'
  ],
  business_info: [
    'business_name',
    'gstin',
    'upi_id',
    'upi_payee_name',
    'address',
    'phone',
    'email'
  ],
  smtp_config: ['host', 'port', 'user', 'pass', 'from_name'],
  order_config: ['threshold_days', 'min_advance_days', 'order_deadline_days']
};

class SettingsService {
  async getSetting(key) {
    if (!ALLOWED_KEYS.includes(key)) {
      throw AppError.notFound('Setting');
    }
    const row = await settingsRepository.getSetting(key);

    if (key === 'order_config') {
      const rules = buildBookingRules(row?.value || {});
      return {
        key: 'order_config',
        value: rules,
        updated_at: row?.updated_at || null
      };
    }

    if (!row) throw AppError.notFound('Setting');
    const value = { ...row.value };
    if (key === 'smtp_config') delete value.pass;
    return { key: row.key, value, updated_at: row.updated_at };
  }

  async getAllSettings() {
    const rows = await settingsRepository.getAllSettings();
    const filtered = rows
      .filter(r => ALLOWED_KEYS.includes(r.key))
      .map(r => {
        const value = r.key === 'order_config'
          ? buildBookingRules(r.value || {})
          : { ...r.value };
        if (r.key === 'smtp_config') delete value.pass;
        return { key: r.key, value, updated_at: r.updated_at };
      });

    if (!filtered.some(r => r.key === 'order_config')) {
      filtered.push({
        key: 'order_config',
        value: buildBookingRules({ threshold_days: DEFAULT_THRESHOLD_DAYS }),
        updated_at: null
      });
    }

    return filtered;
  }

  async updateSetting(key, updates) {
    if (!ALLOWED_KEYS.includes(key)) {
      throw AppError.notFound('Setting');
    }

    if (key === 'order_config') {
      const rawVal =
        updates?.threshold_days ??
        updates?.min_advance_days ??
        updates?.order_deadline_days;

      const parsed = Number(rawVal);
      if (rawVal === undefined || rawVal === null || rawVal === '' || !Number.isFinite(parsed) || parsed < 0 || parsed > 365) {
        throw AppError.badRequest('threshold_days must be a valid number between 0 and 365');
      }

      const normalizedDays = normalizeThresholdDays(parsed, DEFAULT_THRESHOLD_DAYS);
      const cleanedOrderConfig = {
        threshold_days: normalizedDays,
        min_advance_days: normalizedDays
      };

      const row = await settingsRepository.upsertSetting(key, cleanedOrderConfig);
      return {
        key: row.key,
        value: buildBookingRules(row.value),
        updated_at: row.updated_at
      };
    }

    // Merge with existing value so partial updates work
    const existing = await settingsRepository.getSetting(key);
    const currentValue = existing ? existing.value : {};
    const merged = { ...currentValue, ...updates };

    // Strip unknown fields
    const allowed = KEY_SCHEMAS[key] || [];
    const cleaned = Object.fromEntries(
      Object.entries(merged).filter(([k]) => allowed.includes(k))
    );

    const row = await settingsRepository.upsertSetting(key, cleaned);
    const value = { ...row.value };
    if (key === 'smtp_config') delete value.pass;
    return { key: row.key, value, updated_at: row.updated_at };
  }
}

module.exports = new SettingsService();
