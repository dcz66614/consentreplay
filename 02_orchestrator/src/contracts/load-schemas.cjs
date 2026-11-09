'use strict';
/**
 * P015-T002 shared schema loader.
 * Loads the four frozen JSON Schemas into a single Ajv 2020 instance
 * (strict mode + ajv-formats) so cross-file $refs resolve by $id.
 * Used by both `npm run validate:schemas` and `npm run test:contracts`.
 */
const fs = require('fs');
const path = require('path');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');

const CONTRACTS_DIR = __dirname;
const SCHEMA_FILES = [
  'consent-probe.schema.json',
  'replay-scenario.schema.json',
  'network-event.schema.json',
  'replay-report.schema.json',
];

function loadSchemas() {
  // strict: true keeps strict mode on for everything except union types:
  // allowUnionTypes is needed because consent-probe.optedOutValue is
  // deliberately a union (boolean|string|number — the storage value type
  // varies by extension; see its $comment). A union type is legitimate
  // JSON Schema, not a validation hole; the option only silences Ajv's
  // style warning about it.
  const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  addFormats(ajv);
  const schemas = {};
  for (const file of SCHEMA_FILES) {
    const schema = JSON.parse(fs.readFileSync(path.join(CONTRACTS_DIR, 'schemas', file), 'utf8'));
    schemas[file] = schema;
    ajv.addSchema(schema);
  }
  const validators = {};
  for (const file of SCHEMA_FILES) {
    validators[file] = ajv.getSchema(schemas[file].$id);
    if (typeof validators[file] !== 'function') {
      throw new Error(`schema did not compile: ${file} ($id ${schemas[file].$id})`);
    }
  }
  return { ajv, schemas, validators };
}

function readFixtures(name) {
  return JSON.parse(fs.readFileSync(path.join(CONTRACTS_DIR, 'fixtures', name), 'utf8'));
}

module.exports = { loadSchemas, readFixtures, SCHEMA_FILES };
