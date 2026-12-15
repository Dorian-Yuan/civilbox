// 编年史事件记录
export function logEvent(world, { type, title = '', text, refs = {}, importance = 1 }) {
  const e = {
    id: world.nextId('event'),
    dayIndex: world.dayIndex,
    year: world.year,
    month: world.month,
    day: world.day,
    type,
    title,
    text,
    importance,
    refs,
  };
  world.chronicle.push(e);
  // 控制体量：保留全部高重要度事件与最近事件
  if (world.chronicle.length > 8000) {
    const tail = world.chronicle.slice(0, world.chronicle.length - 4000);
    const important = tail.filter((x) => x.importance >= 2);
    world.chronicle = [...important, ...world.chronicle.slice(world.chronicle.length - 4000)];
  }
  world.emit('event', e);
  return e;
}

export function fmtDate(world) {
  return `${world.year}年${world.month}月`;
}
