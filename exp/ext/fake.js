const [,, ms, mark, code] = process.argv; const O = (s) => `\x1b]633;${s}\x07`;
if (mark.includes('C')) process.stdout.write(O('C'));
setTimeout(() => {
  process.stdout.write('first line\n' + Array.from({ length: 60 }, (_, i) => `row ${i} ${'x'.repeat(60)}`).join('\n') + '\nlast line\n', () => {
    const end = () => { if (mark.includes('D')) process.stdout.write(O(`D;${code}`)); process.exitCode = Number(code); };
    if (mark.includes('w')) setTimeout(end, 50); else end();
  });
}, Number(ms));
