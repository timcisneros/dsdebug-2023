import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { analyzeExpressions } from '../src/server/traceExpressions.js';

const fixture = { cases: ['expression-deferred-execution.json', 'expression-iterator-ordering.json', 'expression-iterator-consumers.json',
    'expression-iterator-projections.json']
    .flatMap(file => JSON.parse(fs.readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8')).cases) };

for (let offset = 0; offset < fixture.cases.length; offset += 6) {
    const cases = fixture.cases.slice(offset, offset + 6);
    test(`deferred execution controls: ${cases[0].name} through ${cases.at(-1).name}`, async () => {
        const results = await analyzeExpressions(cases);
        for (const [i, sample] of cases.entries()) {
            const tail = sample.code.indexOf('value.InnerText');
            const result = results[i];
            const recorded = result.references.some(ref => ref.operation === 'mutation' && ref.offset === tail) ||
                result.diagnostics.some(issue => issue.code === 'unresolved-value-source' && issue.offset === tail);
            assert.equal(recorded, sample.standalonePayloadChanged, sample.name);
            assert.ok(result.references.every(ref => !['write', 'readwrite'].includes(ref.access)), sample.name);
        }
    });
}
