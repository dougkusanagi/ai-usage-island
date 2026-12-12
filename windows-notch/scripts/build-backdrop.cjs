if (process.platform === 'win32') {
  const { execFileSync } = require('node:child_process');
  const path = require('node:path');
  const fs = require('node:fs');
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const src = path.join(__dirname, '../native/Backdrop.cs');
  const exe = path.join(__dirname, '../build/Backdrop.exe');
  if (!fs.existsSync(exe) || fs.statSync(src).mtimeMs > fs.statSync(exe).mtimeMs) {
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    execFileSync(compiler, ['/nologo', '/optimize+', '/platform:x64', '/out:' + exe, src], { stdio: 'inherit' });
  }
}
