// 类型化数组的 base64 编解码（用于存档 JSON）
function bytesToB64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(s);
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function u8ToB64(u8) {
  return bytesToB64(u8);
}

export function b64ToU8(b64) {
  return b64ToBytes(b64);
}

export function i32ToB64(i32) {
  return bytesToB64(new Uint8Array(i32.buffer, i32.byteOffset, i32.byteLength));
}

export function b64ToI32(b64) {
  const bytes = b64ToBytes(b64);
  return new Int32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

export function encodeMap(map) {
  return {
    width: map.width,
    height: map.height,
    seed: map.seed,
    templateId: map.templateId,
    heights: u8ToB64(map.heights),
    main: u8ToB64(map.main),
    top: u8ToB64(map.top),
    trees: u8ToB64(map.trees),
    snow: u8ToB64(map.snow),
    owner: i32ToB64(map.owner),
    building: i32ToB64(map.building),
    road: u8ToB64(map.road),
  };
}

export function decodeMap(data) {
  return {
    width: data.width,
    height: data.height,
    seed: data.seed,
    templateId: data.templateId,
    heights: b64ToU8(data.heights),
    main: b64ToU8(data.main),
    top: b64ToU8(data.top),
    trees: b64ToU8(data.trees),
    snow: b64ToU8(data.snow),
    owner: b64ToI32(data.owner),
    building: b64ToI32(data.building),
    road: b64ToU8(data.road),
  };
}
