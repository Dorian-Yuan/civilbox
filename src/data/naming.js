// 人类命名系统（移植自 ChineseName mod 的人类命名规则与数据）
import { NAMING_DATA } from './naming_data.js';
import { eraYearString } from '../core/util.js';

const H = NAMING_DATA.human;

export function hasCommonChar(str1, str2) {
  if (!str1 || !str2) return false;
  for (let i = 0; i < str1.length; i++) if (str2.includes(str1[i])) return true;
  return false;
}

export function hasDuplicateAdjacentChars(str) {
  if (!str || str.length < 2) return false;
  for (let i = 0; i < str.length - 1; i++) if (str[i] === str[i + 1]) return true;
  return false;
}

/** 生成名（1~2 字；与姓不得有相同汉字） */
export function genGivenName(rng, surname = '') {
  for (let i = 0; i < 100; i++) {
    let given = rng.pick(H.person.givenChars);
    if (rng.chance(0.5)) given += rng.pick(H.person.givenEndChars);
    if (!hasCommonChar(surname, given)) return given;
  }
  return rng.pick(H.person.givenChars);
}

/** 生成完整人名：后端拆分姓与名，展示名不含空格（如「赵诚明」） */
export function genPersonName(rng, surname = null) {
  const s = surname || rng.pick(H.person.surnames);
  const given = genGivenName(rng, s);
  return { surname: s, given, name: `${s}${given}` };
}

let surnameSetCache = null;

/** 将完整姓名切分为姓与名（优先匹配复姓）；返回不含空格的展示名 */
export function splitPersonName(full) {
  const clean = String(full || '').replace(/\s+/g, '');
  if (!clean) return { surname: '', given: '', name: '' };
  if (!surnameSetCache) surnameSetCache = new Set(H.person.surnames);
  let surname = '';
  for (let len = Math.min(3, clean.length - 1); len >= 1; len--) {
    const sub = clean.slice(0, len);
    if (surnameSetCache.has(sub)) { surname = sub; break; }
  }
  if (!surname) surname = clean.slice(0, 1);
  const given = clean.slice(surname.length);
  return { surname, given, name: `${surname}${given}` };
}

/** 国名：命名 mod 的 human_kingdom（partsList 单段）；重名时重新抽取 */
export function genKingdomName(rng, isUsed = () => false) {
  for (let i = 0; i < 300; i++) {
    const name = rng.pick(H.kingdomParts);
    if (!isUsed(name)) return name;
  }
  const base = rng.pick(H.kingdomParts);
  return base + rng.pick(['国', '邦', '朝']);
}

/** 城市名：part1 + addition_end；禁止叠字、禁止重名（命名 mod 规则） */
export function genCityName(rng, isUsed = () => false) {
  for (let i = 0; i < 200; i++) {
    const name = rng.pick(H.cityParts) + rng.pick(H.cityEnds);
    if (hasDuplicateAdjacentChars(name)) continue;
    if (isUsed(name)) continue;
    return name;
  }
  const base = rng.pick(H.cityParts) + rng.pick(H.cityEnds);
  let k = 2;
  while (isUsed(base + ordinalTag(k))) k++;
  return base + ordinalTag(k);
}

function ordinalTag(k) {
  return ['', '新', '再', '又', '复'][k] || String(k);
}

/**
 * 家族名：姓 + 后缀 + “ · ” + 起源城市（命名 mod 规则）
 * suffixPool 以 addition_endList 为主（氏/家/族），并扩充备选后缀用于重名轮换
 */
export function genClanName(rng, surname, originCity, isUsed = () => false) {
  const baseSuffixes = [...H.clanSuffixes];
  const extra = ['氏', '家', '族', '宗', '门', '府', '堂', '脉'];
  const pool = [...baseSuffixes];
  for (const s of extra) if (!pool.includes(s)) pool.push(s);
  const first = rng.pick(baseSuffixes);
  const ordered = [first, ...rng.shuffle(pool.filter((s) => s !== first))];
  for (const sfx of ordered) {
    const name = originCity ? `${surname} ${sfx} · ${originCity}` : `${surname} ${sfx}`;
    if (!isUsed(name)) return name;
  }
  let idx = 2;
  for (;;) {
    const name = originCity ? `${surname} ${first}${idx} · ${originCity}` : `${surname} ${first}${idx}`;
    if (!isUsed(name)) return name;
    idx++;
  }
}

/** 联盟名：国名/首都名（50% 概率取首都名）+ 后缀 */
export function genAllianceName(rng, names, isUsed = () => false) {
  const [a, b] = names;
  for (let i = 0; i < 50; i++) {
    const suffix = rng.pick(H.allianceNameEnds);
    const name = `${a}${b}${suffix}`;
    if (!isUsed(name)) return name;
  }
  return `${a}${b}${rng.pick(H.allianceNameEnds)}`;
}

/** 战争名：按命名 mod 的 war_* 模板生成 */
export function genWarName(rng, typeId, kingdomName) {
  const key = ['war_spite', 'war_rebellion', 'war_inspire', 'war_whisper', 'war_conquest'].includes('war_' + typeId)
    ? 'war_' + typeId
    : typeId === 'conquest' ? 'war_conquest' : 'war_spite';
  const list = H.warNames[key] || H.warNames.war_spite;
  const template = rng.pick(list);
  return template.replace('{0}', kingdomName);
}

/** 年号：两字，不与在场他国重复、不在本国历史上重复、不叠字 */
export function genEraBase(rng, usedSet = new Set(), activeSet = new Set()) {
  for (let i = 0; i < 500; i++) {
    const first = rng.pick(H.eraFirst);
    const second = rng.pick(H.eraSecond);
    if (first === second) continue;
    const cand = first + second;
    if (usedSet.has(cand)) continue;
    if (activeSet.has(cand)) continue;
    return cand;
  }
  return rng.pick(H.eraFirst) + rng.pick(H.eraSecond);
}

export function genClanMotto(rng) {
  return rng.pick(H.clanMottos);
}

export function genAllianceMotto(rng) {
  return rng.pick(H.allianceMottos);
}

export function eraYearText(base, year) {
  return `${base}${eraYearString(year)}年`;
}

export const NAMING_LISTS = H;
