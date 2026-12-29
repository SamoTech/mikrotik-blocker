import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import './FirewallDoctorPage.css';

const SAMPLE_EXPORT = `# RouterOS 7.21.4 — sanitized demo export (RFC 5737 addresses)
/system identity
set name="demo-edge-ros7"
/system logging
add action=memory topics=info
/ip service
set telnet disabled=no
set ftp disabled=no
set www disabled=no
set winbox disabled=no address=""
set ssh disabled=no address=192.0.2.0/24
/ip dns
set allow-remote-requests=yes servers=1.1.1.1,9.9.9.9
/ip neighbor discovery-settings
set discover-interface-list=all
/tool mac-server
set allowed-interface-list=all
/tool bandwidth-server
set enabled=yes authenticate=no
/user
add name=admin group=full disabled=no
/ip firewall filter
add chain=forward action=fasttrack-connection connection-state=established,related comment="fasttrack"
add chain=input action=drop protocol=tcp dst-port=22,8291,8728,8729 in-interface-list=WAN comment="drop WAN mgmt"
`;

const SEVERITY_LEVELS = ['critical', 'high', 'medium', 'low', 'informational'];
const OFFICIAL_URL_RE = /^https:\/\/((help|manual)\.)?mikrotik\.com\//;

function severityClass(severity) {
  return `doctor-severity doctor-severity-${severity}`;
}

