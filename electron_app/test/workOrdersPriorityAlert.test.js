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

test('marks PRP work orders with the Priority alert consumed by the Puller App', () => {
  const { buildPriorityAlert } = loadWorkOrdersService();

  assert.equal(typeof buildPriorityAlert, 'function');
  assert.equal(buildPriorityAlert(' prp '), 'Priority');
});
