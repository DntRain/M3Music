import type { MusicSkill } from '@m3/shared';
import type { M3Database } from '../storage/db.js';

const STORE = 'ai_music_skills';

export function musicSkills(db: M3Database): MusicSkill[] {
  return db.getAppSetting<MusicSkill[]>(STORE) ?? [];
}

// Support single-file instruction skills. Never resolve paths, URLs, or shell commands.
export function parseSkill(markdown: string): MusicSkill {
  const file = markdown.trim().replace(/\r\n/g, '\n');
  const parts = file.match(/^---\n([\s\S]*?)\n---\n([\s\S]+)$/);
  if (!parts) throw new Error('需要带有 name 和 description 的 SKILL.md。');
  const field = (key: string) => parts[1].match(new RegExp('^' + key + ':[ \\t]*(.+)$', 'm'))
    ?.[1]?.trim().replace(/^(['"])(.*)\1$/, '$2');
  const name = field('name');
  const description = field('description');
  const instructions = parts[2].trim();
  if (!name || !/^[a-z0-9][a-z0-9_-]{0,47}$/i.test(name) ||
      !description || description.length > 500 || !instructions || file.length > 16000 ||
      file.includes('\0')) {
    throw new Error('请检查技能名称、单行描述和正文，文件最多 16000 字符。');
  }
  return { name: name.toLowerCase(), description, instructions };
}

export function installSkill(db: M3Database, markdown: string) {
  const skill = parseSkill(markdown);
  const skills = musicSkills(db);
  if (skills.some(s => s.name === skill.name)) throw new Error('该技能已存在，请先移除旧版本。');
  if (skills.length >= 30) throw new Error('最多可安装 30 个自定义技能。');
  skills.push(skill);
  db.setAppSetting(STORE, skills);
  return skills;
}

export function removeSkill(db: M3Database, name: string) {
  const skills = musicSkills(db).filter(s => s.name !== name);
  db.setAppSetting(STORE, skills);
  return skills;
}