function downloadText(name, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function toMarkdownReport(result, score) {
  const lines = [
    `## RouterOS Doctor Audit Report`,
    '',
    `- **Health Score:** ${score}/100`,
    `- **RouterOS Version:** ${result.routeros?.version || 'unknown'}`,
    `- **Coverage:** IPv4=${result.coverage.ipv4 ? 'yes' : 'no'}, IPv6=${result.coverage.ipv6 ? 'yes' : 'no'}`,
    `- **Model Fingerprint:** \`${result.model?.fingerprint || 'n/a'}\``,
    `- **Findings:** ${result.summary.findings} (critical: ${result.summary.critical}, high: ${result.summary.high}, medium: ${result.summary.medium}, low: ${result.summary.low}, informational: ${result.summary.informational || 0})`,
    '',
  ];
  for (const finding of result.findings) {
    lines.push(`### [${finding.severity.toUpperCase()}] ${finding.title}`);
    lines.push(`- **Evidence:** ${finding.evidence}`);
    lines.push(`- **Recommended fix:** ${finding.fix}`);
    const url = finding.provenance?.source?.url;
    if (url && OFFICIAL_URL_RE.test(url)) {
      lines.push(`- **Official source:** [${finding.provenance.source.title}](${url}) — ${finding.provenance.source.section}`);
    }
    lines.push('');
  }
  lines.push('> Generated offline/read-only by MikroTik Config Manager. Review every command before applying.');
  return lines.join('\n');
}

export default function FirewallDoctorPage() {
  const [config, setConfig] = useState('');
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [remediation, setRemediation] = useState(null);
  const [remediationLoading, setRemediationLoading] = useState(false);
  const [severityFilter, setSeverityFilter] = useState('all');
  const [copiedKey, setCopiedKey] = useState('');
  const [error, setError] = useState('');

  const copyText = async (key, content) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(prev => (prev === key ? '' : prev)), 1800);
    } catch {
      setError('Clipboard copy failed. Use the Download button instead.');
    }
  };

  const readFile = (file) => {
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => setConfig(String(reader.result || ''));
    reader.onerror = () => setError('Could not read the selected file.');
    reader.readAsText(file);
  };

  const loadSample = () => {
    setConfig(SAMPLE_EXPORT);
    setFileName('demo-edge-ros7.rsc (sanitized sample)');
    setError('');
  };

  const analyze = async (event) => {
    event?.preventDefault();
    if (!config.trim()) {
      setError('Upload, paste, or load a sample RouterOS export first.');
      return;
    }
    setLoading(true);
    setError('');
    setRemediation(null);
    setSeverityFilter('all');
    try {
      const response = await fetch('/api/doctor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Analysis failed');
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const generateRemediation = async () => {
    setRemediationLoading(true);
    setError('');
    try {
      const response = await fetch('/api/remediate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Remediation generation failed');
      setRemediation(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setRemediationLoading(false);
    }
  };

  const score = result
    ? Math.max(0, 100 - result.summary.critical * 30 - result.summary.high * 18 - result.summary.medium * 8 - result.summary.low * 2)
    : null;

  const visibleFindings = result
    ? (severityFilter === 'all' ? result.findings : result.findings.filter(f => f.severity === severityFilter))
    : [];

  return (
    <div className="doctor-page">
      <header className="doctor-hero">
        <nav aria-label="Doctor navigation" className="doctor-topnav">
          <Link to="/" className="doctor-back">← MikroTik Config Manager</Link>
          <Link to="/drift" className="doctor-back">Drift Checker →</Link>
        </nav>
        <div className="doctor-kicker">ROUTEROS DOCTOR</div>
        <h1>Audit your MikroTik config before you change it.</h1>
        <p>
          Upload a sanitized <code>.rsc</code> export or try a sample configuration. Checks firewall rules, management
          services, DNS open-resolver exposure, Layer-2 MAC server, users, FastTrack, and logging — with official
          MikroTik documentation links and rollback-paired fixes.
        </p>
      </header>

      <main>
        <form className="doctor-card" onSubmit={analyze}>
          <label htmlFor="doctor-file" className="doctor-upload">
            <input
              id="doctor-file"
              type="file"
              accept=".rsc,.txt,text/plain"
              className="visually-hidden"
              onChange={e => readFile(e.target.files?.[0])}
            />
            <strong>{fileName || 'Click to choose a RouterOS .rsc export'}</strong>
            <span>Read-only analysis • No router credentials • Max 2 MB</span>
          </label>

          <label htmlFor="doctor-editor" className="doctor-field-label">RouterOS export</label>
          <p id="doctor-editor-hint" className="doctor-hint">
            Use sanitized exports when possible. Arbitrary comments are excluded from generated reports.
          </p>
          <textarea
            id="doctor-editor"
            name="config"
            className="doctor-editor"
            aria-describedby="doctor-editor-hint"
            value={config}
            onChange={e => { setConfig(e.target.value); setFileName(''); }}
            placeholder={'# Paste /export output here\n/ip firewall filter\nadd chain=input connection-state=established,related action=accept'}
            spellCheck="false"
            autoCapitalize="none"
            autoCorrect="off"
          />

          <div className="doctor-actions">
            <button type="submit" className="doctor-primary" disabled={loading}>
              {loading ? 'Analyzing…' : 'Run RouterOS Doctor'}
            </button>
            <button type="button" className="doctor-secondary" onClick={loadSample}>
              Try Sample Export
            </button>
            {config && (
              <button
                type="button"
                className="doctor-secondary"
                onClick={() => { setConfig(''); setFileName(''); setResult(null); setRemediation(null); setError(''); setSeverityFilter('all'); }}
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
                <span className="doctor-label">CONFIGURATION HEALTH SCORE</span>
                <strong className="doctor-score">{score}</strong>
                <span className="doctor-score-max">/100</span>
              </div>
              <div className="doctor-meta-pills">
                <span>RouterOS <b>{result.routeros?.version || 'unknown'}</b></span>
                <span>IPv4 <b>{result.coverage.ipv4 ? 'Yes' : 'No'}</b></span>
                <span>IPv6 <b>{result.coverage.ipv6 ? 'Yes' : 'No'}</b></span>
                <span>Resources <b>{result.model?.resources?.resourceCount ?? '—'}</b></span>
              </div>
            </div>

            <div className="doctor-summary-grid" role="group" aria-label="Filter findings by severity">
              {SEVERITY_LEVELS.map(level => {
                const count = result.summary[level] || 0;
                const active = severityFilter === level;
                return (
                  <button
                    key={level}
                    type="button"
                    className={`${severityClass(level)} doctor-filter-card ${active ? 'is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setSeverityFilter(active ? 'all' : level)}
                  >
                    <b>{count}</b>
                    <span>{level}</span>
                  </button>
                );
              })}
            </div>

            <div className="doctor-findings">
              <div className="doctor-section-title">
                <h2>Findings {severityFilter !== 'all' ? `(${severityFilter})` : ''}</h2>
                <div className="doctor-title-actions">
                  <span>{visibleFindings.length} shown</span>
                  <button
                    type="button"
                    className="doctor-secondary doctor-compact"
                    onClick={() => copyText('md-report', toMarkdownReport(result, score))}
                  >
                    {copiedKey === 'md-report' ? 'Copied Markdown' : 'Copy Markdown Report'}
                  </button>
                  <button
                    type="button"
                    className="doctor-secondary doctor-compact"
                    onClick={() => downloadText('routeros-doctor-report.md', toMarkdownReport(result, score))}
                  >
                    Download Report
                  </button>
                </div>
              </div>

              {!visibleFindings.length && (
                <div className="doctor-empty">
                  {result.findings.length
                    ? 'No findings match the selected severity filter.'
                    : 'No findings detected. This is not proof of a secure configuration; manual review remains necessary.'}
                </div>
              )}

              {visibleFindings.map((finding, index) => {
                const src = finding.provenance?.source;
                const safeUrl = src?.url && OFFICIAL_URL_RE.test(src.url) ? src.url : null;
                return (
                  <article className="doctor-finding" key={`${finding.id}-${index}`}>
                    <div className="doctor-finding-head">
                      <span className={severityClass(finding.severity)}>{finding.severity}</span>
                      <h3>{finding.title}</h3>
                    </div>
                    <p><b>Evidence:</b> {finding.evidence}</p>
                    <p><b>Recommended fix:</b> {finding.fix}</p>
                    {safeUrl && (
                      <p className="doctor-provenance">
                        <b>Official source:</b>{' '}
                        <a href={safeUrl} target="_blank" rel="noopener noreferrer">
                          {src.title} — {src.section}
                        </a>
                      </p>
                    )}
                  </article>
                );
              })}
            </div>

            <div className="doctor-remediation-card">
              <div className="doctor-section-title">
                <div>
                  <h2>Safe Remediation</h2>
                  <p>Generate a reviewable hardening patch and rollback script. Nothing is applied automatically.</p>
                </div>
                <button
                  type="button"
                  className="doctor-primary"
                  onClick={generateRemediation}
                  disabled={remediationLoading}
                >
                  {remediationLoading ? 'Generating…' : 'Generate Fix + Rollback'}
                </button>
              </div>
            </div>

            {remediation && (
              <div className="doctor-remediation-results">
                <div className="doctor-remediation-meta">
                  <b>{remediation.summary.proposed_changes}</b> proposed changes ·{' '}
                  <b>{remediation.summary.review_only}</b> review-only notes · read-only artifact
                </div>
                <div className="doctor-code-grid">
                  <div>
                    <div className="doctor-code-head">
                      <h3>review.patch.rsc</h3>
                      <div className="doctor-btn-pair">
                        <button
                          type="button"
                          className="doctor-secondary doctor-compact"
                          aria-label="Copy review.patch.rsc"
                          onClick={() => copyText('patch', remediation.patch)}
                        >
                          {copiedKey === 'patch' ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          className="doctor-secondary doctor-compact"
                          aria-label="Download review.patch.rsc"
                          onClick={() => downloadText('review.patch.rsc', remediation.patch)}
                        >
                          Download
                        </button>
                      </div>
                    </div>
                    <pre>{remediation.patch}</pre>
                  </div>
                  <div>
                    <div className="doctor-code-head">
                      <h3>rollback.rsc</h3>
                      <div className="doctor-btn-pair">
                        <button
                          type="button"
                          className="doctor-secondary doctor-compact"
                          aria-label="Copy rollback.rsc"
                          onClick={() => copyText('rollback', remediation.rollback)}
                        >
                          {copiedKey === 'rollback' ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          className="doctor-secondary doctor-compact"
                          aria-label="Download rollback.rsc"
                          onClick={() => downloadText('rollback.rsc', remediation.rollback)}
                        >
                          Download
                        </button>
                      </div>
                    </div>
                    <pre>{remediation.rollback}</pre>
                  </div>
                </div>
                <ol className="doctor-instructions">
                  {remediation.instructions.map((item, i) => <li key={i}>{item}</li>)}
                </ol>
              </div>
            )}
          </section>
        )}
      </main>

      <footer className="doctor-footer">
        RouterOS Doctor is advisory and non-destructive. Review every generated command in Safe Mode or a lab router before deployment.
      </footer>
    </div>
  );
}
