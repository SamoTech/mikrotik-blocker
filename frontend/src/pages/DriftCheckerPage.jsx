import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import './FirewallDoctorPage.css';

const SAMPLE_ACTUAL = `# RouterOS 7.21.4 — sanitized actual export
/system identity
set name="edge-01"
/ip firewall filter
add chain=input action=accept comment="Allow management"
/ip address
add address=192.0.2.1/24 interface=bridge-lan
`;

const SAMPLE_DESIRED = JSON.stringify({
  schema_version: '1.0',
  complete: true,
  routeros: { major: 7 },
  resources: [
    { kind: 'system.identity', path: '/system/identity', attributes: { name: 'edge-01' } },
    { kind: 'firewall.filter', path: '/ip/firewall/filter', attributes: { chain: 'input', action: 'drop', comment: 'Allow management' } },
    { kind: 'ip.address', path: '/ip/address', attributes: { address: '192.0.2.1/24', interface: 'bridge-lan' } },
    { kind: 'ip.address', path: '/ip/address', attributes: { address: '198.51.100.1/24', interface: 'ether2' } },
  ],
}, null, 2);

const ALERT_TABS = [
  { id: 'markdown', label: 'Markdown PR Comment' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'webhook', label: 'Webhook JSON' },
];

export default function DriftCheckerPage() {
  const [actual, setActual] = useState('');
  const [desired, setDesired] = useState('');
  const [target, setTarget] = useState('edge-01');
  const [result, setResult] = useState(null);
  const [alertTab, setAlertTab] = useState('markdown');
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadSample = () => {
    setActual(SAMPLE_ACTUAL);
    setDesired(SAMPLE_DESIRED);
    setTarget('edge-01');
    setError('');
  };

  const evaluate = async (event) => {
    event?.preventDefault();
    if (!actual.trim() || !desired.trim()) {
      setError('Provide both an actual RouterOS export and a complete desired-state JSON.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/drift', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actual,
          desired,
          target,
          evaluated_at: new Date().toISOString(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || data.error || 'Drift check failed');
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const activeAlertText = result
    ? (alertTab === 'webhook' ? JSON.stringify(result.alerts.webhook, null, 2) : result.alerts[alertTab])
    : '';

  const copyAlert = async () => {
    try {
      await navigator.clipboard.writeText(activeAlertText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Clipboard copy failed.');
    }
  };

  return (
    <div className="doctor-page">
      <header className="doctor-hero">
        <nav aria-label="Drift checker navigation" className="doctor-topnav">
          <Link to="/" className="doctor-back">← MikroTik Config Manager</Link>
          <Link to="/doctor" className="doctor-back">RouterOS Doctor →</Link>
        </nav>
        <div className="doctor-kicker">READ-ONLY DRIFT CHECKER</div>
        <h1>Compare actual vs desired RouterOS state safely.</h1>
        <p>
          Detects semantic drift, flags security-relevant changes and unknown conflicts, generates a{' '}
          <strong>non-executable</strong> reconciliation plan, and formats ready-to-paste PR/Telegram alerts — with
          zero router credentials or writes.
        </p>
      </header>

      <main>
        <form className="doctor-card" onSubmit={evaluate}>
          <div className="drift-target-row">
            <label htmlFor="drift-target" className="doctor-field-label">Router label</label>
            <input
              id="drift-target"
              name="target"
              type="text"
              className="drift-input"
              value={target}
              onChange={e => setTarget(e.target.value)}
              placeholder="edge-01"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck="false"
            />
          </div>

          <div className="doctor-code-grid">
            <div>
              <label htmlFor="drift-actual" className="doctor-field-label">Actual export (.rsc)</label>
              <textarea
                id="drift-actual"
                name="actual"
                className="doctor-editor"
                value={actual}
                onChange={e => setActual(e.target.value)}
                placeholder="# Paste sanitized /export output here"
                spellCheck="false"
                autoCorrect="off"
                autoCapitalize="none"
              />
            </div>
            <div>
              <label htmlFor="drift-desired" className="doctor-field-label">Desired state (JSON, complete: true)</label>
              <textarea
                id="drift-desired"
                name="desired"
                className="doctor-editor"
                value={desired}
                onChange={e => setDesired(e.target.value)}
                placeholder='{"schema_version":"1.0","complete":true,"resources":[]}'
                spellCheck="false"
                autoCorrect="off"
                autoCapitalize="none"
              />
            </div>
          </div>

          <div className="doctor-actions">
            <button type="submit" className="doctor-primary" disabled={loading}>
              {loading ? 'Comparing…' : 'Check Drift'}
            </button>
            <button type="button" className="doctor-secondary" onClick={loadSample}>
              Load Sample Drift
            </button>
            {(actual || desired) && (
              <button
                type="button"
                className="doctor-secondary"
                onClick={() => { setActual(''); setDesired(''); setResult(null); setError(''); }}
              >
                Clear
              </button>
            )}
          </div>
          {error && <div className="doctor-error" role="alert">{error}</div>}
        </form>

        {result && (
          <section className="doctor-results" aria-live="polite">
            <div className="doctor-score-card">
              <div>
                <span className="doctor-label">RECONCILIATION STATUS</span>
                <strong className="drift-status">{result.reconciliation.status.replace(/_/g, ' ')}</strong>
              </div>
              <div className="doctor-meta-pills">
                <span>Mode <b>read-only</b></span>
                <span>Mutation <b>disabled</b></span>
                <span>Executable <b>no</b></span>
              </div>
            </div>

            <div className="doctor-summary-grid">
              <div className="doctor-severity doctor-severity-critical">
                <b>{result.report.summary.security_relevant_drift}</b><span>security-relevant</span>
              </div>
              <div className="doctor-severity doctor-severity-high">
                <b>{result.report.summary.unknown}</b><span>unknown / conflict</span>
              </div>
              <div className="doctor-severity doctor-severity-medium">
                <b>{result.report.summary.operational_drift}</b><span>operational</span>
              </div>
              <div className="doctor-severity doctor-severity-low">
                <b>{result.report.summary.expected_variance}</b><span>expected variance</span>
              </div>
              <div className="doctor-severity doctor-severity-informational">
                <b>{result.report.summary.total_items}</b><span>total items</span>
              </div>
            </div>

            <div className="doctor-findings">
              <div className="doctor-section-title">
                <h2>Non-Executable Reconciliation Plan</h2>
                <span>{result.reconciliation.actions.length} item(s)</span>
              </div>
              {!result.reconciliation.actions.length && (
                <div className="doctor-empty">No drift detected between actual export and desired state.</div>
              )}
              {result.reconciliation.actions.map(action => (
                <article className="doctor-finding" key={action.item_id}>
                  <div className="doctor-finding-head">
                    <span className={action.classification === 'security_relevant_drift' ? 'doctor-severity doctor-severity-critical' : action.classification === 'unknown' ? 'doctor-severity doctor-severity-high' : 'doctor-severity doctor-severity-medium'}>
                      {action.disposition.replace(/_/g, ' ')}
                    </span>
                    <h3><code>{action.item_id}</code></h3>
                  </div>
                  <p><b>Type:</b> {action.change_type} · <b>Kind:</b> {action.kind}</p>
                  <p><b>Rationale:</b> {action.rationale}</p>
                </article>
              ))}
            </div>

            <div className="doctor-remediation-results">
              <div className="doctor-section-title">
                <h2>Ready-to-Paste Alert Payloads</h2>
                <button type="button" className="doctor-secondary doctor-compact" onClick={copyAlert}>
                  {copied ? 'Copied' : 'Copy Payload'}
                </button>
              </div>
              <div className="drift-alert-tabs" role="group" aria-label="Alert payload format">
                {ALERT_TABS.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`doctor-secondary doctor-compact ${alertTab === tab.id ? 'is-tab-active' : ''}`}
                    aria-pressed={alertTab === tab.id}
                    onClick={() => { setAlertTab(tab.id); setCopied(false); }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <pre>{activeAlertText}</pre>
            </div>
          </section>
        )}
      </main>

      <footer className="doctor-footer">
        Read-only comparison artifact. No configuration changes are applied automatically.
      </footer>
    </div>
  );
}
