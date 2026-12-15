// 从参考项目（只读）的 ChineseNameLibrary.cs 提取人类命名数据，生成本项目内的 JS 数据模块。
// 用法: node scripts/extract_naming-v0.1.0.mjs <ChineseNameLibrary.cs 绝对路径>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const srcPath = process.argv[2];
if (!srcPath) throw new Error('missing source path');
const text = fs.readFileSync(srcPath, 'utf8');

function stringsIn(block) {
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(block))) out.push(m[1].replace(/\\"/g, '"'));
  return out;
}

function assetBlock(id) {
  const idIdx = text.indexOf(`id = "${id}"`);
  if (idIdx < 0) throw new Error(`asset not found: ${id}`);
  const start = text.lastIndexOf('this.add(new ChineseNameAsset', idIdx);
  let end = text.indexOf('this.add(new ChineseNameAsset', idIdx);
  if (end < 0) end = text.length;
  return text.slice(start, end);
}

function fieldsOf(id) {
  const block = assetBlock(id);
  const out = {};
  const re = /this\.t\.(\w+)\s*=\s*new\s+(?:List<string>|string\[\])\s*\{([\s\S]*?)\};/g;
  let m;
  while ((m = re.exec(block))) out[m[1]] = stringsIn(m[2]);
  return out;
}

function staticArray(name) {
  const idx = text.indexOf(`static readonly string[] ${name}`);
  if (idx < 0) throw new Error(`static array not found: ${name}`);
  const start = text.indexOf('{', idx);
  let depth = 0;
  let end = start;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  return stringsIn(text.slice(start, end));
}

const humanKingdom = fieldsOf('human_kingdom');
const humanCity = fieldsOf('human_city');
const humanName = fieldsOf('human_name');
const humanClan = fieldsOf('human_clan');
const allianceName = fieldsOf('alliance_name');
const allianceMottos = fieldsOf('alliance_mottos');
const clanMottos = fieldsOf('clan_mottos');

// 战争命名：参照 ChineseNameGenerator.newWar_Postfix 的模板语义手工整理（与 mod 数据一致）
const warNames = {
  war_spite: ['{0}突袭之战'],
  war_rebellion: ['{0}起义'],
  war_inspire: ['{0}叛乱'],
  war_whisper: ['{0}突袭之战'],
  war_conquest: ['{0}征服之战'],
};

const data = {
  source: 'ChineseName mod (human naming subset, read-only extraction)',
  human: {
    person: {
      surnames: humanName.addition_startList,
      givenChars: humanName.partsList2,
      givenEndChars: humanName.addition_endList,
    },
    kingdomParts: humanKingdom.partsList,
    cityParts: humanCity.partsList,
    cityEnds: humanCity.addition_endList,
    cityFixed: humanCity.fixedList || [],
    clanSuffixes: humanClan.addition_endList,
    warNames,
    allianceNameEnds: allianceName.addition_endList,
    allianceNameParts: allianceName.partsList,
    allianceMottos: allianceMottos.fixedList,
    clanMottos: clanMottos.fixedList,
    eraFirst: staticArray('EraFirstWords'),
    eraSecond: staticArray('EraSecondWords'),
  },
};

const outPath = path.join(root, 'src', 'data', 'naming_data.js');
const content = `// 自动生成（scripts/extract_naming-v0.1.0.mjs），请勿手改；数据来源：ChineseName mod 人类命名。\nexport const NAMING_DATA = ${JSON.stringify(data, null, 2)};\n`;
fs.writeFileSync(outPath, content, 'utf8');
console.log('written', outPath);
console.log('counts', {
  surnames: data.human.person.surnames.length,
  givenChars: data.human.person.givenChars.length,
  givenEndChars: data.human.person.givenEndChars.length,
  kingdomParts: data.human.kingdomParts.length,
  cityParts: data.human.cityParts.length,
  cityEnds: data.human.cityEnds.length,
  clanSuffixes: data.human.clanSuffixes.length,
  allianceMottos: data.human.allianceMottos.length,
  clanMottos: data.human.clanMottos.length,
  eraFirst: data.human.eraFirst.length,
  eraSecond: data.human.eraSecond.length,
});
