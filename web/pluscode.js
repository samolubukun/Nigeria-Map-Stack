// Offline Open Location Code (Plus Code) encoder — zero dependencies, no API key.
// Algorithm spec: https://github.com/google/open-location-code (Apache-2.0).
(function (global) {
  const ALPHABET = '23456789CFGHJMPQRVWX';
  const BASE = 20;
  const SEPARATOR = '+';
  const SEPARATOR_POS = 8;
  const FINAL_LAT_PRECISION = 8000; // 20^3 (0.000125 deg)
  const FINAL_LON_PRECISION = 8000;
  const GRID_ROWS = 5;
  const GRID_COLS = 4;

  function clipLat(lat) {
    return Math.min(90, Math.max(-90, lat));
  }

  function normalizeLon(lon) {
    let x = lon;
    while (x < -180) x += 360;
    while (x >= 180) x -= 360;
    return x;
  }

  function encode(latitude, longitude, codeLength = 10) {
    let lat = clipLat(latitude);
    const lon = normalizeLon(longitude);
    if (lat === 90) {
      lat -= 1 / FINAL_LAT_PRECISION;
    }

    const latScaled = (lat + 90) * FINAL_LAT_PRECISION;
    const lonScaled = (lon + 180) * FINAL_LON_PRECISION;
    let latInt = Math.floor(latScaled);
    let lonInt = Math.floor(lonScaled);

    const digits = new Array(10);
    for (let i = 4; i >= 0; i--) {
      digits[i * 2] = latInt % BASE;
      digits[i * 2 + 1] = lonInt % BASE;
      latInt = Math.floor(latInt / BASE);
      lonInt = Math.floor(lonInt / BASE);
    }

    let code = '';
    const pairLen = Math.min(Math.max(2, codeLength), 10);
    for (let i = 0; i < pairLen; i++) {
      code += ALPHABET[digits[i]];
      if (i === SEPARATOR_POS - 1) code += SEPARATOR;
    }

    if (codeLength > 10) {
      let latFrac = latScaled - Math.floor(latScaled);
      let lonFrac = lonScaled - Math.floor(lonScaled);
      for (let i = 10; i < codeLength; i++) {
        const row = Math.floor(latFrac * GRID_ROWS);
        const col = Math.floor(lonFrac * GRID_COLS);
        code += ALPHABET[row * GRID_COLS + col];
        latFrac = latFrac * GRID_ROWS - row;
        lonFrac = lonFrac * GRID_COLS - col;
      }
    }

    return code;
  }

  global.PlusCode = { encode };
})(typeof window !== 'undefined' ? window : globalThis);
