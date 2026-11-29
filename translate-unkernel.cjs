const fs = require('fs');
const path = require('path');

const root = path.join(process.cwd(), 'public', 'unkernel');
const textExt = new Set(['.js', '.mjs', '.css', '.html', '.json', '.webmanifest']);

const exactReplacements = [
  ['unkernel — 浏览器里的 Linux', 'unkernel — Linux in Your Browser'],
  ['unkernel：真正的 Linux，就在你的浏览器里', 'unkernel: Real Linux, Right in Your Browser'],
  ['unkernel：浏览器里的真实 Linux。ARM64、Debian、终端与多窗口，全部在浏览器本地运行。', 'unkernel: Real Linux in your browser. ARM64, Debian, terminal, and multi-window running locally in your browser.'],
  ['编译为 WebAssembly 的真实 Linux 内核，不到一秒即可启动到 shell。', 'A real Linux kernel compiled to WebAssembly, booting to a shell in under a second.'],
  ['有显示程序', 'Display active'],
  ['有其他窗口', 'Other windows open'],
  ['未知浏览器', 'Unknown browser'],
  ['内核使用 JSPI（WebAssembly JavaScript Promise Integration）切换任务。在 Chrome 和 Edge ', 'The kernel uses JSPI (WebAssembly JavaScript Promise Integration) to switch tasks. In Chrome and Edge ']
];

let totalReplacements = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (textExt.has(path.extname(entry.name).toLowerCase())) {
      let content = fs.readFileSync(full, 'utf8');
      const original = content;
      for (const [zh, en] of exactReplacements) {
        if (content.includes(zh)) {
          const count = content.split(zh).length - 1;
          content = content.split(zh).join(en);
          totalReplacements += count;
          console.log(`Replaced ${count}x in ${path.relative(process.cwd(), full)}: "${zh}" -> "${en}"`);
        }
      }
      if (content !== original) {
        fs.writeFileSync(full, content, 'utf8');
      }
    }
  }
}

walk(root);
console.log(`Done. Total exact replacements: ${totalReplacements}`);