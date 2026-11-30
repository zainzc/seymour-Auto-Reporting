const test = require('node:test');
const assert = require('node:assert/strict');

const AirtableService = require('../src/services/airtableService');

test('category prefix lookup compares Airtable text prefixes as quoted strings', async () => {
  const service = new AirtableService({
    token: 'test-token',
    baseId: 'test-base',
    masterTable: 'Master Parts',
    categoryTable: 'Category Definitions'
  });
  let requestOptions;
  service.request = async (_method, _path, options) => {
    requestOptions = options;
    return { records: [] };
  };

  await service.fetchCategoryRecordsByPrefix('638');

  assert.equal(requestOptions.params.filterByFormula, '{IPN Prefix}="638"');
});

test('category identifier lookup ignores repeated whitespace from Airtable', async () => {
  const service = new AirtableService({
    token: 'test-token',
    baseId: 'test-base',
    masterTable: 'Master Parts',
    categoryTable: 'Category Definitions'
  });
  service.request = async () => ({
    records: [
      {
        id: 'rec-category',
        fields: {
          'IPN Prefix': '638',
          'Category Identifier / Conditions & Options': 'CD  & DVD Changer'
        }
      }
    ]
  });

  const matches = await service.fetchCategoryRecordsByPrefixAndIdentifier(
    '638',
    '638-CD & DVD Changer'
  );

  assert.equal(matches.length, 1);
  assert.equal(matches[0].id, 'rec-category');
});
