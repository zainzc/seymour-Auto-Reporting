const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function loadWorkOrdersService() {
  const originalLoad = Module._load;

  try {
    Module._load = function (request, parent, isMain) {
      if (request === '../config/configStore') {
        return { getReportingConfig: () => null, saveReportingConfig: () => {} };
      }
      return originalLoad.call(this, request, parent, isMain);
    };

    const servicePath = require.resolve('../src/services/workOrdersGoogleSheetsSync');
    delete require.cache[servicePath];
    return require(servicePath);
  } finally {
    Module._load = originalLoad;
  }
}

test('routes SS locations to the existing 1st Floor assignee option', () => {
  const { resolveLocationAssigneeLabel } = loadWorkOrdersService();

  assert.equal(typeof resolveLocationAssigneeLabel, 'function');
  assert.equal(resolveLocationAssigneeLabel('SS'), '1st Floor');
  assert.equal(resolveLocationAssigneeLabel('ss-12'), '1st Floor');
});

test('routes 3.XX locations to the existing 2nd/3rd Floor assignee option', () => {
  const { resolveLocationAssigneeLabel } = loadWorkOrdersService();

  assert.equal(resolveLocationAssigneeLabel('3.12'), '2nd/3rd Floor');
});
