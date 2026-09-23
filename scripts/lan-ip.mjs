#!/usr/bin/env node
/**
 * Prints the LAN address to put into PUBLIC_BASE_URL (08 §8.2).
 *
 * The phone cannot resolve `localhost`, so every URL the API hands out has to
 * be built from the laptop's address on the shared Wi-Fi network.
 */
import { networkInterfaces } from 'node:os';

const HOSTING_PORT = 5000;

/** Interfaces that are never the Wi-Fi the phone is on. */
const IGNORED_PREFIXES = ['docker', 'br-', 'veth', 'virbr', 'lo', 'tun', 'tap', 'zt'];

function candidates() {
  const found = [];
  for (const [name, addrs] of Object.entries(networkInterfaces())) {
    if (IGNORED_PREFIXES.some((p) => name.startsWith(p))) continue;
    for (const addr of addrs ?? []) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      found.push({ name, address: addr.address });
    }
  }
  // Private ranges first: 192.168/16 and 10/8 are the usual home networks.
  const rank = (a) =>
    a.address.startsWith('192.168.') ? 0 : a.address.startsWith('10.') ? 1 : 2;
  return found.sort((a, b) => rank(a) - rank(b));
}

const found = candidates();

if (found.length === 0) {
  console.error('No non-loopback IPv4 interface found. Is Wi-Fi connected?');
  process.exit(1);
}

const best = found[0];

console.log(`PUBLIC_BASE_URL=http://${best.address}:${HOSTING_PORT}`);
console.log('');
console.log(`Detected on interface: ${best.name}`);
if (found.length > 1) {
  console.log('Other candidates:');
  for (const c of found.slice(1)) {
    console.log(`  ${c.name.padEnd(12)} http://${c.address}:${HOSTING_PORT}`);
  }
}
console.log('');
console.log('Put the line above into .env, restart `npm run dev`, then open');
console.log(`  http://${best.address}:${HOSTING_PORT}/api/v1/health`);
console.log("in the phone's browser before touching the app (08 §8.5).");
