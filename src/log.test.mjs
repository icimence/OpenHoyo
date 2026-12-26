import assert from 'node:assert/strict';
import test from 'node:test';
import { bridgeConsole } from './log.ts';

// 假的 console 与后端：写一条要等一个 tick，模拟 IPC 往返
function fakeConsole() {
  const printed = [];
  const print = (level) => (...args) => printed.push(`${level}:${args.join(' ')}`);
  return { printed, info: print('info'), warn: print('warn'), error: print('error') };
}

test('同一步内的多条日志全部按序写入，不因前一条还在路上而丢失', async () => {
  const target = fakeConsole();
  const written = [];
  const flush = bridgeConsole(target, async (level, line) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    written.push(`${level}:${line}`);
  });
  // 登录成功后的典型场景：导航日志刚发出，页面错误紧接着触发
  target.warn('[nav] 进入页面: gachalog');
  target.error('页面错误:', 'Uncaught TypeError: x');
  target.info('第三条');
  assert.deepEqual(written, []);
  await flush();
  assert.deepEqual(written, ['warn:[js] [nav] 进入页面: gachalog', 'error:[js] 页面错误: Uncaught TypeError: x', 'info:[js] 第三条']);
  // 控制台原始输出不受影响
  assert.deepEqual(target.printed, ['warn:[nav] 进入页面: gachalog', 'error:页面错误: Uncaught TypeError: x', 'info:第三条']);
});

test('后端不可用时静默且不阻塞后续日志，被回显的本桥日志不会再次转发', async () => {
  const target = fakeConsole();
  let broken = true;
  const written = [];
  const flush = bridgeConsole(target, async (level, line) => {
    if (broken) throw new Error('plugin unavailable');
    written.push(line);
  });
  target.info('插件挂了也照常打印');
  await flush();
  assert.deepEqual(written, []);
  assert.deepEqual(target.printed, ['info:插件挂了也照常打印']);
  broken = false;
  target.warn('[js] 被回显的日志');
  target.warn('正常日志');
  await flush();
  assert.deepEqual(written, ['[js] 正常日志']);
  assert.deepEqual(target.printed.slice(1), ['warn:[js] 被回显的日志', 'warn:正常日志']);
});

test('非字符串参数按原样格式化', async () => {
  const target = fakeConsole();
  const written = [];
  const flush = bridgeConsole(target, async (level, line) => written.push(line));
  target.error(new Error('boom'), { code: -100 }, 42);
  await flush();
  assert.deepEqual(written, ['[js] boom {"code":-100} 42']);
});

test("前端异常中的查询字符串及凭证不进入控制台或反馈日志", async () => {
  const printed = [], written = [];
  const target = { info() {}, warn: s => printed.push(s), error() {} };
  const flush = bridgeConsole(target, async (_level, line) => { written.push(line); });
  target.warn("[gacha] https://test.invalid/wishes?page=1&authkey=private-value");
  target.warn({ Cookie: "a=private-value; b=other" });
  target.warn(new Error("x-rpc-device_fp: private-value"));
  target.warn("stoken=private-value");
  await flush();
  for (const log of [printed, written]) {
    assert.doesNotMatch(log.join("\n"), /private-value|\?page=1|b=other/);
    assert.match(log[0], /test.invalid\/wishes$/);
  }
});
