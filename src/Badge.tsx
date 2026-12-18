import { useState } from 'react';
import type { Worker } from './api';

// Band colour stands for the office, so colleagues in one place match at a glance.
const BANDS = ['#0b5c74', '#7a3e6d', '#2f6b3f', '#3d4fa0', '#7d5200', '#8c2f45'];
// Handed out in the order offices appear, so the first six never share a colour.
const offices: string[] = [];
function bandFor(location: string | null) {
  if (!location) return '#4a5b63';
  const office = location.toLowerCase();
  if (!offices.includes(office)) offices.push(office);
  return BANDS[offices.indexOf(office) % BANDS.length];
}

function initials(name: string) {
  const words = name.split(/\s+/);
  return (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the value stays selectable on the badge.
    }
  }
  return (
    <div className="row">
      <dt>{label}</dt>
      <dd>
        <span>{value}</span>
        <button type="button" className="copy" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </dd>
    </div>
  );
}

interface Props {
  worker: Worker;
  busy: boolean;
  onLookUp: (name: string) => void;
}

export function Badge({ worker, busy, onLookUp }: Props) {
  const { manager } = worker;
  const rows: [string, string | null][] = [
    ['Work email', worker.workEmail],
    ['Work phone', worker.workPhone],
    ['Home email', worker.homeEmail],
    ['Home phone', worker.homePhone],
    ['Work address', worker.workAddress],
  ];
  return (
    <article className="badge" aria-label={worker.name}>
      <div className="band" style={{ background: bandFor(worker.location) }}>
        <span className="slot" aria-hidden="true" />
        <span className="initials" aria-hidden="true">{initials(worker.name)}</span>
        <span className="office">{worker.location ?? 'No location listed'}</span>
      </div>
      <div className="details">
        <h2>{worker.name}</h2>
        {worker.title && <p className="title">{worker.title}</p>}
        <dl>
          {manager && (
            <div className="row">
              <dt>Manager</dt>
              <dd>
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  title={`Look up ${manager}`}
                  onClick={() => onLookUp(manager)}
                >
                  {manager}
                </button>
              </dd>
            </div>
          )}
          {rows.map(([label, value]) => value && <CopyRow key={label} label={label} value={value} />)}
        </dl>
      </div>
    </article>
  );
}
