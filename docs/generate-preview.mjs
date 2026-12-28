// Render the real popup with fictional data for the README. Requires Chrome.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome');
const fixture = `
  window.chrome = window.chrome || {};
  chrome.storage = { local: { get: async () => ({}) }, onChanged: { addListener() {} } };
  chrome.runtime = { sendMessage: async () => ({ ok: true, lastSelected: 'a', accounts: [
    { id: 'a', name: 'Personal', email: 'alex@example.com', plan: 'Pro' },
    { id: 'b', name: 'Studio', email: 'studio@example.com', plan: 'Max' },
    { id: 'c', name: 'Research', email: 'research@example.com', plan: 'Free' }
  ] }) };
`;
const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1);
  if (!name || name === 'popup.html') {
    let html = fs.readFileSync(path.join(root, 'src/popup.html'), 'utf8');
    html = html.replace('</head>', `<style>
      body { width: auto; min-height: 100vh; display: grid; place-items: center;
        background: radial-gradient(ellipse at 50% 15%, #52392c, #24201e 60%, #171717); }
      main { width: 380px; background: #191918; border: 1px solid #4a4038;
        border-radius: 19px; box-shadow: 0 25px 70px #0008, 0 4px 12px #0005; }
    </style></head>`).replace('<script type="module"', `<script>${fixture}</script><script type="module"`);
    res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html); return;
  }
  const types = { 'popup.css': 'text/css', 'popup.js': 'text/javascript', 'logo.png': 'image/png' };
  if (!types[name]) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': types[name] });
  res.end(fs.readFileSync(path.join(root, 'src', name)));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-preview-'));
try {
  const out = path.join(root, 'docs', 'popup-preview.png');
  const url = `http://127.0.0.1:${server.address().port}/popup.html`;
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    `--user-data-dir=${temp}`, '--force-device-scale-factor=3', '--window-size=620,390',
    '--virtual-time-budget=2000', `--screenshot=${out}`, url], { stdio: 'ignore' });
  const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', resolve); });
  if (code !== 0 || !fs.existsSync(out)) throw new Error('Chrome could not capture the preview. Set CHROME_PATH to its executable.');
  console.log(`Saved ${out}`);
} finally {
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
