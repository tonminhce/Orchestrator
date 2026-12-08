import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// Browser geometry checks live in layout/; these template checks use Node only.
test('execution metrics retain four cards and the reported token total', async () => {
  const template = await readFile(new URL('../../web/app/schedule-executions.js', import.meta.url), 'utf8');
  // schedule-executions.js renders its labels through the page's lfT i18n
  // helper (index.html loads it ahead of the app scripts); stub it with the
  // default text the assertions below expect.
  const context = vm.createContext({ lfT: text => text });
  vm.runInContext(template, context, { filename: 'schedule-executions.js' });
  const overview = { current: { total: 4, finished: 4, success: 2, failed: 2, metered: 4, tokens: { total: 135000 } } };
  const metrics = vm.runInContext(`scheduleExecMetricsHTML(${JSON.stringify(overview)})`, context);
  assert.equal((metrics.match(/class="sched-exec-metric"/g) || []).length, 4);
  assert.match(metrics, /Success rate.*2 succeeded.*2 failed/s);
  assert.match(metrics, /Total tokens.*135,000.*4 reported · Last 7 days/s);
});
