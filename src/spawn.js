'use strict';
const { spawn } = require('child_process');
// .cmd and .bat files cannot be spawned directly by Node, so they go through cmd.exe.
function cmdLine(exe, args) {
  for (const a of [exe, ...args]) {
    if (/["%\r\n\0]/.test(a)) throw new Error(`argument not supported for batch files: ${JSON.stringify(a)}`);
  }
  const quoted = [exe, ...args].map((a) => `"${a.replace(/(\\+)$/, '$1$1')}"`);
  return `"${quoted.join(' ')}"`;
}

function launch(exe, args, options) {
  const opts = { ...options, windowsHide: true };
  if (/\.(cmd|bat)$/i.test(exe)) {
    const shell = process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe';
    return spawn(shell, ['/d', '/s', '/c', cmdLine(exe, args)], { ...opts, windowsVerbatimArguments: true });
  }
  return spawn(exe, args, opts);
}

const HALF = 10 * 1024 * 1024;

// Keeps the first 10 MiB and at least the last 10 MiB of output, so the build result is never lost.
class Collector {
  constructor(half = HALF) { this.half = half; this.head = []; this.headSize = 0; this.tail = []; this.tailSize = 0; this.dropped = 0; }

  add(chunk) {
    if (this.headSize < this.half) { this.head.push(chunk); this.headSize += chunk.length; return; }
    this.tail.push(chunk);
    this.tailSize += chunk.length;
    while (this.tailSize - this.tail[0].length >= this.half) {
      const old = this.tail.shift();
      this.tailSize -= old.length;
      this.dropped += old.length;
    }
  }

  toBuffer() {
    const gap = this.dropped > 0 ? [Buffer.from(`\n[ktk: ${this.dropped} bytes dropped]\n`)] : [];
    return Buffer.concat([...this.head, ...gap, ...this.tail]);
  }
}
module.exports = { cmdLine, launch, Collector };
