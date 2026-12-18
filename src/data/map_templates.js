// 地图模板（移植自 WorldBox MapGenTemplateLibrary 的自然类模板；不含生物群落）
// 字段对应 MapGenValues；perlinReplace 中的 from/to 使用 TILE_IDS 字符串

export const MAP_SIZES = [
  { id: 'small', name: '小', width: 96, height: 144 },
  { id: 'standard', name: '标准', width: 128, height: 192 },
  { id: 'large', name: '大', width: 160, height: 240 },
];

export const MAP_TEMPLATES = [
  {
    id: 'continent', name: '大陆', freezeMountains: true,
    values: {
      main_perlin_noise_stage: true, perlin_noise_stage_2: true, perlin_noise_stage_3: true,
      gradient_round_edges: true, add_center_gradient_land: true, ring_effect: true,
      random_shapes_amount: 5, add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{ scale: 15, options: [{ threshold: 170, from: 'soil_high', to: 'soil_low' }] }],
  },
  {
    id: 'box_world', name: '方形世界', freezeMountains: true,
    values: {
      main_perlin_noise_stage: true, perlin_noise_stage_2: true, perlin_noise_stage_3: true,
      add_mountain_edges: true, add_center_gradient_land: true, ring_effect: true,
      random_shapes_amount: 5, add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{ scale: 15, options: [{ threshold: 170, from: 'soil_high', to: 'soil_low' }] }],
  },
  {
    id: 'islands', name: '群岛', freezeMountains: true,
    values: {
      main_perlin_noise_stage: true, perlin_noise_stage_2: true, perlin_noise_stage_3: true,
      gradient_round_edges: true, ring_effect: true, random_shapes_amount: 5,
      add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{ scale: 15, options: [{ threshold: 170, from: 'soil_high', to: 'soil_low' }] }],
  },
  {
    id: 'toast', name: '吐司',
    values: {
      square_edges: true, add_center_gradient_land: true,
      main_perlin_noise_stage: true, perlin_noise_stage_2: true, perlin_noise_stage_3: true,
      remove_mountains: true, random_shapes_amount: 5, add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{ scale: 15, options: [{ threshold: 170, from: 'soil_high', to: 'soil_low' }] }],
  },
  {
    id: 'pancake', name: '煎饼',
    values: {
      gradient_round_edges: true, add_center_gradient_land: true,
      main_perlin_noise_stage: true, perlin_noise_stage_2: true, perlin_noise_stage_3: true,
      remove_mountains: true, add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{ scale: 15, options: [{ threshold: 170, from: 'soil_high', to: 'soil_low' }] }],
  },
  {
    id: 'boring_plains', name: '平原',
    values: {
      add_center_gradient_land: true, main_perlin_noise_stage: true, perlin_noise_stage_2: true,
      perlin_noise_stage_3: true, add_mountain_edges: true, remove_mountains: true,
      add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{
      scale: 15,
      options: [
        { threshold: 170, from: 'soil_high', to: 'soil_low' },
        { threshold: 0, from: 'shallow_water', to: 'soil_low' },
        { threshold: 0, from: 'close_ocean', to: 'soil_low' },
        { threshold: 0, from: 'deep_ocean', to: 'soil_high' },
      ],
    }],
  },
  {
    id: 'dormant_volcano', name: '休眠火山', forceHeightTo: 125,
    values: {
      perlin_noise_stage_2: true, gradient_round_edges: true, add_center_gradient_land: true,
      add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{ scale: 15, options: [{ threshold: 170, from: 'soil_high', to: 'soil_low' }] }],
  },
  {
    id: 'cheese', name: '奶酪', forceHeightTo: 120,
    values: {
      square_edges: true, perlin_noise_stage_2: true, remove_mountains: true,
      add_center_gradient_land: true, add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{
      scale: 15,
      options: [
        { threshold: 170, from: 'soil_high', to: 'shallow_water' },
        { threshold: 170, from: 'sand', to: 'shallow_water' },
        { threshold: 150, from: 'soil_high', to: 'sand' },
        { threshold: 130, from: 'soil_low', to: 'sand' },
        { threshold: 80, from: 'soil_high', to: 'soil_low' },
      ],
    }],
  },
  {
    id: 'bad_apple', name: '坏苹果',
    values: {
      gradient_round_edges: true, add_center_gradient_land: true, center_gradient_mountains: true,
      main_perlin_noise_stage: true, add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{ scale: 15, options: [{ threshold: 170, from: 'soil_high', to: 'soil_low' }] }],
  },
  {
    id: 'donut', name: '甜甜圈', forceHeightTo: 125,
    values: {
      gradient_round_edges: true, add_center_gradient_land: true, add_center_lake: true,
      perlin_noise_stage_2: true, add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{ scale: 15, options: [{ threshold: 170, from: 'soil_high', to: 'soil_low' }] }],
  },
  {
    id: 'lasagna', name: '千层',
    values: {
      square_edges: true, add_center_gradient_land: true, main_perlin_noise_stage: true,
      random_shapes_amount: 5, low_ground: true, add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{ scale: 15, options: [{ threshold: 170, from: 'soil_high', to: 'soil_low' }] }],
  },
  {
    id: 'chaos_pearl', name: '混沌之珠',
    values: {
      gradient_round_edges: true, add_center_gradient_land: true, main_perlin_noise_stage: true,
      low_ground: true, add_vegetation: true, add_resources: true,
    },
    perlinReplace: [{ scale: 15, options: [{ threshold: 170, from: 'soil_high', to: 'soil_low' }] }],
  },
];

export const TEMPLATE_BY_ID = Object.fromEntries(MAP_TEMPLATES.map((t) => [t.id, t]));

/** 解析开局世界尺寸（缺省回退标准尺寸，预览与实际开局共用同一规则） */
export function resolveMapSize(sizeId) {
  return MAP_SIZES.find((s) => s.id === sizeId) || MAP_SIZES[1];
}

/** 规范化开局种子（去首尾空白，空值回退 1，预览与实际开局共用同一规则） */
export function normalizeMapSeed(seed) {
  const s = String(seed ?? '').trim();
  return s || '1';
}
