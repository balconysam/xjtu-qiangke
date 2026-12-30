const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const read = (file, format = 'utf8') => fs.readFileSync(path.join(__dirname, file), format);
const source = read('xjtu抢课神器.user.js');
const panel = read('docs/panel.png', 'base64');
const template = read('docs/guide.template.html');

// 源码放在只读文本框里。用回调替换，以免脚本中的美元符号被当作替换指令。
const escaped = source.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
for (const tag of ['%%SOURCE%%', '%%PANEL%%']) {
  assert.equal(template.split(tag).length, 2, '检查模板中的 ' + tag);
}
const page = template.replace('%%SOURCE%%', () => escaped).replace('%%PANEL%%', () => panel);
assert.equal(page.match(/<script>/g)?.length, 1);
const output = path.join(__dirname, 'index.html');
if (process.argv.includes('--check')) {
  assert.ok(read('index.html') === page, '请运行 node build.cjs 更新 index.html');
  console.log('教程与脚本、面板图片一致');
} else {
  fs.writeFileSync(output, page);
  console.log('已生成 index.html', Buffer.byteLength(page), 'bytes');
}
