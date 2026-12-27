import { tr } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { Loader2, Save, Trash2 } from 'lucide-react';
import {
  AI_MODEL_LABELS,
  DEEPSEEK_BASE_URL,
  DEFAULT_AI_MODEL,
  GEMINI_BASE_URL,
  OPENAI_BASE_URL,
  type AiChatConfigPublic,
  type AiGateway,
} from '@m3/shared';
import { api } from '../lib/api';

const presets: (AiGateway & { label: string })[] = [
  { label: 'DeepSeek', backend: 'openai-compat', baseUrl: DEEPSEEK_BASE_URL, model: DEFAULT_AI_MODEL },
  { label: 'OpenAI', backend: 'openai-compat', baseUrl: OPENAI_BASE_URL, model: '' },
  { label: 'Google Gemini', backend: 'gemini-api', baseUrl: GEMINI_BASE_URL, model: '' },
];
const custom: AiGateway = { backend: 'openai-compat', baseUrl: '', model: '' };
const gatewayId = (g: AiGateway) => g.backend + ':' + g.baseUrl;
const field = 'block w-full h-9 px-2.5 rounded-xl bg-[var(--card)] border border-[var(--input)] focus:border-[var(--primary)] focus:outline-none text-[13px] text-[var(--foreground)]';
const label = 'block space-y-1 text-xs text-[var(--muted-foreground)]';

export function AiSettings({ onUpdated }: {
  onUpdated?: (config: AiChatConfigPublic) => void;
}) {
  const [config, setConfig] = useState<AiChatConfigPublic | null>(null);
  const [draft, setDraft] = useState<AiGateway>(presets[0]);
  const [apiKey, setApiKey] = useState('');
  const [persona, setPersona] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  function apply(cfg: AiChatConfigPublic) {
    setConfig(cfg);
    setDraft({ backend: cfg.backend, model: cfg.model, baseUrl: cfg.baseUrl });
    setPersona(cfg.personaStyle);
    setApiKey('');
  }

  useEffect(() => {
    let cancelled = false;
    api.getAiConfig().then((cfg) => {
      if (!cancelled) apply(cfg);
    }).catch(() => {
      if (!cancelled) setFeedback({ ok: false, message: tr('读取 AI 配置失败') });
    });
    return () => { cancelled = true; };
  }, []);

  const saved = config ? [config, ...(config.savedGateways ?? [])] : [];
  const options = [
    ...presets,
    ...saved.filter((g) => !presets.some((p) => gatewayId(p) === gatewayId(g)))
      .map((g) => ({ ...g, label: g.baseUrl.replace(/^https?:\/\//, '') })),
  ];
  const selected = options.find((g) => gatewayId(g) === gatewayId(draft));
  const stored = saved.find((g) => gatewayId(g) === gatewayId(draft));
  const deepSeek = draft.baseUrl === DEEPSEEK_BASE_URL;
  const canSave = !!config && !!draft.baseUrl.trim() && !!draft.model.trim();

  function chooseProvider(id: string) {
    const next = [...saved, ...presets].find((g) => gatewayId(g) === id) ?? custom;
    setDraft({ backend: next.backend, baseUrl: next.baseUrl, model: next.model });
    setApiKey('');
  }

  async function submit(action: 'save' | 'test' | 'clear') {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await api.updateAiConfig(action === 'clear' ? { clearApiKey: true } : {
        ...draft,
        personaStyle: persona.trim(),
        ...(apiKey.trim() && { apiKey: apiKey.trim() }),
      });
      apply(updated);
      onUpdated?.(updated);
      if (action === 'test') {
        const result = await api.testAiConnection();
        setFeedback({ ok: result.ok, message: `${result.message} · ${result.latencyMs} ms` });
      } else {
        setFeedback({ ok: true, message: action === 'save' ? tr('已保存') : tr('已清除密钥') });
      }
    } catch (err) {
      setFeedback({ ok: false, message: err instanceof Error ? err.message : tr('操作失败') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset disabled={!config || busy} className="space-y-3 min-w-0" onChange={() => setFeedback(null)}>
      <div className="flex items-center justify-between px-0.5 text-xs text-[var(--muted-foreground)]">
        <h3>{tr('AI 接口配置')}</h3>
        {stored?.hasApiKey && <span>{tr('已配置密钥')}</span>}
      </div>
      <div className="rounded-2xl m3-modal-group p-4 space-y-3">
        <label className={label}>
          <span>{tr('服务商')}</span>
          <select className={field} value={selected ? gatewayId(selected) : ''} onChange={(e) => chooseProvider(e.target.value)}>
            {options.map((g) => <option key={gatewayId(g)} value={gatewayId(g)}>{g.label}</option>)}
            <option value="">{tr('自定义（OpenAI 兼容）')}</option>
          </select>
        </label>
        <label className={label}>
          <span>{tr('接口地址（Base URL）')}</span>
          <input
            className={field + ' font-mono read-only:opacity-70'}
            type="url"
            maxLength={400}
            readOnly={presets.some((p) => gatewayId(p) === gatewayId(draft))}
            value={draft.baseUrl}
            placeholder="https://api.example.com/v1"
            onChange={(e) => {
              setDraft({ ...draft, baseUrl: e.target.value });
              setApiKey('');
            }}
          />
        </label>
        <label className={label}>
          <span>{tr('模型')}</span>
          {deepSeek && Object.hasOwn(AI_MODEL_LABELS, draft.model) ? (
            <select className={field} value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })}>
              {Object.entries(AI_MODEL_LABELS).map(([model, name]) => (
                <option key={model} value={model}>{name}</option>
              ))}
            </select>
          ) : (
            <input className={field + ' font-mono'} value={draft.model} maxLength={160}
              placeholder={tr('填写服务商提供的模型 ID')}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })} />
          )}
        </label>
        <div className={label}>
          <div className="flex items-center justify-between">
            <label htmlFor="ai-key">API Key</label>
            {stored === config && config?.source === 'db' && (
              <button type="button" onClick={() => void submit('clear')}
                className="inline-flex items-center gap-1 cursor-pointer hover:text-rose-400">
                <Trash2 size={11} />{tr('清除')}
              </button>
            )}
          </div>
          <input id="ai-key" type="password" autoComplete="off" className={field + ' font-mono'}
            value={apiKey} maxLength={500} onChange={(e) => setApiKey(e.target.value)}
            placeholder={stored?.hasApiKey ? '••••••••' : tr('填写该服务商的密钥')} />
        </div>
        <label className={label}>
          <span>{tr('风格')}</span>
          <input className={field} value={persona} maxLength={300}
            onChange={(e) => setPersona(e.target.value)} placeholder={tr('克制、懂音乐、不啰嗦')} />
        </label>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span role="status" className={`text-xs break-all ${feedback?.ok ? 'text-emerald-500' : 'text-rose-500'}`}>
          {feedback?.message}
        </span>
        <div className="flex gap-2 shrink-0">
          <button type="button" disabled={!canSave} onClick={() => void submit('test')}
            className="h-8 px-3 rounded-lg border border-[var(--border)] hover:bg-[var(--accent)] text-xs disabled:opacity-45 cursor-pointer">
            {tr('保存并测试')}
          </button>
          <button type="button" disabled={!canSave} onClick={() => void submit('save')}
            className="h-8 px-3.5 rounded-lg bg-[var(--foreground)] text-[var(--background)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer hover:opacity-90">
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
            {tr('保存')}
          </button>
        </div>
      </div>
    </fieldset>
  );
}
