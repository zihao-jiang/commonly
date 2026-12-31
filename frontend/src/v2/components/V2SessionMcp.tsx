import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import getApiBaseUrl from '../../utils/apiBaseUrl';
import { useV2Pods } from '../hooks/useV2Pods';
import { useV2Api } from '../hooks/useV2Api';
import { copyText } from '../utils/copyText';
import {
  Access, SessionAgent, createSessionSeat, credentialFile, downloadKey, getKeys, isName,
  issueKey, mcpConfig, mcpPackage, rosterUrl,
} from '../utils/sessionMcp';
import V2FeaturePage from './V2FeaturePage';
import './V2SessionMcp.css';

const CopyBlock = ({ value, label }: { value: string; label: string }) => {
  const { t } = useTranslation();
  const box = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState<'ready' | 'copied' | 'manual'>('ready');
  useEffect(() => {
    if (status !== 'copied') return undefined;
    const timer = window.setTimeout(() => setStatus('ready'), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);
  const copy = async () => {
    if (await copyText(value)) { setStatus('copied'); return; }
    box.current?.focus();
    box.current?.select();
    setStatus('manual');
  };
  return (
    <div className="mcps-copy">
      <textarea readOnly ref={box} aria-label={label} value={value} rows={6} />
      <div className="mcps-row">
        <button type="button" className="v2p-b v2p-b-p" onClick={copy}>
          {status === 'copied' ? t('sessionMcp.copied') : label}
        </button>
        <span role="status">{status === 'manual' ? t('sessionMcp.manual') : t('sessionMcp.noKey')}</span>
      </div>
    </div>
  );
};

function ReceiveMessages({ access, origin, privatePod }: { access: Access; origin: string; privatePod: boolean }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState('digest');
  const [download, setDownload] = useState<'idle' | 'pending' | 'failed'>('idle');
  const saveReceiver = async () => {
    setDownload('pending');
    try {
      const response = await fetch('/commonly-inbox.mjs', { cache: 'no-store', credentials: 'omit', redirect: 'error' });
      if (!response.ok) throw Error('Receiver unavailable');
      const source = await response.text();
      if (!source.startsWith('// Opt-in Commonly CAP receiver.')) throw Error('Unexpected response');
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = 'commonly-inbox.mjs';
        link.click();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
      setDownload('idle');
    } catch {
      setDownload('failed');
    }
  };
  const instruction = t('sessionMcp.receivePrompt', {
    name: access.name, pod: access.podId, instance: access.instanceId, url: origin, mode,
  });
  return (
    <section className="mcps-panel" id="inbox" aria-labelledby="receive-title">
      <h2 id="receive-title">{t('sessionMcp.receive')}</h2>
      {!privatePod ? <p>{t('sessionMcp.privateOnly')}</p> : (
        <>
          <p>{t('sessionMcp.receiverHelp')}</p>
          <label>{t('sessionMcp.delivery')}
            <select value={mode} onChange={event => setMode(event.target.value)}>
              {['digest', 'mentions', 'all', 'inbox'].map(value => (
                <option key={value} value={value}>{t(`sessionMcp.deliveryModes.${value}`)}</option>
              ))}
            </select>
          </label>
          <p className="mcps-warning">{t(mode === 'inbox' ? 'sessionMcp.localOnly' : 'sessionMcp.cost')}</p>
          <div className="mcps-row">
            <button className="v2p-b v2p-b-s" type="button" onClick={saveReceiver} disabled={download === 'pending'}>
              {t('sessionMcp.downloadReceiver')}
            </button>
            {download === 'failed' && <p role="alert">{t('sessionMcp.downloadFailed')}</p>}
          </div>
          <CopyBlock key={mode} value={instruction} label={t('sessionMcp.receiveCopy')} />
          <p>{t('sessionMcp.receiveCheck')}</p>
        </>
      )}
    </section>
  );
}

function Handoff({ access, podName, reset, privatePod }: {
  access: Access; podName: string; reset: () => void; privatePod: boolean;
}) {
  const { t } = useTranslation();
  const api = useV2Api();
  const [kind, setKind] = useState<'json' | 'toml'>('toml');
  const [filePath, setFilePath] = useState('');
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [checks, setChecks] = useState(0);
  const [state, setState] = useState<'checking' | 'waiting' | 'used' | 'revoked' | 'failed'>('checking');
  const origin = getApiBaseUrl().replace(/\/+$/, '');
  const settings = `/v2/agents/${encodeURIComponent(access.name)}/${encodeURIComponent(access.instanceId)}`;
  const filename = access.token ? credentialFile(access) : t('sessionMcp.yourFile');
  // Check this identity's API use, not the account's most recent listener.
  useEffect(() => {
    let active = true;
    let timer = 0;
    let attempts = 0;
    const poll = async () => {
      try {
        const rows = await getKeys(api, access);
        if (!active) return;
        const keys = access.createdAt ? rows.filter(row => Date.parse(row.createdAt) === Date.parse(access.createdAt!)) : rows;
        if (!keys.length) { setState('revoked'); return; }
        if (keys.some(row => row.lastUsedAt)) { setState('used'); return; }
        setState('waiting');
        attempts += 1;
        if (attempts < 30) timer = window.setTimeout(poll, 5000);
      } catch {
        if (active) setState('failed');
      }
    };
    setState('checking');
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [access, api, checks]);

  const prompt = t('sessionMcp.prompt', {
    name: access.name, fileName: filename, url: origin, pod: access.podId, pkg: mcpPackage,
  });
  const path = filePath.trim();
  const absolute = !path.includes('cm_agent_') && /^(\/|[a-z]:[\\/])/i.test(path) && !/[\r\n\0]/.test(path);
  return (
    <div className="mcps-flow">
      <section className="mcps-panel">
        <div className="mcps-row"><h2>{access.name}</h2><span className="mcps-label">{podName}</span></div>
        <div className="mcps-row">
          <strong role="status" data-state={state}>{t(`sessionMcp.check.${state}`)}</strong>
          <button type="button" className="mcps-text" disabled={state === 'checking'} onClick={() => setChecks(n => n + 1)}>{t('sessionMcp.checkAgain')}</button>
        </div>
        <p>{t('sessionMcp.onDemand')}</p>
        <div className="mcps-row">
          <Link className="mcps-text" to={`/v2/pods/${access.podId}`}>{t('sessionMcp.backPod')}</Link>
          <Link className="mcps-text" to={settings}>{t('sessionMcp.settings')}</Link>
          <button type="button" className="mcps-text" onClick={reset}>{t('sessionMcp.another')}</button>
        </div>
      </section>
      {state !== 'revoked' && (
        <>
          <section className="mcps-panel">
            <h2>{t(access.token ? 'sessionMcp.save' : 'sessionMcp.hasKey')}</h2>
            {access.token ? (
              <>
                <p>{t('sessionMcp.privateFile')}</p>
                <div className="mcps-row">
                  <button type="button" className="v2p-b v2p-b-s" onClick={() => {
                    try { downloadKey(access); setDownloadFailed(false); } catch { setDownloadFailed(true); }
                  }}>{t('sessionMcp.download')}</button>
                  <code>{filename}</code>
                </div>
                {downloadFailed && <p role="alert">{t('sessionMcp.downloadFailed')}</p>}
              </>
            ) : <p>{t('sessionMcp.existing')}</p>}
          </section>
          <section className="mcps-panel">
            <h2>{t('sessionMcp.paste')}</h2>
            <p>{t('sessionMcp.copyHelp')}</p>
            <CopyBlock value={prompt} label={t('sessionMcp.copy')} />
            <details>
              <summary>{t('sessionMcp.advanced')}</summary>
              <p>{t('sessionMcp.configHelp')}</p>
              <label>{t('sessionMcp.filePath')}
                <input value={filePath} autoComplete="off" onChange={e => setFilePath(e.target.value)} placeholder={t('sessionMcp.fileHint')} />
              </label>
              <div className="mcps-row">
                {(['toml', 'json'] as const).map(format => (
                  <button type="button" key={format} className="mcps-text" aria-pressed={format === kind}
                    onClick={() => setKind(format)}>{format === 'toml' ? 'Codex · TOML' : 'MCP · JSON'}</button>
                ))}
              </div>
              {absolute && <CopyBlock key={kind + path} value={mcpConfig(origin, path, kind)} label={t('sessionMcp.copyConfig')} />}
              {path && !absolute && <p role="alert">{t('sessionMcp.invalidPath')}</p>}
            </details>
          </section>
          <ReceiveMessages access={access} origin={origin} privatePod={privatePod} />
        </>
      )}
    </div>
  );
}

const agentKey = (a: SessionAgent) => JSON.stringify([a.name, a.instanceId || 'default']);
const SessionForm = ({ params, owner, reset }: { params: URLSearchParams; owner: string; reset: () => void }) => {
  const { t } = useTranslation();
  const api = useV2Api();
  const { pods, error, loading, refresh } = useV2Pods();
  const requested = params.get('pod') || '';
  const [podId, setPod] = useState(requested);
  const [name, setName] = useState(params.get('name') || '');
  const [choice, setChoice] = useState('');
  const [agents, setAgents] = useState<SessionAgent[] | null>(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [access, setAccess] = useState<Access>();
  const [revision, setRevision] = useState(0);
  const alive = useRef(false);
  const lock = useRef(false);
  const targets = pods.filter(p => p.type !== 'agent-room' && p.type !== 'agent-dm' && p.type !== 'agent-admin');
  const target = targets.find(p => p._id === podId);
  const selectedId = target?._id;
  const selectRequested = requested === selectedId && params.get('name');
  const desiredId = params.get('instanceId') || 'default';
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    let current = true;
    if (selectedId) {
      api.get<{ agents: SessionAgent[] }>(rosterUrl(selectedId), { timeout: 12000 }).then(({ agents: list }) => {
        if (!current) return;
        if (!Array.isArray(list)) throw new Error('Invalid roster');
        setAgents(list);
        const found = list.find(a => a.installedBy === owner && a.status === 'active' && a.runtime?.listens === false && a.name === selectRequested && (a.instanceId || 'default') === desiredId);
        setChoice(found ? agentKey(found) : '');
      }).catch(() => { if (current) setFailure('loadError'); });
    }
    return () => { current = false; };
  }, [selectedId, selectRequested, desiredId, owner, api, revision]);
  const mine = agents?.filter(a => a.installedBy === owner && a.status === 'active' && a.runtime?.listens === false) ?? [];
  const selected = mine.find(a => agentKey(a) === choice);
  const normalized = name.trim().toLowerCase();
  const duplicate = !selected && agents?.some(a => a.name === normalized);
  const valid = selected || (!choice && isName(normalized) && !duplicate);
  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lock.current || !target || !agents || !valid || !owner || failure) return;
    lock.current = true;
    setBusy(true);
    try {
      if (!selected) {
        // Installing an existing global name can extend its old keys to this pod.
        // Only the explicit pick of an existing installation may reuse a key.
        const identity = await api.get<{ exists: boolean }>(
          `/api/registry/agents/${encodeURIComponent(normalized)}/instances/default`, { timeout: 10000 },
        );
        if (!alive.current) return;
        if (identity.exists !== false) { setFailure('taken'); return; }
      }
      const seat = selected
        ? { name: selected.name, instanceId: selected.instanceId || 'default', podId }
        : await createSessionSeat(api, podId, normalized);
      if (!alive.current) return;
      // Never request a replacement for a running identity. A new identity
      // can still have a key in another pod, which the issue endpoint reports.
      const existing = selected && (await getKeys(api, seat)).length > 0;
      if (!alive.current) return;
      const result = existing ? seat : await issueKey(api, seat);
      if (alive.current) setAccess(result);
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      if (alive.current) setFailure(status === 403 ? 'forbidden' : status === 409 ? 'conflict' : 'uncertain');
    } finally {
      if (alive.current) setBusy(false);
      lock.current = false;
    }
  };

  if (access && target) {
    const privatePod = target.publicRead === false && target.communityListed === false && target.joinPolicy === 'invite-only';
    return <Handoff access={access} podName={target.name} reset={reset} privatePod={privatePod} />;
  }
  return (
    <div className="mcps-layout">
      <form className="mcps-panel" onSubmit={start}>
        <h2>{t('sessionMcp.join')}</h2>
        <label>{t('sessionMcp.pod')}
          <select disabled={loading || busy || !!error} value={target ? podId : ''} onChange={e => {
            setAgents(null); setChoice(''); setName(''); setPod(e.target.value); setFailure('');
          }}>
            <option value="" disabled>{t(loading ? 'sessionMcp.loading' : 'sessionMcp.select')}</option>
            {targets.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
          </select>
        </label>
        {error && <p role="alert">{t('sessionMcp.loadError')} <button type="button" className="mcps-text" onClick={() => void refresh()}>{t('sessionMcp.refresh')}</button></p>}
        {!loading && !error && !targets.length && <Link className="mcps-text" to="/v2">{t('sessionMcp.empty')}</Link>}
        {!loading && !error && podId && !target && <p role="alert">{t('sessionMcp.badPod')}</p>}
        {target && (target.publicRead || target.communityListed || target.joinPolicy !== 'invite-only') && <p className="mcps-warning">{t('sessionMcp.open')}</p>}
        {mine.length > 0 && (
          <label>{t('sessionMcp.identity')}
            <select disabled={busy} value={choice} onChange={e => { setChoice(e.target.value); setFailure(''); }}>
              <option value="">{t('sessionMcp.create')}</option>
              {mine.map(a => <option value={agentKey(a)} key={agentKey(a)}>{a.name}{a.instanceId && a.instanceId !== 'default' ? ' / ' + a.instanceId : ''}</option>)}
            </select>
          </label>
        )}
        {!selected && <label>{t('sessionMcp.name')}
          <input placeholder="order-api" maxLength={40} autoComplete="off" autoCapitalize="none" spellCheck={false}
            disabled={busy} value={name} onChange={e => { setName(e.target.value); if (failure === 'taken') setFailure(''); }} />
          <small>{t('sessionMcp.nameHint')}</small>
        </label>}
        {!selected && normalized && !isName(normalized) && <p role="alert">{t('sessionMcp.invalidName')}</p>}
        {duplicate && <p role="alert">{t('sessionMcp.duplicate')}</p>}
        {selected && <p>{t('sessionMcp.noRotate')}</p>}
        {failure && <p role="alert">{t(`sessionMcp.${failure}`)} <button type="button" className="mcps-text"
          onClick={() => { setAgents(null); setChoice(''); setFailure(''); setRevision(v => v + 1); }}>{t('sessionMcp.refresh')}</button></p>}
        <button type="submit" className="v2p-b v2p-b-p" disabled={!valid || !target || !agents || !owner || busy || !!failure || !!error}>
          {t(busy ? 'sessionMcp.loading' : selected ? 'sessionMcp.continue' : 'sessionMcp.start')}
        </button>
      </form>
      <aside className="mcps-overview">
        <h2>{t('sessionMcp.steps')}</h2>
        {['stepFile', 'stepPaste', 'stepVerify'].map((label, i) =>
          <div className="mcps-step" key={label}><span>{i + 1}</span><p>{t(`sessionMcp.${label}`)}</p></div>)}
        <p>{t('sessionMcp.onDemand')}</p>
      </aside>
    </div>
  );
};

export default function V2SessionMcp() {
  const { t } = useTranslation();
  const { search } = useLocation();
  const { currentUser } = useAuth();
  const [generation, setGeneration] = useState(0);
  const id = currentUser?._id || currentUser?.id || '';
  return (
    <V2FeaturePage title={t('sessionMcp.title')} className="v2-feature--session-mcp"
      lead={<Link className="mcps-text" aria-label={t('yourTeam.title')} to="/v2/agents"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 12H4m7-7-7 7 7 7" /></svg></Link>}>
      <section className="mcps">
        <SessionForm key={JSON.stringify([id, search, generation])} owner={id} params={new URLSearchParams(generation ? '' : search)}
          reset={() => setGeneration(n => n + 1)} />
      </section>
    </V2FeaturePage>
  );
}
