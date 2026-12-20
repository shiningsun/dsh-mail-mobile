import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './store.js'

// Best-effort diagnostics for a phone where the engine's output is not reachable. Never logs passwords.
export function log(...parts) {
  const line = new Date().toISOString() + ' ' + parts.map((p) => (p instanceof Error ? `${p.code || ''} ${p.message}` : String(p))).join(' ') + '\n'
  for (const file of [() => join(dataDir(), 'debug.log'), () => '/sdcard/Download/dsh-mail-mobile-debug.log']) {
    try { appendFileSync(file(), line) } catch { /* not writable here */ }
  }
}
