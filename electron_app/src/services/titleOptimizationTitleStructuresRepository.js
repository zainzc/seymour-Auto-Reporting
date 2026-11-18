const { randomUUID } = require('node:crypto');
const {
  CONFIG_VERSION,
  seedTitleStructuresConfiguration,
  migrateTitleStructuresConfiguration,
  validateStructure,
  hydrateTitleStructuresConfiguration,
  enabledTitleStructures,
  compare
} = require('./titleOptimizationTitleStructuresService');

const fail = (code, message, details = null) => Object.assign(new Error(message), { code, details });

function createTitleOptimizationTitleStructuresRepository(d = {}) {
  const getStored = d.getStored || (() => undefined);
  const setStored = d.setStored || (() => {});
  const actor = async () => {
    try { return String(await (d.getActor ? d.getActor() : 'system') || 'system').trim() || 'system'; }
    catch { return 'system'; }
  };
  const now = d.now || (() => new Date().toISOString());
  const createId = d.createId || (() => `custom-${randomUUID()}`);
  let queue = Promise.resolve();
  let init = null;
  const serial = fn => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };
  const raw = () => getStored();

  async function ensure() {
    const stored = raw();
    if (stored !== undefined) {
      const migrated = migrateTitleStructuresConfiguration(stored, { now: now(), actor: await actor() });
      if (migrated !== stored) setStored(migrated);
      return migrated;
    }
    if (!init) {
      init = (async () => {
        const seeded = seedTitleStructuresConfiguration({ now: now(), actor: await actor() });
        if (raw() === undefined) setStored(seeded);
        return raw();
      })().finally(() => { init = null; });
    }
    return init;
  }

  function mutable(value) {
    if (!value || typeof value !== 'object' || !Array.isArray(value.structures)) {
      throw fail('CONFIG_INVALID', 'Saved Title Structure configuration is malformed and cannot be changed safely.');
    }
    return value;
  }

  function display(value) {
    const hydrated = hydrateTitleStructuresConfiguration(value);
    return {
      version: value.version || CONFIG_VERSION,
      structures: hydrated.structures.filter(item => !item.deletedAt).sort(compare),
      issues: hydrated.issues,
      updatedAt: value.updatedAt || null,
      updatedBy: value.updatedBy || null
    };
  }

  async function load() { return display(await ensure()); }

  function index(value, id) {
    const valid = hydrateTitleStructuresConfiguration(value).structures.find(item => item.id === id && !item.deletedAt);
    return valid ? value.structures.findIndex(item => item?.id === valid.id) : -1;
  }

  async function saveImpl(input) {
    const value = mutable(await ensure());
    const id = input?.id || createId();
    const i = index(value, id);
    const old = i >= 0 ? value.structures[i] : null;
    const at = now();
    const by = await actor();
    const candidate = {
      id,
      structureName: typeof input?.structureName === 'string' ? input.structureName.trim() : input?.structureName,
      appliesTo: typeof input?.appliesTo === 'string' ? input.appliesTo.trim() : input?.appliesTo,
      segments: Array.isArray(input?.segments) ? input.segments.map(item => ({
        ...item,
        label: typeof item.label === 'string' ? item.label.trim() : item.label,
        id: item.id || `segment-${randomUUID()}`,
        optional: item.optional === true
      })) : input?.segments,
      enabled: input?.enabled,
      origin: old?.origin || 'custom',
      seedOrder: old?.seedOrder ?? null,
      note: input?.note == null || input.note === '' ? null : input.note,
      createdAt: old?.createdAt || at,
      createdBy: old?.createdBy || by,
      updatedAt: at,
      updatedBy: by,
      deletedAt: null,
      deletedBy: null
    };
    if (old?.deletedAt) throw fail('DELETED_STRUCTURE', 'Deleted structures cannot be edited.');
    const errors = validateStructure(candidate, value.structures.filter(item => item && item.id !== id && !item.deletedAt));
    if (errors.length) throw fail('VALIDATION_ERROR', 'Please correct the structure fields and try again.', errors);
    const structures = [...value.structures];
    if (i >= 0) structures[i] = candidate;
    else structures.push(candidate);
    setStored({ ...value, version: CONFIG_VERSION, structures, updatedAt: at, updatedBy: by });
    return candidate;
  }

  async function toggleImpl(id, enabled) {
    const value = mutable(await ensure());
    const hydrated = hydrateTitleStructuresConfiguration(value).structures.find(item => item.id === id && !item.deletedAt);
    if (!hydrated) throw fail('NOT_FOUND', 'The structure no longer exists.');
    return saveImpl({ ...hydrated, enabled });
  }

  async function deleteImpl(id) {
    const value = mutable(await ensure());
    const i = index(value, id);
    if (i < 0) throw fail('NOT_FOUND', 'The structure no longer exists.');
    if (value.structures[i].origin !== 'custom') throw fail('PROTECTED_STRUCTURE', 'Client-v5 structures cannot be deleted.');
    const at = now();
    const by = await actor();
    const deleted = { ...value.structures[i], enabled: false, deletedAt: at, deletedBy: by, updatedAt: at, updatedBy: by };
    const structures = [...value.structures];
    structures[i] = deleted;
    setStored({ ...value, version: CONFIG_VERSION, structures, updatedAt: at, updatedBy: by });
    return deleted;
  }

  return {
    load,
    saveStructure: input => serial(() => saveImpl(input)),
    setEnabled: (id, enabled) => serial(() => toggleImpl(id, enabled)),
    softDelete: id => serial(() => deleteImpl(id)),
    getTitleOptimizationTitleStructures: async () => enabledTitleStructures(hydrateTitleStructuresConfiguration(await ensure()))
  };
}

module.exports = { createTitleOptimizationTitleStructuresRepository };
