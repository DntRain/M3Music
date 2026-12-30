import { useEffect, useRef, useState } from 'react';
import { FilePlus2, Sparkles, Trash2 } from 'lucide-react';
import type { MusicSkill } from '@m3/shared';
import { api } from '../lib/api';
import { tr } from '../lib/i18n';

export function MusicSkillSettings() {
  const picker = useRef<HTMLInputElement>(null);
  const [skills, setSkills] = useState<MusicSkill[]>([]);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.listSkills().then(items => { if (active) setSkills(items); })
      .catch(err => { if (active) setError(err.message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);

  async function change(request: Promise<MusicSkill[]>) {
    setBusy(true);
    setError('');
    try {
      setSkills(await request);
      setPreview('');
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('操作失败'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <h3 className="flex gap-1.5 items-center"><Sparkles size={14} />{tr('音乐技能')}</h3>
        <input
          hidden ref={picker} type="file" accept=".md,text/markdown"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (!file) return;
            setError('');
            setPreview('');
            if (file.size > 65536) return setError(tr('技能文件过大'));
            try { setPreview((await file.text()).trim()); } catch { setError(tr('读取技能失败')); }
          }}
        />
        <button type="button" disabled={busy} onClick={() => picker.current?.click()}
          className="flex gap-1.5 items-center cursor-pointer rounded-lg border border-[var(--border)] px-3 h-8">
          <FilePlus2 size={14} />{tr('导入 SKILL.md')}
        </button>
      </div>
      <p className="leading-relaxed text-[var(--muted-foreground)]">
        {tr('内置搜索、榜单和选歌。配置 QQ音乐密钥后可查询日推、听歌报告和 AI 歌单。')}
      </p>
      <p className="leading-relaxed text-[var(--muted-foreground)]">
        {tr('导入单个 Markdown 文件，在聊天输入 /技能名 调用。技能说明会发给当前模型，不运行脚本，请勿包含密钥。')}
      </p>
      {preview && (
        <div className="space-y-2">
          <pre className="rounded-xl bg-[var(--accent)] p-3 whitespace-pre-wrap break-all overflow-auto max-h-44">{preview}</pre>
          <div className="flex justify-end gap-3">
            <button type="button" disabled={busy} onClick={() => setPreview('')}>{tr('取消')}</button>
            <button type="button" disabled={busy} className="rounded-lg m3-hark-cta px-3 h-8 cursor-pointer"
              onClick={() => void change(api.installSkill(preview))}>{tr('安装技能')}</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-rose-400 break-words">{tr(error)}</p>}
      {skills.map(skill => (
        <div key={skill.name} className="border-t border-[var(--border)] py-2 flex gap-3 items-start">
          <details className="flex-1 min-w-0 break-words">
            <summary className="cursor-pointer"><code>/{skill.name}</code> · {skill.description}</summary>
            <pre className="mt-2 whitespace-pre-wrap max-h-40 overflow-auto">{skill.instructions}</pre>
          </details>
          <button type="button" disabled={busy} className="cursor-pointer p-1 hover:text-rose-400"
            aria-label={tr('移除技能 {0}', skill.name)} onClick={() => void change(api.removeSkill(skill.name))}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
    </section>
  );
}
